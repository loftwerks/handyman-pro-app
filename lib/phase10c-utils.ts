/**
 * Phase 10C — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase10c.ts deliberately: that file imports the tRPC
 * client, which pulls the expo / react-native chain that vitest cannot
 * load (no `@/` alias in the vitest run). These helpers are imported by
 * both the screens (via lib/phase10c.ts, which re-exports them) and the
 * unit tests (tests/phase10c-app.test.ts, directly).
 *
 * MIRRORS (the server is the authority — these never write anything):
 * - Classification / follow-up kind / status labels mirror the enums in
 *   drizzle/schema.ts (PHONE_CALL_CLASSIFICATIONS,
 *   OUTBOUND_MESSAGE_KINDS, OUTBOUND_MESSAGE_STATUSES) and the
 *   classification rule table in server/receptionist.ts. 'other' is
 *   never assigned by the classifier (staff-only).
 * - The approval-gate predicates mirror the state machine in
 *   server/followUp.ts: draft → approved → sent; draft →
 *   pending_approval → approved → sent; draft / pending_approval /
 *   approved → declined. send is refused unless the row is 'approved'.
 *   An unconfigured send returns {sent:false, reason:'not_configured'}
 *   and the row STAYS 'approved' — never 'sent'/'failed' on a config
 *   refusal; 'failed' is only for a real provider error.
 * - Business-hours validation mirrors the Zod schema in
 *   server/receptionistRouter.ts settingsUpdateSchema (businessHoursJson
 *   {open, close, days}) plus the obvious open-before-close rule the
 *   server does not check.
 * - The Twilio Voice honesty label mirrors getTwilioVoiceStatus in
 *   server/integrations/twilioVoice.ts: "Connected" is shown ONLY when
 *   liveVerifiedAt is present; configured-but-unverified is labelled
 *   as such, and not_configured names the missing env vars.
 *
 * HONESTY: the receptionist is deterministic and rules-based — nothing
 * here labels it AI. No helper fabricates a transcript, a call, or a
 * delivery; unconfigured sends are labelled unavailable with the
 * reason, never "sent".
 */

// ---------------------------------------------------------------------------
// Call classifications
// ---------------------------------------------------------------------------

export type CallClassification =
  | "new_lead"
  | "customer"
  | "emergency"
  | "vendor"
  | "other"
  | "unknown";

export const CALL_CLASSIFICATIONS: readonly CallClassification[] = [
  "new_lead",
  "customer",
  "emergency",
  "vendor",
  "other",
  "unknown",
];

export function callClassificationLabel(status: string | null | undefined): string {
  switch (status) {
    case "new_lead":
      return "New lead";
    case "customer":
      return "Customer";
    case "emergency":
      return "Emergency";
    case "vendor":
      return "Vendor";
    case "other":
      return "Other";
    case "unknown":
      return "Unknown";
    default:
      return status ? String(status) : "Unknown";
  }
}

export type CallHandledBy = "receptionist" | "staff" | "missed";

export const CALL_HANDLED_BY: readonly CallHandledBy[] = ["receptionist", "staff", "missed"];

export function handledByLabel(value: string | null | undefined): string {
  switch (value) {
    case "receptionist":
      return "Receptionist";
    case "staff":
      return "Staff";
    case "missed":
      return "Missed";
    default:
      return value ? String(value) : "Unknown";
  }
}

/** A call is still open (can be completed by staff) while completedAt is null. */
export function isUncompletedCall(call: { completedAt: Date | string | null | undefined }): boolean {
  return call.completedAt == null;
}

// ---------------------------------------------------------------------------
// Call list filtering
// ---------------------------------------------------------------------------

export interface CallListFilter {
  classification?: CallClassification | "all";
  urgentOnly?: boolean;
}

