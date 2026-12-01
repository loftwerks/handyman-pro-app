/**
 * Phase 10A — bid board data layer + screening + ingestion + pull.
 *
 * - Screening is a PURE, deterministic, explainable function
 *   (screenOpportunity): service area, bonding, license, keywords,
 *   excluded keywords. A screened-out opportunity is stored with
 *   status 'screened_out' + reasons in screeningNotes — never silently
 *   dropped. There is deliberately NO bidScreeningRules table.
 * - Every function takes `businessId` first and filters by it;
 *   single-row getters return `null`, never `undefined` (Phase 3
 *   lesson); cross-tenant reads therefore return null and the routers
 *   turn that into NOT_FOUND, never leaking existence.
 * - Money is whole DOLLARS (bonding limits, estimatedValue).
 *
 * REPO QUIRK (verified live 2026-11-29): Drizzle/mysql2 returns `json()`
 * columns as JSON *strings*, not parsed values. Every read of a JSON
 * column goes through the parse helpers below; never call `.map` on a
 * raw row's JSON field.
 */
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import {
  bidOpportunities,
  bidPullRuns,
  bidSources,
  businessBidProfile,
  type BidOpportunityStatus,
  type BidSourceKind,
  type InsertBidOpportunity,
  type InsertBidPullRun,
  type InsertBidSource,
  type InsertBusinessBidProfile,
} from "../drizzle/schema";
import { getDb } from "./db";
import {
  fetchSamOpportunities,
  getSamGovStatus,
  type SamOpportunityRow,
} from "./integrations/samGov";
import type { FetchFn } from "./integrations/quickbooks";

// ---------------------------------------------------------------------------
// JSON normalization (repo quirk — see header)
// ---------------------------------------------------------------------------

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeProfileRow<T extends { licenseTypes?: unknown; serviceStates?: unknown; keywords?: unknown; excludedKeywords?: unknown }>(
  row: T,
): T {
  return {
    ...row,
    licenseTypes: parseJsonArray(row.licenseTypes),
    serviceStates: parseJsonArray(row.serviceStates),
    keywords: parseJsonArray(row.keywords),
    excludedKeywords: parseJsonArray(row.excludedKeywords),
  };
}

function normalizeOpportunityRow<T extends { serviceArea?: unknown }>(row: T): T {
  return { ...row, serviceArea: parseJsonArray(row.serviceArea) };
}

// ---------------------------------------------------------------------------
// Screening (pure — no DB access, unit-tested)
// ---------------------------------------------------------------------------

export interface BidProfileInput {
  licenseTypes: string[];
  bondingCapacity: number | null;
  bondingSingleLimit: number | null;
  serviceStates: string[];
  serviceRadiusMiles: number | null;
  keywords: string[];
  excludedKeywords: string[];
}

export interface ScreenableOpportunity {
  state: string;
  title: string;
  description: string | null;
  bondingRequired: boolean;
  estimatedValue: number | null;
  licenseRequired: string | null;
}

export interface ScreenResult {
  verdict: "in" | "out";
  reasons: string[];
}

