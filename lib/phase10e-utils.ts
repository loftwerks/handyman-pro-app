/**
 * Phase 10E — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase10e.ts deliberately: that file imports the tRPC
 * client, which pulls the expo / react-native chain that vitest cannot
 * load (no `@/` alias in the vitest run). These helpers are imported by
 * both the screens (via lib/phase10e.ts, which re-exports them) and the
 * unit tests (tests/phase10e-app.test.ts, directly).
 *
 * MIRRORS (the server is the authority — these never write anything):
 * - Job-document kinds / statuses mirror drizzle/schema.ts
 *   JOB_DOCUMENT_KINDS / JOB_DOCUMENT_STATUSES and the state machine
 *   in server/jobDocuments.ts: draft → approved → sent → signed;
 *   void from draft/approved. Decline (pre-approval rejection) and
 *   void (post-approval) both land on status 'void'.
 * - The approval gates mirror the same file: approve only from
 *   'draft', decline only from 'draft', void from 'draft'/'approved',
 *   send ONLY when 'approved', sign ONLY when 'sent'. The send path
 *   refuses honestly while SendGrid is unconfigured
 *   ({sent:false, reason:'not_configured'} — row stays 'approved').
 * - 'signed' is STAFF-RECORDED only (signedByName + signedAt): no
 *   e-signature provider exists, so this is never a cryptographic
 *   claim — every screen that shows it says so plainly.
 * - Change orders are versioned per job (server/jobDocuments.ts
 *   nextChangeOrderVersion): a new one supersedes the previous live
 *   one via supersedesId; superseded rows stay readable.
 * - All drafting is DETERMINISTIC (template / rules-based render of
 *   real job data — server/jobDocuments.ts buildContract /
 *   buildChangeOrder / buildPayApp / buildMaterialOrder). No
 *   AI-provider key exists; nothing here is ever labelled AI.
 *   Missing data becomes a named placeholder + needsReview: true; a
 *   contract REFUSES to generate without client name, job address
 *   and scope lines (BAD_REQUEST naming the missing fields).
 * - The nightly digest shape mirrors server/nightlyDigest.ts
 *   NightlyDigestData: (a) WHAT CAME IN, (b) WHAT NEEDS THE OWNER.
 *   The digest is generated from HandyPro's own records for that
 *   date; a digest generated for TODAY is a partial-day snapshot —
 *   the scheduler tick generates it best-effort at tick time and the
 *   nightly job regenerates with force:true to pick up the full day.
 *   There is no closing-date field in the data model, so no
 *   closing-date deadlines appear in the digest.
 *
 * HONESTY: no helper fabricates a document, a send, a signature, a
 * delivery, or a digest item. Unconfigured send attempts are
 * labelled unavailable with the reason, never "sent". Deterministic
 * output is never labelled AI.
 */

// ---------------------------------------------------------------------------
// Job documents — kinds, statuses, gates
// ---------------------------------------------------------------------------

export type JobDocumentKind = "contract" | "change_order" | "pay_app" | "material_order";

export const JOB_DOCUMENT_KINDS: readonly JobDocumentKind[] = [
  "contract",
  "change_order",
  "pay_app",
  "material_order",
];

export function jobDocumentKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "contract":
      return "Contract";
    case "change_order":
      return "Change Order";
    case "pay_app":
      return "Payment Application";
    case "material_order":
      return "Material Order";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

export type JobDocumentStatus = "draft" | "approved" | "sent" | "signed" | "void";

export const JOB_DOCUMENT_STATUSES: readonly JobDocumentStatus[] = [
  "draft",
  "approved",
  "sent",
  "signed",
  "void",
];

export function jobDocumentStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "approved":
      return "Approved";
    case "sent":
      return "Sent";
    case "signed":
      return "Signed";
    case "void":
      return "Void";
    default:
      return status ? String(status) : "Unknown";
  }
}

/** Approve is allowed only from 'draft' (server/jobDocuments.ts). */
export function canApproveJobDocument(status: string | null | undefined): boolean {
  return status === "draft";
}

/** Decline (pre-approval rejection) is allowed only from 'draft'. */
export function canDeclineJobDocument(status: string | null | undefined): boolean {
  return status === "draft";
}

/** Void is allowed from 'draft' or 'approved'. */
export function canVoidJobDocument(status: string | null | undefined): boolean {
  return status === "draft" || status === "approved";
}

