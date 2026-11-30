import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { SignJWT } from "jose";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { ENV } from "../server/_core/env";
import { hashPassword } from "../server/_core/passwords";
import { canTransition } from "../server/estimates";
import type { Estimate, InsertNotification } from "../drizzle/schema";
import * as db from "../server/db";
import * as portalDb from "../server/portalDb";

// Vitest does not load the repo .env, so JWT_SECRET would be empty and jose
// refuses to sign with a zero-length key. Give this file a test secret.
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

// Mock the portal DB module (auth table only — Phase 0 pattern).
vi.mock("../server/portalDb", () => {
  const fn = () => vi.fn();
  return {
    getPortalAccountByEmail: fn(),
    getPortalAccountByClientId: fn(),
    createPortalAccount: fn(),
    setResetToken: fn(),
    verifyResetToken: fn(),
    updatePortalPassword: fn(),
    listPendingResetAccounts: fn(),
  };
});

// Mock the staff db module with a small in-memory estimates store, using
// the REAL transition table (canTransition) for the response/viewed mocks
// so the state rules under test are the production rules, not copies.
vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getClientById: fn(),
    getServiceRequests: fn(),
    getServiceRequestById: fn(),
    getInvoices: fn(),
    getInvoiceById: fn(),
    createServiceRequest: fn(),
    getEstimates: fn(),
    getEstimateById: fn(),
    markEstimateViewed: fn(),
    respondToEstimate: fn(),
    expireEstimate: fn(),
    recordChangeRequest: fn(),
    getBusinessOwnerId: fn(),
    createNotification: fn(),
  };
});

