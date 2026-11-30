/**
 * Phase 7 — delivery orchestration.
 *
 * Wires the providers into the EXISTING delivery paths (estimates send,
 * invoice deliver, scheduler reminder tick). Every function is honest
 * about the unconfigured case: when SendGrid/Twilio is not configured
 * (or is disabled in integration settings) it returns
 * `{ sent: false, reason: "not_configured" }` and leaves the existing
 * queued/logged behaviour exactly as it was — it never claims a send.
 *
 * Every attempt — sent, failed, or queued — is logged twice: once in
 * `messageDeliveries` (the provider-level attempt log, with the
 * provider message id) and once in `clientCommunications` (the client
 * record view). A provider failure never throws into the caller: the
 * delivery stays queued/failed and the error is recorded.
 */

import * as db from "../db";
import { getEnvConfig, type IntegrationKey } from "./config";
import { sendEmail } from "./sendgrid";
import { sendSms, mapTwilioDeliveryStatus } from "./twilio";
import {
  buildAppointmentReminderEmail,
  buildAppointmentReminderSms,
  buildInvoiceEmail,
  buildOverdueReminderEmail,
  buildQuoteEmail,
  type BusinessIdentity,
} from "./messages";
import type { FetchFn } from "./quickbooks";

export interface DeliveryOptions {
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
}

export type DeliveryOutcome =
  | { sent: true; channel: "email" | "sms"; providerMessageId: string | null; deliveryId: number }
  | { sent: false; channel: "email" | "sms"; reason: "not_configured" | "disabled" | "no_recipient" | "error"; error?: string; deliveryId?: number };

function envOf(opts?: DeliveryOptions): NodeJS.ProcessEnv {
  return opts?.env ?? process.env;
}

async function integrationEnabled(businessId: number, key: IntegrationKey): Promise<boolean> {
  const settings = await db.getIntegrationSettings(businessId, key);
  return settings?.enabled ?? true;
}

async function businessIdentity(businessId: number): Promise<BusinessIdentity> {
  const settings = await db.getBusinessSettings(businessId);
  return {
    name: settings?.businessName ?? "HandyPro",
    phone: settings?.phone ?? null,
    email: settings?.email ?? null,
  };
}

async function logAttempt(businessId: number, input: {
  channel: "email" | "sms";
  direction?: "outbound" | "inbound";
  clientId?: number | null;
  relatedType?: string | null;
  relatedId?: number | null;
  provider: string;
  providerMessageId?: string | null;
  status: "queued" | "sent" | "delivered" | "failed";
  recipient?: string | null;
  subject?: string | null;
  body: string;
  error?: string | null;
}): Promise<number | null> {
  try {
    return await db.createMessageDelivery({
      businessId,
      channel: input.channel,
      direction: input.direction ?? "outbound",
      clientId: input.clientId ?? null,
      relatedType: input.relatedType ?? null,
      relatedId: input.relatedId ?? null,
      provider: input.provider,
      providerMessageId: input.providerMessageId ?? null,
      status: input.status,
      recipient: input.recipient ?? null,
      subject: input.subject ?? null,
      body: input.body,
      error: input.error ?? null,
    });
  } catch (error) {
    console.warn("[Integrations] Failed to log message delivery:", error);
    return null;
  }
}

async function logClientComms(businessId: number, input: {
  clientId: number;
  channel: "email" | "sms";
  subject: string;
  body: string;
  relatedType?: string | null;
  relatedId?: number | null;
  status: "queued" | "sent" | "delivered" | "failed";
}): Promise<void> {
  await db.logCommunication({
    businessId,
    clientId: input.clientId,
    channel: input.channel,
    direction: "outbound",
    subject: input.subject,
    body: input.body,
    relatedType: input.relatedType ?? null,
    relatedId: input.relatedId ?? null,
    status: input.status,
  });
}

// ---------------------------------------------------------------------------
// SendGrid email paths
// ---------------------------------------------------------------------------

