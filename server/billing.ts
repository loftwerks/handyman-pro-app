/**
 * Phase 8 — billing (Stripe subscriptions, TEST mode only).
 *
 * Plans live in server/plans.ts. This module owns:
 * - plan-limit enforcement (`assertWithinPlanLimits`, used by
 *   `technicians.create` / `clients.create`);
 * - Stripe price/product creation on demand, idempotent by lookup_key;
 * - subscription Checkout sessions (subscription mode; a 14-day Stripe
 *   trial when the business chooses its first paid plan);
 * - cancel-at-period-end;
 * - applying subscription / invoice webhook events to the business row
 *   (called from server/stripe.ts `applyStripeEvent`).
 *
 * The Stripe client is passed in by callers (from server/stripe.ts
 * `getStripeClient`) so this module never imports stripe.ts — stripe.ts
 * imports this module for the webhook handlers, and an import cycle
 * would break both.
 *
 * No live-mode keys: every Stripe call here runs against the TEST key
 * the server holds in process env (acct_1G34lOKJjlHCaBsH, livemode
 * false). Never pass a live key.
 */
import type Stripe from "stripe";
import { TRPCError } from "@trpc/server";
import * as db from "./db";
import type { Business } from "../drizzle/schema";
import {
  GRACE_DAYS,
  PLANS,
  TRIAL_DAYS,
  isPlanId,
  planFromLookupKey,
  planLimitMessage,
  type PlanId,
} from "./plans";

export type BillingApplyResult = { applied: boolean; reason: string };

/**
 * Stripe SDK 23 removed `current_period_end` from the Subscription
 * object itself — it now lives on the subscription item.
 */
export function subscriptionPeriodEnd(sub: Stripe.Subscription): Date | null {
  const itemEnd = sub.items?.data?.[0]?.current_period_end;
  if (typeof itemEnd === "number" && itemEnd > 0)
    return new Date(itemEnd * 1000);
  const legacy = (sub as unknown as { current_period_end?: number })
    .current_period_end;
  if (typeof legacy === "number" && legacy > 0) return new Date(legacy * 1000);
  return null;
}

/**
 * Stripe SDK 23 moved the invoice -> subscription link to
 * `parent.subscription_details.subscription`. Older payloads carried a
 * top-level `subscription` field — accept both.
 */
export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const fromParent = invoice.parent?.subscription_details?.subscription;
  if (typeof fromParent === "string") return fromParent;
  if (fromParent && typeof fromParent === "object") return fromParent.id;
  const legacy = (
    invoice as unknown as { subscription?: string | Stripe.Subscription }
  ).subscription;
  if (typeof legacy === "string") return legacy;
  if (legacy && typeof legacy === "object") return legacy.id;
  return null;
}

function hasBillingLookups(): boolean {
  try {
    return (
      typeof (db as { getBusinessById?: unknown }).getBusinessById ===
        "function" &&
      typeof (db as { getBusinessCounts?: unknown }).getBusinessCounts ===
        "function"
    );
  } catch {
    return false;
  }
}

/**
 * Enforce the plan's technician / client limit. Throws FORBIDDEN naming
 * the limit and the plan. Unlimited (pro) never throws. A missing
 * business is not an error here (the caller already 404s it).
 *
 * Guarded like trpc.ts `hasBusinessLookup()`: unit tests that mock the
 * db module with a partial factory skip enforcement; the live path
 * always enforces it.
 */
export async function assertWithinPlanLimits(
  businessId: number,
  kind: "technicians" | "clients",
): Promise<void> {
  if (!hasBillingLookups()) return;
  const business = await db.getBusinessById(businessId);
  if (!business) return;
  const limit = PLANS[business.plan].limits[kind];
  if (limit == null) return; // unlimited
  const counts = await db.getBusinessCounts(businessId);
  if (counts[kind] >= limit) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: planLimitMessage(kind, limit, business.plan),
    });
  }
}

