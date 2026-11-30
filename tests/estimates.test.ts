/**
 * Phase 1 estimates — tests FIRST.
 *
 * Covers the pure rules in server/estimates.ts with real code, and the
 * staff router in server/routers.ts against a mocked db module (same
 * pattern as tests/auth.roles.test.ts — no test here touches the real
 * database; the live concurrency test for quote numbers is
 * tests/estimates-numbering.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import {
  assertEstimateTransition,
  buildServiceRequestFromEstimate,
  canTransition,
  computeEstimateTotals,
  formatEstimateNumber,
  type EstimateStatus,
} from "../server/estimates";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    setUserPasswordHash: fn(),
    getTechnicianByUserId: fn(),
    getPushTokenByToken: fn(),
    upsertUser: fn(),
    getUserByOpenId: fn(),
    getClients: fn(),
    getClientById: fn(),
    createClient: fn(),
    updateClient: fn(),
    deleteClient: fn(),
    getTechnicians: fn(),
    getTechnicianById: fn(),
    createTechnician: fn(),
    updateTechnician: fn(),
    updateTechnicianLocation: fn(),
    deleteTechnician: fn(),
    getServiceCategories: fn(),
    createServiceCategory: fn(),
    updateServiceCategory: fn(),
    getServiceRequests: fn(),
    getServiceRequestById: fn(),
    getServiceRequestsByDate: fn(),
    createServiceRequest: fn(),
    updateServiceRequest: fn(),
    deleteServiceRequest: fn(),
    getInvoices: fn(),
    getInvoiceById: fn(),
    createInvoice: fn(),
    updateInvoice: fn(),
    deleteInvoice: fn(),
    generateInvoiceNumber: fn(),
    getPayments: fn(),
    createPayment: fn(),
    updatePayment: fn(),
    getScheduleSlots: fn(),
    createScheduleSlot: fn(),
    updateScheduleSlot: fn(),
    deleteScheduleSlot: fn(),
    getBusinessSettings: fn(),
    upsertBusinessSettings: fn(),
    // Phase 7 — integrations: the estimates send/remind wiring calls
    // sendEstimateEmail, which reads these (not_configured when the
    // env is absent, as in this file).
    getIntegrationSettings: fn(),
    logCommunication: fn(),
    createMessageDelivery: fn(),
    updateMessageDeliveryStatus: fn(),
    updateInvoiceDeliveryStatus: fn(),
    getQueuedReminderDeliveries: fn(),
    getDashboardStats: fn(),
    getNotifications: fn(),
    getNotificationById: fn(),
    createNotification: fn(),
    markNotificationRead: fn(),
    markAllNotificationsRead: fn(),
    getUnreadNotificationCount: fn(),
    deleteNotification: fn(),
    getNotificationPreferences: fn(),
    upsertNotificationPreferences: fn(),
    getPushTokens: fn(),
    registerPushToken: fn(),
    deactivatePushToken: fn(),
    sendNotification: fn(),
    notifyJobAssignment: fn(),
    notifyAppointmentReminder: fn(),
    notifyPaymentConfirmation: fn(),
    notifyStatusUpdate: fn(),
    getRecurringServices: fn(),
    getRecurringServiceById: fn(),
    createRecurringService: fn(),
    updateRecurringService: fn(),
    deleteRecurringService: fn(),
    pauseRecurringService: fn(),
    resumeRecurringService: fn(),
    calculateNextServiceDate: fn(),
    // Phase 1 — estimates
    getEstimates: fn(),
    getEstimateById: fn(),
    createEstimate: fn(),
    updateEstimate: fn(),
    deleteEstimate: fn(),
    generateEstimateNumber: fn(),
    sendEstimate: fn(),
    markEstimateViewed: fn(),
    respondToEstimate: fn(),
    convertEstimate: fn(),
    expireDueEstimates: fn(),
    getUnansweredEstimates: fn(),
    queueEstimateReminder: fn(),
    getEstimateTemplates: fn(),
    getEstimateTemplateById: fn(),
    createEstimateTemplate: fn(),
    updateEstimateTemplate: fn(),
    deleteEstimateTemplate: fn(),
  };
});

vi.mock("../server/_core/sdk", () => ({
  sdk: { createSessionToken: vi.fn(async () => "test-session-token") },
}));

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    businessId: 1,
    id: 1,
    openId: "user-openid",
    name: "Test User",
    email: "test@example.com",
    loginMethod: "email",
    role: "user",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    ...overrides,
  } as UserRow;
}

const adminUser = makeUser({ id: 1, openId: "admin-openid", name: "Owner", email: "owner@example.com", role: "admin" });
const techUser = makeUser({ id: 5, openId: "tech-openid", name: "Mike Tech", email: "tech@example.com", role: "technician" });

function makeCtx(user: UserRow | null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {} },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

async function expectCode(promise: Promise<unknown>, code: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST" | "NOT_FOUND") {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

const draftEstimate = {
  id: 1,
  businessId: 1,
  estimateNumber: "EST-000001",
  clientId: 1,
  title: "Fix leaking faucet",
  categoryId: 1,
  propertyAddress: "1420 W Grand Blvd, Detroit, MI 48208",
  propertyType: "residential",
  poNumber: null,
  billingContact: null,
  lineItems: [
    { description: "Faucet cartridge", quantity: 1, unitPrice: 75, optional: false },
    { description: "Labor (2 hrs)", quantity: 2, unitPrice: 45, optional: false },
  ],
  subtotal: "165.00",
  discountAmount: "0.00",
  taxRate: "6.00",
  taxAmount: "9.90",
  depositAmount: "0.00",
  total: "174.90",
  status: "draft",
  expiryDate: null,
  terms: null,
  internalNotes: null,
  customerNotes: null,
  sentAt: null,
  viewedAt: null,
  respondedAt: null,
  convertedServiceRequestId: null,
  deliveryStatus: null,
  deliveryNote: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const templateFixture = {
  id: 3,
  name: "Water Heater Replacement",
  category: "Plumbing",
  categoryId: 1,
  lineItems: [
    { description: "50-gal water heater", quantity: 1, unitPrice: 720, optional: false },
    { description: "Labor — install (3 hrs)", quantity: 3, unitPrice: 50, optional: false },
  ],
  taxRate: "6.00",
  terms: "Valid 30 days.",
  customerNotes: null,
  propertyType: "residential",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const createInput = {
  clientId: 1,
  title: "Fix leaking faucet",
  propertyType: "residential" as const,
  lineItems: [
    { description: "Faucet cartridge", quantity: 1, unitPrice: 75 },
    { description: "Labor (2 hrs)", quantity: 2, unitPrice: 45 },
  ],
  taxRate: 6,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(db.getEstimateById).mockResolvedValue(draftEstimate as never);
  vi.mocked(db.getClientById).mockResolvedValue({ id: 1, businessId: 1, name: "Test Client" } as never);
  vi.mocked(db.getEstimateTemplateById).mockResolvedValue(templateFixture as never);
  vi.mocked(db.generateEstimateNumber).mockResolvedValue("EST-000123");
  vi.mocked(db.createEstimate).mockResolvedValue(7);
  vi.mocked(db.convertEstimate).mockResolvedValue({ estimateId: 1, serviceRequestId: 99 });
  vi.mocked(db.getUnansweredEstimates).mockResolvedValue([]);
  vi.mocked(db.getEstimates).mockResolvedValue([draftEstimate as never]);
  vi.mocked(db.getEstimateTemplates).mockResolvedValue([templateFixture as never]);
});

// ---------------------------------------------------------------------------
// Pure rules (real code)
// ---------------------------------------------------------------------------

describe("computeEstimateTotals (integer cents, real code)", () => {
  it("sums included items and applies tax", () => {
    expect(
      computeEstimateTotals(
        [
          { description: "a", quantity: 2, unitPrice: 45, optional: false },
          { description: "b", quantity: 1, unitPrice: 75, optional: false },
        ],
        { taxRatePct: 6 },
      ),
    ).toEqual({
      subtotal: "165.00",
      discountAmount: "0.00",
      taxAmount: "9.90",
      total: "174.90",
      depositAmount: "0.00",
      balanceDue: "174.90",
    });
  });

  it("excludes optional items from subtotal, tax and total", () => {
    const totals = computeEstimateTotals(
      [
        { description: "base", quantity: 1, unitPrice: 100, optional: false },
        { description: "add-on", quantity: 1, unitPrice: 500, optional: true },
      ],
      { taxRatePct: 6 },
    );
    expect(totals.subtotal).toBe("100.00");
    expect(totals.total).toBe("106.00");
  });

  it("clamps discount to the subtotal and deposit to the total", () => {
    const totals = computeEstimateTotals([{ description: "a", quantity: 1, unitPrice: 50, optional: false }], {
      discountAmount: 999,
      depositAmount: 999,
      taxRatePct: 0,
    });
    expect(totals.discountAmount).toBe("50.00");
    expect(totals.total).toBe("0.00");
    expect(totals.depositAmount).toBe("0.00");
  });

  it("rounds tax on fractional cents (333.33 @ 6% -> 20.00)", () => {
    const totals = computeEstimateTotals([{ description: "a", quantity: 1, unitPrice: 333.33, optional: false }], {
      taxRatePct: 6,
    });
    expect(totals).toMatchObject({ subtotal: "333.33", taxAmount: "20.00", total: "353.33" });
  });
});

describe("estimate status transitions (real code)", () => {
  it("allows the happy path draft -> sent -> viewed -> approved -> converted", () => {
    expect(canTransition("draft", "sent")).toBe(true);
    expect(canTransition("sent", "viewed")).toBe(true);
    expect(canTransition("viewed", "approved")).toBe(true);
    expect(canTransition("approved", "converted")).toBe(true);
    expect(() => assertEstimateTransition("approved", "converted")).not.toThrow();
  });

  it("allows decline from sent/viewed and expiry from draft/sent/viewed", () => {
    expect(canTransition("sent", "declined")).toBe(true);
    expect(canTransition("viewed", "declined")).toBe(true);
    expect(canTransition("draft", "expired")).toBe(true);
    expect(canTransition("sent", "expired")).toBe(true);
    expect(canTransition("viewed", "expired")).toBe(true);
  });

  it("forbids converting a draft or sent estimate, sending an approved one, and any move out of a terminal status", () => {
    for (const from of ["draft", "sent", "viewed", "declined", "expired", "converted"] as EstimateStatus[]) {
      if (from !== "approved") expect(canTransition(from, "converted")).toBe(false);
    }
    expect(canTransition("approved", "sent")).toBe(false);
    expect(canTransition("declined", "approved")).toBe(false);
    expect(canTransition("expired", "sent")).toBe(false);
    expect(canTransition("converted", "approved")).toBe(false);
    expect(() => assertEstimateTransition("draft", "converted")).toThrow(TRPCError);
    try {
      assertEstimateTransition("draft", "converted");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as TRPCError).code).toBe("BAD_REQUEST");
    }
  });
});

describe("parseEstimateLineItems", () => {
  it("passes arrays through, parses JSON strings, and tolerates null/garbage", async () => {
    const { parseEstimateLineItems } = await import("../server/estimates");
    const items = [{ description: "a", quantity: 1, unitPrice: 10, optional: false }];
    expect(parseEstimateLineItems(items)).toEqual(items);
    expect(parseEstimateLineItems(JSON.stringify(items))).toEqual(items);
    expect(parseEstimateLineItems(null)).toEqual([]);
    expect(parseEstimateLineItems(undefined)).toEqual([]);
    expect(parseEstimateLineItems("not json")).toEqual([]);
    expect(parseEstimateLineItems('{"not":"an array"}')).toEqual([]);
  });
});

describe("formatEstimateNumber", () => {
  it("zero-pads to 6 digits", () => {
    expect(formatEstimateNumber(1)).toBe("EST-000001");
    expect(formatEstimateNumber(123)).toBe("EST-000123");
  });
});

describe("buildServiceRequestFromEstimate (real code)", () => {
  it("carries line items and totals over identically, with the estimate total as the job cost", () => {
    const job = buildServiceRequestFromEstimate(draftEstimate);
    expect(job.clientId).toBe(1);
    expect(job.title).toBe("Fix leaking faucet");
    expect(job.estimatedCost).toBe("174.90");
    expect(job.status).toBe("new");
    expect(job.address).toBe("1420 W Grand Blvd, Detroit, MI 48208");
    // Full line items preserved verbatim as JSON in the job notes.
    expect(job.notes).toContain(JSON.stringify(draftEstimate.lineItems));
    expect(job.notes).toContain("EST-000001");
    // Human-readable summary in the description.
    expect(job.description).toContain("Faucet cartridge");
    expect(job.description).toContain("Total $174.90");
  });

  it("marks optional items as not included in the converted job", () => {
    const job = buildServiceRequestFromEstimate({
      ...draftEstimate,
      lineItems: [
        { description: "Base work", quantity: 1, unitPrice: 100, optional: false },
        { description: "Premium add-on", quantity: 1, unitPrice: 400, optional: true },
      ],
      subtotal: "100.00",
      taxAmount: "6.00",
      total: "106.00",
    });
    expect(job.estimatedCost).toBe("106.00");
    expect(job.description).toContain("[optional, not included] Premium add-on");
  });
});

// ---------------------------------------------------------------------------
// Staff router (mocked db)
// ---------------------------------------------------------------------------

describe("estimates.create (admin)", () => {
  it("computes totals server-side, assigns a generated number, creates as draft", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.estimates.create(createInput)).resolves.toBe(7);
    expect(db.generateEstimateNumber).toHaveBeenCalledTimes(1);
    expect(db.createEstimate).toHaveBeenCalledTimes(1);
    const data = vi.mocked(db.createEstimate).mock.calls[0][0] as Record<string, unknown>;
    expect(data).toMatchObject({
      estimateNumber: "EST-000123",
      clientId: 1,
      status: "draft",
      subtotal: "165.00",
      taxAmount: "9.90",
      total: "174.90",
    });
  });

  it("rejects an empty line-items list", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.create({ ...createInput, lineItems: [] }), "BAD_REQUEST");
    expect(db.createEstimate).not.toHaveBeenCalled();
  });
});

describe("estimates.update / delete — draft only", () => {
  it("updates a draft and recomputes totals", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await caller.estimates.update({
      id: 1,
      lineItems: [{ description: "New scope", quantity: 1, unitPrice: 200 }],
      taxRate: 6,
    });
    expect(db.updateEstimate).toHaveBeenCalledWith(
      1,
      1,
      expect.objectContaining({ subtotal: "200.00", total: "212.00" }),
    );
  });

  it("refuses to update a sent estimate", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "sent" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.update({ id: 1, title: "Changed" }), "BAD_REQUEST");
    expect(db.updateEstimate).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND for a missing estimate", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue(undefined);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.update({ id: 999, title: "Changed" }), "NOT_FOUND");
  });

  it("deletes a draft but refuses a sent estimate", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.estimates.delete({ id: 1 })).resolves.toBeUndefined();
    expect(db.deleteEstimate).toHaveBeenCalledWith(1, 1);
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "sent" } as never);
    await expectCode(caller.estimates.delete({ id: 1 }), "BAD_REQUEST");
    expect(db.deleteEstimate).toHaveBeenCalledTimes(1);
  });
});

describe("estimates.send / markViewed — status guards", () => {
  it("sends a draft", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await caller.estimates.send({ id: 1 });
    expect(db.sendEstimate).toHaveBeenCalledWith(1, 1);
  });

  it("refuses to send an approved estimate", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "approved" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.send({ id: 1 }), "BAD_REQUEST");
    expect(db.sendEstimate).not.toHaveBeenCalled();
  });

  it("marks a sent estimate viewed", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "sent" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await caller.estimates.markViewed({ id: 1 });
    expect(db.markEstimateViewed).toHaveBeenCalledWith(1, 1);
  });

  it("is idempotent for an already-viewed estimate and refuses a draft", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "viewed" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.estimates.markViewed({ id: 1 })).resolves.toBeDefined();
    expect(db.markEstimateViewed).not.toHaveBeenCalled();
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "draft" } as never);
    await expectCode(caller.estimates.markViewed({ id: 1 }), "BAD_REQUEST");
  });
});

describe("estimates.convert — approved only", () => {
  it("converts an approved estimate into a job", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "approved" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.estimates.convert({ id: 1 })).resolves.toEqual({ estimateId: 1, serviceRequestId: 99 });
    expect(db.convertEstimate).toHaveBeenCalledWith(1, 1);
  });

  it("refuses to convert a draft, sent, viewed or declined estimate", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    for (const status of ["draft", "sent", "viewed", "declined", "expired", "converted"] as const) {
      vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status } as never);
      await expectCode(caller.estimates.convert({ id: 1 }), "BAD_REQUEST");
    }
    expect(db.convertEstimate).not.toHaveBeenCalled();
  });
});

describe("estimates.expire / unanswered / remind", () => {
  it("expires a sent estimate", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "sent" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await caller.estimates.expire({ id: 1 });
    expect(db.updateEstimate).toHaveBeenCalledWith(1, 1, expect.objectContaining({ status: "expired" }));
  });

  it("refuses to expire a converted estimate", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "converted" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.expire({ id: 1 }), "BAD_REQUEST");
    expect(db.updateEstimate).not.toHaveBeenCalled();
  });

  it("lists unanswered estimates for the dashboard", async () => {
    const rows = [{ id: 2, ageDays: 9 }];
    vi.mocked(db.getUnansweredEstimates).mockResolvedValue(rows as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.estimates.unanswered()).resolves.toEqual(rows);
  });

  it("queues a reminder for a sent estimate, refuses a draft", async () => {
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "sent" } as never);
    vi.mocked(db.queueEstimateReminder).mockResolvedValue({ sent: true } as never);
    vi.mocked(db.getClientById).mockResolvedValue({ id: 1, name: "Test Client", email: "client@example.com" } as never);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    const reminded = await caller.estimates.remind({ id: 1 });
    expect(db.queueEstimateReminder).toHaveBeenCalledWith(1, 1);
    // No email provider in this test env: the reminder is queued, and
    // the email leg reports that honestly instead of claiming a send.
    expect(reminded).toMatchObject({ sent: true, emailDelivery: { sent: false, reason: "not_configured" } });
    vi.mocked(db.getEstimateById).mockResolvedValue({ ...draftEstimate, status: "draft" } as never);
    await expectCode(caller.estimates.remind({ id: 1 }), "BAD_REQUEST");
  });

  it("expireDue delegates to the db bulk expiry (scheduler hook)", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    vi.mocked(db.expireDueEstimates).mockResolvedValue([2, 3]);
    await expect(caller.estimates.expireDue()).resolves.toEqual([2, 3]);
  });
});

describe("estimates.createFromTemplate", () => {
  it("applies the template's line items and terms, with caller-supplied client/title", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expect(
      caller.estimates.createFromTemplate({ templateId: 3, clientId: 2, title: "Water heater at rental" }),
    ).resolves.toBe(7);
    const data = vi.mocked(db.createEstimate).mock.calls[0][0] as Record<string, unknown>;
    expect(data).toMatchObject({
      clientId: 2,
      title: "Water heater at rental",
      estimateNumber: "EST-000123",
      status: "draft",
      subtotal: "870.00",
      taxAmount: "52.20",
      total: "922.20",
      terms: "Valid 30 days.",
    });
    expect(data.lineItems).toEqual(templateFixture.lineItems.map((i) => ({ ...i, optional: false })));
  });

  it("returns NOT_FOUND for a missing template", async () => {
    vi.mocked(db.getEstimateTemplateById).mockResolvedValue(undefined);
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.estimates.createFromTemplate({ templateId: 999, clientId: 1, title: "x" }),
      "NOT_FOUND",
    );
    expect(db.createEstimate).not.toHaveBeenCalled();
  });
});

describe("estimates — role enforcement", () => {
  it("technician gets FORBIDDEN on every estimate mutation and no write happens", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.create(createInput), "FORBIDDEN");
    await expectCode(caller.estimates.update({ id: 1, title: "x" }), "FORBIDDEN");
    await expectCode(caller.estimates.delete({ id: 1 }), "FORBIDDEN");
    await expectCode(caller.estimates.send({ id: 1 }), "FORBIDDEN");
    await expectCode(caller.estimates.markViewed({ id: 1 }), "FORBIDDEN");
    await expectCode(caller.estimates.expire({ id: 1 }), "FORBIDDEN");
    await expectCode(caller.estimates.expireDue(), "FORBIDDEN");
    await expectCode(caller.estimates.convert({ id: 1 }), "FORBIDDEN");
    await expectCode(caller.estimates.remind({ id: 1 }), "FORBIDDEN");
    await expectCode(
      caller.estimates.createFromTemplate({ templateId: 3, clientId: 1, title: "x" }),
      "FORBIDDEN",
    );
    await expectCode(caller.estimates.templates.create({ name: "t", lineItems: [] }), "FORBIDDEN");
    await expectCode(caller.estimates.templates.update({ id: 3, name: "t" }), "FORBIDDEN");
    await expectCode(caller.estimates.templates.delete({ id: 3 }), "FORBIDDEN");
    expect(db.createEstimate).not.toHaveBeenCalled();
    expect(db.convertEstimate).not.toHaveBeenCalled();
    expect(db.sendEstimate).not.toHaveBeenCalled();
  });

  it("technician can read estimates, templates and unanswered lists", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.estimates.list()).resolves.toEqual([draftEstimate]);
    await expect(caller.estimates.get({ id: 1 })).resolves.toEqual(draftEstimate);
    await expect(caller.estimates.unanswered()).resolves.toEqual([]);
    await expect(caller.estimates.templates.list()).resolves.toEqual([templateFixture]);
  });

  it("unauthenticated callers get UNAUTHORIZED", async () => {
    const { ctx } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.estimates.list(), "UNAUTHORIZED");
    await expectCode(caller.estimates.create(createInput), "UNAUTHORIZED");
  });
});

describe("estimates.templates CRUD (admin)", () => {
  it("creates, updates and deletes templates", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    vi.mocked(db.createEstimateTemplate).mockResolvedValue(9);
    await expect(
      caller.estimates.templates.create({
        name: "Deck Repair",
        category: "Carpentry",
        lineItems: [{ description: "Boards", quantity: 6, unitPrice: 28 }],
      }),
    ).resolves.toBe(9);
    expect(db.createEstimateTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Deck Repair", category: "Carpentry" }),
    );
    await caller.estimates.templates.update({ id: 3, name: "Renamed" });
    expect(db.updateEstimateTemplate).toHaveBeenCalledWith(1, 3, { name: "Renamed" });
    await caller.estimates.templates.delete({ id: 3 });
    expect(db.deleteEstimateTemplate).toHaveBeenCalledWith(1, 3);
  });
});
