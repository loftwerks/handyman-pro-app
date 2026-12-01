/**
 * Phase 7 — Integrations (APP side): QuickBooks, Google Calendar,
 * Twilio SMS, SendGrid email, Google Maps routing — plus Google
 * Business (Phase 10D, the 6th integration).
 *
 * BACKEND STATUS (2026-11-30): the backend router HAS landed —
 * server/integrations/router.ts, wired as `integrations` in
 * server/routers.ts (service layer in server/integrations/service.ts,
 * migration 0015). The RUNNING API server on :3000 predates it, so
 * until the coordinator-managed restart the procedures answer
 * NOT_FOUND — every hook below reports `routerAvailable: false` in
 * that case and screens render an honest "unavailable" state, never
 * a fake status. (Same stale-server pattern as Phase 6's
 * dashboard.overview.)
 *
 * LANDED SHAPES (verified against server/integrations/router.ts +
 * service.ts + config.ts + drizzle/schema.ts):
 * - Integration ids are the backend keys: "quickbooks" |
 *   "google_calendar" | "twilio" | "sendgrid" | "google_maps" |
 *   "google_business" (Phase 10D).
 * - integrations.statusAll (ADMIN ONLY, no input) ->
 *   IntegrationStatus[] — one row per integration: { integration,
 *   status: "not_configured"|"configured"|"error", configured,
 *   missingEnvVars, enabled, oauthConnected, liveVerified,
 *   liveVerifiedAt, lastTestAt, lastTestStatus, lastTestError,
 *   senderName, senderEmail, senderPhone, reminderLeadHours,
 *   config }. "configured" means required env vars are present —
 *   it is NOT "connected". "Connected" is only claimed with
 *   liveVerifiedAt (a timestamped successful probe). There is NO
 *   lastSyncAt / syncTarget on the status row — QuickBooks sync
 *   state comes from integrations.syncState (integrationSyncState
 *   rows: providerId, status pending|synced|failed, lastError,
 *   lastSyncedAt).
 * - integrations.status (ADMIN ONLY, { integration }) -> one row.
 * - integrations.testConnection (ADMIN ONLY, { integration }) ->
 *   { ok, integration, status, detail, liveVerifiedAt } — a real
 *   live probe; `detail` is the human-readable result. Persists the
 *   probe (lastTestAt / lastTestStatus / liveVerifiedAt).
 * - integrations.routeDay (STAFF, { technicianId (REQUIRED), date })
 *   -> { notConfigured, date, timezone, startAddress, stops:
 *   OrderedRouteStop[], totalSeconds, unknownLegs, geocodedCount,
 *   ungeocodedCount }. A stop is { id (job id), label ("<title> —
 *   <client>"), address, latitude, longitude,
 *   travelSecondsFromPrevious, distanceMetersFromPrevious }. When
 *   Maps is not configured the backend returns stops: [] — the app
 *   falls back to the day's jobs in scheduled order from
 *   schedule.range (travel legs absent, never invented). Jobs with
 *   no usable address are appended last with null legs, never
 *   dropped. Completed/cancelled jobs are excluded server-side.
 * - integrations.syncState (ADMIN ONLY, { integration? }) ->
 *   integrationSyncState rows. integrations.syncStateFor (ADMIN,
 *   { integration, entityType, entityId }) -> one row | null.
 * - integrations.getSettings / updateSettings (ADMIN) — non-secret
 *   settings only (enabled, sender identity, reminder lead hours,
 *   config). NOT consumed by any screen yet (see notes).
 * - integrations.deliveries (ADMIN, filters) -> messageDeliveries
 *   rows (provider-level log). NOT consumed by any screen yet:
 *   invoice/estimate screens read the landed invoices.deliveries +
 *   clients.detail communications rows instead.
 * - integrations.geocode (STAFF, { address }) -> GeocodeResult |
 *   null (null = Google found no match, not an error).
 * - integrations.authUrl / disconnect, syncInvoice, syncPayment,
 *   sendTestEmail, sendTestSms, resend* — exist; not consumed by
 *   the app in this phase (OAuth + live sends need a browser /
 *   provider credentials; see notes).
 *
 * CONTRACT — optional fields the backend MAY attach to schedule job
 * rows (schedule.range / dispatchBoard / requests.byDate) when the
 * provider data exists; absent means "unknown", never "synced":
 * - calendarSync?: { status: "synced" | "not_configured" | "failed"
 *   | "pending", eventId?, syncedAt?, error? } — sourced from
 *   integrationSyncState (integration google_calendar, entityType
 *   serviceRequest). `eventId` is the Google event id (providerId).
 * - addressValidation?: { status: "valid" | "invalid" | "unverified",
 *   formattedAddress?, latitude?, longitude?, note? } — from the
 *   Maps geocoder; "invalid" only when Google returns ZERO_RESULTS.
 * Screens read these defensively (components/integration-status-badge.tsx)
 * and render nothing when the field is absent.
 *
 * HONESTY: status/testConnection/syncState are ADMIN ONLY on the
 * backend. Non-admin callers get FORBIDDEN — the hooks surface
 * `forbidden: true` and the status-line components render nothing
 * for those roles (the delivery rows themselves stay visible to
 * staff; only the provider-status line is admin-gated).
 *
 * Types below are derived directly from the real routers
 * (`inferRouterOutputs<AppRouter>`), no casts — the same rule as
 * lib/phase5.ts / lib/phase6.ts. If the backend changes a procedure
 * name or shape, `pnpm check` fails here first.
 *
 * Single-row data is null, never undefined (TanStack Query throws on
 * undefined — Phase 3 lesson).
 */
