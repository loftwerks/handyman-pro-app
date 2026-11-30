/**
 * Phase 7 — Integrations (APP side): QuickBooks, Google Calendar,
 * Twilio SMS, SendGrid email, Google Maps routing.
 *
 * BACKEND STATUS (2026-11-30, Phase 7 app start): the backend worker
 * has landed the service layer — server/integrations/{config, delivery,
 * googleCalendar, maps, messages, quickbooks, sendgrid, twilio}.ts,
 * migration 0015 (integrationSettings / integrationTokens /
 * integrationSyncState / messageDeliveries) — but NOT the router or
 * service wiring yet: there is no `integrations` key in
 * server/routers.ts, so the procedures below are still NOT_FOUND on
 * the running server. This file therefore does NOT use the typed tRPC
 * client (`trpc.integrations.*` would fail `pnpm check`: the procedure
 * does not exist in AppRouter yet). Instead it calls the same tRPC
 * HTTP endpoint the typed client uses, through a small raw adapter
 * below (same base URL, same auth headers, same batch envelope,
 * superjson decode — envelope shape verified live against the running
 * server, see the probe note in phase7-app-notes.md).
 *
 * LANDED BACKEND VOCABULARY (aligned — read server/integrations/
 * config.ts + drizzle/schema.ts, do not re-invent):
 * - Integration ids are the backend keys: "quickbooks" |
 *   "google_calendar" | "twilio" | "sendgrid" | "google_maps".
 * - Status is "not_configured" | "configured" | "error". "configured"
 *   means required env vars are present — it is NOT "connected".
 *   "Connected" is only claimed with a timestamped successful probe
 *   (integrationSettings.liveVerifiedAt). The app labels configured
 *   without liveVerifiedAt as "Configured — not verified".
 * - Per-record sync state lives in integrationSyncState (integration,
 *   entityType, entityId, providerId, status pending|synced|failed,
 *   lastError, lastSyncedAt) — the source for per-job calendar sync.
 * - Provider message attempts live in messageDeliveries (channel
 *   email|sms, status queued|sent|delivered|failed, providerMessageId,
 *   error); invoiceDeliveries stays the invoice-email history.
 *
 * ADAPTATION POINT: the moment the backend lands `integrations.*`,
 * swap the adapter's internals to typed `trpc.integrations.*` calls.
 * Screens only consume the hooks and types in this file, so no screen
 * changes. The contract below is what the backend router must
 * implement — procedure names, inputs and shapes are fixed here first.
 *
 * CONTRACT — procedures the backend router provides (all staff-only
 * unless noted; admin-only for testConnection):
 * - integrations.status (query, no input) ->
 *   { integrations: IntegrationStatusEntry[] } — one entry per
 *   integration id in the catalogue (lib/phase7-utils.ts). `detail`
 *   is a human-readable, non-secret detail (e.g. connected account /
 *   sender address). `lastSyncAt` / `lastError` carry sync state
 *   where applicable (QuickBooks last sync, last failure).
 *   `liveVerifiedAt` is the last successful probe timestamp, or
 *   null — the only basis for showing "Connected".
 * - integrations.testConnection (mutation, { integration }) ->
 *   { integration, ok, message?, checkedAt? } — a real probe against
 *   the provider (auth check / API ping), never a canned success.
 * - integrations.dayRoute (query, { date: "YYYY-MM-DD",
 *   technicianId? }) -> DayRouteResult — ordered stops for the
 *   technician's day with travel legs from the Maps provider
 *   (server/integrations/maps.ts orderStopsByMatrix: ungeocoded
 *   stops keep input order at the end with null travel legs).
 *   When Maps is not configured the backend still returns the day's
 *   stops in scheduled order with mapsConfigured: false and
 *   orderedBy: "schedule" — travel legs are null, never invented.
 * - integrations.settings (query, no input) -> provider settings
 *   summary WITHOUT secrets (sender address / number / calendar id
 *   only). Reserved: no screen consumes it yet.
 * - integrations.recentActivity (query, { limit? }) -> delivery /
 *   sync log rows { id, integration, kind, status, detail?, at }.
 *   Reserved: invoice/estimate screens read the landed
 *   invoices.deliveries + clients.detail communications rows instead.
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
 * HONESTY: every hook below reports `routerAvailable: false` when the
 * backend answers NOT_FOUND (router not landed / running server stale).
 * Screens show "status unavailable — integrations API not deployed
 * yet" in that case. No screen ever renders a connected badge from a
 * fallback, and no travel time / validation result is ever invented.
 *
 * Single-row data is null, never undefined (TanStack Query throws on
 * undefined — Phase 3 lesson).
 */
import { useMutation, useQuery, type UseQueryResult } from "@tanstack/react-query";
import superjson from "superjson";

