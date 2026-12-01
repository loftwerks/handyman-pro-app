/**
 * Phase 5 — CRM live tests against the real dev database.
 *
 * No mocks here: real db + real routers + real portal auth (same
 * pattern as tests/invoice-pdf-delivery.test.ts). Skipped when
 * DATABASE_URL is not set. Every row created is deleted in afterAll.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as portalDb from "../server/portalDb";
import { hashPassword } from "../server/_core/passwords";
import { computeEstimateTotals } from "../server/estimates";
import {
  clientCommunications,
  clientReviews,
  clients,
  estimates,
  invoices,
  jobSignatures,
  leads,
  notifications,
  outboundMessages,
  portalAccounts,
  serviceRequests,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);
const TEST_EMAIL = `phase5-test-${RUN_ID}@example.com`;
const OTHER_EMAIL = `phase5-other-${RUN_ID}@example.com`;

let clientId = 0;
let otherClientId = 0;
let portalPassword = "";
let draftEstimateId = 0;
let draftInvoiceId = 0;
let openJobId = 0;
let completedJobId = 0;
let otherCompletedJobId = 0;

function makeStaffCtx(role: "admin" | "technician" = "admin") {
  const user = {
    id: 1,
    businessId: 1,
    openId: "admin-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "email",
    role,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
  } as unknown as TrpcContext["user"];
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip: "127.0.0.1" },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

async function portalLogin(email: string, password: string): Promise<string> {
  const { ctx } = makeStaffCtx();
  const caller = appRouter.createCaller(ctx);
  const result = await caller.portal.login({ email, password });
  return result.token;
}

function portalCaller(token: string) {
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user: null,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: { authorization: `Bearer ${token}` },
    },
    res,
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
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

async function commsFor(client: number) {
  const conn = await db.getDb();
  if (!conn) return [];
  return conn.select().from(clientCommunications).where(eq(clientCommunications.clientId, client));
}

describe.skipIf(!hasDb)("crm — live (real db)", () => {
  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();

    clientId = await db.createClient({
      businessId: 1,
      name: "Phase5 Test Client",
      email: TEST_EMAIL,
      phone: "(313) 555-0100",
      address: "1 Test Way",
      city: "Detroit",
      state: "MI",
      zipCode: "48201",
    });
    portalPassword = "PortalPass123!";
    await portalDb.createPortalAccount(1, clientId, TEST_EMAIL, await hashPassword(portalPassword));

    otherClientId = await db.createClient({ businessId: 1, name: "Phase5 Other Client", email: OTHER_EMAIL });

    openJobId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      categoryId: null,
      title: "Phase5 open job",
      description: "in progress job for review follow-up",
      status: "in_progress",
      priority: "medium",
      technicianId: null,
    });
    completedJobId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      categoryId: null,
      title: "Phase5 completed job",
      description: "already completed",
      status: "completed",
      priority: "medium",
      technicianId: null,
    });
    otherCompletedJobId = await db.createServiceRequest({
      businessId: 1,
      clientId: otherClientId,
      categoryId: null,
      title: "Phase5 other completed job",
      description: "belongs to the other client",
      status: "completed",
      priority: "medium",
      technicianId: null,
    });

    const estimateNumber = await db.generateEstimateNumber(1);
    const totals = computeEstimateTotals(
      [{ description: "Test work", quantity: 1, unitPrice: 100 }],
      { taxRatePct: 6 },
    );
    draftEstimateId = await db.createEstimate({
      businessId: 1,
      estimateNumber,
      clientId,
      title: "Phase5 test estimate",
      lineItems: [{ description: "Test work", quantity: 1, unitPrice: 100 }],
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxRate: "6.00",
      taxAmount: totals.taxAmount,
      depositAmount: totals.depositAmount,
      total: totals.total,
      status: "draft",
    });

    const invoiceNumber = await db.generateInvoiceNumber(1);
    draftInvoiceId = await db.createInvoice({
      businessId: 1,
      invoiceNumber,
      clientId,
      items: [{ description: "Test work", quantity: 1, unitPrice: 100, total: 100 }],
      subtotal: "100.00",
      taxRate: "6.00",
      taxAmount: "6.00",
      total: "106.00",
      status: "draft",
    });
  });

  afterAll(async () => {
    const conn = await db.getDb();
    if (!conn) return;
    await conn.delete(clientCommunications).where(eq(clientCommunications.clientId, clientId));
    await conn.delete(clientCommunications).where(eq(clientCommunications.clientId, otherClientId));
    await conn.delete(clientReviews).where(eq(clientReviews.clientId, clientId));
    await conn.delete(clientReviews).where(eq(clientReviews.clientId, otherClientId));
    await conn.delete(notifications).where(eq(notifications.recipientId, clientId));
    await conn.delete(notifications).where(eq(notifications.recipientId, otherClientId));
    await conn.delete(leads).where(eq(leads.clientId, clientId));
    await conn.delete(estimates).where(eq(estimates.id, draftEstimateId));
    await conn.delete(invoices).where(eq(invoices.id, draftInvoiceId));
    await conn.delete(jobSignatures).where(eq(jobSignatures.jobId, openJobId));
    await conn.delete(serviceRequests).where(eq(serviceRequests.id, openJobId));
    await conn.delete(serviceRequests).where(eq(serviceRequests.id, completedJobId));
    await conn.delete(serviceRequests).where(eq(serviceRequests.id, otherCompletedJobId));
    await conn.delete(portalAccounts).where(eq(portalAccounts.clientId, clientId));
    // Phase 10C: a scheduler tick during the run may queue approval-gated
    // follow-ups for these clients — outboundMessages FK-references clients.
    await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, clientId));
    await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, otherClientId));
    await conn.delete(clients).where(eq(clients.id, clientId));
    await conn.delete(clients).where(eq(clients.id, otherClientId));
  });

  it("lead create -> convert -> client + portal account + job, and the returned password logs in", async () => {
    const { ctx } = makeStaffCtx();
    const caller = appRouter.createCaller(ctx);
    const leadId = await caller.leads.create({
      name: "Live Convert",
      email: `live-convert-${RUN_ID}@example.com`,
      serviceCategoryId: 1,
      message: "Fix the sink",
      preferredDate: "2026-12-20",
      preferredTimeWindow: "09:00-11:00",
    });
    const result = await caller.leads.convert({ id: leadId });
    expect(result.lead.status).toBe("won");
    expect(result.client.email).toBe(`live-convert-${RUN_ID}@example.com`);
    expect(result.job?.status).toBe("new");
    expect(result.job?.scheduledStartTime).toBe("09:00");
    expect(result.job?.scheduledEndTime).toBe("11:00");
    expect(result.portalAccountCreated).toBe(true);
    expect(result.initialPassword).toBeTruthy();
    expect(result.initialPassword!.length).toBeGreaterThanOrEqual(8);
    // The returned password logs in to the portal (hash-only storage).
    const token = await portalLogin(`live-convert-${RUN_ID}@example.com`, result.initialPassword!);
    expect(token.length).toBeGreaterThan(10);
    const portal = portalCaller(token);
    const me = await portal.portal.me();
    expect(me.id).toBe(result.clientId);
    // The password is NOT stored anywhere in plaintext: the account row holds a scrypt hash.
    const account = await portalDb.getPortalAccountByClientId(result.clientId);
    expect(account?.passwordHash.startsWith("scrypt$")).toBe(true);
    expect(account?.passwordHash).not.toContain(result.initialPassword!);
    // Cleanup of the converted client happens via the lead link.
    const conn = await db.getDb();
    await conn!.delete(clientCommunications).where(eq(clientCommunications.clientId, result.clientId));
    await conn!.delete(notifications).where(eq(notifications.recipientId, result.clientId));
    await conn!.delete(leads).where(eq(leads.id, leadId));
    await conn!.delete(serviceRequests).where(eq(serviceRequests.id, result.serviceRequestId));
    await conn!.delete(portalAccounts).where(eq(portalAccounts.clientId, result.clientId));
    await conn!.delete(clients).where(eq(clients.id, result.clientId));
  });

  it("estimate send logs a communication (queued, honest no-provider note)", async () => {
    const { ctx } = makeStaffCtx();
    const caller = appRouter.createCaller(ctx);
    await caller.estimates.send({ id: draftEstimateId });
    const rows = await commsFor(clientId);
    const logged = rows.find((r) => r.relatedType === "estimate" && r.relatedId === draftEstimateId);
    expect(logged).toBeDefined();
    expect(logged?.channel).toBe("email");
    expect(logged?.status).toBe("queued");
    expect(logged?.subject).toContain("sent");
  });

  it("invoice deliver logs a communication (queued)", async () => {
    const { ctx } = makeStaffCtx();
    const caller = appRouter.createCaller(ctx);
    await caller.invoices.deliver({ id: draftInvoiceId });
    const rows = await commsFor(clientId);
    const logged = rows.find((r) => r.relatedType === "invoice" && r.relatedId === draftInvoiceId);
    expect(logged).toBeDefined();
    expect(logged?.channel).toBe("email");
    expect(logged?.status).toBe("queued");
  });

  it("completing a job triggers the review request; portal submitReview works once, only for own completed jobs", async () => {
    const { ctx } = makeStaffCtx();
    const caller = appRouter.createCaller(ctx);
    // Completion gate: a signature is required before a job completes.
    await db.createJobSignature({
      businessId: 1,
      jobId: openJobId,
      signerName: "Phase5 Test Client",
      signatureData: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1 L2 2"/></svg>',
    });
    await caller.requests.update({ id: openJobId, status: "completed" });
    const rows = await commsFor(clientId);
    const reviewRequest = rows.find(
      (r) => r.relatedType === "serviceRequest" && r.relatedId === openJobId && r.subject === "Review request queued",
    );
    expect(reviewRequest).toBeDefined();
    const conn = await db.getDb();
    const notes = await conn!
      .select()
      .from(notifications)
      .where(eq(notifications.relatedEntityId, openJobId));
    expect(notes.some((n) => n.title === "How was your service?")).toBe(true);

    const token = await portalLogin(TEST_EMAIL, portalPassword);
    const portal = portalCaller(token);
    const review = await portal.portal.submitReview({
      serviceRequestId: openJobId,
      rating: 5,
      feedback: "Fast and clean.",
    });
    expect(review.rating).toBe(5);
    await expectCode(
      portal.portal.submitReview({ serviceRequestId: openJobId, rating: 4 }),
      "BAD_REQUEST",
    );
    await expectCode(
      portal.portal.submitReview({ serviceRequestId: otherCompletedJobId, rating: 5 }),
      "FORBIDDEN",
    );
    // Service history shows the completed job; the review is on the client record.
    const detail = await caller.clients.detail({ id: clientId });
    expect(detail.reviews.some((r) => r.serviceRequestId === openJobId)).toBe(true);
  });

  it("portal createRequest feeds the lead pipeline", async () => {
    const token = await portalLogin(TEST_EMAIL, portalPassword);
    const portal = portalCaller(token);
    const requestId = await portal.portal.createRequest({
      title: "Phase5 portal request",
      description: "New leak under the sink",
      categoryId: 1,
    });
    const conn = await db.getDb();
    const found = await conn!
      .select()
      .from(leads)
      .where(eq(leads.serviceRequestId, requestId));
    expect(found.length).toBe(1);
    expect(found[0].source).toBe("portal");
    expect(found[0].clientId).toBe(clientId);
    await conn!.delete(leads).where(eq(leads.serviceRequestId, requestId));
    await conn!.delete(serviceRequests).where(eq(serviceRequests.id, requestId));
  });

  it("CSV export contains the test client; import dedupes by email", async () => {
    const { ctx } = makeStaffCtx();
    const caller = appRouter.createCaller(ctx);
    const { csv } = await caller.clients.exportCsv();
    expect(csv).toContain(TEST_EMAIL);
    const result = await caller.clients.importCsv({
      csv: `name,email\nDup Person,${TEST_EMAIL}\nFresh Person,fresh-${RUN_ID}@example.com`,
    });
    expect(result.created).toBe(1);
    expect(result.skipped).toBe(1);
    const fresh = await db.getClientByEmail(1, `fresh-${RUN_ID}@example.com`);
    expect(fresh).not.toBeNull();
    const conn = await db.getDb();
    if (fresh) await conn!.delete(clients).where(eq(clients.id, fresh.id));
  });

  it("booking.submit is public and creates a booking lead", async () => {
    const { ctx } = makeStaffCtx();
    const caller = appRouter.createCaller(ctx);
    const { leadId } = await caller.booking.submit({
      businessSlug: "handypro-demo-co",
      name: "Live Booker",
      email: `live-booker-${RUN_ID}@example.com`,
      serviceId: 1,
      preferredWindow: "Morning",
    });
    const lead = await db.getLeadById(1, leadId);
    expect(lead?.source).toBe("booking");
    expect(lead?.preferredTimeWindow).toBe("Morning");
    const conn = await db.getDb();
    await conn!.delete(leads).where(eq(leads.id, leadId));
  });
});