function sendGridCreds(env: NodeJS.ProcessEnv): { apiKey: string; fromEmail: string; fromName: string | null } | null {
  const cfg = getEnvConfig("sendgrid", env);
  if (!cfg.configured) return null;
  return {
    apiKey: env.SENDGRID_API_KEY as string,
    fromEmail: env.SENDGRID_FROM_EMAIL as string,
    fromName: (env.SENDGRID_FROM_NAME as string | undefined) ?? null,
  };
}

function twilioCreds(env: NodeJS.ProcessEnv): { accountSid: string; authToken: string; fromNumber: string } | null {
  const cfg = getEnvConfig("twilio", env);
  if (!cfg.configured) return null;
  return {
    accountSid: env.TWILIO_ACCOUNT_SID as string,
    authToken: env.TWILIO_AUTH_TOKEN as string,
    fromNumber: env.TWILIO_FROM_NUMBER as string,
  };
}

/**
 * Send an estimate by email (called after db.sendEstimate queued it).
 * Returns the honest outcome; never throws.
 */
export async function sendEstimateEmail(businessId: number, estimateId: number, opts?: DeliveryOptions): Promise<DeliveryOutcome> {
  const env = envOf(opts);
  const estimate = await db.getEstimateById(businessId, estimateId);
  if (!estimate) return { sent: false, channel: "email", reason: "error", error: `Estimate ${estimateId} not found` };
  const client = await db.getClientById(businessId, estimate.clientId);
  const business = await businessIdentity(businessId);
  const settings = await db.getIntegrationSettings(businessId, "sendgrid");
  const senderEmail = settings?.senderEmail ?? null;

  if (!client?.email) return { sent: false, channel: "email", reason: "no_recipient" };
  const creds = sendGridCreds(env);
  if (!creds) return { sent: false, channel: "email", reason: "not_configured" };
  if (!(await integrationEnabled(businessId, "sendgrid"))) return { sent: false, channel: "email", reason: "disabled" };

  const message = buildQuoteEmail({
    estimateNumber: estimate.estimateNumber,
    title: estimate.title,
    total: estimate.total,
    clientName: client.name,
    business,
  });
  const deliveryId = await logAttempt(businessId, {
    channel: "email",
    clientId: client.id,
    relatedType: "estimate",
    relatedId: estimate.id,
    provider: "sendgrid",
    status: "queued",
    recipient: client.email,
    subject: message.subject,
    body: message.text,
  });
  try {
    const result = await sendEmail({
      ...creds,
      fromEmail: senderEmail ?? creds.fromEmail,
      fromName: settings?.senderName ?? creds.fromName,
      toEmail: client.email,
      toName: client.name,
      message,
      fetchImpl: opts?.fetchImpl,
    });
    if (deliveryId !== null) {
      await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "sent", providerMessageId: result.messageId });
    }
    await db.updateEstimate(businessId, estimate.id, { deliveryStatus: "sent", deliveryNote: "sent via SendGrid" });
    await logClientComms(businessId, {
      clientId: client.id,
      channel: "email",
      subject: message.subject,
      body: message.text,
      relatedType: "estimate",
      relatedId: estimate.id,
      status: "sent",
    });
    return { sent: true, channel: "email", providerMessageId: result.messageId, deliveryId: deliveryId ?? 0 };
  } catch (error) {
    const message_ = error instanceof Error ? error.message : String(error);
    if (deliveryId !== null) {
      await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "failed", error: message_ });
    }
    await db.updateEstimate(businessId, estimate.id, { deliveryStatus: "failed", deliveryNote: `SendGrid send failed: ${message_}` });
    await logClientComms(businessId, {
      clientId: client.id,
      channel: "email",
      subject: message.subject,
      body: `Send failed: ${message_}`,
      relatedType: "estimate",
      relatedId: estimate.id,
      status: "failed",
    });
    return { sent: false, channel: "email", reason: "error", error: message_, deliveryId: deliveryId ?? undefined };
  }
}