import { getApiBaseUrl } from "@/constants/oauth";
import * as Auth from "@/lib/_core/auth";
import * as PortalAuth from "@/lib/portal-auth";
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
  normalizeWireValue,
  parseIntegrationStatusPayload,
  parseDayRoutePayload,
  type IntegrationId,
  type IntegrationStatusValue,
  type IntegrationMeta,
  type CalendarSyncValue,
  type AddressValidationValue,
} from "./phase7-utils";
import {
  parseIntegrationStatusPayload,
  parseDayRoutePayload,
  normalizeWireValue,
} from "./phase7-utils";
import type { IntegrationId, IntegrationStatusValue } from "./phase7-utils";

// ---------------------------------------------------------------------------
// Contract types (what the backend must return)
// ---------------------------------------------------------------------------

export interface IntegrationStatusEntry {
  id: IntegrationId;
  status: IntegrationStatusValue;
  /** Non-secret detail, e.g. connected account / sender address. */
  detail: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  /** QuickBooks: the company / realm the sync targets, when known. */
  syncTarget: string | null;
  /**
   * Last time a live probe SUCCEEDED (integrationSettings.liveVerifiedAt).
   * The ONLY basis for showing "Connected" — null means the integration
   * may be configured but has never been verified live.
   */
  liveVerifiedAt: string | null;
}

export interface IntegrationStatusResult {
  integrations: IntegrationStatusEntry[];
}

export interface TestConnectionResult {
  integration: IntegrationId;
  ok: boolean;
  message: string | null;
  checkedAt: string | null;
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
 * job row. A plain ScheduleJob is assignable here (the fields are
 * optional) — screens pass their rows straight through and the badge
 * components render nothing when a field is absent.
 */
export interface JobIntegrationFields {
  calendarSync?: CalendarSyncState | null;
  addressValidation?: AddressValidation | null;
}

export type ScheduleJobWithIntegrations = ScheduleJob & JobIntegrationFields;

/** Reserved contract (no screen consumes yet): settings summary. */
export interface IntegrationSettingsSummary {
  integration: IntegrationId;
  /** Non-secret settings only (sender, number, calendar id). */
  settings: Record<string, string | null>;
}

/** Reserved contract (no screen consumes yet): delivery/sync log row. */
export interface IntegrationLogRow {
  id: number;
  integration: IntegrationId;
  kind: string;
  status: string;
  detail: string | null;
  at: string | null;
}

// ---------------------------------------------------------------------------
// Raw tRPC HTTP adapter (see header — swapped for typed calls once the
// backend router lands; screens never touch this directly)
// ---------------------------------------------------------------------------

/** tRPC "procedure not found" — the router is not on the server yet. */
export const INTEGRATIONS_ROUTER_UNAVAILABLE = "INTEGRATIONS_ROUTER_UNAVAILABLE";

type AdapterResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

async function callIntegrationProcedure<T>(
  path: string,
  input: unknown,
  isMutation: boolean,
): Promise<AdapterResult<T>> {
  const base = getApiBaseUrl();
  if (!base) {
    return { ok: false, code: "NO_API_URL", message: "API base URL is not configured." };
  }
  const token = await Auth.getSessionToken();
  const portalToken = await PortalAuth.getPortalToken();
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(portalToken ? { "x-portal-token": portalToken } : {}),
  };

  let url = `${base}/api/trpc/${path}?batch=1`;
  let init: RequestInit;
  if (isMutation) {
    headers["Content-Type"] = "application/json";
    init = {
      method: "POST",
      headers,
      body: JSON.stringify({ "0": { json: input ?? undefined } }),
      credentials: "include",
    };
  } else {
    if (input !== undefined) {
      url += `&input=${encodeURIComponent(JSON.stringify({ "0": { json: input } }))}`;
    }
    init = { method: "GET", headers, credentials: "include" };
  }

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (error) {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: error instanceof Error ? error.message : "Network request failed",
    };
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, code: "BAD_RESPONSE", message: "Server returned a non-JSON response." };
  }
  const item = Array.isArray(body) ? body[0] : null;
  if (item === null || typeof item !== "object") {
    return { ok: false, code: "BAD_RESPONSE", message: "Empty response from server." };
  }
  const itemRecord = item as Record<string, unknown>;
  if (itemRecord["error"] !== undefined && itemRecord["error"] !== null) {
    const errJson = (itemRecord["error"] as Record<string, unknown>)["json"] as
      | Record<string, unknown>
      | undefined;
    const dataCode = (errJson?.["data"] as Record<string, unknown> | undefined)?.["code"];
    const code =
      typeof dataCode === "string"
        ? dataCode
        : typeof errJson?.["code"] === "string" || typeof errJson?.["code"] === "number"
          ? String(errJson["code"])
          : "ERROR";
    return {
      ok: false,
      code,
      message: typeof errJson?.["message"] === "string" ? errJson["message"] : "Request failed.",
    };
  }
  const raw = (itemRecord["result"] as Record<string, unknown> | undefined)?.["data"];
  if (raw === undefined) {
    return { ok: false, code: "BAD_RESPONSE", message: "Missing result data." };
  }
  // The server serialises with superjson: { json, meta? }. Deserialise
  // (handles plain JSON too), then normalise Dates to ISO strings.
  const value = superjson.deserialize(
    raw as Parameters<typeof superjson.deserialize>[0],
  ) as T;
  return { ok: true, data: normalizeWireValue(value) as T };
}

