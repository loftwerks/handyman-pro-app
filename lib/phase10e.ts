/**
 * Phase 10E — App side: job documents (paperwork), document templates,
 * job folders, nightly digest.
 *
 * LANDED BACKEND (server/jobDocuments.ts, server/jobFolders.ts,
 * server/nightlyDigest.ts, server/phase10eRouters.ts, HEAD 02ba008;
 * see ~/workspace/goals/handypro-saas-build/hidden_files/phase10e-backend-notes.md).
 * Types below are derived from the landed routers
 * (`inferRouterOutputs<AppRouter>`), no casts — `pnpm check` fails
 * here first if the backend changes a shape.
 *
 * CONTRACT (what the screens may assume):
 * - `jobDocuments.list` (filters jobId / kind / status) / `get`
 *   return jobDocuments rows: { id, jobId, kind
 *   contract|change_order|pay_app|material_order, title, content
 *   (JobDocumentContent | null — paragraphs, lines, totals,
 *   placeholders, needsReview, excludedLines?), status
 *   draft|approved|sent|signed|void, version, supersedesId,
 *   createdByUserId, approvedByUserId, approvedAt, sentAt,
 *   signedAt, signedByName, createdAt, updatedAt }.
 *   `generate {jobId, kind, estimateId?, changes?, lines?,
 *   reason?}` builds a DETERMINISTIC (template / rules-based, never
 *   labelled AI) draft from the job's real data and returns the new
 *   row. A contract REFUSES (BAD_REQUEST naming the missing fields)
 *   without client name, job address and scope lines. Change orders
 *   version per job and supersede the previous live one.
 *   `approve` / `decline` / `void` / `send` / `sign` are admin-only
 *   with the hard gate (approve/decline from draft; void from
 *   draft/approved; send ONLY from approved; sign ONLY from sent).
 *   `send` refuses honestly while SendGrid is unconfigured
 *   ({sent:false, reason:'not_configured', missingVars} — row stays
 *   approved). `sign {id, signerName}` records a STAFF-RECORDED
 *   signature only — no e-signature provider exists.
 *   `exportPdf {id}` returns {fileName, contentType, base64} — a
 *   real %PDF-1.4 document rendered from the stored content (Phase 2
 *   pattern); saved via lib/save-pdf. Documents are DB-only: no
 *   /api/job-docs serve route exists.
 * - `documentTemplates.list` (filter kind) / `get` / `create` /
 *   `update` (create/update admin-only). Rows: { id, kind, name,
 *   bodyTemplate with {{placeholders}}, isDefault, createdAt,
 *   updatedAt }. One default per business+kind (the backend clears
 *   the old default when a new one is marked default).
 * - `jobFolders.get {jobId}` returns one read-model view per job:
 *   { job, client, estimates {items, empty, note}, invoices
 *   {items: [{invoice, payments}], empty, note}, photos {before,
 *   during, after, empty, note}, bid {items, empty, note,
 *   opportunity, documents, takeoffs, checklist, forms},
 *   socialPosts {items, empty, note}, reviewResponses {items,
 *   empty, note}, jobDocuments {items, empty, note}, communications
 *   {items, empty, note}, phoneCalls {items, empty, note} }.
 *   Every section lists real rows or an explicit empty state — never
 *   invented entries. The bid section is empty with a plain note
 *   when the job did not come from a bid.
 * - `nightlyDigest.latest {date?}` returns the stored digest object
 *   (NightlyDigestData) or null — two sections exactly as the
 *   backend builds them: (a) WHAT CAME IN (counts + itemised lists
 *   with links), (b) WHAT NEEDS THE OWNER (approvals pending with
 *   ids + the action needed, deadlines in the next 7 days, urgent
 *   flags, unanswered estimates, overdue invoices). Each item
 *   carries {id, kind, title, link, detail?, action?, dueAt?}.
 *   `nightlyDigest.generate {date?, force?}` is admin-only and
 *   idempotent per business+date unless force:true (regenerates and
 *   replaces — returns {digest, created, replaced}).
 * - All routes are staff-only (the login gate in app/_layout.tsx
 *   already covers them — nothing is exempted). Approve / decline /
 *   void / send / sign, template create/update and digest generate
 *   are admin-only on the backend; screens gate the buttons with
 *   isBusinessAdmin (lib/phase8) as well.
 * - There is NO pending-count procedure for the digest, so the More
 *   menu carries NO badge for the nightly summary — the dashboard
 *   card counts from the digest itself (needsOwnerCount).
 *
 * HONESTY: nothing here sends, posts or signs anything directly —
 * every send goes through the backend gate (admin only, approved
 * rows only, provider must be configured). Drafts are deterministic
 * and rules-based and are never labelled AI. "Signed" is
 * staff-recorded only, never a cryptographic claim. The digest is
 * generated from HandyPro's own records for that date; a digest for
 * today is a partial-day snapshot (see digestPartialDayNote).
 *
 * Pure helpers live in lib/phase10e-utils.ts (no imports) so vitest
 * can load them; re-exported here so screens import everything from
 * one place.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers";
import type { NightlyDigestData as ServerNightlyDigestData } from "@/server/nightlyDigest";
import { errorCode } from "@/lib/phase10c";

export {
  EXPORT_PDF_LABEL,
  JOB_DOCUMENT_KINDS,
  JOB_DOCUMENT_STATUSES,
  STAFF_RECORDED_SIGNATURE_COPY,
  TEMPLATE_PLACEHOLDERS,
  canApproveJobDocument,
  canDeclineJobDocument,
  canSendJobDocument,
  canSignJobDocument,
  canVoidJobDocument,
  changeOrderVersionLabel,
  digestDateLabel,
  digestPartialDayNote,
  formatShortDateTime,
  jobDocumentGenerateResultLabel,
  jobDocumentKindLabel,
  jobDocumentSendResultLabel,
  jobDocumentStatusLabel,
  needsOwnerCardLabel,
  needsOwnerCount,
  sortJobDocuments,
  supersedesLabel,
  todayDateKey,
  validateChangeOrderLines,
  validateDigestDate,
  validateDocumentTemplateForm,
  validateGenerateDocumentForm,
  type ChangeOrderLineInput,
  type DigestCountsInput,
  type DocumentTemplateFormInput,
  type GenerateDocumentFormInput,
  type JobDocumentKind,
  type JobDocumentSendResult,
  type JobDocumentStatus,
} from "./phase10e-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED Phase 10E routers)
// ---------------------------------------------------------------------------

export type JobDocument = RouterOutputs["jobDocuments"]["list"][number];
export type JobDocumentDetail = RouterOutputs["jobDocuments"]["get"];
export type GenerateJobDocumentResult = RouterOutputs["jobDocuments"]["generate"];
export type SendJobDocumentResult = RouterOutputs["jobDocuments"]["send"];
export type ExportJobDocumentPdfResult = RouterOutputs["jobDocuments"]["exportPdf"];

export type DocumentTemplate = RouterOutputs["documentTemplates"]["list"][number];
export type DocumentTemplateDetail = RouterOutputs["documentTemplates"]["get"];

export type JobFolder = RouterOutputs["jobFolders"]["get"];

/**
 * The digest, typed from the server builder (server/nightlyDigest.ts
 * NightlyDigestData) rather than the router output: the router's
 * `latest` date branch returns the raw JSON-column type
 * (`Record<string, unknown>`) instead of the typed digest, so the
 * inferred router output is a union the screens cannot use typed.
 * The hook below narrows at runtime (see isNightlyDigestData) —
 * this is a backend type gap, not a data gap: the digest always
 * arrives as a real object (the backend normalises the JSON column
 * on read). See phase10e-app-notes.md.
 */