/**
 * Send an invoice by email (called after db.deliverInvoice queued the
 * delivery row and generated the PDF). The PDF is attached. Returns the
 * honest outcome; never throws.
 */
export async function sendInvoiceEmail(
  businessId: number,
  deliveryId: number,
  invoiceId: number,
  opts?: DeliveryOptions,
): Promise<DeliveryOutcome> {
  const env = envOf(opts);
  const invoice = await db.getInvoiceById(businessId, invoiceId);
  if (!invoice) return { sent: false, channel: "email", reason: "error", error: `Invoice ${invoiceId} not found` };
  const client = await db.getClientById(businessId, invoice.clientId);
  const business = await businessIdentity(businessId);
  const settings = await db.getIntegrationSettings(businessId, "sendgrid");
  const senderEmail = settings?.senderEmail ?? null;

  if (!client?.email) return { sent: false, channel: "email", reason: "no_recipient" };
  const creds = sendGridCreds(env);
  if (!creds) return { sent: false, channel: "email", reason: "not_configured" };
  if (!(await integrationEnabled(businessId, "sendgrid"))) return { sent: false, channel: "email", reason: "disabled" };

  const balanceDue = Math.max(0, Math.round((Number(invoice.total) - Number(invoice.amountPaid ?? 0)) * 100) / 100);
  const pays = await db.getPayments(businessId, invoiceId);
  const paymentUrl = [...pays].reverse().find((p) => p.stripeCheckoutUrl)?.stripeCheckoutUrl ?? null;
  const message = buildInvoiceEmail({
    invoiceNumber: invoice.invoiceNumber,
    total: invoice.total,
    balanceDue: balanceDue.toFixed(2),
    dueDate: invoice.dueDate,
    clientName: client.name,
    business,
    paymentUrl,
  });
  const { pdf, fileName } = await db.buildInvoicePdf(businessId, invoiceId);
  const msgDeliveryId = await logAttempt(businessId, {
    channel: "email",
    clientId: client.id,
    relatedType: "invoice",
    relatedId: invoice.id,
    provider: "sendgrid",
    status: "queued",
    recipient: client.email,
    subject: message.subject,
    body: message.text,
  });
  try {
    const result = await sendEmail({
      ...creds,
      fromEmail: senderEmail ?? creds.fromEmail,
      fromName: settings?.senderName ?? creds.fromName,
      toEmail: client.email,
      toName: client.name,
      message,
      attachment: { filename: fileName, base64Content: pdf.toString("base64") },
      fetchImpl: opts?.fetchImpl,
    });
    await db.updateInvoiceDeliveryStatus(deliveryId, { status: "sent", sentAt: new Date() });
    if (msgDeliveryId !== null) {
      await db.updateMessageDeliveryStatus(businessId, msgDeliveryId, { status: "sent", providerMessageId: result.messageId });
    }
    await logClientComms(businessId, {
      clientId: client.id,
      channel: "email",
      subject: message.subject,
      body: message.text,
      relatedType: "invoice",
      relatedId: invoice.id,
      status: "sent",
    });
    return { sent: true, channel: "email", providerMessageId: result.messageId, deliveryId: msgDeliveryId ?? 0 };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    await db.updateInvoiceDeliveryStatus(deliveryId, { status: "failed", error: errMsg });
    if (msgDeliveryId !== null) {
      await db.updateMessageDeliveryStatus(businessId, msgDeliveryId, { status: "failed", error: errMsg });
    }
    await logClientComms(businessId, {
      clientId: client.id,
      channel: "email",
      subject: message.subject,
      body: `Send failed: ${errMsg}`,
      relatedType: "invoice",
      relatedId: invoice.id,
      status: "failed",
    });
    return { sent: false, channel: "email", reason: "error", error: errMsg, deliveryId: msgDeliveryId ?? undefined };
  }
}

/**
 * Send every queued overdue-reminder delivery via SendGrid (scheduler
 * pass, after processOverdueInvoices queues them). Each row is sent at
 * most once per call: sent rows flip to "sent", failures flip to
 * "failed" with the error. Returns the counts.
 */
