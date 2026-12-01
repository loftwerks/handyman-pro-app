/**
 * Phase 10B — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Every row created is deleted in afterAll (scratch rows use
 * a RUN_ID marker in titles/names). Seeded rows are read and, where a
 * test must mutate one, the change is idempotent (assemble recomputes
 * the same snapshot) or restored. Uploaded scratch files are removed
 * from disk in afterAll.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { deflateSync } from "node:zlib";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { eq, like, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as bidBoard from "../server/bidBoard";
import { getBidDocsDir } from "../server/bidDocs";
import {
  buildChecklistFromSolicitation,
  extractTakeoffCandidates,
} from "../server/bidDocs";
import { generateInvoicePdf } from "../server/invoicePdf";
import { buildSampleSolicitationText } from "../scripts/seed-demo-data";
import {
  bidChecklistItems,
  bidDocuments,
  bidForms,
  bidOpportunities,
  bidPackets,
  bidTakeoffs,
  companyDocuments,
  estimates,
  outreachDrafts,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

/** Seeded Wayne County opportunity (status 'bid'). */
const WAYNE_OPP_ID = 4;

function makeStaffCtx(businessId: number, role: "owner" | "admin" | "office" = "owner") {
  const user = {
    id: businessId === 1 ? 1 : 6,
    businessId,
    openId: businessId === 1 ? "owner-openid" : "owner2-openid",
    name: "Owner",
    email: businessId === 1 ? "owner@example.com" : "owner2@example.com",
    loginMethod: "email",
    role,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
  } as unknown as TrpcContext["user"];
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip: `203.0.113.${businessId === 1 ? 201 : 202}` },
    res,
  } as unknown as TrpcContext;
  return ctx;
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

