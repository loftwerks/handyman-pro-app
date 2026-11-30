/**
 * Phase 8 — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase8.ts deliberately: that file imports the tRPC
 * HTTP adapter, which pulls the expo / react-native chain that vitest
 * cannot load (no `@/` alias in the vitest run). These helpers are
 * imported by both the screens (via lib/phase8.ts, which re-exports
 * them) and the unit tests (tests/phase8-app.test.ts, directly).
 *
 * CONTRACT NOTE (2026-11-30): the tenant-isolation backend (worker A)
 * has landed — `tenancy.*`, `businesses.*`, `team.*` shapes below are
 * taken from the LANDED server/tenancyRouter.ts, not the design note.
 * The billing (`billing.*`) and platform (`platform.*`) routers have
 * NOT landed yet (no commits from the billing worker as of this slice),
 * so the billing/platform shapes here are the DESIGN-NOTE contract
 * (phase8-design.md §4/§5) with tolerant normalisers that read the
 * common field spellings — when the billing worker lands, check its
 * procedure names/shapes first and tighten these to what it landed.
 */

// ---------------------------------------------------------------------------
// Business slugs / public booking
// ---------------------------------------------------------------------------

/** Slug of the seeded demo business ("HandyPro Demo Co."). */
export const DEMO_BUSINESS_SLUG = "handypro-demo-co";

/** Slug of the second seeded demo business ("Harbor City Handyman"). */
export const DEMO_BUSINESS_2_SLUG = "harbor-city-handyman";

/** URL-safe lowercase slug, as the server's slugify produces. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidBusinessSlug(value: string | null | undefined): boolean {
  return typeof value === "string" && SLUG_RE.test(value);
}

/**
 * Public booking URL for a business. The slug is REQUIRED — there is
 * no fallback business: a booking link without a slug is not a booking
 * link (the API call must never silently book into the demo business).
 */
export function bookingUrlForSlug(slug: string): string {
  return `/book/${slug}`;
}

/** Invite-accept URL for a team invitation token (public route). */
export function inviteUrlForToken(token: string): string {
  return `/invite?token=${token}`;
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

export type StaffRole = "owner" | "admin" | "office" | "technician";
export type AnyRole = StaffRole | "user" | "customer" | "platform_admin";

export const TEAM_ROLES: StaffRole[] = ["owner", "admin", "office", "technician"];

export function roleLabel(role: string | null | undefined): string {
  switch (role) {
    case "owner":
      return "Owner";
    case "admin":
      return "Admin";
    case "office":
      return "Office staff";
    case "technician":
      return "Technician";
    case "user":
      return "Staff";
    case "customer":
      return "Customer";
    case "platform_admin":
      return "Platform admin";
    default:
      return role ? String(role) : "Unknown";
  }
}

/** Owner or admin — the backend's isBusinessAdmin() equivalent. */
export function isBusinessAdmin(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function isPlatformAdmin(role: string | null | undefined): boolean {
  return role === "platform_admin";
}

// ---------------------------------------------------------------------------
// Plans (design §4 — contract until the billing router lands)
// ---------------------------------------------------------------------------

export type PlanId = "trial" | "starter" | "pro";

export interface PlanMeta {
  id: PlanId;
  name: string;
  /** Monthly price in whole dollars; null while trialling. */
  priceMonthly: number | null;
  /** Null = unlimited. */
  technicianLimit: number | null;
  /** Null = unlimited. */
  clientLimit: number | null;
  description: string;
}

export const PLANS: PlanMeta[] = [
  {
    id: "trial",
    name: "Trial",
    priceMonthly: null,
    technicianLimit: 3,
    clientLimit: 100,
    description: "14 days, Starter limits. No card required.",
  },
  {
    id: "starter",
    name: "Starter",
    priceMonthly: 49,
    technicianLimit: 3,
    clientLimit: 100,
    description: "For small crews getting started.",
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthly: 99,
    technicianLimit: null,
    clientLimit: null,
    description: "Unlimited technicians and clients.",
  },
];

export function planMeta(id: string | null | undefined): PlanMeta | null {
  return PLANS.find((p) => p.id === id) ?? null;
}

export function isPlanId(value: string | null | undefined): value is PlanId {
  return value === "trial" || value === "starter" || value === "pro";
}

export function formatLimit(limit: number | null | undefined): string {
  if (limit === null || limit === undefined) return "Unlimited";
  return String(limit);
}

export function formatPlanPrice(plan: PlanMeta): string {
  if (plan.priceMonthly === null) return "Free trial";
  return `$${plan.priceMonthly}/mo`;
}

// ---------------------------------------------------------------------------
// Business status / trial / grace
// ---------------------------------------------------------------------------

export type BusinessStatus = "trialing" | "active" | "past_due" | "suspended" | "cancelled";

export function businessStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "trialing":
      return "Trial";
    case "active":
      return "Active";
    case "past_due":
      return "Past due";
    case "suspended":
      return "Suspended";
    case "cancelled":
      return "Cancelled";
    default:
      return status ? String(status) : "Unknown";
  }
}

