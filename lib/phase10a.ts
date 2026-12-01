/**
 * Phase 10A — App side: bid board (opportunities, sources, bid profile).
 *
 * LANDED BACKEND (server/bidBoardRouter.ts, HEAD 9179289; see
 * ~/workspace/goals/handypro-saas-build/hidden_files/phase10a-backend-notes.md).
 * Types below are derived from the landed router
 * (`inferRouterOutputs<AppRouter>`), no casts — `pnpm check` fails
 * here first if the backend changes a shape.
 *
 * CONTRACT (what the screens may assume):
 * - `bidBoard.list` returns all opportunities for the business, sorted
 *   by bidDueAt ascending; optional server filters: status /
 *   primeOrSub / state / dueBefore. Single-row `bidBoard.get` returns
 *   the opp (NOT_FOUND cross-tenant).
 * - `bidBoard.createOpportunity` runs screening server-side and
 *   returns the created opp with its computed status + screeningNotes.
 * - `bidBoard.update` moves status (bid/won/lost/…) and edits fields;
 *   screening is NOT re-run there. `bidBoard.screen` re-runs screening
 *   and refuses pipeline opps (bid/won/lost/expired) with BAD_REQUEST.
 * - `bidBoard.deadlines {days}` returns opps due within N days
 *   (default 7), sorted by due date.
 * - `bidSources.list/get` are staff; create/update/delete are admin.
 *   `bidSources.status` reports the honest per-source state (see
 *   sourceConfiguredLabel in lib/phase10a-utils.ts): SAM.gov is
 *   `configured: false, missingVars: ['SAM_API_KEY']` until a key
 *   exists in server env; `liveVerified` is true only after a real
 *   successful pull. Manual sources need no key.
 * - `bidBoard.pullNow {sourceId}` is admin; it bypasses the per-day
 *   dedupe and returns counts or the honest skipped result
 *   (status 'skipped' + missingVars) when unconfigured.
 * - `bidProfile.get` returns the profile row or null; `update` is
 *   admin and upserts (Zod-validated). Money is whole DOLLARS.
 * - All routes are staff-only (no public bid-board routes; the login
 *   gate in app/_layout.tsx already covers them — nothing is exempted).
 *
 * HONESTY: nothing here calls SAM.gov or sends anything — all pulls go
 * through the backend. A source that is not_configured says so plainly
 * with the missing env var named; "Connected" is shown only when the
 * status carries a liveVerifiedAt (see sourceConfiguredLabel).
 *
 * Pure helpers live in lib/phase10a-utils.ts (no imports) so vitest
 * can load them; re-exported here so screens import everything from
 * one place.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import { isNotImplementedError } from "@/lib/phase6-utils";
import type { AppRouter } from "@/server/routers";

export {
  BID_OPPORTUNITY_STATUSES,
  oppStatusLabel,
  isScreeningStage,
  isPipelineStage,
  primeOrSubLabel,
  BID_SOURCE_KINDS,
  sourceKindLabel,
  DUE_SOON_DAYS,
  daysUntilDue,
  dueUrgency,
  dueUrgencyLabel,
  formatDueDate,
  dueRelativeLabel,
  sortOpportunitiesByDue,
  BID_BOARD_FILTERS,
  filterOpportunities,
  screeningReasons,
  screeningSummary,
  formatWholeDollars,
  parseWholeDollars,
  sourceConfiguredLabel,
  validateOpportunityForm,
  validateBidProfileForm,
  normalizeChipList,
  describeBidProfile,
  type BidOpportunityStatus,
  type PrimeOrSub,
  type BidSourceKind,
  type DueUrgency,
  type BidBoardFilter,
  type SourceStatusInput,
  type OpportunityFormInput,
  type BidProfileFormInput,
  type BidProfileSummaryInput,
} from "./phase10a-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED Phase 10A router)
// ---------------------------------------------------------------------------

export type BidOpportunity = RouterOutputs["bidBoard"]["list"][number];
export type BidOpportunityDetail = RouterOutputs["bidBoard"]["get"];
export type BidSource = RouterOutputs["bidSources"]["list"][number];
export type BidSourceStatus = RouterOutputs["bidSources"]["status"];
export type BidProfile = RouterOutputs["bidProfile"]["get"];
export type PullNowResult = RouterOutputs["bidBoard"]["pullNow"];
export type BidDeadline = RouterOutputs["bidBoard"]["deadlines"][number];

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

/** tRPC error code, if the error carries one (NOT_FOUND / FORBIDDEN / BAD_REQUEST / …). */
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
// Opportunities
// ---------------------------------------------------------------------------

export interface BidOpportunitiesQuery {
  opportunities: BidOpportunity[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidOpportunities(input?: {
  status?: BidOpportunity["status"];
  primeOrSub?: "prime" | "sub";
  state?: string;
  dueBefore?: Date;
}): BidOpportunitiesQuery {
  const query = trpc.bidBoard.list.useQuery(input ?? {}, { retry: false });
  return {
    opportunities: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface BidOpportunityDetailQuery {
  opportunity: BidOpportunityDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function useBidOpportunityDetail(id: number | null): BidOpportunityDetailQuery {
  const query = trpc.bidBoard.get.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    opportunity: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

export function useCreateOpportunity() {
  return trpc.bidBoard.createOpportunity.useMutation();
}

export function useUpdateOpportunity() {
  return trpc.bidBoard.update.useMutation();
}

export function useScreenOpportunity() {
  return trpc.bidBoard.screen.useMutation();
}

export interface BidDeadlinesQuery {
  deadlines: BidDeadline[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidDeadlines(days: number = 14): BidDeadlinesQuery {
  const query = trpc.bidBoard.deadlines.useQuery({ days }, { retry: false });
  return {
    deadlines: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export interface BidSourcesQuery {
  sources: BidSource[];
  routerAvailable: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidSources(): BidSourcesQuery {
  const query = trpc.bidSources.list.useQuery(undefined, { retry: false });
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    sources: query.data ?? [],
    routerAvailable,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface BidSourceStatusQuery {
  status: BidSourceStatus | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidSourceStatus(id: number | null): BidSourceStatusQuery {
  const query = trpc.bidSources.status.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    status: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateBidSource() {
  return trpc.bidSources.create.useMutation();
}

export function useUpdateBidSource() {
  return trpc.bidSources.update.useMutation();
}

export function useDeleteBidSource() {
  return trpc.bidSources.delete.useMutation();
}

export function usePullNow() {
  return trpc.bidBoard.pullNow.useMutation();
}

// ---------------------------------------------------------------------------
// Bid profile
// ---------------------------------------------------------------------------

export interface BidProfileQuery {
  profile: BidProfile;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidProfile(): BidProfileQuery {
  const query = trpc.bidProfile.get.useQuery(undefined, { retry: false });
  return {
    profile: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useUpdateBidProfile() {
  return trpc.bidProfile.update.useMutation();
}