import { useQuery } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers";
import { isNotImplementedError } from "@/lib/phase6-utils";
import type { ScheduleJob } from "@/lib/schedule";

// Pure helpers live in lib/phase7-utils.ts (no imports) so vitest can
// load them; re-exported here so screens import everything from one place.
export {
  INTEGRATIONS,
  integrationMeta,
  isIntegrationId,
  isIntegrationStatusValue,
  integrationStatusLabel,
  integrationStatusTone,
  deliveryStatusLabel,
  deliveryStatusTone,
  communicationStatusLabel,
  communicationStatusTone,
  calendarSyncLabel,
  calendarSyncTone,
  addressValidationLabel,
  formatTravelSeconds,
  formatRouteDistanceMeters,
  type IntegrationId,
  type IntegrationStatusValue,
  type IntegrationMeta,
  type CalendarSyncValue,
  type AddressValidationValue,
} from "./phase7-utils";
import type { IntegrationId, IntegrationStatusValue } from "./phase7-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the landed router — see header)
// ---------------------------------------------------------------------------

/** One row of integrations.statusAll, mapped to the app's entry shape. */
export type LandedIntegrationStatus = RouterOutputs["integrations"]["statusAll"][number];

/**
 * App-side status entry. `detail` is derived (sender identity, or the
 * missing-env list) — the landed row carries no free-text detail.
 * `lastSyncAt` is always null: the status row has no sync timestamp;
 * QuickBooks sync state comes from integrations.syncState instead
 * (see useSyncState). `syncTarget` is the non-secret provider target
 * from configJson (QuickBooks realmId / Google calendarId).
 */
export interface IntegrationStatusEntry {
  id: IntegrationId;
  status: IntegrationStatusValue;
  detail: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  syncTarget: string | null;
  /**
   * Last time a live probe SUCCEEDED (integrationSettings.liveVerifiedAt).
   * The ONLY basis for showing "Connected" — null means the integration
   * may be configured but has never been verified live.
   */
  liveVerifiedAt: string | null;
  /** Required env vars are present (NOT the same as live-verified). */
  configured: boolean;
  missingEnvVars: string[];
  enabled: boolean;
  oauthConnected: boolean;
  lastTestAt: string | null;
  lastTestStatus: string | null;
}

