/**
 * Phase 10B — pure helpers (no imports except the no-import
 * phase10a-utils for due-date math, so vitest can load them).
 *
 * Split out of lib/phase10b.ts deliberately: that file imports the
 * tRPC client, which pulls the expo / react-native chain that vitest
 * cannot load (no `@/` alias in the vitest run). These helpers are
 * imported by both the screens (via lib/phase10b.ts, which re-exports
 * them) and the unit tests (tests/phase10b-app.test.ts, directly).
 *
 * MIRRORS (the server is the authority on save — these never write
 * anything):
 * - Takeoff line-total math mirrors server/bidTakeoffs.ts
 *   computeLineTotal (quantity × unitPrice, 2 decimals; null while
 *   unpriced). An explicitly-$0 line stores "0.00" — distinct from
 *   null (unpriced). Never invent a price for an unpriced line.
 * - Packet completeness display mirrors server/bidForms.ts
 *   computePacketCompleteness: required forms = bid_form +
 *   non_collusion + w9 (+ bid_bond iff bondingRequired); required
 *   company-doc kinds = license + insurance_cert + w9 (+ bond_letter
 *   iff bondingRequired); `na` checklist items are excluded; a form
 *   counts when ready/submitted; blocked items are counted and named.
 * - Checklist due urgency mirrors the 7-day rule in
 *   lib/phase10a-utils.ts (DUE_SOON_DAYS); company-doc expiry uses a
 *   30-day window (task spec).
 * - Outreach send-gate mirrors server/bidOutreach.ts sendOutreach:
 *   only an approved draft can be sent, and only when the provider
 *   (SendGrid for email, Twilio for SMS) is configured — unconfigured
 *   sends return {sent:false, reason:'not_configured'} and the draft
 *   stays approved. Nothing here sends anything.
 * - Form field labels mirror server/bidForms.ts BID_FORM_FIELDS.
 * - Company-doc metadata fields mirror drizzle/schema.ts
 *   (past_project: client/value/year/description; reference:
 *   name/phone/email/company; insurance_cert: carrier/policyNumber/
 *   limit; w9: businessName/ein).
 *
 * HONESTY: extraction limits are surfaced, never smoothed over —
 * extractedText null = never extracted; empty text = extraction ran
 * and found nothing ("no extractable text — scanned document?").
 * Deterministic content is never labelled AI.
 */

import { daysUntilDue } from "./phase10a-utils";

// ---------------------------------------------------------------------------
// Bid document kinds + extraction status
// ---------------------------------------------------------------------------

export type BidDocumentKind =
  | "plans"
  | "specs"
  | "solicitation"
  | "company_doc"
  | "form"
  | "other";

export const BID_DOCUMENT_KINDS: readonly BidDocumentKind[] = [
  "plans",
  "specs",
  "solicitation",
  "company_doc",
  "form",
  "other",
];

export function bidDocumentKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "plans":
      return "Plans";
    case "specs":
      return "Specifications";
    case "solicitation":
      return "Solicitation";
    case "company_doc":
      return "Company document";
    case "form":
      return "Form";
    case "other":
      return "Other";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

export type ExtractionStatus = "not_extracted" | "extracted" | "no_text";

/**
 * Extraction state of a bid document row.
 * - null extractedText → never extracted
 * - non-empty text → extracted
 * - empty string → extraction ran and found nothing (scanned doc?)
 */
export function extractionStatus(
  extractedText: string | null | undefined,
): ExtractionStatus {
  if (extractedText === null || extractedText === undefined) return "not_extracted";
  if (extractedText.trim().length === 0) return "no_text";
  return "extracted";
}

export function extractionStatusLabel(status: ExtractionStatus): string {
  switch (status) {
    case "not_extracted":
      return "Not extracted yet";
    case "extracted":
      return "Text extracted";
    case "no_text":
      return "No extractable text — scanned document?";
  }
}

// ---------------------------------------------------------------------------
// Takeoff units + line totals
// ---------------------------------------------------------------------------

