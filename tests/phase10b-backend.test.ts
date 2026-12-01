/**
 * Phase 10B — backend (MOCKED db).
 *
 * Covers the pure functions directly (PDF/text extraction, takeoff
 * candidates, solicitation checklist generation, form fill, packet
 * completeness, outreach template) and the bid packet routers against
 * in-memory mocks of the 10B data layer. The live proofs (real db +
 * real routers) are in tests/phase10b-backend-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { deflateSync } from "node:zlib";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as bidBoard from "../server/bidBoard";
import * as bidDocs from "../server/bidDocs";
import * as bidTakeoffs from "../server/bidTakeoffs";
import * as bidForms from "../server/bidForms";
import * as bidOutreach from "../server/bidOutreach";
import {
  bidChecklistRouter,
  bidDocsRouter,
  bidFormsRouter,
  bidOutreachRouter,
  bidPacketsRouter,
  bidTakeoffsRouter,
  companyDocsRouter,
} from "../server/bidPacketRouter";
import {
  buildChecklistFromSolicitation,
  extractTakeoffCandidates,
  extractTextFromPdfBytes,
  extractTextFromPlainText,
} from "../server/bidDocs";
import { buildFormFieldValues, checklistDedupeKey, computePacketCompleteness } from "../server/bidForms";
import { takeoffDedupeKey } from "../server/bidTakeoffs";
import { buildOutreachDraft } from "../server/bidOutreach";
import { generateInvoicePdf } from "../server/invoicePdf";
import { buildSampleSolicitationText } from "../scripts/seed-demo-data";
import type {
  BidChecklistItem,
  BidDocument,
  BidForm,
  BidTakeoff,
  CompanyDocument,
  OutreachDraft,
} from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getBusinessById: fn(),
    isBusinessUsable: fn(),
    getBusinessSettings: fn(),
    getPriceBookItemById: fn(),
    getEstimateById: fn(),
    getIntegrationSettings: fn(),
    createMessageDelivery: fn(),
  };
});

vi.mock("../server/bidBoard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/bidBoard")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getBidOpportunityById: fn(),
    getBidProfileRow: fn(),
  };
});

vi.mock("../server/bidDocs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/bidDocs")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getBidDocuments: fn(),
    getBidDocumentById: fn(),
    createBidDocument: fn(),
    updateBidDocument: fn(),
    deleteBidDocument: fn(),
    saveBidDocument: fn(),
    extractBidDocumentText: fn(),
    getBidDocumentText: fn(),
    deleteBidDocFile: fn(),
    getCompanyDocuments: fn(),
    getCompanyDocumentById: fn(),
    createCompanyDocument: fn(),
    updateCompanyDocument: fn(),
    deleteCompanyDocument: fn(),
  };
});

vi.mock("../server/bidTakeoffs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/bidTakeoffs")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getBidTakeoffs: fn(),
    getBidTakeoffById: fn(),
    createBidTakeoff: fn(),
    updateBidTakeoff: fn(),
    deleteBidTakeoff: fn(),
    linkTakeoffToPriceBook: fn(),
    unlinkTakeoffFromPriceBook: fn(),
    applyTakeoffToEstimate: fn(),
  };
});

vi.mock("../server/bidForms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/bidForms")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getBidChecklistItems: fn(),
    getBidChecklistItemById: fn(),
    createBidChecklistItem: fn(),
    confirmChecklistCandidates: fn(),
    updateBidChecklistItem: fn(),
    deleteBidChecklistItem: fn(),
    getBidForms: fn(),
    getBidFormById: fn(),
    getBidFormByKey: fn(),
    createBidForm: fn(),
    updateBidForm: fn(),
    deleteBidForm: fn(),
    fillFormFromProfile: fn(),
    getBidPacketByOpportunity: fn(),
    assemblePacket: fn(),
  };
});

vi.mock("../server/bidOutreach", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/bidOutreach")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getOutreachDrafts: fn(),
    getOutreachDraftById: fn(),
    createOutreachDraft: fn(),
    updateOutreachDraft: fn(),
    deleteOutreachDraft: fn(),
    draftOutreach: fn(),
    approveOutreach: fn(),
    declineOutreach: fn(),
    sendOutreach: fn(),
  };
});

const mockedDb = vi.mocked(db);
const mockedBidBoard = vi.mocked(bidBoard);
const mockedBidDocs = vi.mocked(bidDocs);
const mockedBidTakeoffs = vi.mocked(bidTakeoffs);
const mockedBidForms = vi.mocked(bidForms);
const mockedBidOutreach = vi.mocked(bidOutreach);

// The seven routers under one caller, like the real appRouter mount.
const bidPacketAppRouter = router({
  bidDocs: bidDocsRouter,
  bidTakeoffs: bidTakeoffsRouter,
  bidChecklist: bidChecklistRouter,
  bidForms: bidFormsRouter,
  companyDocs: companyDocsRouter,
  bidOutreach: bidOutreachRouter,
  bidPackets: bidPacketsRouter,
});

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    id: 1,
    businessId: 1,
    openId: "owner-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "password",
    role: "owner",
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    ...overrides,
  } as UserRow;
}

const ownerUser = makeUser({});
const b2OwnerUser = makeUser({ id: 6, businessId: 2, openId: "owner2-openid", email: "owner2@example.com" });
const officeUser = makeUser({ id: 3, openId: "office-openid", email: "office@example.com", role: "office" });

function makeCtx(user: UserRow | null, ip = "203.0.113.1") {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

function callerFor(user: UserRow | null, ip = "203.0.113.1") {
  const { ctx } = makeCtx(user, ip);
  return bidPacketAppRouter.createCaller(ctx);
}

async function expectCode(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

const OPP = {
  id: 4,
  businessId: 1,
  sourceId: 2,
  title: "Wayne County — Courthouse Lobby Renovation",
  agency: "Wayne County",
  location: "Detroit, MI",
  state: "MI",
  serviceArea: ["detroit-metro"],
  description: "Lobby renovation.",
  naicsCode: "236220",
  setAside: null,
  primeOrSub: "prime" as const,
  gcName: null,
  bidDueAt: new Date("2026-12-16T17:00:00Z"),
  postedAt: new Date("2026-11-28T09:00:00Z"),
  estimatedValue: 180000,
  bondingRequired: true,
  licenseRequired: "Commercial builder",
  url: "https://sam.gov/opp/demo-wayne-courthouse-001",
  status: "bid" as const,
  screeningNotes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const DOC: BidDocument = {
  id: 1,
  businessId: 1,
  opportunityId: 4,
  kind: "solicitation",
  fileName: "wayne-county-solicitation.txt",
  mimeType: "text/plain",
  storageKey: "wayne-county-solicitation.txt",
  sizeBytes: 1296,
  extractedText: buildSampleSolicitationText(new Date(2026, 11, 16, 17, 0, 0)),
  pageCount: 1,
  uploadedByUserId: 1,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

const TAKEOFF: BidTakeoff = {
  id: 1,
  businessId: 1,
  opportunityId: 4,
  documentId: 1,
  label: "Paint + primer (White Dove), lobby walls",
  quantity: "3.00",
  unit: "ea",
  priceBookItemId: 15,
  unitPrice: "185.00",
  lineTotal: "555.00",
  notes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const CHECKLIST_ITEM: BidChecklistItem = {
  id: 1,
  businessId: 1,
  opportunityId: 4,
  category: "bond",
  title: "Bid bond (5%)",
  detail: "5% bid bond required per solicitation §2.",
  dueAt: null,
  status: "done",
  sourceDocumentId: 1,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const FORM: BidForm = {
  id: 1,
  businessId: 1,
  opportunityId: 4,
  formName: "Bid Form",
  formKey: "bid_form",
  status: "draft",
  fieldValues: { bidderName: "HandyPro Demo Co.", bidAmount: "555.00", ein: null },
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const COMPANY_DOC: CompanyDocument = {
  id: 1,
  businessId: 1,
  kind: "insurance_cert",
  title: "General Liability Insurance — Acme Insurance Co.",
  fileName: null,
  storageKey: null,
  expiresAt: new Date("2027-12-01T09:00:00Z"),
  metadata: { carrier: "Acme Insurance Co.", policyNumber: "GL-2026-DEMO-001" },
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const DRAFT: OutreachDraft = {
  id: 1,
  businessId: 1,
  opportunityId: 4,
  kind: "sub",
  recipientName: "Great Lakes Builders",
  recipientContact: "estimating@greatlakesbuilders.example",
  subject: "Pricing request — Wayne County — Courthouse Lobby Renovation (Wayne County)",
  body: "Hello Great Lakes Builders,",
  status: "draft",
  createdByUserId: 1,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

// ---------------------------------------------------------------------------
// Pure: text extraction
// ---------------------------------------------------------------------------

describe("extractTextFromPlainText", () => {
  it("passes text through verbatim", () => {
    const result = extractTextFromPlainText("Hello\nWorld");
    expect(result.text).toBe("Hello\nWorld");
    expect(result.method).toBe("text");
    expect(result.warnings).toEqual([]);
  });

  it("warns on an empty file, never claims success", () => {
    const result = extractTextFromPlainText("   \n  ");
    expect(result.text.trim()).toBe("");
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings.join(" ")).toContain("empty");
  });
});

describe("extractTextFromPdfBytes", () => {
  it("extracts text from the repo's own hand-rolled invoice PDF (round-trip)", () => {
    const pdf = generateInvoicePdf({
      invoiceNumber: "INV-TEST-001",
      issuedAt: new Date("2026-12-01T00:00:00Z"),
      business: { name: "HandyPro Demo Co." },
      client: { name: "Marcus Johnson" },
      items: [{ description: "Faucet cartridge + labour", quantity: 1, unitPrice: 180, total: 180 }],
      subtotal: "180.00",
      taxRate: "6.00",
      taxAmount: "10.80",
      total: "190.80",
    });
    const result = extractTextFromPdfBytes(pdf);
    expect(result.method).toBe("pdf-plain");
    expect(result.pageCount).toBe(1);
    expect(result.text).toContain("INV-TEST-001");
    expect(result.text).toContain("Marcus Johnson");
    expect(result.text).toContain("HandyPro Demo Co.");
    expect(result.warnings).toEqual([]);
  });

  it("extracts text from a FlateDecode stream (zlib inflate)", () => {
    const content = "BT /F1 12 Tf 72 720 Td (Flate text line one) Tj ET\nBT /F1 12 Tf 72 700 Td (Second flate line) Tj ET";
    const compressed = deflateSync(Buffer.from(content, "latin1"));
    const pdf = Buffer.concat([
      Buffer.from(
        "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
          "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
          "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n" +
          `4 0 obj << /Length ${compressed.length} /Filter /FlateDecode >> stream\n`,
        "latin1",
      ),
      compressed,
      Buffer.from("\nendstream endobj\n", "latin1"),
    ]);
    const result = extractTextFromPdfBytes(pdf);
    expect(result.method).toBe("pdf-flate");
    expect(result.pageCount).toBe(1);
    expect(result.text).toContain("Flate text line one");
    expect(result.text).toContain("Second flate line");
    expect(result.warnings).toEqual([]);
  });

  it("returns empty text with a warning for a scanned-style PDF (no text ops)", () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
        "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
        "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n" +
        "4 0 obj << /Length 20 >> stream\nq 612 0 0 792 0 0 cm /Im1 Do Q\nendstream endobj\n",
      "latin1",
    );
    const result = extractTextFromPdfBytes(pdf);
    expect(result.text).toBe("");
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings.join(" ")).toContain("scanned");
  });

  it("warns on non-PDF bytes instead of guessing", () => {
    const result = extractTextFromPdfBytes(Buffer.from("not a pdf at all", "utf8"));
    expect(result.text).toBe("");
    expect(result.warnings.join(" ")).toContain("not a PDF");
  });
});

// ---------------------------------------------------------------------------
// Pure: takeoff candidates
// ---------------------------------------------------------------------------

describe("extractTakeoffCandidates", () => {
  const sample = buildSampleSolicitationText(new Date(2026, 11, 16, 17, 0, 0));

  it("finds every quantity line in the seeded solicitation text", () => {
    const candidates = extractTakeoffCandidates(sample);
    const labels = candidates.map((c) => c.label);
    expect(labels).toContain("Remove and replace concrete curb");
    expect(labels).toContain("Drywall patch and finish, lobby walls");
    expect(labels).toContain("LED light fixtures, supply and install");
    expect(labels).toContain("Carpet tile, lobby");
    expect(labels).toContain("Concrete sidewalk replacement");
    expect(labels).toContain("General labor, punch-list");
    expect(labels).toContain("Paint + primer (White Dove), lobby walls");
    const curb = candidates.find((c) => c.label === "Remove and replace concrete curb");
    expect(curb?.quantity).toBe(250);
    expect(curb?.unit).toBe("lf");
    expect(curb?.confidence).toBe("high");
    const drywall = candidates.find((c) => c.label === "Drywall patch and finish, lobby walls");
    expect(drywall?.quantity).toBe(1200);
    expect(drywall?.unit).toBe("sf");
  });

  it("never treats dollar amounts or percentages as quantities", () => {
    const candidates = extractTakeoffCandidates(
      "General liability insurance: $1,000,000 per occurrence.\nBid bond: 5% of the total bid amount.",
    );
    expect(candidates).toEqual([]);
  });

  it("takes the description after the quantity when it comes first", () => {
    const candidates = extractTakeoffCandidates("250 LF of concrete curb, remove and replace");
    expect(candidates).toHaveLength(1);
    expect(candidates[0].label).toBe("concrete curb, remove and replace");
    expect(candidates[0].quantity).toBe(250);
    expect(candidates[0].unit).toBe("lf");
  });

  it("falls back to the previous line for a quantity-only line (medium)", () => {
    const candidates = extractTakeoffCandidates("Concrete curb, remove and replace\n250 LF");
    expect(candidates).toHaveLength(1);
    expect(candidates[0].label).toBe("Concrete curb, remove and replace");
    expect(candidates[0].confidence).toBe("medium");
  });

  it("skips a bare quantity with no description anywhere", () => {
    expect(extractTakeoffCandidates("250 LF\n")).toEqual([]);
  });

  it("handles a range by taking the upper bound at low confidence", () => {
    const candidates = extractTakeoffCandidates("Concrete curb, remove and replace: 200-250 LF");
    expect(candidates).toHaveLength(1);
    expect(candidates[0].quantity).toBe(250);
    expect(candidates[0].confidence).toBe("low");
    expect(candidates[0].label).toContain("range");
  });

  it("dedupes identical lines", () => {
    const candidates = extractTakeoffCandidates(
      "Remove and replace concrete curb: 250 LF\nRemove and replace concrete curb: 250 LF",
    );
    expect(candidates).toHaveLength(1);
  });

  it("is deterministic", () => {
    expect(extractTakeoffCandidates(sample)).toEqual(extractTakeoffCandidates(sample));
  });
});

// ---------------------------------------------------------------------------
// Pure: checklist candidates
// ---------------------------------------------------------------------------

describe("buildChecklistFromSolicitation", () => {
  const sample = buildSampleSolicitationText(new Date(2026, 11, 16, 17, 0, 0));

  it("finds the deadline, bonds, insurance and forms in the seeded solicitation", () => {
    const candidates = buildChecklistFromSolicitation(sample, 4);
    const byTitle = new Map(candidates.map((c) => [c.title, c]));
    expect(byTitle.get("Bid submission deadline")?.category).toBe("deadline");
    expect(byTitle.get("Bid submission deadline")?.dueAt?.getFullYear()).toBe(2026);
    expect(byTitle.get("Bid submission deadline")?.dueAt?.getMonth()).toBe(11);
    expect(byTitle.get("Bid submission deadline")?.dueAt?.getDate()).toBe(16);
    expect(byTitle.get("Bid bond (5%)")?.category).toBe("bond");
    expect(byTitle.get("Performance bond (100%)")?.category).toBe("bond");
    expect(byTitle.get("Payment bond (100%)")?.category).toBe("bond");
    expect(byTitle.get("General liability insurance ($1,000,000 limit stated)")?.category).toBe("insurance");
    expect(byTitle.get("Workers compensation insurance")?.category).toBe("insurance");
    expect(byTitle.get("Non-collusion affidavit")?.category).toBe("form");
    expect(byTitle.get("Bid form")?.category).toBe("form");
    expect(byTitle.get("W-9 form")?.category).toBe("form");
    expect(byTitle.get("EEO certification")?.category).toBe("certification");
    // Every candidate carries its evidence snippet.
    for (const c of candidates) {
      expect(c.evidence.length).toBeGreaterThan(0);
      expect(c.opportunityId).toBe(4);
    }
  });

  it("creates no deadline candidate when the date cannot be parsed", () => {
    const candidates = buildChecklistFromSolicitation(
      "Bids are due on the eighteenth of December, two thousand twenty-six.",
      4,
    );
    expect(candidates.filter((c) => c.category === "deadline")).toEqual([]);
  });

  it("parses numeric dates too", () => {
    const candidates = buildChecklistFromSolicitation("Submission deadline: 12/18/2026.", 4);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].title).toBe("Bid submission deadline");
    expect(candidates[0].dueAt?.getMonth()).toBe(11);
    expect(candidates[0].dueAt?.getDate()).toBe(18);
  });

  it("names a bond without a stated percentage instead of inventing one", () => {
    const candidates = buildChecklistFromSolicitation("A bid bond is required with the bid.", 4);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].title).toBe("Bid bond (percentage not stated)");
  });

  it("dedupes the same requirement stated twice", () => {
    const candidates = buildChecklistFromSolicitation(
      "Bids due December 18, 2026.\nSubmission deadline: December 18, 2026.",
      4,
    );
    expect(candidates.filter((c) => c.category === "deadline")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Pure: confirm dedupe keys (QA D1/D2 — idempotent create / confirm)
// ---------------------------------------------------------------------------

describe("takeoffDedupeKey", () => {
  const base = { documentId: 12, label: "Remove and replace concrete curb", quantity: 250, unit: "lf" };

  it("matches the same takeoff despite case, whitespace and quantity format", () => {
    expect(takeoffDedupeKey({ ...base, label: "  remove  and REPLACE concrete curb " })).toBe(
      takeoffDedupeKey(base),
    );
    expect(takeoffDedupeKey({ ...base, quantity: "250.00" })).toBe(takeoffDedupeKey(base));
    expect(takeoffDedupeKey({ ...base, quantity: 250.0 })).toBe(takeoffDedupeKey(base));
  });

  it("differs when document, label, quantity or unit differ", () => {
    expect(takeoffDedupeKey({ ...base, documentId: 13 })).not.toBe(takeoffDedupeKey(base));
    expect(takeoffDedupeKey({ ...base, documentId: null })).not.toBe(takeoffDedupeKey(base));
    expect(takeoffDedupeKey({ ...base, label: "Remove and replace concrete sidewalk" })).not.toBe(
      takeoffDedupeKey(base),
    );
    expect(takeoffDedupeKey({ ...base, quantity: 251 })).not.toBe(takeoffDedupeKey(base));
    expect(takeoffDedupeKey({ ...base, unit: "sf" })).not.toBe(takeoffDedupeKey(base));
  });
});

describe("checklistDedupeKey", () => {
  const base = { category: "bond", title: "Bid bond (5%)" };

  it("matches the same item despite case and whitespace", () => {
    expect(checklistDedupeKey({ ...base, title: "  bid  BOND (5%) " })).toBe(checklistDedupeKey(base));
  });

  it("differs when category or title differ", () => {
    expect(checklistDedupeKey({ ...base, category: "insurance" })).not.toBe(checklistDedupeKey(base));
    expect(checklistDedupeKey({ ...base, title: "Performance bond (100%)" })).not.toBe(
      checklistDedupeKey(base),
    );
  });
});

// ---------------------------------------------------------------------------
// Pure: form fill
// ---------------------------------------------------------------------------

describe("buildFormFieldValues", () => {
  const base = {
    business: {
      name: "HandyPro Demo Co.",
      address: "1000 Woodward Ave, Detroit, MI 48226",
      phone: "(313) 555-0100",
      email: "hello@demo.handyman",
    },
    licenseTypes: ["residential builder", "commercial builder"],
    companyDocs: [{ kind: "w9", metadata: { businessName: "HandyPro Demo Co." } }],
    opportunity: {
      title: "Wayne County — Courthouse Lobby Renovation",
      agency: "Wayne County",
      bidDueAt: new Date("2026-12-16T17:00:00Z"),
      bondingRequired: true,
    },
    takeoffTotal: 555,
    bondChecklist: [{ title: "Bid bond (5%)", detail: "5% bid bond required" }],
    today: new Date(2026, 11, 1),
  };

  it("fills bid_form from the profile and names the unfilled fields", () => {
    const { fieldValues, unfilled } = buildFormFieldValues({ ...base, formKey: "bid_form" });
    expect(fieldValues.bidderName).toBe("HandyPro Demo Co.");
    expect(fieldValues.bidderAddress).toBe("1000 Woodward Ave, Detroit, MI 48226");
    expect(fieldValues.bidAmount).toBe("555.00");
    expect(fieldValues.licenseNumbers).toBe("residential builder, commercial builder");
    expect(fieldValues.bidDate).toBe("2026-12-01");
    expect(unfilled).toEqual([]);
  });

  it("leaves bidAmount empty when nothing is priced — never invents a price", () => {
    const { fieldValues, unfilled } = buildFormFieldValues({ ...base, formKey: "bid_form", takeoffTotal: null });
    expect(fieldValues.bidAmount).toBeNull();
    expect(unfilled).toContain("bidAmount");
  });

  it("fills the bond amount from the checklist percentage × bid amount", () => {
    const { fieldValues, unfilled } = buildFormFieldValues({ ...base, formKey: "bid_bond" });
    expect(fieldValues.bondPercentage).toBe("5");
    expect(fieldValues.bondAmount).toBe("27.75");
    expect(fieldValues.suretyName).toBeNull();
    expect(unfilled).toContain("suretyName");
  });

  it("leaves the bond fields empty when no bond is stated in the checklist", () => {
    const { fieldValues, unfilled } = buildFormFieldValues({ ...base, formKey: "bid_bond", bondChecklist: [] });
    expect(fieldValues.bondPercentage).toBeNull();
    expect(fieldValues.bondAmount).toBeNull();
    expect(unfilled).toContain("bondPercentage");
    expect(unfilled).toContain("bondAmount");
  });

  it("fills EIN only when a stored W-9 carries one", () => {
    const without = buildFormFieldValues({ ...base, formKey: "w9" });
    expect(without.fieldValues.ein).toBeNull();
    expect(without.unfilled).toContain("ein");
    const withEin = buildFormFieldValues({
      ...base,
      formKey: "w9",
      companyDocs: [{ kind: "w9", metadata: { businessName: "HandyPro Demo Co.", ein: "12-3456789" } }],
    });
    expect(withEin.fieldValues.ein).toBe("12-3456789");
    expect(withEin.unfilled).not.toContain("ein");
  });

  it("fills non_collusion from bidder + date", () => {
    const { fieldValues, unfilled } = buildFormFieldValues({ ...base, formKey: "non_collusion" });
    expect(fieldValues.bidderName).toBe("HandyPro Demo Co.");
    expect(fieldValues.date).toBe("2026-12-01");
    expect(fieldValues.projectTitle).toContain("Courthouse Lobby");
    expect(unfilled).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Pure: packet completeness
// ---------------------------------------------------------------------------

describe("computePacketCompleteness", () => {
  it("is complete when every checklist item is done, forms ready, docs present", () => {
    const result = computePacketCompleteness({
      bondingRequired: false,
      checklist: [{ status: "done", title: "Bid bond (5%)" }],
      forms: [
        { formKey: "bid_form", status: "ready" },
        { formKey: "non_collusion", status: "ready" },
        { formKey: "w9", status: "submitted" },
      ],
      companyDocKinds: ["license", "insurance_cert", "w9"],
    });
    expect(result.missing).toEqual([]);
    expect(result.total).toBe(7);
    expect(result.done).toBe(7);
    expect(result.blocked).toBe(0);
  });

  it("names every gap and never counts a draft form as ready", () => {
    const result = computePacketCompleteness({
      bondingRequired: true,
      checklist: [
        { status: "done", title: "Bid bond (5%)" },
        { status: "pending", title: "General liability insurance certificate" },
        { status: "blocked", title: "Performance bond (100%)" },
      ],
      forms: [{ formKey: "bid_form", status: "draft" }],
      companyDocKinds: ["insurance_cert", "w9"],
    });
    expect(result.total).toBe(11);
    expect(result.done).toBe(3);
    expect(result.blocked).toBe(1);
    expect(result.missing).toContain("Checklist: General liability insurance certificate");
    expect(result.missing).toContain("Checklist (blocked): Performance bond (100%)");
    expect(result.missing).toContain("Form: Bid Form not ready");
    expect(result.missing).toContain("Form: Non-Collusion Affidavit not ready");
    expect(result.missing).toContain("Form: W-9 not ready");
    expect(result.missing).toContain("Form: Bid Bond not ready");
    expect(result.missing).toContain("Company document: business license missing");
    expect(result.missing).toContain("Company document: bond letter missing");
    expect(result.missing).toHaveLength(8);
  });

  it("excludes 'na' checklist items from the total", () => {
    const result = computePacketCompleteness({
      bondingRequired: false,
      checklist: [
        { status: "done", title: "A" },
        { status: "na", title: "B" },
      ],
      forms: [
        { formKey: "bid_form", status: "ready" },
        { formKey: "non_collusion", status: "ready" },
        { formKey: "w9", status: "ready" },
      ],
      companyDocKinds: ["license", "insurance_cert", "w9"],
    });
    expect(result.total).toBe(7);
    expect(result.done).toBe(7);
    expect(result.missing).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Pure: outreach template
// ---------------------------------------------------------------------------

describe("buildOutreachDraft", () => {
  const base = {
    kind: "sub" as const,
    recipientName: "Great Lakes Builders",
    recipientContact: "estimating@greatlakesbuilders.example",
    business: { name: "HandyPro Demo Co.", phone: "(313) 555-0100", email: "hello@demo.handyman" },
    opportunity: {
      title: "Wayne County — Courthouse Lobby Renovation",
      agency: "Wayne County",
      location: "Detroit, MI",
      bidDueAt: new Date(2026, 11, 16, 17, 0, 0),
    },
    takeoffs: [
      { label: "Paint + primer (White Dove), lobby walls", quantity: 3, unit: "ea" },
      { label: "Drywall patch and finish, lobby walls", quantity: 1200, unit: "sf" },
    ],
  };

  it("builds a subject + body from the opportunity and takeoff quantities", () => {
    const { subject, body } = buildOutreachDraft(base);
    expect(subject).toContain("Wayne County — Courthouse Lobby Renovation");
    expect(subject).toContain("Wayne County");
    expect(body).toContain("Hello Great Lakes Builders,");
    expect(body).toContain("HandyPro Demo Co. is bidding");
    expect(body).toContain("Paint + primer (White Dove), lobby walls: 3 ea");
    expect(body).toContain("Drywall patch and finish, lobby walls: 1200 sf");
    // Reply-by date = bid due minus 3 days.
    expect(body).toContain("December 13, 2026");
    expect(body).toContain("(313) 555-0100");
    // The template is deterministic — never labelled AI (checked
    // precisely: "Paint" legitimately contains "ai").
    expect(body).not.toMatch(/AI[- ]generated|generated by AI|artificial intelligence/i);
  });

  it("works with no takeoffs and no recipient name", () => {
    const { body } = buildOutreachDraft({ ...base, takeoffs: [], recipientName: null });
    expect(body).toContain("Hello,");
    expect(body).toContain("scope details to follow");
  });

  it("is deterministic", () => {
    expect(buildOutreachDraft(base)).toEqual(buildOutreachDraft(base));
  });
});

// ---------------------------------------------------------------------------
// Routers (mocked db)
// ---------------------------------------------------------------------------

describe("bid packet routers (mocked db)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedDb.getBusinessById.mockImplementation(async (id: number) => ({
      id,
      name: id === 1 ? "HandyPro Demo Co." : "Harbor City Handyman",
      slug: id === 1 ? "handypro-demo-co" : "harbor-city-handyman",
      plan: "pro",
      status: "active",
      trialEndsAt: null,
      graceEndsAt: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      stripePriceId: null,
      logo: null,
      timezone: "America/New_York",
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as never);
    mockedDb.isBusinessUsable.mockReturnValue(true);
    mockedDb.getBusinessSettings.mockResolvedValue({
      businessName: "HandyPro Demo Co.",
      phone: "(313) 555-0100",
      email: "hello@demo.handyman",
      address: "1000 Woodward Ave, Detroit, MI 48226",
    } as never);
    mockedDb.getPriceBookItemById.mockImplementation(async (businessId: number, id: number) =>
      (businessId === 1 ? { id, name: "Paint + primer (White Dove)", unitPrice: "185.00", active: true } : null) as never,
    );
    mockedDb.getEstimateById.mockResolvedValue({ id: 1, status: "draft" } as never);

    mockedBidBoard.getBidOpportunityById.mockImplementation(async (businessId: number, id: number) =>
      businessId === 1 && id === 4 ? OPP : null,
    );
    mockedBidBoard.getBidProfileRow.mockResolvedValue({
      licenseTypes: ["residential builder", "commercial builder"],
    } as never);

    mockedBidDocs.getBidDocuments.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [DOC] : [],
    );
    mockedBidDocs.getBidDocumentById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? DOC : null,
    );
    mockedBidDocs.saveBidDocument.mockResolvedValue(2);
    mockedBidDocs.extractBidDocumentText.mockResolvedValue({
      id: 1,
      text: DOC.extractedText ?? "",
      pageCount: 1,
      method: "text",
      warnings: [],
    });
    mockedBidDocs.getBidDocumentText.mockImplementation(async (businessId: number, id: number) => {
      if (businessId !== 1) throw new Error(`Bid document ${id} not found`);
      return { doc: DOC, text: DOC.extractedText ?? "" };
    });
    mockedBidDocs.deleteBidDocument.mockResolvedValue(undefined);
    mockedBidDocs.deleteBidDocFile.mockResolvedValue(undefined);
    mockedBidDocs.getCompanyDocuments.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [COMPANY_DOC] : [],
    );
    mockedBidDocs.getCompanyDocumentById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? COMPANY_DOC : null,
    );
    mockedBidDocs.createCompanyDocument.mockResolvedValue(9);
    mockedBidDocs.updateCompanyDocument.mockResolvedValue(undefined);
    mockedBidDocs.deleteCompanyDocument.mockResolvedValue(undefined);

    mockedBidTakeoffs.getBidTakeoffs.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [TAKEOFF] : [],
    );
    mockedBidTakeoffs.getBidTakeoffById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? TAKEOFF : null,
    );
    mockedBidTakeoffs.createBidTakeoff.mockResolvedValue(5);
    mockedBidTakeoffs.updateBidTakeoff.mockResolvedValue(undefined);
    mockedBidTakeoffs.deleteBidTakeoff.mockResolvedValue(undefined);
    mockedBidTakeoffs.linkTakeoffToPriceBook.mockResolvedValue({ ...TAKEOFF, priceBookItemId: 15, unitPrice: "185.00", lineTotal: "555.00" });
    mockedBidTakeoffs.unlinkTakeoffFromPriceBook.mockResolvedValue({ ...TAKEOFF, priceBookItemId: null, unitPrice: null, lineTotal: null });
    mockedBidTakeoffs.applyTakeoffToEstimate.mockResolvedValue({
      takeoff: TAKEOFF,
      estimate: { id: 1, status: "draft", total: "745.80" } as never,
      priceNote: null,
    });

    mockedBidForms.getBidChecklistItems.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [CHECKLIST_ITEM] : [],
    );
    mockedBidForms.getBidChecklistItemById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? CHECKLIST_ITEM : null,
    );
    mockedBidForms.createBidChecklistItem.mockResolvedValue(7);
    mockedBidForms.confirmChecklistCandidates.mockResolvedValue([7, 8]);
    mockedBidForms.updateBidChecklistItem.mockResolvedValue(undefined);
    mockedBidForms.deleteBidChecklistItem.mockResolvedValue(undefined);
    mockedBidForms.getBidForms.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [FORM] : [],
    );
    mockedBidForms.getBidFormById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? FORM : null,
    );
    mockedBidForms.getBidFormByKey.mockImplementation(async (businessId: number) =>
      businessId === 1 ? FORM : null,
    );
    mockedBidForms.createBidForm.mockResolvedValue(3);
    mockedBidForms.updateBidForm.mockResolvedValue(undefined);
    mockedBidForms.deleteBidForm.mockResolvedValue(undefined);
    mockedBidForms.fillFormFromProfile.mockResolvedValue({ form: FORM, unfilled: [] });
    mockedBidForms.getBidPacketByOpportunity.mockImplementation(async (businessId: number) =>
      businessId === 1
        ? {
            id: 1,
            businessId: 1,
            opportunityId: 4,
            status: "draft",
            completeness: { total: 11, done: 3, blocked: 1, missing: ["Company document: business license missing"] },
            createdAt: new Date(),
            updatedAt: new Date(),
          }
        : null,
    );
    mockedBidForms.assemblePacket.mockResolvedValue({
      packet: {
        id: 1,
        businessId: 1,
        opportunityId: 4,
        status: "draft",
        completeness: { total: 11, done: 3, blocked: 1, missing: ["Company document: business license missing"] },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      missing: ["Company document: business license missing"],
    });

    mockedBidOutreach.getOutreachDrafts.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [DRAFT] : [],
    );
    mockedBidOutreach.getOutreachDraftById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? DRAFT : null,
    );
    mockedBidOutreach.createOutreachDraft.mockResolvedValue(4);
    mockedBidOutreach.updateOutreachDraft.mockResolvedValue(undefined);
    mockedBidOutreach.deleteOutreachDraft.mockResolvedValue(undefined);
    mockedBidOutreach.draftOutreach.mockResolvedValue(DRAFT);
    mockedBidOutreach.approveOutreach.mockResolvedValue({ ...DRAFT, status: "approved" });
    mockedBidOutreach.declineOutreach.mockResolvedValue({ ...DRAFT, status: "declined" });
    mockedBidOutreach.sendOutreach.mockResolvedValue({
      sent: false,
      reason: "not_configured",
      missingVars: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"],
    });
  });

  it("bidDocs.list/get are business-scoped; cross-tenant get is NOT_FOUND", async () => {
    const b1 = callerFor(ownerUser);
    const b2 = callerFor(b2OwnerUser);
    expect((await b1.bidDocs.list({})).length).toBe(1);
    expect(await b2.bidDocs.list({})).toEqual([]);
    expect((await b1.bidDocs.get({ id: 1 })).fileName).toContain("solicitation");
    await expectCode(b2.bidDocs.get({ id: 1 }), "NOT_FOUND");
  });

  it("bidDocs.upload validates the opportunity and stores the file", async () => {
    const b1 = callerFor(ownerUser);
    const uploaded = await b1.bidDocs.upload({
      opportunityId: 4,
      kind: "solicitation",
      fileName: "solicitation.txt",
      base64: Buffer.from("Bids due December 16, 2026.").toString("base64"),
      contentType: "text/plain",
    });
    expect(uploaded.id).toBe(1);
    expect(mockedBidDocs.saveBidDocument).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: 1, opportunityId: 4, kind: "solicitation" }),
    );
    await expectCode(
      b1.bidDocs.upload({
        opportunityId: 999,
        kind: "solicitation",
        fileName: "x.txt",
        base64: "aGVsbG8=",
        contentType: "text/plain",
      }),
      "NOT_FOUND",
    );
  });

  it("bidDocs.takeoffCandidates returns deterministic candidates with source lines", async () => {
    const b1 = callerFor(ownerUser);
    const result = await b1.bidDocs.takeoffCandidates({ id: 1 });
    expect(result.documentId).toBe(1);
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates.find((c) => c.label === "Remove and replace concrete curb")?.quantity).toBe(250);
    await expectCode(callerFor(b2OwnerUser).bidDocs.takeoffCandidates({ id: 1 }), "NOT_FOUND");
  });

  it("bidDocs.extractText stores the extraction result", async () => {
    const b1 = callerFor(ownerUser);
    const result = await b1.bidDocs.extractText({ id: 1 });
    expect(result.method).toBe("text");
    expect(result.text).toContain("Bid bond");
    expect(mockedBidDocs.extractBidDocumentText).toHaveBeenCalledWith(1, 1);
  });

  it("bidTakeoffs.list/create/link/applyToEstimate are business-scoped", async () => {
    const b1 = callerFor(ownerUser);
    const b2 = callerFor(b2OwnerUser);
    expect((await b1.bidTakeoffs.list({ opportunityId: 4 })).length).toBe(1);
    await expectCode(b2.bidTakeoffs.list({ opportunityId: 4 }), "NOT_FOUND");
    const created = await b1.bidTakeoffs.create({
      opportunityId: 4,
      label: "LED light fixtures",
      quantity: 12,
      unit: "ea",
    });
    expect(created.id).toBe(1);
    expect(mockedBidTakeoffs.createBidTakeoff).toHaveBeenCalledWith(
      expect.objectContaining({ label: "LED light fixtures", unitPrice: null }),
    );
    const linked = await b1.bidTakeoffs.linkPriceBook({ id: 1, priceBookItemId: 15 });
    expect(linked?.unitPrice).toBe("185.00");
    expect(linked?.lineTotal).toBe("555.00");
    const applied = await b1.bidTakeoffs.applyToEstimate({ id: 1, estimateId: 1 });
    expect(applied.priceNote).toBeNull();
    expect(mockedBidTakeoffs.applyTakeoffToEstimate).toHaveBeenCalledWith(1, 1, 1);
    await expectCode(b2.bidTakeoffs.get({ id: 1 }), "NOT_FOUND");
  });

  it("bidTakeoffs.create snapshots the current book price when linked", async () => {
    const b1 = callerFor(ownerUser);
    await b1.bidTakeoffs.create({
      opportunityId: 4,
      label: "Paint + primer",
      quantity: 3,
      unit: "ea",
      priceBookItemId: 15,
    });
    expect(mockedBidTakeoffs.createBidTakeoff).toHaveBeenCalledWith(
      expect.objectContaining({ priceBookItemId: 15, unitPrice: "185.00" }),
    );
  });

  it("bidTakeoffs.create rejects an inactive price-book item", async () => {
    mockedDb.getPriceBookItemById.mockResolvedValueOnce({
      id: 15,
      name: "Old item",
      unitPrice: "10.00",
      active: false,
    } as never);
    const b1 = callerFor(ownerUser);
    await expectCode(
      b1.bidTakeoffs.create({ opportunityId: 4, label: "X", quantity: 1, unit: "ea", priceBookItemId: 15 }),
      "BAD_REQUEST",
    );
  });

  it("bidChecklist.generateFromSolicitation returns candidates with evidence; confirm creates rows", async () => {
    const b1 = callerFor(ownerUser);
    const generated = await b1.bidChecklist.generateFromSolicitation({ documentId: 1 });
    expect(generated.opportunityId).toBe(4);
    expect(generated.candidates.length).toBeGreaterThan(0);
    expect(generated.candidates.every((c) => c.evidence.length > 0)).toBe(true);
    expect(generated.candidates.find((c) => c.title === "Bid bond (5%)")).toBeDefined();
    const rows = await b1.bidChecklist.confirm({
      opportunityId: 4,
      items: generated.candidates.slice(0, 2).map((c) => ({
        category: c.category,
        title: c.title,
        detail: c.detail,
        dueAt: c.dueAt,
        sourceDocumentId: 1,
      })),
    });
    expect(rows).toHaveLength(2);
    expect(mockedBidForms.confirmChecklistCandidates).toHaveBeenCalledWith(
      1,
      4,
      expect.arrayContaining([expect.objectContaining({ title: "Bid bond (5%)" })]),
    );
    await expectCode(callerFor(b2OwnerUser).bidChecklist.generateFromSolicitation({ documentId: 1 }), "NOT_FOUND");
  });

  it("bidChecklist.update/delete enforce ownership", async () => {
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.bidChecklist.update({ id: 1, status: "done" }), "NOT_FOUND");
    await expectCode(b2.bidChecklist.delete({ id: 1 }), "NOT_FOUND");
    const b1 = callerFor(ownerUser);
    expect(await b1.bidChecklist.delete({ id: 1 })).toEqual({ deleted: true });
  });

  it("bidForms.fill returns the form + unfilled fields; update enforces transitions", async () => {
    const b1 = callerFor(ownerUser);
    const { form, unfilled } = await b1.bidForms.fill({ opportunityId: 4, formKey: "bid_form" });
    expect(form.formKey).toBe("bid_form");
    expect(unfilled).toEqual([]);
    const ready = await b1.bidForms.update({ id: 1, status: "ready" });
    expect(ready.id).toBe(1);
    expect(mockedBidForms.updateBidForm).toHaveBeenCalledWith(1, 1, expect.objectContaining({ status: "ready" }));
    await expectCode(b1.bidForms.update({ id: 1, status: "draft" }), "BAD_REQUEST");
    await expectCode(callerFor(b2OwnerUser).bidForms.get({ id: 1 }), "NOT_FOUND");
  });

  it("companyDocs CRUD is business-scoped; delete is admin-only", async () => {
    const b1 = callerFor(ownerUser);
    const b2 = callerFor(b2OwnerUser);
    expect((await b1.companyDocs.list({})).length).toBe(1);
    expect(await b2.companyDocs.list({})).toEqual([]);
    await expectCode(b2.companyDocs.get({ id: 1 }), "NOT_FOUND");
    const office = callerFor(officeUser);
    await expectCode(office.companyDocs.delete({ id: 1 }), "FORBIDDEN");
    expect(await b1.companyDocs.delete({ id: 1 })).toEqual({ deleted: true });
  });

  it("bidOutreach.createDraft/approve/send: send refuses honestly when unconfigured", async () => {
    const b1 = callerFor(ownerUser);
    const draft = await b1.bidOutreach.createDraft({
      opportunityId: 4,
      kind: "sub",
      recipientName: "Great Lakes Builders",
      recipientContact: "estimating@greatlakesbuilders.example",
    });
    expect(draft?.status).toBe("draft");
    const approved = await b1.bidOutreach.approve({ id: 1 });
    expect(approved?.status).toBe("approved");
    const sent = await b1.bidOutreach.send({ id: 1 });
    expect(sent.result).toEqual({
      sent: false,
      reason: "not_configured",
      missingVars: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"],
    });
    expect(sent.statusBeforeSend).toBe("draft");
    await expectCode(callerFor(b2OwnerUser).bidOutreach.get({ id: 1 }), "NOT_FOUND");
  });

  it("bidOutreach.approve/send are admin-only", async () => {
    const office = callerFor(officeUser);
    await expectCode(office.bidOutreach.approve({ id: 1 }), "FORBIDDEN");
    await expectCode(office.bidOutreach.send({ id: 1 }), "FORBIDDEN");
  });

  it("bidPackets.assemble never marks assembled while anything is missing", async () => {
    const b1 = callerFor(ownerUser);
    const { packet, missing } = await b1.bidPackets.assemble({ opportunityId: 4 });
    expect(packet?.status).toBe("draft");
    expect(missing).toContain("Company document: business license missing");
    await expectCode(callerFor(b2OwnerUser).bidPackets.get({ opportunityId: 4 }), "NOT_FOUND");
  });

  it("bidPackets.exportPdf returns a base64 PDF built from the live rows", async () => {
    const b1 = callerFor(ownerUser);
    const result = await b1.bidPackets.exportPdf({ opportunityId: 4 });
    expect(result.fileName).toBe("bid-packet-4.pdf");
    expect(result.packetStatus).toBe("draft");
    const bytes = Buffer.from(result.base64, "base64");
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(extractTextFromPdfBytes(bytes).text).toContain("BID PACKET");
    expect(extractTextFromPdfBytes(bytes).text).toContain("Wayne County");
  });

  it("unauthenticated callers are rejected", async () => {
    const anon = callerFor(null);
    await expectCode(anon.bidDocs.list({}), "UNAUTHORIZED");
    await expectCode(anon.bidPackets.get({ opportunityId: 4 }), "UNAUTHORIZED");
  });
});