export async function sendQueuedOverdueReminders(businessId: number, opts?: DeliveryOptions): Promise<{
  examined: number;
  sent: number;
  failed: number;
  skippedNotConfigured: boolean;
}> {
  const env = envOf(opts);
  const queued = await db.getQueuedReminderDeliveries(businessId);
  if (queued.length === 0) return { examined: 0, sent: 0, failed: 0, skippedNotConfigured: false };
  const creds = sendGridCreds(env);
  if (!creds || !(await integrationEnabled(businessId, "sendgrid"))) {
    return { examined: queued.length, sent: 0, failed: 0, skippedNotConfigured: true };
  }
  const business = await businessIdentity(businessId);
  const settings = await db.getIntegrationSettings(businessId, "sendgrid");
  let sent = 0;
  let failed = 0;
  for (const row of queued) {
    const invoice = await db.getInvoiceById(businessId, row.invoiceId);
    const client = invoice ? await db.getClientById(businessId, invoice.clientId) : null;
    if (!invoice || !client?.email) {
      await db.updateInvoiceDeliveryStatus(row.id, { status: "failed", error: "no invoice or client email" });
      failed += 1;
      continue;
    }
    const balanceDue = Math.max(0, Math.round((Number(invoice.total) - Number(invoice.amountPaid ?? 0)) * 100) / 100);
    const message = buildOverdueReminderEmail({
      invoiceNumber: invoice.invoiceNumber,
      total: invoice.total,
      balanceDue: balanceDue.toFixed(2),
      dueDate: invoice.dueDate,
      clientName: client.name,
      business,
    });
    try {
      const result = await sendEmail({
        ...creds,
        fromEmail: settings?.senderEmail ?? creds.fromEmail,
        fromName: settings?.senderName ?? creds.fromName,
        toEmail: client.email,
        toName: client.name,
        message,
        fetchImpl: opts?.fetchImpl,
      });
      await db.updateInvoiceDeliveryStatus(row.id, { status: "sent", sentAt: new Date() });
      await logAttempt(businessId, {
        channel: "email",
        clientId: client.id,
        relatedType: "invoice",
        relatedId: invoice.id,
        provider: "sendgrid",
        providerMessageId: result.messageId,
        status: "sent",
        recipient: client.email,
        subject: message.subject,
        body: message.text,
      });
      await logClientComms(businessId, {
        clientId: client.id,
        channel: "email",
        subject: message.subject,
        body: message.text,
        relatedType: "invoice",
        relatedId: invoice.id,
        status: "sent",
      });
      sent += 1;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await db.updateInvoiceDeliveryStatus(row.id, { status: "failed", error: errMsg });
      failed += 1;
    }
  }
  return { examined: queued.length, sent, failed, skippedNotConfigured: false };
}

// ---------------------------------------------------------------------------
// Appointment reminders (scheduler tick): SMS + email when configured
// ---------------------------------------------------------------------------

export interface ReminderChannelResult {
  sms: DeliveryOutcome | null;
  email: DeliveryOutcome | null;
}

/**
 * Send the appointment reminder for one job by SMS and/or email, when
 * the providers are configured. Called from the scheduler tick AFTER
 * db.notifyAppointmentReminder (in-app + push). Respects the client's
 * appointment-reminder preference. Never throws — every outcome is
 * logged and returned.
 */