export interface TestConnectionResult {
  integration: IntegrationId;
  ok: boolean;
  /** Landed `detail` — the human-readable probe result. */
  message: string | null;
  checkedAt: string | null;
}

/** Map the landed testConnection result to the app's result shape. */
export function toTestConnectionResult(
  result: RouterOutputs["integrations"]["testConnection"],
): TestConnectionResult {
  return {
    integration: result.integration as IntegrationId,
    ok: result.ok,
    message: result.detail ?? null,
    checkedAt: result.liveVerifiedAt,
  };
}

export interface DayRouteStop {
  jobId: number;
  /** 1-based position in the returned order. */
  order: number;
  title: string | null;
  address: string | null;
  clientName: string | null;
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
  /** Travel leg FROM the previous stop; null when unknown / first stop. */
  travelSecondsFromPrevious: number | null;
  distanceMetersFromPrevious: number | null;
}

export interface DayRouteResult {
  date: string;
  technicianId: number | null;
  mapsConfigured: boolean;
  orderedBy: "route" | "schedule";
  totalTravelSeconds: number | null;
  totalDistanceMeters: number | null;
  note: string | null;
  stops: DayRouteStop[];
}

/** One integrationSyncState row (integrations.syncState). */
export type SyncStateRow = RouterOutputs["integrations"]["syncState"][number];

/** Optional per-job calendar sync state (backend-attached field). */
export interface CalendarSyncState {
  status: "synced" | "not_configured" | "failed" | "pending";
  eventId: string | null;
  syncedAt: string | null;
  error: string | null;
}

/** Optional per-address validation result (backend-attached field). */
export interface AddressValidation {
  status: "valid" | "invalid" | "unverified";
  formattedAddress: string | null;
  latitude: number | null;
  longitude: number | null;
  note: string | null;
}

/**
 * Optional integration fields the backend may attach to a schedule
 * job row. Both fields are optional, so any job row is assignable.
 */
export interface JobIntegrationFields {
  calendarSync?: CalendarSyncState | null;
  addressValidation?: AddressValidation | null;
}

export type ScheduleJobWithIntegrations = ScheduleJob & JobIntegrationFields;

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

/** tRPC error code, if the error carries one (NOT_FOUND / FORBIDDEN / …). */
function errorCode(error: unknown): string | null {
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code;
  return typeof code === "string" ? code : null;
}

/** True when the error means "procedure not on the running server yet". */
function isRouterUnavailableError(error: unknown): boolean {
  return isNotImplementedError(
    error as { message?: string; data?: { code?: string } | null } | null,
  );
}

// ---------------------------------------------------------------------------
// Hooks (screens consume these only)
// ---------------------------------------------------------------------------

