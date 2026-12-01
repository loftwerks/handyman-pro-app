/**
 * Phase 7 — integration service (status, probes, OAuth, sync, routing).
 *
 * The honesty contract lives here:
 * - `status` is only ever "not_configured" | "configured" | "error".
 * - "live verified" is a timestamped fact (liveVerifiedAt) set only by
 *   a successful real probe in testConnection — never by the mere
 *   presence of credentials.
 * - Sync functions return `{ synced: false, reason }` instead of
 *   throwing for the expected unconfigured / OAuth-incomplete cases;
 *   only genuine provider errors throw after being recorded as failed.
 */

import * as db from "../db";
import {
  getEnvConfig,
  INTEGRATION_KEYS,
  quickBooksEnvironment,
  type IntegrationKey,
  type IntegrationStatusValue,
} from "./config";
import {
  buildQuickBooksAuthUrl,
  exchangeQuickBooksCode,
  refreshQuickBooksToken,
  invoiceToQuickBooks,
  paymentToQuickBooks,
  clientToQuickBooks,
  qbCreateCustomer,
  qbCreateInvoice,
  qbCreatePayment,
  qbProbeCompany,
  type QbApiOptions,
} from "./quickbooks";
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  refreshGoogleToken,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
  queryFreeBusy,
  googleProbeCalendarList,
  jobToCalendarEvent,
  freeBusyToWarnings,
  type CalendarJobInput,
  type GoogleCalendarEvent,
} from "./googleCalendar";
import { sendGridProbeScopes } from "./sendgrid";
import { twilioProbeAccount } from "./twilio";
import { getGoogleBusinessStatus, probeGoogleBusiness } from "./googleBusiness";
import { geocodeAddress, distanceMatrix, orderStopsByMatrix, totalRouteSeconds, type RouteStopInput } from "./maps";
import type { FetchFn } from "./quickbooks";
import { dayWindowInZone } from "../scheduling";
import type { IntegrationSettings } from "../../drizzle/schema";

export interface ServiceOptions {
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
}

function envOf(opts?: ServiceOptions): NodeJS.ProcessEnv {
  return opts?.env ?? process.env;
}

// ---------------------------------------------------------------------------
// Status + settings
// ---------------------------------------------------------------------------

export interface IntegrationStatus {
  integration: IntegrationKey;
  status: IntegrationStatusValue;
  /** Env credentials present. */
  configured: boolean;
  missingEnvVars: string[];
  /** Admin-enabled in settings (default true when no settings row). */
  enabled: boolean;
  /** An OAuth token is stored (QuickBooks / Google Calendar only). */
  oauthConnected: boolean;
  /** True only when a live probe has succeeded (see liveVerifiedAt). */
  liveVerified: boolean;
  liveVerifiedAt: string | null;
  lastTestAt: string | null;
  lastTestStatus: string | null;
  lastTestError: string | null;
  senderName: string | null;
  senderEmail: string | null;
  senderPhone: string | null;
  reminderLeadHours: number | null;
  config: Record<string, string> | null;
}

export async function getIntegrationStatus(
  businessId: number,
  integration: IntegrationKey,
  opts?: ServiceOptions,
): Promise<IntegrationStatus> {
  const env = envOf(opts);
  const cfg = getEnvConfig(integration, env);
  const settings = await db.getIntegrationSettings(businessId, integration);
  const token =
    integration === "quickbooks" || integration === "google_calendar" || integration === "google_business"
      ? await db.getIntegrationToken(businessId, integration)
      : null;
  let status: IntegrationStatusValue = "not_configured";
  if (cfg.configured) {
    status = settings?.lastTestStatus === "failed" ? "error" : "configured";
  }
  return {
    integration,
    status,
    configured: cfg.configured,
    missingEnvVars: cfg.missingEnvVars,
    enabled: settings?.enabled ?? true,
    // != (not !==): a partial mock may return undefined where the real
    // getter returns null — both mean "no token stored".
    oauthConnected: token != null,
    liveVerified: settings?.liveVerifiedAt != null,
    liveVerifiedAt: settings?.liveVerifiedAt ? new Date(settings.liveVerifiedAt).toISOString() : null,
    lastTestAt: settings?.lastTestAt ? new Date(settings.lastTestAt).toISOString() : null,
    lastTestStatus: settings?.lastTestStatus ?? null,
    lastTestError: settings?.lastTestError ?? null,
    senderName: settings?.senderName ?? null,
    senderEmail: settings?.senderEmail ?? null,
    senderPhone: settings?.senderPhone ?? null,
    reminderLeadHours: settings?.reminderLeadHours ?? null,
    config: (settings?.configJson as Record<string, string> | null) ?? null,
  };
}