export type BidTakeoffUnit = "ea" | "lf" | "sf" | "sy" | "cy" | "hr" | "lot";

export const BID_TAKEOFF_UNITS: readonly BidTakeoffUnit[] = [
  "ea",
  "lf",
  "sf",
  "sy",
  "cy",
  "hr",
  "lot",
];

export function takeoffUnitLabel(unit: string | null | undefined): string {
  switch (unit) {
    case "ea":
      return "each";
    case "lf":
      return "lin ft";
    case "sf":
      return "sq ft";
    case "sy":
      return "sq yd";
    case "cy":
      return "cu yd";
    case "hr":
      return "hr";
    case "lot":
      return "lot";
    default:
      return unit ? String(unit) : "—";
  }
}

function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : parseFloat(value);
  return Number.isNaN(n) ? null : n;
}

/**
 * quantity × unitPrice, 2 decimals — mirrors server computeLineTotal.
 * Null when either side is missing (unpriced line). "0.00" when the
 * unit price is explicitly 0 (owner-supplied item).
 */
export function takeoffLineTotal(
  quantity: string | number | null | undefined,
  unitPrice: string | number | null | undefined,
): string | null {
  const q = toNumber(quantity);
  const p = toNumber(unitPrice);
  if (q === null || p === null) return null;
  return (q * p).toFixed(2);
}

export type TakeoffPricing = "priced" | "zero" | "unpriced";

/** priced = snapshot price > 0; zero = explicit $0.00; unpriced = null price. */
export function takeoffPricing(
  unitPrice: string | number | null | undefined,
  lineTotal: string | number | null | undefined,
): TakeoffPricing {
  const p = toNumber(unitPrice);
  if (p === null) return "unpriced";
  if (p === 0) return "zero";
  void lineTotal;
  return "priced";
}

export function takeoffPricingLabel(pricing: TakeoffPricing): string {
  switch (pricing) {
    case "priced":
      return "Priced";
    case "zero":
      return "$0 line — owner-supplied item, no price";
    case "unpriced":
      return "Unpriced — no price-book link yet, adds to an estimate at $0";
  }
}