/** Minimal FlateDecode PDF carrying two text lines (for the flate extraction path). */
function makeFlatePdf(line1: string, line2: string): Buffer {
  const content = `BT /F1 12 Tf 72 720 Td (${line1}) Tj ET\nBT /F1 12 Tf 72 700 Td (${line2}) Tj ET`;
  const compressed = deflateSync(Buffer.from(content, "latin1"));
  return Buffer.concat([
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
}

describe.skipIf(!hasDb)("phase10b — live (real db)", () => {
  let callerB1: ReturnType<typeof appRouter.createCaller>;
  let callerB2: ReturnType<typeof appRouter.createCaller>;
  let scratchOppId = 0;
  let scratchEstimateId = 0;
  let scratchDocId = 0;
  let scratchPdfDocId = 0;
  let scratchFlateDocId = 0;
  const scratchDedupeDocIds: number[] = [];
  let scratchLicenseDocId = 0;
  let scratchOutreachId = 0;
  const scratchTakeoffIds: number[] = [];
  const scratchChecklistIds: number[] = [];
  const scratchFormIds: number[] = [];
  const scratchDocStorageKeys: string[] = [];

  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    callerB1 = appRouter.createCaller(makeStaffCtx(1));
    callerB2 = appRouter.createCaller(makeStaffCtx(2));

    // Self-heal: remove scratch rows left by an earlier crashed run.
    // Seeded rows never match these markers.
    await conn!.delete(bidTakeoffs).where(like(bidTakeoffs.label, `%${RUN_ID}%`));
    await conn!.delete(bidChecklistItems).where(like(bidChecklistItems.title, `%${RUN_ID}%`));
    await conn!.delete(bidForms).where(like(bidForms.formName, `%${RUN_ID}%`));
    await conn!.delete(outreachDrafts).where(like(outreachDrafts.subject, `%${RUN_ID}%`));
    await conn!.delete(bidDocuments).where(like(bidDocuments.fileName, `%${RUN_ID}%`));
    await conn!.delete(companyDocuments).where(like(companyDocuments.title, `%${RUN_ID}%`));
    await conn!.execute(
      sql`DELETE FROM bidPackets WHERE opportunityId IN (SELECT id FROM bidOpportunities WHERE title LIKE ${`%${RUN_ID}%`})`,
    );
    await conn!.delete(bidOpportunities).where(like(bidOpportunities.title, `%${RUN_ID}%`));

    // Scratch opportunity (MI, keyword match → screened_in, no bonding).
    const created = await callerB1.bidBoard.createOpportunity({
      title: `10B scratch opp ${RUN_ID}`,
      agency: `Wayne County ${RUN_ID}`,
      location: "Detroit, MI",
      state: "MI",
      description: "10B scratch opportunity for Phase 10B live tests.",
      primeOrSub: "prime",
      bidDueAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
      estimatedValue: 50000,
      bondingRequired: false,
      licenseRequired: "Residential builder",
    });
    scratchOppId = created!.id;

    // Scratch draft estimate (Phase 9 pattern: db functions, deleted in afterAll).
    const number = await db.generateEstimateNumber(1);
    scratchEstimateId = await db.createEstimate({
      businessId: 1,
      estimateNumber: number,
      clientId: 1,
      categoryId: 1,
      title: `Phase10B live estimate ${RUN_ID}`,
      propertyType: "residential",
      lineItems: [{ description: "Base scope", quantity: 1, unitPrice: 100 }],
      subtotal: "100.00",
      discountAmount: "0.00",
      taxRate: "6.00",
      taxAmount: "6.00",
      total: "106.00",
      status: "draft",
    });
  });

  afterAll(async () => {
    const conn = await db.getDb();
    if (!conn) return;
    // Children first (FK order), then parents. Scratch rows only.
    if (scratchTakeoffIds.length > 0) {
      for (const id of scratchTakeoffIds) {
        await conn.delete(bidTakeoffs).where(eq(bidTakeoffs.id, id)).catch(() => undefined);
      }
    }
    if (scratchChecklistIds.length > 0) {
      for (const id of scratchChecklistIds) {
        await conn.delete(bidChecklistItems).where(eq(bidChecklistItems.id, id)).catch(() => undefined);
      }
    }
    if (scratchFormIds.length > 0) {
      for (const id of scratchFormIds) {
        await conn.delete(bidForms).where(eq(bidForms.id, id)).catch(() => undefined);
      }
    }
    if (scratchOutreachId) await conn.delete(outreachDrafts).where(eq(outreachDrafts.id, scratchOutreachId)).catch(() => undefined);
    if (scratchDocId) await conn.delete(bidDocuments).where(eq(bidDocuments.id, scratchDocId)).catch(() => undefined);
    if (scratchPdfDocId) await conn.delete(bidDocuments).where(eq(bidDocuments.id, scratchPdfDocId)).catch(() => undefined);
    if (scratchFlateDocId) await conn.delete(bidDocuments).where(eq(bidDocuments.id, scratchFlateDocId)).catch(() => undefined);
    for (const id of scratchDedupeDocIds) {
      await conn.delete(bidDocuments).where(eq(bidDocuments.id, id)).catch(() => undefined);
    }
    if (scratchOppId) {
      await conn.delete(bidPackets).where(eq(bidPackets.opportunityId, scratchOppId)).catch(() => undefined);
      await conn.delete(bidOpportunities).where(eq(bidOpportunities.id, scratchOppId)).catch(() => undefined);
    }
    if (scratchLicenseDocId) await conn.delete(companyDocuments).where(eq(companyDocuments.id, scratchLicenseDocId)).catch(() => undefined);
    if (scratchEstimateId) await conn.delete(estimates).where(eq(estimates.id, scratchEstimateId)).catch(() => undefined);
    // Scratch files from disk.
    for (const key of scratchDocStorageKeys) {
      await unlink(path.join(getBidDocsDir(1), key)).catch(() => undefined);
    }
  });

  it("seeded Phase 10B data is present with the specified shape", async () => {
    const docs = await callerB1.bidDocs.list({ opportunityId: WAYNE_OPP_ID });
    expect(docs).toHaveLength(1);
    expect(docs[0].kind).toBe("solicitation");
    expect(docs[0].extractedText).toContain("Bid bond: 5%");
    expect(docs[0].extractedText).toContain("General liability insurance");

    const takeoffs = await callerB1.bidTakeoffs.list({ opportunityId: WAYNE_OPP_ID });
    expect(takeoffs).toHaveLength(3);
    const linked = takeoffs.find((t) => t.priceBookItemId != null);
    expect(linked?.unitPrice).toBe("185.00");
    expect(linked?.lineTotal).toBe("555.00");
    const zero = takeoffs.find((t) => t.label.startsWith("Drywall"));
    expect(zero?.unitPrice).toBe("0.00");
    expect(zero?.lineTotal).toBe("0.00");
    const unpriced = takeoffs.find((t) => t.label.startsWith("Remove and replace"));
    expect(unpriced?.unitPrice).toBeNull();
    expect(unpriced?.lineTotal).toBeNull();

    const checklist = await callerB1.bidChecklist.list({ opportunityId: WAYNE_OPP_ID });
    expect(checklist).toHaveLength(3);
    expect(checklist.map((c) => c.status).sort()).toEqual(["blocked", "done", "pending"]);

    const forms = await callerB1.bidForms.list({ opportunityId: WAYNE_OPP_ID });
    expect(forms).toHaveLength(1);
    expect(forms[0].formKey).toBe("bid_form");
    expect(forms[0].status).toBe("draft");
    const fieldValues = forms[0].fieldValues as Record<string, unknown>;
    expect(fieldValues.bidAmount).toBe("555.00");
    expect(fieldValues.bidderName).toBe("HandyPro Demo Co.");

    const companyDocs = await callerB1.companyDocs.list({});
    expect(companyDocs.length).toBeGreaterThanOrEqual(4);
    expect(companyDocs.map((d) => d.kind)).toContain("insurance_cert");
    expect(companyDocs.map((d) => d.kind)).toContain("w9");
    expect(companyDocs.map((d) => d.kind)).toContain("past_project");
    expect(companyDocs.map((d) => d.kind)).toContain("reference");
    const b2Docs = await callerB2.companyDocs.list({});
    expect(b2Docs).toHaveLength(1);

    const drafts = await callerB1.bidOutreach.list({ opportunityId: WAYNE_OPP_ID });
    expect(drafts).toHaveLength(1);
    expect(drafts[0].status).toBe("draft");
    expect(drafts[0].kind).toBe("sub");

    const packet = await callerB1.bidPackets.get({ opportunityId: WAYNE_OPP_ID });
    expect(packet?.status).toBe("draft");
    const completeness = packet?.completeness as { total: number; done: number; blocked: number; missing: string[] };
    expect(completeness.total).toBe(11);
    expect(completeness.done).toBe(3);
    expect(completeness.blocked).toBe(1);
    expect(completeness.missing).toHaveLength(8);
  });

  it("upload + extract round-trip on a text file, then candidates + confirm", async () => {
    const text = [
      `Scratch solicitation ${RUN_ID}`,
      "Bids due December 20, 2026 at 2:00 PM.",
      "Bid bond: 5% of the total bid amount is required.",
      "General liability insurance: $1,000,000 per occurrence.",
      "Submit a signed non-collusion affidavit with the bid.",
      "- Remove and replace concrete curb: 250 LF",
      "- Drywall patch and finish: 1,200 SF",
    ].join("\n");
    const uploaded = await callerB1.bidDocs.upload({
      opportunityId: scratchOppId,
      kind: "solicitation",
      fileName: `scratch-solicitation-${RUN_ID}.txt`,
      base64: Buffer.from(text, "utf8").toString("base64"),
      contentType: "text/plain",
    });
    scratchDocId = uploaded!.id;
    scratchDocStorageKeys.push(uploaded!.storageKey);

    const extracted = await callerB1.bidDocs.extractText({ id: scratchDocId });
    expect(extracted.method).toBe("text");
    expect(extracted.text).toContain(`Scratch solicitation ${RUN_ID}`);
    expect(extracted.warnings).toEqual([]);

    const { candidates } = await callerB1.bidDocs.takeoffCandidates({ id: scratchDocId });
    expect(candidates.find((c) => c.label === "Remove and replace concrete curb")?.quantity).toBe(250);
    expect(candidates.find((c) => c.label === "Drywall patch and finish")?.quantity).toBe(1200);

    const generated = await callerB1.bidChecklist.generateFromSolicitation({ documentId: scratchDocId });
    expect(generated.opportunityId).toBe(scratchOppId);
    expect(generated.candidates.find((c) => c.title === "Bid bond (5%)")).toBeDefined();
    expect(generated.candidates.find((c) => c.title === "Bid submission deadline")).toBeDefined();
    expect(generated.candidates.find((c) => c.title === "Non-collusion affidavit")).toBeDefined();
    expect(generated.candidates.every((c) => c.evidence.length > 0)).toBe(true);

    const confirmed = await callerB1.bidChecklist.confirm({
      opportunityId: scratchOppId,
      items: generated.candidates.slice(0, 2).map((c) => ({
        category: c.category,
        title: c.title,
        detail: c.detail,
        dueAt: c.dueAt,
        sourceDocumentId: scratchDocId,
      })),
    });
    expect(confirmed).toHaveLength(2);
    for (const row of confirmed) scratchChecklistIds.push(row!.id);
    const listed = await callerB1.bidChecklist.list({ opportunityId: scratchOppId });
    expect(listed.length).toBeGreaterThanOrEqual(2);
  });

  it("PDF extraction: the repo's own invoice PDF + a FlateDecode PDF", async () => {
    const pdf = generateInvoicePdf({
      invoiceNumber: `INV-10B-${RUN_ID}`,
      issuedAt: new Date("2026-12-01T00:00:00Z"),
      business: { name: "HandyPro Demo Co." },
      client: { name: "Marcus Johnson" },
      items: [{ description: "Faucet cartridge + labour", quantity: 1, unitPrice: 180, total: 180 }],
      subtotal: "180.00",
      taxRate: "6.00",
      taxAmount: "10.80",
      total: "190.80",
    });
    const uploaded = await callerB1.bidDocs.upload({
      opportunityId: scratchOppId,
      kind: "form",
      fileName: `scratch-invoice-${RUN_ID}.pdf`,
      base64: pdf.toString("base64"),
      contentType: "application/pdf",
    });
    scratchPdfDocId = uploaded!.id;
    scratchDocStorageKeys.push(uploaded!.storageKey);
    const extracted = await callerB1.bidDocs.extractText({ id: scratchPdfDocId });
    expect(extracted.method).toBe("pdf-plain");
    expect(extracted.pageCount).toBe(1);
    expect(extracted.text).toContain(`INV-10B-${RUN_ID}`);
    expect(extracted.warnings).toEqual([]);

    const flate = makeFlatePdf(`Flate line ${RUN_ID}`, "Second flate line");
    const uploadedFlate = await callerB1.bidDocs.upload({
      opportunityId: scratchOppId,
      kind: "plans",
      fileName: `scratch-flate-${RUN_ID}.pdf`,
      base64: flate.toString("base64"),
      contentType: "application/pdf",
    });
    scratchFlateDocId = uploadedFlate!.id;
    scratchDocStorageKeys.push(uploadedFlate!.storageKey);
    const extractedFlate = await callerB1.bidDocs.extractText({ id: scratchFlateDocId });
    expect(extractedFlate.method).toBe("pdf-flate");
    expect(extractedFlate.text).toContain(`Flate line ${RUN_ID}`);
  });

  it("takeoff link snapshots the book price; apply adds a priced line and a $0 line", async () => {
    const items = await db.getPriceBookItems(1, { activeOnly: true });
    const paint = items.find((i) => i.name === "Paint + primer (White Dove)");
    expect(paint).toBeDefined();

    const linked = await callerB1.bidTakeoffs.create({
      opportunityId: scratchOppId,
      label: `Paint + primer ${RUN_ID}`,
      quantity: 3,
      unit: "ea",
      priceBookItemId: paint!.id,
    });
    scratchTakeoffIds.push(linked!.id);
    expect(Number(linked!.unitPrice)).toBe(185);
    expect(Number(linked!.lineTotal)).toBe(555);

    const before = await db.getEstimateById(1, scratchEstimateId);
    expect(before?.subtotal).toBe("100.00");
    const applied = await callerB1.bidTakeoffs.applyToEstimate({ id: linked!.id, estimateId: scratchEstimateId });
    expect(applied.priceNote).toBeNull();
    expect(applied.estimate.subtotal).toBe("655.00");
    const line = (applied.estimate.lineItems as { description: string; quantity: number; unitPrice: number }[]).find((l) =>
      l.description.includes(`Paint + primer ${RUN_ID}`),
    );
    expect(line?.quantity).toBe(3);
    expect(line?.unitPrice).toBe(185);

    const unpriced = await callerB1.bidTakeoffs.create({
      opportunityId: scratchOppId,
      label: `Unpriced curb ${RUN_ID}`,
      quantity: 250,
      unit: "lf",
    });
    scratchTakeoffIds.push(unpriced!.id);
    expect(unpriced!.unitPrice).toBeNull();
    const appliedFree = await callerB1.bidTakeoffs.applyToEstimate({ id: unpriced!.id, estimateId: scratchEstimateId });
    expect(appliedFree.priceNote).toContain("unit price $0");
    expect(appliedFree.estimate.subtotal).toBe("655.00");
    const freeLine = (appliedFree.estimate.lineItems as { description: string; quantity: number; unitPrice: number }[]).find((l) =>
      l.description.includes(`Unpriced curb ${RUN_ID}`),
    );
    expect(freeLine?.unitPrice).toBe(0);
  });

  it("form fill names the unfilled EIN; packet assemble stays draft while anything is missing", async () => {
    const { form, unfilled } = await callerB1.bidForms.fill({ opportunityId: scratchOppId, formKey: "w9" });
    scratchFormIds.push(form!.id);
    expect(form!.status).toBe("draft");
    // No EIN is stored in any W-9 company document — it stays unfilled.
    expect(unfilled).toContain("ein");
    const fieldValues = form!.fieldValues as Record<string, unknown>;
    expect(fieldValues.businessName).toBe("HandyPro Demo Co.");
    expect(fieldValues.ein).toBeNull();

    // Seeded Wayne County packet: assemble is idempotent and stays draft.
    const { packet, missing } = await callerB1.bidPackets.assemble({ opportunityId: WAYNE_OPP_ID });
    expect(packet?.status).toBe("draft");
    expect(missing).toContain("Company document: bond letter missing");
    expect(missing).toContain("Company document: business license missing");
  });

  it("packet assembles once every requirement is met (scratch opp)", async () => {
    // The upload test confirmed two checklist candidates on this opp —
    // mark every scratch checklist item done first (they are test rows).
    const existing = await callerB1.bidChecklist.list({ opportunityId: scratchOppId });
    for (const row of existing) {
      if (row!.status !== "done") {
        await callerB1.bidChecklist.update({ id: row!.id, status: "done" });
      }
    }
    // Checklist: one done item (no pending/blocked).
    const item = await callerB1.bidChecklist.create({
      opportunityId: scratchOppId,
      category: "form",
      title: `Bid form filed ${RUN_ID}`,
      status: "done",
    });
    scratchChecklistIds.push(item!.id);
    // Forms: fill all three required (no bonding on this opp) and mark ready.
    for (const formKey of ["bid_form", "non_collusion", "w9"] as const) {
      const { form } = await callerB1.bidForms.fill({ opportunityId: scratchOppId, formKey });
      scratchFormIds.push(form!.id);
      await callerB1.bidForms.update({ id: form!.id, status: "ready" });
    }
    // Company docs: insurance_cert + w9 exist for b1; add the missing license.
    const license = await callerB1.companyDocs.create({
      kind: "license",
      title: `Residential builder license ${RUN_ID}`,
      metadata: { licenseNumber: `LIC-${RUN_ID}`, state: "MI" },
    });
    scratchLicenseDocId = license!.id;

    const { packet, missing } = await callerB1.bidPackets.assemble({ opportunityId: scratchOppId });
    expect(missing).toEqual([]);
    expect(packet?.status).toBe("assembled");
    const completeness = packet?.completeness as { total: number; done: number; blocked: number; missing: string[] };
    expect(completeness.done).toBe(completeness.total);
    expect(completeness.blocked).toBe(0);
  });

  it("outreach draft → approve → send refuses honestly when unconfigured", async () => {
    const draft = await callerB1.bidOutreach.createDraft({
      opportunityId: scratchOppId,
      kind: "supplier",
      recipientName: `Supplier ${RUN_ID}`,
      recipientContact: `supplier-${RUN_ID}@example.com`,
    });
    scratchOutreachId = draft!.id;
    expect(draft!.status).toBe("draft");
    expect(draft!.body).toContain("December");
    const approved = await callerB1.bidOutreach.approve({ id: scratchOutreachId });
    expect(approved!.status).toBe("approved");
    const sent = await callerB1.bidOutreach.send({ id: scratchOutreachId });
    expect(sent.result.sent).toBe(false);
    if (!sent.result.sent) {
      expect(sent.result.reason).toBe("not_configured");
    }
    // The draft stays approved — the refusal did not mark it sent.
    const after = await callerB1.bidOutreach.get({ id: scratchOutreachId });
    expect(after!.status).toBe("approved");
    // Sending a mere draft is refused.
    const draft2 = await callerB1.bidOutreach.createDraft({
      opportunityId: scratchOppId,
      kind: "sub",
      recipientName: `Sub ${RUN_ID}`,
    });
    await expectCode(callerB1.bidOutreach.send({ id: draft2!.id }), "BAD_REQUEST");
    await db.getDb().then(async (conn) => {
      if (conn) await conn.delete(outreachDrafts).where(eq(outreachDrafts.id, draft2!.id));
    });
  });

  it("exportPdf generates a real PDF from the live rows", async () => {
    const result = await callerB1.bidPackets.exportPdf({ opportunityId: WAYNE_OPP_ID });
    expect(result.fileName).toBe("bid-packet-4.pdf");
    expect(result.packetStatus).toBe("draft");
    const bytes = Buffer.from(result.base64, "base64");
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(bytes.toString("latin1")).toContain("Wayne County");
    expect(bytes.toString("latin1")).toContain("BID PACKET");
    const completeness = result.completeness as { total: number; missing: string[] };
    expect(completeness.total).toBe(11);
    expect(completeness.missing.length).toBeGreaterThan(0);
  });

  it("takeoff create dedupes: confirming the same candidate twice returns the same row (QA D1)", async () => {
    const uploaded = await callerB1.bidDocs.upload({
      opportunityId: scratchOppId,
      kind: "solicitation",
      fileName: `dedupe-solicitation-${RUN_ID}.txt`,
      base64: Buffer.from(`Dedupe solicitation ${RUN_ID}\n- Remove and replace concrete curb: 250 LF\n`, "utf8").toString(
        "base64",
      ),
      contentType: "text/plain",
    });
    scratchDedupeDocIds.push(uploaded!.id);
    scratchDocStorageKeys.push(uploaded!.storageKey);

    const input = {
      opportunityId: scratchOppId,
      documentId: uploaded!.id,
      label: `Remove and replace concrete curb ${RUN_ID}`,
      quantity: 250,
      unit: "lf" as const,
    };
    const first = await callerB1.bidTakeoffs.create(input);
    scratchTakeoffIds.push(first!.id);

    // Identical second confirm (the double-tap / retry case) returns
    // the existing row instead of creating a duplicate.
    const second = await callerB1.bidTakeoffs.create(input);
    expect(second!.id).toBe(first!.id);

    const matching = (await callerB1.bidTakeoffs.list({ opportunityId: scratchOppId })).filter(
      (t) => t!.label === input.label,
    );
    expect(matching).toHaveLength(1);
    expect(matching[0]!.id).toBe(first!.id);
  });

  it("checklist confirm dedupes: confirming the same candidate twice returns the same row (QA D2)", async () => {
    const item = { category: "bond" as const, title: `Bid bond (5%) ${RUN_ID}` };
    const first = await callerB1.bidChecklist.confirm({ opportunityId: scratchOppId, items: [item] });
    expect(first).toHaveLength(1);
    scratchChecklistIds.push(first[0]!.id);

    // Same candidate again, with different casing/whitespace — still
    // the same row (the QA case: ids 15+16 for "Bid bond (5%)").
    const second = await callerB1.bidChecklist.confirm({
      opportunityId: scratchOppId,
      items: [{ category: "bond" as const, title: `  BID  bond (5%) ${RUN_ID} ` }],
    });
    expect(second).toHaveLength(1);
    expect(second[0]!.id).toBe(first[0]!.id);

    // A duplicate inside one batch also returns the existing row twice.
    const batch = await callerB1.bidChecklist.confirm({
      opportunityId: scratchOppId,
      items: [
        { category: "form" as const, title: `Bid form ${RUN_ID}` },
        { category: "form" as const, title: `Bid form ${RUN_ID}` },
      ],
    });
    expect(batch).toHaveLength(2);
    expect(batch[0]!.id).toBe(batch[1]!.id);
    scratchChecklistIds.push(batch[0]!.id);

    const matching = (await callerB1.bidChecklist.list({ opportunityId: scratchOppId })).filter(
      (c) => c!.title === item.title,
    );
    expect(matching).toHaveLength(1);
    expect(matching[0]!.id).toBe(first[0]!.id);
  });

  it("cross-tenant reads return NOT_FOUND on every 10B router", async () => {
    await expectCode(callerB2.bidDocs.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.bidTakeoffs.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.bidChecklist.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.bidForms.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.companyDocs.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.bidOutreach.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.bidPackets.get({ opportunityId: WAYNE_OPP_ID }), "NOT_FOUND");
    await expectCode(callerB2.bidDocs.list({ opportunityId: WAYNE_OPP_ID }), "NOT_FOUND");
    await expectCode(callerB2.bidTakeoffs.list({ opportunityId: WAYNE_OPP_ID }), "NOT_FOUND");
  });

  it("seeded solicitation text drives the real generators (sample-text contract)", async () => {
    const text = buildSampleSolicitationText(new Date(2026, 11, 16, 17, 0, 0));
    const candidates = extractTakeoffCandidates(text);
    expect(candidates).toHaveLength(7);
    const checklist = buildChecklistFromSolicitation(text, WAYNE_OPP_ID);
    expect(checklist.map((c) => c.title)).toContain("Bid submission deadline");
    expect(checklist.map((c) => c.title)).toContain("Bid bond (5%)");
  });
});
