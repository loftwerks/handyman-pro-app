/**
 * Phase 8 — App side: signup / onboarding / team / business profile /
 * billing / platform console.
 *
 * LANDED BACKEND (worker A, server/tenancyRouter.ts — typed tRPC, no
 * casts): `tenancy.signup`, `tenancy.acceptInvite`,
 * `businesses.profile` (mutation: {} reads, fields update),
 * `businesses.onboarding`, `team.list / invite / updateRole /
 * deactivate / reactivate / auditLog`. Types below are derived from
 * the landed router (`inferRouterOutputs<AppRouter>`), so `pnpm check`
 * fails here first if the backend changes a shape.
 *
 * NOT LANDED YET (billing worker, design §4/§5): `billing.*` and
 * `platform.*`. Those go through the CONTRACT BRIDGE below — plain
 * non-batch tRPC HTTP calls against the design-note contract, with
 * tolerant normalisers from lib/phase8-utils.ts. Every billing /
 * platform hook reports `routerAvailable: false` (honest
 * "unavailable" state, never a fake plan or status) until the router
 * lands, and `forbidden: true` when the caller lacks the role. When
 * the billing worker lands, check its procedure names/shapes first
 * and replace the bridge calls with typed `trpc.billing.*` /
 * `trpc.platform.*` calls.
 *
 * Pure helpers live in lib/phase8-utils.ts (no imports) so vitest can
 * load them; re-exported here so screens import everything from one
 * place.
 */
import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, type UseMutationResult } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import superjson from "superjson";

import { trpc } from "@/lib/trpc";
import * as Auth from "@/lib/_core/auth";
import { getApiBaseUrl } from "@/constants/oauth";
import { isNotImplementedError } from "@/lib/phase6-utils";
import {
  isContractUnavailable,
  isPlatformAdmin,
  normalizeBillingPlans,
  normalizePlatformBusiness,
  normalizeSubscriptionStatus,
  parseTrpcEnvelope,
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
// CONTRACT BRIDGE — billing.* / platform.* (design §4/§5, not landed yet)
// ---------------------------------------------------------------------------

class ContractError extends Error {
  code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.code = code;
    (this as unknown as { data: { code: string | null } }).data = { code };
  }
}

/**
 * One non-batch tRPC HTTP call. Queries use GET, mutations POST; the
 * payload is superjson-serialised exactly as the tRPC HTTP handler
 * expects. Throws ContractError (with `.code`) on any failure.
 */
async function callContractProcedure(
  path: string,
  input?: unknown,
  kind: "query" | "mutation" = "query",
): Promise<unknown> {
  const base = getApiBaseUrl();
  const token = await Auth.getSessionToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  let url = `${base}/api/trpc/${path}`;
  let body: string | undefined;
  if (kind === "query") {
    if (input !== undefined) {
      url += `?input=${encodeURIComponent(JSON.stringify(superjson.serialize(input)))}`;
    }
  } else {
    body = JSON.stringify(superjson.serialize(input ?? undefined));
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: kind === "query" ? "GET" : "POST",
      headers,
      body,
      credentials: "include",
    });
  } catch (err) {
    throw new ContractError(err instanceof Error ? err.message : "Network error", null);
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    throw new ContractError(`Server returned HTTP ${res.status}`, null);
  }
  const parsed = parseTrpcEnvelope(payload);
  if (!parsed.ok) {
    throw new ContractError(parsed.message, parsed.code);
  }
  // Envelope data is superjson {json, meta?} — deserialize Dates etc.
  if (parsed.data !== null && typeof parsed.data === "object" && "json" in (parsed.data as Record<string, unknown>)) {
    return superjson.deserialize(parsed.data as Parameters<typeof superjson.deserialize>[0]);
  }
  return parsed.data;
}

