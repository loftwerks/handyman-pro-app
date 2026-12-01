/**
 * Phase 10C — outbound follow-up with a HARD owner-approval gate.
 *
 * - `draftFollowUp` builds DETERMINISTIC templates (Phase 9 §3: never
 *   labelled AI) from real data. The body never invents a date, price
 *   or name — missing data leaves a named placeholder the owner can
 *   see (e.g. "[no appointment date on file]") and the draft is marked
 *   `needsReview: true` in the response (computed, not a column).
 * - Approval gate state machine: draft → approved → sent;
 *   draft → pending_approval → approved → sent;
 *   draft/pending_approval/approved → declined. `send` is refused
 *   unless the row is 'approved' (BAD_REQUEST otherwise). When the
 *   provider is unconfigured the send returns {sent:false,
 *   reason:'not_configured'} and the row STAYS 'approved' — it never
 *   flips to 'sent' or 'failed' on a config refusal; 'failed' is only
 *   for a real provider error. Every send attempt (success AND honest
 *   refusal) writes a messageDeliveries row + a clientCommunications
 *   row — the attempt is logged, never pretended.
 * - `queueFromAutomation` is the scheduler hook: when an automation
 *   rule would send a follow-up message, the tick routes it here
 *   instead of sending directly — ONLY for the four follow-up kinds,
 *   and ONLY when the business's receptionistSettings says so
 *   (`requireApprovalForAutomatedFollowUps`, default TRUE; a missing
 *   settings row also means TRUE — Lord's rule is "approved by me
 *   before anything goes out"). The helper is inert for other kinds
 *   and when the gate is off, and it dedupes: a target+kind that
 *   already has a draft/pending/approved row is not queued twice.
 *
 * Sends go through the Phase 7 provider adapters directly
 * (sendEmail / sendSms — the bidOutreach pattern), because outbound
 * messages are address-bound (client OR lead) while delivery.ts's
 * sendClientMessage is client-bound. Integration-settings `enabled`
 * toggles are respected the same way.
 *
 * TENANCY (Phase 8): every function takes businessId first;
 * single-row getters return null, never undefined.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import {
  FOLLOW_UP_KINDS,
  outboundMessages,
  type InsertOutboundMessage,
  type OutboundMessage,
  type OutboundMessageChannel,
  type OutboundMessageKind,
  type OutboundMessageStatus,
} from "../drizzle/schema";
import { getDb } from "./db";
import * as db from "./db";
import { getEnvConfig } from "./integrations/config";
import { sendEmail } from "./integrations/sendgrid";
import { sendSms } from "./integrations/twilio";
import type { FetchFn } from "./integrations/quickbooks";
import { getEffectiveReceptionistSettings } from "./receptionist";
import { appendLeadNote } from "./pipeline";

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function getOutboundMessages(
  businessId: number,
  filters?: { kind?: OutboundMessageKind; status?: OutboundMessageStatus; channel?: OutboundMessageChannel },
): Promise<OutboundMessage[]> {
  const dbConn = await getDb();
  if (!dbConn) return [];
  const conditions = [eq(outboundMessages.businessId, businessId)];
  if (filters?.kind) conditions.push(eq(outboundMessages.kind, filters.kind));
  if (filters?.status) conditions.push(eq(outboundMessages.status, filters.status));
  if (filters?.channel) conditions.push(eq(outboundMessages.channel, filters.channel));
  return dbConn
    .select()
    .from(outboundMessages)
    .where(and(...conditions))
    .orderBy(desc(outboundMessages.createdAt), desc(outboundMessages.id));
}

export async function getOutboundMessageById(businessId: number, id: number): Promise<OutboundMessage | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(outboundMessages)
    .where(and(eq(outboundMessages.businessId, businessId), eq(outboundMessages.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createOutboundMessage(data: InsertOutboundMessage): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const result = await dbConn.insert(outboundMessages).values(data);
  return result[0].insertId;
}

export async function updateOutboundMessage(
  businessId: number,
  id: number,
  data: Partial<InsertOutboundMessage>,
): Promise<OutboundMessage | null> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .update(outboundMessages)
    .set(data)
    .where(and(eq(outboundMessages.businessId, businessId), eq(outboundMessages.id, id)));
  return getOutboundMessageById(businessId, id);
}

/**
 * Edit the body/subject of an outbound message — ONLY while it is a
 * 'draft' or 'pending_approval'. Approved/sent/declined/failed rows
 * are immutable: the owner fixes the wording before approving instead
 * of declining + re-drafting. Throws on a missing row or a locked
 * status (the router maps both).
 */