export async function getAllIntegrationStatuses(businessId: number, opts?: ServiceOptions): Promise<IntegrationStatus[]> {
  const out: IntegrationStatus[] = [];
  for (const key of INTEGRATION_KEYS) out.push(await getIntegrationStatus(businessId, key, opts));
  return out;
}

export interface UpdateIntegrationSettingsInput {
  enabled?: boolean;
  senderName?: string | null;
  senderEmail?: string | null;
  senderPhone?: string | null;
  reminderLeadHours?: number | null;
  config?: Record<string, string> | null;
}

/** Update the NON-SECRET settings for one integration. Secrets are never accepted here. */
export async function updateIntegrationSettings(
  businessId: number,
  integration: IntegrationKey,
  input: UpdateIntegrationSettingsInput,
): Promise<IntegrationSettings | null> {
  return db.upsertIntegrationSettings(businessId, integration, {
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.senderName !== undefined ? { senderName: input.senderName } : {}),
    ...(input.senderEmail !== undefined ? { senderEmail: input.senderEmail } : {}),
    ...(input.senderPhone !== undefined ? { senderPhone: input.senderPhone } : {}),
    ...(input.reminderLeadHours !== undefined ? { reminderLeadHours: input.reminderLeadHours } : {}),
    ...(input.config !== undefined ? { configJson: input.config } : {}),
  });
}

/** Default reminder lead time (hours) from integration settings; null when neither integration sets one. */
export async function getDefaultReminderLeadHours(businessId: number): Promise<number | null> {
  for (const key of ["sendgrid", "twilio"] as IntegrationKey[]) {
    const settings = await db.getIntegrationSettings(businessId, key);
    if (settings?.reminderLeadHours != null) return settings.reminderLeadHours;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Live connection probes (testConnection)
// ---------------------------------------------------------------------------

export interface TestConnectionResult {
  ok: boolean;
  integration: IntegrationKey;
  status: IntegrationStatusValue;
  detail: string;
  liveVerifiedAt: string | null;
}

async function recordProbe(
  businessId: number,
  integration: IntegrationKey,
  ok: boolean,
  error: string | null,
): Promise<void> {
  const now = new Date();
  await db.upsertIntegrationSettings(businessId, integration, {
    lastTestAt: now,
    lastTestStatus: ok ? "ok" : "failed",
    lastTestError: error,
    ...(ok ? { liveVerifiedAt: now } : {}),
  });
}

/**
 * Real live probe per integration. Never claims "connected" without a
 * successful probe. OAuth integrations without a stored token return
 * ok:false with reason "oauth_not_completed" (and do NOT record a
 * failed probe — incomplete setup is not an error).
 */
export async function testConnection(
  businessId: number,
  integration: IntegrationKey,
  opts?: ServiceOptions,
): Promise<TestConnectionResult> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const cfg = getEnvConfig(integration, env);
  if (!cfg.configured) {
    const detail = `Not configured: missing ${cfg.missingEnvVars.join(", ")} in the server environment.`;
    await recordProbe(businessId, integration, false, detail);
    return { ok: false, integration, status: "not_configured", detail, liveVerifiedAt: null };
  }

  try {
    let detail = "";
    if (integration === "sendgrid") {
      const scopes = await sendGridProbeScopes({ apiKey: env.SENDGRID_API_KEY as string, fetchImpl });
      detail = `SendGrid API key valid (${scopes.length} scopes granted).`;
    } else if (integration === "twilio") {
      const name = await twilioProbeAccount({
        accountSid: env.TWILIO_ACCOUNT_SID as string,
        authToken: env.TWILIO_AUTH_TOKEN as string,
        fetchImpl,
      });
      detail = `Twilio account reachable (${name}).`;
    } else if (integration === "google_maps") {
      const result = await geocodeAddress({
        apiKey: env.GOOGLE_MAPS_API_KEY as string,
        address: "1600 Amphitheatre Parkway, Mountain View, CA",
        fetchImpl,
      });
      if (!result) throw new Error("Google Maps probe address returned no results.");
      detail = `Google Maps geocoding works (probe: ${result.formattedAddress}).`;
    } else if (integration === "google_business") {
      const token = await getValidGoogleBusinessToken(businessId, opts);
      const locationId = env.GOOGLE_BUSINESS_LOCATION_ID as string;
      const probe = await probeGoogleBusiness({ accessToken: token.accessToken, locationId, fetchImpl });
      if (!probe.ok) throw new Error(probe.message ?? "Google Business probe failed.");
      detail = `Google Business location reachable (${locationId}).`;
    } else if (integration === "quickbooks") {
      const token = await getValidQuickBooksToken(businessId, opts);
      const company = await qbProbeCompany({ ...token, fetchImpl, env });
      detail = `QuickBooks reachable (${company}, ${quickBooksEnvironment(env)}).`;
    } else {
      const token = await getValidGoogleToken(businessId, opts);
      const count = await googleProbeCalendarList({ accessToken: token.accessToken, fetchImpl });
      detail = `Google Calendar reachable (${count} calendar(s) listed).`;
    }
    await recordProbe(businessId, integration, true, null);
    const status = await getIntegrationStatus(businessId, integration, opts);
    return { ok: true, integration, status: "configured", detail, liveVerifiedAt: status.liveVerifiedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("oauth_not_completed")) {
      return {
        ok: false,
        integration,
        status: "configured",
        detail: message.replace("oauth_not_completed: ", ""),
        liveVerifiedAt: null,
      };
    }
    await recordProbe(businessId, integration, false, message);
    return { ok: false, integration, status: "error", detail: message, liveVerifiedAt: null };
  }
}

// ---------------------------------------------------------------------------
// OAuth (authorization-code flow; callbacks live in webhooks.ts)
// ---------------------------------------------------------------------------

export function getQuickBooksAuthUrl(state: string, opts?: ServiceOptions): string | null {
  const env = envOf(opts);
  const clientId = env.QUICKBOOKS_CLIENT_ID;
  const redirectUri = env.QUICKBOOKS_REDIRECT_URI;
  if (!clientId || !redirectUri) return null;
  return buildQuickBooksAuthUrl({ clientId, redirectUri, state });
}

export function getGoogleAuthUrl(state: string, opts?: ServiceOptions): string | null {
  const env = envOf(opts);
  const clientId = env.GOOGLE_CLIENT_ID;
  const redirectUri = env.GOOGLE_REDIRECT_URI;
  if (!clientId || !redirectUri) return null;
  return buildGoogleAuthUrl({ clientId, redirectUri, state });
}

export async function handleQuickBooksCallback(businessId: number, code: string, opts?: ServiceOptions): Promise<{ realmId: string | null }> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const tokens = await exchangeQuickBooksCode({
    code,
    redirectUri: env.QUICKBOOKS_REDIRECT_URI as string,
    clientId: env.QUICKBOOKS_CLIENT_ID as string,
    clientSecret: env.QUICKBOOKS_CLIENT_SECRET as string,
    fetchImpl,
  });
  const realmId = tokens.realmId ?? (env.QUICKBOOKS_REALM_ID as string | undefined) ?? null;
  await db.upsertIntegrationToken(businessId, "quickbooks", {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    tokenType: tokens.token_type,
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    scope: null,
    realmId,
  });
  return { realmId };
}

