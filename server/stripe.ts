import Stripe from "stripe";
import type { Request, Response } from "express";
import { TRPCError } from "@trpc/server";
import * as db from "./db";
import { applySubscriptionEvent, applySubscriptionInvoiceEvent } from "./billing";
import type { Invoice } from "../drizzle/schema";

/**
 * Stripe payments (Phase 2) — TEST mode only.
 *
 * Keys come from env (STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY,
 * STRIPE_WEBHOOK_SECRET). No keys exist in this repo and none are ever
 * hardcoded or committed. When the keys are absent every Stripe procedure
 * fails with a clear "Stripe not configured" error — the server never
 * crashes and manual payments keep working.
 *
 * Flow: Stripe Checkout (hosted payment page), chosen over a raw
 * PaymentIntent + custom card form because no card details are ever
 * handled in-app (PCI scope stays with Stripe), it supports cards and
 * wallets out of the box, and the redirect success/cancel URLs are
 * simple. The webhook — never a form submit or a redirect — is the
 * source of truth for paid status: only `checkout.session.completed` /
 * `payment_intent.succeeded` flip a payment to completed and move the
 * invoice's amountPaid.
 *
 * Money: amounts are stored as decimal strings in the DB (existing
 * pattern). Stripe wants integer cents; conversion is Math.round(x*100)
 * in exactly one place (toCents) so rounding is consistent.
 */

export const STRIPE_NOT_CONFIGURED_MESSAGE =
  "Stripe is not configured: set STRIPE_SECRET_KEY (and STRIPE_WEBHOOK_SECRET for webhooks) in the server environment. No live keys exist yet — ask Lord for Stripe test-mode keys.";

function notConfigured(): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: STRIPE_NOT_CONFIGURED_MESSAGE });
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function getStripePublishableKey(): string | null {
  return process.env.STRIPE_PUBLISHABLE_KEY ?? null;
}

let cachedClient: Stripe | null | undefined;

export function getStripeClient(): Stripe | null {
  if (cachedClient !== undefined) return cachedClient;
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    cachedClient = null;
    return null;
  }
  // Fetch client (not the default Node https client): the default client
  // bypasses proxy env vars, so in proxied environments (this dev VM routes
  // all egress through an HTTP proxy) its requests never reach Stripe.
  // The fetch client honours NODE_USE_ENV_PROXY and works direct elsewhere.
  cachedClient = new Stripe(secret, { httpClient: Stripe.createFetchHttpClient() });
  return cachedClient;
}

/** Test-only: drop the cached client so env changes take effect. */
export function __resetStripeClientForTests(): void {
  cachedClient = undefined;
}

/** Base URL used for Checkout success/cancel redirects. Override with APP_URL. */
export function getAppBaseUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:8081").replace(/\/$/, "");
}

// ---------------------------------------------------------------------------
// Money helpers (pure — unit tested without Stripe or a DB)
// ---------------------------------------------------------------------------

/** Decimal dollars ("123.45") -> integer cents. Single rounding point. */
export function toCents(amount: string | number): number {
  return Math.round(Number(amount) * 100);
}

/** Remaining balance on an invoice, in dollars (never negative). */
export function balanceDue(invoice: Pick<Invoice, "total" | "amountPaid">): number {
  return Math.max(0, Math.round((Number(invoice.total) - Number(invoice.amountPaid ?? 0)) * 100) / 100);
}

/**
 * Deposit requested on an invoice, in dollars. Percentage wins when both
 * are set; a business-level default percentage applies only when the
 * invoice sets neither. 0 = no deposit requested.
 */
export function depositDue(
  invoice: Pick<Invoice, "total" | "depositAmount" | "depositPercentage">,
  businessDepositPercentage?: string | number,
): number {
  const total = Number(invoice.total);
  const pct = Number(invoice.depositPercentage ?? 0);
  if (pct > 0) return Math.round(((total * pct) / 100) * 100) / 100;
  const fixed = Number(invoice.depositAmount ?? 0);
  if (fixed > 0) return Math.min(fixed, total);
  const businessPct = Number(businessDepositPercentage ?? 0);
  if (businessPct > 0) return Math.round(((total * businessPct) / 100) * 100) / 100;
  return 0;
}

// ---------------------------------------------------------------------------
// Gateway abstraction — the real Stripe SDK behind a narrow interface so
// tests can inject a fake without live keys or network.
// ---------------------------------------------------------------------------