/** True when the failure means "router not on this server yet". */
export function isRouterUnavailable(code: string | undefined | null): boolean {
  return code === "NOT_FOUND" || code === INTEGRATIONS_ROUTER_UNAVAILABLE;
}

// ---------------------------------------------------------------------------
// Hooks (screens consume these only)
// ---------------------------------------------------------------------------

export interface IntegrationStatusQuery {
  /** Entries in catalogue order; [] when the router is unavailable. */
  entries: IntegrationStatusEntry[];
  /** False when the backend has no integrations router (NOT_FOUND). */
  routerAvailable: boolean;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: UseQueryResult<IntegrationStatusResult, Error>["refetch"];
}

export function useIntegrationStatus(): IntegrationStatusQuery {
  const query = useQuery<IntegrationStatusResult, Error>({
    queryKey: ["phase7", "integrations", "status"],
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const result = await callIntegrationProcedure<unknown>(
        "integrations.status",
        undefined,
        false,
      );
      if (!result.ok) {
        if (result.code === "NOT_FOUND") {
          const error = new Error(INTEGRATIONS_ROUTER_UNAVAILABLE);
          (error as Error & { code?: string }).code = INTEGRATIONS_ROUTER_UNAVAILABLE;
          throw error;
        }
        throw new Error(result.message);
      }
      const entries = parseIntegrationStatusPayload(result.data);
      if (entries === null) {
        throw new Error("Unexpected integrations.status response from server.");
      }
      return { integrations: entries };
    },
  });
  const routerAvailable = !(
    query.error !== null &&
    (query.error as Error & { code?: string }).code ===
      INTEGRATIONS_ROUTER_UNAVAILABLE
  );
  return {
    entries: query.data?.integrations ?? [],
    routerAvailable,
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
  return useMutation<TestConnectionResult, Error, { integration: IntegrationId }>({
    mutationFn: async ({ integration }) => {
      const result = await callIntegrationProcedure<unknown>(
        "integrations.testConnection",
        { integration },
        true,
      );
      if (!result.ok) {
        if (result.code === "NOT_FOUND") {
          throw new Error(
            "Integrations API is not available on the running server yet — the backend router has not landed.",
          );
        }
        throw new Error(result.message);
      }
      const row = result.data as Record<string, unknown>;
      const ok = row["ok"] === true;
      return {
        integration,
        ok,
        message: typeof row["message"] === "string" ? row["message"] : null,
        checkedAt: typeof row["checkedAt"] === "string" ? row["checkedAt"] : null,
      };
    },
  });
}

export interface DayRouteQuery {
  route: DayRouteResult | null;
  /** False when the backend has no integrations router (NOT_FOUND). */
  routerAvailable: boolean;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: UseQueryResult<DayRouteResult, Error>["refetch"];
}

export function useDayRoute(
  date: string,
  technicianId?: number | null,
): DayRouteQuery {
  const query = useQuery<DayRouteResult, Error>({
    queryKey: ["phase7", "integrations", "dayRoute", date, technicianId ?? null],
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const result = await callIntegrationProcedure<unknown>(
        "integrations.dayRoute",
        { date, technicianId: technicianId ?? undefined },
        false,
      );
      if (!result.ok) {
        if (result.code === "NOT_FOUND") {
          const error = new Error(INTEGRATIONS_ROUTER_UNAVAILABLE);
          (error as Error & { code?: string }).code = INTEGRATIONS_ROUTER_UNAVAILABLE;
          throw error;
        }
        throw new Error(result.message);
      }
      const route = parseDayRoutePayload(result.data);
      if (route === null) {
        throw new Error("Unexpected integrations.dayRoute response from server.");
      }
      return route;
    },
  });
  const routerAvailable = !(
    query.error !== null &&
    (query.error as Error & { code?: string }).code ===
      INTEGRATIONS_ROUTER_UNAVAILABLE
  );
  return {
    route: query.data ?? null,
    routerAvailable,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