/** "$555.00" for a priced line; "$0.00" for an explicit-$0 line; "Unpriced" otherwise. */
export function formatTakeoffTotal(
  lineTotal: string | number | null | undefined,
): string {
  const n = toNumber(lineTotal);
  if (n === null) return "Unpriced";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatTakeoffUnitPrice(
  unitPrice: string | number | null | undefined,
): string {
  const n = toNumber(unitPrice);
  if (n === null) return "—";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Sum of the priced line totals only; unpriced lines contribute nothing (never guessed). */
export function takeoffPricedTotal(
  rows: readonly { lineTotal: string | number | null | undefined }[],
): number {
  let total = 0;
  for (const row of rows) {
    const n = toNumber(row.lineTotal);
    if (n !== null) total += n;
  }
  return total;
}

export function formatMoney2(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ---------------------------------------------------------------------------
// Checklist categories + statuses + due urgency
// ---------------------------------------------------------------------------

export type BidChecklistCategory =
  | "form"
  | "certification"
  | "bond"
  | "insurance"
  | "deadline"
  | "other";

export const BID_CHECKLIST_CATEGORIES: readonly BidChecklistCategory[] = [
  "form",
  "certification",
  "bond",
  "insurance",
  "deadline",
  "other",
];

export function checklistCategoryLabel(category: string | null | undefined): string {
  switch (category) {
    case "form":
      return "Form";
    case "certification":
      return "Certification";
    case "bond":
      return "Bond";
    case "insurance":
      return "Insurance";
    case "deadline":
      return "Deadline";
    case "other":
      return "Other";
    default:
      return category ? String(category) : "Unknown";
  }
}

export type BidChecklistStatus = "pending" | "done" | "na" | "blocked";

export const BID_CHECKLIST_STATUSES: readonly BidChecklistStatus[] = [
  "pending",
  "done",
  "na",
  "blocked",
];

export function checklistStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "done":
      return "Done";
    case "na":
      return "Not applicable";
    case "blocked":
      return "Blocked";
    default:
      return status ? String(status) : "Unknown";
  }
}

/** The next status in the cycle offered by the status toggle. */
export function nextChecklistStatus(status: BidChecklistStatus): BidChecklistStatus {
  switch (status) {
    case "pending":
      return "done";
    case "done":
      return "pending";
    case "blocked":
      return "pending";
    case "na":
      return "pending";
  }
}

export type ChecklistDueUrgency = "overdue" | "due_soon" | "upcoming";

/**
 * Due-date urgency for a checklist item (same 7-day window as bid
 * deadlines): overdue / due within 7 days / further out. Done and
 * n/a items have no urgency. Null when there is no due date.
 */
export function checklistDueUrgency(
  dueAt: Date | string | number | null | undefined,
  status: string | null | undefined,
  now: Date = new Date(),
): ChecklistDueUrgency | null {
  if (status === "done" || status === "na") return null;
  const days = daysUntilDue(dueAt, now);
  if (days === null) return null;
  if (days < 0) return "overdue";
  if (days <= 7) return "due_soon";
  return "upcoming";
}

// ---------------------------------------------------------------------------
// Bid forms
// ---------------------------------------------------------------------------

export type BidFormKey = "bid_form" | "bid_bond" | "non_collusion" | "w9";

export const BID_FORM_KEYS: readonly BidFormKey[] = [
  "bid_form",
  "bid_bond",
  "non_collusion",
  "w9",
];

export function bidFormKeyLabel(formKey: string | null | undefined): string {
  switch (formKey) {
    case "bid_form":
      return "Bid Form";
    case "bid_bond":
      return "Bid Bond";
    case "non_collusion":
      return "Non-Collusion Affidavit";
    case "w9":
      return "W-9";
    default:
      return formKey ? String(formKey) : "Unknown";
  }
}

export type BidFormStatus = "draft" | "ready" | "submitted";

export function bidFormStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "ready":
      return "Ready";
    case "submitted":
      return "Submitted";
    default:
      return status ? String(status) : "Unknown";
  }
}

/** Human-readable label for a form field key (mirrors BID_FORM_FIELDS). */
export function bidFormFieldLabel(field: string): string {
  switch (field) {
    case "bidderName":
      return "Bidder name";
    case "bidderAddress":
      return "Bidder address";
    case "bidderPhone":
      return "Bidder phone";
    case "bidderEmail":
      return "Bidder email";
    case "projectTitle":
      return "Project title";
    case "agency":
      return "Agency";
    case "bidAmount":
      return "Bid amount";
    case "licenseNumbers":
      return "License numbers";
    case "bidDate":
      return "Bid date";
    case "date":
      return "Date";
    case "bondPercentage":
      return "Bond percentage";
    case "bondAmount":
      return "Bond amount";
    case "suretyName":
      return "Surety name";
    case "businessName":
      return "Business name";
    case "ein":
      return "EIN";
    case "address":
      return "Address";
    case "phone":
      return "Phone";
    case "email":
      return "Email";
    default:
      return field;
  }
}

/**
 * Plain-language summary of the fields a fill left empty — the
 * server names them in `unfilled` and leaves them null, never
 * invented. Empty list → "All fields filled".
 */
export function unfilledFieldsSummary(unfilled: readonly string[] | null | undefined): string {
  if (!unfilled || unfilled.length === 0) return "All fields filled";
  const labels = unfilled.map((f) => bidFormFieldLabel(f));
  return `Not filled (no source on file): ${labels.join(", ")}`;
}

/** Display value for a stored form field: the value, or "Not filled" when null/empty. */
export function formFieldDisplayValue(value: unknown): string {
  if (value === null || value === undefined) return "Not filled";
  const text = String(value);
  return text.trim().length === 0 ? "Not filled" : text;
}