export async function updateOutboundMessageContent(
  businessId: number,
  id: number,
  data: { body?: string; subject?: string | null },
): Promise<OutboundMessage | null> {
  const row = await getOutboundMessageById(businessId, id);
  if (!row) throw new Error(`Outbound message ${id} not found`);
  if (row.status !== "draft" && row.status !== "pending_approval") {
    throw new Error(`Outbound message ${id} is ${row.status} — only drafts or pending approvals can be edited`);
  }
  const patch: Partial<InsertOutboundMessage> = {};
  if (data.body != null) patch.body = data.body;
  if (data.subject !== undefined) patch.subject = data.subject;
  return updateOutboundMessage(businessId, id, patch);
}

/** Approvals awaiting the owner: outboundMessages in 'pending_approval'. */
export async function countPendingOutboundMessages(businessId: number): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) return 0;
  const rows = await dbConn
    .select({ count: sql<number>`COUNT(*)` })
    .from(outboundMessages)
    .where(and(eq(outboundMessages.businessId, businessId), eq(outboundMessages.status, "pending_approval")));
  return rows[0]?.count ?? 0;
}

// ---------------------------------------------------------------------------
// Deterministic draft templates (pure — never labelled AI)
// ---------------------------------------------------------------------------

export interface FollowUpContentInput {
  businessName: string;
  clientName?: string | null;
  estimateNumber?: string | null;
  estimateTotal?: string | null;
  estimateSentAt?: Date | string | null;
  jobTitle?: string | null;
  jobDate?: Date | string | null;
  jobTime?: string | null;
  technicianName?: string | null;
  lastJobDate?: Date | string | null;
}

export interface FollowUpContent {
  subject: string;
  body: string;
  /** True when any named placeholder was used — the owner must review. */
  needsReview: boolean;
}

function formatMoney(value: string | null | undefined): string | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : null;
}

function formatDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

/**
 * PURE: build the subject + body for a follow-up kind from real data.
 * Missing data becomes a NAMED placeholder (never an invented date,
 * price or name) and sets needsReview.
 */
export function buildFollowUpContent(kind: OutboundMessageKind, input: FollowUpContentInput): FollowUpContent {
  const business = input.businessName;
  const name = input.clientName ?? "[no client name on file]";
  let needsReview = input.clientName == null;
  const signOff = `\n\nThank you,\n${business}`;

  switch (kind) {
    case "appointment_reminder": {
      const when = formatDate(input.jobDate);
      if (!when) needsReview = true;
      const time = input.jobTime ?? "[no appointment time on file]";
      if (!input.jobTime) needsReview = true;
      const tech = input.technicianName ?? "[no technician assigned]";
      if (!input.technicianName) needsReview = true;
      const job = input.jobTitle ?? "[no job title on file]";
      if (!input.jobTitle) needsReview = true;
      return {
        subject: `Appointment reminder — ${input.jobTitle ?? "your upcoming visit"}`,
        body:
          `Hi ${name},\n\nThis is a reminder that ${business} is scheduled for "${job}" on ${when ?? "[no appointment date on file]"} at ${time}. ` +
          `Your technician is ${tech}.\n\nReply to this message if you need to reschedule.` +
          signOff,
        needsReview,
      };
    }
    case "estimate_followup": {
      const total = formatMoney(input.estimateTotal);
      if (!total) needsReview = true;
      const sent = formatDate(input.estimateSentAt);
      if (!sent) needsReview = true;
      const number = input.estimateNumber ?? "[no estimate number on file]";
      if (!input.estimateNumber) needsReview = true;
      return {
        subject: `Estimate ${input.estimateNumber ?? ""} — following up`.trim(),
        body:
          `Hi ${name},\n\nJust a quick follow-up: estimate ${number} (${input.jobTitle ?? "your project"}) — ${total ?? "[no total on file]"} — was sent on ${sent ?? "[no sent date on file]"} and is still waiting for your response. ` +
          `Reply to this message or log in to the portal to approve, decline or ask for changes.` +
          signOff,
        needsReview,
      };
    }
    case "review_request": {
      const job = input.jobTitle ?? "[no completed job on file]";
      if (!input.jobTitle) needsReview = true;
      return {
        subject: "How did we do?",
        body:
          `Hi ${name},\n\nYour job "${job}" is complete — how did we do? ` +
          `A quick review helps other homeowners find us, and it means a lot to the team.` +
          signOff,
        needsReview,
      };
    }
    case "past_customer_checkin": {
      const last = formatDate(input.lastJobDate);
      if (!last) needsReview = true;
      return {
        subject: "Checking in — ready for your next project?",
        body:
          `Hi ${name},\n\nIt's been a while since your last job with us${last ? ` (${last})` : " [no previous job on file]"}. ` +
          `If something around the house needs attention, reply to this message and we'll get you booked in.` +
          signOff,
        needsReview,
      };
    }
    case "other":
    default: {
      return {
        subject: `A note from ${business}`,
        body: `Hi ${name},\n\n[Write your message here before sending.]` + signOff,
        needsReview: true,
      };
    }
  }
}

