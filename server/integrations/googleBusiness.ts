/**
 * Phase 10D — Google Business Profile adapter.
 *
 * Follows the Phase 7 adapter pattern (global fetch, env only):
 * - Env vars (exact names): GOOGLE_BUSINESS_CLIENT_ID,
 *   GOOGLE_BUSINESS_CLIENT_SECRET, GOOGLE_BUSINESS_LOCATION_ID.
 *   The CLIENT_ID / CLIENT_SECRET naming matches the Phase 7
 *   convention (QUICKBOOKS_CLIENT_ID, GOOGLE_CLIENT_ID); the
 *   LOCATION_ID names the Business Profile location the listing
 *   belongs to.
 * - Status vocabulary (Phase 7): "not_configured" (missing env) /
 *   "configured" (env present, no live probe yet) / "error" (probe
 *   failed). `liveVerified` is only ever true after a real successful
 *   probe — the status function alone never claims it.
 * - No Google Business credentials exist; the honest unconfigured path
 *   is the default until Lord provides them. The key/secret are read
 *   from process env ONLY — never stored in the DB, never returned by
 *   any router, never logged.
 * - The Business Profile APIs used here:
 *   Business Information (read a location):
 *   https://mybusinessbusinessinformation.googleapis.com/v1/{location}
 *   Business Profile review replies live behind the same OAuth client
 *   (accounts.locations.reviews.reply); no reply call exists here
 *   because no credentials exist.
 * - Social posting (Phase 10D socialPosts) has no provider yet either:
 *   `getSocialPostingStatus` reports the same honest unconfigured
 *   state with the env vars a Meta posting provider would need.
 *   Nothing is ever posted by this code.
 */
import type { FetchFn } from "./quickbooks";

export const GOOGLE_BUSINESS_API_BASE = "https://mybusinessbusinessinformation.googleapis.com/v1";
export const GOOGLE_BUSINESS_CLIENT_ID_ENV = "GOOGLE_BUSINESS_CLIENT_ID";
export const GOOGLE_BUSINESS_CLIENT_SECRET_ENV = "GOOGLE_BUSINESS_CLIENT_SECRET";
export const GOOGLE_BUSINESS_LOCATION_ID_ENV = "GOOGLE_BUSINESS_LOCATION_ID";
export const GOOGLE_BUSINESS_REQUIRED_ENV = [
  GOOGLE_BUSINESS_CLIENT_ID_ENV,
  GOOGLE_BUSINESS_CLIENT_SECRET_ENV,
  GOOGLE_BUSINESS_LOCATION_ID_ENV,
] as const;

export interface GoogleBusinessStatus {
  configured: boolean;
  missingVars: string[];
  /** Always false here — only a real probe sets it. */
  liveVerified: boolean;
  liveVerifiedAt: string | null;
}

export function getGoogleBusinessStatus(
  env: Record<string, string | undefined> = process.env,
): GoogleBusinessStatus {
  const missingVars: string[] = [];
  for (const name of GOOGLE_BUSINESS_REQUIRED_ENV) {
    if (!env[name] || String(env[name]).trim() === "") missingVars.push(name);
  }
  return {
    configured: missingVars.length === 0,
    missingVars,
    liveVerified: false,
    liveVerifiedAt: null,
  };
}

export interface GoogleBusinessProbeResult {
  ok: boolean;
  liveVerified: boolean;
  liveVerifiedAt: string | null;
  message: string | null;
}

/**
 * Live probe: a real GET of the Business Profile location. Only called
 * with credentials (an OAuth access token + a location id); without
 * either it returns the honest not-configured / oauth_not_completed
 * result — never a fake success. Mocked-fetch tested only; never run
 * live here (no credentials exist).
 */
export async function probeGoogleBusiness(opts: {
  accessToken?: string;
  locationId?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchFn;
}): Promise<GoogleBusinessProbeResult> {
  const env = opts.env ?? process.env;
  const locationId =
    opts.locationId ?? env[GOOGLE_BUSINESS_LOCATION_ID_ENV] ?? "";
  const accessToken = opts.accessToken ?? "";
  if (!locationId.trim() || !accessToken.trim()) {
    const missing = [
      ...(!locationId.trim() ? [GOOGLE_BUSINESS_LOCATION_ID_ENV] : []),
      ...(!accessToken.trim() ? ["GOOGLE_BUSINESS_ACCESS_TOKEN (OAuth — complete the Google Business OAuth flow first)"] : []),
    ];
    return {
      ok: false,
      liveVerified: false,
      liveVerifiedAt: null,
      message: `Google Business not configured: missing ${missing.join(", ")}`,
    };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = `${GOOGLE_BUSINESS_API_BASE}/${locationId}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, liveVerified: false, liveVerifiedAt: null, message: `Google Business request failed: ${message}` };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      liveVerified: false,
      liveVerifiedAt: null,
      message: `Google Business location read failed (${res.status}): ${text.slice(0, 300)}`,
    };
  }
  return { ok: true, liveVerified: true, liveVerifiedAt: new Date().toISOString(), message: null };
}

// ---------------------------------------------------------------------------
// Social posting status (no provider exists yet)
// ---------------------------------------------------------------------------

export const SOCIAL_POSTING_REQUIRED_ENV = ["FACEBOOK_PAGE_ACCESS_TOKEN", "INSTAGRAM_ACCESS_TOKEN"] as const;

export interface SocialPostingStatus {
  configured: boolean;
  missingVars: string[];
  liveVerified: boolean;
  liveVerifiedAt: string | null;
}

/**
 * Posting a social post needs a provider token per platform. Neither
 * token exists, so this always reports not_configured today. The vars
 * name what Lord would need to supply for Meta (Facebook Page /
 * Instagram) posting; no account was signed up for.
 */
export function getSocialPostingStatus(
  env: Record<string, string | undefined> = process.env,
): SocialPostingStatus {
  const missingVars: string[] = [];
  for (const name of SOCIAL_POSTING_REQUIRED_ENV) {
    if (!env[name] || String(env[name]).trim() === "") missingVars.push(name);
  }
  return {
    configured: missingVars.length === 0,
    missingVars,
    liveVerified: false,
    liveVerifiedAt: null,
  };
}
