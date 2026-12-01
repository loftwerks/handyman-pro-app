/**
 * Phase 10D — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase10d.ts deliberately: that file imports the tRPC
 * client, which pulls the expo / react-native chain that vitest cannot
 * load (no `@/` alias in the vitest run). These helpers are imported by
 * both the screens (via lib/phase10d.ts, which re-exports them) and the
 * unit tests (tests/phase10d-app.test.ts, directly).
 *
 * MIRRORS (the server is the authority — these never write anything):
 * - Pipeline stages / order mirror the extended leads.status enum in
 *   drizzle/schema.ts (10D: "bid" | "contract" | "completed" added) and
 *   the rule table in server/pipeline.ts (nextPipelineStage). "lost"
 *   is terminal and outside the forward order. Manual advance options
 *   mirror pipeline.applyEvent: each event needs the linked source
 *   record (opportunity / estimate / job) — an option only exists
 *   when the lead carries that link.
 * - Lead sources mirror the leads.source enum (drizzle/schema.ts):
 *   booking / portal / manual / instant_quote / phone / bid.
 * - Social-post / review-response statuses and approval gates mirror
 *   server/socialPosts.ts + server/reviewResponses.ts: approve only
 *   from draft (responses) or draft/scheduled (posts); decline from
 *   draft/scheduled/approved (posts) or draft/approved (responses);
 *   schedule only from draft; post/send ONLY when approved. An
 *   unconfigured post/send returns {posted:false, reason:
 *   'not_configured'} / {sent:false, reason:'not_configured'} and the
 *   row STAYS 'approved' — never 'posted'/'sent' on a config refusal.
 * - The Google Business honesty label mirrors getGoogleBusinessStatus
 *   in server/integrations/googleBusiness.ts: "Connected" is shown
 *   ONLY when liveVerifiedAt is present; configured-but-unverified
 *   says so, and not_configured names the exact missing env vars.
 * - The listing-check summary mirrors getGoogleBusinessListingCheck
 *   in server/integrations/service.ts: a deterministic dry-run, never
 *   a live read — it reports what HandyPro would publish, with
 *   ready/missing counts.
 *
 * HONESTY: every draft here is deterministic and rules-based — nothing
 * labels it AI. No helper fabricates a post, a reply, a delivery, or a
 * client name: social drafts never use the client name (no consent
 * flag exists — see phase10d-backend-notes.md), and unconfigured
 * post/send attempts are labelled unavailable with the reason, never
 * "posted"/"sent".
 */

// ---------------------------------------------------------------------------
// Lead pipeline (Phase 5 leads + 10D stages)
// ---------------------------------------------------------------------------

/** Forward pipeline order — "lost" is terminal and outside this order. */
export const PIPELINE_ORDER = ["new", "contacted", "quoted", "bid", "contract", "won", "completed"] as const;

export type PipelineStage = (typeof PIPELINE_ORDER)[number] | "lost";

/** All lead statuses, forward order first, "lost" last (mirrors LEAD_STATUSES in lib/phase5.ts). */
export const PIPELINE_STAGES: readonly PipelineStage[] = [...PIPELINE_ORDER, "lost"];

export function pipelineStageLabel(status: string | null | undefined): string {
  switch (status) {
    case "new":
      return "New";
    case "contacted":
      return "Contacted";
    case "quoted":
      return "Quoted";
    case "bid":
      return "Bid";
    case "contract":
      return "Contract";
    case "won":
      return "Won";
    case "completed":
      return "Completed";
    case "lost":
      return "Lost";
    default:
      return status ? String(status) : "Unknown";
  }
}

export type LeadSource = "booking" | "portal" | "manual" | "instant_quote" | "phone" | "bid";

export function leadSourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "booking":
      return "Booking";
    case "portal":
      return "Portal";
    case "manual":
      return "Manual";
    case "instant_quote":
      return "Instant quote";
    case "phone":
      return "Phone";
    case "bid":
      return "Bid board";
    default:
      return source ? String(source) : "Unknown";
  }
}

