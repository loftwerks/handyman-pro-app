/**
 * Phase 7 — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase7.ts deliberately: that file imports the tRPC
 * HTTP adapter, which pulls the expo / react-native chain that vitest
 * cannot load (no `@/` alias in the vitest run). These helpers are
 * imported by both the screens (via lib/phase7.ts, which re-exports
 * them) and the unit tests (tests/phase7-app.test.ts, directly).
 *
 * HONESTY RULE (Phase 7): nothing here invents a connected state. A
 * missing/unknown status renders as "not connected" or "unavailable",
 * never as a green badge. Labels are the single source of truth for
 * every integration / delivery / sync status string on screen.
 */

// ---------------------------------------------------------------------------
// Integrations catalogue
// ---------------------------------------------------------------------------

/**
 * Integration ids — the BACKEND's keys (server/integrations/config.ts,
 * INTEGRATION_KEYS), not display names. The router (not landed yet)
 * will use these ids in integrations.status / testConnection, so the
 * app must send and expect exactly these strings.
 */
export type IntegrationId =
  | "quickbooks"
  | "google_calendar"
  | "twilio"
  | "sendgrid"
  | "google_maps";

export type IntegrationStatusValue = "not_configured" | "configured" | "error";

export interface IntegrationMeta {
  id: IntegrationId;
  /** Display name on the card. */
  name: string;
  /** One line: what this integration does when connected. */
  description: string;
  /**
   * What is needed to connect it. Honest copy only: which account /
   * key, and the fact that secrets live in server env — never entered
   * in the app. No credential values here, ever.
   */
  neededToConnect: string;
}

export const INTEGRATIONS: IntegrationMeta[] = [
  {
    id: "quickbooks",
    name: "QuickBooks",
    description:
      "Syncs invoices, payments and customers with QuickBooks Online so the books match HandyPro without re-keying.",
    neededToConnect:
      "A QuickBooks Online account connected via OAuth. Keys are never entered here — the OAuth client id/secret live in server env and the connection is authorised in QuickBooks.",
  },
  {
    id: "google_calendar",
    name: "Google Calendar",
    description:
      "Creates and updates a calendar event for each scheduled job, so jobs appear on the technician's Google Calendar.",
    neededToConnect:
      "A Google account connected via OAuth. Keys are never entered here — the OAuth client id/secret live in server env and the connection is authorised in Google.",
  },
  {
    id: "twilio",
    name: "SMS (Twilio)",
    description:
      "Sends job reminders and confirmations to customers by text message, and logs each attempt on the client record.",
    neededToConnect:
      "A Twilio account with a phone number. The account SID, auth token and sending number live in server env — never entered here.",
  },
  {
    id: "sendgrid",
    name: "Email (SendGrid)",
    description:
      "Sends invoices, estimates and reminders by email, and records whether each send succeeded or failed.",
    neededToConnect:
      "A SendGrid account with a verified sender address. The API key and sender address live in server env — never entered here.",
  },
  {
    id: "google_maps",
    name: "Maps & Routing",
    description:
      "Orders a technician's day into a driving route with travel times, and validates job addresses.",
    neededToConnect:
      "A Google Maps API key with the Routes / Geocoding APIs enabled. The key lives in server env — never entered here.",
  },
];

export function integrationMeta(id: string): IntegrationMeta | null {
  return INTEGRATIONS.find((m) => m.id === id) ?? null;
}

export function isIntegrationId(value: unknown): value is IntegrationId {
  return (
    typeof value === "string" &&
    INTEGRATIONS.some((m) => m.id === (value as string))
  );
}

export function isIntegrationStatusValue(
  value: unknown,
): value is IntegrationStatusValue {
  return (
    value === "not_configured" || value === "configured" || value === "error"
  );
}

/**
 * Display label for an integration status.
 *
 * Backend vocabulary (server/integrations/config.ts): "configured"
 * means the required env vars are present — it is NOT "connected".
 * "Connected" is only ever claimed with a timestamped successful
 * probe (liveVerifiedAt). So a configured-but-never-verified
 * integration reads "Configured — not verified", never "Connected".
 */