export interface DraftFollowUpTarget {
  clientId?: number | null;
  leadId?: number | null;
  estimateId?: number | null;
  invoiceId?: number | null;
  serviceRequestId?: number | null;
}

export interface DraftFollowUpResult {
  message: OutboundMessage;
  needsReview: boolean;
}

/**
 * Build a draft from real data and store it as status 'draft'. The
 * recipient address comes from the target (client/lead email for
 * email, phone for SMS); a missing address refuses with an Error
 * (the router maps it to BAD_REQUEST) — a draft with nowhere to go
 * is never created.
 */
export async function draftFollowUp(
  businessId: number,
  kind: OutboundMessageKind,
  target: DraftFollowUpTarget,
  channel: OutboundMessageChannel,
): Promise<DraftFollowUpResult> {
  const businessSettings = await db.getBusinessSettings(businessId);
  const businessName = businessSettings?.businessName ?? "HandyPro";
  const client = target.clientId ? await db.getClientById(businessId, target.clientId) : null;
  if (target.clientId && !client) throw new Error(`Client ${target.clientId} not found`);
  const lead = target.leadId ? await db.getLeadById(businessId, target.leadId) : null;
  if (target.leadId && !lead) throw new Error(`Lead ${target.leadId} not found`);
  const estimate = target.estimateId ? await db.getEstimateById(businessId, target.estimateId) : null;
  if (target.estimateId && !estimate) throw new Error(`Estimate ${target.estimateId} not found`);
  const invoice = target.invoiceId ? await db.getInvoiceById(businessId, target.invoiceId) : null;
  if (target.invoiceId && !invoice) throw new Error(`Invoice ${target.invoiceId} not found`);
  const job = target.serviceRequestId ? await db.getServiceRequestById(businessId, target.serviceRequestId) : null;
  if (target.serviceRequestId && !job) throw new Error(`Service request ${target.serviceRequestId} not found`);

  const recipientAddress = channel === "email" ? (client?.email ?? lead?.email ?? null) : (client?.phone ?? lead?.phone ?? null);
  if (!recipientAddress) {
    throw new Error(`No ${channel === "email" ? "email" : "phone"} on file for this target — add one before drafting`);
  }

  let technicianName: string | null = null;
  if (job?.technicianId) {
    const tech = await db.getTechnicianById(businessId, job.technicianId);
    technicianName = tech?.name ?? null;
  }
  let lastJobDate: Date | string | null = null;
  if (kind === "past_customer_checkin" && client) {
    const jobs = await db.getServiceRequests(businessId, { clientId: client.id, status: "completed" });
    const latest = jobs
      .map((j) => j.actualEndTime ?? j.updatedAt)
      .filter(Boolean)
      .sort((a, b) => new Date(b as Date).getTime() - new Date(a as Date).getTime())[0];
    lastJobDate = latest ?? null;
  }

  const content = buildFollowUpContent(kind, {
    businessName,
    clientName: client?.name ?? lead?.name ?? null,
    estimateNumber: estimate?.estimateNumber ?? null,
    estimateTotal: estimate?.total ?? null,
    estimateSentAt: estimate?.sentAt ?? null,
    jobTitle: job?.title ?? estimate?.title ?? null,
    jobDate: job?.scheduledDate ?? null,
    jobTime: job?.scheduledStartTime ?? null,
    technicianName,
    lastJobDate,
  });
  const id = await createOutboundMessage({
    businessId,
    kind,
    clientId: target.clientId ?? null,
    leadId: target.leadId ?? null,
    estimateId: target.estimateId ?? null,
    invoiceId: target.invoiceId ?? null,
    serviceRequestId: target.serviceRequestId ?? null,
    channel,
    recipientAddress,
    subject: content.subject,
    body: content.body,
    status: "draft",
  });
  const message = await getOutboundMessageById(businessId, id);
  if (!message) throw new Error("Failed to create outbound message");
  return { message, needsReview: content.needsReview };
}