/** Split a lead's message field into verbatim lines (the audit trail lives there). */
export function splitLeadNoteLines(message: string | null | undefined): string[] {
  if (!message) return [];
  return message
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

const DATED_LINE_RE = /^\[\d{4}-\d{2}-\d{2}\]/;

/** Only the dated audit lines (arrival + pipeline events), verbatim. */
export function pipelineNoteLines(message: string | null | undefined): string[] {
  return splitLeadNoteLines(message).filter((line) => DATED_LINE_RE.test(line));
}

/** The most recent dated audit line, or null when the lead has none yet. */
export function lastPipelineNoteLine(message: string | null | undefined): string | null {
  const lines = pipelineNoteLines(message);
  return lines.length > 0 ? lines[lines.length - 1] : null;
}

// ---------------------------------------------------------------------------
// Manual pipeline advance (wired to pipeline.applyEvent — never local-only)
// ---------------------------------------------------------------------------

export type PipelineEvent =
  | "opportunity_tracked"
  | "opportunity_won"
  | "estimate_approved"
  | "job_created"
  | "job_completed";

export interface PipelineAdvanceOption {
  event: PipelineEvent;
  /** Button label for the manual advance. */
  label: string;
  source: { kind: "opportunity" | "estimate" | "job"; id: number };
}

export interface PipelineAdvanceLead {
  status: string | null | undefined;
  bidOpportunityId: number | null | undefined;
  estimateId: number | null | undefined;
  serviceRequestId: number | null | undefined;
}

/**
 * The manual advance options for one lead, from its stage and its
 * linked records. Mirrors the rule table in server/pipeline.ts:
 * - opportunity_tracked: new/contacted/quoted + a linked opportunity → "bid".
 * - opportunity_won: "bid" + a linked opportunity → "contract".
 * - estimate_approved: "bid"/"quoted" + a linked estimate → "contract".
 * - job_created: "bid" + a linked job → "contract".
 * - job_completed: "bid"/"contract"/"won" + a linked job → "completed".
 * A lead with no linked records has no manual advance — the pipeline
 * moves on its own when the real event happens (estimate approved,
 * job created/completed, bid board status change).
 */
export function nextPipelineEvents(lead: PipelineAdvanceLead): PipelineAdvanceOption[] {
  const options: PipelineAdvanceOption[] = [];
  const status = lead.status ?? null;
  if (
    (status === "new" || status === "contacted" || status === "quoted") &&
    lead.bidOpportunityId != null
  ) {
    options.push({
      event: "opportunity_tracked",
      label: "Mark opportunity tracked",
      source: { kind: "opportunity", id: lead.bidOpportunityId },
    });
  }
  if (status === "bid" && lead.bidOpportunityId != null) {
    options.push({
      event: "opportunity_won",
      label: "Mark opportunity won",
      source: { kind: "opportunity", id: lead.bidOpportunityId },
    });
  }
  if ((status === "bid" || status === "quoted") && lead.estimateId != null) {
    options.push({
      event: "estimate_approved",
      label: "Mark estimate approved",
      source: { kind: "estimate", id: lead.estimateId },
    });
  }
  if (status === "bid" && lead.serviceRequestId != null) {
    options.push({
      event: "job_created",
      label: "Mark job created",
      source: { kind: "job", id: lead.serviceRequestId },
    });
  }
  if (
    (status === "bid" || status === "contract" || status === "won") &&
    lead.serviceRequestId != null
  ) {
    options.push({
      event: "job_completed",
      label: "Mark job completed",
      source: { kind: "job", id: lead.serviceRequestId },
    });
  }
  return options;
}

/** Plain-language label for a pipeline.applyEvent result — never claims a move that didn't happen. */
export function pipelineApplyResultLabel(result: {
  changed: boolean;
  from: string;
  to: string;
}): string {
  if (!result.changed) {
    return `No change — the lead is already at (or past) the stage this event would move it to (${pipelineStageLabel(result.from)}). No note was added.`;
  }
  return `Moved from ${pipelineStageLabel(result.from)} to ${pipelineStageLabel(result.to)} — a dated note was added to the lead.`;
}

// ---------------------------------------------------------------------------
// Social posts
// ---------------------------------------------------------------------------

export type SocialPostStatus = "draft" | "scheduled" | "approved" | "posted" | "declined";

export const SOCIAL_POST_STATUSES: readonly SocialPostStatus[] = [
  "draft",
  "scheduled",
  "approved",
  "posted",
  "declined",
];

export function socialPostStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "scheduled":
      return "Scheduled";
    case "approved":
      return "Approved";
    case "posted":
      return "Posted";
    case "declined":
      return "Declined";
    default:
      return status ? String(status) : "Unknown";
  }
}

export type SocialPostPlatform = "facebook" | "instagram";

export const SOCIAL_POST_PLATFORMS: readonly SocialPostPlatform[] = ["facebook", "instagram"];

export function socialPostPlatformLabel(platform: string | null | undefined): string {
  switch (platform) {
    case "facebook":
      return "Facebook";
    case "instagram":
      return "Instagram";
    default:
      return platform ? String(platform) : "Unknown";
  }
}