// ---------------------------------------------------------------------------
// Stripe prices / products (on demand, idempotent by lookup_key)
// ---------------------------------------------------------------------------

export async function ensureStripePrice(
  client: Stripe,
  planId: "starter" | "pro",
): Promise<Stripe.Price> {
  const def = PLANS[planId];
  const lookupKey = def.stripeLookupKey;
  if (!lookupKey) throw new Error(`Plan ${planId} has no Stripe price`);
  const existing = await client.prices.list({
    lookup_keys: [lookupKey],
    active: true,
    limit: 1,
  });
  if (existing.data.length > 0) return existing.data[0];
  const product = await client.products.create({
    name: `HandyPro ${def.name}`,
    description: def.description,
    metadata: { plan: planId, app: "handypro" },
  });
  return client.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: (def.priceUsdPerMonth ?? 0) * 100,
    recurring: { interval: "month" },
    lookup_key: lookupKey,
    metadata: { plan: planId, app: "handypro" },
  });
}

// ---------------------------------------------------------------------------
// Subscription Checkout
// ---------------------------------------------------------------------------

export async function createSubscriptionCheckoutSession(
  client: Stripe,
  business: Business,
  planId: "starter" | "pro",
  opts: { baseUrl: string },
): Promise<{ sessionId: string; url: string; plan: PlanId }> {
  if (business.stripeSubscriptionId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        `This business already has a Stripe subscription (${business.stripeSubscriptionId}). ` +
        `Cancel it first (billing.cancelSubscription) before choosing a new plan.`,
    });
  }
  let customerId = business.stripeCustomerId;
  if (!customerId) {
    const settings = await db
      .getBusinessSettings(business.id)
      .catch(() => null);
    const customer = await client.customers.create({
      name: business.name,
      email: settings?.email ?? undefined,
      metadata: { businessId: String(business.id), app: "handypro" },
    });
    customerId = customer.id;
    await db.updateBusiness(business.id, { stripeCustomerId: customerId });
  }
  const price = await ensureStripePrice(client, planId);
  // First paid plan ever chosen: mirror the signup trial on the Stripe
  // subscription (14 days). A business that already had a subscription
  // (stripeSubscriptionId set, even if cancelled) never gets a second
  // trial — the checkout above already rejects that case.
  const firstPaidPlan = business.plan === "trial";
  const session = await client.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: price.id, quantity: 1 }],
    subscription_data: {
      metadata: {
        businessId: String(business.id),
        plan: planId,
        app: "handypro",
      },
      ...(firstPaidPlan ? { trial_period_days: TRIAL_DAYS } : {}),
    },
    metadata: {
      businessId: String(business.id),
      plan: planId,
      kind: "subscription",
    },
    success_url: `${opts.baseUrl}/settings/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${opts.baseUrl}/settings/billing?checkout=cancelled`,
  });
  if (!session.url) {
    throw new Error("Stripe returned a Checkout Session without a URL");
  }
  return { sessionId: session.id, url: session.url, plan: planId };
}

// ---------------------------------------------------------------------------
// Cancel at period end + status view
// ---------------------------------------------------------------------------

export async function cancelStripeSubscriptionAtPeriodEnd(
  client: Stripe,
  business: Business,
  opts: { actorUserId?: number | null } = {},
): Promise<{
  subscriptionId: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
}> {
  if (!business.stripeSubscriptionId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This business has no Stripe subscription to cancel.",
    });
  }
  const sub = await client.subscriptions.retrieve(
    business.stripeSubscriptionId,
  );
  if (sub.status === "canceled") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This subscription is already cancelled.",
    });
  }
  if (!sub.cancel_at_period_end) {
    await client.subscriptions.update(sub.id, { cancel_at_period_end: true });
  }
  await db.logAudit({
    businessId: business.id,
    actorUserId: opts.actorUserId ?? null,
    action: "billing.subscription.cancel_requested",
    entityType: "business",
    entityId: business.id,
    details: { subscriptionId: sub.id, cancelAtPeriodEnd: true },
  });
  return {
    subscriptionId: sub.id,
    cancelAtPeriodEnd: true,
    currentPeriodEnd: subscriptionPeriodEnd(sub),
  };
}