/** A submitted form is terminal — the server refuses fill/update on it. */
export function isFormEditable(status: string | null | undefined): boolean {
  return status !== "submitted";
}

// ---------------------------------------------------------------------------
// Packet completeness
// ---------------------------------------------------------------------------

export interface PacketCompletenessInput {
  total: number;
  done: number;
  blocked: number;
  missing: readonly string[];
}

export function completenessPercent(completeness: PacketCompletenessInput | null | undefined): number {
  if (!completeness || completeness.total <= 0) return 0;
  return Math.round((completeness.done / completeness.total) * 100);
}

/** "3 of 11 complete · 1 blocked" — the missing list itself comes verbatim from the backend. */
export function completenessSummary(completeness: PacketCompletenessInput | null | undefined): string {
  if (!completeness) return "No packet yet — assemble to check completeness";
  const base = `${completeness.done} of ${completeness.total} complete`;
  if (completeness.blocked > 0) {
    return `${base} · ${completeness.blocked} blocked`;
  }
  return base;
}

export function isPacketComplete(completeness: PacketCompletenessInput | null | undefined): boolean {
  if (!completeness) return false;
  return completeness.total > 0 && completeness.missing.length === 0;
}

// ---------------------------------------------------------------------------
// Company documents
// ---------------------------------------------------------------------------

export type CompanyDocumentKind =
  | "license"
  | "insurance_cert"
  | "bond_letter"
  | "w9"
  | "past_project"
  | "reference"
  | "other";

export const COMPANY_DOCUMENT_KINDS: readonly CompanyDocumentKind[] = [
  "license",
  "insurance_cert",
  "bond_letter",
  "w9",
  "past_project",
  "reference",
  "other",
];

export function companyDocKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "license":
      return "License";
    case "insurance_cert":
      return "Insurance certificate";
    case "bond_letter":
      return "Bond letter";
    case "w9":
      return "W-9";
    case "past_project":
      return "Past project";
    case "reference":
      return "Reference";
    case "other":
      return "Other";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

/** Metadata fields shown per kind (mirrors drizzle/schema.ts). */
export function companyDocMetadataFields(kind: string | null | undefined): string[] {
  switch (kind) {
    case "past_project":
      return ["client", "value", "year", "description"];
    case "reference":
      return ["name", "phone", "email", "company"];
    case "insurance_cert":
      return ["carrier", "policyNumber", "limit"];
    case "w9":
      return ["businessName", "ein"];
    default:
      return [];
  }
}

export function companyDocMetadataFieldLabel(field: string): string {
  switch (field) {
    case "client":
      return "Client";
    case "value":
      return "Value";
    case "year":
      return "Year";
    case "description":
      return "Description";
    case "name":
      return "Name";
    case "phone":
      return "Phone";
    case "email":
      return "Email";
    case "company":
      return "Company";
    case "carrier":
      return "Carrier";
    case "policyNumber":
      return "Policy number";
    case "limit":
      return "Limit";
    case "businessName":
      return "Business name";
    case "ein":
      return "EIN";
    default:
      return field;
  }
}

/** Read one metadata value as display text ("—" when absent). */
export function companyDocMetadataValue(
  metadata: Record<string, unknown> | null | undefined,
  field: string,
): string {
  if (!metadata) return "—";
  const value = metadata[field];
  if (value === null || value === undefined) return "—";
  const text = String(value);
  return text.trim().length === 0 ? "—" : text;
}

export type CompanyDocExpiry = "expired" | "expiring_soon" | "ok" | "no_expiry";

export const COMPANY_DOC_EXPIRY_SOON_DAYS = 30;

/**
 * Expiry classification: expired (past), expiring soon (within 30
 * days), ok (further out), no_expiry (no date on file — not a
 * problem, just no date).
 */