/** Approve is allowed only from 'draft' or 'scheduled' (server/socialPosts.ts). */
export function canApproveSocialPost(status: string | null | undefined): boolean {
  return status === "draft" || status === "scheduled";
}

/** Decline is allowed from 'draft', 'scheduled' or 'approved'. */
export function canDeclineSocialPost(status: string | null | undefined): boolean {
  return status === "draft" || status === "scheduled" || status === "approved";
}

/** Schedule is allowed only from 'draft'. */
export function canScheduleSocialPost(status: string | null | undefined): boolean {
  return status === "draft";
}

/** Post is allowed ONLY when the row is 'approved' — the hard gate. */
export function canPostSocialPost(status: string | null | undefined): boolean {
  return status === "approved";
}

/** Scheduled posts first (they are waiting on the owner), then newest first. */
export function sortSocialPosts<T extends { status: string; createdAt: Date | string; id: number }>(
  posts: T[],
): T[] {
  return [...posts].sort((a, b) => {
    const aPending = a.status === "scheduled" ? 0 : 1;
    const bPending = b.status === "scheduled" ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });
}

/** pendingCount counts 'scheduled' rows (server/db.ts countPendingSocialPosts). */
export function pendingSocialCountLabel(count: number): string {
  if (count <= 0) return "Nothing scheduled";
  return count === 1 ? "Scheduled: 1" : `Scheduled: ${count}`;
}

/** Plain-language label for a socialPosts.post result — never a fake "posted". */
export type SocialPostResult =
  | { posted: true; providerPostId?: string | null }
  | { posted: false; reason: "not_configured"; missingVars?: string[] };

export function socialPostResultLabel(result: SocialPostResult): string {
  if (result.posted) return "Posted — the provider accepted the post.";
  const vars =
    result.missingVars && result.missingVars.length > 0
      ? ` Missing: ${result.missingVars.join(", ")}.`
      : "";
  return `Not posted — no posting provider is configured.${vars} The post stays approved; nothing went out.`;
}

/** Plain-language label for a socialPosts.draft result (needsReview = placeholders were used). */
export function socialDraftResultLabel(result: { needsReview: boolean; created?: boolean }): string {
  if (result.needsReview) {
    return "Draft created — it uses placeholders for missing job details, so review it before approving.";
  }
  return "Draft created from the job's real photos and details.";
}

export function photoStageLabel(stage: string | null | undefined): string {
  switch (stage) {
    case "before":
      return "Before";
    case "during":
      return "During";
    case "after":
      return "After";
    default:
      return stage ? String(stage) : "Unknown";
  }
}

// ---------------------------------------------------------------------------
// Social post scheduling form (mirrors socialPosts.schedule {id, scheduledFor})
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface ScheduleFormInput {
  date: string;
  time: string;
}

/** Returns validation errors (empty = valid). Format only — the backend accepts any date. */
export function validateScheduleForm(input: ScheduleFormInput): string[] {
  const errors: string[] = [];
  if (!DATE_RE.test(input.date.trim())) errors.push("Date must be YYYY-MM-DD, e.g. 2026-12-05.");
  if (!TIME_RE.test(input.time.trim())) errors.push("Time must be HH:MM (24-hour, e.g. 09:30).");
  return errors;
}

