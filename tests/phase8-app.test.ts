/**
 * Phase 8 (app) — pure helpers in lib/phase8-utils.ts: business slugs,
 * roles, plans, trial/grace math, onboarding steps, audit formatting,
 * tRPC envelope parsing, and the billing/platform contract normalisers.
 * No DB, no network — deterministic.
 */
import { describe, it, expect } from "vitest";
import {
  DEMO_BUSINESS_SLUG,
  isValidBusinessSlug,
  bookingUrlForSlug,
  inviteUrlForToken,
  roleLabel,
  isBusinessAdmin,
  isPlatformAdmin,
  PLANS,
  planMeta,
  isPlanId,
  formatLimit,
  formatPlanPrice,
  businessStatusLabel,
  daysUntil,
  isWithinGrace,
  isValidTimezone,
  TIMEZONE_OPTIONS,
  ONBOARDING_STEPS,
  onboardingStepRoute,
  formatAuditDetails,
  parseTrpcEnvelope,
  isContractUnavailable,
  normalizeBillingPlan,
  normalizeBillingPlans,
  normalizeSubscriptionStatus,
  normalizePlatformBusiness,
} from "../lib/phase8-utils";

describe("business slugs / booking links", () => {
  it("demo slug is the seeded HandyPro Demo Co. slug", () => {
    expect(DEMO_BUSINESS_SLUG).toBe("handypro-demo-co");
  });

  it("accepts URL-safe slugs, rejects everything else", () => {
    expect(isValidBusinessSlug("handypro-demo-co")).toBe(true);
    expect(isValidBusinessSlug("harbor-city-handyman")).toBe(true);
    expect(isValidBusinessSlug("")).toBe(false);
    expect(isValidBusinessSlug(undefined)).toBe(false);
    expect(isValidBusinessSlug("HandyPro")).toBe(false);
    expect(isValidBusinessSlug("handypro demo")).toBe(false);
    expect(isValidBusinessSlug("../etc")).toBe(false);
  });

  it("booking URL carries the slug in the path; no fallback business", () => {
    expect(bookingUrlForSlug("handypro-demo-co")).toBe("/book/handypro-demo-co");
    expect(inviteUrlForToken("abc123")).toBe("/invite?token=abc123");
  });
});

describe("roles", () => {
  it("labels every role, including the Phase 8 ones", () => {
    expect(roleLabel("owner")).toBe("Owner");
    expect(roleLabel("office")).toBe("Office staff");
    expect(roleLabel("platform_admin")).toBe("Platform admin");
    expect(roleLabel("technician")).toBe("Technician");
    expect(roleLabel(null)).toBe("Unknown");
  });

  it("owner and admin are business admins; office and technician are not", () => {
    expect(isBusinessAdmin("owner")).toBe(true);
    expect(isBusinessAdmin("admin")).toBe(true);
    expect(isBusinessAdmin("office")).toBe(false);
    expect(isBusinessAdmin("technician")).toBe(false);
    expect(isBusinessAdmin("platform_admin")).toBe(false);
    expect(isPlatformAdmin("platform_admin")).toBe(true);
    expect(isPlatformAdmin("owner")).toBe(false);
  });
});

describe("plans (design §4 contract)", () => {
  it("has exactly trial / starter / pro with the design limits", () => {
    expect(PLANS.map((p) => p.id)).toEqual(["trial", "starter", "pro"]);
    expect(planMeta("trial")?.priceMonthly).toBeNull();
    expect(planMeta("starter")?.priceMonthly).toBe(49);
    expect(planMeta("starter")?.technicianLimit).toBe(3);
    expect(planMeta("starter")?.clientLimit).toBe(100);
    expect(planMeta("pro")?.priceMonthly).toBe(99);
    expect(planMeta("pro")?.technicianLimit).toBeNull();
    expect(planMeta("pro")?.clientLimit).toBeNull();
    expect(planMeta("enterprise")).toBeNull();
    expect(isPlanId("starter")).toBe(true);
    expect(isPlanId("enterprise")).toBe(false);
  });

  it("formats limits and prices honestly — null limit is Unlimited", () => {
    expect(formatLimit(null)).toBe("Unlimited");
    expect(formatLimit(3)).toBe("3");
    expect(formatPlanPrice(planMeta("trial")!)).toBe("Free trial");
    expect(formatPlanPrice(planMeta("pro")!)).toBe("$99/mo");
  });
});

describe("business status / trial / grace", () => {
  it("labels every status", () => {
    expect(businessStatusLabel("trialing")).toBe("Trial");
    expect(businessStatusLabel("past_due")).toBe("Past due");
    expect(businessStatusLabel("suspended")).toBe("Suspended");
    expect(businessStatusLabel(null)).toBe("Unknown");
  });

  it("daysUntil counts whole days from now; null when no date", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(daysUntil("2026-12-14T12:00:00Z", now)).toBe(14);
    expect(daysUntil("2026-11-29T12:00:00Z", now)).toBe(-1);
    expect(daysUntil(null, now)).toBeNull();
    expect(daysUntil("not-a-date", now)).toBeNull();
  });

  it("grace is usable only while the deadline is in the future", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(isWithinGrace("2026-12-07T12:00:00Z", now)).toBe(true);
    expect(isWithinGrace("2026-11-30T11:00:00Z", now)).toBe(false);
    expect(isWithinGrace(null, now)).toBe(false);
  });
});