export async function subscriptionStatusView(
  client: Stripe | null,
  business: Business,
): Promise<{
  plan: PlanId;
  status: Business["status"];
  trialEndsAt: Date | null;
  graceEndsAt: Date | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean | null;
  currentPeriodEnd: Date | null;
}> {
  const base = {
    plan: business.plan,
    status: business.status,
    trialEndsAt: business.trialEndsAt,
    graceEndsAt: business.graceEndsAt,
    stripeCustomerId: business.stripeCustomerId,
    stripeSubscriptionId: business.stripeSubscriptionId,
    cancelAtPeriodEnd: null as boolean | null,
    currentPeriodEnd: null as Date | null,
  };
  if (!client || !business.stripeSubscriptionId) return base;
  try {
    const sub = await client.subscriptions.retrieve(
      business.stripeSubscriptionId,
    );
    return {
      ...base,
      cancelAtPeriodEnd: sub.cancel_at_period_end,
      currentPeriodEnd: subscriptionPeriodEnd(sub),
    };
  } catch {
    // Stripe unreachable or the subscription is gone: report the stored
    // state rather than failing the status read.
    return base;
  }
}

// ---------------------------------------------------------------------------
// Webhook application — subscription + invoice events
// ---------------------------------------------------------------------------

type SubscriptionStatusPatch = {
  status: Business["status"] | null;
  graceEndsAt: Date | null | undefined;
};

/** Map a Stripe subscription status onto the business access rule. */
function stripeStatusToBusiness(
  sub: Stripe.Subscription,
): SubscriptionStatusPatch {
  switch (sub.status) {
    case "trialing":
      return { status: "trialing", graceEndsAt: null };
    case "active":
      return { status: "active", graceEndsAt: null };
    case "past_due":
    case "unpaid":
    case "incomplete":
    case "incomplete_expired":
      // Failed payment: past due, but access continues for GRACE_DAYS.
      return {
        status: "past_due",
        graceEndsAt: new Date(Date.now() + GRACE_DAYS * 24 * 60 * 60 * 1000),
      };
    case "canceled":
      return { status: "cancelled", graceEndsAt: null };
    default:
      return { status: null, graceEndsAt: undefined };
  }
}

async function resolveBusinessForSubscription(
  sub: Stripe.Subscription,
): Promise<Business | null> {
  const metaBusinessId = sub.metadata?.businessId
    ? Number(sub.metadata.businessId)
    : NaN;
  if (Number.isFinite(metaBusinessId) && metaBusinessId > 0) {
    const byMeta = await db.getBusinessById(metaBusinessId);
    if (byMeta) return byMeta;
  }
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
  if (customerId) {
    const byCustomer = await db.getBusinessByStripeCustomerId(customerId);
    if (byCustomer) return byCustomer;
  }
  return db.getBusinessByStripeSubscriptionId(sub.id);
}

/**
 * Apply customer.subscription.created/updated/deleted. Resolves the
 * business from subscription metadata, then the Stripe customer id,
 * then the stored subscription id. Updates plan (metadata first, then
 * the price lookup_key), status, trial/grace dates and the Stripe ids.
 */