function contains(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

/**
 * Deterministic, explainable screening. Every 'out' verdict carries at
 * least one human-readable reason; an 'in' verdict carries none.
 * Matching is case-insensitive substring matching, in both directions
 * for licenses ("Residential Builder license required" matches the
 * profile type "residential builder", and vice versa).
 */
export function screenOpportunity(
  profile: BidProfileInput | null,
  opp: ScreenableOpportunity,
): ScreenResult {
  const reasons: string[] = [];
  if (!profile) {
    return {
      verdict: "out",
      reasons: ["No bidding profile configured for this business — set license types, bonding limits and service states first"],
    };
  }

  // 1. Service area: the opportunity's state must be served.
  const servedStates = profile.serviceStates.map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (servedStates.length === 0) {
    reasons.push("No service states configured in the bidding profile");
  } else if (!servedStates.includes(opp.state.trim().toUpperCase())) {
    reasons.push(
      `Outside service area: ${opp.state || "(no state)"} is not in the profile's service states (${servedStates.join(", ")})`,
    );
  }

  // 2. Bonding: a bonding-required job above the single-job limit is out.
  if (opp.bondingRequired) {
    if (profile.bondingSingleLimit == null) {
      reasons.push("Bonding required but no single-job bonding limit is set in the profile");
    } else if (opp.estimatedValue != null && opp.estimatedValue > profile.bondingSingleLimit) {
      reasons.push(
        `Bonding required: estimated value $${opp.estimatedValue.toLocaleString("en-US")} exceeds the single-job bonding limit $${profile.bondingSingleLimit.toLocaleString("en-US")}`,
      );
    }
  }

  // 3. License: the required license must match one of the profile's
  // license types (case-insensitive substring, either direction).
  const required = (opp.licenseRequired ?? "").trim();
  if (required !== "") {
    const types = profile.licenseTypes.map((t) => t.trim()).filter(Boolean);
    if (types.length === 0) {
      reasons.push(`License required ("${required}") but the profile lists no license types`);
    } else {
      const matched = types.some(
        (t) => contains(required, t) || contains(t, required),
      );
      if (!matched) {
        reasons.push(
          `License required ("${required}") matches none of the profile's license types (${types.join(", ")})`,
        );
      }
    }
  }

  // 4/5. Keywords: title + description are the haystack.
  const haystack = `${opp.title} ${opp.description ?? ""}`;
  const keywords = profile.keywords.map((k) => k.trim()).filter(Boolean);
  if (keywords.length > 0 && !keywords.some((k) => contains(haystack, k))) {
    reasons.push(
      `No profile keyword matches in the title/description (keywords: ${keywords.join(", ")})`,
    );
  }
  const excluded = profile.excludedKeywords.map((k) => k.trim()).filter(Boolean);
  for (const kw of excluded) {
    if (contains(haystack, kw)) {
      reasons.push(`Excluded keyword matched: "${kw}"`);
    }
  }

  return { verdict: reasons.length === 0 ? "in" : "out", reasons };
}

// ---------------------------------------------------------------------------
// Bid sources
// ---------------------------------------------------------------------------

export async function getBidSources(businessId: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(bidSources)
    .where(eq(bidSources.businessId, businessId))
    .orderBy(asc(bidSources.name), asc(bidSources.id));
}

export async function getBidSourceById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(bidSources)
    .where(and(eq(bidSources.businessId, businessId), eq(bidSources.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createBidSource(data: InsertBidSource): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(bidSources).values(data);
  return result[0].insertId;
}

export async function updateBidSource(
  businessId: number,
  id: number,
  data: Partial<InsertBidSource>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(bidSources)
    .set(data)
    .where(and(eq(bidSources.businessId, businessId), eq(bidSources.id, id)));
}

export async function deleteBidSource(businessId: number, id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .delete(bidSources)
    .where(and(eq(bidSources.businessId, businessId), eq(bidSources.id, id)));
}

// ---------------------------------------------------------------------------
// Bid opportunities
// ---------------------------------------------------------------------------

export interface BidOpportunityFilters {
  status?: BidOpportunityStatus;
  primeOrSub?: "prime" | "sub";
  state?: string;
  dueBefore?: Date;
}

export async function getBidOpportunities(businessId: number, filters?: BidOpportunityFilters) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(bidOpportunities.businessId, businessId)];
  if (filters?.status) conditions.push(eq(bidOpportunities.status, filters.status));
  if (filters?.primeOrSub) conditions.push(eq(bidOpportunities.primeOrSub, filters.primeOrSub));
  if (filters?.state) {
    conditions.push(eq(bidOpportunities.state, filters.state.trim().toUpperCase()));
  }
  if (filters?.dueBefore) conditions.push(lte(bidOpportunities.bidDueAt, filters.dueBefore));
  const rows = await db
    .select()
    .from(bidOpportunities)
    .where(and(...conditions))
    .orderBy(asc(bidOpportunities.bidDueAt), asc(bidOpportunities.id));
  return rows.map(normalizeOpportunityRow);
}

export async function getBidOpportunityById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(bidOpportunities)
    .where(and(eq(bidOpportunities.businessId, businessId), eq(bidOpportunities.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeOpportunityRow(result[0]) : null;
}

/** Raw insert (no screening) — used by ingest after it screens, and by the seed. */
export async function insertBidOpportunity(data: InsertBidOpportunity): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(bidOpportunities).values(data);
  return result[0].insertId;
}

/**
 * Create one opportunity (manual entry / staff) with screening applied
 * on create: status becomes 'screened_in' or 'screened_out' and the
 * reasons land in screeningNotes. Idempotent: a second submit with
 * the same dedupe key as an existing row (see dedupeKey, shared with
 * ingestOpportunities) returns the existing row's id instead of
 * creating a duplicate (QA D1, 2026-12-01 — a double-submitted New
 * Opportunity form must not create two rows). Returns the new or
 * existing id.
 */
export async function createScreenedOpportunity(
  businessId: number,
  data: Omit<InsertBidOpportunity, "businessId" | "status" | "screeningNotes">,
): Promise<number> {
  const duplicate = await findDuplicateBidOpportunity(businessId, {
    sourceId: data.sourceId ?? null,
    url: data.url ?? null,
    title: data.title,
    agency: data.agency,
    bidDueAt: data.bidDueAt,
  });
  if (duplicate) return duplicate.id;
  const profile = await getBidProfile(businessId);
  const verdict = screenOpportunity(profile, {
    state: data.state,
    title: data.title,
    description: data.description ?? null,
    bondingRequired: data.bondingRequired ?? false,
    estimatedValue: data.estimatedValue ?? null,
    licenseRequired: data.licenseRequired ?? null,
  });
  return insertBidOpportunity({
    ...data,
    businessId,
    status: verdict.verdict === "in" ? "screened_in" : "screened_out",
    screeningNotes: verdict.reasons.length > 0 ? verdict.reasons.join("; ") : null,
  });
}

export async function updateBidOpportunity(
  businessId: number,
  id: number,
  data: Partial<InsertBidOpportunity>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(bidOpportunities)
    .set(data)
    .where(and(eq(bidOpportunities.businessId, businessId), eq(bidOpportunities.id, id)));
}

/**
 * Re-run screening for one opportunity. Only opportunities still in
 * the screening stages (new / screened_in / screened_out) may be
 * re-screened — an opp already in the pipeline ('bid' / 'won' /
 * 'lost' / 'expired') keeps its pipeline state. Throws otherwise.
 */
export async function rescreenBidOpportunity(businessId: number, id: number) {
  const opp = await getBidOpportunityById(businessId, id);
  if (!opp) throw new Error(`Bid opportunity ${id} not found`);
  if (!["new", "screened_in", "screened_out"].includes(opp.status)) {
    throw new Error(
      `Bid opportunity ${id} is ${opp.status} — only new/screened opportunities can be re-screened`,
    );
  }
  const profile = await getBidProfile(businessId);
  const verdict = screenOpportunity(profile, {
    state: opp.state,
    title: opp.title,
    description: opp.description,
    bondingRequired: opp.bondingRequired,
    estimatedValue: opp.estimatedValue,
    licenseRequired: opp.licenseRequired,
  });
  await updateBidOpportunity(businessId, id, {
    status: verdict.verdict === "in" ? "screened_in" : "screened_out",
    screeningNotes: verdict.reasons.length > 0 ? verdict.reasons.join("; ") : null,
  });
  return getBidOpportunityById(businessId, id);
}

/** Opportunities with bidDueAt within the next `days` days (open pipeline only). */
export async function getBidDeadlines(businessId: number, days: number) {
  const db = await getDb();
  if (!db) return [];
  const now = new Date();
  const horizon = new Date(now);
  horizon.setDate(horizon.getDate() + days);
  const rows = await db
    .select()
    .from(bidOpportunities)
    .where(
      and(
        eq(bidOpportunities.businessId, businessId),
        gte(bidOpportunities.bidDueAt, now),
        lte(bidOpportunities.bidDueAt, horizon),
      ),
    )
    .orderBy(asc(bidOpportunities.bidDueAt), asc(bidOpportunities.id));
  return rows.map(normalizeOpportunityRow);
}

// ---------------------------------------------------------------------------
// Bid profile (one row per business)
// ---------------------------------------------------------------------------

export async function getBidProfile(businessId: number): Promise<BidProfileInput | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(businessBidProfile)
    .where(eq(businessBidProfile.businessId, businessId))
    .limit(1);
  if (result.length === 0) return null;
  const row = normalizeProfileRow(result[0]);
  return {
    licenseTypes: row.licenseTypes ?? [],
    bondingCapacity: row.bondingCapacity ?? null,
    bondingSingleLimit: row.bondingSingleLimit ?? null,
    serviceStates: row.serviceStates ?? [],
    serviceRadiusMiles: row.serviceRadiusMiles ?? null,
    keywords: row.keywords ?? [],
    excludedKeywords: row.excludedKeywords ?? [],
  };
}

export async function getBidProfileRow(businessId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(businessBidProfile)
    .where(eq(businessBidProfile.businessId, businessId))
    .limit(1);
  return result.length > 0 ? normalizeProfileRow(result[0]) : null;
}

export async function upsertBidProfile(
  businessId: number,
  data: Omit<InsertBusinessBidProfile, "businessId">,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const existing = await db
    .select()
    .from(businessBidProfile)
    .where(eq(businessBidProfile.businessId, businessId))
    .limit(1);
  if (existing.length > 0) {
    await db
      .update(businessBidProfile)
      .set(data)
      .where(eq(businessBidProfile.id, existing[0].id));
    return;
  }
  await db.insert(businessBidProfile).values({ ...data, businessId });
}

// ---------------------------------------------------------------------------
// Ingestion (dedupe + screening)
// ---------------------------------------------------------------------------

export type IngestRow = Omit<
  InsertBidOpportunity,
  "businessId" | "sourceId" | "status" | "screeningNotes" | "id" | "createdAt" | "updatedAt"
>;

export interface IngestResult {
  inserted: number;
  duplicates: number;
  screenedIn: number;
  screenedOut: number;
}

export function dedupeKey(row: { sourceId: number | null; url: string | null; title: string; agency: string; bidDueAt: Date }): string {
  if (row.sourceId != null && row.url) return `url:${row.sourceId}:${row.url}`;
  // Truncate to seconds: MySQL TIMESTAMP stores no fractional seconds,
  // so a DB round-trip drops milliseconds — without this, a re-ingested
  // row would never match the stored one.
  const due = row.bidDueAt instanceof Date ? row.bidDueAt : new Date(row.bidDueAt);
  const truncated = new Date(Math.floor(due.getTime() / 1000) * 1000);
  return `tad:${row.title.trim().toLowerCase()}|${row.agency.trim().toLowerCase()}|${truncated.toISOString()}`;
}

/**
 * Find an existing opportunity in this business with the same dedupe
 * key as the candidate, or null. Shared by manual create
 * (createScreenedOpportunity) and, via the identical key, by ingest.
 */
export async function findDuplicateBidOpportunity(
  businessId: number,
  candidate: { sourceId: number | null; url: string | null; title: string; agency: string; bidDueAt: Date },
) {
  const key = dedupeKey(candidate);
  const existing = await getBidOpportunities(businessId);
  return (
    existing.find(
      (e) =>
        dedupeKey({
          sourceId: e.sourceId,
          url: e.url,
          title: e.title,
          agency: e.agency,
          bidDueAt: e.bidDueAt,
        }) === key,
    ) ?? null
  );
}

/**
 * Ingest rows for one business + source. Dedupes by (sourceId + url)
 * or (title + agency + bidDueAt) within the business; inserts new rows
 * as 'screened_in' / 'screened_out' (screening runs on insert — nothing
 * stays 'new' after ingest). Returns the counts.
 */
export async function ingestOpportunities(
  businessId: number,
  rows: IngestRow[],
  sourceId: number | null,
): Promise<IngestResult> {
  const profile = await getBidProfile(businessId);
  const existing = await getBidOpportunities(businessId);
  const seen = new Set(
    existing.map((e) =>
      dedupeKey({
        sourceId: e.sourceId,
        url: e.url,
        title: e.title,
        agency: e.agency,
        bidDueAt: e.bidDueAt,
      }),
    ),
  );
  let inserted = 0;
  let duplicates = 0;
  let screenedIn = 0;
  let screenedOut = 0;
  for (const row of rows) {
    const key = dedupeKey({
      sourceId,
      url: row.url ?? null,
      title: row.title,
      agency: row.agency,
      bidDueAt: row.bidDueAt,
    });
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    const verdict = screenOpportunity(profile, {
      state: row.state,
      title: row.title,
      description: row.description ?? null,
      bondingRequired: row.bondingRequired ?? false,
      estimatedValue: row.estimatedValue ?? null,
      licenseRequired: row.licenseRequired ?? null,
    });
    await insertBidOpportunity({
      ...row,
      businessId,
      sourceId,
      status: verdict.verdict === "in" ? "screened_in" : "screened_out",
      screeningNotes: verdict.reasons.length > 0 ? verdict.reasons.join("; ") : null,
    });
    inserted += 1;
    if (verdict.verdict === "in") screenedIn += 1;
    else screenedOut += 1;
  }
  return { inserted, duplicates, screenedIn, screenedOut };
}

// ---------------------------------------------------------------------------
// Pull runs (per-day dedupe + honest run log)
// ---------------------------------------------------------------------------

export async function createBidPullRun(data: InsertBidPullRun): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(bidPullRuns).values(data);
  return result[0].insertId;
}