/** Send is allowed ONLY when the row is 'approved' — the hard gate. */
export function canSendJobDocument(status: string | null | undefined): boolean {
  return status === "approved";
}

/** Sign (staff-recorded) is allowed ONLY when the row is 'sent'. */
export function canSignJobDocument(status: string | null | undefined): boolean {
  return status === "sent";
}

/** Drafts first (they are waiting on the owner), then newest first. */
export function sortJobDocuments<T extends { status: string; createdAt: Date | string; id: number }>(
  docs: T[],
): T[] {
  return [...docs].sort((a, b) => {
    const aPending = a.status === "draft" ? 0 : 1;
    const bPending = b.status === "draft" ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });
}

/**
 * "Change Order v2" for change orders, the kind label otherwise.
 * Version is the per-job sequence (server/jobDocuments.ts).
 */
export function changeOrderVersionLabel(
  kind: string | null | undefined,
  version: number | null | undefined,
): string {
  if (kind === "change_order") return `Change Order v${version ?? 1}`;
  return jobDocumentKindLabel(kind);
}

/** "Supersedes Change Order v1 (#2)" — null when the row supersedes nothing. */
export function supersedesLabel(
  supersedesId: number | null | undefined,
  supersededVersion: number | null | undefined,
): string | null {
  if (supersedesId == null) return null;
  if (supersededVersion != null) return `Supersedes Change Order v${supersededVersion} (#${supersedesId})`;
  return `Supersedes document #${supersedesId}`;
}

/** Plain-language label for a jobDocuments.send result — never a fake "sent". */
export type JobDocumentSendResult =
  | { sent: true; channel?: string; providerMessageId?: string | null }
  | { sent: false; reason: "not_configured" | "no_recipient" | "error"; missingVars?: string[]; error?: string };

export function jobDocumentSendResultLabel(result: JobDocumentSendResult): string {
  if (result.sent) return "Sent — the provider accepted the document.";
  if (result.reason === "no_recipient") {
    return "Not sent — the client has no email address on file. The document stays approved; nothing went out.";
  }
  if (result.reason === "error") {
    return `Not sent — the send failed${result.error ? `: ${result.error}` : ""}. The document stays approved; nothing went out.`;
  }
  const vars =
    result.missingVars && result.missingVars.length > 0
      ? ` Missing: ${result.missingVars.join(", ")}.`
      : "";
  return `Not sent — email is not configured.${vars} The document stays approved; nothing went out.`;
}

/** Plain-language label for a jobDocuments.generate result (needsReview = placeholders were used). */
export function jobDocumentGenerateResultLabel(result: {
  needsReview: boolean;
  kind: string;
  version: number;
}): string {
  const label = changeOrderVersionLabel(result.kind, result.version);
  if (result.needsReview) {
    return `${label} draft created — it uses placeholders for missing job details, so review it before approving.`;
  }
  return `${label} draft created from the job's real details.`;
}

/** "Signed" is staff-recorded only — the exact copy every screen uses. */
export const STAFF_RECORDED_SIGNATURE_COPY =
  "Signed is staff-recorded only: a staff member recorded that the document was signed on paper or in person. No electronic-signature provider is connected, so this is not a cryptographic or third-party-verified signature.";

/** Short date-time, e.g. "Dec 1, 2026, 10:00 AM". Null-safe (never renders "Invalid Date"). */
export function formatShortDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// ---------------------------------------------------------------------------
// Generate-from-job form (mirrors jobDocuments.generate inputs)
// ---------------------------------------------------------------------------

export interface GenerateDocumentFormInput {
  jobId: number | null | undefined;
  kind: string | null | undefined;
}

export function validateGenerateDocumentForm(input: GenerateDocumentFormInput): string[] {
  const errors: string[] = [];
  if (input.jobId == null) errors.push("Pick a job to generate from.");
  if (!input.kind) errors.push("Pick a document kind.");
  else if (!JOB_DOCUMENT_KINDS.includes(input.kind as JobDocumentKind)) {
    errors.push("Document kind must be contract, change order, payment application or material order.");
  }
  return errors;
}

export interface ChangeOrderLineInput {
  description: string;
  quantity: number | null | undefined;
  /** Null = no price supplied — the line is a $0 line, never an invented price. */
  unitPrice: number | null | undefined;
}