// ---------------------------------------------------------------------------
// Approval gate
// ---------------------------------------------------------------------------

/** Approve a draft / pending-approval row (owner/admin). Only from 'draft' or 'pending_approval'. */
export async function approveOutboundMessage(businessId: number, id: number, approvedByUserId: number): Promise<OutboundMessage | null> {
  const row = await getOutboundMessageById(businessId, id);
  if (!row) throw new Error(`Outbound message ${id} not found`);
  if (row.status !== "draft" && row.status !== "pending_approval") {
    throw new Error(`Outbound message ${id} is ${row.status} — only drafts or pending approvals can be approved`);
  }
  return updateOutboundMessage(businessId, id, {
    status: "approved",
    approvedByUserId,
    approvedAt: new Date(),
  });
}

/** Decline a draft / pending-approval / approved row (owner/admin). */
export async function declineOutboundMessage(businessId: number, id: number): Promise<OutboundMessage | null> {
  const row = await getOutboundMessageById(businessId, id);
  if (!row) throw new Error(`Outbound message ${id} not found`);
  if (row.status !== "draft" && row.status !== "pending_approval" && row.status !== "approved") {
    throw new Error(`Outbound message ${id} is ${row.status} — only drafts, pending approvals or approved messages can be declined`);
  }
  return updateOutboundMessage(businessId, id, { status: "declined" });
}

export type OutboundSendOutcome =
  | { sent: true; providerMessageId: string | null }
  | { sent: false; reason: "not_configured" }
  | { sent: false; reason: "error"; error: string };

/**
 * PURE: the row patch a send outcome produces. Throws unless the row is
 * 'approved' (the gate). A config refusal produces NO patch — the row
 * stays 'approved'. A real provider error flips to 'failed'.
 */
export function outboundSendTransition(
  currentStatus: OutboundMessageStatus,
  outcome: OutboundSendOutcome,
): Partial<InsertOutboundMessage> | null {
  if (currentStatus !== "approved") {
    throw new Error(`Outbound message is ${currentStatus} — only approved messages can be sent`);
  }
  if (outcome.sent) {
    return { status: "sent", sentAt: new Date(), providerMessageId: outcome.providerMessageId };
  }
  if (outcome.reason === "not_configured") return null;
  return { status: "failed", failureReason: outcome.error };
}

export type SendOutboundMessageResult =
  | { sent: true; channel: OutboundMessageChannel; providerMessageId: string | null }
  | { sent: false; reason: "not_configured" | "error"; missingVars?: string[]; error?: string };

export interface SendOutboundMessageOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchFn;
}

