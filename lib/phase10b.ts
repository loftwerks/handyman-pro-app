/**
 * Phase 10B — App side: bidding + bid packets (documents, takeoff,
 * checklist, forms, company docs, outreach, packets).
 *
 * LANDED BACKEND (server/bidPacketRouter.ts, HEAD ff14bf0; see
 * ~/workspace/goals/handypro-saas-build/hidden_files/phase10b-backend-notes.md).
 * Types below are derived from the landed router
 * (`inferRouterOutputs<AppRouter>`), no casts — `pnpm check` fails
 * here first if the backend changes a shape.
 *
 * CONTRACT (what the screens may assume):
 * - `bidDocs.list {opportunityId}` / `get` / `upload` / `extractText`
 *   / `takeoffCandidates {id}` / `delete` (admin). Upload is tRPC
 *   base64 (the jobPhotos.add pattern) — PDF or plain text/markdown
 *   only, 25 MB max; bytes land under uploads/<businessId>/bid-docs/.
 *   Extraction is NOT run on upload; call extractText, or the
 *   candidate endpoints, which run it lazily on first use.
 *   extractedText null = never extracted; empty string = extraction
 *   ran and found nothing (scanned document?). `delete` refuses
 *   (BAD_REQUEST) while takeoff/checklist rows reference the doc.
 * - `bidTakeoffs.list/get/create/update/delete/linkPriceBook/
 *   unlinkPriceBook/applyToEstimate` (admin for applyToEstimate).
 *   Create with a priceBookItemId snapshots the current book price;
 *   linking re-snapshots; unlinking clears price + total (unpriced).
 *   lineTotal is null while unpriced; an explicit $0 line stores
 *   "0.00". applyToEstimate needs a DRAFT estimate and adds the line
 *   at the snapshot price, or $0 with a note when unpriced — never an
 *   invented price.
 * - `bidChecklist.list/get/create/update/delete/
 *   generateFromSolicitation {documentId} / confirm`. Both generators
 *   return CANDIDATES for staff confirmation — nothing auto-creates
 *   rows. generateFromSolicitation refuses a document with no
 *   opportunity (BAD_REQUEST).
 * - `bidForms.list/get/fill {opportunityId, formKey}/update`. fill
 *   returns {form, unfilled} — unfilled fields stay null, never
 *   invented. `submitted` is terminal for fill/update. Status moves
 *   draft → ready/submitted, ready → submitted only.
 * - `companyDocs.list {kind?}/get/create/update/delete` (admin for
 *   delete). Create accepts an optional file (base64) or is
 *   metadata-only (storageKey null) — the screens label metadata-only
 *   rows as such, never claiming a file is attached.
 * - `bidOutreach.list {opportunityId?}/get/createDraft/approve/
 *   decline/send` (admin for approve/decline/send). Drafts are
 *   deterministic templates, never labelled AI. send returns
 *   {draft, result, statusBeforeSend}; unconfigured providers refuse
 *   honestly {sent:false, reason:'not_configured'} and the draft stays
 *   approved. Channel follows the contact: "@" → email (SendGrid),
 *   otherwise SMS (Twilio).
 * - `bidPackets.get/assemble/exportPdf`. assemble returns
 *   {packet, missing} and marks 'assembled' ONLY when nothing is
 *   missing — otherwise 'draft' with the missing list. exportPdf is a
 *   QUERY returning {fileName, base64, packetStatus, completeness};
 *   the PDF is generated on demand from the live rows. Packet
 *   `submitted` has no API path (a later phase owns submission).
 * - All routes are staff-only (no public routes; the login gate in
 *   app/_layout.tsx already covers them — nothing is exempted).
 *
 * UPLOAD LIMIT (honest): the app has no document picker installed
 * (expo-document-picker is not a dependency and none may be added in
 * this VM), so PDF files cannot be picked from the device. The
 * documents screen uploads pasted/typed text as a .txt document via
 * bidDocs.upload (base64, the jobPhotos.add pattern) and says so
 * plainly. PDFs already on the server (e.g. the seeded solicitation)
 * work fully: extract, candidates, view text.
 *
 * Pure helpers live in lib/phase10b-utils.ts (no tRPC imports) so
 * vitest can load them; re-exported here so screens import everything
 * from one place.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers";

export {
  BID_DOCUMENT_KINDS,
  bidDocumentKindLabel,
  extractionStatus,
  extractionStatusLabel,
  BID_TAKEOFF_UNITS,
  takeoffUnitLabel,
  takeoffLineTotal,
  takeoffPricing,
  takeoffPricingLabel,
  formatTakeoffTotal,
  formatTakeoffUnitPrice,
  takeoffPricedTotal,
  formatMoney2,
  BID_CHECKLIST_CATEGORIES,
  checklistCategoryLabel,
  BID_CHECKLIST_STATUSES,
  checklistStatusLabel,
  nextChecklistStatus,
  checklistDueUrgency,
  BID_FORM_KEYS,
  bidFormKeyLabel,
  bidFormStatusLabel,
  bidFormFieldLabel,
  unfilledFieldsSummary,
  formFieldDisplayValue,
  isFormEditable,
  completenessPercent,
  completenessSummary,
  isPacketComplete,
  COMPANY_DOCUMENT_KINDS,
  companyDocKindLabel,
  companyDocMetadataFields,
  companyDocMetadataFieldLabel,
  companyDocMetadataValue,
  COMPANY_DOC_EXPIRY_SOON_DAYS,
  companyDocExpiry,
  companyDocExpiryLabel,
  companyDocFileLabel,
  outreachKindLabel,
  outreachStatusLabel,
  outreachSendGate,
  outreachSendResultLabel,
  outreachChannelForContact,
  encodeTextToBase64,
  validateTakeoffForm,
  validateCompanyDocForm,
  validateOutreachDraftForm,
  type BidDocumentKind,
  type ExtractionStatus,
  type BidTakeoffUnit,
  type TakeoffPricing,
  type BidChecklistCategory,
  type BidChecklistStatus,
  type ChecklistDueUrgency,
  type BidFormKey,
  type BidFormStatus,
  type PacketCompletenessInput,
  type CompanyDocumentKind,
  type CompanyDocExpiry,
  type OutreachDraftKind,
  type OutreachDraftStatus,
  type OutreachSendGate,
  type TakeoffFormInput,
  type CompanyDocFormInput,
  type OutreachDraftFormInput,
} from "./phase10b-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED Phase 10B routers)
// ---------------------------------------------------------------------------

export type BidDocument = RouterOutputs["bidDocs"]["list"][number];
export type BidDocumentDetail = RouterOutputs["bidDocs"]["get"];
export type BidDocumentExtraction = RouterOutputs["bidDocs"]["extractText"];
export type TakeoffCandidates = RouterOutputs["bidDocs"]["takeoffCandidates"];
export type TakeoffCandidate = TakeoffCandidates["candidates"][number];

export type BidTakeoff = RouterOutputs["bidTakeoffs"]["list"][number];
export type BidTakeoffDetail = RouterOutputs["bidTakeoffs"]["get"];
export type ApplyTakeoffResult = RouterOutputs["bidTakeoffs"]["applyToEstimate"];

export type BidChecklistItem = RouterOutputs["bidChecklist"]["list"][number];
export type ChecklistCandidates = RouterOutputs["bidChecklist"]["generateFromSolicitation"];
export type ChecklistCandidate = ChecklistCandidates["candidates"][number];

export type BidForm = RouterOutputs["bidForms"]["list"][number];
export type BidFormFillResult = RouterOutputs["bidForms"]["fill"];

export type CompanyDocument = RouterOutputs["companyDocs"]["list"][number];

export type OutreachDraft = RouterOutputs["bidOutreach"]["list"][number];
export type OutreachSendResponse = RouterOutputs["bidOutreach"]["send"];

export type BidPacket = RouterOutputs["bidPackets"]["get"];
export type BidPacketAssembleResult = RouterOutputs["bidPackets"]["assemble"];
export type BidPacketPdf = RouterOutputs["bidPackets"]["exportPdf"];

// ---------------------------------------------------------------------------
// Bid documents
// ---------------------------------------------------------------------------

export interface BidDocumentsQuery {
  documents: BidDocument[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidDocuments(opportunityId: number | null): BidDocumentsQuery {
  const query = trpc.bidDocs.list.useQuery(
    { opportunityId: opportunityId ?? undefined },
    { retry: false, enabled: opportunityId !== null },
  );
  return {
    documents: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useBidDocumentDetail(id: number | null) {
  const query = trpc.bidDocs.get.useQuery({ id: id ?? 0 }, { retry: false, enabled: id !== null });
  return {
    document: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useUploadBidDocument() {
  return trpc.bidDocs.upload.useMutation();
}

export function useExtractBidDocumentText() {
  return trpc.bidDocs.extractText.useMutation();
}

export function useDeleteBidDocument() {
  return trpc.bidDocs.delete.useMutation();
}

/** Deterministic takeoff candidates for one document (query — runs extraction lazily). */
export function useTakeoffCandidates(documentId: number | null) {
  const query = trpc.bidDocs.takeoffCandidates.useQuery(
    { id: documentId ?? 0 },
    { retry: false, enabled: documentId !== null },
  );
  return {
    candidates: query.data?.candidates ?? [],
    documentId: query.data?.documentId ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Takeoffs
// ---------------------------------------------------------------------------

export interface BidTakeoffsQuery {
  takeoffs: BidTakeoff[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidTakeoffs(opportunityId: number | null): BidTakeoffsQuery {
  const query = trpc.bidTakeoffs.list.useQuery(
    { opportunityId: opportunityId ?? 0 },
    { retry: false, enabled: opportunityId !== null },
  );
  return {
    takeoffs: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateBidTakeoff() {
  return trpc.bidTakeoffs.create.useMutation();
}

export function useUpdateBidTakeoff() {
  return trpc.bidTakeoffs.update.useMutation();
}

export function useDeleteBidTakeoff() {
  return trpc.bidTakeoffs.delete.useMutation();
}

export function useLinkTakeoffToPriceBook() {
  return trpc.bidTakeoffs.linkPriceBook.useMutation();
}

export function useUnlinkTakeoffFromPriceBook() {
  return trpc.bidTakeoffs.unlinkPriceBook.useMutation();
}

export function useApplyTakeoffToEstimate() {
  return trpc.bidTakeoffs.applyToEstimate.useMutation();
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

export interface BidChecklistQuery {
  items: BidChecklistItem[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidChecklist(opportunityId: number | null): BidChecklistQuery {
  const query = trpc.bidChecklist.list.useQuery(
    { opportunityId: opportunityId ?? 0 },
    { retry: false, enabled: opportunityId !== null },
  );
  return {
    items: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateBidChecklistItem() {
  return trpc.bidChecklist.create.useMutation();
}

export function useUpdateBidChecklistItem() {
  return trpc.bidChecklist.update.useMutation();
}

export function useDeleteBidChecklistItem() {
  return trpc.bidChecklist.delete.useMutation();
}

export function useGenerateChecklistFromSolicitation(documentId: number | null) {
  const query = trpc.bidChecklist.generateFromSolicitation.useQuery(
    { documentId: documentId ?? 0 },
    { retry: false, enabled: documentId !== null },
  );
  return {
    candidates: query.data?.candidates ?? [],
    opportunityId: query.data?.opportunityId ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useConfirmChecklistCandidates() {
  return trpc.bidChecklist.confirm.useMutation();
}

// ---------------------------------------------------------------------------
// Bid forms
// ---------------------------------------------------------------------------

export interface BidFormsQuery {
  forms: BidForm[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidForms(opportunityId: number | null): BidFormsQuery {
  const query = trpc.bidForms.list.useQuery(
    { opportunityId: opportunityId ?? 0 },
    { retry: false, enabled: opportunityId !== null },
  );
  return {
    forms: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useFillBidForm() {
  return trpc.bidForms.fill.useMutation();
}

export function useUpdateBidForm() {
  return trpc.bidForms.update.useMutation();
}

// ---------------------------------------------------------------------------
// Company documents
// ---------------------------------------------------------------------------

export interface CompanyDocumentsQuery {
  documents: CompanyDocument[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useCompanyDocuments(kind?: CompanyDocument["kind"]): CompanyDocumentsQuery {
  const query = trpc.companyDocs.list.useQuery(kind ? { kind } : {}, { retry: false });
  return {
    documents: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateCompanyDocument() {
  return trpc.companyDocs.create.useMutation();
}

export function useUpdateCompanyDocument() {
  return trpc.companyDocs.update.useMutation();
}

export function useDeleteCompanyDocument() {
  return trpc.companyDocs.delete.useMutation();
}

// ---------------------------------------------------------------------------
// Outreach
// ---------------------------------------------------------------------------

export interface OutreachDraftsQuery {
  drafts: OutreachDraft[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useOutreachDrafts(opportunityId?: number | null): OutreachDraftsQuery {
  const query = trpc.bidOutreach.list.useQuery(
    opportunityId ? { opportunityId } : {},
    { retry: false },
  );
  return {
    drafts: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateOutreachDraft() {
  return trpc.bidOutreach.createDraft.useMutation();
}

export function useApproveOutreachDraft() {
  return trpc.bidOutreach.approve.useMutation();
}

export function useDeclineOutreachDraft() {
  return trpc.bidOutreach.decline.useMutation();
}

export function useSendOutreachDraft() {
  return trpc.bidOutreach.send.useMutation();
}

// ---------------------------------------------------------------------------
// Packets
// ---------------------------------------------------------------------------

export interface BidPacketQuery {
  packet: BidPacket;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useBidPacket(opportunityId: number | null): BidPacketQuery {
  const query = trpc.bidPackets.get.useQuery(
    { opportunityId: opportunityId ?? 0 },
    { retry: false, enabled: opportunityId !== null },
  );
  return {
    packet: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useAssembleBidPacket() {
  return trpc.bidPackets.assemble.useMutation();
}

/** Export PDF is a query (generated on demand from the live rows). */
export function useBidPacketPdf(opportunityId: number | null, enabled: boolean) {
  const query = trpc.bidPackets.exportPdf.useQuery(
    { opportunityId: opportunityId ?? 0 },
    { retry: false, enabled: opportunityId !== null && enabled },
  );
  return {
    pdf: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