export async function handleGoogleCallback(businessId: number, code: string, opts?: ServiceOptions): Promise<void> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const tokens = await exchangeGoogleCode({
    code,
    redirectUri: env.GOOGLE_REDIRECT_URI as string,
    clientId: env.GOOGLE_CLIENT_ID as string,
    clientSecret: env.GOOGLE_CLIENT_SECRET as string,
    fetchImpl,
  });
  const existing = await db.getIntegrationToken(businessId, "google_calendar");
  await db.upsertIntegrationToken(businessId, "google_calendar", {
    accessToken: tokens.access_token,
    // Google only returns a refresh token on the first consent; keep the stored one when absent.
    refreshToken: tokens.refresh_token ?? existing?.refreshToken ?? null,
    tokenType: tokens.token_type,
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    scope: tokens.scope ?? null,
    realmId: null,
  });
}

/** Valid QuickBooks credentials (refreshing the access token when expired). Throws oauth_not_completed / not_configured. */
export async function getValidQuickBooksToken(businessId: number, opts?: ServiceOptions): Promise<QbApiOptions> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const cfg = getEnvConfig("quickbooks", env);
  if (!cfg.configured) throw new Error(`not_configured: missing ${cfg.missingEnvVars.join(", ")}`);
  const stored = await db.getIntegrationToken(businessId, "quickbooks");
  if (!stored) throw new Error("oauth_not_completed: QuickBooks OAuth has not been completed — connect QuickBooks first (no live account is linked yet).");
  const realmId = stored.realmId ?? (env.QUICKBOOKS_REALM_ID as string | undefined);
  if (!realmId) throw new Error("oauth_not_completed: QuickBooks realm (company) id is unknown — complete the OAuth flow first.");
  const expired = !stored.expiresAt || stored.expiresAt.getTime() - Date.now() < 60_000;
  if (expired && stored.refreshToken) {
    const fresh = await refreshQuickBooksToken({
      refreshToken: stored.refreshToken,
      clientId: env.QUICKBOOKS_CLIENT_ID as string,
      clientSecret: env.QUICKBOOKS_CLIENT_SECRET as string,
      fetchImpl,
    });
    await db.upsertIntegrationToken(businessId, "quickbooks", {
      accessToken: fresh.access_token,
      refreshToken: fresh.refresh_token,
      tokenType: fresh.token_type,
      expiresAt: new Date(Date.now() + fresh.expires_in * 1000),
      scope: stored.scope,
      realmId: fresh.realmId ?? realmId,
    });
    return { accessToken: fresh.access_token, realmId: fresh.realmId ?? realmId, env };
  }
  if (expired) throw new Error("oauth_not_completed: QuickBooks access token expired and no refresh token is stored — reconnect QuickBooks.");
  return { accessToken: stored.accessToken, realmId, env };
}

