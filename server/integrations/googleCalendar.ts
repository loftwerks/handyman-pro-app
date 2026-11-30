/**
 * Phase 7 — Google Calendar adapter (OAuth2 + Calendar API v3).
 *
 * Real fetch-based client (see the Phase 2 Stripe proxy lesson). No live
 * account exists: the mapping + auth + request code is real and tested
 * against recorded fixtures; live calls need Google OAuth credentials
 * and a completed OAuth flow (see
 * hidden_files/phase7-credentials-needed.md).
 *
 * Times: jobs store a calendar date + "HH:MM" wall-clock strings. The
 * event is built in the BUSINESS timezone (never server-local) using
 * server/scheduling.ts zonedTimeToUtc, and the API receives both the
 * RFC3339 instant and the timeZone so Google displays it correctly.
 */

import { GOOGLE_CALENDAR_API_BASE, GOOGLE_OAUTH_AUTHORIZE_URL, GOOGLE_OAUTH_TOKEN_URL } from "./config";
import { zonedTimeToUtc } from "../scheduling";
import type { FetchFn } from "./quickbooks";

export interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  expires_in: number;
  scope?: string;
}

export function buildGoogleAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(GOOGLE_OAUTH_AUTHORIZE_URL);
  url.searchParams.set("client_id", opts.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "https://www.googleapis.com/auth/calendar");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", opts.state);
  return url.toString();
}

async function postTokenForm(
  body: Record<string, string>,
  fetchImpl: FetchFn,
): Promise<GoogleTokenResponse> {
  const res = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google token exchange failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as GoogleTokenResponse;
}

export async function exchangeGoogleCode(opts: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: FetchFn;
}): Promise<GoogleTokenResponse> {
  return postTokenForm(
    {
      grant_type: "authorization_code",
      code: opts.code,
      redirect_uri: opts.redirectUri,
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
    },
    opts.fetchImpl ?? fetch,
  );
}

export async function refreshGoogleToken(opts: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: FetchFn;
}): Promise<GoogleTokenResponse> {
  return postTokenForm(
    {
      grant_type: "refresh_token",
      refresh_token: opts.refreshToken,
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
    },
    opts.fetchImpl ?? fetch,
  );
}

// ---------------------------------------------------------------------------
// Mapping: job -> Calendar event
// ---------------------------------------------------------------------------

export interface CalendarJobInput {
  title: string;
  description?: string | null;
  /** "YYYY-MM-DD" in the business timezone. */
  date: string;
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"
  address?: string | null;
  clientName?: string | null;
  clientEmail?: string | null;
  clientPhone?: string | null;
  technicianName?: string | null;
  technicianEmail?: string | null;
}

export interface GoogleCalendarEvent {
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  attendees?: { email: string; displayName?: string }[];
}

/**
 * Job -> Google Calendar event. The end defaults to start + 60 minutes
 * when no end time is given (a job with no times at all returns null —
 * Google needs a start, and inventing one would be fake availability).
 */
export function jobToCalendarEvent(job: CalendarJobInput, timeZone: string): GoogleCalendarEvent | null {
  if (!job.startTime) return null;
  const endTime = job.endTime || addMinutes(job.startTime, 60);
  const startUtc = zonedTimeToUtc(job.date, job.startTime, timeZone);
  const endUtc = zonedTimeToUtc(job.date, endTime, timeZone);
  const event: GoogleCalendarEvent = {
    summary: `${job.title}${job.clientName ? ` — ${job.clientName}` : ""}`,
    start: { dateTime: startUtc.toISOString(), timeZone },
    end: { dateTime: endUtc.toISOString(), timeZone },
  };
  const descBits = [
    job.description ?? "",
    job.clientName ? `Client: ${job.clientName}` : "",
    job.clientPhone ? `Phone: ${job.clientPhone}` : "",
    job.technicianName ? `Technician: ${job.technicianName}` : "",
  ].filter(Boolean);
  if (descBits.length > 0) event.description = descBits.join("\n");
  if (job.address) event.location = job.address;
  const attendees: { email: string; displayName?: string }[] = [];
  if (job.clientEmail) attendees.push({ email: job.clientEmail, ...(job.clientName ? { displayName: job.clientName } : {}) });
  if (job.technicianEmail) attendees.push({ email: job.technicianEmail, ...(job.technicianName ? { displayName: job.technicianName } : {}) });
  if (attendees.length > 0) event.attendees = attendees;
  return event;
}

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

export interface GoogleApiOptions {
  accessToken: string;
  fetchImpl?: FetchFn;
}