/**
 * Whole days from `now` until `isoDate` (negative when past, null when
 * no date). Pure date math — callers pass real Dates/ISO strings.
 */
export function daysUntil(isoDate: string | Date | null | undefined, now: Date = new Date()): number | null {
  if (!isoDate) return null;
  const target = isoDate instanceof Date ? isoDate : new Date(isoDate);
  if (Number.isNaN(target.getTime())) return null;
  return Math.floor((target.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
}

/** True while a past-due business may still use the product. */
export function isWithinGrace(graceEndsAt: string | Date | null | undefined, now: Date = new Date()): boolean {
  if (!graceEndsAt) return false;
  const end = graceEndsAt instanceof Date ? graceEndsAt : new Date(graceEndsAt);
  return !Number.isNaN(end.getTime()) && end.getTime() > now.getTime();
}

// ---------------------------------------------------------------------------
// Timezones
// ---------------------------------------------------------------------------

export const TIMEZONE_OPTIONS = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "UTC",
] as const;

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

export type OnboardingKey = "profile" | "categories" | "priceBook" | "teamInvited" | "firstClient" | "firstBooking";

export interface OnboardingStepMeta {
  key: OnboardingKey;
  title: string;
  subtitle: string;
}

export const ONBOARDING_STEPS: OnboardingStepMeta[] = [
  { key: "profile", title: "Business profile", subtitle: "Name, contact details and timezone" },
  { key: "categories", title: "Service categories", subtitle: "At least one active service category" },
  { key: "priceBook", title: "Price book", subtitle: "Add your first priced item" },
  { key: "teamInvited", title: "Invite your team", subtitle: "Invite at least one team member" },
  { key: "firstClient", title: "First client", subtitle: "Add your first client" },
  { key: "firstBooking", title: "First booking", subtitle: "Take your first booking or job request" },
];

/** In-app route for an onboarding step; the booking step needs the slug. */
export function onboardingStepRoute(key: OnboardingKey, businessSlug: string | null | undefined): string {
  switch (key) {
    case "profile":
      return "/settings/business-profile";
    case "categories":
      return "/settings/categories";
    case "priceBook":
      return "/price-book";
    case "teamInvited":
      return "/settings/team";
    case "firstClient":
      return "/clients/new";
    case "firstBooking":
      return businessSlug ? bookingUrlForSlug(businessSlug) : "/leads";
  }
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

/** One-line human summary of an audit-log details payload. */
export function formatAuditDetails(details: unknown): string {
  if (details === null || details === undefined) return "";
  if (typeof details === "string") return details;
  if (typeof details === "object") {
    try {
      const entries = Object.entries(details as Record<string, unknown>)
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
      return entries.join(" · ");
    } catch {
      return "";
    }
  }
  return String(details);
}

// ---------------------------------------------------------------------------
// tRPC envelope parsing (billing/platform contract bridge — lib/phase8.ts)
// ---------------------------------------------------------------------------

export type TrpcEnvelopeResult =
  | { ok: true; data: unknown }
  | { ok: false; code: string | null; message: string };

/**
 * Parse a NON-BATCH tRPC v11 HTTP envelope
 * (`{"result":{"data":{...}}}` or `{"error":{...}}`). The `data` payload
 * is superjson-serialised (`{json, meta?}`) — callers deserialise it
 * with superjson; this function only unwraps the envelope.
 */
export function parseTrpcEnvelope(payload: unknown): TrpcEnvelopeResult {
  if (payload === null || typeof payload !== "object") {
    return { ok: false, code: null, message: "Empty response from server" };
  }
  const root = payload as Record<string, unknown>;
  if (root["error"] !== null && typeof root["error"] === "object") {
    const err = root["error"] as Record<string, unknown>;
    const data = (err["data"] ?? {}) as Record<string, unknown>;
    return {
      ok: false,
      code: typeof data["code"] === "string" ? data["code"] : null,
      message: typeof err["message"] === "string" ? err["message"] : "Request failed",
    };
  }
  const result = root["result"];
  if (result !== null && typeof result === "object") {
    const data = (result as Record<string, unknown>)["data"];
    return { ok: true, data: data ?? null };
  }
  return { ok: false, code: null, message: "Unexpected response from server" };
}

/** True when a contract-bridge error means "procedure not on the server". */
export function isContractUnavailable(code: string | null, message: string): boolean {
  return (
    code === "NOT_FOUND" ||
    /no procedure|unknown procedure|not found|not implemented/i.test(message)
  );
}

// ---------------------------------------------------------------------------
// Billing contract normalisers (design §4 — tolerant until the router lands)
// ---------------------------------------------------------------------------

export interface BillingPlanInfo {
  id: PlanId;
  name: string;
  priceMonthly: number | null;
  technicianLimit: number | null;
  clientLimit: number | null;
  current: boolean;
}

export interface SubscriptionStatusInfo {
  plan: PlanId | null;
  status: BusinessStatus | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

function readString(raw: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

function readNumber(raw: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function readDateString(raw: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = raw[key];
    if (value instanceof Date) return value.toISOString();
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

function readLimit(raw: Record<string, unknown>, keys: string[]): number | null {
  // Unlimited may be encoded as null, -1, or Infinity.
  for (const key of keys) {
    const value = raw[key];
    if (value === null || value === -1) return null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * Normalise one plan row from `billing.plans`. Accepts the design
 * contract shape (`{plan, name, priceMonthly, limits:{technicians,
 * clients}}`) and flat variants (`{id, price, technicianLimit,
 * clientLimit}`). Unknown shapes return null — never invent a plan.
 */
export function normalizeBillingPlan(raw: unknown, currentPlan: string | null): BillingPlanInfo | null {
  if (raw === null || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const idRaw = readString(row, ["id", "plan", "code"]);
  if (!isPlanId(idRaw)) return null;
  const meta = planMeta(idRaw);
  const limits = (row["limits"] ?? {}) as Record<string, unknown>;
  const priceCents = readNumber(row, ["priceCents", "price_monthly_cents"]);
  const priceMonthly =
    readNumber(row, ["priceMonthly", "price", "monthlyPrice"]) ??
    (priceCents !== null ? priceCents / 100 : null) ??
    meta?.priceMonthly ??
    null;
  return {
    id: idRaw,
    name: readString(row, ["name"]) ?? meta?.name ?? idRaw,
    priceMonthly,
    technicianLimit:
      readLimit(limits, ["technicians", "technicianLimit", "maxTechnicians"]) ??
      readLimit(row, ["technicianLimit", "maxTechnicians"]) ??
      meta?.technicianLimit ??
      null,
    clientLimit:
      readLimit(limits, ["clients", "clientLimit", "maxClients"]) ??
      readLimit(row, ["clientLimit", "maxClients"]) ??
      meta?.clientLimit ??
      null,
    current: currentPlan === idRaw,
  };
}

/** Normalise `billing.plans` output — array of plans, or {plans, currentPlan}. */
export function normalizeBillingPlans(raw: unknown): { plans: BillingPlanInfo[]; currentPlan: PlanId | null } {
  const rows: unknown[] = Array.isArray(raw)
    ? raw
    : raw !== null && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>)["plans"])
      ? ((raw as Record<string, unknown>)["plans"] as unknown[])
      : [];
  let currentPlan: PlanId | null = null;
  if (raw !== null && typeof raw === "object") {
    const current = readString(raw as Record<string, unknown>, ["currentPlan", "current", "plan"]);
    if (isPlanId(current)) currentPlan = current;
  }
  const plans = rows
    .map((row) => normalizeBillingPlan(row, currentPlan))
    .filter((p): p is BillingPlanInfo => p !== null);
  // A plan row may itself carry current:true.
  if (!currentPlan) {
    const flagged = rows.find(
      (row) => row !== null && typeof row === "object" && (row as Record<string, unknown>)["current"] === true,
    );
    if (flagged) {
      const id = readString(flagged as Record<string, unknown>, ["id", "plan", "code"]);
      if (isPlanId(id)) currentPlan = id;
    }
  }
  return { plans, currentPlan };
}

/** Normalise `billing.subscriptionStatus` output (tolerant field names). */
export function normalizeSubscriptionStatus(raw: unknown): SubscriptionStatusInfo | null {
  if (raw === null || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const planRaw = readString(row, ["plan", "planId", "currentPlan"]);
  const statusRaw = readString(row, ["status", "businessStatus"]);
  const status: BusinessStatus | null =
    statusRaw === "trialing" || statusRaw === "active" || statusRaw === "past_due" || statusRaw === "suspended" || statusRaw === "cancelled"
      ? statusRaw
      : null;
  return {
    plan: isPlanId(planRaw) ? planRaw : null,
    status,
    trialEndsAt: readDateString(row, ["trialEndsAt", "trialEnd", "trial_ends_at"]),
    graceEndsAt: readDateString(row, ["graceEndsAt", "graceEnd", "grace_ends_at"]),
    currentPeriodEnd: readDateString(row, ["currentPeriodEnd", "periodEnd", "current_period_end"]),
    cancelAtPeriodEnd: row["cancelAtPeriodEnd"] === true || row["cancel_at_period_end"] === true,
    stripeCustomerId: readString(row, ["stripeCustomerId"]),
    stripeSubscriptionId: readString(row, ["stripeSubscriptionId"]),
  };
}

// ---------------------------------------------------------------------------
// Platform contract normalisers (design §5 — tolerant until the router lands)
// ---------------------------------------------------------------------------

export interface PlatformBusinessInfo {
  id: number;
  name: string;
  slug: string;
  plan: PlanId | null;
  status: BusinessStatus | null;
  trialEndsAt: string | null;
  createdAt: string | null;
  userCount: number | null;
  clientCount: number | null;
  jobCount: number | null;
}

/** Normalise one row from `platform.businesses` (counts only, no PII). */
export function normalizePlatformBusiness(raw: unknown): PlatformBusinessInfo | null {
  if (raw === null || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const id = readNumber(row, ["id", "businessId"]);
  const name = readString(row, ["name"]);
  if (id === null || !name) return null;
  const counts = (row["counts"] ?? {}) as Record<string, unknown>;
  const planRaw = readString(row, ["plan"]);
  const statusRaw = readString(row, ["status"]);
  return {
    id,
    name,
    slug: readString(row, ["slug"]) ?? "",
    plan: isPlanId(planRaw) ? planRaw : null,
    status:
      statusRaw === "trialing" || statusRaw === "active" || statusRaw === "past_due" || statusRaw === "suspended" || statusRaw === "cancelled"
        ? statusRaw
        : null,
    trialEndsAt: readDateString(row, ["trialEndsAt"]),
    createdAt: readDateString(row, ["createdAt"]),
    userCount: readNumber(counts, ["users", "userCount"]) ?? readNumber(row, ["userCount", "users"]),
    clientCount: readNumber(counts, ["clients", "clientCount"]) ?? readNumber(row, ["clientCount", "clients"]),
    jobCount: readNumber(counts, ["jobs", "jobCount", "requests"]) ?? readNumber(row, ["jobCount", "jobs"]),
  };
}
