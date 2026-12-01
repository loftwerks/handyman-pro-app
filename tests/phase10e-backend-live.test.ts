/**
 * Phase 10E — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Seeded rows are read (and where a test must mutate one,
 * the status is restored afterwards). Every scratch row created is
 * deleted in afterAll (tracked by id, children first). The seeded
 * change order / contract / pay app / material order are asserted by
 * kind + status, never by hardcoded ids except where the seed pins
 * them (job 1 = faucet job, client 1 = Marcus).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { runSchedulerTick } from "../server/recurring-scheduler";
import { todayKeyInZone } from "../server/nightlyDigest";
import {
  clients,
  documentTemplates,
  jobDocuments,
  nightlyDigests,
  serviceRequests,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);
const SCRATCH_DIGEST_DATE = "2026-11-30";

function makeStaffCtx(
  businessId: number,
  role: "owner" | "admin" | "office" | "technician" = "owner",
  userId = businessId === 1 ? 1 : 6,
) {
  const user = {
    id: userId,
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

const owner = () => appRouter.createCaller(makeStaffCtx(1));
const b2Owner = () => appRouter.createCaller(makeStaffCtx(2));
const tech = () => appRouter.createCaller(makeStaffCtx(1, "technician", 10));

const scratchDocIds: number[] = [];
const scratchJobIds: number[] = [];
const scratchClientIds: number[] = [];

async function deleteScratchRows() {
  const conn = await db.getDb();
  if (!conn) return;
  // Break self-FK links FIRST: a v2 change order's supersedesId points at
  // its v1, so deleting v1 first FK-fails (silently swallowed below) and
  // leaks the v1 doc + its job — one leaked row per suite run (QA 10E).
  // Same pattern as the seed clear fix (commit 02ba008).
  for (const id of scratchDocIds) {
    await conn.update(jobDocuments).set({ supersedesId: null }).where(eq(jobDocuments.id, id)).catch(() => undefined);
  }
  // Children first: jobDocuments reference serviceRequests + self.
  // Reverse order so a superseding doc goes before the doc it supersedes.
  for (const id of scratchDocIds.splice(0).reverse()) {
    await conn.delete(jobDocuments).where(eq(jobDocuments.id, id)).catch(() => undefined);
  }
  await conn.delete(nightlyDigests).where(eq(nightlyDigests.date, SCRATCH_DIGEST_DATE)).catch(() => undefined);
  for (const id of scratchJobIds.splice(0)) {
    await conn.delete(serviceRequests).where(eq(serviceRequests.id, id)).catch(() => undefined);
  }
  for (const id of scratchClientIds.splice(0)) {
    await conn.delete(clients).where(eq(clients.id, id)).catch(() => undefined);
  }
}

beforeAll(async () => {
  if (!hasDb) return;
  await deleteScratchRows();
});

afterAll(async () => {
  if (!hasDb) return;
  await deleteScratchRows();
});

describe("Phase 10E live: seeded paperwork", () => {
  it("b1 has one job document of each kind on the faucet job, with the right statuses", async () => {
    if (!hasDb) return;
    const docs = await db.getJobDocuments(1, { jobId: 1 });
    expect(docs).toHaveLength(4);
    const byKind = new Map(docs.map((d) => [d.kind, d]));
    expect(byKind.get("contract")?.status).toBe("draft");
    expect(byKind.get("change_order")?.status).toBe("approved");
    expect(byKind.get("pay_app")?.status).toBe("draft");
    expect(byKind.get("material_order")?.status).toBe("draft");
    expect(byKind.get("change_order")?.version).toBe(1);
    // The contract content is a real object (not a JSON string) with real lines + totals.
    const contract = byKind.get("contract");
    expect(typeof contract?.content).toBe("object");
    expect(contract?.content?.lines).toHaveLength(2);
    expect(contract?.content?.totals).toContainEqual({ label: "Total", value: "$174.90" });
    expect(contract?.content?.needsReview).toBe(false);
    // The pay app is real ledger math: INV-DEMO-0001 paid in full.
    const payApp = byKind.get("pay_app");
    expect(payApp?.content?.totals).toEqual([
      { label: "Billed to date", value: "$174.90" },
      { label: "Previously paid", value: "$174.90" },
      { label: "Balance due (amount requested)", value: "$0.00" },
    ]);
    // The material order is the cartridge at the $75 snapshot price.
    const material = byKind.get("material_order");
    expect(material?.content?.lines).toHaveLength(1);
    expect(material?.content?.lines[0].unitPrice).toBe(75);
  });

  it("b2 has exactly one draft contract (minimal rows); b1 has 4 default templates", async () => {
    if (!hasDb) return;
    const b2Docs = await db.getJobDocuments(2);
    expect(b2Docs).toHaveLength(1);
    expect(b2Docs[0].kind).toBe("contract");
    expect(b2Docs[0].status).toBe("draft");
    const templates = await db.getDocumentTemplates(1);
    expect(templates).toHaveLength(4);
    expect(templates.every((t) => t.isDefault)).toBe(true);
    expect(templates.map((t) => t.kind).sort()).toEqual(["change_order", "contract", "material_order", "pay_app"]);
    expect(await db.getDocumentTemplates(2)).toHaveLength(0);
  });

  it("a stored nightly digest exists for today (b1) as a real object, not a string", async () => {
    if (!hasDb) return;
    const today = todayKeyInZone("America/New_York");
    const row = await db.getNightlyDigestByDate(1, today);
    expect(row).not.toBeNull();
    expect(typeof row?.digest).toBe("object");
    const digest = row?.digest as unknown as { date: string; cameIn: { leads: { count: number } }; needsOwner: { approvals: { totalCount: number } } };
    expect(digest.date).toBe(today);
    expect(typeof digest.cameIn.leads.count).toBe("number");
    expect(typeof digest.needsOwner.approvals.totalCount).toBe("number");
  });

  it("exportPdf on the seeded contract returns real %PDF- bytes", async () => {
    if (!hasDb) return;
    const docs = await db.getJobDocuments(1, { jobId: 1, kind: "contract" });
    expect(docs).toHaveLength(1);
    const out = await owner().jobDocuments.exportPdf({ id: docs[0].id });
    expect(out.contentType).toBe("application/pdf");
    expect(out.base64.startsWith("JVBERi0")).toBe(true);
    const bytes = Buffer.from(out.base64, "base64");
    expect(bytes.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.toString("latin1")).toContain("Contract");
  });
});

describe("Phase 10E live: generate + versioning", () => {
  it("a second change order on one job is v2 and supersedes v1 (v1 stays readable)", async () => {
    if (!hasDb) return;
    const jobId = await db.createServiceRequest({ businessId: 1, clientId: 1, title: `10E version job ${RUN_ID}`, address: "1420 W Grand Blvd" });
    scratchJobIds.push(jobId);
    const v1 = await owner().jobDocuments.generate({
      jobId,
      kind: "change_order",
      changes: [{ description: "First change", quantity: 1, unitPrice: 20 }],
    });
    expect(v1?.version).toBe(1);
    expect(v1?.supersedesId).toBeNull();
    if (v1) scratchDocIds.push(v1.id);
    const v2 = await owner().jobDocuments.generate({
      jobId,
      kind: "change_order",
      changes: [{ description: "Second change", quantity: 1, unitPrice: 45 }],
    });
    expect(v2?.version).toBe(2);
    expect(v2?.supersedesId).toBe(v1?.id);
    expect(v2?.status).toBe("draft");
    expect(v2?.content?.totals).toContainEqual({ label: "Net change", value: "$45.00" });
    if (v2) scratchDocIds.push(v2.id);
    // The superseded v1 stays readable (never deleted or overwritten).
    const v1Row = await db.getJobDocumentById(1, v1!.id);
    expect(v1Row?.version).toBe(1);
    expect(v1Row?.content?.lines).toHaveLength(1);
  });

  it("contract generation refuses on a job with no address and no estimate (BAD_REQUEST, fields named)", async () => {
    if (!hasDb) return;
    const clientId = await db.createClient({ businessId: 1, name: `10E No Address ${RUN_ID}` });
    scratchClientIds.push(clientId);
    const jobId = await db.createServiceRequest({ businessId: 1, clientId, title: `10E scratch job ${RUN_ID}` });
    scratchJobIds.push(jobId);
    try {
      await owner().jobDocuments.generate({ jobId, kind: "contract" });
      expect.unreachable("contract generation should have refused");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("BAD_REQUEST");
      expect((err as TRPCError).message).toContain("job address");
      expect((err as TRPCError).message).toContain("scope lines");
    }
    expect(await db.getJobDocuments(1, { jobId })).toHaveLength(0);
  });
});

describe("Phase 10E live: approval gate + staff-recorded sign", () => {
  let gateDocId = 0;

  it("send on a draft is BAD_REQUEST; tech approve is FORBIDDEN; owner approve works", async () => {
    if (!hasDb) return;
    const jobId = await db.createServiceRequest({ businessId: 1, clientId: 1, title: `10E gate job ${RUN_ID}`, address: "1420 W Grand Blvd" });
    scratchJobIds.push(jobId);
    const doc = await owner().jobDocuments.generate({
      jobId,
      kind: "change_order",
      changes: [{ description: "Gate test change", quantity: 1, unitPrice: 10 }],
    });
    expect(doc?.status).toBe("draft");
    gateDocId = doc!.id;
    scratchDocIds.push(gateDocId);
    await expectCode(owner().jobDocuments.send({ id: gateDocId }), "BAD_REQUEST");
    await expectCode(tech().jobDocuments.approve({ id: gateDocId }), "FORBIDDEN");
    const approved = await owner().jobDocuments.approve({ id: gateDocId });
    expect(approved?.status).toBe("approved");
    expect(approved?.approvedByUserId).toBe(1);
    expect(approved?.approvedAt).not.toBeNull();
  });

  it("send on an approved document refuses honestly not_configured and the row stays approved", async () => {
    if (!hasDb) return;
    expect(gateDocId).toBeGreaterThan(0);
    const result = await owner().jobDocuments.send({ id: gateDocId });
    expect(result).toEqual({ sent: false, reason: "not_configured", missingVars: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"] });
    const row = await db.getJobDocumentById(1, gateDocId);
    expect(row?.status).toBe("approved");
    // Sign from approved (not sent) is refused.
    await expectCode(owner().jobDocuments.sign({ id: gateDocId, signerName: "Marcus Johnson" }), "BAD_REQUEST");
  });

  it("sign from a sent row records a staff-recorded signature (never a crypto claim)", async () => {
    if (!hasDb) return;
    expect(gateDocId).toBeGreaterThan(0);
    // Test-only setup: the send path is proven by the not_configured
    // refusal above (no provider exists); flip the row to 'sent'
    // directly so the sign transition itself is proven live.
    await db.updateJobDocument(1, gateDocId, { status: "sent", sentAt: new Date() });
    const signed = await owner().jobDocuments.sign({ id: gateDocId, signerName: "Marcus Johnson" });
    expect(signed?.status).toBe("signed");
    expect(signed?.signedByName).toBe("Marcus Johnson");
    expect(signed?.signedAt).not.toBeNull();
    // Signed is terminal: void/decline refused.
    await expectCode(owner().jobDocuments.void({ id: gateDocId }), "BAD_REQUEST");
    await expectCode(owner().jobDocuments.decline({ id: gateDocId }), "BAD_REQUEST");
  });

  it("void from draft works; decline on a voided row is BAD_REQUEST", async () => {
    if (!hasDb) return;
    const jobId = await db.createServiceRequest({ businessId: 1, clientId: 1, title: `10E void job ${RUN_ID}`, address: "1420 W Grand Blvd" });
    scratchJobIds.push(jobId);
    const doc = await owner().jobDocuments.generate({ jobId, kind: "pay_app" });
    scratchDocIds.push(doc!.id);
    const voided = await owner().jobDocuments.void({ id: doc!.id });
    expect(voided?.status).toBe("void");
    await expectCode(owner().jobDocuments.decline({ id: doc!.id }), "BAD_REQUEST");
  });
});

describe("Phase 10E live: cross-tenant isolation", () => {
  it("b2 cannot read, generate on, or list b1 documents (NOT_FOUND)", async () => {
    if (!hasDb) return;
    const b1Docs = await db.getJobDocuments(1, { jobId: 1, kind: "contract" });
    expect(b1Docs).toHaveLength(1);
    await expectCode(b2Owner().jobDocuments.get({ id: b1Docs[0].id }), "NOT_FOUND");
    await expectCode(b2Owner().jobDocuments.generate({ jobId: 1, kind: "contract" }), "NOT_FOUND");
    await expectCode(b2Owner().jobDocuments.exportPdf({ id: b1Docs[0].id }), "NOT_FOUND");
    const b2List = await b2Owner().jobDocuments.list({});
    expect(b2List).toHaveLength(1);
    expect(b2List[0].businessId).toBe(2);
  });
});

describe("Phase 10E live: job folders", () => {
  it("job 1 folder aggregates every section; bid section is an explicit empty state", async () => {
    if (!hasDb) return;
    const folder = await owner().jobFolders.get({ jobId: 1 });
    expect(folder.job.title).toBe("Fix leaking kitchen faucet");
    expect(folder.client.name).toBe("Marcus Johnson");
    expect(folder.estimates.items).toHaveLength(1);
    expect(folder.estimates.items[0].estimateNumber).toBe("EST-DEMO-0006");
    expect(folder.invoices.items).toHaveLength(1);
    expect(folder.invoices.items[0].invoice.invoiceNumber).toBe("INV-DEMO-0001");
    expect(folder.invoices.items[0].payments.length).toBeGreaterThanOrEqual(1);
    expect(folder.photos.before).toHaveLength(1);
    expect(folder.photos.after).toHaveLength(1);
    expect(folder.photos.during).toHaveLength(0);
    expect(folder.bid.empty).toBe(true);
    expect(folder.bid.note).toContain("did not come from a bid");
    expect(folder.bid.opportunity).toBeNull();
    expect(folder.socialPosts.items).toHaveLength(1);
    expect(folder.reviewResponses.items).toHaveLength(1);
    // Seeded 4 + any scratch docs created earlier in this file on job 1.
    expect(folder.jobDocuments.items.length).toBeGreaterThanOrEqual(4);
    expect(folder.jobDocuments.items.map((d) => d.kind).sort()).toEqual(
      expect.arrayContaining(["change_order", "contract", "material_order", "pay_app"]),
    );
    expect(folder.communications.items.length).toBeGreaterThanOrEqual(1);
    expect(folder.phoneCalls.items.length).toBeGreaterThanOrEqual(1);
  });

  it("b2 cannot open the b1 job folder (NOT_FOUND)", async () => {
    if (!hasDb) return;
    await expectCode(b2Owner().jobFolders.get({ jobId: 1 }), "NOT_FOUND");
  });
});

describe("Phase 10E live: nightly digest", () => {
  it("generate is idempotent per business+date; force regenerates and replaces", async () => {
    if (!hasDb) return;
    const first = await owner().nightlyDigest.generate({ date: SCRATCH_DIGEST_DATE });
    expect(first.created).toBe(true);
    expect(first.replaced).toBe(false);
    expect(first.digest.date).toBe(SCRATCH_DIGEST_DATE);
    expect(typeof first.digest).toBe("object");
    expect(typeof first.digest.cameIn.leads.count).toBe("number");

    const second = await owner().nightlyDigest.generate({ date: SCRATCH_DIGEST_DATE });
    expect(second.created).toBe(false);
    expect(second.replaced).toBe(false);
    expect(second.digest).toEqual(first.digest);

    const forced = await owner().nightlyDigest.generate({ date: SCRATCH_DIGEST_DATE, force: true });
    expect(forced.created).toBe(false);
    expect(forced.replaced).toBe(true);
  });

  it("latest by date returns the scratch digest; latest overall returns today's digest", async () => {
    if (!hasDb) return;
    const dated = await owner().nightlyDigest.latest({ date: SCRATCH_DIGEST_DATE });
    expect((dated as unknown as { date: string } | null)?.date).toBe(SCRATCH_DIGEST_DATE);
    const latest = await owner().nightlyDigest.latest({});
    expect((latest as unknown as { date: string } | null)?.date).toBe(todayKeyInZone("America/New_York"));
    expect(await b2Owner().nightlyDigest.latest({ date: SCRATCH_DIGEST_DATE })).toBeNull();
  });

  it("malformed date is BAD_REQUEST; tech cannot generate", async () => {
    if (!hasDb) return;
    await expectCode(owner().nightlyDigest.generate({ date: "11/30/2026" }), "BAD_REQUEST");
    await expectCode(tech().nightlyDigest.generate({ date: SCRATCH_DIGEST_DATE }), "FORBIDDEN");
  });

  it("the scheduler tick generates the missing daily digest best-effort (b2)", async () => {
    if (!hasDb) return;
    const today = todayKeyInZone("America/New_York");
    const status = await runSchedulerTick();
    expect(status).toBeDefined();
    // After a tick, b2 has a digest for today (created by this tick or
    // an earlier parallel tick — idempotent either way).
    const b2Digest = await db.getNightlyDigestByDate(2, today);
    expect(b2Digest).not.toBeNull();
    expect(typeof b2Digest?.digest).toBe("object");
    expect(status.nightlyDigestsGenerated).toBeGreaterThanOrEqual(0);
  });
});

describe("Phase 10E live: deleteTenantData wipes the new tables", () => {
  it("tenant delete removes job documents, templates and digests (no FK failure)", async () => {
    if (!hasDb) return;
    const slug = `10e-tenant-${RUN_ID}`;
    const businessId = await db.createBusiness({ name: `10E Tenant Test ${RUN_ID}`, slug, plan: "trial", status: "trialing" });
    try {
      const conn = await db.getDb();
      const clientId = await db.createClient({ businessId, name: "Scratch Client" });
      const jobId = await db.createServiceRequest({ businessId, clientId, title: "Scratch job", address: "1 Test Way" });
      await conn!.insert(jobDocuments).values({
        businessId,
        jobId,
        kind: "contract",
        title: "Contract — Scratch job",
        content: { heading: "H", paragraphs: [], lines: [], totals: [], placeholders: [], needsReview: false },
        status: "draft",
        version: 1,
        supersedesId: null,
        createdByUserId: null,
      });
      await conn!.insert(documentTemplates).values({
        businessId,
        kind: "contract",
        name: "Scratch template",
        bodyTemplate: "Hi {{clientName}}",
        isDefault: true,
      });
      await conn!.insert(nightlyDigests).values({
        businessId,
        date: SCRATCH_DIGEST_DATE,
        digest: { businessId, date: SCRATCH_DIGEST_DATE },
        generatedByUserId: null,
      });
      expect(await db.getJobDocuments(businessId)).toHaveLength(1);
      expect(await db.getDocumentTemplates(businessId)).toHaveLength(1);
      expect(await db.getNightlyDigestByDate(businessId, SCRATCH_DIGEST_DATE)).not.toBeNull();

      await db.deleteTenantData(businessId);
      expect(await db.getBusinessById(businessId)).toBeNull();
      expect(await db.getJobDocuments(businessId)).toEqual([]);
      expect(await db.getDocumentTemplates(businessId)).toEqual([]);
      expect(await db.getNightlyDigestByDate(businessId, SCRATCH_DIGEST_DATE)).toBeNull();
    } finally {
      await db.deleteTenantData(businessId).catch(() => undefined);
    }
  });
});