async function googleRequest<T>(
  opts: GoogleApiOptions & { method: string; path: string; body?: unknown; query?: Record<string, string> },
): Promise<T> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = new URL(`${GOOGLE_CALENDAR_API_BASE}${opts.path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const res = await fetchImpl(url.toString(), {
    method: opts.method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.accessToken}`,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Calendar API ${opts.method} ${opts.path} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

export interface CreatedCalendarEvent {
  id: string;
  htmlLink?: string;
  status?: string;
}

export async function createCalendarEvent(
  opts: GoogleApiOptions & { calendarId: string; event: GoogleCalendarEvent },
): Promise<CreatedCalendarEvent> {
  return googleRequest<CreatedCalendarEvent>({
    ...opts,
    method: "POST",
    path: `/calendars/${encodeURIComponent(opts.calendarId)}/events`,
    body: opts.event,
  });
}

export async function updateCalendarEvent(
  opts: GoogleApiOptions & { calendarId: string; eventId: string; event: GoogleCalendarEvent },
): Promise<CreatedCalendarEvent> {
  return googleRequest<CreatedCalendarEvent>({
    ...opts,
    method: "PUT",
    path: `/calendars/${encodeURIComponent(opts.calendarId)}/events/${encodeURIComponent(opts.eventId)}`,
    body: opts.event,
  });
}

export async function deleteCalendarEvent(
  opts: GoogleApiOptions & { calendarId: string; eventId: string },
): Promise<void> {
  await googleRequest<unknown>({
    ...opts,
    method: "DELETE",
    path: `/calendars/${encodeURIComponent(opts.calendarId)}/events/${encodeURIComponent(opts.eventId)}`,
  });
}

export interface FreeBusyInterval {
  start: string;
  end: string;
}

export interface FreeBusyResponse {
  calendars: Record<string, { busy?: FreeBusyInterval[]; errors?: { domain: string; reason: string }[] }>;
}

/** Busy intervals on a calendar between two UTC instants. */
export async function queryFreeBusy(
  opts: GoogleApiOptions & { calendarId: string; timeMin: string; timeMax: string },
): Promise<FreeBusyInterval[]> {
  const res = await googleRequest<FreeBusyResponse>({
    ...opts,
    method: "POST",
    path: "/freeBusy",
    body: { timeMin: opts.timeMin, timeMax: opts.timeMax, items: [{ id: opts.calendarId }] },
  });
  return res.calendars?.[opts.calendarId]?.busy ?? [];
}

/** Live probe for testConnection: list the account's calendars (read-only). Returns the calendar count. */
export async function googleProbeCalendarList(opts: GoogleApiOptions): Promise<number> {
  const res = await googleRequest<{ items?: unknown[] }>({ ...opts, method: "GET", path: "/users/me/calendarList" });
  return res.items?.length ?? 0;
}

/**
 * FreeBusy intervals -> schedule warnings. A busy block overlapping the
 * proposed [start, end) window is a double-booking warning sourced from
 * Google Calendar; the caller merges it with the local warnings. Times
 * are compared as minutes-since-midnight in the business timezone.
 */
export function freeBusyToWarnings(
  busy: FreeBusyInterval[],
  opts: { date: string; startTime: string; endTime: string; timeZone: string },
): { code: "double_booking"; message: string; source: "google_calendar"; busyStart: string; busyEnd: string }[] {
  const [startH, startM] = opts.startTime.split(":").map(Number);
  const [endH, endM] = opts.endTime.split(":").map(Number);
  const startMin = startH * 60 + startM;
  const endMin = endH * 60 + endM;
  const warnings: { code: "double_booking"; message: string; source: "google_calendar"; busyStart: string; busyEnd: string }[] = [];
  for (const block of busy) {
    const blockStart = new Date(block.start);
    const blockEnd = new Date(block.end);
    // Minutes-since-midnight of the block's start/end in the business zone.
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: opts.timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
    const toMin = (d: Date) => {
      const parts = fmt.formatToParts(d);
      const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
      const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
      return h * 60 + m;
    };
    const bStart = toMin(blockStart);
    const bEnd = toMin(blockEnd);
    // Half-open overlap, same rule as the local conflict check.
    if (startMin < bEnd && bStart < endMin) {
      warnings.push({
        code: "double_booking",
        message: `Google Calendar shows a conflicting event ${block.start}–${block.end}`,
        source: "google_calendar",
        busyStart: block.start,
        busyEnd: block.end,
      });
    }
  }
  return warnings;
}