export function filterCalls<T extends { classification: string; urgent: boolean }>(
  calls: T[],
  filter: CallListFilter,
): T[] {
  return calls.filter((call) => {
    if (filter.classification && filter.classification !== "all" && call.classification !== filter.classification) {
      return false;
    }
    if (filter.urgentOnly && !call.urgent) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Follow-up kinds / channels / statuses
// ---------------------------------------------------------------------------

export type FollowUpKind =
  | "appointment_reminder"
  | "estimate_followup"
  | "review_request"
  | "past_customer_checkin"
  | "other";

export const FOLLOW_UP_KINDS: readonly FollowUpKind[] = [
  "appointment_reminder",
  "estimate_followup",
  "review_request",
  "past_customer_checkin",
  "other",
];

export function followUpKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "appointment_reminder":
      return "Appointment reminder";
    case "estimate_followup":
      return "Estimate follow-up";
    case "review_request":
      return "Review request";
    case "past_customer_checkin":
      return "Past-customer check-in";
    case "other":
      return "Other";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

export type FollowUpChannel = "sms" | "email";

export function followUpChannelLabel(channel: string | null | undefined): string {
  switch (channel) {
    case "sms":
      return "SMS";
    case "email":
      return "Email";
    default:
      return channel ? String(channel) : "Unknown";
  }
}

export type FollowUpStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "sent"
  | "declined"
  | "failed"
  | "not_configured";

export const FOLLOW_UP_STATUSES: readonly FollowUpStatus[] = [
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "declined",
  "failed",
  "not_configured",
];

export function followUpStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "pending_approval":
      return "Pending approval";
    case "approved":
      return "Approved";
    case "sent":
      return "Sent";
    case "declined":
      return "Declined";
    case "failed":
      return "Failed";
    case "not_configured":
      return "Not configured";
    default:
      return status ? String(status) : "Unknown";
  }
}

// ---------------------------------------------------------------------------
// Approval gate — button enablement mirrors server/followUp.ts
// ---------------------------------------------------------------------------

/** Approve is allowed only from 'draft' or 'pending_approval'. */
export function canApproveFollowUp(status: string | null | undefined): boolean {
  return status === "draft" || status === "pending_approval";
}

/** Decline is allowed from 'draft', 'pending_approval' or 'approved'. */
export function canDeclineFollowUp(status: string | null | undefined): boolean {
  return status === "draft" || status === "pending_approval" || status === "approved";
}

/** Send is allowed ONLY when the row is 'approved' — the hard gate. */
export function canSendFollowUp(status: string | null | undefined): boolean {
  return status === "approved";
}

/**
 * Edit (followUp.update) is allowed only while the row is 'draft' or
 * 'pending_approval' — the server refuses approved/sent/declined/failed
 * with BAD_REQUEST (server/followUp.ts updateOutboundMessageContent).
 * Admin-only on top of this (the update procedure is adminProcedure).
 */
export function canEditFollowUp(status: string | null | undefined): boolean {
  return status === "draft" || status === "pending_approval";
}

/** Plain-language reason a message cannot be edited, or null when it can. */
export function followUpEditBlockedNote(status: string | null | undefined): string | null {
  if (canEditFollowUp(status)) return null;
  switch (status) {
    case "approved":
      return "Approved messages can't be edited — decline and re-draft to change wording.";
    case "sent":
      return "This message was already sent and can't be edited.";
    case "declined":
      return "Declined messages can't be edited — create a new draft to change the wording.";
    case "failed":
      return "Failed messages can't be edited — create a new draft to change the wording.";
    case "not_configured":
      return "This message can't be edited.";
    default:
      return "This message can't be edited.";
  }
}

/** Pending approvals first, then newest first (server list is createdAt desc). */
export function sortFollowUpMessages<T extends { status: string; createdAt: Date | string; id: number }>(
  messages: T[],
): T[] {
  return [...messages].sort((a, b) => {
    const aPending = a.status === "pending_approval" ? 0 : 1;
    const bPending = b.status === "pending_approval" ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });
}

export function pendingCountLabel(count: number): string {
  if (count <= 0) return "No approvals waiting";
  return count === 1 ? "Pending: 1" : `Pending: ${count}`;
}

/** Plain-language label for a followUp.send result — never a fake "sent". */
export type FollowUpSendResult =
  | { sent: true; channel?: string; providerMessageId?: string | null }
  | { sent: false; reason: "not_configured" | "error"; missingVars?: string[]; error?: string };

export function followUpSendResultLabel(result: FollowUpSendResult): string {
  if (result.sent) return "Sent — the provider accepted the message.";
  if (result.reason === "not_configured") {
    const vars = result.missingVars && result.missingVars.length > 0 ? ` Missing: ${result.missingVars.join(", ")}.` : "";
    return `Not sent — the provider is not configured.${vars} The message stays approved; nothing went out.`;
  }
  return `Not sent — provider error: ${result.error ?? "unknown error"}. The message was marked failed.`;
}

// ---------------------------------------------------------------------------
// Call display
// ---------------------------------------------------------------------------

export function formatCallDuration(durationSeconds: number | null | undefined): string {
  if (durationSeconds == null) return "—";
  if (durationSeconds < 60) return `${durationSeconds}s`;
  const minutes = Math.floor(durationSeconds / 60);
  const seconds = durationSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

export function formatCallDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

/**
 * The backend folds captured detail rows into the call summary as
 * "key: value" lines (server/receptionist.ts captureCallDetails).
 * Split a summary into display lines — verbatim, never reworded.
 */
export function splitSummaryLines(summary: string | null | undefined): string[] {
  if (!summary) return [];
  return summary
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

// ---------------------------------------------------------------------------
// Business hours
// ---------------------------------------------------------------------------

export const BUSINESS_HOURS_DAYS: readonly string[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const DEFAULT_BUSINESS_HOURS: { open: string; close: string; days: string[] } = {
  open: "08:00",
  close: "17:00",
  days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface BusinessHoursInput {
  open: string;
  close: string;
  days: string[];
}

/** Returns validation errors (empty = valid). Mirrors the server Zod shape + open < close. */
export function validateBusinessHours(input: BusinessHoursInput): string[] {
  const errors: string[] = [];
  if (!TIME_RE.test(input.open.trim())) errors.push("Opening time must be HH:MM (24-hour, e.g. 08:00).");
  if (!TIME_RE.test(input.close.trim())) errors.push("Closing time must be HH:MM (24-hour, e.g. 17:00).");
  if (TIME_RE.test(input.open.trim()) && TIME_RE.test(input.close.trim()) && input.open.trim() >= input.close.trim()) {
    errors.push("Opening time must be before closing time.");
  }
  if (!input.days || input.days.length === 0) errors.push("Pick at least one day.");
  return errors;
}

// ---------------------------------------------------------------------------
// Emergency keywords (chips)
// ---------------------------------------------------------------------------

/** Split free text on commas/newlines, trim, drop empties, dedupe case-insensitively (first casing kept). */
export function normalizeKeywordList(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[,\n]/)) {
    const keyword = raw.trim();
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(keyword);
  }
  return out;
}

export function addEmergencyKeyword(list: string[], keyword: string): string[] {
  const cleaned = keyword.trim();
  if (!cleaned) return list;
  if (list.some((k) => k.toLowerCase() === cleaned.toLowerCase())) return list;
  return [...list, cleaned];
}

export function removeEmergencyKeyword(list: string[], keyword: string): string[] {
  return list.filter((k) => k.toLowerCase() !== keyword.toLowerCase());
}

// ---------------------------------------------------------------------------
// Manual call-log form validation (creating a call, or completing one)
// ---------------------------------------------------------------------------

export interface CallDetailRowInput {
  fieldKey: string;
  fieldValue: string;
}

export interface LogCallFormInput {
  phoneNumber: string;
  classification: string | null | undefined;
  durationMinutes: string;
  details: CallDetailRowInput[];
}

/** Mirrors the completeCall outcome schema in server/receptionistRouter.ts. */
export function validateLogCallForm(input: LogCallFormInput): string[] {
  const errors: string[] = [];
  const digits = (input.phoneNumber ?? "").replace(/\D/g, "");
  if (digits.length < 7) errors.push("A phone number is required (at least 7 digits).");
  if (!input.classification) errors.push("Pick a classification for the call.");
  else if (!(CALL_CLASSIFICATIONS as readonly string[]).includes(input.classification)) {
    errors.push("Pick a valid classification for the call.");
  }
  const trimmed = (input.durationMinutes ?? "").trim();
  if (trimmed !== "") {
    const minutes = Number(trimmed);
    if (!Number.isFinite(minutes) || minutes < 0 || !Number.isInteger(minutes)) {
      errors.push("Duration must be a whole number of minutes, 0 or more.");
    }
  }
  input.details.forEach((row, index) => {
    const key = row.fieldKey.trim();
    const value = row.fieldValue.trim();
    if ((key === "" && value === "") || (key !== "" && value !== "")) return;
    errors.push(`Detail row ${index + 1} needs both a field and a value.`);
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Twilio Voice honesty label
// ---------------------------------------------------------------------------

export interface VoiceStatusInput {
  configured: boolean;
  status: string;
  missingVars: string[];
  liveVerifiedAt: Date | string | null | undefined;
}

/**
 * "Connected" only when liveVerifiedAt is present (Phase 7 rule).
 * Configured-but-unverified says so; not_configured names the missing
 * env vars. The liveVerified flag on the server is always false until
 * a real probe succeeds.
 */
export function voiceStatusLabel(status: VoiceStatusInput): string {
  if (!status.configured || status.status === "not_configured") {
    const missing = status.missingVars.length > 0 ? ` — missing: ${status.missingVars.join(", ")}` : "";
    return `Not connected${missing}`;
  }
  if (status.liveVerifiedAt) {
    return `Connected — verified ${formatCallDate(status.liveVerifiedAt)}`;
  }
  return "Configured — not yet verified by a live probe";
}