export function companyDocExpiry(
  expiresAt: Date | string | number | null | undefined,
  now: Date = new Date(),
): CompanyDocExpiry {
  if (expiresAt === null || expiresAt === undefined || expiresAt === "") return "no_expiry";
  const days = daysUntilDue(expiresAt, now);
  if (days === null) return "no_expiry";
  if (days < 0) return "expired";
  if (days <= COMPANY_DOC_EXPIRY_SOON_DAYS) return "expiring_soon";
  return "ok";
}

export function companyDocExpiryLabel(expiry: CompanyDocExpiry): string {
  switch (expiry) {
    case "expired":
      return "Expired";
    case "expiring_soon":
      return "Expiring soon (within 30 days)";
    case "ok":
      return "Current";
    case "no_expiry":
      return "No expiry date";
  }
}

/** "Metadata only — no file attached" when storageKey is null; never claim a file exists. */
export function companyDocFileLabel(
  storageKey: string | null | undefined,
  fileName: string | null | undefined,
): string {
  if (!storageKey) return "Metadata only — no file attached";
  return fileName ? `File attached: ${fileName}` : "File attached";
}

// ---------------------------------------------------------------------------
// Outreach drafts
// ---------------------------------------------------------------------------

export type OutreachDraftKind = "sub" | "supplier";

export function outreachKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "sub":
      return "Subcontractor";
    case "supplier":
      return "Supplier";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

export type OutreachDraftStatus = "draft" | "approved" | "sent" | "declined";

export function outreachStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "approved":
      return "Approved — ready to send";
    case "sent":
      return "Sent";
    case "declined":
      return "Declined";
    default:
      return status ? String(status) : "Unknown";
  }
}

export interface OutreachSendGate {
  canSend: boolean;
  reason: string;
}

/**
 * Whether the Send action may run for a draft. The server refuses
 * anything that is not approved (BAD_REQUEST) and refuses unconfigured
 * providers with {sent:false, reason:'not_configured'} — the screen
 * shows that state instead of a fake "sent".
 */
export function outreachSendGate(status: string | null | undefined): OutreachSendGate {
  if (status === "sent") return { canSend: false, reason: "Already sent" };
  if (status === "declined") return { canSend: false, reason: "Declined — create a new draft to send" };
  if (status !== "approved") {
    return { canSend: false, reason: "Needs owner/admin approval first" };
  }
  return { canSend: true, reason: "Approved — send when the provider is configured" };
}

export type OutreachSendResult =
  | { sent: true; channel?: string | null; providerMessageId?: string | null }
  | { sent: false; reason?: string | null; missingVars?: readonly string[] | null; error?: string | null };

/** Plain-language label for a send result (sent or honestly refused). */
export function outreachSendResultLabel(result: OutreachSendResult | null | undefined): string {
  if (!result) return "Not sent yet";
  if (result.sent) {
    return `Sent via ${result.channel === "sms" ? "SMS" : "email"}`;
  }
  switch (result.reason) {
    case "not_configured": {
      const missing = result.missingVars && result.missingVars.length > 0 ? result.missingVars.join(", ") : null;
      return missing
        ? `Not sent — provider not configured (missing: ${missing})`
        : "Not sent — provider not configured";
    }
    case "no_recipient":
      return "Not sent — no recipient contact on the draft";
    case "error":
      return `Not sent — ${result.error ?? "delivery error"}`;
    default:
      return "Not sent";
  }
}

/** Channel follows the contact: "@" → email (SendGrid), otherwise SMS (Twilio). */
export function outreachChannelForContact(contact: string | null | undefined): "email" | "sms" | null {
  if (!contact || contact.trim().length === 0) return null;
  return contact.includes("@") ? "email" : "sms";
}

// ---------------------------------------------------------------------------
// Base64 text upload (no document picker in the app)
// ---------------------------------------------------------------------------

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * UTF-8 string → base64, pure JS (no dependency, no btoa — Hermes
 * does not guarantee it). Used to upload pasted solicitation text as
 * a .txt bid document via bidDocs.upload (tRPC base64, the
 * jobPhotos.add pattern). The app has no document picker installed
 * (expo-document-picker is not a dependency), so PDF files cannot be
 * picked from the device — that is a documented gap, not a silent
 * failure: the documents screen says so plainly.
 */
