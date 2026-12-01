/**
 * Phase 5 — CRM / leads / booking / portal completion: shared types and
 * helpers (APP side).
 *
 * Types are derived directly from the real backend routers
 * (`inferRouterOutputs<AppRouter>`), no casts — the same rule as
 * lib/field-ops.ts and lib/schedule.ts. If the backend changes a
 * procedure name or shape, `pnpm check` fails here first.
 *
 * CONTRACT — LANDED BACKEND SHAPES (verified against server/routers.ts,
 * server/portalRouter.ts, server/db.ts, drizzle/schema.ts as landed by
 * the Phase 5 backend worker; the app follows the landed shapes, per the
 * Phase 4 precedent. NOTE: the backend worker revised several shapes
 * mid-session — the values below are the final ones, re-verified after
 * the last tsc run; if the backend moves again, tsc fails here first):
 * - `clients.detail` returns one flat object: { client, properties,
 *   tags, notes, jobs, estimates, invoices, payments, communications,
 *   reviews }; it throws NOT_FOUND for a missing client (never null).
 *   `tags` are the CLIENT's tags; `clients.tags` lists all tags.
 *   `client.segment` is a free-form string (or null);
 *   `clients.setSegment` takes { id, segment }.
 * - A property row carries { id, clientId, label, address, city, state,
 *   zipCode, propertyType, isPrimary } — label is optional on create
 *   (server defaults it to the address), address is REQUIRED,
 *   propertyType is free-form (e.g. "house", "duplex").
 * - `clients.createTag` returns the tag row (or null), not an id.
 * - `clients.exportCsv` returns { csv }. Columns:
 *   name,email,phone,address,city,state,zipCode,segment,notes.
 *   `clients.importCsv` returns { created, skipped, errors }.
 * - A lead row carries { id, source, name, email, phone,
 *   serviceCategoryId, message, preferredDate, preferredTimeWindow,
 *   status, clientId, serviceRequestId, estimateId, createdAt } —
 *   there is NO `service` name on the row; resolve the category name
 *   via `categories.list`. Status: new | contacted | quoted | won | lost.
 * - `leads.create` takes { name, email?, phone?, serviceCategoryId?,
 *   service?, message?, preferredDate?, preferredTimeWindow? } (source
 *   is forced to "manual" server-side; `service` is a free-form name
 *   resolved to a category when it matches). `leads.convert` returns
 *   { lead, clientId, client, serviceRequestId, job, portalAccountCreated,
 *   initialPassword, portalPassword } — portalPassword is an alias of
 *   initialPassword, null when no new portal account was created.
 * - `booking.services` returns { id, name }[]; `booking.submit` takes
 *   { name, email, phone?, serviceCategoryId?, serviceId?, message?,
 *   preferredDate?, preferredTimeWindow?, preferredWindow? }
 *   (preferredDate must be YYYY-MM-DD) and returns { leadId }.
 * - `portal.myServiceHistory` jobs carry a `photos` array (JobPhoto
 *   rows with `url` and/or `storageKey`).
 * - `portal.myMessages` rows are clientCommunications with
 *   channel "portal", direction flipped to the CUSTOMER's perspective:
 *   "outbound" = sent BY the customer, "inbound" = from the business.
 *   `portal.sendMessage` takes { subject?, body }.
 * - `portal.updateContact` takes { name?, email?, phone?, address?,
 *   city?, state?, zipCode? } — an email change also syncs the portal
 *   account's login email server-side.
 */
import type { inferRouterOutputs } from "@trpc/server";
import { getApiBaseUrl } from "@/constants/oauth";
import type { AppRouter } from "@/server/routers";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Client 360 view
// ---------------------------------------------------------------------------

export type ClientDetail = RouterOutputs["clients"]["detail"];
export type ClientProperty = NonNullable<ClientDetail>["properties"][number];
export type ClientTag = NonNullable<ClientDetail>["tags"][number];
export type ClientNote = NonNullable<ClientDetail>["notes"][number];
export type ClientCommunication = NonNullable<ClientDetail>["communications"][number];
export type ClientReview = NonNullable<ClientDetail>["reviews"][number];
export type AllTags = RouterOutputs["clients"]["tags"];