export type NightlyDigest = ServerNightlyDigestData | null;
export type NightlyDigestData = ServerNightlyDigestData;
export type DigestItem = ServerNightlyDigestData["cameIn"]["phoneCalls"]["items"][number];
export type GenerateDigestResult = RouterOutputs["nightlyDigest"]["generate"];

/** Runtime shape check for a digest object (guards the router-output union). */
function isNightlyDigestData(value: unknown): value is ServerNightlyDigestData {
  return (
    typeof value === "object" &&
    value !== null &&
    "businessId" in value &&
    "date" in value &&
    "generatedAt" in value &&
    "cameIn" in value &&
    "needsOwner" in value
  );
}

export type JobRow = RouterOutputs["requests"]["list"][number];

// ---------------------------------------------------------------------------
// Job documents
// ---------------------------------------------------------------------------

export interface JobDocumentsQuery {
  documents: JobDocument[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useJobDocuments(input?: {
  jobId?: number;
  kind?: JobDocument["kind"];
  status?: JobDocument["status"];
}): JobDocumentsQuery {
  const query = trpc.jobDocuments.list.useQuery(input ?? {}, { retry: false });
  return {
    documents: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface JobDocumentDetailQuery {
  document: JobDocumentDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function useJobDocumentDetail(id: number | null): JobDocumentDetailQuery {
  const query = trpc.jobDocuments.get.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    document: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

/**
 * Generate a draft document from a real job (deterministic, never
 * labelled AI). A contract refuses honestly when required fields are
 * missing — the error names them; the screen surfaces it verbatim.
 */
export function useGenerateJobDocument() {
  return trpc.jobDocuments.generate.useMutation();
}

/** Owner/admin approval — the only path toward sending. */
export function useApproveJobDocument() {
  return trpc.jobDocuments.approve.useMutation();
}

export function useDeclineJobDocument() {
  return trpc.jobDocuments.decline.useMutation();
}

export function useVoidJobDocument() {
  return trpc.jobDocuments.void.useMutation();
}

/**
 * Send an APPROVED document by email. The backend refuses honestly
 * while SendGrid is unconfigured ({sent:false,
 * reason:'not_configured'} — row stays 'approved').
 */
export function useSendJobDocument() {
  return trpc.jobDocuments.send.useMutation();
}

/**
 * Record a signature on a SENT document. STAFF-RECORDED only — no
 * e-signature provider exists; the signer name is the person who
 * signed on paper / in person, recorded by staff.
 */
export function useSignJobDocument() {
  return trpc.jobDocuments.sign.useMutation();
}

// ---------------------------------------------------------------------------
// Document templates
// ---------------------------------------------------------------------------

export interface DocumentTemplatesQuery {
  templates: DocumentTemplate[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useDocumentTemplates(input?: { kind?: DocumentTemplate["kind"] }): DocumentTemplatesQuery {
  const query = trpc.documentTemplates.list.useQuery(input ?? {}, { retry: false });
  return {
    templates: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface DocumentTemplateDetailQuery {
  template: DocumentTemplateDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

export function useDocumentTemplateDetail(id: number | null): DocumentTemplateDetailQuery {
  const query = trpc.documentTemplates.get.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    template: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

/** Create a template (admin). Marking it default clears the old default for the kind. */
export function useCreateDocumentTemplate() {
  return trpc.documentTemplates.create.useMutation();
}

/** Update a template (admin). */
export function useUpdateDocumentTemplate() {
  return trpc.documentTemplates.update.useMutation();
}

// ---------------------------------------------------------------------------
// Job folders
// ---------------------------------------------------------------------------

export interface JobFolderQuery {
  folder: JobFolder | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
  refetch: () => Promise<unknown>;
}

/** One read-model view per job — every section lists real rows or an explicit empty state. */
export function useJobFolder(jobId: number | null): JobFolderQuery {
  const query = trpc.jobFolders.get.useQuery(
    { jobId: jobId ?? 0 },
    { retry: false, enabled: jobId !== null },
  );
  return {
    folder: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Nightly digest
// ---------------------------------------------------------------------------

export interface LatestDigestQuery {
  digest: NightlyDigest;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Latest stored digest (or the digest for one date), or null when none exists yet. */
export function useLatestDigest(date?: string): LatestDigestQuery {
  const query = trpc.nightlyDigest.latest.useQuery(
    date ? { date } : {},
    { retry: false },
  );
  const data = query.data;
  return {
    // The router output is a union (see the NightlyDigest note
    // above); narrow to the real digest shape at runtime, null when
    // the stored value is not a digest (or nothing is stored yet).
    digest: isNightlyDigestData(data) ? data : null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * Generate (or return the stored) digest for a date. Admin-only.
 * Idempotent unless force:true, which regenerates and replaces the
 * stored digest — the screen says so plainly before confirming.
 */
export function useGenerateDigest() {
  return trpc.nightlyDigest.generate.useMutation();
}

// ---------------------------------------------------------------------------
// Jobs (generate-from-job picker)
// ---------------------------------------------------------------------------

export interface JobsQuery {
  jobs: JobRow[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Jobs to generate a document from (newest first server-side). */
export function useJobs(): JobsQuery {
  const query = trpc.requests.list.useQuery({}, { retry: false });
  return {
    jobs: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
