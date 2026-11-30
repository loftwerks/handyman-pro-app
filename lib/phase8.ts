/**
 * Phase 8 — App side: signup / onboarding / team / business profile /
 * billing / platform console.
 *
 * LANDED BACKEND (worker A, server/tenancyRouter.ts — typed tRPC, no
 * casts): `tenancy.signup`, `tenancy.acceptInvite`,
 * `businesses.profile` (mutation: {} reads, fields update),
 * `businesses.onboarding`, `team.list / invite / updateRole /
 * deactivate / reactivate / auditLog`. Billing + platform also landed
 * (billing worker, server/billingRouter.ts, commit 8ba1c46):
 * `billing.plans / createCheckoutSession / cancelSubscription /
 * subscriptionStatus`, `platform.businesses / businessSummary / setPlan
 * / suspendBusiness / reactivateBusiness / auditLog`. Types below are
 * derived from the landed router (`inferRouterOutputs<AppRouter>`), so
 * `pnpm check` fails here first if the backend changes a shape.
 *
 * Every billing / platform hook reports `routerAvailable: false`
 * (honest "unavailable" state, never a fake plan or status) when the
 * RUNNING server predates the router, and `forbidden: true` when the
 * caller's role lacks access.
 *
 * Pure helpers live in lib/phase8-utils.ts (no imports) so vitest can
 * load them; re-exported here so screens import everything from one
 * place.
 */
import { useCallback, useEffect, useState } from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import * as Auth from "@/lib/_core/auth";
import { isNotImplementedError } from "@/lib/phase6-utils";
import {
  isPlatformAdmin,
  type BillingPlanInfo,
  type PlatformBusinessInfo,
  type SubscriptionStatusInfo,
} from "./phase8-utils";

export {
  DEMO_BUSINESS_SLUG,
  DEMO_BUSINESS_2_SLUG,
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
  TIMEZONE_OPTIONS,
  isValidTimezone,
  ONBOARDING_STEPS,
  onboardingStepRoute,
  formatAuditDetails,
  TEAM_ROLES,
  type StaffRole,
  type PlanId,
  type PlanMeta,
  type BusinessStatus,
  type OnboardingKey,
  type OnboardingStepMeta,
  type BillingPlanInfo,
  type SubscriptionStatusInfo,
  type PlatformBusinessInfo,
} from "./phase8-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;
import type { AppRouter } from "@/server/routers";

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED tenancy router)
// ---------------------------------------------------------------------------

export type BusinessProfile = RouterOutputs["businesses"]["profile"];
export type BusinessProfileInput = {
  name?: string;
  logo?: string | null;
  timezone?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
};
export type OnboardingChecklist = RouterOutputs["businesses"]["onboarding"];
export type TeamList = RouterOutputs["team"]["list"];
export type TeamMember = TeamList["users"][number];
export type TeamInvitation = TeamList["invitations"][number];
export type TeamAuditLogEntry = RouterOutputs["team"]["auditLog"][number];
export type SignupResult = RouterOutputs["tenancy"]["signup"];
export type AcceptInviteResult = RouterOutputs["tenancy"]["acceptInvite"];
export type MeUser = RouterOutputs["auth"]["me"];

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

/** tRPC error code, if the error carries one (NOT_FOUND / FORBIDDEN / …). */
export function errorCode(error: unknown): string | null {
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code;
  return typeof code === "string" ? code : null;
}

function isRouterUnavailableError(error: unknown): boolean {
  return isNotImplementedError(
    error as { message?: string; data?: { code?: string } | null } | null,
  );
}

// ---------------------------------------------------------------------------
// Current user (role gating: platform console is platform_admin only)
// ---------------------------------------------------------------------------

export interface MeQuery {
  user: MeUser;
  role: string | null;
  businessId: number | null;
  isPlatformAdmin: boolean;
  isLoading: boolean;
}

export function useMe(): MeQuery {
  const query = trpc.auth.me.useQuery(undefined, { retry: false });
  const user = query.data ?? null;
  const role = (user as { role?: unknown } | null)?.role;
  const businessId = (user as { businessId?: unknown } | null)?.businessId;
  return {
    user,
    role: typeof role === "string" ? role : null,
    businessId: typeof businessId === "number" ? businessId : null,
    isPlatformAdmin: isPlatformAdmin(typeof role === "string" ? role : null),
    isLoading: query.isLoading,
  };
}

// ---------------------------------------------------------------------------
// Business profile (businesses.profile is a mutation: {} reads)
// ---------------------------------------------------------------------------