/** Valid Google access token (refreshing when expired). Throws oauth_not_completed / not_configured. */
export async function getValidGoogleToken(businessId: number, opts?: ServiceOptions): Promise<{ accessToken: string }> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const cfg = getEnvConfig("google_calendar", env);
  if (!cfg.configured) throw new Error(`not_configured: missing ${cfg.missingEnvVars.join(", ")}`);
  const stored = await db.getIntegrationToken(businessId, "google_calendar");
  if (!stored) throw new Error("oauth_not_completed: Google Calendar OAuth has not been completed — connect Google Calendar first.");
  const expired = !stored.expiresAt || stored.expiresAt.getTime() - Date.now() < 60_000;
  if (expired && stored.refreshToken) {
    const fresh = await refreshGoogleToken({
      refreshToken: stored.refreshToken,
      clientId: env.GOOGLE_CLIENT_ID as string,
      clientSecret: env.GOOGLE_CLIENT_SECRET as string,
      fetchImpl,
    });
    await db.upsertIntegrationToken(businessId, "google_calendar", {
      accessToken: fresh.access_token,
      refreshToken: fresh.refresh_token ?? stored.refreshToken,
      tokenType: fresh.token_type,
      expiresAt: new Date(Date.now() + fresh.expires_in * 1000),
      scope: fresh.scope ?? stored.scope,
      realmId: null,
    });
    return { accessToken: fresh.access_token };
  }
  if (expired) throw new Error("oauth_not_completed: Google access token expired and no refresh token is stored — reconnect Google Calendar.");
  return { accessToken: stored.accessToken };
}

export async function disconnectIntegration(businessId: number, integration: "quickbooks" | "google_calendar" | "google_business"): Promise<void> {
  await db.deleteIntegrationToken(businessId, integration);
}

// ---------------------------------------------------------------------------
// Google Business Profile: valid token + listing-sync check (Phase 10D)
// ---------------------------------------------------------------------------

/** Valid Google Business access token (refreshing when expired). Throws oauth_not_completed / not_configured. */
export async function getValidGoogleBusinessToken(businessId: number, opts?: ServiceOptions): Promise<{ accessToken: string }> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const cfg = getEnvConfig("google_business", env);
  if (!cfg.configured) throw new Error(`not_configured: missing ${cfg.missingEnvVars.join(", ")}`);
  const stored = await db.getIntegrationToken(businessId, "google_business");
  if (!stored) throw new Error("oauth_not_completed: Google Business OAuth has not been completed — connect Google Business first.");
  const expired = !stored.expiresAt || stored.expiresAt.getTime() - Date.now() < 60_000;
  if (expired && stored.refreshToken) {
    const fresh = await refreshGoogleToken({
      refreshToken: stored.refreshToken,
      clientId: env.GOOGLE_BUSINESS_CLIENT_ID as string,
      clientSecret: env.GOOGLE_BUSINESS_CLIENT_SECRET as string,
      fetchImpl,
    });
    await db.upsertIntegrationToken(businessId, "google_business", {
      accessToken: fresh.access_token,
      refreshToken: fresh.refresh_token ?? stored.refreshToken,
      tokenType: fresh.token_type,
      expiresAt: new Date(Date.now() + fresh.expires_in * 1000),
      scope: fresh.scope ?? stored.scope,
      realmId: null,
    });
    return { accessToken: fresh.access_token };
  }
  if (expired) throw new Error("oauth_not_completed: Google Business access token expired and no refresh token is stored — reconnect Google Business.");
  return { accessToken: stored.accessToken };
}

