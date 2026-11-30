/**
 * Phase 8 — billing + platform admin (MOCKED db).
 *
 * Covers billingRouter / platformRouter / businesses export+delete and
 * the Stripe webhook subscription/invoice transitions (via the real
 * applyStripeEvent) against an in-memory mock of the db module, plus
 * plan-limit enforcement on clients.create / technicians.create.
 * The live proofs (real DB + real Stripe TEST calls) are in
 * tests/billing-phase8-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TRPCError } from "@trpc/server";
import type Stripe from "stripe";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { appRouter } from "../server/routers";
import { applyStripeEvent } from "../server/stripe";
import {
  cancelStripeSubscriptionAtPeriodEnd,
  createSubscriptionCheckoutSession,
  ensureStripePrice,
} from "../server/billing";
import type { Business } from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getBusinessById: fn(),
    getBusinessBySlug: fn(),
    getAllBusinesses: fn(),
    updateBusiness: fn(),
    getBusinessSettings: fn(),
    getBusinessCounts: fn(),
    getPlatformAuditLog: fn(),
    getBusinessByStripeCustomerId: fn(),
    getBusinessByStripeSubscriptionId: fn(),
    setStripeWebhookEventBusinessId: fn(),
    recordStripeWebhookEvent: fn(),
    logAudit: fn(),
    getAuditLog: fn(),
    exportBusinessData: fn(),
    deleteTenantData: fn(),
    getClients: fn(),
    createClient: fn(),
    getTechnicians: fn(),
    createTechnician: fn(),
    isBusinessUsable: fn(),
    // Webhook payment paths (not exercised here, but stripe.ts imports them).
    getPaymentByStripeSessionId: fn(),
    getPaymentByIdForWebhook: fn(),
    getPaymentByStripePaymentIntentId: fn(),
    getPaymentByStripeChargeId: fn(),
    getPaymentById: fn(),
    getInvoiceByIdForWebhook: fn(),
    createPayment: fn(),
    updatePayment: fn(),
    recomputeInvoicePaidAmount: fn(),
  };
});

vi.mock("../server/_core/sdk", () => ({
  sdk: { createSessionToken: vi.fn(async () => "test-session-token") },
}));

const mockedDb = vi.mocked(db);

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
const adminUser = makeUser({
  id: 3,
  openId: "admin-openid",
  email: "admin@example.com",
  role: "admin",
});
const platformAdminUser = makeUser({
  id: 99,
  openId: "platform-openid",
  name: "Platform Admin",
  email: "platform@handypro.dev",
  role: "platform_admin",
  businessId: null,
});

function caller(user: UserRow | null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: {},
      ip: "127.0.0.1",
    },
    res,
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
}

async function expectCode(
  promise: Promise<unknown>,
  code: string,
  match?: RegExp,
) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
    if (match) expect((err as TRPCError).message).toMatch(match);
  }
}

// Mutable in-memory business rows; updateBusiness applies its patch so
// later reads see the webhook's effect (mirrors the real DB).
let businessRow: Business;
let business2Row: Business;
let webhookEventIds: Set<string>;

function freshBusiness(overrides: Partial<Business> = {}): Business {
  return {
    id: 1,
    name: "Test Co",
    slug: "test-co",
    logo: null,
    timezone: "America/New_York",
    plan: "starter",
    status: "active",
    trialEndsAt: null,
    graceEndsAt: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    stripePriceId: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as Business;
}

function makeFakeStripe() {
  return {
    prices: {
      list: vi.fn(async () => ({ data: [] as unknown[] })),
      create: vi.fn(async (params: Record<string, unknown>) => ({
        id: "price_new",
        ...params,
      })),
    },
    products: {
      create: vi.fn(async (params: Record<string, unknown>) => ({
        id: "prod_new",
        ...params,
      })),
    },
    customers: {
      create: vi.fn(async (params: Record<string, unknown>) => ({
        id: "cus_new",
        ...params,
      })),
    },
    checkout: {
      sessions: {
        create: vi.fn(async (params: Record<string, unknown>) => ({
          id: "cs_test_123",
          url: "https://checkout.stripe.com/pay/cs_test_123",
          ...params,
        })),
      },
    },
    subscriptions: {
      retrieve: vi.fn(async (id: string) => ({
        id,
        status: "active",
        cancel_at_period_end: false,
        items: {
          data: [{ current_period_end: 1790000000, price: { id: "price_x" } }],
        },
      })),
      update: vi.fn(async (id: string, params: Record<string, unknown>) => ({
        id,
        status: "active",
        cancel_at_period_end: true,
        items: {
          data: [{ current_period_end: 1790000000, price: { id: "price_x" } }],
        },
        ...params,
      })),
      cancel: vi.fn(async (id: string) => ({ id, status: "canceled" })),
    },
  } as unknown as Stripe;
}

const ORIGINAL_STRIPE_KEY = process.env.STRIPE_SECRET_KEY;

describe("billing + platform (mocked db)", () => {
  beforeEach(() => {
    businessRow = freshBusiness();
    business2Row = freshBusiness({
      id: 2,
      name: "Second Co",
      slug: "second-co",
      plan: "trial",
      status: "trialing",
      trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    });
    webhookEventIds = new Set();
    vi.clearAllMocks();

    mockedDb.getBusinessById.mockImplementation(async (id: number) =>
      id === 2 ? business2Row : id === 1 ? businessRow : null,
    );
    mockedDb.isBusinessUsable.mockImplementation(
      (business: Business) =>
        business.status === "active" || business.status === "trialing",
    );
    mockedDb.updateBusiness.mockImplementation(
      async (id: number, patch: Partial<Business>) => {
        if (id === 1) Object.assign(businessRow, patch);
        if (id === 2) Object.assign(business2Row, patch);
      },
    );
    mockedDb.getBusinessSettings.mockResolvedValue({
      email: "owner@example.com",
    } as never);
    mockedDb.getBusinessCounts.mockResolvedValue({
      users: 1,
      technicians: 1,
      clients: 1,
      jobs: 0,
      invoices: 0,
      estimates: 0,
      leads: 0,
    });
    mockedDb.getAllBusinesses.mockResolvedValue([businessRow, business2Row]);
    mockedDb.getPlatformAuditLog.mockResolvedValue([]);
    mockedDb.logAudit.mockResolvedValue(1);
    mockedDb.getBusinessByStripeCustomerId.mockImplementation(
      async (customerId: string) =>
        customerId === "cus_test_1" ? businessRow : null,
    );
    mockedDb.getBusinessByStripeSubscriptionId.mockImplementation(
      async (subId: string) => (subId === "sub_test_1" ? businessRow : null),
    );
    mockedDb.setStripeWebhookEventBusinessId.mockResolvedValue(undefined);
    mockedDb.recordStripeWebhookEvent.mockImplementation(
      async (eventId: string) => {
        if (webhookEventIds.has(eventId)) return false;
        webhookEventIds.add(eventId);
        return true;
      },
    );
    mockedDb.createClient.mockResolvedValue(42);
    mockedDb.createTechnician.mockResolvedValue(7);
    mockedDb.exportBusinessData.mockResolvedValue({
      business: [businessRow],
      clients: [],
    });
    mockedDb.deleteTenantData.mockResolvedValue(undefined);
    // No Stripe key in this mocked suite: router-level Stripe calls must
    // fail with the honest "not configured" error.
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
  });

  afterEach(() => {
    if (ORIGINAL_STRIPE_KEY === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = ORIGINAL_STRIPE_KEY;
  });

  // ------------------------------------------------------------------
  describe("billing.plans", () => {
    it("lists plans with limits and the current plan", async () => {
      const result = await caller(ownerUser).billing.plans();
      expect(result.currentPlan).toBe("starter");
      expect(result.status).toBe("active");
      expect(result.plans.map((p) => p.id)).toEqual([
        "trial",
        "starter",
        "pro",
      ]);
      const starter = result.plans.find((p) => p.id === "starter")!;
      expect(starter.priceUsdPerMonth).toBe(49);
      expect(starter.limits).toEqual({ technicians: 3, clients: 100 });
      expect(result.plans.find((p) => p.id === "pro")!.limits).toEqual({
        technicians: null,
        clients: null,
      });
    });
  });

  // ------------------------------------------------------------------
  describe("billing.createCheckoutSession", () => {
    it("router: Stripe not configured -> BAD_REQUEST", async () => {
      await expectCode(
        caller(ownerUser).billing.createCheckoutSession({ plan: "starter" }),
        "BAD_REQUEST",
        /not configured/,
      );
    });

    it("creates a customer when the business has none, reuses a price by lookup_key, trials on first paid plan", async () => {
      const stripe = makeFakeStripe();
      businessRow.plan = "trial";
      stripe.prices.list = vi.fn(
        async () => ({ data: [{ id: "price_existing" }] }) as never,
      );
      const session = await createSubscriptionCheckoutSession(
        stripe,
        businessRow,
        "starter",
        {
          baseUrl: "http://localhost:8081",
        },
      );
      expect(session.sessionId).toBe("cs_test_123");
      expect(session.url).toContain("checkout.stripe.com");
      expect(stripe.customers.create).toHaveBeenCalledTimes(1);
      expect(stripe.prices.list).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ["handypro_starter_monthly"] }),
      );
      expect(stripe.products.create).not.toHaveBeenCalled();
      const params = (
        stripe.checkout.sessions.create as unknown as {
          mock: { calls: unknown[][] };
        }
      ).mock.calls[0][0] as Record<string, unknown>;
      expect(params.mode).toBe("subscription");
      expect(
        (params.subscription_data as Record<string, unknown>).trial_period_days,
      ).toBe(14);
      expect((params.metadata as Record<string, unknown>).businessId).toBe("1");
      expect(businessRow.stripeCustomerId).toBe("cus_new");
    });

    it("creates product + price when no price exists for the lookup_key", async () => {
      const stripe = makeFakeStripe();
      await ensureStripePrice(stripe, "pro");
      expect(stripe.products.create).toHaveBeenCalledTimes(1);
      expect(stripe.prices.create).toHaveBeenCalledWith(
        expect.objectContaining({
          lookup_key: "handypro_pro_monthly",
          unit_amount: 9900,
        }),
      );
    });

    it("no trial when the business already had a paid plan", async () => {
      const stripe = makeFakeStripe();
      businessRow.plan = "starter";
      await createSubscriptionCheckoutSession(stripe, businessRow, "pro", {
        baseUrl: "http://localhost:8081",
      });
      const params = (
        stripe.checkout.sessions.create as unknown as {
          mock: { calls: unknown[][] };
        }
      ).mock.calls[0][0] as Record<string, unknown>;
      expect(
        (params.subscription_data as Record<string, unknown>).trial_period_days,
      ).toBeUndefined();
    });

    it("rejects when a subscription already exists", async () => {
      const stripe = makeFakeStripe();
      businessRow.stripeSubscriptionId = "sub_test_1";
      await expect(
        createSubscriptionCheckoutSession(stripe, businessRow, "pro", {
          baseUrl: "http://localhost:8081",
        }),
      ).rejects.toThrow(/already has a Stripe subscription/);
    });
  });

  // ------------------------------------------------------------------
  describe("billing.cancelSubscription + subscriptionStatus", () => {
    it("router: Stripe not configured -> BAD_REQUEST", async () => {
      await expectCode(
        caller(ownerUser).billing.cancelSubscription(),
        "BAD_REQUEST",
        /not configured/,
      );
    });

    it("cancel-at-period-end via the Stripe client, audit-logged", async () => {
      const stripe = makeFakeStripe();
      businessRow.stripeSubscriptionId = "sub_test_1";
      const result = await cancelStripeSubscriptionAtPeriodEnd(
        stripe,
        businessRow,
        { actorUserId: 1 },
      );
      expect(result.cancelAtPeriodEnd).toBe(true);
      expect(result.subscriptionId).toBe("sub_test_1");
      expect(result.currentPeriodEnd).toEqual(new Date(1790000000 * 1000));
      expect(stripe.subscriptions.update).toHaveBeenCalledWith("sub_test_1", {
        cancel_at_period_end: true,
      });
      expect(mockedDb.logAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "billing.subscription.cancel_requested",
        }),
      );
    });

    it("cancel rejects when there is no subscription", async () => {
      const stripe = makeFakeStripe();
      await expect(
        cancelStripeSubscriptionAtPeriodEnd(stripe, businessRow, {}),
      ).rejects.toThrow(/no Stripe subscription/);
    });

    it("subscriptionStatus returns stored state when Stripe is unconfigured", async () => {
      businessRow.stripeSubscriptionId = "sub_test_1";
      const status = await caller(ownerUser).billing.subscriptionStatus();
      expect(status.plan).toBe("starter");
      expect(status.stripeSubscriptionId).toBe("sub_test_1");
      expect(status.cancelAtPeriodEnd).toBeNull();
    });
  });

  // ------------------------------------------------------------------
  describe("webhook: subscription + invoice events", () => {
    function subscriptionEvent(
      overrides: Record<string, unknown>,
      id = "evt_sub_1",
      type = "customer.subscription.updated",
    ) {
      return {
        id,
        type,
        data: {
          object: {
            id: "sub_test_1",
            customer: "cus_test_1",
            status: "active",
            metadata: { businessId: "1", plan: "pro" },
            items: {
              data: [
                {
                  price: {
                    id: "price_pro",
                    lookup_key: "handypro_pro_monthly",
                  },
                },
              ],
            },
            trial_end: null,
            ...overrides,
          },
        },
      } as unknown as Stripe.Event;
    }

    function invoiceEvent(
      overrides: Record<string, unknown>,
      id = "evt_inv_1",
      type = "invoice.paid",
    ) {
      return {
        id,
        type,
        data: {
          object: {
            id: "in_test_1",
            customer: "cus_test_1",
            amount_paid: 9900,
            parent: {
              type: "subscription_details",
              subscription_details: {
                subscription: "sub_test_1",
                metadata: null,
              },
            },
            ...overrides,
          },
        },
      } as unknown as Stripe.Event;
    }

    it("subscription.created (trialing) stores trial end + plan", async () => {
      businessRow.status = "trialing";
      businessRow.plan = "trial";
      const result = await applyStripeEvent(
        subscriptionEvent(
          { status: "trialing", trial_end: 1790000000 },
          "evt_sub_created",
          "customer.subscription.created",
        ),
      );
      expect(result.applied).toBe(true);
      expect(businessRow.status).toBe("trialing");
      expect(businessRow.plan).toBe("pro");
      expect(businessRow.trialEndsAt).toEqual(new Date(1790000000 * 1000));
      expect(businessRow.stripeSubscriptionId).toBe("sub_test_1");
      expect(mockedDb.setStripeWebhookEventBusinessId).toHaveBeenCalledWith(
        "evt_sub_created",
        1,
      );
    });

    it("subscription.updated (active) clears grace", async () => {
      businessRow.status = "past_due";
      businessRow.graceEndsAt = new Date(Date.now() + 86400000);
      const result = await applyStripeEvent(
        subscriptionEvent({ status: "active" }),
      );
      expect(result.applied).toBe(true);
      expect(businessRow.status).toBe("active");
      expect(businessRow.graceEndsAt).toBeNull();
    });

    it("invoice.paid flips trialing -> active", async () => {
      businessRow.status = "trialing";
      businessRow.plan = "trial";
      const result = await applyStripeEvent(invoiceEvent({}));
      expect(result.applied).toBe(true);
      expect(businessRow.status).toBe("active");
    });

    it("invoice.payment_failed flips to past_due with a 7-day grace window", async () => {
      businessRow.status = "active";
      const before = Date.now();
      const result = await applyStripeEvent(
        invoiceEvent({}, "evt_inv_failed", "invoice.payment_failed"),
      );
      expect(result.applied).toBe(true);
      expect(businessRow.status).toBe("past_due");
      const grace = businessRow.graceEndsAt!.getTime();
      expect(grace - before).toBeGreaterThan(7 * 24 * 60 * 60 * 1000 - 60_000);
      expect(grace - before).toBeLessThan(7 * 24 * 60 * 60 * 1000 + 60_000);
    });

    it("subscription.deleted flips to cancelled", async () => {
      const result = await applyStripeEvent(
        subscriptionEvent(
          { status: "canceled" },
          "evt_sub_del",
          "customer.subscription.deleted",
        ),
      );
      expect(result.applied).toBe(true);
      expect(businessRow.status).toBe("cancelled");
    });

    it("a replayed event id is a no-op", async () => {
      const event = subscriptionEvent(
        { status: "active" },
        "evt_replay",
        "customer.subscription.updated",
      );
      expect((await applyStripeEvent(event)).applied).toBe(true);
      const replay = await applyStripeEvent(event);
      expect(replay.applied).toBe(false);
      expect(replay.reason).toMatch(/duplicate/);
    });

    it("an event for an unknown customer is recorded but not applied", async () => {
      const event = subscriptionEvent(
        { id: "sub_unknown", customer: "cus_unknown", metadata: {} },
        "evt_unknown_cus",
        "customer.subscription.updated",
      );
      const result = await applyStripeEvent(event);
      expect(result.applied).toBe(false);
      expect(webhookEventIds.has("evt_unknown_cus")).toBe(true);
    });

    it("a non-subscription invoice is ignored", async () => {
      const event = invoiceEvent(
        { parent: null },
        "evt_inv_nosub",
        "invoice.paid",
      );
      const result = await applyStripeEvent(event);
      expect(result.applied).toBe(false);
    });
  });

  // ------------------------------------------------------------------
  describe("plan limits (clients.create / technicians.create)", () => {
    it("starter at 3 technicians -> FORBIDDEN naming the limit and plan", async () => {
      mockedDb.getBusinessCounts.mockResolvedValue({
        users: 5,
        technicians: 3,
        clients: 10,
        jobs: 0,
        invoices: 0,
        estimates: 0,
        leads: 0,
      });
      await expectCode(
        caller(ownerUser).technicians.create({ name: "Fifth Tech" }),
        "FORBIDDEN",
        /3 technicians.*Starter|Starter.*3 technicians/,
      );
      expect(mockedDb.createTechnician).not.toHaveBeenCalled();
    });

    it("starter below the limit creates", async () => {
      await expect(
        caller(ownerUser).technicians.create({ name: "Second Tech" }),
      ).resolves.toBe(7);
    });

    it("starter at 100 clients -> FORBIDDEN naming the limit and plan", async () => {
      mockedDb.getBusinessCounts.mockResolvedValue({
        users: 5,
        technicians: 1,
        clients: 100,
        jobs: 0,
        invoices: 0,
        estimates: 0,
        leads: 0,
      });
      await expectCode(
        caller(ownerUser).clients.create({ name: "Client 101" }),
        "FORBIDDEN",
        /100 clients.*Starter|Starter.*100 clients/,
      );
      expect(mockedDb.createClient).not.toHaveBeenCalled();
    });

    it("pro is unlimited", async () => {
      businessRow.plan = "pro";
      mockedDb.getBusinessCounts.mockResolvedValue({
        users: 50,
        technicians: 999,
        clients: 9999,
        jobs: 0,
        invoices: 0,
        estimates: 0,
        leads: 0,
      });
      await expect(
        caller(ownerUser).technicians.create({ name: "Tech 1000" }),
      ).resolves.toBe(7);
      await expect(
        caller(ownerUser).clients.create({ name: "Client 10000" }),
      ).resolves.toBe(42);
    });
  });

  // ------------------------------------------------------------------
  describe("platform.*", () => {
    it("businesses lists counts only — no customer PII", async () => {
      const rows = await caller(platformAdminUser).platform.businesses();
      expect(rows).toHaveLength(2);
      expect(Object.keys(rows[0]).sort()).toEqual(
        [
          "counts",
          "createdAt",
          "id",
          "name",
          "plan",
          "slug",
          "status",
          "trialEndsAt",
        ].sort(),
      );
      expect(rows[0].counts).toEqual({ users: 1, clients: 1, jobs: 0 });
      expect(JSON.stringify(rows)).not.toMatch(/@/); // no emails anywhere
    });

    it("businessSummary returns counts + scheduler status", async () => {
      const summary = await caller(platformAdminUser).platform.businessSummary({
        businessId: 1,
      });
      expect(summary.counts.clients).toBe(1);
      expect(summary.scheduler).toBeDefined();
      expect(summary.scheduler.lastRunAt).toBeDefined();
    });

    it("setPlan changes the plan and audit-logs it", async () => {
      const updated = await caller(platformAdminUser).platform.setPlan({
        businessId: 1,
        plan: "pro",
      });
      expect(businessRow.plan).toBe("pro");
      expect(updated?.plan).toBe("pro");
      expect(mockedDb.logAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "platform.plan.changed",
          actorUserId: 99,
        }),
      );
    });

    it("suspend + reactivate flip status", async () => {
      await expect(
        caller(platformAdminUser).platform.suspendBusiness({ businessId: 1 }),
      ).resolves.toEqual({ id: 1, status: "suspended" });
      expect(businessRow.status).toBe("suspended");
      const reactivated = await caller(
        platformAdminUser,
      ).platform.reactivateBusiness({ businessId: 1 });
      expect(reactivated.status).toBe("active");
      expect(businessRow.status).toBe("active");
      expect(businessRow.graceEndsAt).toBeNull();
    });

    it("auditLog returns platform-level events", async () => {
      mockedDb.getPlatformAuditLog.mockResolvedValue([
        {
          id: 1,
          businessId: 1,
          actorUserId: 99,
          action: "platform.plan.changed",
          entityType: "business",
          entityId: 1,
          details: {},
          createdAt: new Date(),
        },
      ] as never);
      const rows = await caller(platformAdminUser).platform.auditLog({});
      expect(rows).toHaveLength(1);
      expect(rows[0].action).toBe("platform.plan.changed");
    });

    it("a business user cannot call platform procedures", async () => {
      await expectCode(caller(ownerUser).platform.businesses(), "FORBIDDEN");
      await expectCode(
        caller(ownerUser).platform.businessSummary({ businessId: 1 }),
        "FORBIDDEN",
      );
      await expectCode(
        caller(ownerUser).platform.setPlan({ businessId: 1, plan: "pro" }),
        "FORBIDDEN",
      );
    });

    it("a platform admin cannot call business procedures", async () => {
      await expectCode(caller(platformAdminUser).clients.list(), "FORBIDDEN");
      await expectCode(caller(platformAdminUser).billing.plans(), "FORBIDDEN");
      await expectCode(
        caller(platformAdminUser).businesses.profile({}),
        "FORBIDDEN",
      );
    });
  });

  // ------------------------------------------------------------------
  describe("businesses.exportData / deleteTenant", () => {
    it("exportData (owner) returns the bundle; admin (non-owner) is rejected", async () => {
      const bundle = await caller(ownerUser).businesses.exportData();
      expect(bundle.business.slug).toBe("test-co");
      expect(bundle.tables.clients).toEqual([]);
      expect(mockedDb.logAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "business.exported" }),
      );
      await expectCode(
        caller(adminUser).businesses.exportData(),
        "FORBIDDEN",
        /Only the business owner/,
      );
    });

    it("deleteTenant rejects a wrong confirmSlug", async () => {
      await expectCode(
        caller(ownerUser).businesses.deleteTenant({
          confirmSlug: "wrong-slug",
        }),
        "BAD_REQUEST",
        /does not match/,
      );
      expect(mockedDb.deleteTenantData).not.toHaveBeenCalled();
    });

    it("deleteTenant (owner, no subscription) deletes and audit-logs", async () => {
      const result = await caller(ownerUser).businesses.deleteTenant({
        confirmSlug: "test-co",
      });
      expect(result).toEqual({
        deleted: true,
        slug: "test-co",
        stripeCancelled: false,
      });
      expect(mockedDb.deleteTenantData).toHaveBeenCalledWith(1);
      expect(mockedDb.logAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "business.deleted" }),
      );
    });

    it("deleteTenant refuses while a subscription exists and Stripe is unconfigured", async () => {
      businessRow.stripeSubscriptionId = "sub_test_1";
      await expectCode(
        caller(ownerUser).businesses.deleteTenant({ confirmSlug: "test-co" }),
        "BAD_REQUEST",
        /Stripe is not configured/,
      );
      expect(mockedDb.deleteTenantData).not.toHaveBeenCalled();
    });

    it("deleteTenant is owner-only", async () => {
      await expectCode(
        caller(adminUser).businesses.deleteTenant({ confirmSlug: "test-co" }),
        "FORBIDDEN",
        /Only the business owner/,
      );
    });
  });
});