export async function applySubscriptionEvent(
  sub: Stripe.Subscription,
  eventId: string,
  eventType: string,
): Promise<BillingApplyResult> {
  const business = await resolveBusinessForSubscription(sub);
  if (!business) {
    return {
      applied: false,
      reason: "subscription event has no matching business",
    };
  }
  const price = sub.items?.data?.[0]?.price;
  const metaPlan = sub.metadata?.plan;
  const plan: PlanId =
    (isPlanId(metaPlan) ? metaPlan : null) ??
    planFromLookupKey(price?.lookup_key ?? null) ??
    business.plan;
  const { status, graceEndsAt } = stripeStatusToBusiness(sub);
  const patch: Partial<Business> & {
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    stripePriceId?: string | null;
  } = {
    plan,
    stripeCustomerId:
      typeof sub.customer === "string"
        ? sub.customer
        : (sub.customer?.id ?? business.stripeCustomerId),
    stripeSubscriptionId: sub.id,
    stripePriceId: price?.id ?? business.stripePriceId,
  };
  if (status) patch.status = status;
  if (graceEndsAt !== undefined) patch.graceEndsAt = graceEndsAt;
  if (typeof sub.trial_end === "number" && sub.trial_end > 0) {
    patch.trialEndsAt = new Date(sub.trial_end * 1000);
  }
  await db.updateBusiness(business.id, patch);
  await db.setStripeWebhookEventBusinessId(eventId, business.id);
  await db.logAudit({
    businessId: business.id,
    actorUserId: null,
    action: `billing.subscription.${eventType.endsWith(".deleted") ? "deleted" : eventType.endsWith(".created") ? "created" : "updated"}`,
    entityType: "business",
    entityId: business.id,
    details: { subscriptionId: sub.id, stripeStatus: sub.status, plan },
  });
  return { applied: true, reason: eventType };
}

async function resolveBusinessForInvoice(
  invoice: Stripe.Invoice,
): Promise<Business | null> {
  const customerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : invoice.customer?.id;
  if (customerId) {
    const byCustomer = await db.getBusinessByStripeCustomerId(customerId);
    if (byCustomer) return byCustomer;
  }
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (subscriptionId) {
    return db.getBusinessByStripeSubscriptionId(subscriptionId);
  }
  return null;
}

/**
 * Apply invoice.paid / invoice.payment_failed for subscription
 * invoices. A paid invoice flips a trialing/past-due business to
 * active and clears grace; a failed invoice flips it to past_due with
 * a 7-day grace window (access continues during grace). Non-subscription
 * invoices are ignored — they are not billing events for a business.
 */
export async function applySubscriptionInvoiceEvent(
  invoice: Stripe.Invoice,
  eventType: "invoice.paid" | "invoice.payment_failed",
  eventId: string,
): Promise<BillingApplyResult> {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) {
    return { applied: false, reason: "invoice is not a subscription invoice" };
  }
  const business = await resolveBusinessForInvoice(invoice);
  if (!business) {
    return { applied: false, reason: "invoice event has no matching business" };
  }
  await db.setStripeWebhookEventBusinessId(eventId, business.id);
  if (eventType === "invoice.paid") {
    if (business.status === "trialing" || business.status === "past_due") {
      await db.updateBusiness(business.id, {
        status: "active",
        graceEndsAt: null,
      });
    }
    await db.logAudit({
      businessId: business.id,
      actorUserId: null,
      action: "billing.invoice.paid",
      entityType: "business",
      entityId: business.id,
      details: {
        invoiceId: invoice.id,
        subscriptionId,
        amountPaid: (invoice.amount_paid ?? 0) / 100,
      },
    });
    return { applied: true, reason: "invoice.paid" };
  }
  // invoice.payment_failed — never resurrect a cancelled/suspended business.
  if (
    business.status === "trialing" ||
    business.status === "active" ||
    business.status === "past_due"
  ) {
    await db.updateBusiness(business.id, {
      status: "past_due",
      graceEndsAt: new Date(Date.now() + GRACE_DAYS * 24 * 60 * 60 * 1000),
    });
  }
  await db.logAudit({
    businessId: business.id,
    actorUserId: null,
    action: "billing.invoice.payment_failed",
    entityType: "business",
    entityId: business.id,
    details: { invoiceId: invoice.id, subscriptionId },
  });
  return { applied: true, reason: "invoice.payment_failed" };
}