export interface GoogleBusinessListingItem {
  field: string;
  label: string;
  /** What HandyPro would publish (null = nothing to publish). */
  value: string | null;
  status: "ready" | "missing";
  note: string | null;
}

export interface GoogleBusinessListingCheck {
  ok: boolean;
  reason?: "not_configured";
  missingVars?: string[];
  /** The Business Profile location id from env (null when unconfigured). */
  locationId: string | null;
  items: GoogleBusinessListingItem[];
  readyCount: number;
  missingCount: number;
  note: string;
}

/**
 * "Keeps the Google listing current" — a DETERMINISTIC dry-run that
 * reports what HandyPro would publish to the Google Business listing
 * (name, address, phone, hours, services, photos) from business
 * settings + service categories + real job photos. It compares nothing
 * against Google's live listing (no credentials exist to read it) and
 * posts NOTHING: it only says what is ready and what is missing.
 * Refuses honestly with not_configured when the env vars are absent.
 */
export async function getGoogleBusinessListingCheck(
  businessId: number,
  opts?: ServiceOptions,
): Promise<GoogleBusinessListingCheck> {
  const env = envOf(opts);
  const status = getGoogleBusinessStatus(env);
  const locationId = (env.GOOGLE_BUSINESS_LOCATION_ID as string | undefined) ?? null;
  if (!status.configured) {
    return {
      ok: false,
      reason: "not_configured",
      missingVars: status.missingVars,
      locationId,
      items: [],
      readyCount: 0,
      missingCount: 0,
      note: "Google Business is not configured — set GOOGLE_BUSINESS_CLIENT_ID, GOOGLE_BUSINESS_CLIENT_SECRET and GOOGLE_BUSINESS_LOCATION_ID in the server environment first. Nothing was checked or posted.",
    };
  }
  const settings = await db.getBusinessSettings(businessId);
  const categories = (await db.getServiceCategories(businessId)).filter((c) => c.isActive);
  const photos = await db.getAllJobPhotos(businessId);
  const hours =
    settings?.workingHoursStart && settings?.workingHoursEnd
      ? `${settings.workingHoursStart}–${settings.workingHoursEnd}`
      : null;
  const items: GoogleBusinessListingItem[] = [
    {
      field: "name",
      label: "Business name",
      value: settings?.businessName ?? null,
      status: settings?.businessName ? "ready" : "missing",
      note: settings?.businessName ? null : "Set the business name in Settings first.",
    },
    {
      field: "address",
      label: "Address",
      value: settings?.address ?? null,
      status: settings?.address ? "ready" : "missing",
      note: settings?.address ? null : "Set the business address in Settings first.",
    },
    {
      field: "phone",
      label: "Phone",
      value: settings?.phone ?? null,
      status: settings?.phone ? "ready" : "missing",
      note: settings?.phone ? null : "Set the business phone in Settings first.",
    },
    {
      field: "hours",
      label: "Hours",
      value: hours,
      status: hours ? "ready" : "missing",
      note: hours
        ? "Daily hours as stored in Settings — per-day hours are not stored in HandyPro, so the listing would use one daily range."
        : "Set working hours in Settings first.",
    },
    {
      field: "services",
      label: "Services",
      value: categories.length > 0 ? categories.map((c) => c.name).join(", ") : null,
      status: categories.length > 0 ? "ready" : "missing",
      note: categories.length > 0 ? null : "No active service categories — add services first.",
    },
    {
      field: "photos",
      label: "Photos",
      value: photos.length > 0 ? `${photos.length} job photo(s) on file` : null,
      status: photos.length > 0 ? "ready" : "missing",
      note:
        photos.length > 0
          ? "Real job photos only — the listing would use uploaded job photos, never stock images."
          : "No job photos uploaded yet — upload photos on a job first.",
    },
  ];
  const readyCount = items.filter((i) => i.status === "ready").length;
  return {
    ok: true,
    locationId,
    items,
    readyCount,
    missingCount: items.length - readyCount,
    note: "Dry-run only — nothing was posted or changed on Google. This reports what HandyPro would publish from its own data; it does not read the live listing (no live read is possible without credentials).",
  };
}

// ---------------------------------------------------------------------------
// QuickBooks sync
// ---------------------------------------------------------------------------

export type SyncReason = "not_configured" | "disabled" | "oauth_not_completed" | "error";

export interface SyncResult {
  synced: boolean;
  providerId?: string | null;
  reason?: SyncReason;
  error?: string;
}

