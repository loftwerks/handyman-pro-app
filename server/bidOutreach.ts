/**
 * Phase 10B — sub / supplier pricing outreach drafts.
 *
 * - `draftOutreach` builds a DETERMINISTIC template (Phase 9 §3:
 *   never labelled AI) from the opportunity (agency, title, due
 *   date), the takeoff quantities (if any), and the business profile.
 *   The body asks for pricing by a reply-by date (bid due minus 3
 *   days). Stored as status 'draft'.
 * - `approveOutreach` (owner/admin via the router) moves draft →
 *   approved. Nothing is ever sent without approval.
 * - `sendOutreach` sends ONLY through the Phase 7 delivery layer
 *   (SendGrid email / Twilio SMS, same provider functions delivery.ts
 *   uses) and ONLY when that provider is configured. Unconfigured →
 *   honest {sent:false, reason:'not_configured'} and the draft stays
 *   'approved'. A provider error leaves it 'approved' too — 'sent'
 *   is set only after a real provider acceptance. The attempt is
 *   logged in messageDeliveries (relatedType 'outreach').
 *   Channel: recipientContact containing '@' → email, otherwise SMS.
 *   No provider is configured in this environment, so the live path
 *   today is always the honest refusal.
 *
 * TENANCY (Phase 8): every function takes businessId first;
 * single-row getters return null, never undefined.
 */
import { and, desc, eq } from "drizzle-orm";
import { outreachDrafts, type InsertOutreachDraft, type OutreachDraftKind } from "../drizzle/schema";
import { getDb } from "./db";
import * as db from "./db";
import { getBidOpportunityById } from "./bidBoard";
import { getBidTakeoffs } from "./bidTakeoffs";
import { getEnvConfig } from "./integrations/config";
import { sendEmail } from "./integrations/sendgrid";
import { sendSms } from "./integrations/twilio";
import type { FetchFn } from "./integrations/quickbooks";

// ---------------------------------------------------------------------------
// Pure template
// ---------------------------------------------------------------------------

export interface OutreachDraftInput {
  kind: OutreachDraftKind;
  recipientName: string | null;
  recipientContact: string | null;
  business: { name: string | null; phone: string | null; email: string | null };
  opportunity: { title: string; agency: string; location: string; bidDueAt: Date };
  takeoffs: Array<{ label: string; quantity: string | number; unit: string }>;
}

export interface OutreachDraftContent {
  subject: string;
  body: string;
}

