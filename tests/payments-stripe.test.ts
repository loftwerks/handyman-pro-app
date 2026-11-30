/**
 * Phase 2 — Stripe payments.
 *
 * No live Stripe keys and no network: the Stripe SDK is used only through
 * a fake gateway injected into the pure functions, plus the SDK's own
 * test-header helper for signature verification (dummy secret). The db
 * module is mocked with a small in-memory store so webhook idempotency,
 * invoice reconciliation and the manual-payment audit trail run against
 * the real stripe.ts / routers.ts code. No test here touches the real
 * database or the real Stripe API.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { SignJWT } from "jose";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as portalDb from "../server/portalDb";
import {
  __resetStripeClientForTests,
  applyStripeEvent,
  balanceDue,
  buildCheckoutSessionParams,
  createCheckoutSessionForInvoice,
  depositDue,
  getStripeClient,
  refundStripePayment,
  toCents,
  verifyWebhookEvent,
  type CheckoutSessionResult,
  type StripeGateway,
} from "../server/stripe";
import type { Invoice, Payment } from "../drizzle/schema";

// Vitest does not load the repo .env — give portal JWTs a test secret.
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

// In-memory store backing the mocked db module.
let invoices: Map<number, Invoice>;
let payments: Map<number, Payment>;
let webhookEventIds: Set<string>;
let nextPaymentId: number;
let notifyCalls: { invoiceId: number; paymentId: number }[];

function makeInvoice(partial: Partial<Invoice> & { id: number }): Invoice {
  return {
    invoiceNumber: `INV-${String(partial.id).padStart(6, "0")}`,
    businessId: 1,
    clientId: 1,
    serviceRequestId: null,
    items: [],
    subtotal: "200.00",
    taxRate: "0.00",
    taxAmount: "0.00",
    total: "200.00",
    status: "sent",
    dueDate: null,
    paidAt: null,
    amountPaid: "0.00",
    depositAmount: "0.00",
    depositPercentage: "0.00",
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  } as Invoice;
}

function makePayment(partial: Partial<Payment> & { id: number }): Payment {
  return {
    businessId: 1,
    invoiceId: 1,
    clientId: 1,
    amount: "200.00",
    method: "credit_card",
    transactionId: null,
    status: "pending",
    notes: null,
    processedAt: null,
    createdAt: new Date(),
    source: "stripe",
    stripeCheckoutSessionId: null,
    stripePaymentIntentId: null,
    stripeChargeId: null,
    stripeCheckoutUrl: null,
    recordedBy: null,
    recordedAt: null,
    ...partial,
  } as Payment;
}

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getClientById: fn(),
    getInvoiceById: fn(),
    getInvoices: fn(),
    createInvoice: fn(),
    updateInvoice: fn(),
    getPayments: fn(),
    createPayment: fn(),
    updatePayment: fn(),
    getPaymentById: fn(),
    getPaymentByStripeSessionId: fn(),
    getPaymentByStripePaymentIntentId: fn(),
    getPaymentByStripeChargeId: fn(),
    getPaymentByIdForWebhook: fn(),
    getInvoiceByIdForWebhook: fn(),
    getStripeWebhookEvent: fn(),
    recordStripeWebhookEvent: fn(),
    getBusinessSettings: fn(),
    notifyPaymentConfirmation: fn(),
    createReceiptForPayment: fn(),
    createReceiptForOnePayment: fn(),
  };
});

const mockedDb = vi.mocked(db);

function installStoreMocks() {
  mockedDb.getInvoiceById.mockImplementation(async (_businessId: number, id: number) => invoices.get(id));
  mockedDb.getPayments.mockImplementation(async (_businessId: number, invoiceId?: number) => {
    const rows = [...payments.values()];
    return invoiceId ? rows.filter((p) => p.invoiceId === invoiceId) : rows;
  });
  mockedDb.createPayment.mockImplementation(async (data) => {
    const id = nextPaymentId++;
    payments.set(id, makePayment({ ...data, id } as Partial<Payment> & { id: number }));
    return id;
  });
  mockedDb.updatePayment.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = payments.get(id);
    if (row) payments.set(id, { ...row, ...data });
  });
  mockedDb.getPaymentById.mockImplementation(async (_businessId: number, id: number) => payments.get(id));
  mockedDb.getPaymentByIdForWebhook.mockImplementation(async (id: number) => payments.get(id));
  mockedDb.getInvoiceByIdForWebhook.mockImplementation(async (id: number) => invoices.get(id));
  mockedDb.getPaymentByStripeSessionId.mockImplementation(async (sessionId: string) =>
    [...payments.values()].find((p) => p.stripeCheckoutSessionId === sessionId),
  );
  mockedDb.getPaymentByStripePaymentIntentId.mockImplementation(async (piId: string) =>
    [...payments.values()].find((p) => p.stripePaymentIntentId === piId),
  );
  mockedDb.getPaymentByStripeChargeId.mockImplementation(async (chargeId: string) =>
    [...payments.values()].find((p) => p.stripeChargeId === chargeId),
  );
  mockedDb.getStripeWebhookEvent.mockImplementation(async (eventId: string) =>
    webhookEventIds.has(eventId) ? ({ eventId } as never) : undefined,
  );
  mockedDb.recordStripeWebhookEvent.mockImplementation(async (eventId: string) => {
    if (webhookEventIds.has(eventId)) return false;
    webhookEventIds.add(eventId);
    return true;
  });
  mockedDb.updateInvoice.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = invoices.get(id);
    if (row) invoices.set(id, { ...row, ...data });
  });
  mockedDb.getBusinessSettings.mockImplementation(async () => ({
    currency: "USD",
    depositPercentage: "0.00",
    cardFeeHandling: "absorb",
  }) as never);
  mockedDb.notifyPaymentConfirmation.mockImplementation(async (_businessId: number, invoiceId: number, paymentId: number) => {
    notifyCalls.push({ invoiceId, paymentId });
  });
}

const fakeGateway: StripeGateway = {
  createCheckoutSession: async (): Promise<CheckoutSessionResult> => ({
    id: "cs_test_123",
    url: "https://checkout.stripe.com/pay/cs_test_123",
    paymentIntentId: "pi_test_123",
  }),
  createRefund: async () => ({ id: "re_test_123", status: "succeeded" }),
};

async function portalToken(clientId: number): Promise<string> {
  return new SignJWT({ purpose: "portal" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(String(clientId))
    .setIssuedAt(Math.floor(Date.now() / 1000))
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode("test-portal-secret-do-not-use-in-prod"));
}

function adminCtx() {
  const user = {
    id: 1,
    businessId: 1,
    openId: "admin-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "email",
    role: "admin",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
  };
  return {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {} },
    res: { cookie: vi.fn(), clearCookie: vi.fn() },
  } as unknown as TrpcContext;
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

beforeEach(() => {
  vi.clearAllMocks();
  invoices = new Map();
  payments = new Map();
  webhookEventIds = new Set();
  nextPaymentId = 1;
  notifyCalls = [];
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_PUBLISHABLE_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  __resetStripeClientForTests();
  installStoreMocks();
});

describe("money helpers (pure)", () => {
  it("toCents rounds to integer cents", () => {
    expect(toCents("200.00")).toBe(20000);
    expect(toCents("19.99")).toBe(1999);
    expect(toCents("0.105")).toBe(11); // Math.round half-up, single rounding point
  });

  it("balanceDue is total minus amountPaid, never negative", () => {
    expect(balanceDue({ total: "200.00", amountPaid: "50.00" })).toBe(150);
    expect(balanceDue({ total: "200.00", amountPaid: "250.00" })).toBe(0);
  });

  it("depositDue: percentage wins over fixed, business default applies only when the invoice sets neither", () => {
    const base = { total: "200.00", depositAmount: "0.00", depositPercentage: "0.00" };
    expect(depositDue(base)).toBe(0);
    expect(depositDue({ ...base, depositPercentage: "50.00" })).toBe(100);
    expect(depositDue({ ...base, depositAmount: "75.00" })).toBe(75);
    expect(depositDue({ ...base, depositAmount: "75.00", depositPercentage: "50.00" })).toBe(100);
    expect(depositDue(base, "25.00")).toBe(50);
    expect(depositDue({ ...base, depositPercentage: "10.00" }, "25.00")).toBe(20);
  });
});

describe("buildCheckoutSessionParams", () => {
  it("charges the balance in cents, tags metadata, and points success/cancel at the portal invoice", () => {
    const invoice = makeInvoice({ id: 7, invoiceNumber: "INV-000007", total: "150.50", amountPaid: "50.50" });
    const params = buildCheckoutSessionParams(invoice, {
      amountCents: 10000,
      kind: "full",
      paymentId: 42,
      currency: "USD",
      baseUrl: "https://example.test",
    });
    expect(params.mode).toBe("payment");
    expect(params.line_items?.[0]?.price_data?.unit_amount).toBe(10000);
    expect(params.line_items?.[0]?.price_data?.currency).toBe("usd");
    expect(params.metadata).toEqual({ invoiceId: "7", paymentId: "42", kind: "full" });
    expect(params.success_url).toContain("/portal/invoice/7?payment=success&session_id={CHECKOUT_SESSION_ID}");
    expect(params.cancel_url).toContain("/portal/invoice/7?payment=cancelled");
  });
});

describe("createCheckoutSessionForInvoice (fake gateway)", () => {
  it("creates a pending Stripe payment row, then stores the session id + URL on it", async () => {
    const invoice = makeInvoice({ id: 1, total: "200.00" });
    invoices.set(1, invoice);
    const result = await createCheckoutSessionForInvoice(1, invoice, { gateway: fakeGateway });
    expect(result).toEqual({
      paymentId: 1,
      sessionId: "cs_test_123",
      url: "https://checkout.stripe.com/pay/cs_test_123",
      amount: "200.00",
      kind: "full",
    });
    const row = payments.get(1)!;
    expect(row.status).toBe("pending");
    expect(row.source).toBe("stripe");
    expect(row.stripeCheckoutSessionId).toBe("cs_test_123");
    expect(row.stripePaymentIntentId).toBe("pi_test_123");
    expect(row.stripeCheckoutUrl).toBe("https://checkout.stripe.com/pay/cs_test_123");
    expect(mockedDb.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceId: 1, amount: "200.00", status: "pending", source: "stripe" }),
    );
  });

  it("payDeposit charges only the deposit amount", async () => {
    const invoice = makeInvoice({ id: 1, total: "200.00", depositPercentage: "50.00" });
    invoices.set(1, invoice);
    const result = await createCheckoutSessionForInvoice(1, invoice, { gateway: fakeGateway, payDeposit: true });
    expect(result.amount).toBe("100.00");
    expect(result.kind).toBe("deposit");
    expect(payments.get(result.paymentId)!.amount).toBe("100.00");
  });

  it("payDeposit with no deposit requested is rejected before any Stripe call", async () => {
    const invoice = makeInvoice({ id: 1 });
    invoices.set(1, invoice);
    const gateway = { ...fakeGateway, createCheckoutSession: vi.fn() };
    await expectCode(createCheckoutSessionForInvoice(1, invoice, { gateway, payDeposit: true }), "BAD_REQUEST");
    expect(gateway.createCheckoutSession).not.toHaveBeenCalled();
    expect(payments.size).toBe(0);
  });

  it("a draft invoice cannot be paid online", async () => {
    const invoice = makeInvoice({ id: 1, status: "draft" });
    invoices.set(1, invoice);
    const gateway = { ...fakeGateway, createCheckoutSession: vi.fn() };
    await expectCode(createCheckoutSessionForInvoice(1, invoice, { gateway }), "BAD_REQUEST");
    expect(gateway.createCheckoutSession).not.toHaveBeenCalled();
    expect(payments.size).toBe(0);
  });

  it("without Stripe keys it fails with a clear 'not configured' error, not a crash", async () => {
    const invoice = makeInvoice({ id: 1 });
    invoices.set(1, invoice);
    try {
      await createCheckoutSessionForInvoice(1, invoice);
      expect.unreachable("expected not-configured error");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).message).toMatch(/Stripe is not configured/);
    }
    expect(payments.size).toBe(0);
  });

  it("a gateway failure marks the pending row failed instead of leaving a dangling payment", async () => {
    const invoice = makeInvoice({ id: 1 });
    invoices.set(1, invoice);
    const failing: StripeGateway = {
      createCheckoutSession: async () => {
        throw new Error("card declined by gateway (test)");
      },
      createRefund: async () => ({ id: "re_x", status: "succeeded" }),
    };
    await expect(createCheckoutSessionForInvoice(1, invoice, { gateway: failing })).rejects.toThrow(
      "card declined by gateway",
    );
    const row = payments.get(1)!;
    expect(row.status).toBe("failed");
    expect(row.notes).toMatch(/session creation failed/);
  });
});

describe("webhook signature verification (real SDK, dummy secret)", () => {
  const payload = JSON.stringify({ id: "evt_test_1", type: "checkout.session.completed", data: { object: {} } });

  function enableTestKeys() {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_dummy";
    __resetStripeClientForTests();
  }

  it("accepts a header generated by Stripe's own test helper", () => {
    enableTestKeys();
    const client = getStripeClient()!;
    const header = client.webhooks.generateTestHeaderString({
      payload,
      secret: "whsec_test_dummy",
    });
    const event = verifyWebhookEvent(payload, header);
    expect(event.id).toBe("evt_test_1");
    expect(event.type).toBe("checkout.session.completed");
  });

  it("rejects a forged signature", () => {
    enableTestKeys();
    expect(() => verifyWebhookEvent(payload, "t=123,v1=deadbeef")).toThrow();
  });

  it("rejects a missing signature and a missing webhook secret", () => {
    enableTestKeys();
    expect(() => verifyWebhookEvent(payload, null)).toThrow(/stripe-signature/);
    delete process.env.STRIPE_WEBHOOK_SECRET;
    __resetStripeClientForTests();
    const client = getStripeClient()!;
    const header = client.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_dummy" });
    expect(() => verifyWebhookEvent(payload, header)).toThrow(/webhook secret/);
  });

  it("without any Stripe keys, verification fails as 'not configured'", () => {
    expect(() => verifyWebhookEvent(payload, "t=1,v1=abc")).toThrow(/Stripe is not configured/);
  });
});

describe("applyStripeEvent (mocked db)", () => {
  function sessionCompletedEvent(eventId: string, sessionId: string, paymentId: number, amountTotal = 20000) {
    return {
      id: eventId,
      type: "checkout.session.completed",
      data: {
        object: {
          id: sessionId,
          payment_intent: "pi_test_123",
          amount_total: amountTotal,
          metadata: { invoiceId: "1", paymentId: String(paymentId), kind: "full" },
        },
      },
    } as never;
  }

  it("checkout.session.completed marks the payment completed and the invoice paid — and a replay is a no-op", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "sent" }));
    payments.set(1, makePayment({ id: 1, status: "pending", stripeCheckoutSessionId: "cs_test_123" }));

    const first = await applyStripeEvent(sessionCompletedEvent("evt_1", "cs_test_123", 1));
    expect(first.applied).toBe(true);
    expect(payments.get(1)!.status).toBe("completed");
    expect(payments.get(1)!.stripePaymentIntentId).toBe("pi_test_123");
    expect(invoices.get(1)!.amountPaid).toBe("200.00");
    expect(invoices.get(1)!.status).toBe("paid");
    expect(invoices.get(1)!.paidAt).not.toBeNull();
    expect(notifyCalls).toEqual([{ invoiceId: 1, paymentId: 1 }]);

    const replay = await applyStripeEvent(sessionCompletedEvent("evt_1", "cs_test_123", 1));
    expect(replay).toEqual({ applied: false, reason: "duplicate event — already processed" });
    expect(notifyCalls).toHaveLength(1); // no second notification, no double-apply
    expect(invoices.get(1)!.amountPaid).toBe("200.00");
  });

  it("a partial webhook payment tracks amountPaid and leaves the invoice sent", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "sent" }));
    payments.set(1, makePayment({ id: 1, status: "pending", amount: "50.00", stripeCheckoutSessionId: "cs_dep" }));
    const result = await applyStripeEvent(sessionCompletedEvent("evt_dep", "cs_dep", 1, 5000));
    expect(result.applied).toBe(true);
    expect(invoices.get(1)!.amountPaid).toBe("50.00");
    expect(invoices.get(1)!.status).toBe("sent");
    expect(notifyCalls).toHaveLength(0);
  });

  it("payment_intent.payment_failed marks the payment failed and leaves the invoice untouched", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "sent" }));
    payments.set(1, makePayment({ id: 1, status: "pending", stripePaymentIntentId: "pi_fail" }));
    const result = await applyStripeEvent({
      id: "evt_fail",
      type: "payment_intent.payment_failed",
      data: {
        object: {
          id: "pi_fail",
          last_payment_error: { message: "Your card was declined." },
          metadata: { paymentId: "1" },
        },
      },
    } as never);
    expect(result.applied).toBe(true);
    expect(payments.get(1)!.status).toBe("failed");
    expect(payments.get(1)!.notes).toMatch(/card was declined/);
    expect(invoices.get(1)!.status).toBe("sent");
    expect(invoices.get(1)!.amountPaid).toBe("0.00");
    expect(notifyCalls).toHaveLength(0);
  });

  it("charge.refunded refunds the payment and moves the invoice back to sent with amountPaid 0", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "paid", amountPaid: "200.00", paidAt: new Date() }));
    payments.set(
      1,
      makePayment({ id: 1, status: "completed", stripeChargeId: "ch_1", stripePaymentIntentId: "pi_1" }),
    );
    const result = await applyStripeEvent({
      id: "evt_ref",
      type: "charge.refunded",
      data: { object: { id: "ch_1", payment_intent: "pi_1" } },
    } as never);
    expect(result.applied).toBe(true);
    expect(payments.get(1)!.status).toBe("refunded");
    expect(invoices.get(1)!.amountPaid).toBe("0.00");
    expect(invoices.get(1)!.status).toBe("sent");
    expect(invoices.get(1)!.paidAt).toBeNull();
  });

  it("unknown event types are recorded but not applied", async () => {
    const result = await applyStripeEvent({
      id: "evt_unknown",
      type: "customer.created",
      data: { object: {} },
    } as never);
    expect(result).toEqual({ applied: false, reason: "unhandled event type: customer.created" });
    expect(webhookEventIds.has("evt_unknown")).toBe(true);
  });
});

describe("refunds (fake gateway)", () => {
  it("refunds a completed Stripe payment and reconciles the invoice", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "paid", amountPaid: "200.00", paidAt: new Date() }));
    payments.set(
      1,
      makePayment({ id: 1, status: "completed", stripePaymentIntentId: "pi_1", source: "stripe" }),
    );
    const result = await refundStripePayment(1, 1, { gateway: fakeGateway });
    expect(result).toEqual({ paymentId: 1, refundId: "re_test_123" });
    expect(payments.get(1)!.status).toBe("refunded");
    expect(invoices.get(1)!.amountPaid).toBe("0.00");
    expect(invoices.get(1)!.status).toBe("sent");
  });

  it("refuses to refund a manual payment through Stripe", async () => {
    payments.set(1, makePayment({ id: 1, status: "completed", source: "manual", method: "cash" }));
    await expectCode(refundStripePayment(1, 1, { gateway: fakeGateway }), "BAD_REQUEST");
    expect(payments.get(1)!.status).toBe("completed");
  });

  it("refuses to refund an already-refunded or non-completed payment", async () => {
    payments.set(1, makePayment({ id: 1, status: "refunded", source: "stripe" }));
    await expectCode(refundStripePayment(1, 1, { gateway: fakeGateway }), "BAD_REQUEST");
    payments.set(2, makePayment({ id: 2, status: "pending", source: "stripe" }));
    await expectCode(refundStripePayment(1, 2, { gateway: fakeGateway }), "BAD_REQUEST");
  });

  it("without Stripe keys, refund fails as 'not configured'", async () => {
    payments.set(1, makePayment({ id: 1, status: "completed", source: "stripe", stripePaymentIntentId: "pi_1" }));
    try {
      await refundStripePayment(1, 1);
      expect.unreachable("expected not-configured error");
    } catch (err) {
      expect((err as TRPCError).message).toMatch(/Stripe is not configured/);
    }
  });
});

describe("payments.create — honest manual recording (staff router)", () => {
  it("records who/when, labels source manual, and flips to paid only when the sum covers the total", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "sent" }));
    const caller = appRouter.createCaller(adminCtx());
    const paymentId = await caller.payments.create({
      invoiceId: 1,
      clientId: 1,
      amount: "200.00",
      method: "cash",
    });
    expect(paymentId).toBe(1);
    const row = payments.get(1)!;
    expect(row.source).toBe("manual");
    expect(row.status).toBe("completed");
    expect(row.recordedBy).toBe(1);
    expect(row.recordedAt).not.toBeNull();
    expect(invoices.get(1)!.amountPaid).toBe("200.00");
    expect(invoices.get(1)!.status).toBe("paid");
    expect(notifyCalls).toEqual([{ invoiceId: 1, paymentId: 1 }]);
  });

  it("a partial manual payment tracks amountPaid and leaves the invoice sent", async () => {
    invoices.set(1, makeInvoice({ id: 1, total: "200.00", status: "sent" }));
    const caller = appRouter.createCaller(adminCtx());
    await caller.payments.create({ invoiceId: 1, clientId: 1, amount: "50.00", method: "check" });
    expect(invoices.get(1)!.amountPaid).toBe("50.00");
    expect(invoices.get(1)!.status).toBe("sent");
    expect(notifyCalls).toHaveLength(0);
  });

  it("rejects a missing invoice, a client mismatch, and a cancelled invoice", async () => {
    const caller = appRouter.createCaller(adminCtx());
    await expectCode(
      caller.payments.create({ invoiceId: 99, clientId: 1, amount: "10.00", method: "cash" }),
      "NOT_FOUND",
    );
    invoices.set(1, makeInvoice({ id: 1, clientId: 2 }));
    await expectCode(
      caller.payments.create({ invoiceId: 1, clientId: 1, amount: "10.00", method: "cash" }),
      "BAD_REQUEST",
    );
    invoices.set(2, makeInvoice({ id: 2, status: "cancelled" }));
    await expectCode(
      caller.payments.create({ invoiceId: 2, clientId: 1, amount: "10.00", method: "cash" }),
      "BAD_REQUEST",
    );
    expect(payments.size).toBe(0);
  });
});

describe("portal.createCheckoutSession — ownership first", () => {
  async function portalCaller(clientId: number) {
    const token = await portalToken(clientId);
    mockedDb.getClientById.mockImplementation(async (_businessId: number, id: number) =>
      id === clientId ? ({ id: clientId, businessId: 1, name: "Client", email: "c@example.com" } as never) : undefined,
    );
    vi.mocked(portalDb).getPortalAccountByClientId.mockImplementation(async (id: number) =>
      id === clientId
        ? ({ id: 10 + clientId, businessId: 1, clientId, email: "c@example.com" } as never)
        : undefined,
    );
    const ctx = {
      user: null,
      req: { hostname: "localhost", protocol: "http", headers: { "x-portal-token": token } },
      res: { cookie: vi.fn(), clearCookie: vi.fn() },
    } as unknown as TrpcContext;
    return appRouter.createCaller(ctx);
  }

  it("cross-customer Pay Now is rejected 403 before any Stripe call", async () => {
    invoices.set(1, makeInvoice({ id: 1, clientId: 2, status: "sent" }));
    const caller = await portalCaller(1);
    await expectCode(caller.portal.createCheckoutSession({ id: 1 }), "FORBIDDEN");
    expect(payments.size).toBe(0);
  });

  it("no portal token is 401", async () => {
    invoices.set(1, makeInvoice({ id: 1, clientId: 1, status: "sent" }));
    const ctx = {
      user: null,
      req: { hostname: "localhost", protocol: "http", headers: {} },
      res: { cookie: vi.fn(), clearCookie: vi.fn() },
    } as unknown as TrpcContext;
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.createCheckoutSession({ id: 1 }), "UNAUTHORIZED");
  });

  it("the owner of a payable invoice reaches Stripe (and gets the clear not-configured error with no keys)", async () => {
    invoices.set(1, makeInvoice({ id: 1, clientId: 1, status: "sent" }));
    const caller = await portalCaller(1);
    try {
      await caller.portal.createCheckoutSession({ id: 1 });
      expect.unreachable("expected not-configured error");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("BAD_REQUEST");
      expect((err as TRPCError).message).toMatch(/Stripe is not configured/);
    }
  });
});

describe("payments.stripeConfig", () => {
  it("reports unconfigured with no keys, and the publishable key when set", async () => {
    const caller = appRouter.createCaller(adminCtx());
    await expect(caller.payments.stripeConfig()).resolves.toEqual({ configured: false, publishableKey: null });
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_dummy";
    __resetStripeClientForTests();
    await expect(caller.payments.stripeConfig()).resolves.toEqual({
      configured: true,
      publishableKey: "pk_test_dummy",
    });
  });
});