/** Ensure the HandyPro client exists in QuickBooks; returns the QB customer Id. */
async function ensureQbCustomer(businessId: number, clientId: number, token: QbApiOptions, opts?: ServiceOptions): Promise<string> {
  const existing = await db.getSyncState(businessId, "quickbooks", "customer", clientId);
  if (existing?.status === "synced" && existing.providerId) return existing.providerId;
  const client = await db.getClientById(businessId, clientId);
  if (!client) throw new Error(`Client ${clientId} not found`);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const qbId = await qbCreateCustomer({ ...token, customer: clientToQuickBooks(client), fetchImpl });
  await db.upsertSyncState(businessId, "quickbooks", "customer", clientId, { providerId: qbId, status: "synced", lastError: null });
  return qbId;
}

/** Sync one invoice to QuickBooks (creating the QB customer first when needed). Idempotent: a synced invoice is returned, not re-created. */
export async function syncInvoiceToQuickBooks(businessId: number, invoiceId: number, opts?: ServiceOptions): Promise<SyncResult> {
  const env = envOf(opts);
  const cfg = getEnvConfig("quickbooks", env);
  if (!cfg.configured) return { synced: false, reason: "not_configured" };
  const settings = await db.getIntegrationSettings(businessId, "quickbooks");
  if (settings && !settings.enabled) return { synced: false, reason: "disabled" };
  const existing = await db.getSyncState(businessId, "quickbooks", "invoice", invoiceId);
  if (existing?.status === "synced" && existing.providerId) {
    return { synced: true, providerId: existing.providerId };
  }
  let token: QbApiOptions;
  try {
    token = await getValidQuickBooksToken(businessId, opts);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("oauth_not_completed")) return { synced: false, reason: "oauth_not_completed" };
    return { synced: false, reason: "error", error: message };
  }
  const invoice = await db.getInvoiceById(businessId, invoiceId);
  if (!invoice) return { synced: false, reason: "error", error: `Invoice ${invoiceId} not found` };
  await db.upsertSyncState(businessId, "quickbooks", "invoice", invoiceId, { status: "pending", lastError: null });
  try {
    const qbCustomerId = await ensureQbCustomer(businessId, invoice.clientId, token, opts);
    const config = (settings?.configJson as Record<string, string> | null) ?? null;
    const qbInvoice = invoiceToQuickBooks({
      invoice,
      qbCustomerId,
      qbItemId: config?.qbItemId ?? "1",
    });
    const fetchImpl = opts?.fetchImpl ?? fetch;
    const qbId = await qbCreateInvoice({ ...token, invoice: qbInvoice, fetchImpl });
    await db.upsertSyncState(businessId, "quickbooks", "invoice", invoiceId, { providerId: qbId, status: "synced", lastError: null });
    return { synced: true, providerId: qbId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.upsertSyncState(businessId, "quickbooks", "invoice", invoiceId, { status: "failed", lastError: message });
    return { synced: false, reason: "error", error: message };
  }
}

/** Sync one payment to QuickBooks. The invoice must already be synced (its QB Id is the link). */
export async function syncPaymentToQuickBooks(businessId: number, paymentId: number, opts?: ServiceOptions): Promise<SyncResult> {
  const env = envOf(opts);
  const cfg = getEnvConfig("quickbooks", env);
  if (!cfg.configured) return { synced: false, reason: "not_configured" };
  const settings = await db.getIntegrationSettings(businessId, "quickbooks");
  if (settings && !settings.enabled) return { synced: false, reason: "disabled" };
  const existing = await db.getSyncState(businessId, "quickbooks", "payment", paymentId);
  if (existing?.status === "synced" && existing.providerId) {
    return { synced: true, providerId: existing.providerId };
  }
  const payments = await db.getPayments(businessId);
  const payment = payments.find((p) => p.id === paymentId);
  if (!payment) return { synced: false, reason: "error", error: `Payment ${paymentId} not found` };
  const invoiceState = await db.getSyncState(businessId, "quickbooks", "invoice", payment.invoiceId);
  if (!invoiceState?.providerId) {
    return { synced: false, reason: "error", error: `Invoice ${payment.invoiceId} is not synced to QuickBooks yet — sync the invoice first.` };
  }
  const customerState = await db.getSyncState(businessId, "quickbooks", "customer", payment.clientId);
  if (!customerState?.providerId) {
    return { synced: false, reason: "error", error: `Client ${payment.clientId} is not synced to QuickBooks yet.` };
  }
  let token: QbApiOptions;
  try {
    token = await getValidQuickBooksToken(businessId, opts);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("oauth_not_completed")) return { synced: false, reason: "oauth_not_completed" };
    return { synced: false, reason: "error", error: message };
  }
  await db.upsertSyncState(businessId, "quickbooks", "payment", paymentId, { status: "pending", lastError: null });
  try {
    const fetchImpl = opts?.fetchImpl ?? fetch;
    const qbPayment = paymentToQuickBooks(payment, customerState.providerId, invoiceState.providerId);
    const qbId = await qbCreatePayment({ ...token, payment: qbPayment, fetchImpl });
    await db.upsertSyncState(businessId, "quickbooks", "payment", paymentId, { providerId: qbId, status: "synced", lastError: null });
    return { synced: true, providerId: qbId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.upsertSyncState(businessId, "quickbooks", "payment", paymentId, { status: "failed", lastError: message });
    return { synced: false, reason: "error", error: message };
  }
}