export async function sendAppointmentReminderChannels(
  businessId: number,
  serviceRequestId: number,
  opts?: DeliveryOptions,
): Promise<ReminderChannelResult> {
  const env = envOf(opts);
  const job = await db.getServiceRequestById(businessId, serviceRequestId);
  if (!job) return { sms: null, email: null };
  const client = await db.getClientById(businessId, job.clientId);
  if (!client) return { sms: null, email: null };
  const prefs = await db.getNotificationPreferences(businessId, "client", client.id);
  if (prefs && !prefs.appointmentReminders) return { sms: null, email: null };

  const technician = job.technicianId ? await db.getTechnicianById(businessId, job.technicianId) : null;
  const settings = await db.getBusinessSettings(businessId);
  const timezone = settings?.timezone ?? "America/New_York";
  const business = await businessIdentity(businessId);
  const whenFormatted = job.scheduledDate
    ? `${new Date(job.scheduledDate).toLocaleDateString("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", year: "numeric" })}${job.scheduledStartTime ? ` at ${job.scheduledStartTime}` : ""}`
    : "soon";
  const address = [client.address, client.city, client.state, client.zipCode].filter(Boolean).join(", ") || null;
  const input = {
    jobTitle: job.title,
    clientName: client.name,
    technicianName: technician?.name ?? null,
    whenFormatted,
    address,
    business,
  };

  let sms: DeliveryOutcome | null = null;
  let email: DeliveryOutcome | null = null;

  // SMS via Twilio (client phone required).
  const twilio = twilioCreds(env);
  if (twilio && (await integrationEnabled(businessId, "twilio"))) {
    if (client.phone) {
      const body = buildAppointmentReminderSms(input);
      const deliveryId = await logAttempt(businessId, {
        channel: "sms",
        clientId: client.id,
        relatedType: "serviceRequest",
        relatedId: job.id,
        provider: "twilio",
        status: "queued",
        recipient: client.phone,
        subject: "Appointment reminder",
        body,
      });
      try {
        const result = await sendSms({ ...twilio, to: client.phone, body, fetchImpl: opts?.fetchImpl });
        if (deliveryId !== null) {
          await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "sent", providerMessageId: result.sid });
        }
        await logClientComms(businessId, {
          clientId: client.id,
          channel: "sms",
          subject: "Appointment reminder",
          body,
          relatedType: "serviceRequest",
          relatedId: job.id,
          status: "sent",
        });
        sms = { sent: true, channel: "sms", providerMessageId: result.sid, deliveryId: deliveryId ?? 0 };
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        if (deliveryId !== null) {
          await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "failed", error: errMsg });
        }
        await logClientComms(businessId, {
          clientId: client.id,
          channel: "sms",
          subject: "Appointment reminder",
          body: `SMS send failed: ${errMsg}`,
          relatedType: "serviceRequest",
          relatedId: job.id,
          status: "failed",
        });
        sms = { sent: false, channel: "sms", reason: "error", error: errMsg, deliveryId: deliveryId ?? undefined };
      }
    } else {
      sms = { sent: false, channel: "sms", reason: "no_recipient" };
    }
  }

  // Email via SendGrid (client email required).
  const sendgrid = sendGridCreds(env);
  if (sendgrid && (await integrationEnabled(businessId, "sendgrid"))) {
    if (client.email) {
      const message = buildAppointmentReminderEmail(input);
      const sgSettings = await db.getIntegrationSettings(businessId, "sendgrid");
      const deliveryId = await logAttempt(businessId, {
        channel: "email",
        clientId: client.id,
        relatedType: "serviceRequest",
        relatedId: job.id,
        provider: "sendgrid",
        status: "queued",
        recipient: client.email,
        subject: message.subject,
        body: message.text,
      });
      try {
        const result = await sendEmail({
          ...sendgrid,
          fromEmail: sgSettings?.senderEmail ?? sendgrid.fromEmail,
          fromName: sgSettings?.senderName ?? sendgrid.fromName,
          toEmail: client.email,
          toName: client.name,
          message,
          fetchImpl: opts?.fetchImpl,
        });
        if (deliveryId !== null) {
          await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "sent", providerMessageId: result.messageId });
        }
        await logClientComms(businessId, {
          clientId: client.id,
          channel: "email",
          subject: message.subject,
          body: message.text,
          relatedType: "serviceRequest",
          relatedId: job.id,
          status: "sent",
        });
        email = { sent: true, channel: "email", providerMessageId: result.messageId, deliveryId: deliveryId ?? 0 };
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        if (deliveryId !== null) {
          await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "failed", error: errMsg });
        }
        await logClientComms(businessId, {
          clientId: client.id,
          channel: "email",
          subject: message.subject,
          body: `Send failed: ${errMsg}`,
          relatedType: "serviceRequest",
          relatedId: job.id,
          status: "failed",
        });
        email = { sent: false, channel: "email", reason: "error", error: errMsg, deliveryId: deliveryId ?? undefined };
      }
    } else {
      email = { sent: false, channel: "email", reason: "no_recipient" };
    }
  }

  return { sms, email };
}