export type CheckoutSessionResult = {
  id: string;
  url: string | null;
  paymentIntentId: string | null;
};

export type StripeGateway = {
  createCheckoutSession(params: Stripe.Checkout.SessionCreateParams): Promise<CheckoutSessionResult>;
  createRefund(params: Stripe.RefundCreateParams): Promise<{ id: string; status: string }>;
};

function realGateway(): StripeGateway {
  const client = getStripeClient();
  if (!client) notConfigured();
  return {
    async createCheckoutSession(params) {
      const session = await client.checkout.sessions.create(params);
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : (session.payment_intent?.id ?? null);
      return { id: session.id, url: session.url, paymentIntentId };
    },
    async createRefund(params) {
      const refund = await client.refunds.create(params);
      return { id: refund.id, status: refund.status ?? "unknown" };
    },
  };
}

// ---------------------------------------------------------------------------
// Checkout Session creation
// ---------------------------------------------------------------------------

export type CheckoutKind = "full" | "deposit";

/** Pure builder: session params for an invoice + amount. No I/O, unit tested. */
export function buildCheckoutSessionParams(
  invoice: Invoice,
  opts: { amountCents: number; kind: CheckoutKind; paymentId: number; currency?: string; baseUrl?: string },
): Stripe.Checkout.SessionCreateParams {
  const baseUrl = opts.baseUrl ?? getAppBaseUrl();
  const currency = (opts.currency ?? "USD").toLowerCase();
  const label =
    opts.kind === "deposit"
      ? `Deposit — Invoice ${invoice.invoiceNumber}`
      : `Invoice ${invoice.invoiceNumber}`;
  return {
    mode: "payment",
    client_reference_id: String(invoice.clientId),
    line_items: [
      {
        price_data: {
          currency,
          product_data: { name: label },
          unit_amount: opts.amountCents,
        },
        quantity: 1,
      },
    ],
    metadata: {
      invoiceId: String(invoice.id),
      paymentId: String(opts.paymentId),
      kind: opts.kind,
    },
    // Copy the same link onto the PaymentIntent itself. Session metadata
    // does NOT flow to the PaymentIntent, so without this a declined card
    // (payment_intent.payment_failed) carries no paymentId and the webhook
    // cannot match it to its payment row (found by the live smoke test).
    payment_intent_data: {
      metadata: {
        invoiceId: String(invoice.id),
        paymentId: String(opts.paymentId),
        kind: opts.kind,
      },
    },
    success_url: `${baseUrl}/portal/invoice/${invoice.id}?payment=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/portal/invoice/${invoice.id}?payment=cancelled`,
  };
}

/**
 * Create a Checkout Session for an invoice and return its hosted URL.
 * Creates a `pending` Stripe payment row FIRST (so the session metadata
 * can point at it and the webhook can always find it), then creates the
 * session. If Stripe rejects the call, the pending row is marked failed —
 * a declined/uncreatable session never looks like a payment.
 *
 * Only sent/overdue invoices are payable. Draft/cancelled/paid invoices
 * are rejected here, before any Stripe call.
 */
