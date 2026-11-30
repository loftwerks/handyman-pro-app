/**
 * Phase 7 — message content builders (pure, no DB, no network).
 *
 * Every outbound email/SMS the integrations send is built here so the
 * wording is identical whether it goes out by SendGrid, Twilio, or is
 * honestly logged as queued. Builders never invent a link: the payment
 * link is passed in (null when none exists) and the text says so.
 */

export interface BusinessIdentity {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface QuoteMessageInput {
  estimateNumber: string;
  title: string;
  total: string | number;
  clientName: string;
  business: BusinessIdentity;
  /** Portal / public link to view the estimate, when one exists. */
  viewUrl?: string | null;
}

export interface InvoiceMessageInput {
  invoiceNumber: string;
  total: string | number;
  balanceDue: string | number;
  dueDate?: Date | string | null;
  clientName: string;
  business: BusinessIdentity;
  /** Stripe Checkout / Pay Now link, when one exists. */
  paymentUrl?: string | null;
}

export interface AppointmentMessageInput {
  jobTitle: string;
  clientName: string;
  technicianName?: string | null;
  /** Already formatted in the business timezone, e.g. "Mon, Nov 30, 2026 at 09:00". */
  whenFormatted: string;
  address?: string | null;
  business: BusinessIdentity;
}

export interface EmailMessage {
  subject: string;
  text: string;
  html: string;
}

function money(amount: string | number): string {
  return `$${Number(amount).toFixed(2)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function businessFooter(business: BusinessIdentity): string {
  const bits = [business.name, business.phone, business.email].filter(Boolean);
  return bits.length > 0 ? bits.join(" · ") : "";
}

/** Quote delivered (estimate sent). */
export function buildQuoteEmail(input: QuoteMessageInput): EmailMessage {
  const subject = `Your estimate ${input.estimateNumber} from ${input.business.name ?? "HandyPro"}`;
  const linkLine = input.viewUrl
    ? `You can review it here: ${input.viewUrl}`
    : "Reply to this email or call us to discuss it — no online link is available for this estimate yet.";
  const text = [
    `Hi ${input.clientName},`,
    ``,
    `Here is your estimate ${input.estimateNumber} — ${input.title} — for ${money(input.total)}.`,
    linkLine,
    ``,
    `Thanks,`,
    businessFooter(input.business),
  ].join("\n");
  const html = [
    `<p>Hi ${escapeHtml(input.clientName)},</p>`,
    `<p>Here is your estimate <strong>${escapeHtml(input.estimateNumber)}</strong> — ${escapeHtml(input.title)} — for <strong>${escapeHtml(money(input.total))}</strong>.</p>`,
    input.viewUrl
      ? `<p><a href="${escapeHtml(input.viewUrl)}">Review your estimate</a></p>`
      : `<p>Reply to this email or call us to discuss it — no online link is available for this estimate yet.</p>`,
    `<p>Thanks,<br>${escapeHtml(businessFooter(input.business))}</p>`,
  ].join("\n");
  return { subject, text, html };
}

export function buildQuoteSms(input: QuoteMessageInput): string {
  const link = input.viewUrl ? ` View it: ${input.viewUrl}` : "";
  return (
    `${input.business.name ?? "HandyPro"}: Your estimate ${input.estimateNumber} (${input.title}) ` +
    `is ${money(input.total)}.${link} Reply to discuss.`
  );
}

/** Invoice delivered (with PDF + payment link when available). */
export function buildInvoiceEmail(input: InvoiceMessageInput): EmailMessage {
  const subject = `Invoice ${input.invoiceNumber} from ${input.business.name ?? "HandyPro"}`;
  const due = input.dueDate
    ? new Date(input.dueDate).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
    : null;
  const payLine = input.paymentUrl
    ? `Pay online here: ${input.paymentUrl}`
    : "No online payment link is attached to this invoice yet — call us to pay.";
  const text = [
    `Hi ${input.clientName},`,
    ``,
    `Your invoice ${input.invoiceNumber} for ${money(input.total)} is attached.${due ? ` It is due ${due}.` : ""}`,
    `Balance due: ${money(input.balanceDue)}.`,
    payLine,
    ``,
    `Thanks,`,
    businessFooter(input.business),
  ].join("\n");
  const html = [
    `<p>Hi ${escapeHtml(input.clientName)},</p>`,
    `<p>Your invoice <strong>${escapeHtml(input.invoiceNumber)}</strong> for <strong>${escapeHtml(money(input.total))}</strong> is attached.${due ? ` It is due ${escapeHtml(due)}.` : ""}</p>`,
    `<p>Balance due: <strong>${escapeHtml(money(input.balanceDue))}</strong>.</p>`,
    input.paymentUrl
      ? `<p><a href="${escapeHtml(input.paymentUrl)}">Pay online</a></p>`
      : `<p>No online payment link is attached to this invoice yet — call us to pay.</p>`,
    `<p>Thanks,<br>${escapeHtml(businessFooter(input.business))}</p>`,
  ].join("\n");
  return { subject, text, html };
}

export function buildInvoiceSms(input: InvoiceMessageInput): string {
  const pay = input.paymentUrl ? ` Pay: ${input.paymentUrl}` : "";
  return (
    `${input.business.name ?? "HandyPro"}: Invoice ${input.invoiceNumber} for ${money(input.total)} ` +
    `(balance ${money(input.balanceDue)}) is due.${pay}`
  );
}

/** Appointment reminder (SMS + email share the same facts). */
export function buildAppointmentReminderEmail(input: AppointmentMessageInput): EmailMessage {
  const subject = `Reminder: ${input.jobTitle} — ${input.whenFormatted}`;
  const techLine = input.technicianName ? `Your technician is ${input.technicianName}.` : "";
  const addressLine = input.address ? `Address: ${input.address}` : "";
  const text = [
    `Hi ${input.clientName},`,
    ``,
    `Reminder: ${input.jobTitle} is scheduled for ${input.whenFormatted}.`,
    techLine,
    addressLine,
    ``,
    `Reply to this email or call us if you need to reschedule.`,
    ``,
    `Thanks,`,
    businessFooter(input.business),
  ]
    .filter((line) => line !== "")
    .join("\n");
  const html = [
    `<p>Hi ${escapeHtml(input.clientName)},</p>`,
    `<p>Reminder: <strong>${escapeHtml(input.jobTitle)}</strong> is scheduled for <strong>${escapeHtml(input.whenFormatted)}</strong>.</p>`,
    input.technicianName ? `<p>Your technician is ${escapeHtml(input.technicianName)}.</p>` : "",
    input.address ? `<p>Address: ${escapeHtml(input.address)}</p>` : "",
    `<p>Reply to this email or call us if you need to reschedule.</p>`,
    `<p>Thanks,<br>${escapeHtml(businessFooter(input.business))}</p>`,
  ].join("\n");
  return { subject, text, html };
}

export function buildAppointmentReminderSms(input: AppointmentMessageInput): string {
  const tech = input.technicianName ? ` Tech: ${input.technicianName}.` : "";
  const address = input.address ? ` ${input.address}.` : "";
  return (
    `${input.business.name ?? "HandyPro"} reminder: ${input.jobTitle} — ${input.whenFormatted}.${tech}${address} ` +
    `Reply to reschedule.`
  );
}

/** Overdue payment reminder. */
export function buildOverdueReminderEmail(input: InvoiceMessageInput): EmailMessage {
  const subject = `Payment reminder: invoice ${input.invoiceNumber} is overdue`;
  const payLine = input.paymentUrl
    ? `Pay online here: ${input.paymentUrl}`
    : "Call us to arrange payment.";
  const text = [
    `Hi ${input.clientName},`,
    ``,
    `Invoice ${input.invoiceNumber} for ${money(input.total)} is now overdue. Balance due: ${money(input.balanceDue)}.`,
    payLine,
    ``,
    `Thanks,`,
    businessFooter(input.business),
  ].join("\n");
  const html = [
    `<p>Hi ${escapeHtml(input.clientName)},</p>`,
    `<p>Invoice <strong>${escapeHtml(input.invoiceNumber)}</strong> for <strong>${escapeHtml(money(input.total))}</strong> is now overdue. Balance due: <strong>${escapeHtml(money(input.balanceDue))}</strong>.</p>`,
    input.paymentUrl
      ? `<p><a href="${escapeHtml(input.paymentUrl)}">Pay online</a></p>`
      : `<p>Call us to arrange payment.</p>`,
    `<p>Thanks,<br>${escapeHtml(businessFooter(input.business))}</p>`,
  ].join("\n");
  return { subject, text, html };
}

export function buildOverdueReminderSms(input: InvoiceMessageInput): string {
  const pay = input.paymentUrl ? ` Pay: ${input.paymentUrl}` : "";
  return (
    `${input.business.name ?? "HandyPro"}: Invoice ${input.invoiceNumber} (${money(input.total)}) ` +
    `is overdue. Balance due ${money(input.balanceDue)}.${pay}`
  );
}