// ---------------------------------------------------------------------------
// Google Calendar: job events + freebusy warnings
// ---------------------------------------------------------------------------

function googleCalendarId(opts?: ServiceOptions): string {
  const env = envOf(opts);
  return env.GOOGLE_CALENDAR_ID ?? "primary";
}

export async function getGoogleCalendarIdSetting(businessId: number): Promise<string | null> {
  const settings = await db.getIntegrationSettings(businessId, "google_calendar");
  const config = (settings?.configJson as Record<string, string> | null) ?? null;
  return config?.calendarId ?? null;
}

/** Create the Calendar event for a job. Returns the Google event id, or null when Calendar is not connected. */
export async function createJobCalendarEvent(
  businessId: number,
  job: CalendarJobInput,
  timeZone: string,
  opts?: ServiceOptions,
): Promise<{ eventId: string | null; reason?: string }> {
  const env = envOf(opts);
  if (!getEnvConfig("google_calendar", env).configured) return { eventId: null, reason: "not_configured" };
  const settings = await db.getIntegrationSettings(businessId, "google_calendar");
  if (settings && !settings.enabled) return { eventId: null, reason: "disabled" };
  const event: GoogleCalendarEvent | null = jobToCalendarEvent(job, timeZone);
  if (!event) return { eventId: null, reason: "no_start_time" };
  let token: { accessToken: string };
  try {
    token = await getValidGoogleToken(businessId, opts);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { eventId: null, reason: message.startsWith("oauth_not_completed") ? "oauth_not_completed" : message };
  }
  const calendarId = (await getGoogleCalendarIdSetting(businessId)) ?? googleCalendarId(opts);
  const created = await createCalendarEvent({ ...token, calendarId, event, fetchImpl: opts?.fetchImpl });
  return { eventId: created.id };
}

export async function updateJobCalendarEvent(
  businessId: number,
  eventId: string,
  job: CalendarJobInput,
  timeZone: string,
  opts?: ServiceOptions,
): Promise<boolean> {
  const event = jobToCalendarEvent(job, timeZone);
  if (!event) return false;
  const token = await getValidGoogleToken(businessId, opts);
  const calendarId = (await getGoogleCalendarIdSetting(businessId)) ?? googleCalendarId(opts);
  await updateCalendarEvent({ ...token, calendarId, eventId, event, fetchImpl: opts?.fetchImpl });
  return true;
}

export async function deleteJobCalendarEvent(businessId: number, eventId: string, opts?: ServiceOptions): Promise<boolean> {
  const token = await getValidGoogleToken(businessId, opts);
  const calendarId = (await getGoogleCalendarIdSetting(businessId)) ?? googleCalendarId(opts);
  await deleteCalendarEvent({ ...token, calendarId, eventId, fetchImpl: opts?.fetchImpl });
  return true;
}

/**
 * Google Calendar busy blocks for a proposed placement, as schedule
 * warnings. Returns [] when Calendar is not configured, disabled, or
 * not OAuth-connected — the local conflict check is unchanged in those
 * cases. A provider error is logged and returns [] (a calendar outage
 * must never block scheduling).
 */
