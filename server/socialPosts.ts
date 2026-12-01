/**
 * Phase 10D — social post drafts from real job photos (Phase 3).
 *
 * The draft generator is DETERMINISTIC (rules-based — never labelled
 * AI) and builds only from real data: the job's service/category, the
 * client's location (city/state/ZIP), and the job's real Phase 3 photo
 * upload keys. It NEVER uses the client name: no consent/shareable flag
 * exists on clients (Phase 5/3 store none), so the name is left out
 * entirely until Lord decides how consent is captured — see
 * phase10d-backend-notes.md. It never invents a price, testimonial,
 * metric, or result claim, and never invents a photo: only photos that
 * exist on the job are referenced, by upload key. Missing data becomes
 * a NAMED placeholder and the draft is flagged `needsReview: true`
 * (computed, not a column) — the 10C follow-up pattern.
 *
 * Approval gate (same hard rule as 10C follow-ups): a post may only
 * move to 'posted' after explicit owner/admin approval AND only when a
 * posting provider is configured. No provider exists today
 * (getSocialPostingStatus always reports not_configured), so `post`
 * always refuses honestly and the row stays 'approved'. Nothing is
 * ever actually posted by this code.
 *
 * TENANCY (Phase 8): every function takes `businessId` first;
 * single-row getters return null, never undefined.
 */
import * as db from "./db";
import type { SocialPost, SocialPostPlatform, SocialPostStatus } from "../drizzle/schema";
import { getSocialPostingStatus } from "./integrations/googleBusiness";

// ---------------------------------------------------------------------------
// Pure draft generator
// ---------------------------------------------------------------------------

export interface SocialPostDraftInput {
  businessName: string;
  /** Service/category name, e.g. "Plumbing" — null when unknown. */
  serviceName?: string | null;
  /** Job title, e.g. "Fix leaky faucet" — null when unknown. */
  jobTitle?: string | null;
  /** Client city/state/ZIP — each null when unknown. */
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  /** Real photos on the job, in display order. */
  photos: { storageKey: string; stage: "before" | "during" | "after"; caption: string | null }[];
  platforms: SocialPostPlatform[];
}

export interface SocialPostDraft {
  body: string;
  /** True when any named placeholder was used — the owner must review. */
  needsReview: boolean;
  photoKeys: string[];
}

/**
 * PURE: build the draft body from real job data only. The client name
 * is deliberately never used (no consent flag exists — see header).
 */
export function buildSocialPostDraft(input: SocialPostDraftInput): SocialPostDraft {
  let needsReview = false;
  const service = input.serviceName ?? input.jobTitle ?? null;
  const serviceText = service ?? "[service not recorded]";
  if (!service) needsReview = true;
  const location = [input.city, input.state].filter(Boolean).join(", ");
  const locationText = location !== "" ? location : (input.zipCode ?? "[location not recorded]");
  if (location === "" && !input.zipCode) needsReview = true;

  const lines: string[] = [
    `Another ${serviceText} job wrapped up in ${locationText}!`,
    "",
    `— ${input.businessName}`,
  ];
  const photoKeys: string[] = [];
  const before = input.photos.filter((p) => p.stage === "before");
  const after = input.photos.filter((p) => p.stage === "after");
  const during = input.photos.filter((p) => p.stage === "during");
  const photoLine = (label: string, photos: { storageKey: string }[]) =>
    photos.length > 0
      ? `${label}: ${photos.map((p) => p.storageKey).join(", ")}`
      : `${label}: [no ${label.toLowerCase()} photo yet]`;
  lines.push("", photoLine("Before", before), photoLine("After", after));
  if (during.length > 0) lines.push(photoLine("During", during));
  for (const p of [...before, ...during, ...after]) photoKeys.push(p.storageKey);
  if (before.length === 0 || after.length === 0) needsReview = true;
  if (input.photos.length === 0) needsReview = true;

  return { body: lines.join("\n"), needsReview, photoKeys };
}

// ---------------------------------------------------------------------------
// CRUD + approval gate (DB-backed, via server/db.ts)
// ---------------------------------------------------------------------------