/** Build the scheduledFor Date from a valid form, or null when the form is invalid. */
export function parseScheduleDateTime(input: ScheduleFormInput): Date | null {
  if (validateScheduleForm(input).length > 0) return null;
  const d = new Date(`${input.date.trim()}T${input.time.trim()}:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---------------------------------------------------------------------------
// Draft-from-job form (mirrors socialPosts.draft {jobId, platforms})
// ---------------------------------------------------------------------------

export interface DraftFromJobFormInput {
  jobId: number | null | undefined;
  platforms: string[];
}

/** A draft needs a job and at least one platform (the server requires 1–2). */
export function validateDraftFromJobForm(input: DraftFromJobFormInput): string[] {
  const errors: string[] = [];
  if (input.jobId == null) errors.push("Pick a job to draft from.");
  if (!input.platforms || input.platforms.length === 0) errors.push("Pick at least one platform.");
  else if (input.platforms.length > 2) errors.push("Pick at most two platforms.");
  else if (input.platforms.some((p) => p !== "facebook" && p !== "instagram")) {
    errors.push("Platforms are Facebook and Instagram only.");
  }
  return errors;
}

// ---------------------------------------------------------------------------
// No client name in social drafts (no consent flag exists — see header)
// ---------------------------------------------------------------------------

/** True when `name` appears in `text` as a whole word (case-insensitive). */
export function mentionsName(text: string | null | undefined, name: string | null | undefined): boolean {
  if (!text || !name) return false;
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  return new RegExp(`\\b${escaped}\\b`, "i").test(text);
}

// ---------------------------------------------------------------------------
// Review responses
// ---------------------------------------------------------------------------

export type ReviewResponseStatus = "draft" | "approved" | "sent" | "declined";

export const REVIEW_RESPONSE_STATUSES: readonly ReviewResponseStatus[] = [
  "draft",
  "approved",
  "sent",
  "declined",
];

export function reviewResponseStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "approved":
      return "Approved";
    case "sent":
      return "Sent";
    case "declined":
      return "Declined";
    default:
      return status ? String(status) : "Unknown";
  }
}

/** Approve is allowed only from 'draft' (server/reviewResponses.ts). */
export function canApproveReviewResponse(status: string | null | undefined): boolean {
  return status === "draft";
}

/** Decline is allowed from 'draft' or 'approved'. */
export function canDeclineReviewResponse(status: string | null | undefined): boolean {
  return status === "draft" || status === "approved";
}

/** Send is allowed ONLY when the row is 'approved' — the hard gate. */
export function canSendReviewResponse(status: string | null | undefined): boolean {
  return status === "approved";
}

/** Drafts first (they are waiting on the owner), then newest first. */
export function sortReviewResponses<T extends { status: string; createdAt: Date | string; id: number }>(
  responses: T[],
): T[] {
  return [...responses].sort((a, b) => {
    const aPending = a.status === "draft" ? 0 : 1;
    const bPending = b.status === "draft" ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });
}

/** Plain-language label for a reviewResponses.send result — never a fake "sent". */
export type ReviewResponseSendResult =
  | { sent: true; providerMessageId?: string | null }
  | { sent: false; reason: "not_configured"; missingVars?: string[] };

export function reviewResponseSendResultLabel(result: ReviewResponseSendResult): string {
  if (result.sent) return "Sent — the provider accepted the reply.";
  const vars =
    result.missingVars && result.missingVars.length > 0
      ? ` Missing: ${result.missingVars.join(", ")}.`
      : "";
  return `Not sent — Google Business is not connected.${vars} The reply stays approved; nothing went out.`;
}

/** "5 of 5 stars" — the rating as the owner sees it on the review. */
export function reviewStarsText(rating: number | null | undefined): string {
  if (rating == null) return "No rating";
  return `${rating} of 5 stars`;
}

// ---------------------------------------------------------------------------
// Google Business (status + listing dry-run)
// ---------------------------------------------------------------------------

export const GOOGLE_BUSINESS_REQUIRED_VARS = [
  "GOOGLE_BUSINESS_CLIENT_ID",
  "GOOGLE_BUSINESS_CLIENT_SECRET",
  "GOOGLE_BUSINESS_LOCATION_ID",
] as const;

export interface GoogleBusinessStatusInput {
  configured: boolean;
  status: string;
  missingVars: string[];
  liveVerifiedAt: Date | string | null | undefined;
}

/**
 * "Connected" only when liveVerifiedAt is present (Phase 7 rule).
 * Configured-but-unverified says so; not_configured names the missing
 * env vars. The liveVerified flag on the server is always false until
 * a real probe succeeds.
 */
export function googleBusinessStatusLabel(status: GoogleBusinessStatusInput): string {
  if (!status.configured || status.status === "not_configured") {
    const missing = status.missingVars.length > 0 ? ` — missing: ${status.missingVars.join(", ")}` : "";
    return `Not connected${missing}`;
  }
  if (status.liveVerifiedAt) {
    return `Connected — verified ${formatShortDateTime(status.liveVerifiedAt)}`;
  }
  return "Configured — not yet verified by a live probe";
}

/** Short date-time, e.g. "Dec 1, 2026, 10:00 AM". Null-safe (never renders "Invalid Date"). */
export function formatShortDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export interface ListingCheckSummaryInput {
  ok: boolean;
  reason?: string | null;
  readyCount: number;
  missingCount: number;
}

/** One-line summary of the listing dry-run: ready/missing counts, or the honest refusal. */
export function listingCheckSummary(check: ListingCheckSummaryInput): string {
  if (!check.ok) {
    return check.reason === "not_configured"
      ? "Listing check unavailable — Google Business is not configured."
      : "Listing check unavailable.";
  }
  const total = check.readyCount + check.missingCount;
  if (total === 0) return "Nothing to check yet.";
  return `Ready ${check.readyCount} of ${total} — ${check.missingCount} missing.`;
}