export async function getGoogleCalendarWarnings(
  businessId: number,
  input: {
    date: string;
    startTime: string;
    endTime: string;
    timeZone: string;
    fetchImpl?: FetchFn;
    env?: NodeJS.ProcessEnv;
  },
): Promise<ReturnType<typeof freeBusyToWarnings>> {
  const env = input.env ?? process.env;
  if (!getEnvConfig("google_calendar", env).configured) return [];
  const settings = await db.getIntegrationSettings(businessId, "google_calendar");
  if (settings && !settings.enabled) return [];
  try {
    const token = await getValidGoogleToken(businessId, { fetchImpl: input.fetchImpl, env });
    const calendarId = (await getGoogleCalendarIdSetting(businessId)) ?? googleCalendarId({ env });
    const window = dayWindowInZone(input.date, input.timeZone);
    const busy = await queryFreeBusy({
      ...token,
      calendarId,
      timeMin: window.start.toISOString(),
      timeMax: window.end.toISOString(),
      fetchImpl: input.fetchImpl,
    });
    return freeBusyToWarnings(busy, {
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      timeZone: input.timeZone,
    });
  } catch (error) {
    console.warn("[Integrations] Google Calendar freebusy check failed (ignored):", error instanceof Error ? error.message : error);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Google Maps: technician-day routing
// ---------------------------------------------------------------------------

export interface RouteDayResult {
  notConfigured: boolean;
  date: string;
  timezone: string;
  startAddress: string | null;
  stops: import("./maps").OrderedRouteStop[];
  totalSeconds: number;
  unknownLegs: number;
  geocodedCount: number;
  ungeocodedCount: number;
}

/**
 * Order one technician's jobs for a day by travel time. Geocodes the
 * business address (start) + each job's client address, runs one
 * Distance Matrix call, and nearest-neighbour orders the stops. Jobs
 * whose client has no usable address are appended last, in input order,
 * with null travel times — never dropped, never faked.
 */
export async function routeTechnicianDay(
  businessId: number,
  technicianId: number,
  date: string,
  opts?: ServiceOptions,
): Promise<RouteDayResult> {
  const env = envOf(opts);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const settings = await db.getBusinessSettings(businessId);
  const timezone = settings?.timezone ?? "America/New_York";
  const empty: RouteDayResult = {
    notConfigured: !getEnvConfig("google_maps", env).configured,
    date,
    timezone,
    startAddress: settings?.address ?? null,
    stops: [],
    totalSeconds: 0,
    unknownLegs: 0,
    geocodedCount: 0,
    ungeocodedCount: 0,
  };
  if (empty.notConfigured) return empty;
  const apiKey = env.GOOGLE_MAPS_API_KEY as string;
  const window = dayWindowInZone(date, timezone);
  const jobs = await db.getServiceRequestsInRange(businessId, window.start, window.end, technicianId);
  const active = jobs.filter((j) => j.status !== "cancelled" && j.status !== "completed");
  const stops: RouteStopInput[] = [];
  for (const job of active) {
    const client = await db.getClientById(businessId, job.clientId);
    const address = client
      ? [client.address, client.city, client.state, client.zipCode].filter(Boolean).join(", ")
      : "";
    stops.push({
      id: job.id,
      label: `${job.title}${client ? ` — ${client.name}` : ""}`,
      address: address || "(no address on file)",
      latitude: null,
      longitude: null,
    });
  }
  // Geocode the start (business address) + each stop address.
  let start: { lat: number; lng: number } | null = null;
  if (settings?.address) {
    try {
      const g = await geocodeAddress({ apiKey, address: settings.address, fetchImpl });
      if (g) start = { lat: g.latitude, lng: g.longitude };
    } catch (error) {
      console.warn("[Integrations] Business address geocode failed:", error instanceof Error ? error.message : error);
    }
  }
  let geocodedCount = 0;
  for (const stop of stops) {
    if (stop.address === "(no address on file)") continue;
    try {
      const g = await geocodeAddress({ apiKey, address: stop.address, fetchImpl });
      if (g) {
        stop.latitude = g.latitude;
        stop.longitude = g.longitude;
        geocodedCount += 1;
      }
    } catch (error) {
      console.warn(`[Integrations] Geocode failed for job ${stop.id}:`, error instanceof Error ? error.message : error);
    }
  }
  const geocodedStops = stops.filter((s) => s.latitude !== null && s.longitude !== null);
  if (geocodedStops.length === 0) {
    return { ...empty, stops: stops.map((s) => ({ ...s, travelSecondsFromPrevious: null, distanceMetersFromPrevious: null })), ungeocodedCount: stops.length };
  }
  if (!start) {
    start = { lat: geocodedStops[0].latitude as number, lng: geocodedStops[0].longitude as number };
  }
  const points = [start, ...geocodedStops.map((s) => ({ lat: s.latitude as number, lng: s.longitude as number }))];
  const matrix = await distanceMatrix({ apiKey, origins: points, destinations: points, fetchImpl });
  const ordered = orderStopsByMatrix(stops, matrix.durationsSeconds, matrix.distancesMeters);
  const { totalSeconds, unknownLegs } = totalRouteSeconds(ordered);
  return {
    ...empty,
    stops: ordered,
    totalSeconds,
    unknownLegs,
    geocodedCount,
    ungeocodedCount: stops.length - geocodedCount,
  };
}
