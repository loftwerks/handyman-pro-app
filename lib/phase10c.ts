/**
 * Phase 10C — App side: receptionist (Twilio Voice, rules-based) +
 * owner-approved follow-up queue.
 *
 * LANDED BACKEND (server/receptionistRouter.ts, HEAD 5c75c8e; see
 * ~/workspace/goals/handypro-saas-build/hidden_files/phase10c-backend-notes.md).
 * Types below are derived from the landed router
 * (`inferRouterOutputs<AppRouter>`), no casts — `pnpm check` fails
 * here first if the backend changes a shape.
 *
 * CONTRACT (what the screens may assume):
 * - `receptionist.settings.get` returns the stored settings row (with
 *   parsed `businessHours` + `emergencyKeywordList`) or null; `update`
 *   is admin and upserts. `receptionist.status` returns {voice
 *   (TwilioVoiceStatus), enabled, greetingName, voiceNumber,
 *   requireApprovalForAutomatedFollowUps}. The voice adapter reports
 *   honest not_configured with the exact missing env vars;
 *   liveVerified is false until a real probe succeeds.
 * - `receptionist.calls.list` (filters: clientId / leadId /
 *   classification / handledBy, newest first) and `receptionist.calls.get`
 *   return phoneCalls rows (transcript / summary / notes are populated
 *   ONLY from real webhook payloads or staff-entered notes — never
 *   fabricated). `receptionist.callsForClient {clientId}` is the
 *   dedicated per-client query — clients.detail keeps its 10 sections.
 * - `receptionist.completeCall {callId, outcome?}` (staff) is the
 *   MANUAL path: it closes a call the phone system (or seed) already
 *   created. THERE IS NO `receptionist.createCall` — staff cannot
 *   create a call row from the app; the log-call screen completes an
 *   existing uncompleted call (completedAt null). completeCall is
 *   idempotent (a second completion is a no-op) and folds outcome
 *   details into the summary as "key: value" lines.
 * - `receptionist.callerProfile {phoneNumber}` / `identify
 *   {phoneNumber}` return the remembered caller profile and any
 *   matched client / lead (nulls when unknown — unknown is normal).
 * - `followUp.list` (filters kind / status / channel, newest first),
 *   `followUp.get`, `followUp.draft {kind, channel, target}` (creates
 *   a deterministic draft — never labelled AI), `followUp.approve` /
 *   `decline` / `send` (admin — the approval gate), and
 *   `followUp.pendingCount` (rows in 'pending_approval').
 * - THERE IS NO follow-up body-update endpoint: the message detail
 *   screen is read-only for the body and offers Approve / Decline /
 *   Send only. THERE IS NO `receptionist.calls.details` endpoint:
 *   structured call details are NOT readable from the app — the call
 *   detail screen shows the summary (which the backend folds details
 *   into) verbatim instead.
 * - Approval-gate state machine (server/followUp.ts): draft →
 *   approved → sent; draft → pending_approval → approved → sent;
 *   draft / pending_approval / approved → declined. `send` throws
 *   unless 'approved'. An unconfigured send returns {sent:false,
 *   reason:'not_configured'} and the row STAYS 'approved'.
 * - All routes are staff-only (no public routes; the login gate in
 *   app/_layout.tsx already covers them — nothing is exempted).
 *
 * HONESTY: nothing here sends anything directly — every send goes
 * through the backend gate (followUp.send, admin only, approved rows
 * only, provider must be configured). Twilio Voice not_configured is
 * shown plainly with the missing vars; the receptionist is rules-based
 * and is never labelled AI; the voice manner lives in the script
 * wording (greeting name + persona text), not a voice model.
 *
 * Pure helpers live in lib/phase10c-utils.ts (no imports) so vitest
 * can load them; re-exported here so screens import everything from
 * one place.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers";

export {
  CALL_CLASSIFICATIONS,
  CALL_HANDLED_BY,
  BUSINESS_HOURS_DAYS,
  DEFAULT_BUSINESS_HOURS,
  FOLLOW_UP_KINDS,
  FOLLOW_UP_STATUSES,
  addEmergencyKeyword,
  callClassificationLabel,
  canApproveFollowUp,
  canDeclineFollowUp,
  canSendFollowUp,
  filterCalls,
  followUpChannelLabel,
  followUpKindLabel,
  followUpSendResultLabel,
  followUpStatusLabel,
  formatCallDate,
  formatCallDuration,
  handledByLabel,
  isUncompletedCall,
  normalizeKeywordList,
  pendingCountLabel,
  removeEmergencyKeyword,
  sortFollowUpMessages,
  splitSummaryLines,
  validateBusinessHours,
  validateLogCallForm,
  voiceStatusLabel,
  type BusinessHoursInput,
  type CallClassification,
  type CallDetailRowInput,
  type CallHandledBy,
  type CallListFilter,
  type FollowUpChannel,
  type FollowUpKind,
  type FollowUpSendResult,
  type FollowUpStatus,
  type LogCallFormInput,
  type VoiceStatusInput,
} from "./phase10c-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED Phase 10C routers)
// ---------------------------------------------------------------------------

export type PhoneCall = RouterOutputs["receptionist"]["calls"]["list"][number];
export type PhoneCallDetail = RouterOutputs["receptionist"]["calls"]["get"];
export type ReceptionistSettings = RouterOutputs["receptionist"]["settings"]["get"];
export type ReceptionistStatus = RouterOutputs["receptionist"]["status"];
export type CallerProfile = RouterOutputs["receptionist"]["callerProfile"];
export type IdentifiedCaller = RouterOutputs["receptionist"]["identify"];
export type CompleteCallResult = RouterOutputs["receptionist"]["completeCall"];

export type OutboundMessage = RouterOutputs["followUp"]["list"][number];
export type OutboundMessageDetail = RouterOutputs["followUp"]["get"];
export type DraftFollowUpResult = RouterOutputs["followUp"]["draft"];
export type FollowUpSendResponse = RouterOutputs["followUp"]["send"];

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

/** tRPC error code, if the error carries one (NOT_FOUND / FORBIDDEN / BAD_REQUEST / …). */
export function errorCode(error: unknown): string | null {
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code;
  return typeof code === "string" ? code : null;
}