export function integrationStatusLabel(
  status: IntegrationStatusValue,
  liveVerifiedAt?: string | null,
): string {
  switch (status) {
    case "configured":
      return liveVerifiedAt ? "Connected" : "Configured — not verified";
    case "error":
      return "Connection error";
    case "not_configured":
    default:
      return "Not connected";
  }
}

/**
 * Tone for a status badge. Screens map tones to theme colours
 * (muted / success / error) — the tone itself carries no colour.
 * Only a live-verified integration earns the success tone.
 */
export function integrationStatusTone(
  status: IntegrationStatusValue,
  liveVerifiedAt?: string | null,
): "muted" | "success" | "error" {
  switch (status) {
    case "configured":
      return liveVerifiedAt ? "success" : "muted";
    case "error":
      return "error";
    case "not_configured":
    default:
      return "muted";
  }
}

// ---------------------------------------------------------------------------
// Delivery / communication statuses (landed rows, Phase 2 / Phase 5)
// ---------------------------------------------------------------------------

/** invoiceDeliveries.status: "queued" | "sent" | "failed". */
export function deliveryStatusLabel(status: string): string {
  switch (status) {
    case "sent":
      return "Sent";
    case "failed":
      return "Failed";
    case "queued":
    default:
      return "Queued — not emailed";
  }
}

export function deliveryStatusTone(status: string): "muted" | "success" | "error" {
  switch (status) {
    case "sent":
      return "success";
    case "failed":
      return "error";
    case "queued":
    default:
      return "muted";
  }
}

/** clientCommunications.status: "queued" | "sent" | "delivered" | "failed". */
export function communicationStatusLabel(status: string): string {
  switch (status) {
    case "sent":
      return "Sent";
    case "delivered":
      return "Delivered";
    case "failed":
      return "Failed";
    case "queued":
    default:
      return "Queued — not sent";
  }
}

export function communicationStatusTone(
  status: string,
): "muted" | "success" | "error" {
  switch (status) {
    case "sent":
    case "delivered":
      return "success";
    case "failed":
      return "error";
    case "queued":
    default:
      return "muted";
  }
}

// ---------------------------------------------------------------------------
// Calendar sync / address validation (Phase 7 contract fields)
// ---------------------------------------------------------------------------

export type CalendarSyncValue = "synced" | "not_configured" | "failed" | "pending";

export function calendarSyncLabel(status: CalendarSyncValue): string {
  switch (status) {
    case "synced":
      return "Synced to calendar";
    case "failed":
      return "Calendar sync failed";
    case "pending":
      return "Calendar sync pending";
    case "not_configured":
    default:
      return "Calendar not connected";
  }
}

export function calendarSyncTone(status: CalendarSyncValue): "muted" | "success" | "error" {
  switch (status) {
    case "synced":
      return "success";
    case "failed":
      return "error";
    case "pending":
    case "not_configured":
    default:
      return "muted";
  }
}

export type AddressValidationValue = "valid" | "invalid" | "unverified";

export function addressValidationLabel(status: AddressValidationValue): string {
  switch (status) {
    case "valid":
      return "Address verified";
    case "invalid":
      return "Address not found";
    case "unverified":
    default:
      return "Address unverified";
  }
}

// ---------------------------------------------------------------------------
// Route formatting
// ---------------------------------------------------------------------------

