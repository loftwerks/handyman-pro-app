/**
 * Phase 10C — AI receptionist: caller identification, deterministic
 * call classification, detail capture, call completion + CRM wiring,
 * and the Twilio Voice webhook handlers.
 *
 * HONESTY: no Twilio account, no AI-provider key. Everything here is
 * deterministic (rules-based) plus the Twilio Voice adapter, which
 * reports honest not_configured. Nothing is labelled AI. The
 * transcript field is populated ONLY from real webhook payloads
 * (Twilio speech recognition) or staff-entered notes — never a
 * fabricated transcript.
 *
 * CLASSIFICATION RULE TABLE (see classifyCall; every branch is unit
 * tested in tests/phase10c-backend.test.ts):
 *  1. Emergency keywords (from receptionistSettings, case-insensitive
 *     substring) in the speech -> 'emergency', urgent=true — regardless
 *     of who is calling.
 *  2. Matched client (and no emergency) -> 'customer'.
 *  3. Vendor language in the speech (invoice / supplier / delivery /
 *     materials / vendor / subcontractor / purchase order) -> 'vendor'.
 *  4. Matched lead (and no emergency, no vendor language) -> 'new_lead'
 *     (they are still in the lead pipeline, not a customer yet).
 *  5. Unknown number + service language (repair / fix / install /
 *     quote / estimate / price / book / schedule / leak / broken /
 *     replace / remodel / ...) -> 'new_lead'.
 *  6. Anything else -> 'unknown'. 'other' is NEVER assigned by the
 *     classifier — it is only set manually by staff (wrong number,
 *     personal call, ...).
 *
 * TENANCY (Phase 8): every function takes businessId first;
 * single-row getters return null, never undefined; cross-tenant reads
 * return null (routers map to NOT_FOUND).
 */
import { and, desc, eq } from "drizzle-orm";
import {
  DEFAULT_EMERGENCY_KEYWORDS,
  callerProfiles,
  callDetails,
  phoneCalls,
  receptionistSettings,
  type CallerProfile,
  type Client,
  type InsertCallerProfile,
  type InsertPhoneCall,
  type Lead,
  type PhoneCall,
  type PhoneCallClassification,
  type PhoneCallDirection,
  type PhoneCallHandledBy,
  type ReceptionistSettings,
} from "../drizzle/schema";
import { getDb } from "./db";
import * as db from "./db";
import { normalizePhone } from "./integrations/twilio";
import {
  buildGreetingTwiml,
  buildTransferTwiml,
  buildUnavailableTwiml,
  buildVoicemailTwiml,
  getTwilioVoiceStatus,
} from "./integrations/twilioVoice";

// ---------------------------------------------------------------------------
// JSON normalization (Phase 7 D1 lesson: drizzle may return json() columns
// as strings — parse on read, never throw).
// ---------------------------------------------------------------------------

function parseJsonObject<T>(value: unknown): T | null {
  if (value == null) return null;
  if (typeof value === "object") return value as T;
  if (typeof value === "string" && value.trim() !== "") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return null;
}

function parseJsonStringArray(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : null;
    } catch {
      return null;
    }
  }
  return null;
}

export interface NormalizedReceptionistSettings extends ReceptionistSettings {
  businessHours: { open: string; close: string; days: string[] } | null;
  emergencyKeywordList: string[];
}

export function normalizeReceptionistSettingsRow(row: ReceptionistSettings): NormalizedReceptionistSettings {
  const businessHours = parseJsonObject<{ open: string; close: string; days: string[] }>(row.businessHoursJson);
  const emergencyKeywordList = parseJsonStringArray(row.emergencyKeywords) ?? [...DEFAULT_EMERGENCY_KEYWORDS];
  return { ...row, businessHours, emergencyKeywordList };
}

export const DEFAULT_BUSINESS_HOURS: { open: string; close: string; days: string[] } = {
  open: "08:00",
  close: "17:00",
  days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
};