describe("timezones", () => {
  it("accepts real IANA zones, rejects junk", () => {
    expect(TIMEZONE_OPTIONS).toContain("America/New_York");
    expect(isValidTimezone("America/New_York")).toBe(true);
    expect(isValidTimezone("UTC")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
    expect(isValidTimezone("")).toBe(false);
  });
});

describe("onboarding steps", () => {
  it("covers all six design checklist keys with routes", () => {
    expect(ONBOARDING_STEPS.map((s) => s.key)).toEqual([
      "profile",
      "categories",
      "priceBook",
      "teamInvited",
      "firstClient",
      "firstBooking",
    ]);
    expect(onboardingStepRoute("profile", null)).toBe("/settings/business-profile");
    expect(onboardingStepRoute("teamInvited", null)).toBe("/settings/team");
    expect(onboardingStepRoute("firstBooking", "handypro-demo-co")).toBe("/book/handypro-demo-co");
    // Without a slug the booking step falls back to the leads list, never a guessed business.
    expect(onboardingStepRoute("firstBooking", null)).toBe("/leads");
  });
});

describe("audit details", () => {
  it("flattens a details object to one line, tolerates junk", () => {
    expect(formatAuditDetails({ email: "a@b.co", role: "office" })).toBe("email: a@b.co · role: office");
    expect(formatAuditDetails(null)).toBe("");
    expect(formatAuditDetails("plain")).toBe("plain");
  });
});

describe("tRPC envelope parsing (contract bridge)", () => {
  it("unwraps a success envelope and an error envelope", () => {
    expect(parseTrpcEnvelope({ result: { data: { json: { a: 1 } } } })).toEqual({
      ok: true,
      data: { json: { a: 1 } },
    });
    expect(parseTrpcEnvelope({ error: { message: "Not found", data: { code: "NOT_FOUND" } } })).toEqual({
      ok: false,
      code: "NOT_FOUND",
      message: "Not found",
    });
    expect(parseTrpcEnvelope(null)).toEqual({
      ok: false,
      code: null,
      message: "Empty response from server",
    });
    expect(parseTrpcEnvelope({})).toEqual({
      ok: false,
      code: null,
      message: "Unexpected response from server",
    });
  });

  it("NOT_FOUND / unknown-procedure means the router has not landed", () => {
    expect(isContractUnavailable("NOT_FOUND", "No procedure")).toBe(true);
    expect(isContractUnavailable(null, "No procedure found on router")).toBe(true);
    expect(isContractUnavailable("FORBIDDEN", "Not allowed")).toBe(false);
  });
});

describe("billing contract normalisers", () => {
  it("normalises the design-contract plan shape", () => {
    const plan = normalizeBillingPlan(
      { plan: "starter", name: "Starter", priceMonthly: 49, limits: { technicians: 3, clients: 100 } },
      "starter",
    );
    expect(plan).toEqual({
      id: "starter",
      name: "Starter",
      priceMonthly: 49,
      technicianLimit: 3,
      clientLimit: 100,
      current: true,
    });
  });

  it("accepts flat variants and price in cents; unlimited is -1 or null", () => {
    const plan = normalizeBillingPlan(
      { id: "pro", priceCents: 9900, technicianLimit: -1, clientLimit: null },
      "starter",
    );
    expect(plan?.priceMonthly).toBe(99);
    expect(plan?.technicianLimit).toBeNull();
    expect(plan?.clientLimit).toBeNull();
    expect(plan?.current).toBe(false);
  });

  it("rejects unknown plan ids — never invents a plan", () => {
    expect(normalizeBillingPlan({ id: "enterprise" }, null)).toBeNull();
    expect(normalizeBillingPlan(null, null)).toBeNull();
  });

  it("normalises a plans list with a current plan", () => {
    const { plans, currentPlan } = normalizeBillingPlans({
      plans: [
        { id: "starter", priceMonthly: 49, limits: { technicians: 3, clients: 100 } },
        { id: "pro", priceMonthly: 99, limits: { technicians: null, clients: null } },
      ],
      currentPlan: "pro",
    });
    expect(plans).toHaveLength(2);
    expect(currentPlan).toBe("pro");
    expect(plans.find((p) => p.id === "pro")?.current).toBe(true);
    expect(plans.find((p) => p.id === "starter")?.current).toBe(false);
  });

  it("normalises subscription status, including past-due grace", () => {
    const status = normalizeSubscriptionStatus({
      plan: "starter",
      status: "past_due",
      trialEndsAt: "2026-11-30T00:00:00.000Z",
      graceEndsAt: "2026-12-07T00:00:00.000Z",
      cancelAtPeriodEnd: true,
    });
    expect(status?.plan).toBe("starter");
    expect(status?.status).toBe("past_due");
    expect(status?.graceEndsAt).toBe("2026-12-07T00:00:00.000Z");
    expect(status?.cancelAtPeriodEnd).toBe(true);
    expect(normalizeSubscriptionStatus(null)).toBeNull();
  });
});

describe("platform contract normaliser", () => {
  it("normalises a counts-only business row and rejects PII-shaped rows", () => {
    const row = normalizePlatformBusiness({
      id: 2,
      name: "Harbor City Handyman",
      slug: "harbor-city-handyman",
      plan: "trial",
      status: "trialing",
      counts: { users: 2, clients: 3, jobs: 3 },
    });
    expect(row?.userCount).toBe(2);
    expect(row?.clientCount).toBe(3);
    expect(row?.jobCount).toBe(3);
    expect(normalizePlatformBusiness({ id: 1 })).toBeNull();
    expect(normalizePlatformBusiness(null)).toBeNull();
  });
});