type PortalAccountRow = {
  id: number;
  businessId: number;
  clientId: number;
  email: string;
  passwordHash: string;
  resetTokenHash: string | null;
  resetExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const clientA = { id: 1, businessId: 1, name: "Alice Client", email: "alice@example.com" };
const clientB = { id: 2, businessId: 1, name: "Bob Client", email: "bob@example.com" };

let accountA: PortalAccountRow;
let estimates: Estimate[];
let notifications: InsertNotification[];

function makeEstimate(partial: Partial<Estimate> & { id: number }): Estimate {
  return {
    estimateNumber: `EST-${String(partial.id).padStart(6, "0")}`,
    businessId: 1,
    clientId: 1,
    categoryId: null,
    title: "Test estimate",
    propertyAddress: "123 Main St",
    propertyType: "residential",
    poNumber: null,
    billingContact: null,
    lineItems: [
      { description: "Replace faucet", quantity: 1, unitPrice: 450 },
      { description: "Upgrade to brushed nickel", quantity: 1, unitPrice: 60, optional: true },
    ],
    subtotal: "450.00",
    discountAmount: "0.00",
    taxRate: "0.00",
    taxAmount: "0.00",
    depositAmount: "0.00",
    total: "450.00",
    status: "sent",
    expiryDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    terms: "Payment due on completion.",
    internalNotes: "SECRET — staff only, never shown to the portal",
    customerNotes: null,
    sentAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    viewedAt: null,
    respondedAt: null,
    declineReason: null,
    changeRequestMessage: null,
    changeRequestedAt: null,
    convertedServiceRequestId: null,
    deliveryStatus: "queued",
    deliveryNote: "queued — email provider pending Phase 2/7",
    financeEligible: false,
    createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(),
    ...partial,
  };
}

function makeCtx(portalToken?: string, user: TrpcContext["user"] = null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: portalToken ? { authorization: `Bearer ${portalToken}` } : {},
    },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

async function loginAsA(): Promise<string> {
  const { ctx } = makeCtx();
  const caller = appRouter.createCaller(ctx);
  const result = await caller.portal.login({ email: "alice@example.com", password: "portal-pass-123" });
  return result.token;
}

async function expectCode(
  promise: Promise<unknown>,
  code: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST" | "NOT_FOUND",
) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

beforeEach(async () => {
  vi.clearAllMocks();
  accountA = {
    id: 10,
    businessId: 1,
    clientId: 1,
    email: "alice@example.com",
    passwordHash: await hashPassword("portal-pass-123"),
    resetTokenHash: null,
    resetExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const accountB: PortalAccountRow = {
    id: 11,
    businessId: 1,
    clientId: 2,
    email: "bob@example.com",
    passwordHash: await hashPassword("bob-portal-pass"),
    resetTokenHash: null,
    resetExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const accounts = [accountA, accountB];

  estimates = [
    makeEstimate({ id: 500, clientId: 1, status: "sent", title: "Kitchen faucet replacement" }),
    makeEstimate({
      id: 501,
      clientId: 1,
      status: "viewed",
      title: "Bathroom tile repair",
      viewedAt: new Date(Date.now() - 60 * 60 * 1000),
    }),
    makeEstimate({ id: 502, clientId: 1, status: "approved", title: "Deck staining" }),
    makeEstimate({ id: 503, clientId: 1, status: "draft", title: "Garage door (unsent)" }),
    makeEstimate({
      id: 504,
      clientId: 1,
      status: "converted",
      title: "Water heater install",
      convertedServiceRequestId: 42,
    }),
    // Past expiry but still "sent": the scheduler has not flipped it yet.
    makeEstimate({
      id: 505,
      clientId: 1,
      status: "sent",
      title: "Fence repair (expired quote)",
      expiryDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
    }),
    makeEstimate({ id: 600, clientId: 2, status: "sent", title: "Bob's roof repair" }),
  ];
  notifications = [];

  vi.mocked(portalDb.getPortalAccountByEmail).mockImplementation(async (email: string) =>
    accounts.find((a) => a.email === email),
  );
  vi.mocked(portalDb.getPortalAccountByClientId).mockImplementation(async (clientId: number) =>
    accounts.find((a) => a.clientId === clientId),
  );
  vi.mocked(db.getClientById).mockImplementation(async (_businessId: number, id: number) =>
    id === 1 ? (clientA as never) : id === 2 ? (clientB as never) : undefined,
  );

  // In-memory store with the real db semantics: viewed is idempotent for
  // already-viewed rows; responses enforce the real transition table.
  vi.mocked(db.getEstimates).mockImplementation(async (_businessId: number, filters?: { clientId?: number }) =>
    estimates.filter((e) => filters?.clientId === undefined || e.clientId === filters.clientId),
  );
  vi.mocked(db.getEstimateById).mockImplementation(async (_businessId: number, id: number) =>
    estimates.find((e) => e.id === id),
  );
  vi.mocked(db.markEstimateViewed).mockImplementation(async (_businessId: number, id: number) => {
    const estimate = estimates.find((e) => e.id === id);
    if (!estimate) throw new Error(`Estimate ${id} not found`);
    if (estimate.status === "viewed") return estimate;
    if (!canTransition(estimate.status, "viewed")) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Cannot move an estimate from "${estimate.status}" to "viewed"` });
    }
    estimate.status = "viewed";
    estimate.viewedAt = new Date();
    return estimate;
  });
  vi.mocked(db.respondToEstimate).mockImplementation(
    async (_businessId: number, id: number, decision: "approved" | "declined", declineReason?: string) => {
      const estimate = estimates.find((e) => e.id === id);
      if (!estimate) throw new Error(`Estimate ${id} not found`);
      if (!canTransition(estimate.status, decision)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Cannot move an estimate from "${estimate.status}" to "${decision}"`,
        });
      }
      estimate.status = decision;
      estimate.respondedAt = new Date();
      if (decision === "declined" && declineReason !== undefined) {
        estimate.declineReason = declineReason;
      }
      return estimate;
    },
  );
  vi.mocked(db.expireEstimate).mockImplementation(async (_businessId: number, id: number) => {
    const estimate = estimates.find((e) => e.id === id);
    if (!estimate) throw new Error(`Estimate ${id} not found`);
    if (!canTransition(estimate.status, "expired")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Cannot move an estimate from "${estimate.status}" to "expired"`,
      });
    }
    estimate.status = "expired";
    return estimate;
  });
  vi.mocked(db.recordChangeRequest).mockImplementation(async (_businessId: number, id: number, message: string) => {
    const estimate = estimates.find((e) => e.id === id);
    if (!estimate) throw new Error(`Estimate ${id} not found`);
    if (estimate.status !== "sent" && estimate.status !== "viewed") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Only a sent or viewed estimate can have changes requested (current status: ${estimate.status})`,
      });
    }
    estimate.changeRequestMessage = message;
    estimate.changeRequestedAt = new Date();
    return estimate;
  });
  vi.mocked(db.getBusinessOwnerId).mockImplementation(async () => 1 as never);
  vi.mocked(db.createNotification).mockImplementation(async (data: InsertNotification) => {
    notifications.push(data);
    return 1;
  });
});