async function logSendAttempt(
  businessId: number,
  row: OutboundMessage,
  status: "queued" | "sent" | "failed",
  providerMessageId: string | null,
  error: string | null,
): Promise<void> {
  const provider = row.channel === "email" ? "sendgrid" : "twilio";
  await db
    .createMessageDelivery({
      businessId,
      channel: row.channel,
      direction: "outbound",
      clientId: row.clientId ?? null,
      relatedType: "outboundMessage",
      relatedId: row.id,
      provider,
      providerMessageId,
      status,
      recipient: row.recipientAddress,
      subject: row.subject ?? null,
      body: row.body,
      error,
    })
    .catch(() => undefined);
  if (row.clientId) {
    const note =
      status === "queued"
        ? `\n\n(Send refused — provider not configured. Message stays approved.)`
        : status === "failed"
          ? `\n\n(Send failed: ${error ?? "provider error"})`
          : "";
    await db
      .logCommunication({
        businessId,
        clientId: row.clientId,
        channel: row.channel,
        direction: "outbound",
        subject: row.subject ?? `Follow-up (${row.kind})`,
        body: `${row.body}${note}`,
        relatedType: "outboundMessage",
        relatedId: row.id,
        status,
      })
      .catch(() => undefined);
  } else if (row.leadId) {
    // Phase 10D — lead-addressed sends: leads have no communications
    // table (Phase 5), so the attempt is recorded on the lead's message
    // field (the same audit-trail pattern as the pipeline notes). The
    // messageDeliveries row above is the provider-level record; this
    // note is what the staff sees on the lead.
    const outcome =
      status === "queued"
        ? `send refused — provider not configured (${error ?? "no provider"}); message stays approved`
        : status === "failed"
          ? `send failed: ${error ?? "provider error"}`
          : "sent";
    await appendLeadNote(
      businessId,
      row.leadId,
      `Follow-up (${row.kind}) via ${row.channel} to ${row.recipientAddress}: ${outcome}.`,
    );
  }
}

/**
 * Send an APPROVED outbound message via the Phase 7 provider adapters
 * (SendGrid email / Twilio SMS). Refuses honestly when the provider is
 * not configured (row stays 'approved') and when there is no recipient
 * address. 'sent' is set only after the provider accepts the message.
 * Every attempt — success AND honest refusal — is logged in
 * messageDeliveries + clientCommunications. Never throws for expected
 * states.
 */
