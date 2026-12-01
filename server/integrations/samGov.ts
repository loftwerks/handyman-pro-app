/**
 * Phase 10A — SAM.gov opportunities adapter (api.sam.gov, v2 search).
 *
 * Real fetch-based client (Phase 2/7 proxy lesson: global fetch, not
 * Node https). No live account exists; the honest unconfigured path is
 * the default until SAM_API_KEY exists in server env. The key is read
 * from process env ONLY — never stored in the DB, never returned by any
 * router, never logged.
 *
 * Status vocabulary (Phase 7): "not_configured" (no key) / "configured"
 * (key present, no live probe yet) / "error" (probe failed).
 * liveVerified is only ever true after a real successful probe
 * (probeSamGov / a successful pull) — the status function alone never
 * claims it.
 *
 * SAM dates are MM/DD/YYYY in the query string. The probe is a real GET
 * to /opportunities/v2/search with a 1-day window and limit 1.
 */
import type { FetchFn } from "./quickbooks";

export const SAM_API_BASE = "https://api.sam.gov/opportunities/v2/search";
export const SAM_API_KEY_ENV = "SAM_API_KEY";

export interface SamGovStatus {
  configured: boolean;
  missingVars: string[];
  /** Always false here — only a real probe (probeSamGov / a pull) sets it. */
  liveVerified: boolean;
  liveVerifiedAt: string | null;
}

export function getSamGovStatus(env: Record<string, string | undefined> = process.env): SamGovStatus {
  const missingVars: string[] = [];
  if (!env[SAM_API_KEY_ENV] || String(env[SAM_API_KEY_ENV]).trim() === "") {
    missingVars.push(SAM_API_KEY_ENV);
  }
  return {
    configured: missingVars.length === 0,
    missingVars,
    liveVerified: false,
    liveVerifiedAt: null,
  };
}

/** A SAM.gov opportunity normalised to the bidOpportunities fields. */
export interface SamOpportunityRow {
  title: string;
  agency: string;
  location: string;
  state: string;
  serviceArea: string[];
  description: string | null;
  naicsCode: string | null;
  setAside: string | null;
  primeOrSub: "prime" | "sub";
  gcName: string | null;
  bidDueAt: Date;
  postedAt: Date | null;
  estimatedValue: number | null;
  bondingRequired: boolean;
  licenseRequired: string | null;
  url: string | null;
}

export interface FetchSamOptions {
  apiKey: string;
  /** Inclusive, MM/DD/YYYY or a Date. */
  postedFrom: string | Date;
  postedTo: string | Date;
  naicsCode?: string;
  limit?: number;
  fetchImpl?: FetchFn;
}

export type FetchSamResult =
  | { ok: true; opportunities: SamOpportunityRow[]; totalRecords: number }
  | { ok: false; reason: "not_configured"; missingVars: string[] }
  | { ok: false; reason: "error"; message: string };