// ---------------------------------------------------------------------------
// Receptionist — calls
// ---------------------------------------------------------------------------

export interface PhoneCallsQuery {
  calls: PhoneCall[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function usePhoneCalls(input?: {
  clientId?: number;
  leadId?: number;
  classification?: PhoneCall["classification"];
  handledBy?: PhoneCall["handledBy"];
}): PhoneCallsQuery {
  const query = trpc.receptionist.calls.list.useQuery(input ?? {}, { retry: false });
  return {
    calls: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface PhoneCallDetailQuery {
  call: PhoneCallDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function usePhoneCallDetail(id: number | null): PhoneCallDetailQuery {
  const query = trpc.receptionist.calls.get.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    call: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

export interface CallsForClientQuery {
  calls: PhoneCall[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useCallsForClient(clientId: number | null): CallsForClientQuery {
  const query = trpc.receptionist.callsForClient.useQuery(
    { clientId: clientId ?? 0 },
    { retry: false, enabled: clientId !== null },
  );
  return {
    calls: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Staff manual path: complete a call the phone system already created. No createCall exists. */
export function useCompleteCall() {
  return trpc.receptionist.completeCall.useMutation();
}

// ---------------------------------------------------------------------------
// Receptionist — caller lookup
// ---------------------------------------------------------------------------

export function useCallerProfile(phoneNumber: string | null) {
  const query = trpc.receptionist.callerProfile.useQuery(
    { phoneNumber: phoneNumber ?? "" },
    { retry: false, enabled: phoneNumber !== null && phoneNumber.trim().length >= 7 },
  );
  return {
    profile: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useIdentifyCaller(phoneNumber: string | null) {
  const query = trpc.receptionist.identify.useQuery(
    { phoneNumber: phoneNumber ?? "" },
    { retry: false, enabled: phoneNumber !== null && phoneNumber.trim().length >= 7 },
  );
  return {
    identified: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Receptionist — settings + status
// ---------------------------------------------------------------------------

export interface ReceptionistSettingsQuery {
  settings: ReceptionistSettings;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useReceptionistSettings(): ReceptionistSettingsQuery {
  const query = trpc.receptionist.settings.get.useQuery(undefined, { retry: false });
  return {
    settings: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface ReceptionistStatusQuery {
  status: ReceptionistStatus | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useReceptionistStatus(): ReceptionistStatusQuery {
  const query = trpc.receptionist.status.useQuery(undefined, { retry: false });
  return {
    status: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useUpdateReceptionistSettings() {
  return trpc.receptionist.settings.update.useMutation();
}

// ---------------------------------------------------------------------------
// Follow-up — approval queue
// ---------------------------------------------------------------------------

export interface FollowUpMessagesQuery {
  messages: OutboundMessage[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useFollowUpMessages(input?: {
  kind?: OutboundMessage["kind"];
  status?: OutboundMessage["status"];
  channel?: OutboundMessage["channel"];
}): FollowUpMessagesQuery {
  const query = trpc.followUp.list.useQuery(input ?? {}, { retry: false });
  return {
    messages: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface FollowUpMessageDetailQuery {
  message: OutboundMessageDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function useFollowUpMessageDetail(id: number | null): FollowUpMessageDetailQuery {
  const query = trpc.followUp.get.useQuery({ id: id ?? 0 }, { retry: false, enabled: id !== null });
  return {
    message: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

export interface PendingFollowUpCountQuery {
  count: number;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function usePendingFollowUpCount(): PendingFollowUpCountQuery {
  const query = trpc.followUp.pendingCount.useQuery(undefined, { retry: false });
  return {
    count: query.data ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useDraftFollowUp() {
  return trpc.followUp.draft.useMutation();
}

/** Owner/admin approval — the only path toward sending. */
export function useApproveFollowUp() {
  return trpc.followUp.approve.useMutation();
}

export function useDeclineFollowUp() {
  return trpc.followUp.decline.useMutation();
}

/**
 * Send an APPROVED message via the Phase 7 provider adapters. The
 * backend refuses honestly when the provider is unconfigured
 * ({sent:false, reason:'not_configured'} — row stays 'approved').
 */
export function useSendFollowUp() {
  return trpc.followUp.send.useMutation();
}