function formatLongDate(d: Date): string {
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

/**
 * PURE: build the outreach subject + body. Reply-by date = bid due
 * minus 3 days. Takeoff quantities are listed when present so the
 * recipient can price against real quantities. Deterministic template
 * — no AI, no provider call.
 */
export function buildOutreachDraft(input: OutreachDraftInput): OutreachDraftContent {
  const businessName = input.business.name ?? "HandyPro";
  const kindLabel = input.kind === "sub" ? "Subcontractor" : "Supplier";
  const subject = `Pricing request — ${input.opportunity.title} (${input.opportunity.agency})`;
  const replyBy = new Date(input.opportunity.bidDueAt);
  replyBy.setDate(replyBy.getDate() - 3);
  const lines: string[] = [];
  lines.push(`Hello${input.recipientName ? ` ${input.recipientName}` : ""},`);
  lines.push("");
  lines.push(
    `${businessName} is bidding on "${input.opportunity.title}" for ${input.opportunity.agency} (${input.opportunity.location}). Bids are due ${formatLongDate(input.opportunity.bidDueAt)}.`,
  );
  lines.push("");
  if (input.takeoffs.length > 0) {
    lines.push(`We are looking for ${kindLabel.toLowerCase()} pricing on the following quantities:`);
    for (const t of input.takeoffs) {
      lines.push(`- ${t.label}: ${Number(t.quantity)} ${t.unit}`);
    }
    lines.push("");
  } else {
    lines.push(`We are looking for ${kindLabel.toLowerCase()} pricing for this project — scope details to follow on request.`);
    lines.push("");
  }
  lines.push(
    `Could you please send your pricing by ${formatLongDate(replyBy)} so we have time to include it in our bid?`,
  );
  lines.push("");
  lines.push("Thank you,");
  lines.push(businessName);
  if (input.business.phone) lines.push(input.business.phone);
  if (input.business.email) lines.push(input.business.email);
  return { subject, body: lines.join("\n") };
}

// ---------------------------------------------------------------------------
// CRUD + approve
// ---------------------------------------------------------------------------

export async function getOutreachDrafts(businessId: number, opportunityId?: number) {
  const dbConn = await getDb();
  if (!dbConn) return [];
  const conditions = [eq(outreachDrafts.businessId, businessId)];
  if (opportunityId != null) conditions.push(eq(outreachDrafts.opportunityId, opportunityId));
  return dbConn
    .select()
    .from(outreachDrafts)
    .where(and(...conditions))
    .orderBy(desc(outreachDrafts.createdAt), desc(outreachDrafts.id));
}

export async function getOutreachDraftById(businessId: number, id: number) {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(outreachDrafts)
    .where(and(eq(outreachDrafts.businessId, businessId), eq(outreachDrafts.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createOutreachDraft(data: InsertOutreachDraft): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const result = await dbConn.insert(outreachDrafts).values(data);
  return result[0].insertId;
}

export async function updateOutreachDraft(
  businessId: number,
  id: number,
  data: Partial<InsertOutreachDraft>,
): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .update(outreachDrafts)
    .set(data)
    .where(and(eq(outreachDrafts.businessId, businessId), eq(outreachDrafts.id, id)));
}

export async function deleteOutreachDraft(businessId: number, id: number): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .delete(outreachDrafts)
    .where(and(eq(outreachDrafts.businessId, businessId), eq(outreachDrafts.id, id)));
}

/** Build + store a draft outreach (status 'draft'). Throws when the opp is missing. */
export async function draftOutreach(
  businessId: number,
  opportunityId: number | null,
  kind: OutreachDraftKind,
  recipientName: string | null,
  recipientContact: string | null,
  createdByUserId: number,
) {
  let opportunity: OutreachDraftInput["opportunity"] | null = null;
  let takeoffs: OutreachDraftInput["takeoffs"] = [];
  if (opportunityId != null) {
    const opp = await getBidOpportunityById(businessId, opportunityId);
    if (!opp) throw new Error(`Bid opportunity ${opportunityId} not found`);
    opportunity = { title: opp.title, agency: opp.agency, location: opp.location, bidDueAt: opp.bidDueAt };
    takeoffs = (await getBidTakeoffs(businessId, opportunityId)).map((t) => ({
      label: t.label,
      quantity: Number(t.quantity),
      unit: t.unit,
    }));
  }
  const settings = await db.getBusinessSettings(businessId);
  const content = buildOutreachDraft({
    kind,
    recipientName,
    recipientContact,
    business: {
      name: settings?.businessName ?? null,
      phone: settings?.phone ?? null,
      email: settings?.email ?? null,
    },
    opportunity: opportunity ?? {
      title: "Upcoming project",
      agency: "TBD",
      location: "",
      bidDueAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    },
    takeoffs,
  });
  const id = await createOutreachDraft({
    businessId,
    opportunityId,
    kind,
    recipientName,
    recipientContact,
    subject: content.subject,
    body: content.body,
    status: "draft",
    createdByUserId,
  });
  return getOutreachDraftById(businessId, id);
}

/** Approve a draft (draft → approved). Only from 'draft'. */
export async function approveOutreach(businessId: number, id: number) {
  const draft = await getOutreachDraftById(businessId, id);
  if (!draft) throw new Error(`Outreach draft ${id} not found`);
  if (draft.status !== "draft") {
    throw new Error(`Outreach draft ${id} is ${draft.status} — only drafts can be approved`);
  }
  await updateOutreachDraft(businessId, id, { status: "approved" });
  return getOutreachDraftById(businessId, id);
}

/** Decline a draft (draft/approved → declined). */
export async function declineOutreach(businessId: number, id: number) {
  const draft = await getOutreachDraftById(businessId, id);
  if (!draft) throw new Error(`Outreach draft ${id} not found`);
  if (draft.status !== "draft" && draft.status !== "approved") {
    throw new Error(`Outreach draft ${id} is ${draft.status} — only drafts or approved drafts can be declined`);
  }
  await updateOutreachDraft(businessId, id, { status: "declined" });
  return getOutreachDraftById(businessId, id);
}

// ---------------------------------------------------------------------------
// Send (Phase 7 delivery layer only, only when configured)
// ---------------------------------------------------------------------------

export type SendOutreachResult =
  | { sent: true; channel: "email" | "sms"; providerMessageId: string | null }
  | { sent: false; reason: "not_configured" | "no_recipient" | "error"; missingVars?: string[]; error?: string };

export interface SendOutreachOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchFn;
}

/**
 * Send an APPROVED outreach draft. Channel follows the recipient
 * contact: an '@' address → SendGrid email, anything else → Twilio
 * SMS. Refuses honestly when the provider is not configured (draft
 * stays 'approved') and when there is no recipient contact. 'sent' is
 * set only after the provider accepts the message; the attempt is
 * logged in messageDeliveries. Never throws for expected states.
 */
export async function sendOutreach(
  businessId: number,
  id: number,
  opts: SendOutreachOptions = {},
): Promise<SendOutreachResult> {
  const draft = await getOutreachDraftById(businessId, id);
  if (!draft) throw new Error(`Outreach draft ${id} not found`);
  if (draft.status !== "approved") {
    throw new Error(`Outreach draft ${id} is ${draft.status} — only approved drafts can be sent`);
  }
  if (!draft.recipientContact || draft.recipientContact.trim() === "") {
    return { sent: false, reason: "no_recipient" };
  }
  const env = opts.env ?? process.env;
  const isEmail = draft.recipientContact.includes("@");
  const channel = isEmail ? "email" : "sms";
  const integrationKey = isEmail ? "sendgrid" : "twilio";
  const cfg = getEnvConfig(integrationKey, env);
  if (!cfg.configured) {
    return { sent: false, reason: "not_configured", missingVars: cfg.missingEnvVars };
  }
  const settings = await db.getIntegrationSettings(businessId, integrationKey);
  if (settings && !settings.enabled) {
    return { sent: false, reason: "not_configured", missingVars: [`${integrationKey} disabled in integration settings`] };
  }

  const settings2 = await db.getBusinessSettings(businessId);
  const businessName = settings2?.businessName ?? "HandyPro";
  try {
    let providerMessageId: string | null = null;
    if (isEmail) {
      const result = await sendEmail({
        apiKey: env.SENDGRID_API_KEY as string,
        fromEmail: settings?.senderEmail ?? (env.SENDGRID_FROM_EMAIL as string),
        fromName: settings?.senderName ?? (env.SENDGRID_FROM_NAME as string | undefined) ?? null,
        toEmail: draft.recipientContact.trim(),
        toName: draft.recipientName ?? null,
        message: {
          subject: draft.subject,
          text: `${draft.body}\n\n— ${businessName}`,
          html: `<p>${draft.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`,
        },
        fetchImpl: opts.fetchImpl,
      });
      providerMessageId = result.messageId;
    } else {
      const result = await sendSms({
        accountSid: env.TWILIO_ACCOUNT_SID as string,
        authToken: env.TWILIO_AUTH_TOKEN as string,
        fromNumber: env.TWILIO_FROM_NUMBER as string,
        to: draft.recipientContact.trim(),
        body: draft.body,
        fetchImpl: opts.fetchImpl,
      });
      providerMessageId = result.sid;
    }
    await db.createMessageDelivery({
      businessId,
      channel,
      direction: "outbound",
      clientId: null,
      relatedType: "outreach",
      relatedId: draft.id,
      provider: integrationKey,
      providerMessageId,
      status: "sent",
      recipient: draft.recipientContact,
      subject: isEmail ? draft.subject : "Outreach SMS",
      body: draft.body,
      error: null,
    }).catch(() => undefined);
    await updateOutreachDraft(businessId, id, { status: "sent" });
    return { sent: true, channel, providerMessageId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.createMessageDelivery({
      businessId,
      channel,
      direction: "outbound",
      clientId: null,
      relatedType: "outreach",
      relatedId: draft.id,
      provider: integrationKey,
      providerMessageId: null,
      status: "failed",
      recipient: draft.recipientContact,
      subject: isEmail ? draft.subject : "Outreach SMS",
      body: draft.body,
      error: message,
    }).catch(() => undefined);
    return { sent: false, reason: "error", error: message };
  }
}