function toSamDate(value: string | Date): string {
  if (typeof value === "string") return value;
  const m = value.getMonth() + 1;
  const d = value.getDate();
  return `${m.toString().padStart(2, "0")}/${d.toString().padStart(2, "0")}/${value.getFullYear()}`;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * Map one SAM record to a normalised row. SAM's placeOfPerformance is
 * {city: {code, name}, state: {code, name}}; the agency is the
 * department name; set-aside is typeOfSetAside.description. Anything
 * missing degrades to null/empty — never invented. A record with no
 * parseable responseDeadLine is skipped by the caller (it has no bid
 * deadline, so it cannot be screened or listed by due date).
 */
export function mapSamOpportunity(raw: Record<string, unknown>): SamOpportunityRow | null {
  const title = asNonEmptyString(raw.title) ?? "Untitled SAM.gov opportunity";
  const agency =
    asNonEmptyString(raw.departmentName) ??
    asNonEmptyString(raw.agency) ??
    asNonEmptyString(raw.subTier) ??
    "Unknown agency";
  const pop = (raw.placeOfPerformance ?? {}) as Record<string, unknown>;
  const city = ((pop.city ?? {}) as Record<string, unknown>).name;
  const stateObj = ((pop.state ?? {}) as Record<string, unknown>).code;
  const state = typeof stateObj === "string" && stateObj.trim() !== "" ? stateObj.trim().toUpperCase() : "";
  const cityName = typeof city === "string" && city.trim() !== "" ? city.trim() : "";
  const location = [cityName, state].filter(Boolean).join(", ") || "Unknown location";
  const setAsideObj = raw.typeOfSetAside as Record<string, unknown> | undefined;
  const deadlineRaw = asNonEmptyString(raw.responseDeadLine);
  const bidDueAt = deadlineRaw ? new Date(deadlineRaw) : null;
  if (!bidDueAt || Number.isNaN(bidDueAt.getTime())) return null;
  const postedRaw = asNonEmptyString(raw.postedDate);
  const postedAt = postedRaw ? new Date(postedRaw) : null;
  return {
    title,
    agency,
    location,
    state,
    serviceArea: [],
    description: asNonEmptyString(raw.description),
    naicsCode: asNonEmptyString(raw.naicsCode),
    setAside:
      (setAsideObj ? asNonEmptyString(setAsideObj.description) ?? asNonEmptyString(setAsideObj.code) : null) ??
      asNonEmptyString(raw.typeOfSetAsideDescription),
    primeOrSub: "prime",
    gcName: null,
    bidDueAt,
    postedAt: postedAt && !Number.isNaN(postedAt.getTime()) ? postedAt : null,
    estimatedValue: null,
    bondingRequired: false,
    licenseRequired: null,
    url: asNonEmptyString(raw.uiLink),
  };
}

function buildSearchUrl(opts: FetchSamOptions): string {
  const params = new URLSearchParams({
    api_key: opts.apiKey,
    postedFrom: toSamDate(opts.postedFrom),
    postedTo: toSamDate(opts.postedTo),
    limit: String(opts.limit ?? 25),
  });
  if (opts.naicsCode) params.set("naicsCode", opts.naicsCode);
  return `${SAM_API_BASE}?${params.toString()}`;
}

/**
 * Fetch SAM.gov opportunities for a posted-date window. Returns the
 * honest not_configured result when no key is supplied (the caller
 * decides whether to throw or record a skipped run — this function
 * never throws for a missing key). Throws on network / non-2xx /
 * unparsable responses so the caller can record an honest error run.
 */
export async function fetchSamOpportunities(opts: FetchSamOptions): Promise<FetchSamResult> {
  if (!opts.apiKey || opts.apiKey.trim() === "") {
    return { ok: false, reason: "not_configured", missingVars: [SAM_API_KEY_ENV] };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = buildSearchUrl(opts);
  let res: Response;
  try {
    res = await fetchImpl(url, { method: "GET" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "error", message: `SAM.gov request failed: ${message}` };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      reason: "error",
      message: `SAM.gov search failed (${res.status}): ${text.slice(0, 300)}`,
    };
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, reason: "error", message: "SAM.gov returned an unparsable response" };
  }
  const body = (json ?? {}) as Record<string, unknown>;
  const rawRows = Array.isArray(body.opportunitiesData) ? body.opportunitiesData : [];
  const opportunities: SamOpportunityRow[] = [];
  for (const raw of rawRows) {
    const mapped = mapSamOpportunity(raw as Record<string, unknown>);
    if (mapped) opportunities.push(mapped);
  }
  const totalRecords =
    typeof body.totalRecords === "number" ? body.totalRecords : opportunities.length;
  return { ok: true, opportunities, totalRecords };
}

export interface SamProbeResult {
  ok: boolean;
  liveVerified: boolean;
  liveVerifiedAt: string | null;
  message: string | null;
}

/**
 * Live probe: a real GET with a 1-day window and limit 1. On HTTP 200
 * with a JSON body, liveVerified is true with a timestamp. On any
 * failure the result carries the message — never a fake success.
 */
export async function probeSamGov(opts: {
  apiKey?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchFn;
}): Promise<SamProbeResult> {
  const apiKey = opts.apiKey ?? opts.env?.[SAM_API_KEY_ENV] ?? process.env[SAM_API_KEY_ENV] ?? "";
  if (!apiKey || apiKey.trim() === "") {
    return {
      ok: false,
      liveVerified: false,
      liveVerifiedAt: null,
      message: `SAM.gov not configured: missing ${SAM_API_KEY_ENV}`,
    };
  }
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const result = await fetchSamOpportunities({
    apiKey,
    postedFrom: yesterday,
    postedTo: today,
    limit: 1,
    fetchImpl: opts.fetchImpl,
  });
  if (!result.ok) {
    return {
      ok: false,
      liveVerified: false,
      liveVerifiedAt: null,
      message: result.reason === "not_configured" ? `Missing ${SAM_API_KEY_ENV}` : result.message,
    };
  }
  return {
    ok: true,
    liveVerified: true,
    liveVerifiedAt: new Date().toISOString(),
    message: null,
  };
}