export async function getLatestBidPullRun(businessId: number, sourceId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(bidPullRuns)
    .where(and(eq(bidPullRuns.businessId, businessId), eq(bidPullRuns.sourceId, sourceId)))
    .orderBy(desc(bidPullRuns.pulledAt), desc(bidPullRuns.id))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getBidPullRuns(businessId: number, sourceId?: number) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(bidPullRuns.businessId, businessId)];
  if (sourceId != null) conditions.push(eq(bidPullRuns.sourceId, sourceId));
  return db
    .select()
    .from(bidPullRuns)
    .where(and(...conditions))
    .orderBy(desc(bidPullRuns.pulledAt), desc(bidPullRuns.id))
    .limit(50);
}

/** Per-day dedupe (Phase 9 automationRuns pattern): already pulled this source today? */
export async function hasBidPullRunToday(businessId: number, sourceId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(bidPullRuns)
    .where(
      and(
        eq(bidPullRuns.businessId, businessId),
        eq(bidPullRuns.sourceId, sourceId),
        gte(bidPullRuns.pulledAt, startOfDay),
      ),
    );
  return (rows[0]?.count ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Pull orchestration (scheduler daily pull + admin pullNow share this)
// ---------------------------------------------------------------------------

export interface PullSourceResult {
  sourceId: number;
  status: "ok" | "skipped" | "error";
  inserted: number;
  duplicates: number;
  screenedIn: number;
  screenedOut: number;
  /** Honest reason for skipped/error (e.g. not_configured, already pulled today). */
  note: string | null;
  missingVars?: string[];
}

export interface PullSourceOptions {
  /** Admin pullNow bypasses the per-day dedupe; the scheduler never sets this. */
  force?: boolean;
  fetchImpl?: FetchFn;
  env?: Record<string, string | undefined>;
}

async function recordRun(
  businessId: number,
  sourceId: number,
  result: Omit<PullSourceResult, "sourceId">,
): Promise<void> {
  try {
    await createBidPullRun({
      businessId,
      sourceId,
      status: result.status,
      inserted: result.inserted,
      duplicates: result.duplicates,
      screenedIn: result.screenedIn,
      screenedOut: result.screenedOut,
      note: result.note,
    });
  } catch (error) {
    console.error(`[BidBoard] Failed to record pull run for source ${sourceId}:`, error);
  }
}

const EMPTY_COUNTS = { inserted: 0, duplicates: 0, screenedIn: 0, screenedOut: 0 };

/**
 * Pull one source. Never throws for expected states (disabled,
 * unconfigured, already pulled today, fetch failure) — those are
 * recorded as skipped/error runs and returned honestly. Throws only
 * when the source row itself does not exist in this business (the
 * router turns that into NOT_FOUND before calling).
 *
 * SAM.gov pull window: yesterday's postings through today (the daily
 * scheduler pull catches everything posted since the last pull).
 */
export async function pullBidSource(
  businessId: number,
  sourceId: number,
  opts: PullSourceOptions = {},
): Promise<PullSourceResult> {
  const source = await getBidSourceById(businessId, sourceId);
  if (!source) throw new Error(`Bid source ${sourceId} not found`);

  if (!source.enabled) {
    const result: PullSourceResult = {
      sourceId,
      status: "skipped",
      ...EMPTY_COUNTS,
      note: `Source "${source.name}" is disabled`,
    };
    await recordRun(businessId, sourceId, result);
    return result;
  }

  if (source.kind !== "sam_gov") {
    const result: PullSourceResult = {
      sourceId,
      status: "skipped",
      ...EMPTY_COUNTS,
      note: `Source kind "${source.kind}" has no automated pull — opportunities are entered manually`,
    };
    await recordRun(businessId, sourceId, result);
    return result;
  }

  if (!opts.force && (await hasBidPullRunToday(businessId, sourceId))) {
    const result: PullSourceResult = {
      sourceId,
      status: "skipped",
      ...EMPTY_COUNTS,
      note: "Already pulled today — per-day dedupe",
    };
    // Deliberately NOT recorded: a dedupe skip is not a pull attempt.
    return result;
  }

  const env = opts.env ?? process.env;
  const status = getSamGovStatus(env);
  if (!status.configured) {
    // Sync the stored flag to the env truth (best-effort).
    try {
      await updateBidSource(businessId, sourceId, { apiKeyConfigured: false });
    } catch (error) {
      console.error(`[BidBoard] Failed to sync apiKeyConfigured for source ${sourceId}:`, error);
    }
    const result: PullSourceResult = {
      sourceId,
      status: "skipped",
      ...EMPTY_COUNTS,
      note: "SAM.gov not configured: SAM_API_KEY is not set in server env",
      missingVars: status.missingVars,
    };
    await recordRun(businessId, sourceId, result);
    return result;
  }

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const fetched = await fetchSamOpportunities({
    apiKey: env.SAM_API_KEY ?? "",
    postedFrom: yesterday,
    postedTo: today,
    limit: 100,
    fetchImpl: opts.fetchImpl,
  });
  if (!fetched.ok) {
    const result: PullSourceResult = {
      sourceId,
      status: "error",
      ...EMPTY_COUNTS,
      note: fetched.reason === "not_configured" ? "SAM.gov not configured" : fetched.message,
      ...(fetched.reason === "not_configured" ? { missingVars: fetched.missingVars } : {}),
    };
    await recordRun(businessId, sourceId, result);
    return result;
  }

  const counts = await ingestOpportunities(businessId, fetched.opportunities, sourceId);
  try {
    await updateBidSource(businessId, sourceId, {
      apiKeyConfigured: true,
      lastPulledAt: new Date(),
    });
  } catch (error) {
    console.error(`[BidBoard] Failed to stamp lastPulledAt for source ${sourceId}:`, error);
  }
  const result: PullSourceResult = {
    sourceId,
    status: "ok",
    ...counts,
    note: `Pulled ${fetched.totalRecords} SAM.gov posting(s) for the window; ${counts.inserted} new`,
  };
  await recordRun(businessId, sourceId, result);
  return result;
}

export interface PullBusinessResult {
  sourcesExamined: number;
  pulled: number;
  skipped: number;
  errors: number;
  inserted: number;
  duplicates: number;
  screenedIn: number;
  screenedOut: number;
  results: PullSourceResult[];
}

/**
 * Daily pull for one business: every ENABLED sam_gov source, once per
 * day (per-day dedupe). Never throws — a failure in one source is an
 * error result, never a tick failure. Called from the scheduler tick.
 */
export async function pullBidSourcesForBusiness(
  businessId: number,
  opts: PullSourceOptions = {},
): Promise<PullBusinessResult> {
  const sources = (await getBidSources(businessId)).filter(
    (s) => s.enabled && s.kind === "sam_gov",
  );
  const results: PullSourceResult[] = [];
  for (const source of sources) {
    try {
      results.push(await pullBidSource(businessId, source.id, opts));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[BidBoard] Pull failed for source ${source.id}:`, error);
      const result: PullSourceResult = {
        sourceId: source.id,
        status: "error",
        ...EMPTY_COUNTS,
        note: message,
      };
      await recordRun(businessId, source.id, result);
      results.push(result);
    }
  }
  return {
    sourcesExamined: results.length,
    pulled: results.filter((r) => r.status === "ok").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    errors: results.filter((r) => r.status === "error").length,
    inserted: results.reduce((sum, r) => sum + r.inserted, 0),
    duplicates: results.reduce((sum, r) => sum + r.duplicates, 0),
    screenedIn: results.reduce((sum, r) => sum + r.screenedIn, 0),
    screenedOut: results.reduce((sum, r) => sum + r.screenedOut, 0),
    results,
  };
}

/** SAM.gov source status for one source row (env truth + last successful pull). */
export async function getBidSourceStatus(
  businessId: number,
  sourceId: number,
  env: Record<string, string | undefined> = process.env,
): Promise<{
  id: number;
  name: string;
  kind: BidSourceKind;
  enabled: boolean;
  configured: boolean;
  missingVars: string[];
  liveVerified: boolean;
  liveVerifiedAt: string | null;
  lastPulledAt: Date | null;
} | null> {
  const source = await getBidSourceById(businessId, sourceId);
  if (!source) return null;
  if (source.kind === "sam_gov") {
    const sam = getSamGovStatus(env);
    // liveVerified = a real pull succeeded at some point (the latest
    // 'ok' run — a later skipped/error run does not un-verify it).
    const runs = await getBidPullRuns(businessId, sourceId);
    const latestOk = runs.find((r) => r.status === "ok");
    const liveVerified = latestOk != null;
    return {
      id: source.id,
      name: source.name,
      kind: source.kind,
      enabled: source.enabled,
      configured: sam.configured,
      missingVars: sam.missingVars,
      liveVerified,
      liveVerifiedAt: liveVerified ? latestOk.pulledAt.toISOString() : null,
      lastPulledAt: source.lastPulledAt,
    };
  }
  // Non-SAM sources need no key: configured = the stored flag (manual
  // entry always works when enabled).
  return {
    id: source.id,
    name: source.name,
    kind: source.kind,
    enabled: source.enabled,
    configured: source.kind === "manual" ? true : source.apiKeyConfigured,
    missingVars: [],
    liveVerified: false,
    liveVerifiedAt: null,
    lastPulledAt: source.lastPulledAt,
  };
}
