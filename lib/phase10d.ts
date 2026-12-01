/**
 * Phase 10D — App side: lead pipeline view, social posts, review
 * replies, Google Business listing check.
 *
 * LANDED BACKEND (server/pipelineRouter.ts, server/socialRouters.ts,
 * server/integrations/router.ts + service.ts, HEAD 0efad85; see
 * ~/workspace/goals/handypro-saas-build/hidden_files/phase10d-backend-notes.md).
 * Types below are derived from the landed routers
 * (`inferRouterOutputs<AppRouter>`), no casts — `pnpm check` fails
 * here first if the backend changes a shape.
 *
 * CONTRACT (what the screens may assume):
 * - `leads.list` / `leads.get` return LeadRow rows (full lead row +
 *   resolved `service` name): { id, source, name, email, phone,
 *   serviceCategoryId, message, preferredDate, preferredTimeWindow,
 *   status, clientId, serviceRequestId, estimateId,
 *   bidOpportunityId, createdAt, updatedAt, service,
 *   preferredWindow }. The `message` field carries the dated audit
 *   lines (`[YYYY-MM-DD] ...`) — leads have no communications table,
 *   so the note history is rendered read-only from there.
 * - `pipeline.forOpportunity {opportunityId}` (mutation, staff)
 *   get-or-creates the bid lead for one opportunity (never
 *   duplicates; returns {lead, created}).
 * - `pipeline.applyEvent {leadId, event, source}` (mutation, staff)
 *   applies one pipeline event (opportunity_tracked /
 *   opportunity_won / estimate_approved / job_created /
 *   job_completed) and returns {lead, changed, from, to} — idempotent
 *   (a second run changes nothing and writes no duplicate note).
 *   This is the ONLY manual-advance path in the app: screens never
 *   move a lead by local state, and never call leads.updateStatus
 *   for a pipeline move (the Phase 5 status chips on the lead detail
 *   are a separate, pre-existing affordance).
 * - `socialPosts.list` (filters jobId / status) / `get` return
 *   socialPosts rows: { id, jobId, photoKeys (string[] — the backend
 *   normalises the JSON columns), body, platforms (string[]), status
 *   draft|scheduled|approved|posted|declined, scheduledFor,
 *   approvedByUserId, approvedAt, postedAt, providerPostId,
 *   createdAt, updatedAt }. `draft {jobId, platforms}` builds a
 *   DETERMINISTIC (rules-based, never labelled AI) draft from the
 *   job's real data + real photo keys and returns {post,
 *   needsReview}. `schedule {id, scheduledFor}` (admin, draft only),
 *   `approve` (admin, draft/scheduled), `decline` (admin,
 *   draft/scheduled/approved), `post` (admin, approved only).
 *   `pendingCount` counts 'scheduled' rows. There is NO update
 *   endpoint for a social post's body — the detail screen says so
 *   plainly (decline and re-draft to change wording); see
 *   phase10d-app-notes.md.
 * - `reviewResponses.list` (filters reviewId / status) / `get`
 *   return reviewResponses rows: { id, reviewId, clientId,
 *   serviceRequestId, body, status draft|approved|sent|declined,
 *   approvedByUserId, approvedAt, sentAt, providerMessageId,
 *   createdAt, updatedAt }. `draft {reviewId}` is idempotent per
 *   review (returns the existing open row with created:false).
 *   `approve` (admin, draft only), `decline` (admin,
 *   draft/approved), `send` (admin, approved only). There is NO staff
 *   reviews list/get endpoint — the underlying review's rating +
 *   text is resolved through `clients.detail` (reviews section) by
 *   clientId + reviewId; see useReviewForResponse.
 * - `integrations.googleBusinessListing` (admin) returns the
 *   deterministic listing dry-run: { ok, reason?, missingVars?,
 *   locationId, items: [{field, label, value, status ready|missing,
 *   note}], readyCount, missingCount, note }. When unconfigured it
 *   refuses honestly (ok:false, reason:'not_configured', items: [])
 *   — it never reads the live listing and posts nothing.
 * - `integrations.statusAll` (admin) returns six rows (Phase 7 five
 *   + google_business); `testConnection {integration:
 *   'google_business'}` returns {ok:false, status:'not_configured',
 *   detail:'Not configured: missing ...'} while unconfigured, and
 *   would report oauth_not_completed once env vars exist but no
 *   OAuth flow has been completed — no OAuth connect flow exists in
 *   the app (none exists on the backend either).
 * - Both gates are the 10C hard rule: post/send only from 'approved'
 *   AND only when a provider is configured — and no provider exists,
 *   so post/send always refuse honestly with not_configured and the
 *   row stays 'approved'. Nothing is ever posted or sent.
 * - All routes are staff-only (the login gate in app/_layout.tsx
 *   already covers them — nothing is exempted). Approve / decline /
 *   schedule / post / send are admin-only on the backend; screens
 *   gate the buttons with isBusinessAdmin (lib/phase8) as well.
 *
 * HONESTY: nothing here posts or sends anything directly — every
 * post/send goes through the backend gate (admin only, approved rows
 * only, provider must be configured). Drafts are deterministic and
 * rules-based and are never labelled AI. Social drafts never use the
 * client name (no consent flag exists). Google Business
 * not_configured is shown plainly with the exact missing env vars;
 * liveVerified is false until a real probe succeeds.
 *
 * Pure helpers live in lib/phase10d-utils.ts (no imports) so vitest
 * can load them; re-exported here so screens import everything from
 * one place.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers";
import { errorCode } from "@/lib/phase10c";
import type { ClientReview, Lead } from "@/lib/phase5";

export {
  GOOGLE_BUSINESS_REQUIRED_VARS,
  PIPELINE_ORDER,
  PIPELINE_STAGES,
  REVIEW_RESPONSE_STATUSES,
  SOCIAL_POST_PLATFORMS,
  SOCIAL_POST_STATUSES,
  canApproveReviewResponse,
  canApproveSocialPost,
  canDeclineReviewResponse,
  canDeclineSocialPost,
  canPostSocialPost,
  canScheduleSocialPost,
  canSendReviewResponse,
  formatShortDateTime,
  googleBusinessStatusLabel,
  lastPipelineNoteLine,
  leadSourceLabel,
  listingCheckSummary,
  mentionsName,
  nextPipelineEvents,
  parseScheduleDateTime,
  pendingSocialCountLabel,
  photoStageLabel,
  pipelineApplyResultLabel,
  pipelineNoteLines,
  pipelineStageLabel,
  reviewResponseSendResultLabel,
  reviewResponseStatusLabel,
  reviewStarsText,
  socialDraftResultLabel,
  socialPostPlatformLabel,
  socialPostResultLabel,
  socialPostStatusLabel,
  sortReviewResponses,
  sortSocialPosts,
  splitLeadNoteLines,
  validateDraftFromJobForm,
  validateScheduleForm,
  type DraftFromJobFormInput,
  type GoogleBusinessStatusInput,
  type LeadSource,
  type ListingCheckSummaryInput,
  type PipelineAdvanceLead,
  type PipelineAdvanceOption,
  type PipelineEvent,
  type PipelineStage,
  type ReviewResponseSendResult,
  type ReviewResponseStatus,
  type ScheduleFormInput,
  type SocialPostPlatform,
  type SocialPostResult,
  type SocialPostStatus,
} from "./phase10d-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED Phase 10D routers)
// ---------------------------------------------------------------------------

export type SocialPost = RouterOutputs["socialPosts"]["list"][number];
export type SocialPostDetail = RouterOutputs["socialPosts"]["get"];
export type DraftSocialPostResult = RouterOutputs["socialPosts"]["draft"];
export type PostSocialPostResult = RouterOutputs["socialPosts"]["post"];

export type ReviewResponse = RouterOutputs["reviewResponses"]["list"][number];
export type ReviewResponseDetail = RouterOutputs["reviewResponses"]["get"];
export type DraftReviewResponseResult = RouterOutputs["reviewResponses"]["draft"];
export type SendReviewResponseResult = RouterOutputs["reviewResponses"]["send"];

export type PipelineApplyEventResult = RouterOutputs["pipeline"]["applyEvent"];
export type PipelineForOpportunityResult = RouterOutputs["pipeline"]["forOpportunity"];
export type PipelineLead = Lead;

export type GoogleBusinessListing = RouterOutputs["integrations"]["googleBusinessListing"];
export type GoogleBusinessListingItem = GoogleBusinessListing["items"][number];

export type BidOpportunity = RouterOutputs["bidBoard"]["get"];
export type JobPhotoRow = RouterOutputs["jobPhotos"]["list"][number];
export type JobRow = RouterOutputs["requests"]["list"][number];

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

export interface PipelineLeadsQuery {
  leads: PipelineLead[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** All leads (the pipeline screen groups them by stage client-side). */
