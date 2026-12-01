/**
 * Phase 6 — price book, job costing, reports, dashboard overview.
 *
 * Mocked-db section: the db module is an in-memory store so the real
 * routers run against it (same pattern as tests/crm-phase5.test.ts).
 * Real-DB coverage lives in tests/phase6-live.test.ts. Pure report math
 * is also exercised directly through server/reports.ts (incl. the DST
 * day-length check).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import {
  computeJobMargin,
  periodBounds,
  revenueByPeriod,
  rowsToCsv,
} from "../server/reports";

vi.mock("../server/_core/env", () => ({
  ENV: {
    appId: "test-app",
    cookieSecret: "test-portal-secret-do-not-use-in-prod",
    databaseUrl: "",
    oAuthServerUrl: "",
    ownerOpenId: "",
    isProduction: false,
    forgeApiUrl: "",
    forgeApiKey: "",
  },
}));

vi.mock("../server/_core/sdk", () => ({
  sdk: {
    createSessionToken: vi.fn(async () => "test-session-token"),
  },
}));

vi.mock("../server/portalDb", () => {
  const fn = () => vi.fn();
  return {
    getPortalAccountByEmail: fn(),
    getPortalAccountByClientId: fn(),
    createPortalAccount: fn(),
    setResetToken: fn(),
    verifyResetToken: fn(),
    updatePortalPassword: fn(),
    updatePortalAccountEmail: fn(),
    listPendingResetAccounts: fn(),
  };
});

// Mocked db: only the exports the Phase 6 procedures (and the
// estimates procedures they touch) call. Everything else is a no-op.
vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    upsertUser: fn(),
    getUserByOpenId: fn(),
    getClients: fn(),
    getClientById: fn(),
    getTechnicians: fn(),
    getTechnicianById: fn(),
    getTechnicianByUserId: fn(),
    getServiceRequests: fn(),
    getServiceRequestById: fn(),
    getServiceRequestsByDate: fn(),
    getServiceRequestsInRange: fn(),
    getInvoices: fn(),
    getInvoiceById: fn(),
    getOverdueInvoices: fn(),
    getPayments: fn(),
    getBusinessSettings: fn(),
    getDashboardStats: fn(),
    getEstimates: fn(),
    getEstimateById: fn(),
    createEstimate: fn(),
    updateEstimate: fn(),
    generateEstimateNumber: fn(),
    getEstimateTemplateById: fn(),
    getUnansweredEstimates: fn(),
    getJobTimeEntries: fn(),
    getAllJobTimeEntries: fn(),
    getAllClientReviews: fn(),
    getLeads: fn(),
    getRecurringServices: fn(),
    getRecurringServiceInstances: fn(),
    getPriceBookItems: fn(),
    getPriceBookItemById: fn(),
    createPriceBookItem: fn(),
    updatePriceBookItem: fn(),
    deletePriceBookItem: fn(),
    getJobCostEntries: fn(),
    getJobCostEntryById: fn(),
    createJobCostEntry: fn(),
    updateJobCostEntry: fn(),
    deleteJobCostEntry: fn(),
    // Referenced by other routers only; listed so the mocked module
    // stays a faithful stand-in if a test ever reaches them.
    getServiceCategories: fn(),
    createServiceRequest: fn(),
    updateServiceRequest: fn(),
    getJobSignatureByJobId: fn(),
    getIncompleteRequiredChecklistItems: fn(),
    getNotifications: fn(),
    createNotification: fn(),
    sendEstimate: fn(),
    markEstimateViewed: fn(),
    convertEstimate: fn(),
    expireDueEstimates: fn(),
    queueEstimateReminder: fn(),
    getEstimateTemplates: fn(),
    createEstimateTemplate: fn(),
    updateEstimateTemplate: fn(),
    deleteEstimateTemplate: fn(),
    getJobChecklistItems: fn(),
    getJobPhotos: fn(),
    getJobPhotoById: fn(),
    getScheduleSlots: fn(),
    getRecurringServiceById: fn(),
    createRecurringService: fn(),
    updateRecurringService: fn(),
    deleteRecurringService: fn(),
    pauseRecurringService: fn(),
    resumeRecurringService: fn(),
    calculateNextServiceDate: fn(),
  };
});

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    businessId: 1,
    id: 1,
    openId: "admin-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "email",
    role: "admin",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    ...overrides,
  } as UserRow;
}

const adminUser = makeUser({ id: 1, role: "admin" });
const techUser = makeUser({ id: 5, openId: "tech-openid", name: "Andre", email: "tech@example.com", role: "technician" });

function makeCtx(user: UserRow | null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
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

// --- In-memory stores ---
let priceBook: Map<number, any>;
let jobs: Map<number, any>;
let costEntries: Map<number, any>;
let invoices: any[];
let estimates: Map<number, any>;
let templates: Map<number, any>;
let settings: any;
let nextId: number;

const technicians = [
  { id: 7, userId: 5, name: "Andre Whitfield", email: "tech1@demo.handyman", hourlyRate: "65.00" },
  { id: 8, userId: 6, name: "Sofia Ramirez", email: "tech2@demo.handyman", hourlyRate: "55.00" },
  { id: 9, userId: null, name: "No Rate Tech", email: "norate@demo.handyman", hourlyRate: null },
];

const clients = [
  { id: 1, name: "Marcus Johnson", email: "marcus@example.com" },
  { id: 2, name: "Smith, John", email: "john@example.com" },
];

function jobRow(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    clientId: 1,
    categoryId: 1,
    title: `Job ${id}`,
    description: null,
    status: "completed",
    priority: "medium",
    technicianId: 7,
    scheduledDate: new Date("2026-11-20T14:00:00Z"),
    scheduledStartTime: "09:00",
    scheduledEndTime: "11:00",
    actualStartTime: null,
    actualEndTime: null,
    estimatedCost: null,
    actualCost: null,
    address: "1 Main St",
    latitude: null,
    longitude: null,
    photos: null,
    notes: null,
    customerNotes: null,
    completionNotes: null,
    materialsUsed: null,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
    ...overrides,
  };
}

function resetStores() {
  priceBook = new Map([
    [1, { id: 1, type: "service", name: "Faucet repair labour", description: null, unit: "hour", unitPrice: "45.00", labourRate: "65.00", markupPercent: null, category: "Plumbing", active: true, createdAt: new Date(), updatedAt: new Date() }],
    [2, { id: 2, type: "material", name: "50-gal water heater", description: null, unit: "each", unitPrice: "720.00", labourRate: null, markupPercent: "15.00", category: "Plumbing", active: true, createdAt: new Date(), updatedAt: new Date() }],
    [3, { id: 3, type: "material", name: "Old panel (discontinued)", description: null, unit: "each", unitPrice: "100.00", labourRate: null, markupPercent: null, category: "Electrical", active: false, createdAt: new Date(), updatedAt: new Date() }],
  ]);
  jobs = new Map([
    [1, jobRow(1, { title: "Fix leaking kitchen faucet", status: "completed", technicianId: 7, clientId: 1 })],
    [2, jobRow(2, { title: "Install ceiling fan", status: "scheduled", technicianId: 7, clientId: 1, scheduledDate: new Date("2026-11-21T15:00:00Z") })],
    [3, jobRow(3, { title: "Unclog drain", status: "new", technicianId: null, clientId: 2, scheduledDate: null, scheduledStartTime: null, scheduledEndTime: null })],
    [4, jobRow(4, { title: "Repaint bedroom", status: "completed", technicianId: 8, clientId: 2, scheduledDate: new Date("2026-11-25T14:00:00Z") })],
    [5, jobRow(5, { title: "Unrated job", status: "completed", technicianId: 9, clientId: 1, scheduledDate: new Date("2026-11-26T14:00:00Z") })],
  ]);
  costEntries = new Map([
    [1, { id: 1, jobId: 1, kind: "material", description: "Faucet cartridge + supply lines", quantity: "1.00", unitCost: "75.00", totalCost: "75.00", technicianId: 7, createdAt: new Date(), updatedAt: new Date() }],
    [2, { id: 2, jobId: 4, kind: "material", description: "Paint + primer", quantity: "1.00", unitCost: "185.00", totalCost: "185.00", technicianId: 8, createdAt: new Date(), updatedAt: new Date() }],
  ]);
  invoices = [
    { id: 1, invoiceNumber: "INV-1", clientId: 1, serviceRequestId: 1, total: "174.90", amountPaid: "174.90", status: "paid", paidAt: new Date("2026-11-20T16:00:00Z"), dueDate: new Date("2026-11-19T17:00:00Z"), createdAt: new Date("2026-11-20T00:00:00Z") },
    { id: 2, invoiceNumber: "INV-2", clientId: 1, serviceRequestId: 2, total: "500.00", amountPaid: "0.00", status: "sent", paidAt: null, dueDate: new Date("2026-12-05T17:00:00Z"), createdAt: new Date("2026-11-21T00:00:00Z") },
    { id: 3, invoiceNumber: "INV-3", clientId: 2, serviceRequestId: 4, total: "1000.00", amountPaid: "1000.00", status: "paid", paidAt: new Date("2026-11-25T16:00:00Z"), dueDate: new Date("2026-11-24T17:00:00Z"), createdAt: new Date("2026-11-25T00:00:00Z") },
    { id: 4, invoiceNumber: "INV-4", clientId: 2, serviceRequestId: null, total: "233.20", amountPaid: "0.00", status: "overdue", paidAt: null, dueDate: new Date("2026-11-10T17:00:00Z"), createdAt: new Date("2026-11-01T00:00:00Z") },
    // Timezone boundary: paid 2026-11-30T04:30Z = Nov 29 23:30 EST.
    { id: 5, invoiceNumber: "INV-5", clientId: 1, serviceRequestId: 1, total: "50.00", amountPaid: "50.00", status: "paid", paidAt: new Date("2026-11-30T04:30:00Z"), dueDate: new Date("2026-11-29T17:00:00Z"), createdAt: new Date("2026-11-29T00:00:00Z") },
    // Prior period: paid Nov 15.
    { id: 6, invoiceNumber: "INV-6", clientId: 1, serviceRequestId: 4, total: "200.00", amountPaid: "200.00", status: "paid", paidAt: new Date("2026-11-15T16:00:00Z"), dueDate: new Date("2026-11-14T17:00:00Z"), createdAt: new Date("2026-11-15T00:00:00Z") },
  ];
  estimates = new Map([
    [1, { id: 1, estimateNumber: "EST-1", clientId: 1, title: "Faucet", status: "converted", createdAt: new Date("2026-11-10T00:00:00Z"), sentAt: new Date("2026-11-10T00:00:00Z"), convertedServiceRequestId: 1, lineItems: [{ description: "Faucet", quantity: 1, unitPrice: 75 }] }],
    [2, { id: 2, estimateNumber: "EST-2", clientId: 1, title: "Fan", status: "sent", createdAt: new Date("2026-11-12T00:00:00Z"), sentAt: new Date("2026-11-12T00:00:00Z"), convertedServiceRequestId: null, lineItems: [] }],
    [3, { id: 3, estimateNumber: "EST-3", clientId: 2, title: "Paint", status: "approved", createdAt: new Date("2026-11-13T00:00:00Z"), sentAt: new Date("2026-11-13T00:00:00Z"), convertedServiceRequestId: null, lineItems: [] }],
    [4, { id: 4, estimateNumber: "EST-4", clientId: 2, title: "Deck", status: "declined", createdAt: new Date("2026-11-14T00:00:00Z"), sentAt: new Date("2026-11-14T00:00:00Z"), convertedServiceRequestId: null, lineItems: [] }],
    [5, { id: 5, estimateNumber: "EST-5", clientId: 1, title: "Draft", status: "draft", createdAt: new Date("2026-11-16T00:00:00Z"), sentAt: null, convertedServiceRequestId: null, lineItems: [] }],
  ]);
  templates = new Map([
    [1, { id: 1, name: "Water Heater Replacement", category: "Plumbing", categoryId: 1, taxRate: "6.00", terms: null, customerNotes: null, propertyType: "residential", lineItems: [
      { description: "50-gal water heater", quantity: 1, unitPrice: 720, priceBookItemId: 2 },
      { description: "Labor — install (3 hrs)", quantity: 3, unitPrice: 50 },
    ] }],
    [2, { id: 2, name: "Old Template", category: "Electrical", categoryId: 2, taxRate: "6.00", terms: null, customerNotes: null, propertyType: "residential", lineItems: [
      { description: "Old panel", quantity: 1, unitPrice: 100, priceBookItemId: 3 },
    ] }],
  ]);
  settings = { timezone: "America/New_York", workingHoursStart: "08:00", workingHoursEnd: "18:00", defaultLabourRate: "65.00" };
  nextId = 100;
}

const faucetTimeEntries = [
  { id: 1, jobId: 1, technicianId: 7, type: "clock_in", at: new Date("2026-11-20T14:00:00Z"), note: null, createdAt: new Date() },
  { id: 2, jobId: 1, technicianId: 7, type: "pause", at: new Date("2026-11-20T15:00:00Z"), note: null, createdAt: new Date() },
  { id: 3, jobId: 1, technicianId: 7, type: "resume", at: new Date("2026-11-20T15:15:00Z"), note: null, createdAt: new Date() },
  { id: 4, jobId: 1, technicianId: 7, type: "clock_out", at: new Date("2026-11-20T16:00:00Z"), note: null, createdAt: new Date() },
];

beforeEach(() => {
  vi.clearAllMocks();
  resetStores();
  const mockedDb = vi.mocked(db);

  mockedDb.getTechnicianByUserId.mockImplementation(async (_businessId: number, userId: number) => {
    const tech = technicians.find((t) => t.userId === userId);
    return (tech ?? undefined) as never;
  });
  mockedDb.getTechnicians.mockImplementation(async () => technicians as never);
  mockedDb.getTechnicianById.mockImplementation(async (_businessId: number, id: number) => technicians.find((t) => t.id === id) as never);
  mockedDb.getClients.mockImplementation(async () => clients as never);
  mockedDb.getClientById.mockImplementation(async (_businessId: number, id: number) => clients.find((c) => c.id === id) as never);
  mockedDb.getServiceRequests.mockImplementation(async () => [...jobs.values()] as never);
  mockedDb.getServiceRequestById.mockImplementation(async (_businessId: number, id: number) => {
    const j = jobs.get(id);
    return j ? { ...j } : undefined;
  });
  mockedDb.getServiceRequestsInRange.mockImplementation(async (_businessId: number, start: Date, end: Date) =>
    [...jobs.values()].filter((j) => j.scheduledDate && new Date(j.scheduledDate) >= start && new Date(j.scheduledDate) < end) as never,
  );
  mockedDb.getInvoices.mockImplementation(async () => invoices as never);
  mockedDb.getOverdueInvoices.mockImplementation(async () => invoices.filter((i) => i.status === "overdue") as never);
  mockedDb.getPayments.mockImplementation(async () => []);
  mockedDb.getBusinessSettings.mockImplementation(async () => settings as never);
  mockedDb.getEstimates.mockImplementation(async () => [...estimates.values()] as never);
  mockedDb.getEstimateById.mockImplementation(async (_businessId: number, id: number) => estimates.get(id) as never);
  mockedDb.generateEstimateNumber.mockImplementation(async () => "EST-000099");
  mockedDb.createEstimate.mockImplementation(async (data: any) => {
    const id = nextId++;
    estimates.set(id, { id, createdAt: new Date(), updatedAt: new Date(), ...data });
    return id;
  });
  mockedDb.updateEstimate.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const e = estimates.get(id);
    if (e) Object.assign(e, data);
  });
  mockedDb.getEstimateTemplateById.mockImplementation(async (_businessId: number, id: number) => templates.get(id) as never);
  mockedDb.getUnansweredEstimates.mockImplementation(async () => [
    { ...estimates.get(2), ageDays: 9 },
  ] as never);
  mockedDb.getJobTimeEntries.mockImplementation(async (_businessId: number, jobId: number) =>
    (jobId === 1 ? faucetTimeEntries : jobId === 5
      ? [{ id: 9, jobId: 5, technicianId: 9, type: "clock_in", at: new Date("2026-11-26T14:00:00Z"), note: null, createdAt: new Date() },
         { id: 10, jobId: 5, technicianId: 9, type: "clock_out", at: new Date("2026-11-26T15:00:00Z"), note: null, createdAt: new Date() }]
      : []) as never,
  );
  mockedDb.getAllJobTimeEntries.mockImplementation(async () => [...faucetTimeEntries] as never);
  mockedDb.getAllClientReviews.mockImplementation(async () => [
    { id: 1, clientId: 1, serviceRequestId: 1, rating: 5, feedback: "Great", createdAt: new Date() },
    { id: 2, clientId: 2, serviceRequestId: 4, rating: 4, feedback: "Good", createdAt: new Date() },
  ] as never);
  mockedDb.getLeads.mockImplementation(async () => [
    { id: 1, source: "booking", serviceRequestId: 2, status: "won" },
    { id: 2, source: "portal", serviceRequestId: 3, status: "won" },
  ] as never);
  mockedDb.getRecurringServices.mockImplementation(async () => [
    { id: 1, clientId: 1, title: "Weekly Lawn Care", frequency: "weekly", estimatedCost: "85.00", status: "active" },
    { id: 2, clientId: 2, title: "Monthly HVAC", frequency: "monthly", estimatedCost: "45.00", status: "paused" },
  ] as never);
  mockedDb.getRecurringServiceInstances.mockImplementation(async () => [
    { id: 1, recurringServiceId: 1, serviceRequestId: 4, status: "completed" },
  ] as never);

  // --- Phase 6 in-memory implementations ---
  mockedDb.getPriceBookItems.mockImplementation(async (_businessId: number, filters?: any) => {
    let rows = [...priceBook.values()];
    if (filters?.category) rows = rows.filter((r) => r.category === filters.category);
    if (filters?.type) rows = rows.filter((r) => r.type === filters.type);
    if (filters?.activeOnly) rows = rows.filter((r) => r.active);
    if (filters?.search) {
      const term = filters.search.toLowerCase();
      rows = rows.filter((r) => r.name.toLowerCase().includes(term));
    }
    return rows as never;
  });
  mockedDb.getPriceBookItemById.mockImplementation(async (_businessId: number, id: number) => priceBook.get(id) ?? null);
  mockedDb.createPriceBookItem.mockImplementation(async (data: any) => {
    const id = nextId++;
    priceBook.set(id, { id, createdAt: new Date(), updatedAt: new Date(), ...data });
    return id;
  });
  mockedDb.updatePriceBookItem.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const row = priceBook.get(id);
    if (row) Object.assign(row, data);
  });
  mockedDb.deletePriceBookItem.mockImplementation(async (_businessId: number, id: number) => {
    // Mirrors the real implementation: refuse when an estimate or
    // template line references the item.
    const referenced = [...estimates.values(), ...templates.values()].some((row) =>
      (row.lineItems ?? []).some((item: any) => item.priceBookItemId === id),
    );
    if (referenced) return false;
    priceBook.delete(id);
    return true;
  });
  mockedDb.getJobCostEntries.mockImplementation(async (_businessId: number, jobId: number) =>
    [...costEntries.values()].filter((e) => e.jobId === jobId) as never,
  );
  mockedDb.getJobCostEntryById.mockImplementation(async (_businessId: number, id: number) => costEntries.get(id) ?? null);
  mockedDb.createJobCostEntry.mockImplementation(async (data: any) => {
    const id = nextId++;
    costEntries.set(id, { id, createdAt: new Date(), updatedAt: new Date(), ...data });
    return id;
  });
  mockedDb.updateJobCostEntry.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const row = costEntries.get(id);
    if (row) Object.assign(row, data);
  });
  mockedDb.deleteJobCostEntry.mockImplementation(async (_businessId: number, id: number) => {
    costEntries.delete(id);
  });
});

describe("priceBook router", () => {
  it("lists all items, filters by search/category/type/activeOnly", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    expect((await caller.priceBook.list({})).length).toBe(3);
    expect(await caller.priceBook.list({ search: "water heater" })).toHaveLength(1);
    expect(await caller.priceBook.list({ category: "Plumbing" })).toHaveLength(2);
    expect(await caller.priceBook.list({ type: "material" })).toHaveLength(2);
    expect(await caller.priceBook.list({ activeOnly: true })).toHaveLength(2);
  });

  it("get returns the item, null for a missing id", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    expect((await caller.priceBook.get({ id: 2 }))?.name).toBe("50-gal water heater");
    expect(await caller.priceBook.get({ id: 999 })).toBeNull();
  });

  it("create/update are admin-only; update changes the price", async () => {
    const admin = appRouter.createCaller(makeCtx(adminUser));
    const created = await admin.priceBook.create({
      type: "material", name: "Test valve", unitPrice: 12.5, category: "Plumbing",
    });
    expect(created?.unitPrice).toBe("12.50");
    expect(created?.active).toBe(true);
    const updated = await admin.priceBook.update({ id: created!.id, unitPrice: 15 });
    expect(updated?.unitPrice).toBe("15.00");

    const tech = appRouter.createCaller(makeCtx(techUser));
    await expectCode(tech.priceBook.create({ type: "service", name: "Nope", unitPrice: 1 }), "FORBIDDEN");
    await expectCode(tech.priceBook.update({ id: 1, unitPrice: 1 }), "FORBIDDEN");
    await expectCode(tech.priceBook.delete({ id: 1 }), "FORBIDDEN");
  });

  it("delete refuses a referenced item and deletes an unreferenced one", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    // Item 2 is referenced by the Water Heater template; item 1 by estimate 1? No —
    // estimate 1 has no priceBookItemId; template 1 references item 2.
    expect(await caller.priceBook.delete({ id: 2 })).toEqual({ deleted: false, referenced: true });
    expect(await caller.priceBook.delete({ id: 1 })).toEqual({ deleted: true, referenced: false });
    await expectCode(caller.priceBook.delete({ id: 999 }), "NOT_FOUND");
  });

  it("rejects unauthenticated access", async () => {
    const caller = appRouter.createCaller(makeCtx(null));
    await expectCode(caller.priceBook.list({}), "UNAUTHORIZED");
  });
});

describe("estimate price-book resolution (the DoD hinge)", () => {
  it("createFromTemplate re-prices referenced lines from the CURRENT price book", async () => {
    // Current price of the water heater is now $800, not the $720 stored in the template.
    priceBook.get(2)!.unitPrice = "800.00";
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const id = await caller.estimates.createFromTemplate({
      templateId: 1, clientId: 1, title: "Heater job",
    });
    const created = estimates.get(id)!;
    const heaterLine = created.lineItems.find((l: any) => l.priceBookItemId === 2);
    expect(heaterLine.unitPrice).toBe(800);
    // 800 + 3*50 = 950 subtotal; 6% tax = 57; total 1007.
    expect(created.subtotal).toBe("950.00");
    expect(created.total).toBe("1007.00");
    expect(created.status).toBe("draft");
  });

  it("createFromTemplate keeps the template price when the item is inactive", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const id = await caller.estimates.createFromTemplate({
      templateId: 2, clientId: 1, title: "Old job",
    });
    const created = estimates.get(id)!;
    expect(created.lineItems[0].unitPrice).toBe(100);
    expect(created.total).toBe("106.00");
  });

  it("estimates.create re-prices a referenced line and rejects an unknown reference", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    priceBook.get(1)!.unitPrice = "55.00";
    const id = await caller.estimates.create({
      clientId: 1,
      title: "Faucet job",
      lineItems: [{ description: "Faucet repair labour", quantity: 2, unitPrice: 999, priceBookItemId: 1 }],
    });
    const created = estimates.get(id)!;
    expect(created.lineItems[0].unitPrice).toBe(55);
    expect(created.subtotal).toBe("110.00");

    await expectCode(
      caller.estimates.create({
        clientId: 1,
        title: "Bad ref",
        lineItems: [{ description: "x", quantity: 1, unitPrice: 1, priceBookItemId: 999 }],
      }),
      "BAD_REQUEST",
    );
  });

  it("estimates.create without a reference behaves exactly as before", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const id = await caller.estimates.create({
      clientId: 1,
      title: "Free-form",
      lineItems: [{ description: "Custom work", quantity: 1, unitPrice: 123.45 }],
    });
    expect(estimates.get(id)!.total).toBe("123.45");
  });

  it("estimates.update re-prices new referenced lines, not untouched ones", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    // Draft estimate 5: give it a referenced line, then update a
    // non-money field — the price must NOT move.
    estimates.get(5)!.lineItems = [{ description: "Heater", quantity: 1, unitPrice: 720, priceBookItemId: 2 }];
    priceBook.get(2)!.unitPrice = "800.00";
    await caller.estimates.update({ id: 5, title: "Renamed draft" });
    expect(estimates.get(5)!.lineItems[0].unitPrice).toBe(720);
    // Updating the lines re-prices them.
    await caller.estimates.update({
      id: 5,
      lineItems: [{ description: "Heater", quantity: 1, unitPrice: 720, priceBookItemId: 2 }],
    });
    expect(estimates.get(5)!.lineItems[0].unitPrice).toBe(800);
  });
});

describe("jobCosts router + margin", () => {
  it("add computes totalCost and rejects kind=labour", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const entry = await caller.jobCosts.add({
      jobId: 1, kind: "material", description: "Extra pipe", quantity: 3, unitCost: 10.5,
    });
    expect(entry?.totalCost).toBe("31.50");
    await expectCode(
      caller.jobCosts.add({ jobId: 1, kind: "labour" as never, description: "x", unitCost: 10 }),
      "BAD_REQUEST",
    );
  });

  it("list/get return entries, get is null for a missing id", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    expect(await caller.jobCosts.list({ jobId: 1 })).toHaveLength(1);
    expect(await caller.jobCosts.list({ jobId: 2 })).toHaveLength(0);
    expect((await caller.jobCosts.get({ id: 1 }))?.description).toContain("Faucet");
    expect(await caller.jobCosts.get({ id: 999 })).toBeNull();
  });

  it("update recomputes the total; remove deletes", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const updated = await caller.jobCosts.update({ id: 1, quantity: 2 });
    expect(updated?.quantity).toBe("2.00");
    expect(updated?.totalCost).toBe("150.00");
    expect(await caller.jobCosts.remove({ id: 1 })).toEqual({ deleted: true });
    expect(await caller.jobCosts.list({ jobId: 1 })).toHaveLength(0);
  });

  it("a technician can only cost their own jobs", async () => {
    const tech = appRouter.createCaller(makeCtx(techUser)); // tech 7
    const entry = await tech.jobCosts.add({ jobId: 1, kind: "other", description: "Disposal fee", unitCost: 25 });
    expect(entry?.jobId).toBe(1);
    await expectCode(
      tech.jobCosts.add({ jobId: 4, kind: "other", description: "x", unitCost: 1 }),
      "FORBIDDEN",
    );
    // Entry 2 sits on job 4 (Sofia's job) — tech 7 may not remove it.
    await expectCode(tech.jobCosts.remove({ id: 2 }), "FORBIDDEN");
    // ...but removing his own entry works.
    expect(await tech.jobCosts.remove({ id: 1 })).toEqual({ deleted: true });
  });

  it("margin: labour from time entries + materials vs invoiced total", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const margin = await caller.jobCosts.margin({ jobId: 1 });
    // Invoiced: INV-1 174.90 + INV-5 50.00 = 224.90 (both link to job 1).
    expect(margin.invoicedTotal).toBe("224.90");
    expect(margin.invoiceCount).toBe(2);
    // Labour: 105 minutes at Andre's $65/hr = $113.75.
    expect(margin.labourMinutes).toBe(105);
    expect(margin.labourCost).toBe("113.75");
    expect(margin.labourByTechnician).toHaveLength(1);
    expect(margin.labourByTechnician[0].technicianId).toBe(7);
    expect(margin.materialsCost).toBe("75.00");
    expect(margin.otherCost).toBe("0.00");
    expect(margin.totalCost).toBe("188.75");
    expect(margin.grossMargin).toBe("36.15");
    expect(margin.grossMarginPercent).toBeCloseTo(16.1, 1);
    expect(margin.unratedMinutes).toBe(0);
  });

  it("margin: unrated minutes when no technician rate and no business default", async () => {
    settings.defaultLabourRate = null;
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const margin = await caller.jobCosts.margin({ jobId: 5 });
    expect(margin.labourMinutes).toBe(60);
    expect(margin.labourCost).toBe("0.00");
    expect(margin.unratedMinutes).toBe(60);
    expect(margin.grossMarginPercent).toBeNull(); // nothing invoiced on job 5
  });

  it("margin: business default rate applies when the technician has none", async () => {
    // Tech 9 has no hourlyRate; default is 65.00 — but the default was
    // nulled by the previous test's mutation of the shared `settings`
    // object, so restore it here (beforeEach resets it anyway).
    settings.defaultLabourRate = "65.00";
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const margin = await caller.jobCosts.margin({ jobId: 5 });
    expect(margin.labourCost).toBe("65.00");
    expect(margin.unratedMinutes).toBe(0);
  });
});

describe("reports router", () => {
  const range = { startDate: "2026-11-16", endDate: "2026-11-30" };

  it("revenueByPeriod sums paid invoices with a prior-period comparison", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.reports.revenueByPeriod({
      ...range,
      compareStartDate: "2026-11-01",
      compareEndDate: "2026-11-15",
    });
    // Period: INV-1 174.90 (Nov 20) + INV-3 1000 (Nov 25) + INV-5 50 (Nov 29 23:30 ET) = 1224.90.
    expect(result.revenue).toBe("1224.90");
    expect(result.invoiceCount).toBe(3);
    // Comparison: INV-6 200 (Nov 15) only.
    expect(result.comparison?.revenue).toBe("200.00");
    expect(result.comparison?.invoiceCount).toBe(1);
    expect(result.comparison?.delta).toBe("1024.90");
    expect(result.comparison?.deltaPercent).toBeCloseTo(512.5, 1);
  });

  it("revenueByPeriod honours the business timezone at day boundaries", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    // INV-5 paid 2026-11-30T04:30Z is Nov 29 23:30 in America/New_York.
    const nov29 = await caller.reports.revenueByPeriod({ startDate: "2026-11-29", endDate: "2026-11-29" });
    expect(nov29.revenue).toBe("50.00");
    expect(nov29.invoiceCount).toBe(1);
    const nov30 = await caller.reports.revenueByPeriod({ startDate: "2026-11-30", endDate: "2026-11-30" });
    expect(nov30.revenue).toBe("0.00");
    expect(nov30.invoiceCount).toBe(0);
  });

  it("revenueByPeriodCsv returns a header + one data row", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const { csv } = await caller.reports.revenueByPeriodCsv(range);
    const lines = csv.split("\n");
    expect(lines[0]).toContain("startDate,endDate,revenue,invoiceCount");
    expect(lines[1]).toContain("2026-11-16,2026-11-30,1224.90,3");
  });

  it("jobsByStatus counts every status", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const rows = await caller.reports.jobsByStatus();
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.count]));
    expect(byStatus).toEqual({ completed: 3, scheduled: 1, new: 1 });
  });

  it("jobsBySource uses leads, estimate conversion and recurring instances — never invented", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const rows = await caller.reports.jobsBySource();
    const bySource = Object.fromEntries(rows.map((r) => [r.source, r.count]));
    // job 1: converted estimate; job 2: booking lead; job 3: portal lead;
    // job 4: recurring instance; job 5: no record anywhere -> unknown.
    expect(bySource).toEqual({ estimate: 1, booking: 1, portal: 1, recurring: 1, unknown: 1 });
  });

  it("quoteConversion counts sent vs approved/converted in the period", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.reports.quoteConversion({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(result.created).toBe(5);
    expect(result.sent).toBe(4); // converted + sent + approved + declined
    expect(result.approved).toBe(1);
    expect(result.converted).toBe(1);
    expect(result.declined).toBe(1);
    expect(result.conversionRate).toBe(50);
  });

  it("quoteConversion is null when nothing was sent", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.reports.quoteConversion({ startDate: "2026-01-01", endDate: "2026-01-31" });
    expect(result.created).toBe(0);
    expect(result.sent).toBe(0);
    expect(result.conversionRate).toBeNull();
  });

  it("technicianPerformance: jobs, hours, revenue, ratings", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const rows = await caller.reports.technicianPerformance();
    const andre = rows.find((r) => r.technicianId === 7)!;
    expect(andre.jobs).toBe(2);
    expect(andre.completedJobs).toBe(1);
    expect(andre.hours).toBe(1.75);
    expect(andre.revenue).toBe("224.90"); // INV-1 174.90 + INV-5 50.00, both on job 1
    expect(andre.reviewCount).toBe(1);
    expect(andre.averageRating).toBe(5);
    const sofia = rows.find((r) => r.technicianId === 8)!;
    expect(sofia.jobs).toBe(1);
    expect(sofia.revenue).toBe("1200.00"); // INV-3 1000 + INV-6 200, both on job 4
    expect(sofia.averageRating).toBe(4);
    const noRate = rows.find((r) => r.technicianId === 9)!;
    expect(noRate.jobs).toBe(1);
    expect(noRate.hours).toBe(0); // no time entries in the all-entries mock
    expect(noRate.averageRating).toBeNull();
  });

  it("outstandingBalances lists sent+overdue with balance due; overdue reuses status", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.reports.outstandingBalances();
    expect(result.count).toBe(2);
    expect(result.totalBalance).toBe("733.20"); // 500.00 + 233.20
    expect(result.overdueCount).toBe(1);
    expect(result.overdueBalance).toBe("233.20");
    const overdueRow = result.rows.find((r) => r.status === "overdue")!;
    expect(overdueRow.invoiceNumber).toBe("INV-4");
    expect(overdueRow.balanceDue).toBe("233.20");
    expect(overdueRow.daysOverdue).not.toBeNull();
    expect(overdueRow.daysOverdue).toBeGreaterThan(0);
  });

  it("outstandingBalancesCsv quotes a client name containing a comma", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const { csv } = await caller.reports.outstandingBalancesCsv();
    expect(csv.split("\n")[0]).toContain("invoiceId,invoiceNumber,clientId,clientName");
    expect(csv).toContain('"Smith, John"');
  });

  it("recurringRevenue counts collected money on recurring jobs + the active book", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.reports.recurringRevenue(range);
    // Recurring jobs: job 4 only; INV-3 1000 (Nov 25) in period, INV-6 200 (Nov 15) out.
    expect(result.revenue).toBe("1000.00");
    expect(result.invoiceCount).toBe(1);
    expect(result.activeServices).toHaveLength(1);
    expect(result.activeServices[0].title).toBe("Weekly Lawn Care");
    // Weekly $85 -> 85 * 52/12 = $368.33/month.
    expect(result.estimatedMonthlyRecurringRevenue).toBe("368.33");
  });

  it("accountantExport is admin-only and dumps all four entities as CSV", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const out = await caller.reports.accountantExport();
    expect(out.clientsCsv.split("\n")[0]).toContain("name,email");
    expect(out.clientsCsv).toContain("Marcus Johnson");
    expect(out.invoicesCsv.split("\n")[0]).toContain("invoiceNumber");
    expect(out.invoicesCsv.split("\n").length).toBe(7); // header + 6 invoices
    expect(out.paymentsCsv.split("\n")[0]).toContain("invoiceId,clientId,amount");
    expect(out.jobsCsv.split("\n")[0]).toContain("title,status");
    expect(out.jobsCsv.split("\n").length).toBe(6); // header + 5 jobs

    const tech = appRouter.createCaller(makeCtx(techUser));
    await expectCode(tech.reports.accountantExport(), "FORBIDDEN");
  });

  it("date ranges are validated", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    await expectCode(
      caller.reports.revenueByPeriod({ startDate: "2026-11-30", endDate: "2026-11-01" }),
      "BAD_REQUEST",
    );
    await expectCode(
      caller.reports.revenueByPeriod({ startDate: "2026-11-01", endDate: "2026-11-30", compareStartDate: "2026-10-01" }),
      "BAD_REQUEST",
    );
    await expectCode(
      caller.reports.quoteConversion({ startDate: "2026-13-01", endDate: "2026-11-30" }),
      "BAD_REQUEST",
    );
  });
});

describe("dashboard.overview", () => {
  it("returns period revenue, overdue, unanswered quotes and today's jobs", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const now = new Date();
    // Paid this month (1st, 12:00 UTC) and last month (15th, 12:00 UTC).
    const thisMonthPaid = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12));
    const lastMonthPaid = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12));
    invoices.push(
      { id: 7, invoiceNumber: "INV-7", clientId: 1, serviceRequestId: 1, total: "300.00", amountPaid: "300.00", status: "paid", paidAt: thisMonthPaid, dueDate: thisMonthPaid, createdAt: thisMonthPaid },
      { id: 8, invoiceNumber: "INV-8", clientId: 1, serviceRequestId: 1, total: "100.00", amountPaid: "100.00", status: "paid", paidAt: lastMonthPaid, dueDate: lastMonthPaid, createdAt: lastMonthPaid },
    );
    // A job scheduled today (business timezone): 14:00 UTC on the ET
    // calendar date is 09:00 EST. Build the date from the ET calendar,
    // not the UTC calendar — in the 19:00–00:00 EST window they differ.
    const etToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const [ety, etm, etd] = etToday.split("-").map(Number);
    const todayJob = jobRow(99, {
      title: "Today job",
      status: "scheduled",
      technicianId: 7,
      scheduledDate: new Date(Date.UTC(ety, etm - 1, etd, 14)),
    });
    jobs.set(99, todayJob);
    const result = await caller.dashboard.overview();
    expect(result.timezone).toBe("America/New_York");
    expect(Number(result.revenueThisMonth)).toBeGreaterThanOrEqual(300);
    // Last-month revenue is computed from the fixture, not hardcoded:
    // the fixture's paid invoices carry fixed November 2026 paidAt dates,
    // which were "this month" in November and became "last month" on
    // Dec 1, 2026. Derive the expectation from the same rows so the
    // test stays green across the month boundary (the bucketing logic
    // is still under test — a mis-bucketed row changes the sum).
    const etYearMonth = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
      }).format(d);
    const lastMonthKey = etYearMonth(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12)),
    );
    const expectedLastMonth = invoices
      .filter(
        (i: any) =>
          i.status === "paid" && i.paidAt && etYearMonth(new Date(i.paidAt)) === lastMonthKey,
      )
      .reduce((sum: number, i: any) => sum + Number(i.amountPaid), 0);
    expect(result.revenueLastMonth).toBe(expectedLastMonth.toFixed(2));
    expect(result.overdueCount).toBe(1);
    expect(result.overdueBalance).toBe("233.20");
    expect(result.unansweredCount).toBe(1);
    expect(result.unansweredEstimates[0].estimateNumber).toBe("EST-2");
    expect(result.todayJobs.some((j: any) => j.id === 99)).toBe(true);
  });

  it("scopes today's jobs to the calling technician", async () => {
    const caller = appRouter.createCaller(makeCtx(techUser)); // tech 7
    const result = await caller.dashboard.overview();
    expect(result.todayJobs.every((j: any) => j.technicianId === 7 || j.technicianId === null)).toBe(true);
  });
});

describe("reports.ts pure math", () => {
  it("periodBounds spans 23 hours on the spring-forward day (DST)", () => {
    const bounds = periodBounds("2026-03-08", "2026-03-08", "America/New_York");
    expect(bounds.start.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect((bounds.end.getTime() - bounds.start.getTime()) / 3600000).toBe(23);
  });

  it("rowsToCsv quotes commas, quotes and newlines", () => {
    expect(rowsToCsv(["a", "b"], [["x,y", 'say "hi"'], ["line\nbreak", null]])).toBe(
      'a,b\n"x,y","say ""hi"""\n"line\nbreak",',
    );
  });

  it("revenueByPeriod ignores non-paid invoices and uses paidAt with createdAt fallback", () => {
    const invs = [
      { id: 1, total: "100.00", status: "paid", paidAt: null, createdAt: new Date("2026-11-10T12:00:00Z") },
      { id: 2, total: "999.00", status: "sent", paidAt: null, createdAt: new Date("2026-11-10T12:00:00Z") },
    ];
    const result = revenueByPeriod(invs as never, "2026-11-01", "2026-11-30", "America/New_York");
    expect(result.revenue).toBe("100.00");
    expect(result.invoiceCount).toBe(1);
  });

  it("computeJobMargin ignores cancelled invoices and stored labour entries", () => {
    const margin = computeJobMargin({
      jobId: 1,
      job: jobs.get(1),
      invoices: [
        { id: 1, total: "100.00", status: "cancelled", serviceRequestId: 1, createdAt: new Date() },
        { id: 2, total: "200.00", status: "sent", serviceRequestId: 1, createdAt: new Date() },
      ] as never,
      timeEntries: faucetTimeEntries as never,
      costEntries: [
        { id: 1, jobId: 1, kind: "material", description: "parts", quantity: "1.00", unitCost: "10.00", totalCost: "10.00" },
        { id: 2, jobId: 1, kind: "labour", description: "stored labour (must be ignored)", quantity: "1.00", unitCost: "999.00", totalCost: "999.00" },
      ] as never,
      technicians: technicians as never,
      defaultLabourRate: "65.00",
    });
    expect(margin.invoicedTotal).toBe("200.00");
    expect(margin.invoiceCount).toBe(1);
    expect(margin.labourCost).toBe("113.75");
    expect(margin.materialsCost).toBe("10.00");
    expect(margin.totalCost).toBe("123.75");
  });
});