export interface BusinessProfileQuery {
  profile: BusinessProfile | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  forbidden: boolean;
  refresh: () => Promise<unknown>;
  update: UseMutationResult<BusinessProfile, unknown, BusinessProfileInput, unknown>;
}

export function useBusinessProfile(): BusinessProfileQuery {
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const readMutation = trpc.businesses.profile.useMutation();
  const updateMutation = trpc.businesses.profile.useMutation({
    onSuccess: (result) => setProfile(result),
  });

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await readMutation.mutateAsync({});
      setProfile(result);
      return result;
    } catch (err) {
      setError(err);
      return null;
    } finally {
      setIsLoading(false);
    }
    // readMutation is stable across renders for a given component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    profile,
    isLoading,
    isError: error !== null,
    error,
    forbidden: errorCode(error) === "FORBIDDEN",
    refresh,
    update: updateMutation,
  };
}

// ---------------------------------------------------------------------------
// Onboarding checklist
// ---------------------------------------------------------------------------

export interface OnboardingQuery {
  checklist: OnboardingChecklist | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  forbidden: boolean;
  refetch: () => Promise<unknown>;
}

export function useOnboarding(): OnboardingQuery {
  const query = trpc.businesses.onboarding.useQuery(undefined, { retry: false });
  return {
    checklist: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

export interface TeamQuery {
  members: TeamMember[];
  invitations: TeamInvitation[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  forbidden: boolean;
  refetch: () => Promise<unknown>;
}

export function useTeam(): TeamQuery {
  const query = trpc.team.list.useQuery(undefined, { retry: false });
  return {
    members: query.data?.users ?? [],
    invitations: query.data?.invitations ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    refetch: query.refetch,
  };
}

export function useTeamInvite() {
  return trpc.team.invite.useMutation();
}

export function useTeamUpdateRole() {
  return trpc.team.updateRole.useMutation();
}

export function useTeamDeactivate() {
  return trpc.team.deactivate.useMutation();
}

export function useTeamReactivate() {
  return trpc.team.reactivate.useMutation();
}

export interface TeamAuditLogQuery {
  entries: TeamAuditLogEntry[];
  isLoading: boolean;
  forbidden: boolean;
  refetch: () => Promise<unknown>;
}

export function useTeamAuditLog(limit = 50): TeamAuditLogQuery {
  const query = trpc.team.auditLog.useQuery({ limit }, { retry: false });
  return {
    entries: query.data ?? [],
    isLoading: query.isLoading,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Signup / invite accept (public) — shared post-login step
// ---------------------------------------------------------------------------

export function useSignup() {
  return trpc.tenancy.signup.useMutation();
}

export function useAcceptInvite() {
  return trpc.tenancy.acceptInvite.useMutation();
}

/**
 * After a public signup / invite-accept returns `{token}`: persist the
 * session token (native; web uses the server-set cookie), then load
 * `auth.me` through the tRPC client so the app can cache the user and
 * navigate without a full reload. Returns the logged-in user row.
 */
export async function storeSessionAndFetchMe(
  token: string,
  utils: ReturnType<typeof trpc.useUtils>,
): Promise<MeUser> {
  await Auth.setSessionToken(token);
  const me = await utils.auth.me.fetch();
  if (!me) throw new Error("Could not load your account after sign-up. Please sign in.");
  await Auth.setUserInfo({
    id: me.id,
    openId: me.openId,
    name: me.name,
    email: me.email,
    loginMethod: "email",
    lastSignedIn: new Date(),
  });
  return me;
}

// ---------------------------------------------------------------------------
// Billing + platform — TYPED tRPC against the LANDED router
// (server/billingRouter.ts, commit 8ba1c46 — matches the design §4/§5
// contract; the old non-batch HTTP contract bridge is gone).
//
// The RUNNING API server may predate the router: until the
// coordinator-managed restart, these procedures answer NOT_FOUND and
// every hook below reports `routerAvailable: false` (honest
// "unavailable" state, never a fake plan or status — same stale-server
// pattern as Phase 6/7). `forbidden: true` means the caller's role
// lacks access (billing is owner/admin; platform is platform_admin).
// ---------------------------------------------------------------------------

/** Date | ISO string | null → ISO string | null. */
function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

// --- Billing (design §4) -------------------------------------------------

export type LandedBillingPlans = RouterOutputs["billing"]["plans"];
export type LandedSubscriptionStatus = RouterOutputs["billing"]["subscriptionStatus"];

export interface BillingPlansQuery {
  plans: BillingPlanInfo[];
  currentPlan: string | null;
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBillingPlans(): BillingPlansQuery {
  const query = trpc.billing.plans.useQuery(undefined, { retry: false });
  const data = query.data ?? null;
  const plans: BillingPlanInfo[] = (data?.plans ?? []).map((plan) => ({
    id: plan.id,
    name: plan.name,
    priceMonthly: plan.priceUsdPerMonth,
    technicianLimit: plan.limits.technicians,
    clientLimit: plan.limits.clients,
    current: data !== null && plan.id === data.currentPlan,
  }));
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    plans,
    currentPlan: data?.currentPlan ?? null,
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface SubscriptionStatusQuery {
  status: SubscriptionStatusInfo | null;
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useSubscriptionStatus(): SubscriptionStatusQuery {
  const query = trpc.billing.subscriptionStatus.useQuery(undefined, { retry: false });
  const data = query.data ?? null;
  const status: SubscriptionStatusInfo | null = data
    ? {
        plan: data.plan,
        status: data.status,
        trialEndsAt: toIso(data.trialEndsAt),
        graceEndsAt: toIso(data.graceEndsAt),
        currentPeriodEnd: toIso(data.currentPeriodEnd),
        cancelAtPeriodEnd: data.cancelAtPeriodEnd ?? false,
        stripeCustomerId: data.stripeCustomerId,
        stripeSubscriptionId: data.stripeSubscriptionId,
      }
    : null;
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    status,
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Create a Stripe Checkout session for a plan; returns its URL. */
export function useCreateCheckoutSession() {
  return trpc.billing.createCheckoutSession.useMutation();
}

/** Cancel at period end (honest — access continues until then). */
export function useCancelSubscription() {
  return trpc.billing.cancelSubscription.useMutation();
}

// --- Platform console (design §5 — platform_admin only) -------------------

export type LandedPlatformBusiness = RouterOutputs["platform"]["businesses"][number];
export type LandedPlatformBusinessSummary = RouterOutputs["platform"]["businessSummary"];

function toPlatformBusinessInfo(row: LandedPlatformBusiness): PlatformBusinessInfo {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    status: row.status,
    trialEndsAt: toIso(row.trialEndsAt),
    createdAt: toIso(row.createdAt),
    userCount: row.counts.users,
    clientCount: row.counts.clients,
    jobCount: row.counts.jobs,
  };
}

export interface PlatformBusinessesQuery {
  businesses: PlatformBusinessInfo[];
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function usePlatformBusinesses(): PlatformBusinessesQuery {
  const query = trpc.platform.businesses.useQuery(undefined, { retry: false });
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    businesses: (query.data ?? []).map(toPlatformBusinessInfo),
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface PlatformBusinessSummaryQuery {
  business: (PlatformBusinessInfo & { scheduler: LandedPlatformBusinessSummary["scheduler"] | null }) | null;
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function usePlatformBusinessSummary(businessId: number | null): PlatformBusinessSummaryQuery {
  const query = trpc.platform.businessSummary.useQuery(
    { businessId: businessId ?? 0 },
    { retry: false, enabled: businessId !== null },
  );
  const data = query.data ?? null;
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    business: data
      ? {
          ...toPlatformBusinessInfo(data),
          userCount: data.counts.users,
          clientCount: data.counts.clients,
          jobCount: data.counts.jobs,
          scheduler: data.scheduler,
        }
      : null,
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export function usePlatformSetPlan() {
  return trpc.platform.setPlan.useMutation();
}

export function usePlatformSuspendBusiness() {
  return trpc.platform.suspendBusiness.useMutation();
}

export function usePlatformReactivateBusiness() {
  return trpc.platform.reactivateBusiness.useMutation();
}

export interface PlatformAuditLogEntry {
  id: number;
  businessId: number | null;
  actorUserId: number | null;
  action: string;
  entityType: string | null;
  entityId: number | null;
  details: unknown;
  createdAt: string | Date | null;
}

export interface PlatformAuditLogQuery {
  entries: PlatformAuditLogEntry[];
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function usePlatformAuditLog(limit = 50): PlatformAuditLogQuery {
  const query = trpc.platform.auditLog.useQuery({ limit }, { retry: false });
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    entries: (query.data ?? []).map((row) => ({
      id: row.id,
      businessId: row.businessId,
      actorUserId: row.actorUserId,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      details: row.details,
      createdAt: row.createdAt,
    })),
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}