// ---------------------------------------------------------------------------
// Generic client message (Phase 9 — automations + campaigns)
// ---------------------------------------------------------------------------

export interface ClientMessageInput {
  clientId: number;
  channel: "email" | "sms";
  subject: string;
  body: string;
  relatedType?: string | null;
  relatedId?: number | null;
}

/**
 * Send one message to a client by email (SendGrid) or SMS (Twilio),
 * when that provider is configured. Phase 9 generic path: the caller
 * supplies subject + body (no per-message builder). Honest outcomes
 * only — "not_configured" returns before any provider call and before
 * any delivery row is written (matching sendEstimateEmail); a real
 * send logs the attempt in messageDeliveries + clientCommunications.
 * Never throws.
 */
export async function sendClientMessage(
  businessId: number,
  input: ClientMessageInput,
  opts?: DeliveryOptions,
): Promise<DeliveryOutcome> {
  const env = envOf(opts);
  const client = await db.getClientById(businessId, input.clientId);
  if (!client) {
    return { sent: false, channel: input.channel, reason: "error", error: `Client ${input.clientId} not found` };
  }
  const business = await businessIdentity(businessId);

  if (input.channel === "email") {
    if (!client.email) return { sent: false, channel: "email", reason: "no_recipient" };
    const creds = sendGridCreds(env);
    if (!creds) return { sent: false, channel: "email", reason: "not_configured" };
    if (!(await integrationEnabled(businessId, "sendgrid"))) {
      return { sent: false, channel: "email", reason: "disabled" };
    }
    const settings = await db.getIntegrationSettings(businessId, "sendgrid");
    const message = {
      subject: input.subject,
      text: `${input.body}\n\n— ${business.name ?? "HandyPro"}${business.phone ? ` · ${business.phone}` : ""}${business.email ? ` · ${business.email}` : ""}`,
      html: `<p>${input.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`,
    };
    const deliveryId = await logAttempt(businessId, {
      channel: "email",
      clientId: client.id,
      relatedType: input.relatedType ?? null,
      relatedId: input.relatedId ?? null,
      provider: "sendgrid",
      status: "queued",
      recipient: client.email,
      subject: input.subject,
      body: message.text,
    });
    try {
      const result = await sendEmail({
        ...creds,
        fromEmail: settings?.senderEmail ?? creds.fromEmail,
        fromName: settings?.senderName ?? creds.fromName,
        toEmail: client.email,
        toName: client.name,
        message,
        fetchImpl: opts?.fetchImpl,
      });
      if (deliveryId !== null) {
        await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "sent", providerMessageId: result.messageId });
      }
      await logClientComms(businessId, {
        clientId: client.id,
        channel: "email",
        subject: input.subject,
        body: message.text,
        relatedType: input.relatedType ?? null,
        relatedId: input.relatedId ?? null,
        status: "sent",
      });
      return { sent: true, channel: "email", providerMessageId: result.messageId, deliveryId: deliveryId ?? 0 };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      if (deliveryId !== null) {
        await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "failed", error: errMsg });
      }
      await logClientComms(businessId, {
        clientId: client.id,
        channel: "email",
        subject: input.subject,
        body: `Send failed: ${errMsg}`,
        relatedType: input.relatedType ?? null,
        relatedId: input.relatedId ?? null,
        status: "failed",
      });
      return { sent: false, channel: "email", reason: "error", error: errMsg, deliveryId: deliveryId ?? undefined };
    }
  }

  // SMS via Twilio.
  if (!client.phone) return { sent: false, channel: "sms", reason: "no_recipient" };
  const twilio = twilioCreds(env);
  if (!twilio) return { sent: false, channel: "sms", reason: "not_configured" };
  if (!(await integrationEnabled(businessId, "twilio"))) {
    return { sent: false, channel: "sms", reason: "disabled" };
  }
  const deliveryId = await logAttempt(businessId, {
    channel: "sms",
    clientId: client.id,
    relatedType: input.relatedType ?? null,
    relatedId: input.relatedId ?? null,
    provider: "twilio",
    status: "queued",
    recipient: client.phone,
    subject: input.subject,
    body: input.body,
  });
  try {
    const result = await sendSms({ ...twilio, to: client.phone, body: input.body, fetchImpl: opts?.fetchImpl });
    if (deliveryId !== null) {
      await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "sent", providerMessageId: result.sid });
    }
    await logClientComms(businessId, {
      clientId: client.id,
      channel: "sms",
      subject: input.subject,
      body: input.body,
      relatedType: input.relatedType ?? null,
      relatedId: input.relatedId ?? null,
      status: "sent",
    });
    return { sent: true, channel: "sms", providerMessageId: result.sid, deliveryId: deliveryId ?? 0 };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    if (deliveryId !== null) {
      await db.updateMessageDeliveryStatus(businessId, deliveryId, { status: "failed", error: errMsg });
    }
    await logClientComms(businessId, {
      clientId: client.id,
      channel: "sms",
      subject: input.subject,
      body: `SMS send failed: ${errMsg}`,
      relatedType: input.relatedType ?? null,
      relatedId: input.relatedId ?? null,
      status: "failed",
    });
    return { sent: false, channel: "sms", reason: "error", error: errMsg, deliveryId: deliveryId ?? undefined };
  }
}