/** Seconds -> "12 min" / "1 h 5 min". Null/undefined/negative -> null. */
export function formatTravelSeconds(
  seconds: number | null | undefined,
): string | null {
  if (seconds === null || seconds === undefined || seconds < 0) return null;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Metres -> "850 m" / "3.2 mi". Null/undefined/negative -> null. */
export function formatRouteDistanceMeters(
  meters: number | null | undefined,
): string | null {
  if (meters === null || meters === undefined || meters < 0) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1609.344).toFixed(1)} mi`;
}

// ---------------------------------------------------------------------------
// Wire helpers (raw tRPC HTTP adapter in lib/phase7.ts)
// ---------------------------------------------------------------------------

/**
 * Recursively converts Date objects (produced by superjson.deserialize)
 * to ISO strings, so screens deal in strings only. Arrays and plain
 * objects are walked; anything else passes through untouched. null is
 * returned as null, never undefined — TanStack Query throws on
 * undefined, and a missing value must stay an explicit null.
 */
export function normalizeWireValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => normalizeWireValue(v));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeWireValue(v);
    }
    return out;
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Validates an unknown wire value as an integrations.status payload.
 * Returns the entries (in catalogue order) or null when the shape is
 * wrong — the adapter treats null as a bad response, never as data.
 * Unknown integration ids are dropped, never rendered.
 */
export function parseIntegrationStatusPayload(
  value: unknown,
): { id: IntegrationId; status: IntegrationStatusValue; detail: string | null; lastSyncAt: string | null; lastError: string | null; syncTarget: string | null; liveVerifiedAt: string | null }[] | null {
  const root = asRecord(value);
  if (!root) return null;
  const rawList = root["integrations"];
  if (!Array.isArray(rawList)) return null;
  const entries: {
    id: IntegrationId;
    status: IntegrationStatusValue;
    detail: string | null;
    lastSyncAt: string | null;
    lastError: string | null;
    syncTarget: string | null;
    liveVerifiedAt: string | null;
  }[] = [];
  for (const raw of rawList) {
    const row = asRecord(raw);
    if (!row) return null;
    const id = row["id"];
    const status = row["status"];
    if (!isIntegrationId(id) || !isIntegrationStatusValue(status)) return null;
    entries.push({
      id,
      status,
      detail: asString(row["detail"]),
      lastSyncAt: asString(row["lastSyncAt"]),
      lastError: asString(row["lastError"]),
      syncTarget: asString(row["syncTarget"]),
      liveVerifiedAt: asString(row["liveVerifiedAt"]),
    });
  }
  // Catalogue order, so the screen is stable regardless of wire order.
  const order = new Map(INTEGRATIONS.map((m, i) => [m.id, i]));
  entries.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
  return entries;
}

/**
 * Validates an unknown wire value as an integrations.dayRoute payload.
 * Returns the route or null when the shape is wrong. Stops with a
 * missing/invalid jobId are dropped (a route that cannot name its stop
 * is not shown as that stop); a payload with no stops array is invalid.
 */
export function parseDayRoutePayload(value: unknown): {
  date: string;
  technicianId: number | null;
  mapsConfigured: boolean;
  orderedBy: "route" | "schedule";
  totalTravelSeconds: number | null;
  totalDistanceMeters: number | null;
  note: string | null;
  stops: {
    jobId: number;
    order: number;
    title: string | null;
    address: string | null;
    clientName: string | null;
    scheduledStartTime: string | null;
    scheduledEndTime: string | null;
    travelSecondsFromPrevious: number | null;
    distanceMetersFromPrevious: number | null;
  }[];
} | null {
  const root = asRecord(value);
  if (!root) return null;
  const date = asString(root["date"]);
  const rawStops = root["stops"];
  if (!date || !Array.isArray(rawStops)) return null;
  const techId = root["technicianId"];
  const stops: NonNullable<ReturnType<typeof parseDayRoutePayload>>["stops"] = [];
  for (const raw of rawStops) {
    const row = asRecord(raw);
    if (!row) return null;
    const jobId = row["jobId"];
    const order = row["order"];
    if (typeof jobId !== "number" || typeof order !== "number") continue;
    const num = (v: unknown): number | null =>
      typeof v === "number" ? v : null;
    stops.push({
      jobId,
      order,
      title: asString(row["title"]),
      address: asString(row["address"]),
      clientName: asString(row["clientName"]),
      scheduledStartTime: asString(row["scheduledStartTime"]),
      scheduledEndTime: asString(row["scheduledEndTime"]),
      travelSecondsFromPrevious: num(row["travelSecondsFromPrevious"]),
      distanceMetersFromPrevious: num(row["distanceMetersFromPrevious"]),
    });
  }
  stops.sort((a, b) => a.order - b.order);
  const orderedBy = root["orderedBy"] === "route" ? "route" : "schedule";
  return {
    date,
    technicianId: typeof techId === "number" ? techId : null,
    mapsConfigured: root["mapsConfigured"] === true,
    orderedBy,
    totalTravelSeconds:
      typeof root["totalTravelSeconds"] === "number"
        ? (root["totalTravelSeconds"] as number)
        : null,
    totalDistanceMeters:
      typeof root["totalDistanceMeters"] === "number"
        ? (root["totalDistanceMeters"] as number)
        : null,
    note: asString(root["note"]),
    stops,
  };
}
