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
  | "google_maps"
  | "google_business";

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
  {
    // Phase 10D — the 6th integration (server/integrations/config.ts
    // INTEGRATION_KEYS). The backend reports it in statusAll; without
    // this entry the integrations screen never renders its card.
    id: "google_business",
    name: "Google Business",
    description:
      "Keeps the Google Business listing current — business name, address, phone, hours, services and job photos — and replies to Google reviews.",
    neededToConnect:
      "A Google Business Profile connected via OAuth. The client id/secret and location id live in server env — never entered here. No OAuth connect flow exists in the app yet.",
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