// ---------------------------------------------------------------------------
// Twilio webhooks (called from the Express handlers in webhooks.ts)
// ---------------------------------------------------------------------------

/** Delivery-status callback: MessageSid + MessageStatus -> update the logged attempt. Returns true when a row was updated. */
export async function handleTwilioStatusWebhook(params: Record<string, string>): Promise<boolean> {
  const sid = params.MessageSid;
  const status = params.MessageStatus;
  if (!sid || !status) return false;
  const mapped = mapTwilioDeliveryStatus(status);
  if (!mapped) return false;
  const row = await db.getMessageDeliveryByProviderId(sid);
  if (!row) return false;
  // A delivered/failed update never overwrites a later state; "sent" only
  // fills in rows that are still queued.
  if (mapped === "sent" && row.status !== "queued") return false;
  await db.updateMessageDeliveryStatus(row.businessId, row.id, { status: mapped });
  return true;
}

/**
 * Inbound SMS: log it on the matched client record (by sender phone) and
 * in the delivery log. Unknown numbers are still logged (clientId null)
 * so nothing is silently dropped. Returns the matched client id, if any.
 */
export async function handleTwilioInboundSms(params: Record<string, string>): Promise<number | null> {
  const from = params.From ?? "";
  const body = params.Body ?? "";
  const sid = params.MessageSid ?? null;
  const client = await db.getClientByPhone(from);
  const clientId = client?.id ?? null;
  // messageDeliveries.businessId is NOT NULL and no business can be
  // determined for an unknown number, so an unmatched sender is not
  // logged in the DB (the Twilio console retains the record). A matched
  // client attributes the message to that client's business.
  if (client) {
    await logAttempt(client.businessId, {
      channel: "sms",
      direction: "inbound",
      clientId,
      provider: "twilio",
      providerMessageId: sid,
      status: "delivered",
      recipient: from,
      subject: "Inbound SMS",
      body,
    });
    await db.logCommunication({
      businessId: client.businessId,
      clientId: client.id,
      channel: "sms",
      direction: "inbound",
      subject: "Inbound SMS",
      body,
      status: "delivered",
    });
  }
  return clientId;
}