describe("portal.myEstimates", () => {
  it("returns only the logged-in client's estimates, portal-safe", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.myEstimates();
    expect(db.getEstimates).toHaveBeenCalledWith(1, { clientId: 1 });
    expect(result.map((e) => e.id).sort()).toEqual([500, 501, 502, 503, 504, 505]);
    expect(result.every((e) => e.clientId === 1)).toBe(true);
    // Staff-only columns never leak to the portal.
    for (const estimate of result) {
      expect(estimate).not.toHaveProperty("internalNotes");
      expect(estimate).not.toHaveProperty("deliveryNote");
      expect(estimate).not.toHaveProperty("deliveryStatus");
    }
  });

  it("splits optional add-ons out of the line items", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.myEstimates();
    const faucet = result.find((e) => e.id === 500);
    expect(faucet?.lineItems).toEqual([
      { description: "Replace faucet", quantity: 1, unitPrice: 450, total: 450 },
    ]);
    expect(faucet?.optionalItems).toEqual([
      { description: "Upgrade to brushed nickel", quantity: 1, unitPrice: 60, total: 60 },
    ]);
    expect(faucet?.total).toBe("450.00");
  });

  it("rejects unauthenticated access with UNAUTHORIZED", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.myEstimates(), "UNAUTHORIZED");
  });

  it("a staff-shaped token (no portal purpose) does not grant portal access", async () => {
    const staffLikeToken = await new SignJWT({ openId: "staff-openid", appId: ENV.appId, name: "Staff" })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
      .sign(new TextEncoder().encode(ENV.cookieSecret));
    const { ctx } = makeCtx(staffLikeToken);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.myEstimates(), "UNAUTHORIZED");
    await expectCode(caller.portal.estimateById({ id: 500 }), "UNAUTHORIZED");
    await expectCode(caller.portal.approveEstimate({ id: 500 }), "UNAUTHORIZED");
    await expectCode(caller.portal.declineEstimate({ id: 500, reason: "x" }), "UNAUTHORIZED");
    await expectCode(caller.portal.requestChanges({ id: 500, message: "x" }), "UNAUTHORIZED");
  });

  it("a portal token does not grant staff access", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.clients.list(), "UNAUTHORIZED");
    await expectCode(caller.estimates.list(), "UNAUTHORIZED");
  });
});

describe("portal.estimateById and viewed tracking", () => {
  it("opening a sent estimate records the viewed event (sent -> viewed + viewedAt)", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.estimateById({ id: 500 });
    expect(db.markEstimateViewed).toHaveBeenCalledWith(1, 500);
    expect(result.status).toBe("viewed");
    expect(result.viewedAt).not.toBeNull();
    expect(result.lineItems).toHaveLength(1);
    expect(result.total).toBe("450.00");
    expect(result).not.toHaveProperty("internalNotes");
  });

  it("opening an already-viewed estimate does not re-stamp viewedAt", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const before = estimates.find((e) => e.id === 501)?.viewedAt;
    const result = await caller.portal.estimateById({ id: 501 });
    expect(db.markEstimateViewed).not.toHaveBeenCalled();
    expect(result.status).toBe("viewed");
    expect(result.viewedAt).toEqual(before);
  });

  it("another client's estimate is FORBIDDEN and records no view", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.estimateById({ id: 600 }), "FORBIDDEN");
    expect(db.markEstimateViewed).not.toHaveBeenCalled();
  });

  it("a missing estimate is NOT_FOUND", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.estimateById({ id: 9999 }), "NOT_FOUND");
  });

  it("a converted estimate links to its job", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.estimateById({ id: 504 });
    expect(result.status).toBe("converted");
    expect(result.serviceRequestId).toBe(42);
  });
});

describe("portal.approveEstimate", () => {
  it("approves a sent estimate and records respondedAt", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.approveEstimate({ id: 500 });
    expect(db.respondToEstimate).toHaveBeenCalledWith(1, 500, "approved");
    expect(result.status).toBe("approved");
    expect(result.respondedAt).not.toBeNull();
  });

  it("approves a viewed estimate", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.approveEstimate({ id: 501 });
    expect(result.status).toBe("approved");
  });

  it("rejects approve from approved or draft with BAD_REQUEST", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.approveEstimate({ id: 502 }), "BAD_REQUEST");
    await expectCode(caller.portal.approveEstimate({ id: 503 }), "BAD_REQUEST");
  });

  it("approving another client's estimate is FORBIDDEN", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.approveEstimate({ id: 600 }), "FORBIDDEN");
    expect(db.respondToEstimate).not.toHaveBeenCalled();
    expect(estimates.find((e) => e.id === 600)?.status).toBe("sent");
  });

  it("rejects approve on a past-expiry estimate and flips it to expired", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.approveEstimate({ id: 505 }), "BAD_REQUEST");
    expect(db.respondToEstimate).not.toHaveBeenCalled();
    expect(db.expireEstimate).toHaveBeenCalledWith(1, 505);
    expect(estimates.find((e) => e.id === 505)?.status).toBe("expired");
  });
});