export interface IntegrationStatusQuery {
  /** Entries in catalogue order; [] when unavailable / forbidden. */
  entries: IntegrationStatusEntry[];
  /** False when the backend has no integrations router (NOT_FOUND). */
  routerAvailable: boolean;
  /** True when the caller is not an admin (status is admin-only). */
  forbidden: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

function toEntry(row: LandedIntegrationStatus): IntegrationStatusEntry {
  const sender = [row.senderName, row.senderEmail, row.senderPhone]
    .filter(Boolean)
    .join(" · ");
  const detail = sender
    ? sender
    : row.missingEnvVars.length > 0
      ? `Missing in server env: ${row.missingEnvVars.join(", ")}`
      : null;
  const config = (row.config ?? null) as Record<string, string> | null;
  return {
    id: row.integration as IntegrationId,
    status: row.status,
    detail,
    lastSyncAt: null,
    lastError: row.lastTestError,
    syncTarget: config?.["realmId"] ?? config?.["calendarId"] ?? null,
    liveVerifiedAt: row.liveVerifiedAt,
    configured: row.configured,
    missingEnvVars: row.missingEnvVars,
    enabled: row.enabled,
    oauthConnected: row.oauthConnected,
    lastTestAt: row.lastTestAt,
    lastTestStatus: row.lastTestStatus,
  };
}

export function useIntegrationStatus(): IntegrationStatusQuery {
  const query = trpc.integrations.statusAll.useQuery(undefined, {
    retry: false,
  });
  const routerAvailable = !(
    query.error !== null && isRouterUnavailableError(query.error)
  );
  const forbidden = errorCode(query.error) === "FORBIDDEN";
  return {
    entries: (query.data ?? []).map(toEntry),
    routerAvailable,
    forbidden,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/** One integration's entry from the status list (null when unknown). */
export function integrationEntry(
  entries: IntegrationStatusEntry[],
  id: IntegrationId,
): IntegrationStatusEntry | null {
  return entries.find((e) => e.id === id) ?? null;
}

export function useTestConnection() {
  // The React proxy exposes hooks only (no vanilla .mutate()) — the
  // screen maps the landed result with toTestConnectionResult.
  return trpc.integrations.testConnection.useMutation();
}

export interface SyncStateQuery {
  rows: SyncStateRow[];
  routerAvailable: boolean;
  forbidden: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

/** Sync-state rows for one integration (admin-only). Empty when none. */
export function useSyncState(integration: IntegrationId): SyncStateQuery {
  const query = trpc.integrations.syncState.useQuery(
    { integration },
    { retry: false },
  );
  const routerAvailable = !(
    query.error !== null && isRouterUnavailableError(query.error)
  );
  return {
    rows: query.data ?? [],
    routerAvailable,
    forbidden: errorCode(query.error) === "FORBIDDEN",
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export interface DayRouteQuery {
  route: DayRouteResult | null;
  /** False when the backend has no integrations router (NOT_FOUND). */
  routerAvailable: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/**
 * Day route for one technician. technicianId is REQUIRED by the
 * backend (routeDay); pass null to skip the route call entirely —
 * the screen then falls back to scheduled order from schedule.range.
 */
export function useDayRoute(
  date: string,
  technicianId?: number | null,
): DayRouteQuery {
  const enabled = technicianId !== null && technicianId !== undefined;
  const query = trpc.integrations.routeDay.useQuery(
    { technicianId: technicianId ?? 0, date },
    { retry: false, enabled },
  );
  const routerAvailable = !(
    query.error !== null && isRouterUnavailableError(query.error)
  );

  let route: DayRouteResult | null = null;
  if (query.data) {
    const data = query.data;
    const totalDistance = data.stops.reduce(
      (sum, s) => sum + (s.distanceMetersFromPrevious ?? 0),
      0,
    );
    route = {
      date: data.date,
      technicianId: technicianId ?? null,
      mapsConfigured: !data.notConfigured,
      orderedBy: data.notConfigured ? "schedule" : "route",
      totalTravelSeconds: data.totalSeconds,
      totalDistanceMeters: totalDistance > 0 ? totalDistance : null,
      note:
        data.ungeocodedCount > 0
          ? `${data.ungeocodedCount} stop${data.ungeocodedCount === 1 ? "" : "s"} could not be located — shown last in scheduled order.`
          : null,
      stops: data.stops.map((stop, i) => ({
        jobId: stop.id,
        order: i + 1,
        // label is "<title> — <client>"; the screen merges the real
        // title/client from schedule.range and falls back to the label.
        title: stop.label,
        address: stop.address,
        clientName: null,
        scheduledStartTime: null,
        scheduledEndTime: null,
        travelSecondsFromPrevious: stop.travelSecondsFromPrevious,
        distanceMetersFromPrevious: stop.distanceMetersFromPrevious,
      })),
    };
  }

  return {
    route,
    routerAvailable,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