/** Effective settings: the stored row, or honest defaults when none exists. */
export async function getEffectiveReceptionistSettings(
  businessId: number,
): Promise<NormalizedReceptionistSettings> {
  const row = await getReceptionistSettings(businessId);
  if (row) return row;
  const business = await db.getBusinessSettings(businessId);
  const now = new Date();
  return {
    id: 0,
    businessId,
    greetingName: business?.businessName ?? "HandyPro",
    voicePersona: null,
    voiceNumber: null,
    businessHoursJson: null,
    afterHoursMessage: null,
    emergencyKeywords: [...DEFAULT_EMERGENCY_KEYWORDS],
    enabled: true,
    requireApprovalForAutomatedFollowUps: true,
    createdAt: now,
    updatedAt: now,
    businessHours: null,
    emergencyKeywordList: [...DEFAULT_EMERGENCY_KEYWORDS],
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getReceptionistSettings(businessId: number): Promise<NormalizedReceptionistSettings | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(receptionistSettings)
    .where(eq(receptionistSettings.businessId, businessId))
    .limit(1);
  return result.length > 0 ? normalizeReceptionistSettingsRow(result[0]) : null;
}

export async function upsertReceptionistSettings(
  businessId: number,
  data: Partial<Omit<ReceptionistSettings, "id" | "businessId" | "createdAt" | "updatedAt">>,
): Promise<NormalizedReceptionistSettings | null> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const existing = await getReceptionistSettings(businessId);
  if (!existing) {
    await dbConn.insert(receptionistSettings).values({
      businessId,
      greetingName: data.greetingName ?? null,
      voicePersona: data.voicePersona ?? null,
      voiceNumber: data.voiceNumber ?? null,
      businessHoursJson: (data.businessHoursJson as { open: string; close: string; days: string[] } | null) ?? null,
      afterHoursMessage: data.afterHoursMessage ?? null,
      emergencyKeywords: data.emergencyKeywords ?? [...DEFAULT_EMERGENCY_KEYWORDS],
      enabled: data.enabled ?? true,
      requireApprovalForAutomatedFollowUps: data.requireApprovalForAutomatedFollowUps ?? true,
    });
  } else {
    await dbConn
      .update(receptionistSettings)
      .set(data)
      .where(eq(receptionistSettings.businessId, businessId));
  }
  return getReceptionistSettings(businessId);
}

/**
 * Route an inbound call to a business: match the called number (`To`)
 * against each business's configured voiceNumber (normalised digits).
 * Returns null when no business claims the number — the webhook then
 * refuses with an error TwiML (same rule as Phase 8 SMS: no business,
 * no DB row).
 */