interface ContractQueryResult<T> {
  data: T | null;
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

function useContractQuery<T>(
  key: string[],
  path: string,
  input?: unknown,
  normalise?: (raw: unknown) => T | null,
): ContractQueryResult<T> {
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const raw = await callContractProcedure(path, input, "query");
      return normalise ? normalise(raw) : (raw as T);
    },
    retry: false,
  });
  const routerAvailable = !(
    query.error !== null &&
    (isContractUnavailable(errorCode(query.error), query.error instanceof Error ? query.error.message : "") ||
      isRouterUnavailableError(query.error))
  );
  return {
    data: query.data ?? null,
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

// --- Billing (design §4) -------------------------------------------------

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
  const query = useContractQuery<{ plans: BillingPlanInfo[]; currentPlan: string | null }>(
    ["phase8", "billing.plans"],
    "billing.plans",
    undefined,
    (raw) => normalizeBillingPlans(raw),
  );
  return {
    plans: query.data?.plans ?? [],
    currentPlan: query.data?.currentPlan ?? null,
    routerAvailable: query.routerAvailable,
    forbidden: query.forbidden,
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
  const query = useContractQuery<SubscriptionStatusInfo>(
    ["phase8", "billing.subscriptionStatus"],
    "billing.subscriptionStatus",
    undefined,
    (raw) => normalizeSubscriptionStatus(raw),
  );
  return {
    status: query.data,
    routerAvailable: query.routerAvailable,
    forbidden: query.forbidden,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface CheckoutSessionResult {
  url: string | null;
  sessionId: string | null;
}

/** Create a Stripe Checkout session for a plan; returns its URL. */
export function useCreateCheckoutSession() {
  return useMutation({
    mutationFn: async (input: { plan: string }): Promise<CheckoutSessionResult> => {
      const raw = (await callContractProcedure("billing.createCheckoutSession", input, "mutation")) as Record<
        string,
        unknown
      > | null;
      if (raw === null || typeof raw !== "object") return { url: null, sessionId: null };
      const url =
        typeof raw["url"] === "string"
          ? raw["url"]
          : typeof raw["checkoutUrl"] === "string"
            ? raw["checkoutUrl"]
            : null;
      const sessionId =
        typeof raw["sessionId"] === "string"
          ? raw["sessionId"]
          : typeof raw["id"] === "string"
            ? raw["id"]
            : null;
      return { url, sessionId };
    },
  });
}

/** Cancel at period end (honest — access continues until then). */
export function useCancelSubscription() {
  return useMutation({
    mutationFn: async (): Promise<unknown> =>
      callContractProcedure("billing.cancelSubscription", undefined, "mutation"),
  });
}

// --- Platform console (design §5 — platform_admin only) -------------------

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
  const query = useContractQuery<PlatformBusinessInfo[]>(
    ["phase8", "platform.businesses"],
    "platform.businesses",
    undefined,
    (raw) => {
      const rows = Array.isArray(raw) ? raw : [];
      return rows
        .map((row) => normalizePlatformBusiness(row))
        .filter((b): b is PlatformBusinessInfo => b !== null);
    },
  );
  return {
    businesses: query.data ?? [],
    routerAvailable: query.routerAvailable,
    forbidden: query.forbidden,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface PlatformBusinessSummaryQuery {
  business: PlatformBusinessInfo | null;
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function usePlatformBusinessSummary(businessId: number | null): PlatformBusinessSummaryQuery {
  const query = useContractQuery<PlatformBusinessInfo>(
    ["phase8", "platform.businessSummary", String(businessId ?? "")],
    "platform.businessSummary",
    businessId === null ? undefined : { businessId },
    (raw) => normalizePlatformBusiness(raw),
  );
  return {
    business: query.data,
    routerAvailable: query.routerAvailable,
    forbidden: query.forbidden,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export function usePlatformSetPlan() {
  return useMutation({
    mutationFn: async (input: { businessId: number; plan: string }): Promise<unknown> =>
      callContractProcedure("platform.setPlan", input, "mutation"),
  });
}

export function usePlatformSuspendBusiness() {
  return useMutation({
    mutationFn: async (input: { businessId: number }): Promise<unknown> =>
      callContractProcedure("platform.suspendBusiness", input, "mutation"),
  });
}

export function usePlatformReactivateBusiness() {
  return useMutation({
    mutationFn: async (input: { businessId: number }): Promise<unknown> =>
      callContractProcedure("platform.reactivateBusiness", input, "mutation"),
  });
}

export interface PlatformAuditLogEntry {
  id: number;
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
  const query = useContractQuery<PlatformAuditLogEntry[]>(
    ["phase8", "platform.auditLog"],
    "platform.auditLog",
    { limit },
    (raw) => {
      const rows = Array.isArray(raw) ? raw : [];
      return rows
        .map((row): PlatformAuditLogEntry | null => {
          if (row === null || typeof row !== "object") return null;
          const r = row as Record<string, unknown>;
          if (typeof r["id"] !== "number" || typeof r["action"] !== "string") return null;
          return {
            id: r["id"],
            actorUserId: typeof r["actorUserId"] === "number" ? r["actorUserId"] : null,
            action: r["action"],
            entityType: typeof r["entityType"] === "string" ? r["entityType"] : null,
            entityId: typeof r["entityId"] === "number" ? r["entityId"] : null,
            details: r["details"] ?? null,
            createdAt: (r["createdAt"] as string | Date | null) ?? null,
          };
        })
        .filter((e): e is PlatformAuditLogEntry => e !== null);
    },
  );
  return {
    entries: query.data ?? [],
    routerAvailable: query.routerAvailable,
    forbidden: query.forbidden,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}