export async function sendOutboundMessage(
  businessId: number,
  id: number,
  opts: SendOutboundMessageOptions = {},
): Promise<SendOutboundMessageResult> {
  const row = await getOutboundMessageById(businessId, id);
  if (!row) throw new Error(`Outbound message ${id} not found`);
  if (row.status !== "approved") {
    throw new Error(`Outbound message ${id} is ${row.status} — only approved messages can be sent`);
  }
  if (!row.recipientAddress || row.recipientAddress.trim() === "") {
    return { sent: false, reason: "error", error: "No recipient address on file" };
  }
  const env = opts.env ?? process.env;
  const integrationKey = row.channel === "email" ? "sendgrid" : "twilio";
  const cfg = getEnvConfig(integrationKey, env);
  if (!cfg.configured) {
    await logSendAttempt(
      businessId,
      row,
      "queued",
      null,
      `Send refused: ${integrationKey} not configured (missing: ${cfg.missingEnvVars.join(", ")}). Message stays approved.`,
    );
    return { sent: false, reason: "not_configured", missingVars: cfg.missingEnvVars };
  }
  const settings = await db.getIntegrationSettings(businessId, integrationKey);
  if (settings && !settings.enabled) {
    await logSendAttempt(
      businessId,
      row,
      "queued",
      null,
      `Send refused: ${integrationKey} disabled in integration settings. Message stays approved.`,
    );
    return { sent: false, reason: "not_configured", missingVars: [`${integrationKey} disabled in integration settings`] };
  }

  const businessSettings = await db.getBusinessSettings(businessId);
  const businessName = businessSettings?.businessName ?? "HandyPro";
  try {
    let providerMessageId: string | null = null;
    if (row.channel === "email") {
      const result = await sendEmail({
        apiKey: env.SENDGRID_API_KEY as string,
        fromEmail: settings?.senderEmail ?? (env.SENDGRID_FROM_EMAIL as string),
        fromName: settings?.senderName ?? (env.SENDGRID_FROM_NAME as string | undefined) ?? null,
        toEmail: row.recipientAddress.trim(),
        toName: null,
        message: {
          subject: row.subject ?? `A note from ${businessName}`,
          text: `${row.body}\n\n— ${businessName}`,
          html: `<p>${row.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`,
        },
        fetchImpl: opts.fetchImpl,
      });
      providerMessageId = result.messageId;
    } else {
      const result = await sendSms({
        accountSid: env.TWILIO_ACCOUNT_SID as string,
        authToken: env.TWILIO_AUTH_TOKEN as string,
        fromNumber: env.TWILIO_FROM_NUMBER as string,
        to: row.recipientAddress.trim(),
        body: row.body,
        fetchImpl: opts.fetchImpl,
      });
      providerMessageId = result.sid;
    }
    const patch = outboundSendTransition(row.status, { sent: true, providerMessageId });
    if (patch) await updateOutboundMessage(businessId, id, patch);
    await logSendAttempt(businessId, row, "sent", providerMessageId, null);
    return { sent: true, channel: row.channel, providerMessageId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const patch = outboundSendTransition(row.status, { sent: false, reason: "error", error: message });
    if (patch) await updateOutboundMessage(businessId, id, patch);
    await logSendAttempt(businessId, row, "failed", null, message);
    return { sent: false, reason: "error", error: message };
  }
}

// ---------------------------------------------------------------------------
// Scheduler hook — route automation sends through the approval queue
// ---------------------------------------------------------------------------

/** True when the approval gate applies to this kind for this business. */
export async function shouldQueueForApproval(businessId: number, kind: OutboundMessageKind): Promise<boolean> {
  if (!(FOLLOW_UP_KINDS as readonly string[]).includes(kind)) return false;
  const settings = await getEffectiveReceptionistSettings(businessId);
  // A missing settings row means TRUE (the effective-settings default):
  // nothing goes out without the owner's approval.
  return settings.requireApprovalForAutomatedFollowUps;
}

export interface QueueFromAutomationInput {
  kind: OutboundMessageKind;
  clientId?: number | null;
  leadId?: number | null;
  estimateId?: number | null;
  invoiceId?: number | null;
  serviceRequestId?: number | null;
  channel: OutboundMessageChannel;
  recipientAddress: string;
  subject: string;
  body: string;
}

export interface QueueFromAutomationResult {
  queued: boolean;
  message: OutboundMessage | null;
  reason: string;
  deduped?: boolean;
}

/**
 * Queue an automation-triggered follow-up as 'pending_approval' instead
 * of sending it. Returns {queued:false} when the gate does not apply
 * (kind outside the four, or the business turned the gate off) — the
 * caller then falls through to its existing direct-send path. Dedupes:
 * a target+kind that already has a draft / pending / approved row is
 * not queued twice.
 */
export async function queueFromAutomation(
  businessId: number,
  input: QueueFromAutomationInput,
): Promise<QueueFromAutomationResult> {
  if (!(FOLLOW_UP_KINDS as readonly string[]).includes(input.kind)) {
    return { queued: false, message: null, reason: `kind ${input.kind} is not covered by the approval gate` };
  }
  if (!(await shouldQueueForApproval(businessId, input.kind))) {
    return { queued: false, message: null, reason: "approval gate is off for this business" };
  }
  const existing = await getOutboundMessages(businessId, { kind: input.kind });
  const open = existing.find(
    (row) =>
      (row.status === "draft" || row.status === "pending_approval" || row.status === "approved") &&
      (row.clientId ?? null) === (input.clientId ?? null) &&
      (row.leadId ?? null) === (input.leadId ?? null) &&
      (row.estimateId ?? null) === (input.estimateId ?? null) &&
      (row.invoiceId ?? null) === (input.invoiceId ?? null) &&
      (row.serviceRequestId ?? null) === (input.serviceRequestId ?? null) &&
      row.channel === input.channel,
  );
  if (open) {
    return { queued: true, message: open, reason: "already awaiting approval", deduped: true };
  }
  const id = await createOutboundMessage({
    businessId,
    kind: input.kind,
    clientId: input.clientId ?? null,
    leadId: input.leadId ?? null,
    estimateId: input.estimateId ?? null,
    invoiceId: input.invoiceId ?? null,
    serviceRequestId: input.serviceRequestId ?? null,
    channel: input.channel,
    recipientAddress: input.recipientAddress,
    subject: input.subject,
    body: input.body,
    status: "pending_approval",
  });
  const message = await getOutboundMessageById(businessId, id);
  return { queued: true, message, reason: "queued for owner approval" };
}