export function usePipelineLeads(): PipelineLeadsQuery {
  const query = trpc.leads.list.useQuery({}, { retry: false });
  return {
    leads: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Get-or-create the bid lead for one opportunity (never duplicates). */
export function usePipelineForOpportunity() {
  return trpc.pipeline.forOpportunity.useMutation();
}

/**
 * Manual pipeline advance — the ONLY manual-advance path in the app.
 * Wired to pipeline.applyEvent; the backend enforces the forward-only
 * rule table and writes the dated audit note (or reports no change).
 */
export function usePipelineApplyEvent() {
  return trpc.pipeline.applyEvent.useMutation();
}

/** One bid opportunity, for the pipeline row / lead detail link. */
export function useBidOpportunity(opportunityId: number | null) {
  const query = trpc.bidBoard.get.useQuery(
    { id: opportunityId ?? 0 },
    { retry: false, enabled: opportunityId !== null },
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

// ---------------------------------------------------------------------------
// Social posts
// ---------------------------------------------------------------------------

export interface SocialPostsQuery {
  posts: SocialPost[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useSocialPosts(input?: {
  jobId?: number;
  status?: SocialPost["status"];
}): SocialPostsQuery {
  const query = trpc.socialPosts.list.useQuery(input ?? {}, { retry: false });
  return {
    posts: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface SocialPostDetailQuery {
  post: SocialPostDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function useSocialPostDetail(id: number | null): SocialPostDetailQuery {
  const query = trpc.socialPosts.get.useQuery({ id: id ?? 0 }, { retry: false, enabled: id !== null });
  return {
    post: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

export interface PendingSocialPostCountQuery {
  count: number;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Scheduled posts awaiting the owner (pendingCount counts 'scheduled' rows). */
export function usePendingSocialPostCount(): PendingSocialPostCountQuery {
  const query = trpc.socialPosts.pendingCount.useQuery(undefined, { retry: false });
  return {
    count: query.data ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Draft a post from a real job + its real photos (deterministic, never labelled AI). */
export function useDraftSocialPost() {
  return trpc.socialPosts.draft.useMutation();
}

/** Schedule a draft for a future time (admin, draft only). */
export function useScheduleSocialPost() {
  return trpc.socialPosts.schedule.useMutation();
}

/** Owner/admin approval — the only path toward posting. */
export function useApproveSocialPost() {
  return trpc.socialPosts.approve.useMutation();
}

export function useDeclineSocialPost() {
  return trpc.socialPosts.decline.useMutation();
}

/**
 * Post an APPROVED post. The backend refuses honestly while no
 * posting provider is configured ({posted:false,
 * reason:'not_configured'} — row stays 'approved').
 */
export function usePostSocialPost() {
  return trpc.socialPosts.post.useMutation();
}

// ---------------------------------------------------------------------------
// Review responses
// ---------------------------------------------------------------------------

export interface ReviewResponsesQuery {
  responses: ReviewResponse[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useReviewResponses(input?: {
  reviewId?: number;
  status?: ReviewResponse["status"];
}): ReviewResponsesQuery {
  const query = trpc.reviewResponses.list.useQuery(input ?? {}, { retry: false });
  return {
    responses: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface ReviewResponseDetailQuery {
  response: ReviewResponseDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function useReviewResponseDetail(id: number | null): ReviewResponseDetailQuery {
  const query = trpc.reviewResponses.get.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    response: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

/**
 * Draft a reply for one review. Idempotent per review: a second draft
 * returns the existing open row (created:false) instead of a duplicate.
 */
export function useDraftReviewResponse() {
  return trpc.reviewResponses.draft.useMutation();
}

/** Owner/admin approval — the only path toward sending. */
export function useApproveReviewResponse() {
  return trpc.reviewResponses.approve.useMutation();
}

export function useDeclineReviewResponse() {
  return trpc.reviewResponses.decline.useMutation();
}

/**
 * Send an APPROVED reply via Google Business. The backend refuses
 * honestly while Google Business is unconfigured ({sent:false,
 * reason:'not_configured'} — row stays 'approved').
 */
export function useSendReviewResponse() {
  return trpc.reviewResponses.send.useMutation();
}

/**
 * The underlying review for a response row. There is NO staff reviews
 * list/get endpoint — the review is resolved through the client's
 * detail (reviews section) by clientId + reviewId. Returns null while
 * the review cannot be found (e.g. the client was deleted).
 */
export function useReviewForResponse(
  clientId: number | null,
  reviewId: number | null,
): { review: ClientReview | null; isLoading: boolean } {
  const query = trpc.clients.detail.useQuery(
    { id: clientId ?? 0 },
    { retry: false, enabled: clientId !== null && reviewId !== null },
  );
  const review =
    query.data?.reviews.find((r) => r.id === reviewId) ?? null;
  return { review, isLoading: query.isLoading };
}

// ---------------------------------------------------------------------------
// Jobs + photos (draft-from-job picker, social post photo refs)
// ---------------------------------------------------------------------------

export interface JobsQuery {
  jobs: JobRow[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Jobs to draft a social post from (newest first server-side). */
export function useJobs(): JobsQuery {
  const query = trpc.requests.list.useQuery({}, { retry: false });
  return {
    jobs: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface JobPhotosQuery {
  photos: JobPhotoRow[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Real Phase 3 photos on one job (stage + caption + upload key). */
export function useJobPhotos(jobId: number | null): JobPhotosQuery {
  const query = trpc.jobPhotos.list.useQuery(
    { jobId: jobId ?? 0 },
    { retry: false, enabled: jobId !== null },
  );
  return {
    photos: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Google Business listing dry-run
// ---------------------------------------------------------------------------

export interface GoogleBusinessListingQuery {
  check: GoogleBusinessListing | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Deterministic dry-run of what HandyPro would publish to the listing. Posts nothing, reads no live listing. */
export function useGoogleBusinessListing(): GoogleBusinessListingQuery {
  const query = trpc.integrations.googleBusinessListing.useQuery(undefined, { retry: false });
  return {
    check: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
