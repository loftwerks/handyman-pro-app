/**
 * Phase 10D — deterministic reply drafts for client reviews (Phase 5).
 *
 * The generator is DETERMINISTIC (rules-based — never labelled AI) and
 * builds only from the review's real content: the rating, the feedback
 * text, and the job title. 4–5 stars get a thank-you draft; 1–3 stars
 * get a courteous "please contact us" draft that never admits fault
 * for specifics not stated in the review. No customer name beyond what
 * the review carries, no invented facts, no invented apology for
 * specifics not in the review. Missing contact details become a named
 * placeholder and the draft is flagged `needsReview: true` (computed,
 * not a column) — the 10C follow-up pattern.
 *
 * Approval gate (same hard rule as 10C): a response may only move to
 * 'sent' after explicit owner/admin approval AND only via a configured
 * provider (Google Business reply — no credentials exist), so `send`
 * always refuses honestly with not_configured and the row stays
 * 'approved'. Nothing is ever actually sent by this code.
 *
 * TENANCY (Phase 8): every function takes `businessId` first;
 * single-row getters return null, never undefined.
 */
import * as db from "./db";
import type { ReviewResponse } from "../drizzle/schema";
import { getGoogleBusinessStatus } from "./integrations/googleBusiness";

// ---------------------------------------------------------------------------
// Pure draft generator
// ---------------------------------------------------------------------------

export interface ReviewResponseDraftInput {
  businessName: string;
  rating: number;
  feedback?: string | null;
  /** Job title, e.g. "Fix leaky faucet" — null when unknown. */
  jobTitle?: string | null;
  /** Business contact details for the "please contact us" draft. */
  businessPhone?: string | null;
  businessEmail?: string | null;
}

export interface ReviewResponseDraft {
  body: string;
  /** True when any named placeholder was used — the owner must review. */
  needsReview: boolean;
}

/**
 * PURE: build the reply body from the review's real content only.
 * Positive (4–5 stars) → thank-you; 1–3 stars → courteous contact-us
 * draft that never admits fault for specifics not stated.
 */
export function buildReviewResponseDraft(input: ReviewResponseDraftInput): ReviewResponseDraft {
  const job = input.jobTitle ?? "your recent job";
  let needsReview = false;
  if (input.rating >= 4) {
    return {
      body:
        `Thank you so much for the kind words about ${job}! ` +
        `We're glad you're happy with the work, and we appreciate you taking the time to share it.\n\n` +
        `— ${input.businessName}`,
      needsReview,
    };
  }
  const contact = input.businessPhone ?? input.businessEmail ?? null;
  if (!contact) needsReview = true;
  const contactText = contact ?? "[no business phone or email on file]";
  return {
    body:
      `Thank you for letting us know about your experience with ${job}. ` +
      `We're sorry the work didn't meet your expectations. ` +
      `Please contact us at ${contactText} so we can talk it through and make it right.\n\n` +
      `— ${input.businessName}`,
    needsReview,
  };
}

// ---------------------------------------------------------------------------
// CRUD + approval gate (DB-backed, via server/db.ts)
// ---------------------------------------------------------------------------

/**
 * Draft a reply for one review. Idempotent per review: an open
 * (draft/approved) response is returned as-is instead of creating a
 * duplicate. Throws when the review does not exist.
 */
export async function draftReviewResponse(
  businessId: number,
  reviewId: number,
): Promise<{ response: ReviewResponse; needsReview: boolean; created: boolean }> {
  const existing = await db.getOpenReviewResponseByReviewId(businessId, reviewId);
  if (existing) return { response: existing, needsReview: false, created: false };
  const review = await db.getReviewById(businessId, reviewId);
  if (!review) throw new Error(`Review ${reviewId} not found`);
  const settings = await db.getBusinessSettings(businessId);
  const businessName = settings?.businessName ?? "HandyPro";
  const job = await db.getServiceRequestById(businessId, review.serviceRequestId);
  const draft = buildReviewResponseDraft({
    businessName,
    rating: review.rating,
    feedback: review.feedback,
    jobTitle: job?.title ?? null,
    businessPhone: settings?.phone ?? null,
    businessEmail: settings?.email ?? null,
  });
  const id = await db.createReviewResponse({
    businessId,
    reviewId,
    clientId: review.clientId,
    serviceRequestId: review.serviceRequestId,
    body: draft.body,
    status: "draft",
  });
  const response = await db.getReviewResponseById(businessId, id);
  if (!response) throw new Error("Failed to create review response");
  return { response, needsReview: draft.needsReview, created: true };
}

/** Approve a draft response (owner/admin). Only from 'draft'. */
export async function approveReviewResponse(
  businessId: number,
  id: number,
  approvedByUserId: number,
): Promise<ReviewResponse | null> {
  const row = await db.getReviewResponseById(businessId, id);
  if (!row) throw new Error(`Review response ${id} not found`);
  if (row.status !== "draft") {
    throw new Error(`Review response ${id} is ${row.status} — only drafts can be approved`);
  }
  return db.updateReviewResponse(businessId, id, {
    status: "approved",
    approvedByUserId,
    approvedAt: new Date(),
  });
}

/** Decline a draft / approved response (owner/admin). */
export async function declineReviewResponse(businessId: number, id: number): Promise<ReviewResponse | null> {
  const row = await db.getReviewResponseById(businessId, id);
  if (!row) throw new Error(`Review response ${id} not found`);
  if (row.status !== "draft" && row.status !== "approved") {
    throw new Error(`Review response ${id} is ${row.status} — only drafts or approved responses can be declined`);
  }
  return db.updateReviewResponse(businessId, id, { status: "declined" });
}

export type SendReviewResponseResult =
  | { sent: true; providerMessageId: string | null }
  | { sent: false; reason: "not_configured"; missingVars: string[] };

/**
 * Send an APPROVED review response via Google Business. Refuses
 * honestly when Google Business is not configured (row stays
 * 'approved' — never 'sent' on a config refusal). 'sent' is set only
 * after a real provider accepts the reply, so it is unreachable until
 * credentials exist. Never throws for expected states.
 */
export async function sendReviewResponse(
  businessId: number,
  id: number,
  env: Record<string, string | undefined> = process.env,
): Promise<SendReviewResponseResult> {
  const row = await db.getReviewResponseById(businessId, id);
  if (!row) throw new Error(`Review response ${id} not found`);
  if (row.status !== "approved") {
    throw new Error(`Review response ${id} is ${row.status} — only approved responses can be sent`);
  }
  const status = getGoogleBusinessStatus(env);
  if (!status.configured) {
    return { sent: false, reason: "not_configured", missingVars: status.missingVars };
  }
  // Configured env but no reply client exists yet (no OAuth token flow
  // for Google Business has ever been completed): an honest dead end,
  // not a silent success.
  return { sent: false, reason: "not_configured", missingVars: ["GOOGLE_BUSINESS_ACCESS_TOKEN (OAuth — complete the Google Business OAuth flow first)"] };
}