/** One change-order line is valid when it has a description and a positive quantity. */
export function validateChangeOrderLines(lines: ChangeOrderLineInput[]): string[] {
  const errors: string[] = [];
  lines.forEach((line, index) => {
    const n = index + 1;
    if (!line.description || line.description.trim() === "") {
      errors.push(`Change line ${n}: add a description of the changed scope.`);
    }
    if (line.quantity == null || Number.isNaN(Number(line.quantity)) || Number(line.quantity) <= 0) {
      errors.push(`Change line ${n}: quantity must be greater than 0.`);
    }
    if (
      line.unitPrice != null &&
      (Number.isNaN(Number(line.unitPrice)) || Number(line.unitPrice) < 0)
    ) {
      errors.push(`Change line ${n}: unit price must be 0 or more (leave it blank for a $0 line).`);
    }
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Document templates
// ---------------------------------------------------------------------------

export interface DocumentTemplateFormInput {
  kind: string | null | undefined;
  name: string;
  bodyTemplate: string;
}

export function validateDocumentTemplateForm(input: DocumentTemplateFormInput): string[] {
  const errors: string[] = [];
  if (!input.kind) errors.push("Pick a document kind.");
  else if (!JOB_DOCUMENT_KINDS.includes(input.kind as JobDocumentKind)) {
    errors.push("Document kind must be contract, change order, payment application or material order.");
  }
  if (!input.name || input.name.trim() === "") errors.push("Give the template a name.");
  if (!input.bodyTemplate || input.bodyTemplate.trim() === "") {
    errors.push("Write the template body — use {{placeholders}} for client, job and totals.");
  }
  return errors;
}

/** The placeholders the backend substitutes (server/jobDocuments.ts TEMPLATE_PLACEHOLDERS). */
export const TEMPLATE_PLACEHOLDERS = [
  "clientName",
  "jobAddress",
  "jobTitle",
  "businessName",
  "businessPhone",
  "businessEmail",
  "estimateNumber",
  "total",
] as const;

// ---------------------------------------------------------------------------
// Nightly digest
// ---------------------------------------------------------------------------

/** Minimal structural shape of a digest, for the count helpers below. */
export interface DigestCountsInput {
  needsOwner: {
    approvals: { totalCount: number };
    deadlines: unknown[];
    urgent: unknown[];
    unansweredEstimates: unknown[];
    overdueInvoices: unknown[];
  };
}

/**
 * Items needing the owner, from the digest itself (same pattern as the
 * 10C approvals card: the count comes from a real procedure, never
 * invented). There is NO separate pending-count procedure for the
 * digest — the More menu carries no badge for exactly this reason.
 */
export function needsOwnerCount(digest: DigestCountsInput | null | undefined): number {
  if (!digest) return 0;
  const needs = digest.needsOwner;
  return (
    (needs.approvals?.totalCount ?? 0) +
    (needs.deadlines?.length ?? 0) +
    (needs.urgent?.length ?? 0) +
    (needs.unansweredEstimates?.length ?? 0) +
    (needs.overdueInvoices?.length ?? 0)
  );
}

export function needsOwnerCardLabel(count: number): string {
  return count === 1 ? "1 item needs the owner" : `${count} items need the owner`;
}

const DIGEST_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A digest date must be YYYY-MM-DD (the backend rejects anything else). */
export function validateDigestDate(date: string): string[] {
  if (!DIGEST_DATE_RE.test(date.trim())) return ["Date must be YYYY-MM-DD, e.g. 2026-12-01."];
  return [];
}

/** "2026-12-01" for a Date in local time — the default digest date (today). */
export function todayDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Honest partial-day copy: a digest generated for TODAY only covers
 * the records so far — the scheduler tick generates it best-effort
 * at tick time and the nightly job regenerates with force to pick up
 * the full day (server/nightlyDigest.ts).
 */
export function digestPartialDayNote(digestDate: string, todayKey: string): string | null {
  if (digestDate === todayKey) {
    return "Generated from today's records so far — this is a partial-day snapshot. Regenerate tonight to pick up the full day.";
  }
  return null;
}

export function digestDateLabel(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

/** "Export PDF" — the label every document screen uses for the PDF action. */
export const EXPORT_PDF_LABEL = "Export PDF";
