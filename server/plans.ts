/**
 * Phase 8 — billing plans (code constants, TEST mode only).
 *
 * - `trial`: 14 days, Starter limits (3 technicians, 100 clients).
 * - `starter`: $49/mo — 3 technicians, 100 clients.
 * - `pro`: $99/mo — unlimited technicians and clients.
 *
 * Limits are enforced in `technicians.create` and `clients.create`
 * (see server/billing.ts `assertWithinPlanLimits`). No other limits
 * exist in Phase 8. Stripe prices are created on demand per plan,
 * idempotent by `lookup_key` (see `ensureStripePrice`).
 */
export type PlanId = "trial" | "starter" | "pro";

export interface PlanLimits {
  /** Max technicians, or null for unlimited. */
  technicians: number | null;
  /** Max clients, or null for unlimited. */
  clients: number | null;
}

export interface PlanDef {
  id: PlanId;
  name: string;
  /** Monthly price in USD, or null when the plan is not purchasable. */
  priceUsdPerMonth: number | null;
  /** Trial days granted when the plan is first chosen via Checkout. */
  trialDays: number;
  limits: PlanLimits;
  /** Stripe price lookup_key, or null when the plan has no Stripe price. */
  stripeLookupKey: string | null;
  description: string;
}

/** Days of grace after a failed payment before access is cut off. */
export const GRACE_DAYS = 7;

/** Days in the signup trial (businesses.trialEndsAt = signup + 14d). */
export const TRIAL_DAYS = 14;

export const PLANS: Record<PlanId, PlanDef> = {
  trial: {
    id: "trial",
    name: "Trial",
    priceUsdPerMonth: null,
    trialDays: TRIAL_DAYS,
    limits: { technicians: 3, clients: 100 },
    stripeLookupKey: null,
    description:
      "14-day trial with Starter limits (3 technicians, 100 clients).",
  },
  starter: {
    id: "starter",
    name: "Starter",
    priceUsdPerMonth: 49,
    trialDays: 0,
    limits: { technicians: 3, clients: 100 },
    stripeLookupKey: "handypro_starter_monthly",
    description: "$49/mo — up to 3 technicians and 100 clients.",
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceUsdPerMonth: 99,
    trialDays: 0,
    limits: { technicians: null, clients: null },
    stripeLookupKey: "handypro_pro_monthly",
    description: "$99/mo — unlimited technicians and clients.",
  },
};

/** All plans in display order. */
export const PLAN_LIST: PlanDef[] = [PLANS.trial, PLANS.starter, PLANS.pro];

/** Purchasable plans (the ones `billing.createCheckoutSession` accepts). */
export const PURCHASABLE_PLANS: PlanId[] = ["starter", "pro"];

export function isPlanId(value: unknown): value is PlanId {
  return value === "trial" || value === "starter" || value === "pro";
}

/** Resolve a plan from a Stripe price lookup_key (or null when unknown). */
export function planFromLookupKey(
  lookupKey: string | null | undefined,
): PlanId | null {
  if (!lookupKey) return null;
  for (const plan of PLAN_LIST) {
    if (plan.stripeLookupKey === lookupKey) return plan.id;
  }
  return null;
}

/** Human-readable limit error, naming the limit and the plan. */
export function planLimitMessage(
  kind: "technicians" | "clients",
  limit: number,
  plan: PlanId,
): string {
  const planName =
    plan === "trial" ? "Trial (Starter limits)" : PLANS[plan].name;
  const noun = kind === "technicians" ? "technicians" : "clients";
  return (
    `Plan limit reached: the ${planName} plan allows up to ${limit} ${noun}. ` +
    `Upgrade to Pro for unlimited ${noun}.`
  );
}