export async function createCheckoutSessionForInvoice(
  businessId: number,
  invoice: Invoice,
  opts: { payDeposit?: boolean; currency?: string; gateway?: StripeGateway; baseUrl?: string } = {},
): Promise<{ paymentId: number; sessionId: string; url: string; amount: string; kind: CheckoutKind }> {
  if (invoice.status !== "sent" && invoice.status !== "overdue") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Invoice ${invoice.invoiceNumber} cannot be paid online (status: ${invoice.status})`,
    });
  }
  const gateway = opts.gateway ?? realGateway();
  const settings = await db.getBusinessSettings(businessId).catch(() => undefined);
  const due = balanceDue(invoice);
  if (due <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Invoice ${invoice.invoiceNumber} has no balance due` });
  }
  let amount = due;
  let kind: CheckoutKind = "full";
  if (opts.payDeposit) {
    const deposit = depositDue(invoice, settings?.depositPercentage);
    if (deposit <= 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `No deposit is requested on invoice ${invoice.invoiceNumber}`,
      });
    }
    amount = Math.min(deposit, due);
    kind = "deposit";
  }
  const amountStr = amount.toFixed(2);

  const paymentId = await db.createPayment({
    businessId,
    invoiceId: invoice.id,
    clientId: invoice.clientId,
    amount: amountStr,
    method: "credit_card",
    status: "pending",
    source: "stripe",
    notes: kind === "deposit" ? "Stripe Checkout — deposit payment" : "Stripe Checkout payment",
  });

  try {
    const params = buildCheckoutSessionParams(invoice, {
      amountCents: toCents(amount),
      kind,
      paymentId,
      currency: opts.currency ?? settings?.currency ?? "USD",
      baseUrl: opts.baseUrl,
    });
    const session = await gateway.createCheckoutSession(params);
    if (!session.url) {
      throw new Error("Stripe returned a Checkout Session without a URL");
    }
    await db.updatePayment(businessId, paymentId, {
      stripeCheckoutSessionId: session.id,
      stripePaymentIntentId: session.paymentIntentId ?? undefined,
      stripeCheckoutUrl: session.url,
    });
    return { paymentId, sessionId: session.id, url: session.url, amount: amountStr, kind };
  } catch (err) {
    // The session never existed at Stripe: mark the row failed so it can
    // never be completed by a stray webhook or mistaken for a payment.
    await db.updatePayment(businessId, paymentId, {
      status: "failed",
      notes: `Stripe Checkout session creation failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Invoice paid-amount reconciliation — the single place amountPaid moves.
// amountPaid is always the sum of COMPLETED payments for the invoice, so a
// webhook replay, a manual payment and a refund can never desync it.
// ---------------------------------------------------------------------------

export async function recomputeInvoicePaidAmount(businessId: number, invoiceId: number): Promise<{
  amountPaid: number;
  balanceDue: number;
  status: string;
  fullyPaid: boolean;
} | null> {
  const invoice = await db.getInvoiceById(businessId, invoiceId);
  if (!invoice) return null;
  const pays = (await db.getPayments(businessId, invoiceId)) ?? [];
  const completed = pays.filter((p) => p.status === "completed");
  const amountPaid = Math.round(completed.reduce((sum, p) => sum + Number(p.amount), 0) * 100) / 100;
  const total = Number(invoice.total);
  const fullyPaid = amountPaid >= total - 0.005;
  const wasPaid = invoice.status === "paid";
  let status = invoice.status;
  if (fullyPaid) {
    status = "paid";
  } else if (wasPaid) {
    // Was paid, now isn't (refund): back to "sent" so it surfaces as owed.
    // A cancelled invoice never comes back — leave it cancelled.
    status = invoice.status === "cancelled" ? "cancelled" : "sent";
  }
  await db.updateInvoice(businessId, invoiceId, {
    amountPaid: amountPaid.toFixed(2),
    status: status as Invoice["status"],
    paidAt: fullyPaid ? (invoice.paidAt ?? new Date()) : null,
  });
  // Phase 2 (QA fix, 2026-11-29): a partial payment (incl. a deposit) gets
  // its receipt + totalSpent increment NOW, not only when the invoice
  // completes. The completion path below fires only on full payment, so
  // without this branch a deposit payer had no receipt and the client's
  // totalSpent lagged until the balance was paid. createReceiptForPayment
  // is idempotent per payment (existing-receipt check + unique index),
  // and it reconciles any earlier partials, so the later full payment
  // cannot double-count. Notifications stay full-payment-only: the
  // confirmation message quotes the whole invoice total, which would be
  // wrong for a partial.
  if (completed.length > 0) {
    const latest = completed[completed.length - 1];
    if (fullyPaid && !wasPaid) {
      await db.notifyPaymentConfirmation(businessId, invoiceId, latest.id);
    } else if (!fullyPaid) {
      await db.createReceiptForPayment(businessId, invoiceId, latest.id);
    }
  }
  return { amountPaid, balanceDue: Math.max(0, Math.round((total - amountPaid) * 100) / 100), status, fullyPaid };
}

// ---------------------------------------------------------------------------
// Webhooks — signature verification is ENFORCED on the real path. The
// endpoint mounts with express.raw() (see server/_core/index.ts): Express
// json parsing would mangle the body and break every signature.
// ---------------------------------------------------------------------------

/** Verify a webhook payload. Throws on a bad/missing signature or secret. */
export function verifyWebhookEvent(rawBody: Buffer | string, signature: string | null): Stripe.Event {
  const client = getStripeClient();
  if (!client) notConfigured();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Stripe webhook secret is not configured (STRIPE_WEBHOOK_SECRET)",
    });
  }
  if (!signature) throw new Error("Missing stripe-signature header");
  return client.webhooks.constructEvent(rawBody, signature, secret);
}

export type WebhookApplyResult = { applied: boolean; reason: string };

async function completeStripePayment(
  businessId: number,
  paymentId: number,
  opts: { paymentIntentId?: string | null; chargeId?: string | null },
): Promise<void> {
  const payment = await db.getPaymentById(businessId, paymentId);
  if (!payment) return;
  if (payment.status === "completed") return; // already applied — idempotent
  await db.updatePayment(businessId, paymentId, {
    status: "completed",
    processedAt: new Date(),
    ...(opts.paymentIntentId ? { stripePaymentIntentId: opts.paymentIntentId } : {}),
    ...(opts.chargeId ? { stripeChargeId: opts.chargeId } : {}),
  });
  await recomputeInvoicePaidAmount(businessId, payment.invoiceId);
}

/**
 * Apply one verified Stripe event. Idempotent: the event id is recorded
 * BEFORE applying, and a replay returns {applied:false, reason:"duplicate"}
 * without touching any row. Unknown event types are recorded but ignored.
 */
export async function applyStripeEvent(event: Stripe.Event): Promise<WebhookApplyResult> {
  if (!event.id) return { applied: false, reason: "event has no id" };
  const firstSeen = await db.recordStripeWebhookEvent(event.id, event.type);
  if (!firstSeen) return { applied: false, reason: "duplicate event — already processed" };

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : null;
      let payment = session.id ? await db.getPaymentByStripeSessionId(session.id) : undefined;
      if (!payment && session.metadata?.paymentId) {
        payment = await db.getPaymentByIdForWebhook(Number(session.metadata.paymentId));
      }
      if (payment) {
        await completeStripePayment(payment.businessId, payment.id, { paymentIntentId });
        return { applied: true, reason: "checkout.session.completed" };
      }
      // Safety net: a session we never created a row for (e.g. a payment
      // link). Rebuild the payment from the session itself — never from a
      // form submit or a redirect.
      const invoiceId = Number(session.metadata?.invoiceId ?? 0);
      const invoice = invoiceId ? await db.getInvoiceByIdForWebhook(invoiceId) : undefined;
      if (!invoice || !session.amount_total) {
        return { applied: false, reason: "checkout session has no matching payment or invoice" };
      }
      const paymentId = await db.createPayment({
        businessId: invoice.businessId,
        invoiceId: invoice.id,
        clientId: invoice.clientId,
        amount: (session.amount_total / 100).toFixed(2),
        method: "credit_card",
        status: "completed",
        source: "stripe",
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: paymentIntentId ?? undefined,
        processedAt: new Date(),
        notes: "Stripe Checkout payment (created from webhook — no local session row)",
      });
      await recomputeInvoicePaidAmount(invoice.businessId, invoice.id);
      return { applied: true, reason: `checkout.session.completed (payment ${paymentId} created from webhook)` };
    }

    case "payment_intent.succeeded": {
      const pi = event.data.object as Stripe.PaymentIntent;
      let payment = await db.getPaymentByStripePaymentIntentId(pi.id);
      if (!payment && pi.metadata?.paymentId) {
        payment = await db.getPaymentByIdForWebhook(Number(pi.metadata.paymentId));
      }
      if (payment) {
        const chargeId =
          typeof pi.latest_charge === "string" ? pi.latest_charge : (pi.latest_charge?.id ?? null);
        await completeStripePayment(payment.businessId, payment.id, { paymentIntentId: pi.id, chargeId });
        return { applied: true, reason: "payment_intent.succeeded" };
      }
      return { applied: false, reason: "payment_intent.succeeded has no matching payment" };
    }

    case "payment_intent.payment_failed":
    case "checkout.session.async_payment_failed": {
      // A declined/failed card must not corrupt invoice state: the payment
      // is marked failed and the invoice is left exactly as it was.
      const obj = event.data.object as Stripe.PaymentIntent | Stripe.Checkout.Session;
      // A payment_intent event IS the PaymentIntent, so its id is obj.id;
      // only a Checkout Session object carries a payment_intent field.
      // The old code read obj.payment_intent for both, so a declined card
      // never matched its payment row (found by the live smoke test).
      const paymentIntentId =
        event.type === "payment_intent.payment_failed" && "id" in obj
          ? (obj as Stripe.PaymentIntent).id
          : "payment_intent" in obj && typeof obj.payment_intent === "string"
            ? obj.payment_intent
            : null;
      const sessionId = "id" in obj && event.type === "checkout.session.async_payment_failed" ? obj.id : null;
      let payment =
        (paymentIntentId ? await db.getPaymentByStripePaymentIntentId(paymentIntentId) : undefined) ??
        (sessionId ? await db.getPaymentByStripeSessionId(sessionId) : undefined);
      if (!payment && "metadata" in obj && obj.metadata?.paymentId) {
        payment = await db.getPaymentByIdForWebhook(Number(obj.metadata.paymentId));
      }
      if (!payment) return { applied: false, reason: "failed payment has no matching payment row" };
      if (payment.status !== "failed") {
        const failureMessage =
          "last_payment_error" in obj
            ? (obj as Stripe.PaymentIntent).last_payment_error?.message
            : "Payment failed";
        await db.updatePayment(payment.businessId, payment.id, {
          status: "failed",
          notes: `Stripe payment failed: ${failureMessage ?? "card declined"}`,
        });
      }
      return { applied: true, reason: event.type };
    }

    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge;
      let payment = await db.getPaymentByStripeChargeId(charge.id);
      if (!payment && charge.payment_intent) {
        const piId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent.id;
        payment = await db.getPaymentByStripePaymentIntentId(piId);
      }
      if (!payment) return { applied: false, reason: "refunded charge has no matching payment row" };
      if (payment.status !== "refunded") {
        await db.updatePayment(payment.businessId, payment.id, { status: "refunded" });
        await recomputeInvoicePaidAmount(payment.businessId, payment.invoiceId);
      }
      return { applied: true, reason: "charge.refunded" };
    }

    // Phase 8 — billing subscriptions. The webhook is the source of
    // truth for plan/status: a subscription event flips the business
    // row (trialing/active/past_due+grace/cancelled). See server/billing.ts.
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      return applySubscriptionEvent(sub, event.id, event.type);
    }

    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      return applySubscriptionInvoiceEvent(invoice, event.type, event.id);
    }

    default:
      return { applied: false, reason: `unhandled event type: ${event.type}` };
  }
}

/** Express handler for POST /api/stripe/webhook (mounted with express.raw). */
export async function stripeWebhookHandler(req: Request, res: Response): Promise<void> {
  if (!isStripeConfigured() || !process.env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({ error: STRIPE_NOT_CONFIGURED_MESSAGE });
    return;
  }
  const signature = req.headers["stripe-signature"];
  if (typeof signature !== "string") {
    res.status(400).json({ error: "Missing stripe-signature header" });
    return;
  }
  let event: Stripe.Event;
  try {
    event = verifyWebhookEvent(req.body as Buffer, signature);
  } catch {
    res.status(400).json({ error: "Invalid webhook signature" });
    return;
  }
  try {
    const result = await applyStripeEvent(event);
    res.json({ received: true, applied: result.applied, reason: result.reason });
  } catch (err) {
    console.error("[Stripe] webhook apply failed:", err);
    res.status(500).json({ error: "Failed to apply webhook event" });
  }
}

// ---------------------------------------------------------------------------
// Refunds — staff only, full refunds, via the Stripe gateway.
// ---------------------------------------------------------------------------

export async function refundStripePayment(
  businessId: number,
  paymentId: number,
  opts: { gateway?: StripeGateway } = {},
): Promise<{ paymentId: number; refundId: string }> {
  const payment = await db.getPaymentById(businessId, paymentId);
  if (!payment) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Payment not found" });
  }
  if (payment.source !== "stripe") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Only Stripe (gateway) payments can be refunded through Stripe. Manual payments were never charged at the gateway — record the reversal with payments.update instead.",
    });
  }
  if (payment.status === "refunded") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This payment has already been refunded" });
  }
  if (payment.status !== "completed") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Only a completed payment can be refunded (current status: ${payment.status})`,
    });
  }
  const gateway = opts.gateway ?? realGateway();
  const refundParams: Stripe.RefundCreateParams = payment.stripePaymentIntentId
    ? { payment_intent: payment.stripePaymentIntentId }
    : payment.stripeChargeId
      ? { charge: payment.stripeChargeId }
      : (() => {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This Stripe payment has no payment intent or charge id to refund against",
          });
        })();
  const refund = await gateway.createRefund(refundParams);
  await db.updatePayment(businessId, paymentId, {
    status: "refunded",
    notes: `${payment.notes ?? ""}\nRefunded via Stripe (refund ${refund.id}).`.trim(),
  });
  await recomputeInvoicePaidAmount(businessId, payment.invoiceId);
  return { paymentId, refundId: refund.id };
}
