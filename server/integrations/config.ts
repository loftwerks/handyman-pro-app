/**
 * Phase 7 — integration configuration.
 *
 * Secrets and provider credentials come from PROCESS ENV ONLY — never
 * from files, never committed, never returned by any router. This module
 * only READS env and reports which required variables are present; it
 * never logs a value. The DB-backed `integrationSettings` table holds
 * only non-secret admin choices (enabled, sender identity, reminder
 * lead times); see server/db.ts for those getters.
 *
 * Status vocabulary (enforced by the service layer, never free text):
 * - "not_configured": required env vars are missing.
 * - "configured": env vars are present (credentials exist, but no live
 *   probe has succeeded — this is NOT "connected").
 * - "error": the most recent live probe failed.
 * "connected" / live-verified is only ever claimed with a timestamped
 * successful probe (liveVerifiedAt).
 */

export type IntegrationKey = "quickbooks" | "google_calendar" | "twilio" | "sendgrid" | "google_maps" | "google_business";

export const INTEGRATION_KEYS: IntegrationKey[] = [
  "quickbooks",
  "google_calendar",
  "twilio",
  "sendgrid",
  "google_maps",
  "google_business",
];

export type IntegrationStatusValue = "not_configured" | "configured" | "error";

/** Required env vars per integration. Optional vars are listed separately. */
export const INTEGRATION_REQUIRED_ENV: Record<IntegrationKey, string[]> = {
  quickbooks: ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET"],
  google_calendar: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  twilio: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"],
  sendgrid: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"],
  google_maps: ["GOOGLE_MAPS_API_KEY"],
  // Phase 10D — Google Business Profile. CLIENT_ID / CLIENT_SECRET
  // follow the Phase 7 naming convention; LOCATION_ID names the
  // Business Profile location the listing belongs to.
  google_business: ["GOOGLE_BUSINESS_CLIENT_ID", "GOOGLE_BUSINESS_CLIENT_SECRET", "GOOGLE_BUSINESS_LOCATION_ID"],
};

export const INTEGRATION_OPTIONAL_ENV: Record<IntegrationKey, string[]> = {
  quickbooks: ["QUICKBOOKS_REDIRECT_URI", "QUICKBOOKS_ENVIRONMENT", "QUICKBOOKS_REALM_ID"],
  google_calendar: ["GOOGLE_REDIRECT_URI", "GOOGLE_CALENDAR_ID"],
  twilio: [],
  sendgrid: ["SENDGRID_FROM_NAME"],
  google_maps: [],
  google_business: ["GOOGLE_BUSINESS_REDIRECT_URI"],
};

export interface EnvConfig {
  integration: IntegrationKey;
  /** True when every required env var is present and non-empty. */
  configured: boolean;
  missingEnvVars: string[];
  presentEnvVars: string[];
}

export function getEnvConfig(integration: IntegrationKey, env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const required = INTEGRATION_REQUIRED_ENV[integration];
  const missingEnvVars = required.filter((name) => !env[name] || String(env[name]).trim() === "");
  const presentEnvVars = required.filter((name) => env[name] && String(env[name]).trim() !== "");
  return { integration, configured: missingEnvVars.length === 0, missingEnvVars, presentEnvVars };
}

export function getAllEnvConfigs(env: NodeJS.ProcessEnv = process.env): Record<IntegrationKey, EnvConfig> {
  return {
    quickbooks: getEnvConfig("quickbooks", env),
    google_calendar: getEnvConfig("google_calendar", env),
    twilio: getEnvConfig("twilio", env),
    sendgrid: getEnvConfig("sendgrid", env),
    google_maps: getEnvConfig("google_maps", env),
    google_business: getEnvConfig("google_business", env),
  };
}

/** QuickBooks environment: "sandbox" (default) or "production". */
export function quickBooksEnvironment(env: NodeJS.ProcessEnv = process.env): "sandbox" | "production" {
  return env.QUICKBOOKS_ENVIRONMENT === "production" ? "production" : "sandbox";
}

export function quickBooksApiBase(env: NodeJS.ProcessEnv = process.env): string {
  return quickBooksEnvironment(env) === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";
}

export const QUICKBOOKS_OAUTH_AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
export const QUICKBOOKS_OAUTH_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_OAUTH_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
export const SENDGRID_API_BASE = "https://api.sendgrid.com/v3";
export const GOOGLE_MAPS_API_BASE = "https://maps.googleapis.com/maps/api";

/** Twilio API base for one account (Basic auth with SID + auth token). */
export function twilioApiBase(accountSid: string): string {
  return `https://api.twilio.com/2010-04-01/Accounts/${accountSid}`;
}

export function twilioBasicAuth(accountSid: string, authToken: string): string {
  return `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`;
}