export function encodeTextToBase64(text: string): string {
  // UTF-8 bytes via encodeURIComponent (ASCII-safe), then base64.
  const utf8 = unescape(encodeURIComponent(text));
  let out = "";
  for (let i = 0; i < utf8.length; i += 3) {
    const b1 = utf8.charCodeAt(i);
    const b2 = i + 1 < utf8.length ? utf8.charCodeAt(i + 1) : NaN;
    const b3 = i + 2 < utf8.length ? utf8.charCodeAt(i + 2) : NaN;
    const triple = (b1 << 16) | ((Number.isNaN(b2) ? 0 : b2) << 8) | (Number.isNaN(b3) ? 0 : b3);
    out += BASE64_ALPHABET[(triple >> 18) & 63];
    out += BASE64_ALPHABET[(triple >> 12) & 63];
    out += Number.isNaN(b2) ? "=" : BASE64_ALPHABET[(triple >> 6) & 63];
    out += Number.isNaN(b3) ? "=" : BASE64_ALPHABET[triple & 63];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Form validation (mirrors the server Zod schemas in
// server/bidPacketRouter.ts — the server is the authority on save)
// ---------------------------------------------------------------------------

export interface TakeoffFormInput {
  label: string;
  quantityText: string;
  unit: string;
  unitPriceText: string;
}

export function validateTakeoffForm(form: TakeoffFormInput): string[] {
  const errors: string[] = [];
  if (form.label.trim().length === 0) errors.push("Label is required");
  if (form.label.trim().length > 255) errors.push("Label must be 255 characters or fewer");
  const quantity = parseFloat(form.quantityText);
  if (form.quantityText.trim().length === 0) {
    errors.push("Quantity is required");
  } else if (Number.isNaN(quantity) || quantity <= 0) {
    errors.push("Quantity must be a number greater than 0");
  } else if (quantity > 1_000_000) {
    errors.push("Quantity must be 1,000,000 or less");
  }
  if (!(BID_TAKEOFF_UNITS as readonly string[]).includes(form.unit)) {
    errors.push("Choose a unit");
  }
  if (form.unitPriceText.trim().length > 0) {
    const price = parseFloat(form.unitPriceText);
    if (Number.isNaN(price) || price < 0) errors.push("Unit price must be $0 or more");
    if (!Number.isNaN(price) && price > 1_000_000) errors.push("Unit price must be $1,000,000 or less");
  }
  return errors;
}

export interface CompanyDocFormInput {
  kind: string;
  title: string;
  expiresAtText: string;
}

export function validateCompanyDocForm(form: CompanyDocFormInput): string[] {
  const errors: string[] = [];
  if (!(COMPANY_DOCUMENT_KINDS as readonly string[]).includes(form.kind)) {
    errors.push("Choose a document kind");
  }
  if (form.title.trim().length === 0) errors.push("Title is required");
  if (form.title.trim().length > 255) errors.push("Title must be 255 characters or fewer");
  if (form.expiresAtText.trim().length > 0) {
    const parsed = new Date(form.expiresAtText.trim());
    if (Number.isNaN(parsed.getTime())) errors.push("Expiry date is not a valid date");
  }
  return errors;
}

export interface OutreachDraftFormInput {
  kind: string;
  recipientName: string;
  recipientContact: string;
}

export function validateOutreachDraftForm(form: OutreachDraftFormInput): string[] {
  const errors: string[] = [];
  if (form.kind !== "sub" && form.kind !== "supplier") errors.push("Choose sub or supplier");
  if (form.recipientContact.trim().length > 320) {
    errors.push("Recipient contact must be 320 characters or fewer");
  }
  if (form.recipientName.trim().length > 255) {
    errors.push("Recipient name must be 255 characters or fewer");
  }
  return errors;
}
