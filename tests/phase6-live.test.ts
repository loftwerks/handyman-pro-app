/**
 * Phase 6 — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Every row created is deleted in afterAll. Date ranges use
 * June 2026 — no seeded row and no other test suite writes there — so
 * the revenue / conversion assertions are deterministic despite the
 * parallel workers sharing one dev DB.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import {
  estimates,
  estimateTemplates,
  invoices,
  jobCostEntries,
  jobTimeEntries,
  priceBookItems,
  serviceRequests,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

let clientId = 0;
let jobId = 0;
let priceBookId = 0;
let templateId = 0;
let estimateId = 0;
let invoiceId = 0;
let costEntryId = 0;
let timeEntryIds: number[] = [];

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

describe.skipIf(!hasDb)("phase6 — live (real db)", () => {
  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();

    clientId = await db.createClient({
      businessId: 1,
      name: "Phase6 Test Client",
      email: `phase6-test-${RUN_ID}@example.com`,
      phone: "(313) 555-0100",
      address: "1 Test Way",
      city: "Detroit",
      state: "MI",
      zipCode: "48201",
    });
    jobId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      title: "Phase6 live margin job",
      description: "Live margin test job",
      status: "completed",
      priority: "medium",
      technicianId: 1, // Andre Whitfield, $65/hr (seeded technician 1)
      scheduledDate: new Date("2026-06-15T14:00:00Z"),
      scheduledStartTime: "09:00",
      scheduledEndTime: "11:00",
      estimatedCost: "500.00",
      address: "1 Test Way",
    });
    // 2 clocked hours on the job: 09:00–11:00 UTC on 2026-06-15.
    for (const [type, at] of [
      ["clock_in", new Date("2026-06-15T14:00:00Z")],
      ["clock_out", new Date("2026-06-15T16:00:00Z")],
    ] as const) {
      timeEntryIds.push(
        await db.createJobTimeEntry({ businessId: 1, jobId, technicianId: 1, type, at, note: null }),
      );
    }
    invoiceId = await db.createInvoice({
      businessId: 1,
      invoiceNumber: `INV-P6-${RUN_ID}`,
      clientId,
      serviceRequestId: jobId,
      items: [{ description: "Live job", quantity: 1, unitPrice: 500, total: 500 }],
      subtotal: "500.00",
      taxRate: "0.00",
      taxAmount: "0.00",
      total: "500.00",
      status: "paid",
      amountPaid: "500.00",
      dueDate: new Date("2026-06-20T17:00:00Z"),
      paidAt: new Date("2026-06-15T16:00:00Z"),
    });
  });

  afterAll(async () => {
    const conn = await db.getDb();
    if (!conn) return;
    // Children first; each delete is guarded so a failed test still cleans up.
    if (estimateId) await db.deleteEstimate(1, estimateId).catch(() => undefined);
    if (templateId) await db.deleteEstimateTemplate(1, templateId).catch(() => undefined);
    if (costEntryId) await db.deleteJobCostEntry(1, costEntryId).catch(() => undefined);
    if (invoiceId) await db.deleteInvoice(1, invoiceId).catch(() => undefined);
    for (const id of timeEntryIds) {
      await conn.delete(jobTimeEntries).where(eq(jobTimeEntries.id, id)).catch(() => undefined);
    }
    if (jobId) await db.deleteServiceRequest(1, jobId).catch(() => undefined);
    if (priceBookId) await db.deletePriceBookItem(1, priceBookId).catch(() => undefined);
    if (clientId) await db.deleteClient(1, clientId).catch(() => undefined);
  });

  it("price book CRUD round-trips through the real router", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const created = await caller.priceBook.create({
      type: "material",
      name: `Phase6 live valve ${RUN_ID}`,
      unitPrice: 42.5,
      category: "Plumbing",
    });
    expect(created).not.toBeNull();
    priceBookId = created!.id;
    expect(created!.unitPrice).toBe("42.50");

    const found = await caller.priceBook.list({ search: `Phase6 live valve ${RUN_ID}` });
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe(priceBookId);

    const updated = await caller.priceBook.update({ id: priceBookId, unitPrice: 50 });
    expect(updated?.unitPrice).toBe("50.00");
    expect(await caller.priceBook.get({ id: priceBookId })).not.toBeNull();
    expect(await caller.priceBook.get({ id: 999999 })).toBeNull();
  });

  it("seeded price book is present and the water heater is priced", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const items = await caller.priceBook.list({ search: "50-gal water heater" });
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(items[0].unitPrice).toBe("720.00");
    expect(items[0].type).toBe("material");
    const all = await caller.priceBook.list({});
    expect(all.length).toBeGreaterThanOrEqual(19);
  });

  it("createFromTemplate resolves the CURRENT price book price (live DoD)", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    // Template priced from the live item above ($50 after the update).
    templateId = await db.createEstimateTemplate({
      businessId: 1,
      name: `Phase6 live template ${RUN_ID}`,
      category: "Plumbing",
      categoryId: 1,
      lineItems: [
        { description: "Live valve", quantity: 2, unitPrice: 42.5, priceBookItemId: priceBookId },
        { description: "Labour", quantity: 1, unitPrice: 100 },
      ],
      taxRate: "0.00",
      propertyType: "residential",
    });
    estimateId = await caller.estimates.createFromTemplate({
      templateId,
      clientId,
      title: "Live template estimate",
    });
    const created = await db.getEstimateById(1, estimateId);
    expect(created).toBeDefined();
    // 2 × $50 (current price, not the $42.50 stored in the template) + $100 = $200.
    expect(created!.total).toBe("200.00");
    const line = (created!.lineItems as any[]).find((l) => l.priceBookItemId === priceBookId);
    expect(line.unitPrice).toBe(50);
  });

  it("job margin is computed live from time entries, costs and invoices", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const created = await caller.jobCosts.add({
      jobId,
      kind: "material",
      description: "Live parts",
      quantity: 1,
      unitCost: 70,
    });
    costEntryId = created!.id;
    expect(created!.totalCost).toBe("70.00");

    const margin = await caller.jobCosts.margin({ jobId });
    // Invoiced $500; labour 120 min at Andre's $65/hr = $130; materials $70.
    expect(margin.invoicedTotal).toBe("500.00");
    expect(margin.labourMinutes).toBe(120);
    expect(margin.labourCost).toBe("130.00");
    expect(margin.materialsCost).toBe("70.00");
    expect(margin.totalCost).toBe("200.00");
    expect(margin.grossMargin).toBe("300.00");
    expect(margin.grossMarginPercent).toBe(60);
  });

  it("revenueByPeriod finds only the June invoice in a June window", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const result = await caller.reports.revenueByPeriod({
      startDate: "2026-06-01",
      endDate: "2026-06-30",
      compareStartDate: "2026-05-01",
      compareEndDate: "2026-05-31",
    });
    expect(result.revenue).toBe("500.00");
    expect(result.invoiceCount).toBe(1);
    expect(result.comparison?.revenue).toBe("0.00");
    expect(result.comparison?.invoiceCount).toBe(0);
    const { csv } = await caller.reports.revenueByPeriodCsv({
      startDate: "2026-06-01",
      endDate: "2026-06-30",
    });
    expect(csv).toContain("2026-06-01,2026-06-30,500.00,1");
  });

  it("quoteConversion counts a June estimate created directly in the db", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const conn = await db.getDb();
    await conn!.insert(estimates).values({
      businessId: 1,
      estimateNumber: `EST-P6-${RUN_ID}`,
      clientId,
      title: "June quote",
      lineItems: [{ description: "Work", quantity: 1, unitPrice: 100 }],
      subtotal: "100.00",
      discountAmount: "0.00",
      taxRate: "0.00",
      taxAmount: "0.00",
      depositAmount: "0.00",
      total: "100.00",
      status: "approved",
      sentAt: new Date("2026-06-10T12:00:00Z"),
      createdAt: new Date("2026-06-10T12:00:00Z"),
    });
    const result = await caller.reports.quoteConversion({
      startDate: "2026-06-01",
      endDate: "2026-06-30",
    });
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(result.approved).toBeGreaterThanOrEqual(1);
    expect(result.conversionRate).not.toBeNull();
    // Clean up the June estimate (not tracked in estimateId).
    await conn!.delete(estimates).where(eq(estimates.estimateNumber, `EST-P6-${RUN_ID}`));
  });

  it("dashboard.overview returns the business timezone and today's jobs", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const result = await caller.dashboard.overview();
    expect(result.timezone).toBe("America/New_York");
    expect(result.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof result.revenueThisMonth).toBe("string");
    expect(typeof result.revenueLastMonth).toBe("string");
    expect(Array.isArray(result.todayJobs)).toBe(true);
    expect(Array.isArray(result.unansweredEstimates)).toBe(true);
    expect(result.overdueCount).toBeGreaterThanOrEqual(0);
  });

  it("accountantExport returns four CSVs with headers", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const out = await caller.reports.accountantExport();
    expect(out.clientsCsv.split("\n")[0]).toContain("name,email");
    expect(out.invoicesCsv).toContain(`INV-P6-${RUN_ID}`);
    expect(out.paymentsCsv.split("\n")[0]).toContain("invoiceId");
    expect(out.jobsCsv).toContain("Phase6 live margin job");
  });

  it("jobCosts.add rejects labour and an unknown job", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    await expectCode(
      caller.jobCosts.add({ jobId, kind: "labour" as never, description: "x", unitCost: 1 }),
      "BAD_REQUEST",
    );
    await expectCode(
      caller.jobCosts.add({ jobId: 999999, kind: "material", description: "x", unitCost: 1 }),
      "NOT_FOUND",
    );
  });
});