describe("portal.declineEstimate", () => {
  it("declines a sent estimate, records respondedAt, and notifies the office with the reason", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.declineEstimate({ id: 500, reason: "Too expensive right now" });
    expect(db.respondToEstimate).toHaveBeenCalledWith(1, 500, "declined", "Too expensive right now");
    expect(result.status).toBe("declined");
    expect(result.respondedAt).not.toBeNull();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      recipientType: "admin",
      relatedEntityType: "estimate",
      relatedEntityId: 500,
    });
    expect(String(notifications[0].message)).toContain("Too expensive right now");
    expect(String(notifications[0].message)).toContain("EST-000500");
  });

  it("decline persists the reason on the estimate (readable by staff)", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.declineEstimate({ id: 500, reason: "Too expensive right now" });
    expect(db.respondToEstimate).toHaveBeenCalledWith(1, 500, "declined", "Too expensive right now");
    expect(result.status).toBe("declined");
    expect(result.declineReason).toBe("Too expensive right now");
    expect(estimates.find((e) => e.id === 500)?.declineReason).toBe("Too expensive right now");
  });

  it("decline is allowed on a past-expiry estimate and keeps the reason", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.declineEstimate({ id: 505, reason: "Found someone cheaper" });
    expect(result.status).toBe("declined");
    expect(result.declineReason).toBe("Found someone cheaper");
    expect(db.expireEstimate).not.toHaveBeenCalled();
  });

  it("decline requires a reason", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.declineEstimate({ id: 500, reason: "" }), "BAD_REQUEST");
    await expectCode(caller.portal.declineEstimate({ id: 500, reason: "   " }), "BAD_REQUEST");
    expect(db.respondToEstimate).not.toHaveBeenCalled();
    expect(notifications).toHaveLength(0);
    expect(estimates.find((e) => e.id === 500)?.status).toBe("sent");
  });

  it("rejects decline from an approved estimate with BAD_REQUEST", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.portal.declineEstimate({ id: 502, reason: "Changed my mind" }),
      "BAD_REQUEST",
    );
    expect(notifications).toHaveLength(0);
  });

  it("declining another client's estimate is FORBIDDEN", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.portal.declineEstimate({ id: 600, reason: "Not mine" }),
      "FORBIDDEN",
    );
    expect(db.respondToEstimate).not.toHaveBeenCalled();
    expect(notifications).toHaveLength(0);
    expect(estimates.find((e) => e.id === 600)?.status).toBe("sent");
  });
});

describe("portal.requestChanges", () => {
  it("records the message for the office without declining and keeps the status", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.requestChanges({
      id: 500,
      message: "Can you use a brushed-nickel faucet instead?",
    });
    expect(result.status).toBe("sent");
    expect(db.respondToEstimate).not.toHaveBeenCalled();
    // Still awaiting an office reply: no response recorded on the row.
    expect(result.respondedAt).toBeNull();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      recipientType: "admin",
      relatedEntityType: "estimate",
      relatedEntityId: 500,
    });
    expect(String(notifications[0].message)).toContain(
      "Can you use a brushed-nickel faucet instead?",
    );
  });

  it("requesting changes requires a message", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.requestChanges({ id: 500, message: "" }), "BAD_REQUEST");
    expect(notifications).toHaveLength(0);
  });

  it("change request persists the message and timestamp on the estimate", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.requestChanges({
      id: 500,
      message: "Can you use a brushed-nickel faucet instead?",
    });
    expect(db.recordChangeRequest).toHaveBeenCalledWith(
      1,
      500,
      "Can you use a brushed-nickel faucet instead?",
    );
    expect(result.status).toBe("sent");
    expect(result.changeRequestMessage).toBe("Can you use a brushed-nickel faucet instead?");
    expect(result.changeRequestedAt).not.toBeNull();
    expect(estimates.find((e) => e.id === 500)?.changeRequestMessage).toBe(
      "Can you use a brushed-nickel faucet instead?",
    );
  });

  it("rejects change requests on a past-expiry estimate and flips it to expired", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.portal.requestChanges({ id: 505, message: "Still want this" }),
      "BAD_REQUEST",
    );
    expect(db.recordChangeRequest).not.toHaveBeenCalled();
    expect(db.expireEstimate).toHaveBeenCalledWith(1, 505);
    expect(estimates.find((e) => e.id === 505)?.status).toBe("expired");
    expect(notifications).toHaveLength(0);
  });

  it("rejects change requests on an approved estimate with BAD_REQUEST", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.portal.requestChanges({ id: 502, message: "Too late" }),
      "BAD_REQUEST",
    );
    expect(notifications).toHaveLength(0);
  });

  it("requesting changes on another client's estimate is FORBIDDEN", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.portal.requestChanges({ id: 600, message: "Not mine" }),
      "FORBIDDEN",
    );
    expect(notifications).toHaveLength(0);
  });
});
