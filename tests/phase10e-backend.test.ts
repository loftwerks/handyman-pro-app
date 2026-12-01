/**
 * Phase 10E — backend (MOCKED db).
 *
 * Covers the pure functions directly (document generators incl.
 * placeholders + no-invented-facts + contract refusal on missing
 * fields, change-order versioning/supersede, pay-app ledger math,
 * material-order $0-line rule, template rendering, PDF bytes,
 * digest builder incl. empty-day digest + idempotency + 7-day
 * deadline window) and the jobDocuments / documentTemplates /
 * jobFolders / nightlyDigest routers against in-memory mocks of
 * the 10E data layer. The live proofs (real db + real routers) are
 * in tests/phase10e-backend-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import {
  buildChangeOrder,
  buildContract,
  buildMaterialOrder,
  buildPayApp,
  generateJobDocumentPdf,
  nextChangeOrderVersion,
  renderTemplate,
  resolveMaterialLine,
} from "../server/jobDocuments";
import { buildNightlyDigest, type DigestInputs } from "../server/nightlyDigest";
import {
  documentTemplatesRouter,
  jobDocumentsRouter,
  jobFoldersRouter,
  nightlyDigestRouter,
} from "../server/phase10eRouters";
import type {
  BidOpportunity,
  Client,
  Estimate,
  Invoice,
  JobDocument,
  Lead,
  OutboundMessage,
  Payment,
  PhoneCall,
  PriceBookItem,
  ReviewResponse,
  ServiceRequest,
  SocialPost,
} from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getBusinessSettings: fn(),
    getClientById: fn(),
    getServiceRequestById: fn(),
    getEstimateById: fn(),
    getEstimates: fn(),
    getEstimatesForServiceRequest: fn(),
    getInvoicesForServiceRequest: fn(),
    getInvoices: fn(),
    getPayments: fn(),
    getPriceBookItems: fn(),
    getJobDocuments: fn(),
    getJobDocumentById: fn(),
    getLatestChangeOrder: fn(),
    createJobDocument: fn(),
    updateJobDocument: fn(),
    getDocumentTemplates: fn(),
    getDocumentTemplateById: fn(),
    getDefaultDocumentTemplate: fn(),
    createDocumentTemplate: fn(),
    updateDocumentTemplate: fn(),
    getNightlyDigestByDate: fn(),
    getLatestNightlyDigest: fn(),
    upsertNightlyDigest: fn(),
    getLeads: fn(),
    getServiceRequests: fn(),
    getUnansweredEstimates: fn(),
    getOverdueInvoices: fn(),
    getSocialPosts: fn(),
    getReviewResponses: fn(),
    getClientCommunications: fn(),
    getJobPhotos: fn(),
    getLeadByServiceRequestId: fn(),
    getIntegrationSettings: fn(),
    createMessageDelivery: fn(),
    getDb: fn(),
  };
});

vi.mock("../server/bidBoard", () => ({
  getBidOpportunities: vi.fn(),
  getBidOpportunityById: vi.fn(),
}));

vi.mock("../server/bidDocs", () => ({
  getBidDocuments: vi.fn(),
}));

vi.mock("../server/bidTakeoffs", () => ({
  getBidTakeoffs: vi.fn(),
}));

vi.mock("../server/bidForms", () => ({
  getBidChecklistItems: vi.fn(),
  getBidForms: vi.fn(),
}));

vi.mock("../server/receptionist", () => ({
  getPhoneCalls: vi.fn(),
  getPhoneCallsForClient: vi.fn(),
}));

vi.mock("../server/followUp", () => ({
  getOutboundMessages: vi.fn(),
}));

import { getBidOpportunities, getBidOpportunityById } from "../server/bidBoard";
import { getBidDocuments } from "../server/bidDocs";
import { getBidTakeoffs } from "../server/bidTakeoffs";
import { getBidChecklistItems, getBidForms } from "../server/bidForms";
import { getPhoneCalls, getPhoneCallsForClient } from "../server/receptionist";
import { getOutboundMessages } from "../server/followUp";

const mockedDb = vi.mocked(db);
const mockedGetBidOpportunities = vi.mocked(getBidOpportunities);
const mockedGetBidOpportunityById = vi.mocked(getBidOpportunityById);
const mockedGetBidDocuments = vi.mocked(getBidDocuments);
const mockedGetBidTakeoffs = vi.mocked(getBidTakeoffs);
const mockedGetBidChecklistItems = vi.mocked(getBidChecklistItems);
const mockedGetBidForms = vi.mocked(getBidForms);
const mockedGetPhoneCalls = vi.mocked(getPhoneCalls);
const mockedGetPhoneCallsForClient = vi.mocked(getPhoneCallsForClient);
const mockedGetOutboundMessages = vi.mocked(getOutboundMessages);

const testRouter = router({
  jobDocuments: jobDocumentsRouter,
  documentTemplates: documentTemplatesRouter,
  jobFolders: jobFoldersRouter,
  nightlyDigest: nightlyDigestRouter,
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
const techUser = makeUser({ id: 10, openId: "tech-openid", email: "tech@example.com", role: "technician" });

function callerFor(user: UserRow | null, ip = "203.0.113.1") {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
    res,
  } as unknown as TrpcContext;
  return testRouter.createCaller(ctx);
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

// --- Shared fixtures -------------------------------------------------------

const business = { name: "HandyPro Demo Co.", phone: "313-555-0100", email: "office@demo.handyman", address: "1000 Woodward Ave, Detroit, MI 48226" };
const client = { name: "Marcus Johnson", email: "marcus.johnson@example.com", address: "1420 W Grand Blvd", city: "Detroit", state: "MI", zipCode: "48226" };
const job = { title: "Fix leaking kitchen faucet", address: "1420 W Grand Blvd", description: "Kitchen faucet drips constantly." };
const estimate = {
  estimateNumber: "EST-DEMO-0006",
  lineItems: [
    { description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75 },
    { description: "Labor — faucet repair (2 hrs)", quantity: 2, unitPrice: 45 },
  ],
  subtotal: "165.00",
  taxAmount: "9.90",
  total: "174.90",
  terms: "Valid 30 days from send date.",
};

function fakeJobRow() {
  return {
    id: 1,
    businessId: 1,
    clientId: 1,
    title: job.title,
    address: job.address,
    description: job.description,
    status: "completed",
  } as unknown as ServiceRequest;
}

function fakeClientRow() {
  return { id: 1, businessId: 1, ...client } as unknown as Client;
}

function fakeDocRow(overrides: Partial<JobDocument> = {}): JobDocument {
  return {
    id: 101,
    businessId: 1,
    jobId: 1,
    kind: "contract",
    title: "Contract — Fix leaking kitchen faucet",
    content: buildContract({ business, client, job, estimate }),
    status: "draft",
    version: 1,
    supersedesId: null,
    createdByUserId: 1,
    approvedByUserId: null,
    approvedAt: null,
    sentAt: null,
    signedAt: null,
    signedByName: null,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    updatedAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  } as JobDocument;
}

beforeEach(() => {
  vi.clearAllMocks();
  // No email provider in the test env: sends must refuse honestly.
  delete process.env.SENDGRID_API_KEY;
  delete process.env.SENDGRID_FROM_EMAIL;
  delete process.env.SENDGRID_FROM_NAME;
  // Default empty collections for the digest collector.
  mockedGetPhoneCalls.mockResolvedValue([]);
  mockedGetBidOpportunities.mockResolvedValue([]);
  mockedGetOutboundMessages.mockResolvedValue([]);
  mockedDb.getLeads.mockResolvedValue([]);
  mockedDb.getServiceRequests.mockResolvedValue([]);
  mockedDb.getEstimates.mockResolvedValue([]);
  mockedDb.getInvoices.mockResolvedValue([]);
  mockedDb.getPayments.mockResolvedValue([]);
  mockedDb.getSocialPosts.mockResolvedValue([]);
  mockedDb.getReviewResponses.mockResolvedValue([]);
  mockedDb.getJobDocuments.mockResolvedValue([]);
  mockedDb.getUnansweredEstimates.mockResolvedValue([]);
  mockedDb.getOverdueInvoices.mockResolvedValue([]);
  mockedDb.getBusinessSettings.mockResolvedValue({ timezone: "America/New_York" } as never);
});

// --- Pure builders ---------------------------------------------------------

describe("renderTemplate", () => {
  it("substitutes known placeholders and leaves unknown ones verbatim + unresolved", () => {
    const { text, unresolved } = renderTemplate("Hi {{clientName}}, job {{jobTitle}} at {{jobAddress}}. Ref {{mystery}}.", {
      clientName: "Marcus Johnson",
      jobTitle: "Fix faucet",
      jobAddress: null,
    });
    expect(text).toContain("Hi Marcus Johnson, job Fix faucet at {{jobAddress}}.");
    expect(text).toContain("Ref {{mystery}}.");
    expect(unresolved).toEqual(expect.arrayContaining(["jobAddress", "mystery"]));
  });

  it("returns no unresolved when every placeholder has a value", () => {
    const { text, unresolved } = renderTemplate("{{businessName}} — {{total}}", { businessName: "Acme", total: "$174.90" });
    expect(text).toBe("Acme — $174.90");
    expect(unresolved).toEqual([]);
  });
});

describe("buildContract", () => {
  it("builds from real estimate lines with totals and no placeholders", () => {
    const content = buildContract({ business, client, job, estimate });
    expect(content.lines).toHaveLength(2);
    expect(content.lines[0]).toEqual({ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75, total: 75 });
    expect(content.totals).toEqual([
      { label: "Subtotal", value: "$165.00" },
      { label: "Tax", value: "$9.90" },
      { label: "Total", value: "$174.90" },
    ]);
    expect(content.placeholders).toEqual([]);
    expect(content.needsReview).toBe(false);
    expect(content.paragraphs.join(" ")).toContain("Marcus Johnson");
  });

  it("refuses without client name, job address and scope lines — naming each", () => {
    expect(() => buildContract({ business, client: { name: "" }, job: { title: "X" }, estimate: null })).toThrow(
      /missing client name, job address, scope lines/,
    );
    expect(() => buildContract({ business, client, job, estimate: null })).toThrow(/scope lines/);
    expect(() => buildContract({ business, client: { name: "Marcus Johnson" }, job: { title: "X" }, estimate })).toThrow(/job address/);
  });

  it("uses the estimate terms when present and flags missing business contact", () => {
    const content = buildContract({ business: { name: "Acme", phone: null, email: null }, client, job, estimate });
    expect(content.paragraphs.join(" ")).toContain("Valid 30 days from send date.");
    expect(content.placeholders).toContain("[business phone not on file]");
    expect(content.needsReview).toBe(true);
  });

  it("renders a default template body and reports unresolved placeholders", () => {
    const content = buildContract({
      business,
      client,
      job,
      estimate,
      templateBody: "Agreement with {{clientName}} for {{jobTitle}}. Contact {{businessFax}}.",
    });
    expect(content.paragraphs[0]).toContain("Agreement with Marcus Johnson for Fix leaking kitchen faucet.");
    expect(content.paragraphs[0]).toContain("{{businessFax}}");
    expect(content.placeholders).toContain("[businessFax not on file]");
    expect(content.needsReview).toBe(true);
  });
});

describe("buildChangeOrder + versioning", () => {
  it("nextChangeOrderVersion increments from 0 and from a previous version", () => {
    expect(nextChangeOrderVersion(null)).toBe(1);
    expect(nextChangeOrderVersion(0)).toBe(1);
    expect(nextChangeOrderVersion(1)).toBe(2);
    expect(nextChangeOrderVersion(3)).toBe(4);
  });

  it("computes net change + revised total and notes the superseded version", () => {
    const content = buildChangeOrder({
      business,
      client,
      job,
      estimate,
      previousVersion: 1,
      changes: [{ description: "Add shut-off valve replacement", quantity: 1, unitPrice: 45 }],
      reason: "Valve seized",
    });
    expect(content.heading).toContain("Change Order 2");
    expect(content.totals).toEqual([
      { label: "Net change", value: "$45.00" },
      { label: "Revised contract total", value: "$219.90" },
    ]);
    expect(content.paragraphs.join(" ")).toContain("Supersedes change order 1.");
    expect(content.needsReview).toBe(false);
  });

  it("empty change list is a named placeholder + needsReview, never invented scope", () => {
    const content = buildChangeOrder({ business, client, job, estimate, previousVersion: 0, changes: [] });
    expect(content.lines).toEqual([]);
    expect(content.placeholders).toContain("[no change lines supplied — add the changed scope before sending]");
    expect(content.needsReview).toBe(true);
  });

  it("a change line with no price is a $0 line with a named placeholder", () => {
    const content = buildChangeOrder({
      business,
      client,
      job,
      estimate,
      previousVersion: 0,
      changes: [{ description: "Extra trim work", quantity: 2, unitPrice: null }],
    });
    expect(content.lines).toEqual([{ description: "Extra trim work", quantity: 2, unitPrice: 0, total: 0 }]);
    expect(content.placeholders).toContain('[no price supplied for "Extra trim work" — $0 line]');
    expect(content.totals[0]).toEqual({ label: "Net change", value: "$0.00" });
  });
});

describe("buildPayApp", () => {
  const paidInvoice = {
    id: 1,
    invoiceNumber: "INV-DEMO-0001",
    status: "paid",
    total: "174.90",
    amountPaid: "174.90",
  } as unknown as Invoice;
  const sentInvoice = {
    id: 2,
    invoiceNumber: "INV-DEMO-0005",
    status: "sent",
    total: "302.10",
    amountPaid: "0.00",
  } as unknown as Invoice;
  const cancelledInvoice = {
    id: 3,
    invoiceNumber: "INV-DEMO-0009",
    status: "cancelled",
    total: "999.00",
    amountPaid: "0.00",
  } as unknown as Invoice;

  it("computes billed / paid / balance from the ledger, excluding cancelled invoices", () => {
    const content = buildPayApp({ business, client, job, invoices: [paidInvoice, sentInvoice, cancelledInvoice] });
    expect(content.totals).toEqual([
      { label: "Billed to date", value: "$477.00" },
      { label: "Previously paid", value: "$174.90" },
      { label: "Balance due (amount requested)", value: "$302.10" },
    ]);
    expect(content.lines).toHaveLength(2);
    expect(content.needsReview).toBe(false);
  });

  it("no invoices on file is zeros + a named placeholder, never an invented amount", () => {
    const content = buildPayApp({ business, client, job, invoices: [] });
    expect(content.totals).toEqual([
      { label: "Billed to date", value: "$0.00" },
      { label: "Previously paid", value: "$0.00" },
      { label: "Balance due (amount requested)", value: "$0.00" },
    ]);
    expect(content.placeholders).toContain("[no invoices on file for this job yet — nothing billed to date]");
    expect(content.needsReview).toBe(true);
  });
});

describe("resolveMaterialLine + buildMaterialOrder", () => {
  const bookItem = {
    id: 7,
    businessId: 1,
    type: "material",
    name: "Faucet cartridge",
    unitPrice: "80.00",
    active: true,
  } as unknown as PriceBookItem;
  const serviceItem = {
    id: 8,
    businessId: 1,
    type: "service",
    name: "Faucet repair labour",
    unitPrice: "45.00",
    active: true,
  } as unknown as PriceBookItem;
  const inactiveItem = { ...bookItem, id: 9, name: "Old cartridge", active: false } as unknown as PriceBookItem;

  it("linked material line uses the CURRENT price-book price, not the snapshot", () => {
    const resolved = resolveMaterialLine(
      { description: "Faucet cartridge", quantity: 2, priceBookItemId: 7, unitPrice: 75 },
      [bookItem],
    );
    expect(resolved.line).toEqual({
      description: "Faucet cartridge",
      quantity: 2,
      unitPrice: 80,
      total: 160,
      note: 'current price-book price for "Faucet cartridge"',
    });
  });

  it("linked service item is excluded with a reason, never ordered as a material", () => {
    const resolved = resolveMaterialLine(
      { description: "Labour", quantity: 2, priceBookItemId: 8, unitPrice: 45 },
      [serviceItem],
    );
    expect(resolved.excluded?.reason).toContain("is a service, not a material");
    expect(resolved.line).toBeUndefined();
  });

  it("inactive item falls back to the snapshot price with a note", () => {
    const resolved = resolveMaterialLine(
      { description: "Old cartridge", quantity: 1, priceBookItemId: 9, unitPrice: 60 },
      [inactiveItem],
    );
    expect(resolved.line?.unitPrice).toBe(60);
    expect(resolved.line?.note).toContain("inactive");
  });

  it("a line with no price at all is a $0 line with a named placeholder", () => {
    const resolved = resolveMaterialLine({ description: "Mystery part", quantity: 1 }, []);
    expect(resolved.placeholder).toContain("no price on file");
    const content = buildMaterialOrder({
      business,
      client,
      job,
      estimate: {
        ...estimate,
        lineItems: [{ description: "Mystery part", quantity: 1, unitPrice: 0 }],
      },
      priceBookItems: [],
    });
    expect(content.lines[0].unitPrice).toBe(0);
    expect(content.needsReview).toBe(true);
  });

  it("buildMaterialOrder derives lines from the estimate, excluding service-linked lines", () => {
    const content = buildMaterialOrder({
      business,
      client,
      job,
      estimate: {
        ...estimate,
        lineItems: [
          { description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75, priceBookItemId: 7 },
          { description: "Labor — faucet repair (2 hrs)", quantity: 2, unitPrice: 45, priceBookItemId: 8 },
        ],
      },
      priceBookItems: [bookItem, serviceItem],
    });
    expect(content.lines).toHaveLength(1);
    expect(content.lines[0].description).toContain("Faucet cartridge");
    expect(content.lines[0].unitPrice).toBe(80);
    expect(content.excludedLines).toHaveLength(1);
    expect(content.totals).toEqual([{ label: "Order total", value: "$80.00" }]);
  });

  it("no estimate and no supplied lines is a named placeholder, never an invented order", () => {
    const content = buildMaterialOrder({ business, client, job, estimate: null, priceBookItems: [] });
    expect(content.lines).toEqual([]);
    expect(content.placeholders).toContain("[no material lines found — select material lines from the estimate]");
    expect(content.needsReview).toBe(true);
  });
});

describe("generateJobDocumentPdf", () => {
  it("returns real %PDF- bytes containing the title and totals", () => {
    const doc = fakeDocRow();
    const pdf = generateJobDocumentPdf({ document: doc, business, client, job });
    expect(pdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(pdf.length).toBeGreaterThan(1000);
    const text = pdf.toString("latin1");
    expect(text).toContain("Contract");
    expect(text).toContain("174.90");
    expect(text).toContain("Marcus Johnson");
  });

  it("a signed document states plainly the signature is staff-recorded, not cryptographic", () => {
    const doc = fakeDocRow({ status: "signed", signedByName: "Marcus Johnson", signedAt: new Date("2026-12-01T12:00:00Z") });
    const text = generateJobDocumentPdf({ document: doc, business, client, job }).toString("latin1");
    expect(text).toContain("staff-recorded signature");
    expect(text).toContain("not a cryptographic signature");
  });
});

// --- Routers (mocked db) ---------------------------------------------------

function mockJobContext() {
  mockedDb.getServiceRequestById.mockResolvedValue(fakeJobRow());
  mockedDb.getClientById.mockResolvedValue(fakeClientRow());
  mockedDb.getBusinessSettings.mockResolvedValue({ businessName: business.name, phone: business.phone, email: business.email, address: business.address, timezone: "America/New_York" } as never);
  mockedDb.getDefaultDocumentTemplate.mockResolvedValue(null);
  mockedDb.getEstimatesForServiceRequest.mockResolvedValue([
    { id: 6, estimateNumber: "EST-DEMO-0006", lineItems: estimate.lineItems, subtotal: "165.00", taxAmount: "9.90", total: "174.90", terms: estimate.terms } as unknown as Estimate,
  ]);
  mockedDb.getEstimates.mockResolvedValue([]);
  mockedDb.getInvoicesForServiceRequest.mockResolvedValue([]);
  mockedDb.getPriceBookItems.mockResolvedValue([]);
}

describe("jobDocuments router", () => {
  it("generate builds a draft contract from real job data", async () => {
    mockJobContext();
    mockedDb.createJobDocument.mockResolvedValue(101);
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow());
    const caller = callerFor(ownerUser);
    const doc = await caller.jobDocuments.generate({ jobId: 1, kind: "contract" });
    expect(doc?.status).toBe("draft");
    expect(doc?.content?.totals).toContainEqual({ label: "Total", value: "$174.90" });
    expect(mockedDb.createJobDocument).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: 1, jobId: 1, kind: "contract", status: "draft", version: 1, supersedesId: null }),
    );
  });

  it("generate refuses a contract without scope lines (BAD_REQUEST naming them)", async () => {
    mockJobContext();
    mockedDb.getEstimatesForServiceRequest.mockResolvedValue([]);
    const caller = callerFor(ownerUser);
    await expectCode(caller.jobDocuments.generate({ jobId: 1, kind: "contract" }), "BAD_REQUEST");
    expect(mockedDb.createJobDocument).not.toHaveBeenCalled();
  });

  it("generate versions a change order and links supersedesId", async () => {
    mockJobContext();
    mockedDb.getLatestChangeOrder.mockResolvedValue(fakeDocRow({ id: 201, kind: "change_order", version: 1, status: "approved" }));
    mockedDb.createJobDocument.mockResolvedValue(202);
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ id: 202, kind: "change_order", version: 2, supersedesId: 201 }));
    const caller = callerFor(ownerUser);
    const doc = await caller.jobDocuments.generate({
      jobId: 1,
      kind: "change_order",
      changes: [{ description: "Add valve", quantity: 1, unitPrice: 45 }],
    });
    expect(doc?.version).toBe(2);
    expect(doc?.supersedesId).toBe(201);
  });

  it("generate on a missing job is NOT_FOUND; tech can generate drafts", async () => {
    mockedDb.getServiceRequestById.mockResolvedValue(null);
    const caller = callerFor(ownerUser);
    await expectCode(caller.jobDocuments.generate({ jobId: 999, kind: "pay_app" }), "NOT_FOUND");
    mockJobContext();
    mockedDb.createJobDocument.mockResolvedValue(103);
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ id: 103, kind: "pay_app" }));
    const tech = callerFor(techUser);
    const doc = await tech.jobDocuments.generate({ jobId: 1, kind: "pay_app" });
    expect(doc?.status).toBe("draft");
  });

  it("approve / decline / void enforce the state machine (BAD_REQUEST on wrong state)", async () => {
    const caller = callerFor(ownerUser);
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ status: "draft" }));
    mockedDb.updateJobDocument.mockResolvedValue(fakeDocRow({ status: "approved", approvedByUserId: 1 }));
    const approved = await caller.jobDocuments.approve({ id: 101 });
    expect(approved?.status).toBe("approved");
    expect(mockedDb.updateJobDocument).toHaveBeenCalledWith(1, 101, expect.objectContaining({ status: "approved", approvedByUserId: 1 }));

    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ status: "approved" }));
    await expectCode(caller.jobDocuments.approve({ id: 101 }), "BAD_REQUEST");
    mockedDb.updateJobDocument.mockResolvedValue(fakeDocRow({ status: "void" }));
    const voided = await caller.jobDocuments.void({ id: 101 });
    expect(voided?.status).toBe("void");

    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ status: "void" }));
    await expectCode(caller.jobDocuments.decline({ id: 101 }), "BAD_REQUEST");
    await expectCode(caller.jobDocuments.void({ id: 101 }), "BAD_REQUEST");
  });

  it("tech cannot approve/decline/void/send/sign (FORBIDDEN); cross-tenant get is NOT_FOUND", async () => {
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow());
    const tech = callerFor(techUser);
    await expectCode(tech.jobDocuments.approve({ id: 101 }), "FORBIDDEN");
    await expectCode(tech.jobDocuments.decline({ id: 101 }), "FORBIDDEN");
    await expectCode(tech.jobDocuments.void({ id: 101 }), "FORBIDDEN");
    await expectCode(tech.jobDocuments.send({ id: 101 }), "FORBIDDEN");
    await expectCode(tech.jobDocuments.sign({ id: 101, signerName: "Marcus" }), "FORBIDDEN");

    mockedDb.getJobDocumentById.mockResolvedValue(null);
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.jobDocuments.get({ id: 101 }), "NOT_FOUND");
  });

  it("send on an approved document refuses honestly not_configured and the row stays approved", async () => {
    mockJobContext();
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ status: "approved" }));
    const caller = callerFor(ownerUser);
    const result = await caller.jobDocuments.send({ id: 101 });
    expect(result).toEqual({ sent: false, reason: "not_configured", missingVars: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"] });
    expect(mockedDb.updateJobDocument).not.toHaveBeenCalled();
  });

  it("send on a draft is BAD_REQUEST; sign only works from sent (staff-recorded)", async () => {
    mockJobContext();
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ status: "draft" }));
    const caller = callerFor(ownerUser);
    await expectCode(caller.jobDocuments.send({ id: 101 }), "BAD_REQUEST");
    await expectCode(caller.jobDocuments.sign({ id: 101, signerName: "Marcus" }), "BAD_REQUEST");

    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow({ status: "sent" }));
    mockedDb.updateJobDocument.mockResolvedValue(fakeDocRow({ status: "signed", signedByName: "Marcus Johnson" }));
    const signed = await caller.jobDocuments.sign({ id: 101, signerName: "Marcus Johnson" });
    expect(signed?.status).toBe("signed");
    expect(signed?.signedByName).toBe("Marcus Johnson");
  });

  it("exportPdf returns real %PDF- base64", async () => {
    mockJobContext();
    mockedDb.getJobDocumentById.mockResolvedValue(fakeDocRow());
    const caller = callerFor(ownerUser);
    const out = await caller.jobDocuments.exportPdf({ id: 101 });
    expect(out.contentType).toBe("application/pdf");
    expect(out.base64.startsWith("JVBERi0")).toBe(true);
    expect(Buffer.from(out.base64, "base64").subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
  });
});

describe("documentTemplates router", () => {
  it("create/list/update round-trip; cross-tenant get is NOT_FOUND", async () => {
    const caller = callerFor(ownerUser);
    mockedDb.createDocumentTemplate.mockResolvedValue(55);
    mockedDb.getDocumentTemplateById.mockResolvedValue({
      id: 55,
      businessId: 1,
      kind: "contract",
      name: "Standard",
      bodyTemplate: "Hi {{clientName}}",
      isDefault: true,
    } as never);
    const created = await caller.documentTemplates.create({ kind: "contract", name: "Standard", bodyTemplate: "Hi {{clientName}}", isDefault: true });
    expect(created?.id).toBe(55);
    expect(mockedDb.createDocumentTemplate).toHaveBeenCalledWith(expect.objectContaining({ businessId: 1, kind: "contract", isDefault: true }));

    mockedDb.getDocumentTemplates.mockResolvedValue([created] as never);
    expect(await caller.documentTemplates.list({ kind: "contract" })).toHaveLength(1);

    mockedDb.updateDocumentTemplate.mockResolvedValue({ ...created, name: "Renamed" } as never);
    const updated = await caller.documentTemplates.update({ id: 55, name: "Renamed" });
    expect((updated as { name: string }).name).toBe("Renamed");

    mockedDb.getDocumentTemplateById.mockResolvedValue(null);
    await expectCode(callerFor(b2OwnerUser).documentTemplates.get({ id: 55 }), "NOT_FOUND");
    await expectCode(callerFor(techUser).documentTemplates.create({ kind: "contract", name: "X", bodyTemplate: "Y" }), "FORBIDDEN");
  });
});

describe("jobFolders router", () => {
  function mockFolderBase() {
    mockedDb.getServiceRequestById.mockResolvedValue(fakeJobRow());
    mockedDb.getClientById.mockResolvedValue(fakeClientRow());
    mockedDb.getEstimatesForServiceRequest.mockResolvedValue([
      { id: 6, estimateNumber: "EST-DEMO-0006", total: "174.90" } as unknown as Estimate,
    ]);
    mockedDb.getInvoicesForServiceRequest.mockResolvedValue([
      { id: 1, invoiceNumber: "INV-DEMO-0001", total: "174.90", status: "paid" } as unknown as Invoice,
    ]);
    mockedDb.getPayments.mockResolvedValue([{ id: 1, amount: "174.90", status: "completed" } as unknown as Payment]);
    mockedDb.getJobPhotos.mockResolvedValue([
      { id: 1, stage: "before", storageKey: "1-aaa.png" },
      { id: 2, stage: "after", storageKey: "1-bbb.png" },
    ] as never);
    mockedDb.getSocialPosts.mockResolvedValue([{ id: 1, jobId: 1, status: "draft" } as unknown as SocialPost]);
    mockedDb.getReviewResponses.mockResolvedValue([{ id: 1, serviceRequestId: 1, status: "draft" } as unknown as ReviewResponse]);
    mockedDb.getJobDocuments.mockResolvedValue([fakeDocRow()]);
    mockedDb.getClientCommunications.mockResolvedValue([{ id: 1, channel: "email" }] as never);
    mockedGetPhoneCallsForClient.mockResolvedValue([
      { id: 1, classification: "emergency", urgent: true } as unknown as PhoneCall,
    ]);
  }

  it("aggregates every section from real rows; bid section empty with a plain note when no lead link", async () => {
    mockFolderBase();
    mockedDb.getLeadByServiceRequestId.mockResolvedValue(null);
    const caller = callerFor(ownerUser);
    const folder = await caller.jobFolders.get({ jobId: 1 });
    expect(folder.job.id).toBe(1);
    expect(folder.client.name).toBe("Marcus Johnson");
    expect(folder.estimates.items).toHaveLength(1);
    expect(folder.invoices.items).toHaveLength(1);
    expect(folder.invoices.items[0].payments).toHaveLength(1);
    expect(folder.photos.before).toHaveLength(1);
    expect(folder.photos.after).toHaveLength(1);
    expect(folder.photos.during).toHaveLength(0);
    expect(folder.bid.empty).toBe(true);
    expect(folder.bid.note).toContain("did not come from a bid");
    expect(folder.socialPosts.items).toHaveLength(1);
    expect(folder.reviewResponses.items).toHaveLength(1);
    expect(folder.jobDocuments.items).toHaveLength(1);
    expect(folder.communications.items).toHaveLength(1);
    expect(folder.phoneCalls.items).toHaveLength(1);
  });

  it("bid section links via the lead when the job came from a bid", async () => {
    mockFolderBase();
    mockedDb.getLeadByServiceRequestId.mockResolvedValue({ id: 6, bidOpportunityId: 4 } as unknown as Lead);
    mockedGetBidOpportunityById.mockResolvedValue({ id: 4, title: "Wayne County lobby", agency: "Wayne County" } as unknown as BidOpportunity);
    mockedGetBidDocuments.mockResolvedValue([{ id: 1, kind: "solicitation" }] as never);
    mockedGetBidTakeoffs.mockResolvedValue([{ id: 1, label: "Paint" }] as never);
    mockedGetBidChecklistItems.mockResolvedValue([]);
    mockedGetBidForms.mockResolvedValue([]);
    const caller = callerFor(ownerUser);
    const folder = await caller.jobFolders.get({ jobId: 1 });
    expect(folder.bid.empty).toBe(false);
    expect(folder.bid.opportunity?.id).toBe(4);
    expect(folder.bid.documents).toHaveLength(1);
    expect(folder.bid.takeoffs).toHaveLength(1);
  });

  it("missing job is NOT_FOUND (never leaks another business's job)", async () => {
    mockedDb.getServiceRequestById.mockResolvedValue(null);
    await expectCode(callerFor(ownerUser).jobFolders.get({ jobId: 999 }), "NOT_FOUND");
    await expectCode(callerFor(b2OwnerUser).jobFolders.get({ jobId: 1 }), "NOT_FOUND");
  });
});

// --- Digest builder (pure) ---------------------------------------------------

function digestInput(overrides: Partial<DigestInputs> = {}): DigestInputs {
  const windowStart = new Date("2026-12-01T05:00:00Z"); // midnight America/New_York
  const windowEnd = new Date("2026-12-02T05:00:00Z");
  return {
    businessId: 1,
    date: "2026-12-01",
    generatedAt: new Date("2026-12-01T12:00:00Z"),
    windowStart,
    windowEnd,
    phoneCalls: [],
    leads: [],
    bidOpportunities: [],
    outboundMessages: [],
    socialPosts: [],
    reviewResponses: [],
    jobs: [],
    estimates: [],
    invoices: [],
    payments: [],
    jobDocuments: [],
    unansweredEstimates: [],
    overdueInvoices: [],
    ...overrides,
  };
}

describe("buildNightlyDigest", () => {
  it("empty day: all counts zero, every section present, no invented items", () => {
    const digest = buildNightlyDigest(digestInput());
    expect(digest.businessId).toBe(1);
    expect(digest.date).toBe("2026-12-01");
    expect(digest.cameIn.phoneCalls.count).toBe(0);
    expect(digest.cameIn.leads.count).toBe(0);
    expect(digest.cameIn.bidOpportunities.newCount).toBe(0);
    expect(digest.cameIn.paymentsReceived.count).toBe(0);
    expect(digest.cameIn.paymentsReceived.total).toBe("$0.00");
    expect(digest.needsOwner.approvals.totalCount).toBe(0);
    expect(digest.needsOwner.deadlines).toEqual([]);
    expect(digest.needsOwner.urgent).toEqual([]);
    expect(digest.needsOwner.unansweredEstimates).toEqual([]);
    expect(digest.needsOwner.overdueInvoices).toEqual([]);
  });

  it("counts what came in only inside the window, grouped by classification/source", () => {
    const digest = buildNightlyDigest(
      digestInput({
        phoneCalls: [
          { id: 1, classification: "emergency", urgent: true, callerNumber: "3135550100", startedAt: new Date("2026-12-01T14:00:00Z"), createdAt: new Date("2026-12-01T14:00:00Z"), completedAt: new Date("2026-12-01T14:30:00Z"), summary: "Burst pipe" } as unknown as PhoneCall,
          { id: 2, classification: "new_lead", urgent: false, callerNumber: "3135550200", startedAt: new Date("2026-11-30T14:00:00Z"), createdAt: new Date("2026-11-30T14:00:00Z"), completedAt: null } as unknown as PhoneCall,
        ],
        leads: [
          { id: 1, source: "phone", status: "new", name: "Caller", createdAt: new Date("2026-12-01T15:00:00Z") } as unknown as Lead,
          { id: 2, source: "booking", status: "new", name: "Booker", createdAt: new Date("2026-11-29T15:00:00Z") } as unknown as Lead,
        ],
        payments: [
          { id: 1, invoiceId: 1, amount: "174.90", method: "credit_card", status: "completed", createdAt: new Date("2026-12-01T16:00:00Z") } as unknown as Payment,
          { id: 2, invoiceId: 2, amount: "50.00", method: "cash", status: "pending", createdAt: new Date("2026-12-01T16:00:00Z") } as unknown as Payment,
        ],
      }),
    );
    expect(digest.cameIn.phoneCalls.count).toBe(1);
    expect(digest.cameIn.phoneCalls.byClassification).toEqual({ emergency: 1 });
    expect(digest.cameIn.phoneCalls.urgent).toBe(1);
    expect(digest.cameIn.leads.count).toBe(1);
    expect(digest.cameIn.leads.bySource).toEqual({ phone: 1 });
    expect(digest.cameIn.paymentsReceived.count).toBe(1);
    expect(digest.cameIn.paymentsReceived.total).toBe("$174.90");
  });

  it("7-day deadline window: due in 6 days in, due in 8 days out; overdue invoices listed", () => {
    const digest = buildNightlyDigest(
      digestInput({
        bidOpportunities: [
          { id: 4, title: "Wayne County lobby", agency: "Wayne County", location: "Detroit, MI", status: "bid", bidDueAt: new Date("2026-12-07T19:00:00Z"), createdAt: new Date("2026-11-20T00:00:00Z") } as unknown as BidOpportunity,
          { id: 5, title: "Far-future bid", agency: "State", location: "Lansing, MI", status: "bid", bidDueAt: new Date("2026-12-10T19:00:00Z"), createdAt: new Date("2026-11-20T00:00:00Z") } as unknown as BidOpportunity,
          { id: 6, title: "Lost bid", agency: "City", location: "Detroit, MI", status: "lost", bidDueAt: new Date("2026-12-05T19:00:00Z"), createdAt: new Date("2026-11-20T00:00:00Z") } as unknown as BidOpportunity,
        ],
        estimates: [
          { id: 2, estimateNumber: "EST-DEMO-0002", title: "Ceiling fan", status: "sent", total: "233.20", expiryDate: new Date("2026-12-06T00:00:00Z"), createdAt: new Date("2026-11-22T00:00:00Z") } as unknown as Estimate,
        ],
        overdueInvoices: [
          { id: 8, invoiceNumber: "INV-DEMO-0008", status: "overdue", total: "233.20", amountPaid: "0.00", dueDate: new Date("2026-11-24T00:00:00Z") } as unknown as Invoice,
        ],
      }),
    );
    const deadlineKinds = digest.needsOwner.deadlines.map((d) => d.kind);
    expect(deadlineKinds).toContain("bid_due");
    expect(deadlineKinds).toContain("estimate_expiry");
    expect(deadlineKinds).toContain("invoice_overdue");
    expect(digest.needsOwner.deadlines.find((d) => d.id === 5)).toBeUndefined();
    expect(digest.needsOwner.deadlines.find((d) => d.id === 6)).toBeUndefined();
    expect(digest.needsOwner.deadlines.every((d) => d.action)).toBe(true);
    expect(digest.needsOwner.overdueInvoices).toHaveLength(1);
    expect(digest.needsOwner.overdueInvoices[0].title).toContain("$233.20 due");
  });

  it("urgent section: uncompleted urgent calls in, completed urgent calls out", () => {
    const digest = buildNightlyDigest(
      digestInput({
        phoneCalls: [
          { id: 1, classification: "customer", urgent: true, callerNumber: "3135550100", startedAt: new Date("2026-11-28T14:00:00Z"), createdAt: new Date("2026-11-28T14:00:00Z"), completedAt: null } as unknown as PhoneCall,
          { id: 2, classification: "emergency", urgent: true, callerNumber: "3135550200", startedAt: new Date("2026-11-30T14:00:00Z"), createdAt: new Date("2026-11-30T14:00:00Z"), completedAt: new Date("2026-11-30T15:00:00Z") } as unknown as PhoneCall,
        ],
      }),
    );
    expect(digest.needsOwner.urgent).toHaveLength(1);
    expect(digest.needsOwner.urgent[0].id).toBe(1);
    expect(digest.needsOwner.urgent[0].action).toContain("callback");
  });

  it("approvals pending aggregate every gated queue with a total", () => {
    const digest = buildNightlyDigest(
      digestInput({
        outboundMessages: [
          { id: 1, kind: "estimate_followup", channel: "email", status: "pending_approval", createdAt: new Date("2026-12-01T10:00:00Z") } as unknown as OutboundMessage,
          { id: 2, kind: "review_request", channel: "email", status: "sent", createdAt: new Date("2026-12-01T10:00:00Z") } as unknown as OutboundMessage,
        ],
        socialPosts: [{ id: 1, jobId: 1, status: "scheduled", body: "Post body", createdAt: new Date("2026-12-01T10:00:00Z") } as unknown as SocialPost],
        reviewResponses: [{ id: 1, reviewId: 1, status: "draft", body: "Reply", createdAt: new Date("2026-12-01T10:00:00Z") } as unknown as ReviewResponse],
        jobDocuments: [fakeDocRow({ status: "draft" }), fakeDocRow({ id: 102, status: "approved" })],
      }),
    );
    expect(digest.needsOwner.approvals.followUp).toHaveLength(1);
    expect(digest.needsOwner.approvals.socialPosts).toHaveLength(1);
    expect(digest.needsOwner.approvals.reviewResponses).toHaveLength(1);
    expect(digest.needsOwner.approvals.jobDocuments).toHaveLength(1);
    expect(digest.needsOwner.approvals.totalCount).toBe(4);
  });
});

describe("nightlyDigest router", () => {
  const emptyDigest = buildNightlyDigest(digestInput());

  it("generate is idempotent: stored digest returned without regenerating", async () => {
    mockedDb.getNightlyDigestByDate.mockResolvedValue({ id: 1, businessId: 1, date: "2026-12-01", digest: emptyDigest } as never);
    const caller = callerFor(ownerUser);
    const result = await caller.nightlyDigest.generate({ date: "2026-12-01" });
    expect(result.created).toBe(false);
    expect(result.replaced).toBe(false);
    expect(result.digest.date).toBe("2026-12-01");
    expect(mockedDb.upsertNightlyDigest).not.toHaveBeenCalled();
  });

  it("generate builds + stores when missing; force regenerates and replaces", async () => {
    mockedDb.getNightlyDigestByDate.mockResolvedValue(null);
    mockedDb.upsertNightlyDigest.mockResolvedValue({ created: true, row: null });
    const caller = callerFor(ownerUser);
    const first = await caller.nightlyDigest.generate({ date: "2026-12-01" });
    expect(first.created).toBe(true);
    expect(first.digest).toEqual(expect.objectContaining({ businessId: 1, date: "2026-12-01" }));
    expect(typeof first.digest).toBe("object");

    mockedDb.getNightlyDigestByDate.mockResolvedValue({ id: 1, businessId: 1, date: "2026-12-01", digest: emptyDigest } as never);
    mockedDb.upsertNightlyDigest.mockResolvedValue({ created: false, row: null });
    const forced = await caller.nightlyDigest.generate({ date: "2026-12-01", force: true });
    expect(forced.created).toBe(false);
    expect(forced.replaced).toBe(true);
  });

  it("generate rejects a malformed date; tech cannot generate (FORBIDDEN)", async () => {
    const caller = callerFor(ownerUser);
    await expectCode(caller.nightlyDigest.generate({ date: "12/01/2026" }), "BAD_REQUEST");
    await expectCode(callerFor(techUser).nightlyDigest.generate({ date: "2026-12-01" }), "FORBIDDEN");
  });

  it("latest returns the stored digest object (never a string) or null", async () => {
    mockedDb.getLatestNightlyDigest.mockResolvedValue({ id: 1, businessId: 1, date: "2026-12-01", digest: emptyDigest } as never);
    const caller = callerFor(ownerUser);
    const latest = await caller.nightlyDigest.latest({});
    expect(typeof latest).toBe("object");
    expect((latest as { date: string }).date).toBe("2026-12-01");

    mockedDb.getLatestNightlyDigest.mockResolvedValue(null);
    expect(await caller.nightlyDigest.latest({})).toBeNull();

    const datedDigest = buildNightlyDigest(digestInput({ date: "2026-11-30" }));
    mockedDb.getNightlyDigestByDate.mockResolvedValue({ id: 2, businessId: 1, date: "2026-11-30", digest: datedDigest } as never);
    const dated = await caller.nightlyDigest.latest({ date: "2026-11-30" });
    expect((dated as unknown as { date: string }).date).toBe("2026-11-30");
  });
});