/** Segment choices offered by the segment editor (free-form on the server). */
export const CLIENT_SEGMENTS = ["residential", "commercial", "vip"] as const;
export type ClientSegment = (typeof CLIENT_SEGMENTS)[number];

export const CLIENT_SEGMENT_LABELS: Record<string, string> = {
  residential: "Residential",
  commercial: "Commercial",
  vip: "VIP",
};

export function segmentLabel(segment: string | null | undefined): string {
  if (!segment) return "No segment";
  return CLIENT_SEGMENT_LABELS[segment] ?? segment;
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export type Lead = RouterOutputs["leads"]["list"][number];
export type LeadStatus = Lead["status"];

export const LEAD_STATUSES: readonly LeadStatus[] = ["new", "contacted", "quoted", "bid", "contract", "won", "completed", "lost"];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  quoted: "Quoted",
  bid: "Bid",
  contract: "Contract",
  won: "Won",
  completed: "Completed",
  lost: "Lost",
};

export type LeadConvertResult = RouterOutputs["leads"]["convert"];

/**
 * Lead rows carry only `serviceCategoryId`, not a service name. Resolve
 * the display name from the service-categories list (one `categories.list`
 * call per screen; the list is tiny).
 */
export function serviceCategoryName(
  categories: { id: number; name: string }[] | undefined,
  serviceCategoryId: number | null | undefined,
): string | null {
  if (serviceCategoryId === null || serviceCategoryId === undefined) return null;
  return categories?.find((c) => c.id === serviceCategoryId)?.name ?? null;
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

export type BookingService = RouterOutputs["booking"]["services"][number];

/** Preferred time-window choices offered on the public booking page. */
export const BOOKING_TIME_WINDOWS = ["Morning", "Afternoon", "Evening", "Any time"] as const;

/** booking.submit / leads.create require YYYY-MM-DD for preferredDate. */
export const DATE_INPUT_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// Portal
// ---------------------------------------------------------------------------

export type PortalAppointment = RouterOutputs["portal"]["myAppointments"][number];
export type PortalHistoryJob = RouterOutputs["portal"]["myServiceHistory"][number];
export type PortalMessage = RouterOutputs["portal"]["myMessages"][number];
export type PortalCommunication = RouterOutputs["portal"]["myCommunications"][number];

/**
 * Resolve a displayable URL for a portal service-history photo.
 * Same pattern as `photoUrl` in lib/field-ops.ts: the backend stores
 * `url` as a relative API path ("/api/uploads/<storageKey>"); prefix it
 * with the API base. Falls back to building from `storageKey`.
 *
 * /api/uploads/:key accepts a portal session (Phase 5 backend): a portal
 * JWT via Bearer token, x-portal-token header, or the portal_session
 * cookie, scoped to the portal client's own jobs. An <Image> fetch sends
 * no tRPC headers, so on web it relies on the portal_session cookie set
 * at portal login; on native there is no cookie — use
 * components/portal-photo.tsx (PortalPhotoImage), which downloads with
 * the token header, instead of a raw <Image> URL.
 */
export function portalPhotoUrl(photo: { url: string | null; storageKey: string | null }): string | null {
  if (photo.url) {
    if (photo.url.startsWith("http://") || photo.url.startsWith("https://")) return photo.url;
    if (photo.url.startsWith("/")) return `${getApiBaseUrl()}${photo.url}`;
    return photo.url;
  }
  if (photo.storageKey) return `${getApiBaseUrl()}/api/uploads/${encodeURIComponent(photo.storageKey)}`;
  return null;
}

/** Short date, e.g. "Nov 29, 2026". Null-safe (never renders "Invalid Date"). */
export function formatShortDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** Money helper for decimal-string amounts. */
export function formatMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "$0.00";
  const n = typeof value === "number" ? value : parseFloat(value);
  if (Number.isNaN(n)) return "$0.00";
  return `$${n.toFixed(2)}`;
}