export async function getBusinessIdByVoiceNumber(to: string): Promise<number | null> {
  const needle = normalizePhone(to);
  if (!needle) return null;
  const dbConn = await getDb();
  if (!dbConn) return null;
  const rows = await dbConn.select().from(receptionistSettings);
  for (const row of rows) {
    if (!row.voiceNumber) continue;
    if (normalizePhone(row.voiceNumber) === needle) return row.businessId;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Phone calls
// ---------------------------------------------------------------------------

export async function createPhoneCall(data: InsertPhoneCall): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const result = await dbConn.insert(phoneCalls).values(data);
  return result[0].insertId;
}

export async function getPhoneCallById(businessId: number, id: number): Promise<PhoneCall | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(phoneCalls)
    .where(and(eq(phoneCalls.businessId, businessId), eq(phoneCalls.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getPhoneCallByProviderSid(businessId: number, providerCallSid: string): Promise<PhoneCall | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(phoneCalls)
    .where(and(eq(phoneCalls.businessId, businessId), eq(phoneCalls.providerCallSid, providerCallSid)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getPhoneCalls(
  businessId: number,
  filters?: { clientId?: number; leadId?: number; classification?: PhoneCallClassification; handledBy?: PhoneCallHandledBy },
): Promise<PhoneCall[]> {
  const dbConn = await getDb();
  if (!dbConn) return [];
  const conditions = [eq(phoneCalls.businessId, businessId)];
  if (filters?.clientId != null) conditions.push(eq(phoneCalls.clientId, filters.clientId));
  if (filters?.leadId != null) conditions.push(eq(phoneCalls.leadId, filters.leadId));
  if (filters?.classification) conditions.push(eq(phoneCalls.classification, filters.classification));
  if (filters?.handledBy) conditions.push(eq(phoneCalls.handledBy, filters.handledBy));
  return dbConn
    .select()
    .from(phoneCalls)
    .where(and(...conditions))
    .orderBy(desc(phoneCalls.startedAt), desc(phoneCalls.id));
}

export async function getPhoneCallsForClient(businessId: number, clientId: number): Promise<PhoneCall[]> {
  return getPhoneCalls(businessId, { clientId });
}

export async function updatePhoneCall(
  businessId: number,
  id: number,
  data: Partial<InsertPhoneCall>,
): Promise<PhoneCall | null> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .update(phoneCalls)
    .set(data)
    .where(and(eq(phoneCalls.businessId, businessId), eq(phoneCalls.id, id)));
  return getPhoneCallById(businessId, id);
}

export interface CreateCallInput {
  phoneNumber: string;
  callerName?: string | null;
  direction?: PhoneCallDirection;
  classification?: PhoneCallClassification;
  handledBy?: PhoneCallHandledBy;
  startedAt?: Date | null;
  notes?: string | null;
  summary?: string | null;
  details?: CallDetailInput[];
}

/**
 * Staff manual path: log a call directly (Log-a-call screen). The
 * caller is identified — client/lead link + name from the match when
 * present — and a callerProfile row is created for a new number with
 * callCount 0 (the count bumps on completeCall, not here). The
 * classification defaults to 'unknown' and is NOT auto-classified
 * here; it is set by completeCall or passed explicitly. No Lead is
 * created here — lead creation happens on completeCall, per the
 * existing flow.
 */
export async function createCall(businessId: number, input: CreateCallInput): Promise<PhoneCall | null> {
  const normalized = normalizePhone(input.phoneNumber);
  if (!normalized) throw new Error(`Cannot log a call for unusable number: ${input.phoneNumber}`);
  const identified = await identifyCaller(businessId, normalized);
  const callerName =
    input.callerName ?? identified.client?.name ?? identified.lead?.name ?? identified.profile?.displayName ?? null;
  const callId = await createPhoneCall({
    businessId,
    callerNumber: normalized,
    callerName,
    direction: input.direction ?? "inbound",
    classification: input.classification ?? "unknown",
    clientId: identified.client?.id ?? null,
    leadId: identified.lead?.id ?? null,
    providerCallSid: null,
    startedAt: input.startedAt ?? new Date(),
    durationSeconds: null,
    transcript: null,
    summary: input.summary ?? null,
    urgent: false,
    handledBy: input.handledBy ?? "staff",
    completedAt: null,
    notes: input.notes ?? null,
  });
  // New number: remember the caller (callCount 0 — the count bumps on
  // completeCall). An existing profile is left untouched.
  if (!identified.profile) {
    await upsertCallerProfile(businessId, {
      phoneNumber: normalized,
      displayName: callerName ?? `Unknown caller ${normalized}`,
      clientId: identified.client?.id ?? null,
    }).catch(() => undefined);
  }
  if (input.details && input.details.length > 0) {
    await captureCallDetails(businessId, callId, input.details);
  }
  return getPhoneCallById(businessId, callId);
}

// ---------------------------------------------------------------------------
// Call details (structured capture)
// ---------------------------------------------------------------------------

export async function getCallDetails(businessId: number, callId: number) {
  const dbConn = await getDb();
  if (!dbConn) return [];
  return dbConn
    .select()
    .from(callDetails)
    .where(and(eq(callDetails.businessId, businessId), eq(callDetails.callId, callId)))
    .orderBy(callDetails.createdAt, callDetails.id);
}

export interface CallDetailInput {
  fieldKey: string;
  fieldValue: string;
}

/**
 * Write structured detail rows for a call and fold them into the call
 * summary (appended as "key: value" lines). Returns the created rows.
 */
export async function captureCallDetails(
  businessId: number,
  callId: number,
  details: CallDetailInput[],
): Promise<Array<{ id: number; fieldKey: string; fieldValue: string }>> {
  const call = await getPhoneCallById(businessId, callId);
  if (!call) throw new Error(`Phone call ${callId} not found`);
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const created: Array<{ id: number; fieldKey: string; fieldValue: string }> = [];
  for (const detail of details) {
    const key = detail.fieldKey.trim();
    const value = detail.fieldValue.trim();
    if (!key || !value) continue;
    const result = await dbConn.insert(callDetails).values({ businessId, callId, fieldKey: key, fieldValue: value });
    created.push({ id: result[0].insertId, fieldKey: key, fieldValue: value });
  }
  if (created.length > 0) {
    const lines = created.map((d) => `${d.fieldKey}: ${d.fieldValue}`).join("\n");
    const summary = call.summary ? `${call.summary}\n${lines}` : lines;
    await updatePhoneCall(businessId, callId, { summary });
  }
  return created;
}

// ---------------------------------------------------------------------------
// Caller profiles ("remembers callers by name")
// ---------------------------------------------------------------------------

export async function getCallerProfileByPhone(businessId: number, phoneNumber: string): Promise<CallerProfile | null> {
  const normalized = normalizePhone(phoneNumber);
  if (!normalized) return null;
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(callerProfiles)
    .where(and(eq(callerProfiles.businessId, businessId), eq(callerProfiles.phoneNumber, normalized)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getCallerProfiles(businessId: number): Promise<CallerProfile[]> {
  const dbConn = await getDb();
  if (!dbConn) return [];
  return dbConn
    .select()
    .from(callerProfiles)
    .where(eq(callerProfiles.businessId, businessId))
    .orderBy(desc(callerProfiles.lastCalledAt), desc(callerProfiles.id));
}

export async function upsertCallerProfile(
  businessId: number,
  data: Omit<InsertCallerProfile, "businessId"> & { bumpCallCount?: boolean },
): Promise<CallerProfile | null> {
  const normalized = normalizePhone(data.phoneNumber);
  if (!normalized) throw new Error(`Cannot store caller profile for unusable number: ${data.phoneNumber}`);
  const existing = await getCallerProfileByPhone(businessId, normalized);
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  if (!existing) {
    await dbConn.insert(callerProfiles).values({
      businessId,
      phoneNumber: normalized,
      displayName: data.displayName,
      clientId: data.clientId ?? null,
      callCount: data.bumpCallCount ? 1 : (data.callCount ?? 0),
      lastCalledAt: data.bumpCallCount ? new Date() : (data.lastCalledAt ?? null),
      notes: data.notes ?? null,
    });
    return getCallerProfileByPhone(businessId, normalized) ?? null;
  }
  await dbConn
    .update(callerProfiles)
    .set({
      displayName: data.displayName ?? existing.displayName,
      clientId: data.clientId ?? existing.clientId,
      callCount: data.bumpCallCount ? existing.callCount + 1 : (data.callCount ?? existing.callCount),
      lastCalledAt: data.bumpCallCount ? new Date() : (data.lastCalledAt ?? existing.lastCalledAt),
      notes: data.notes ?? existing.notes,
    })
    .where(and(eq(callerProfiles.businessId, businessId), eq(callerProfiles.id, existing.id)));
  return getCallerProfileByPhone(businessId, normalized);
}

// ---------------------------------------------------------------------------
// Caller identification
// ---------------------------------------------------------------------------

export interface IdentifiedCaller {
  profile: CallerProfile | null;
  client: Client | null;
  lead: Lead | null;
}

function findByNormalizedPhone<T extends { phone?: string | null }>(rows: T[], normalized: string): T | null {
  for (const row of rows) {
    if (!row.phone) continue;
    if (normalizePhone(row.phone) === normalized) return row;
  }
  return null;
}

/** Find a lead of this business by phone (normalised). Used by identifyCaller + completeCall (no duplicate leads per phone). */
export async function getLeadByPhone(businessId: number, phoneNumber: string): Promise<Lead | null> {
  const normalized = normalizePhone(phoneNumber);
  if (!normalized) return null;
  const leads = await db.getLeads(businessId);
  return findByNormalizedPhone(leads, normalized);
}

/**
 * Identify a caller: normalise the number, match callerProfiles first,
 * then clients by phone, then leads by phone. Returns nulls, never
 * throws — an unidentified caller is a normal case (unknown number).
 */
export async function identifyCaller(businessId: number, phoneNumber: string): Promise<IdentifiedCaller> {
  const empty: IdentifiedCaller = { profile: null, client: null, lead: null };
  try {
    const normalized = normalizePhone(phoneNumber);
    if (!normalized) return empty;
    const profile = await getCallerProfileByPhone(businessId, normalized);
    let client: Client | null = null;
    let lead: Lead | null = null;
    if (profile?.clientId) {
      client = (await db.getClientById(businessId, profile.clientId)) ?? null;
    }
    if (!client) {
      const clients = await db.getClients(businessId);
      client = findByNormalizedPhone(clients, normalized);
    }
    if (!client) {
      lead = await getLeadByPhone(businessId, normalized);
    }
    return { profile, client, lead };
  } catch {
    return empty;
  }
}

// ---------------------------------------------------------------------------
// Deterministic classification (pure — no DB)
// ---------------------------------------------------------------------------

const VENDOR_WORDS = [
  "invoice",
  "supplier",
  "delivery",
  "materials",
  "vendor",
  "subcontractor",
  "purchase order",
  "parts order",
];

const SERVICE_WORDS = [
  "repair",
  "fix",
  "install",
  "quote",
  "estimate",
  "price",
  "pricing",
  "book",
  "booking",
  "schedule",
  "leak",
  "broken",
  "replace",
  "remodel",
  "renovat",
  "paint",
  "plumb",
  "electric",
  "hvac",
  "roof",
  "fence",
  "deck",
  "drywall",
  "floor",
  "tile",
  "kitchen",
  "bathroom",
  "door",
  "window",
  "drain",
  "clog",
  "faucet",
  "fan",
  "light",
  "outlet",
  "appliance",
  "handyman",
  "job",
  "work",
];

function containsAny(haystack: string, words: string[]): boolean {
  return words.some((word) => haystack.includes(word));
}

export interface ClassifyCallInput {
  transcriptText?: string | null;
  callerClient?: { id: number } | null;
  callerLead?: { id: number } | null;
  emergencyKeywords?: string[] | null;
}

export interface ClassifyCallResult {
  classification: PhoneCallClassification;
  urgent: boolean;
}

/**
 * PURE: classify a call from the speech text + who is calling. Rule
 * order is the contract (see the module header): emergency keywords
 * first, then matched client, then vendor language, then matched lead,
 * then service language for unknown numbers, else 'unknown'. 'other'
 * is never returned — staff set it manually.
 */
export function classifyCall(input: ClassifyCallInput): ClassifyCallResult {
  const text = (input.transcriptText ?? "").toLowerCase();
  const keywords = (input.emergencyKeywords ?? [...DEFAULT_EMERGENCY_KEYWORDS]).map((k) => k.toLowerCase());
  if (text && containsAny(text, keywords)) {
    return { classification: "emergency", urgent: true };
  }
  if (input.callerClient) {
    return { classification: "customer", urgent: false };
  }
  if (text && containsAny(text, VENDOR_WORDS)) {
    return { classification: "vendor", urgent: false };
  }
  if (input.callerLead) {
    return { classification: "new_lead", urgent: false };
  }
  if (text && containsAny(text, SERVICE_WORDS)) {
    return { classification: "new_lead", urgent: false };
  }
  return { classification: "unknown", urgent: false };
}

// ---------------------------------------------------------------------------
// Call completion + CRM wiring (into Phase 5 — no second CRM)
// ---------------------------------------------------------------------------

export interface CompleteCallOutcome {
  durationSeconds?: number | null;
  handledBy?: PhoneCallHandledBy;
  classification?: PhoneCallClassification;
  summary?: string | null;
  notes?: string | null;
  transcript?: string | null;
  details?: CallDetailInput[];
}

/**
 * Close a call. Idempotent: completing twice is a no-op the second
 * time (completedAt is set). Side effects, all best-effort and logged
 * to the Phase 5 CRM — never a second CRM:
 * - bumps the caller profile (callCount / lastCalledAt, upsert by
 *   phone) so the next call greets them by name;
 * - writes a clientCommunications row (channel 'phone', inbound) on
 *   the matched client with the call summary + classification;
 * - a 'new_lead' call with no matched lead creates a Lead (source
 *   'phone', name from the caller profile or "Unknown caller
 *   <number>") and links it; a second call from the same number matches
 *   the existing lead (no duplicate leads per phone per business).
 * Leads have no communications table in Phase 5, so a lead-linked call
 * is recorded via the phoneCalls row + the lead link (and the lead's
 * `message` at creation time) — there is no separate lead-note row.
 * Pipeline auto-advance is 10D's job: this only creates/links + logs.
 */
export async function completeCall(
  businessId: number,
  callId: number,
  outcome: CompleteCallOutcome = {},
): Promise<PhoneCall | null> {
  const call = await getPhoneCallById(businessId, callId);
  if (!call) throw new Error(`Phone call ${callId} not found`);
  if (call.completedAt) return call;

  const patch: Partial<InsertPhoneCall> = {
    completedAt: new Date(),
    handledBy: outcome.handledBy ?? call.handledBy,
    classification: outcome.classification ?? call.classification,
  };
  if (outcome.durationSeconds != null) patch.durationSeconds = outcome.durationSeconds;
  if (outcome.summary != null) patch.summary = outcome.summary;
  if (outcome.notes != null) patch.notes = outcome.notes;
  if (outcome.transcript != null) patch.transcript = outcome.transcript;
  const updated = await updatePhoneCall(businessId, callId, patch);
  if (!updated) return null;

  if (outcome.details && outcome.details.length > 0) {
    await captureCallDetails(businessId, callId, outcome.details);
  }

  // Caller profile: remember them by name next time.
  const client = updated.clientId ? await db.getClientById(businessId, updated.clientId) : null;
  const lead = !client && updated.leadId ? await db.getLeadById(businessId, updated.leadId) : null;
  const displayName =
    updated.callerName ?? client?.name ?? lead?.name ?? `Unknown caller ${updated.callerNumber}`;
  await upsertCallerProfile(businessId, {
    phoneNumber: updated.callerNumber,
    displayName,
    clientId: updated.clientId ?? null,
    bumpCallCount: true,
  }).catch(() => undefined);

  // CRM: log the call on the matched client record.
  if (updated.clientId) {
    await db
      .logCommunication({
        businessId,
        clientId: updated.clientId,
        channel: "phone",
        direction: "inbound",
        subject: `Phone call — ${updated.classification}`,
        body: updated.summary ?? `Phone call (${updated.classification}) from ${updated.callerNumber}.`,
        relatedType: "phoneCall",
        relatedId: updated.id,
        status: "delivered",
      })
      .catch(() => undefined);
  }

  // New-lead creation: only for 'new_lead' calls with no client and no
  // lead yet; an existing lead for this phone is linked, never duplicated.
  if (updated.classification === "new_lead" && !updated.clientId && !updated.leadId) {
    const existingLead = await getLeadByPhone(businessId, updated.callerNumber);
    if (existingLead) {
      await updatePhoneCall(businessId, callId, { leadId: existingLead.id });
    } else {
      const leadId = await db.createLead({
        businessId,
        source: "phone",
        name: displayName,
        email: null,
        phone: updated.callerNumber,
        serviceCategoryId: null,
        // Phase 10D — every lead carries a note of how it arrived: the
        // call summary when one was recorded, otherwise an explicit
        // arrival note (never a bare null message).
        message:
          updated.summary ??
          `Inbound phone call from ${updated.callerNumber} (${updated.classification}) — no summary recorded.`,
        preferredDate: null,
        preferredTimeWindow: null,
        status: "new",
        clientId: null,
        serviceRequestId: null,
        estimateId: null,
      });
      await updatePhoneCall(businessId, callId, { leadId });
    }
  }

  return getPhoneCallById(businessId, callId);
}

// ---------------------------------------------------------------------------
// Twilio Voice webhook handlers (called from server/integrations/webhooks.ts)
// ---------------------------------------------------------------------------

export interface VoiceWebhookResult {
  twiml: string;
  businessId: number | null;
  callId: number | null;
}

/**
 * Inbound call start: route by called number, refuse honestly when the
 * number is unclaimed / Twilio is unconfigured / the receptionist is
 * disabled, otherwise create the phoneCalls row and return the
 * greeting TwiML (with the caller name when known).
 */
export async function handleVoiceInbound(
  params: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<VoiceWebhookResult> {
  const unavailable = { twiml: buildUnavailableTwiml(), businessId: null, callId: null };
  const businessId = await getBusinessIdByVoiceNumber(params.To ?? "");
  if (businessId === null) return unavailable;
  const voiceStatus = getTwilioVoiceStatus(env);
  if (!voiceStatus.configured) return { ...unavailable, businessId };
  const settings = await getEffectiveReceptionistSettings(businessId);
  if (!settings.enabled) return { ...unavailable, businessId };

  const from = params.From ?? "";
  const identified = await identifyCaller(businessId, from);
  const callerName =
    identified.client?.name ?? identified.lead?.name ?? identified.profile?.displayName ?? null;
  const callId = await createPhoneCall({
    businessId,
    callerNumber: normalizePhone(from) ?? from,
    callerName,
    direction: "inbound",
    classification: "unknown",
    clientId: identified.client?.id ?? null,
    leadId: identified.lead?.id ?? null,
    providerCallSid: params.CallSid ?? null,
    startedAt: new Date(),
    durationSeconds: null,
    transcript: null,
    summary: null,
    urgent: false,
    handledBy: "receptionist",
    completedAt: null,
    notes: null,
  });
  return {
    twiml: buildGreetingTwiml({ greetingName: settings.greetingName, voicePersona: settings.voicePersona }, callerName),
    businessId,
    callId,
  };
}

/**
 * Speech-result gather: classify the call from the real speech text,
 * capture the stated reason + callback number as structured details,
 * and return the next TwiML — transfer for emergencies, callback
 * promise otherwise.
 */
export async function handleVoiceGather(
  params: Record<string, string>,
): Promise<VoiceWebhookResult> {
  const unavailable = { twiml: buildUnavailableTwiml(), businessId: null, callId: null };
  const callSid = params.CallSid ?? "";
  if (!callSid) return unavailable;
  // The gather callback carries no business context, so the call is
  // found by its Twilio-issued CallSid (same pattern as the Phase 7
  // delivery-status webhook's provider-id lookup). The webhook is
  // signature-verified, and nothing about the row is returned to the
  // caller — only TwiML — so no cross-tenant data leaks.
  const dbConn = await getDb();
  if (!dbConn) return unavailable;
  const rows = await dbConn.select().from(phoneCalls).where(eq(phoneCalls.providerCallSid, callSid)).limit(1);
  if (rows.length === 0) return unavailable;
  const call = rows[0];
  const businessId = call.businessId;
  const settings = await getEffectiveReceptionistSettings(businessId);
  if (!settings.enabled) return { ...unavailable, businessId, callId: call.id };

  const speech = (params.SpeechResult ?? "").trim();
  if (!speech) {
    return {
      twiml: buildGreetingTwiml({ greetingName: settings.greetingName, voicePersona: settings.voicePersona }, call.callerName),
      businessId,
      callId: call.id,
    };
  }
  const client = call.clientId ? await db.getClientById(businessId, call.clientId) : null;
  const lead = !client && call.leadId ? await db.getLeadById(businessId, call.leadId) : null;
  const { classification, urgent } = classifyCall({
    transcriptText: speech,
    callerClient: client,
    callerLead: lead,
    emergencyKeywords: settings.emergencyKeywordList,
  });
  await updatePhoneCall(businessId, call.id, {
    classification,
    urgent,
    transcript: speech,
    summary: `Caller said: "${speech}" — classified ${classification}.`,
  });
  await captureCallDetails(businessId, call.id, [
    { fieldKey: "callback_number", fieldValue: call.callerNumber },
    { fieldKey: "spoken_reason", fieldValue: speech },
  ]).catch(() => undefined);

  const businessName = settings.greetingName ?? "HandyPro";
  const twiml =
    classification === "emergency"
      ? buildTransferTwiml(businessName)
      : buildVoicemailTwiml(businessName);
  return { twiml, businessId, callId: call.id };
}

/**
 * Call status callback: on 'completed' close the call (duration from
 * CallDuration) through completeCall — CRM logging, profile bump and
 * lead creation included. Other statuses are ignored (no row change).
 * Returns true when a call was closed.
 */
export async function handleVoiceStatus(params: Record<string, string>): Promise<boolean> {
  const callSid = params.CallSid ?? "";
  const callStatus = params.CallStatus ?? "";
  if (!callSid || callStatus !== "completed") return false;
  const dbConn = await getDb();
  if (!dbConn) return false;
  const rows = await dbConn.select().from(phoneCalls).where(eq(phoneCalls.providerCallSid, callSid)).limit(1);
  if (rows.length === 0) return false;
  const call = rows[0];
  const durationSeconds = params.CallDuration ? Number.parseInt(params.CallDuration, 10) : null;
  const closed = await completeCall(call.businessId, call.id, {
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : undefined,
  });
  return closed !== null;
}