/** Draft a social post from a real job + its real photos. Throws when the job does not exist. */
export async function draftSocialPost(
  businessId: number,
  jobId: number,
  platforms: SocialPostPlatform[],
): Promise<{ post: SocialPost; needsReview: boolean }> {
  const job = await db.getServiceRequestById(businessId, jobId);
  if (!job) throw new Error(`Service request ${jobId} not found`);
  const settings = await db.getBusinessSettings(businessId);
  const businessName = settings?.businessName ?? "HandyPro";
  const client = await db.getClientById(businessId, job.clientId);
  const categories = await db.getServiceCategories(businessId);
  const serviceName = job.categoryId
    ? (categories.find((c) => c.id === job.categoryId)?.name ?? null)
    : null;
  const photos = await db.getJobPhotos(businessId, jobId);
  const draft = buildSocialPostDraft({
    businessName,
    serviceName,
    jobTitle: job.title,
    city: client?.city ?? null,
    state: client?.state ?? null,
    zipCode: client?.zipCode ?? null,
    photos: photos.map((p) => ({ storageKey: p.storageKey, stage: p.stage, caption: p.caption })),
    platforms,
  });
  const id = await db.createSocialPost({
    businessId,
    jobId,
    photoKeys: draft.photoKeys,
    body: draft.body,
    platforms,
    status: "draft",
  });
  const post = await db.getSocialPostById(businessId, id);
  if (!post) throw new Error("Failed to create social post");
  return { post, needsReview: draft.needsReview };
}

/** Schedule a draft for a future time (owner/admin). Only from 'draft'. */
export async function scheduleSocialPost(
  businessId: number,
  id: number,
  scheduledFor: Date,
): Promise<SocialPost | null> {
  const row = await db.getSocialPostById(businessId, id);
  if (!row) throw new Error(`Social post ${id} not found`);
  if (row.status !== "draft") {
    throw new Error(`Social post ${id} is ${row.status} — only drafts can be scheduled`);
  }
  return db.updateSocialPost(businessId, id, { status: "scheduled", scheduledFor });
}

/** Approve a draft / scheduled post (owner/admin). Only from 'draft' or 'scheduled'. */
export async function approveSocialPost(businessId: number, id: number, approvedByUserId: number): Promise<SocialPost | null> {
  const row = await db.getSocialPostById(businessId, id);
  if (!row) throw new Error(`Social post ${id} not found`);
  if (row.status !== "draft" && row.status !== "scheduled") {
    throw new Error(`Social post ${id} is ${row.status} — only drafts or scheduled posts can be approved`);
  }
  return db.updateSocialPost(businessId, id, {
    status: "approved",
    approvedByUserId,
    approvedAt: new Date(),
  });
}

/** Decline a draft / scheduled / approved post (owner/admin). */
export async function declineSocialPost(businessId: number, id: number): Promise<SocialPost | null> {
  const row = await db.getSocialPostById(businessId, id);
  if (!row) throw new Error(`Social post ${id} not found`);
  if (row.status !== "draft" && row.status !== "scheduled" && row.status !== "approved") {
    throw new Error(`Social post ${id} is ${row.status} — only drafts, scheduled or approved posts can be declined`);
  }
  return db.updateSocialPost(businessId, id, { status: "declined" });
}

export type PostSocialPostResult =
  | { posted: true; providerPostId: string | null }
  | { posted: false; reason: "not_configured"; missingVars: string[] };

/**
 * Post an APPROVED social post. Refuses honestly when no posting
 * provider is configured (row stays 'approved' — never 'posted' or
 * 'failed' on a config refusal). 'posted' is set only after a real
 * provider accepts the post, so it is unreachable until credentials
 * exist. Never throws for expected states.
 */
export async function postSocialPost(
  businessId: number,
  id: number,
  env: Record<string, string | undefined> = process.env,
): Promise<PostSocialPostResult> {
  const row = await db.getSocialPostById(businessId, id);
  if (!row) throw new Error(`Social post ${id} not found`);
  if (row.status !== "approved") {
    throw new Error(`Social post ${id} is ${row.status} — only approved posts can be posted`);
  }
  const status = getSocialPostingStatus(env);
  if (!status.configured) {
    return { posted: false, reason: "not_configured", missingVars: status.missingVars };
  }
  // No provider client exists yet (no credentials have ever been
  // supplied): a configured env with no posting implementation is an
  // honest dead end, not a silent success.
  return { posted: false, reason: "not_configured", missingVars: ["SOCIAL_POSTING_PROVIDER"] };
}

export type { SocialPostStatus };
