/**
 * Phase 10B — bid packet routers (backend only; app worker follows).
 *
 * - `bidDocs`: document intake (base64 upload, same pattern as
 *   jobPhotos.add — tRPC carries the file, bytes land on local disk
 *   under uploads/<businessId>/bid-docs/), text extraction, and the
 *   deterministic takeoff/checklist candidate generators (candidates
 *   are returned for staff confirmation — nothing auto-creates rows).
 * - `bidTakeoffs`: takeoff CRUD + price-book link (snapshot) +
 *   applyToEstimate (adds a line to a draft Phase 6 estimate; $0
 *   when unpriced, never an invented price).
 * - `bidChecklist`: checklist CRUD + generateFromSolicitation
 *   (candidates) + confirm (bulk-create from confirmed candidates).
 * - `bidForms`: form CRUD + fill (deterministic fill from profile;
 *   unfilled fields named, never invented).
 * - `companyDocs`: reusable company documents (license, insurance,
 *   W-9, past projects, references).
 * - `bidOutreach`: sub/supplier outreach drafts — draft, approve
 *   (admin), send (admin; Phase 7 delivery layer only, only when the
 *   provider is configured).
 * - `bidPackets`: packet get / assemble (never 'assembled' while
 *   anything is missing) / exportPdf (generated on demand).
 *
 * Scoping (Phase 8 rules): every business procedure uses
 * ctxBusinessId(ctx); cross-tenant single-row reads return NOT_FOUND;
 * single-row getters return null, never undefined. No procedure here
 * is named `apply` (tRPC reserved name).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as db from "./db";
import * as bidBoard from "./bidBoard";
import * as bidDocs from "./bidDocs";
import * as bidTakeoffs from "./bidTakeoffs";
import * as bidForms from "./bidForms";
import * as bidOutreach from "./bidOutreach";
import {
  BID_CHECKLIST_CATEGORIES,
  BID_CHECKLIST_STATUSES,
  BID_DOCUMENT_KINDS,
  BID_FORM_KEYS,
  BID_FORM_STATUSES,
  BID_TAKEOFF_UNITS,
  COMPANY_DOCUMENT_KINDS,
  OUTREACH_DRAFT_KINDS,
} from "../drizzle/schema";

async function getOpportunityOrThrow(businessId: number, id: number) {
  const opp = await bidBoard.getBidOpportunityById(businessId, id);
  if (!opp) throw new TRPCError({ code: "NOT_FOUND", message: "Bid opportunity not found" });
  return opp;
}

async function getDocOrThrow(businessId: number, id: number) {
  const doc = await bidDocs.getBidDocumentById(businessId, id);
  if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Bid document not found" });
  return doc;
}

async function getTakeoffOrThrow(businessId: number, id: number) {
  const row = await bidTakeoffs.getBidTakeoffById(businessId, id);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Bid takeoff not found" });
  return row;
}

async function getChecklistItemOrThrow(businessId: number, id: number) {
  const row = await bidForms.getBidChecklistItemById(businessId, id);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Bid checklist item not found" });
  return row;
}

async function getFormOrThrow(businessId: number, id: number) {
  const row = await bidForms.getBidFormById(businessId, id);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Bid form not found" });
  return row;
}

async function getCompanyDocOrThrow(businessId: number, id: number) {
  const row = await bidDocs.getCompanyDocumentById(businessId, id);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Company document not found" });
  return row;
}

async function getDraftOrThrow(businessId: number, id: number) {
  const row = await bidOutreach.getOutreachDraftById(businessId, id);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Outreach draft not found" });
  return row;
}

const takeoffUnitSchema = z.enum(BID_TAKEOFF_UNITS);
const checklistCategorySchema = z.enum(BID_CHECKLIST_CATEGORIES);
const checklistStatusSchema = z.enum(BID_CHECKLIST_STATUSES);
const formKeySchema = z.enum(BID_FORM_KEYS);

// ---------- bidDocs ----------

export const bidDocsRouter = router({
  list: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (input?.opportunityId != null) await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidDocs.getBidDocuments(businessId, input?.opportunityId);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getDocOrThrow(ctxBusinessId(ctx), input.id)),

  /**
   * Upload a bid document (PDF or plain text). tRPC carries the file
   * as base64 — the same pattern as jobPhotos.add — and the bytes are
   * stored on local disk under uploads/<businessId>/bid-docs/.
   * Extraction is NOT run here; call extractText (or the candidate
   * endpoints, which run it lazily on first use).
   */
  upload: protectedProcedure
    .input(
      z.object({
        opportunityId: z.number().int().positive().optional().nullable(),
        kind: z.enum(BID_DOCUMENT_KINDS),
        fileName: z.string().min(1).max(255),
        base64: z.string().min(1),
        contentType: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (input.opportunityId != null) await getOpportunityOrThrow(businessId, input.opportunityId);
      const id = await bidDocs.saveBidDocument({
        businessId,
        opportunityId: input.opportunityId ?? null,
        kind: input.kind,
        fileName: input.fileName,
        base64: input.base64,
        contentType: input.contentType,
        uploadedByUserId: ctx.user.id,
      });
      return getDocOrThrow(businessId, id);
    }),

  /** Run text extraction now and store the result on the row. */
  extractText: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDocOrThrow(businessId, input.id);
      return bidDocs.extractBidDocumentText(businessId, input.id);
    }),

  /**
   * Deterministic takeoff candidates for one document. Runs extraction
   * first when the document has never been extracted. Candidates are
   * returned for staff review — nothing is created here.
   */
  takeoffCandidates: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const { text } = await bidDocs.getBidDocumentText(businessId, input.id).catch(() => {
        throw new TRPCError({ code: "NOT_FOUND", message: "Bid document not found" });
      });
      return { documentId: input.id, candidates: bidDocs.extractTakeoffCandidates(text) };
    }),

  delete: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const doc = await getDocOrThrow(businessId, input.id);
      try {
        await bidDocs.deleteBidDocument(businessId, input.id);
      } catch {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Bid document is referenced by takeoff or checklist rows — remove those first",
        });
      }
      await bidDocs.deleteBidDocFile(doc.storageKey, businessId);
      return { deleted: true };
    }),
});

// ---------- bidTakeoffs ----------

const takeoffInputSchema = z.object({
  opportunityId: z.number().int().positive(),
  documentId: z.number().int().positive().optional().nullable(),
  label: z.string().min(1).max(255),
  quantity: z.number().positive().max(1_000_000),
  unit: takeoffUnitSchema,
  priceBookItemId: z.number().int().positive().optional().nullable(),
  /** Explicit price (e.g. $0 for an owner-supplied item). Ignored when a price-book item is linked — the snapshot wins. */
  unitPrice: z.number().min(0).max(1_000_000).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});

export const bidTakeoffsRouter = router({
  list: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidTakeoffs.getBidTakeoffs(businessId, input.opportunityId);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getTakeoffOrThrow(ctxBusinessId(ctx), input.id)),

  create: protectedProcedure.input(takeoffInputSchema).mutation(async ({ ctx, input }) => {
    const businessId = ctxBusinessId(ctx);
    await getOpportunityOrThrow(businessId, input.opportunityId);
    if (input.documentId != null) await getDocOrThrow(businessId, input.documentId);
    let unitPrice: string | null = input.unitPrice != null ? input.unitPrice.toFixed(2) : null;
    if (input.priceBookItemId != null) {
      const item = await db.getPriceBookItemById(businessId, input.priceBookItemId);
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Price book item not found" });
      if (!item.active) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Price book item ${input.priceBookItemId} ("${item.name}") is inactive`,
        });
      }
      unitPrice = Number(item.unitPrice).toFixed(2);
    }
    const id = await bidTakeoffs.createBidTakeoff({
      businessId,
      opportunityId: input.opportunityId,
      documentId: input.documentId ?? null,
      label: input.label,
      quantity: input.quantity.toFixed(2),
      unit: input.unit,
      priceBookItemId: input.priceBookItemId ?? null,
      unitPrice,
      notes: input.notes ?? null,
    });
    return getTakeoffOrThrow(businessId, id);
  }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        label: z.string().min(1).max(255).optional(),
        quantity: z.number().positive().max(1_000_000).optional(),
        unit: takeoffUnitSchema.optional(),
        priceBookItemId: z.number().int().positive().optional().nullable(),
        unitPrice: z.number().min(0).max(1_000_000).optional().nullable(),
        notes: z.string().max(5000).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getTakeoffOrThrow(businessId, input.id);
      const { id, ...data } = input;
      // A new price-book link re-snapshots the current book price.
      if (data.priceBookItemId != null) {
        const item = await db.getPriceBookItemById(businessId, data.priceBookItemId);
        if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Price book item not found" });
        if (!item.active) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Price book item ${data.priceBookItemId} ("${item.name}") is inactive`,
          });
        }
        data.unitPrice = Number(item.unitPrice);
      } else if (data.priceBookItemId === null) {
        data.unitPrice = null;
      }
      await bidTakeoffs.updateBidTakeoff(businessId, id, {
        ...data,
        quantity: data.quantity != null ? data.quantity.toFixed(2) : undefined,
        unitPrice: data.unitPrice != null ? data.unitPrice.toFixed(2) : data.unitPrice === null ? null : undefined,
      });
      return getTakeoffOrThrow(businessId, id);
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getTakeoffOrThrow(businessId, input.id);
      await bidTakeoffs.deleteBidTakeoff(businessId, input.id);
      return { deleted: true };
    }),

  /** Link to a price-book item — snapshots the CURRENT book unitPrice. */
  linkPriceBook: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), priceBookItemId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getTakeoffOrThrow(businessId, input.id);
      try {
        return await bidTakeoffs.linkTakeoffToPriceBook(businessId, input.id, input.priceBookItemId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("not found")) {
          throw new TRPCError({ code: "NOT_FOUND", message });
        }
        throw new TRPCError({ code: "BAD_REQUEST", message });
      }
    }),

  /** Unlink — snapshot + total cleared, the line becomes unpriced. */
  unlinkPriceBook: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getTakeoffOrThrow(businessId, input.id);
      return bidTakeoffs.unlinkTakeoffFromPriceBook(businessId, input.id);
    }),

  /**
   * HUMAN ACTION: add the takeoff as one line on a DRAFT estimate.
   * Snapshot price when linked, $0 with a note when unpriced — never
   * an invented price. Admin-only (same as measurements.applyToEstimate).
   */
  applyToEstimate: adminProcedure
    .input(z.object({ id: z.number().int().positive(), estimateId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getTakeoffOrThrow(businessId, input.id);
      if (!(await db.getEstimateById(businessId, input.estimateId))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      }
      try {
        return await bidTakeoffs.applyTakeoffToEstimate(businessId, input.id, input.estimateId);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),
});

// ---------- bidChecklist ----------

const checklistItemInputSchema = z.object({
  opportunityId: z.number().int().positive(),
  category: checklistCategorySchema,
  title: z.string().min(1).max(255),
  detail: z.string().max(5000).optional().nullable(),
  dueAt: z.coerce.date().optional().nullable(),
  status: checklistStatusSchema.optional(),
  sourceDocumentId: z.number().int().positive().optional().nullable(),
});

export const bidChecklistRouter = router({
  list: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidForms.getBidChecklistItems(businessId, input.opportunityId);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getChecklistItemOrThrow(ctxBusinessId(ctx), input.id)),

  create: protectedProcedure.input(checklistItemInputSchema).mutation(async ({ ctx, input }) => {
    const businessId = ctxBusinessId(ctx);
    await getOpportunityOrThrow(businessId, input.opportunityId);
    if (input.sourceDocumentId != null) await getDocOrThrow(businessId, input.sourceDocumentId);
    const id = await bidForms.createBidChecklistItem({
      businessId,
      opportunityId: input.opportunityId,
      category: input.category,
      title: input.title,
      detail: input.detail ?? null,
      dueAt: input.dueAt ?? null,
      status: input.status ?? "pending",
      sourceDocumentId: input.sourceDocumentId ?? null,
    });
    return getChecklistItemOrThrow(businessId, id);
  }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        category: checklistCategorySchema.optional(),
        title: z.string().min(1).max(255).optional(),
        detail: z.string().max(5000).optional().nullable(),
        dueAt: z.coerce.date().optional().nullable(),
        status: checklistStatusSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getChecklistItemOrThrow(businessId, input.id);
      const { id, ...data } = input;
      await bidForms.updateBidChecklistItem(businessId, id, data);
      return getChecklistItemOrThrow(businessId, id);
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getChecklistItemOrThrow(businessId, input.id);
      await bidForms.deleteBidChecklistItem(businessId, input.id);
      return { deleted: true };
    }),

  /**
   * Deterministic checklist candidates from a solicitation document.
   * Runs extraction first when needed. Candidates are returned for
   * staff review — nothing is created here.
   */
  generateFromSolicitation: protectedProcedure
    .input(z.object({ documentId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const doc = await getDocOrThrow(businessId, input.documentId);
      if (doc.opportunityId == null) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Bid document is not attached to an opportunity — checklists need one",
        });
      }
      const { text } = await bidDocs.getBidDocumentText(businessId, input.documentId);
      return {
        documentId: input.documentId,
        opportunityId: doc.opportunityId,
        candidates: bidDocs.buildChecklistFromSolicitation(text, doc.opportunityId),
      };
    }),

  /** Confirm generator candidates (or hand-built items) into real rows. */
  confirm: protectedProcedure
    .input(
      z.object({
        opportunityId: z.number().int().positive(),
        items: z
          .array(
            z.object({
              category: checklistCategorySchema,
              title: z.string().min(1).max(255),
              detail: z.string().max(5000).optional().nullable(),
              dueAt: z.coerce.date().optional().nullable(),
              sourceDocumentId: z.number().int().positive().optional().nullable(),
            }),
          )
          .min(1)
          .max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      for (const item of input.items) {
        if (item.sourceDocumentId != null) await getDocOrThrow(businessId, item.sourceDocumentId);
      }
      const ids = await bidForms.confirmChecklistCandidates(businessId, input.opportunityId, input.items);
      const rows = [];
      for (const id of ids) rows.push(await getChecklistItemOrThrow(businessId, id));
      return rows;
    }),
});

// ---------- bidForms ----------

export const bidFormsRouter = router({
  list: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidForms.getBidForms(businessId, input.opportunityId);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getFormOrThrow(ctxBusinessId(ctx), input.id)),

  /**
   * Deterministic fill from the business profile, bid profile and
   * company documents. Returns the (upserted draft) form + the fields
   * left unfilled — unfilled stays empty, never invented.
   */
  fill: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive(), formKey: formKeySchema }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      try {
        return await bidForms.fillFormFromProfile(businessId, input.opportunityId, input.formKey);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        fieldValues: z.record(z.string(), z.unknown()).optional(),
        status: z.enum(BID_FORM_STATUSES).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const current = await getFormOrThrow(businessId, input.id);
      if (current.status === "submitted") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Bid form is already submitted and cannot be edited" });
      }
      if (input.status) {
        const allowed: Record<string, string[]> = {
          draft: ["ready", "submitted"],
          ready: ["submitted"],
        };
        if (!(allowed[current.status] ?? []).includes(input.status)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Cannot move a bid form from "${current.status}" to "${input.status}"`,
          });
        }
      }
      const { id, ...data } = input;
      await bidForms.updateBidForm(businessId, id, {
        ...(data.fieldValues !== undefined ? { fieldValues: data.fieldValues as Record<string, unknown> } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
      });
      return getFormOrThrow(businessId, id);
    }),
});

// ---------- companyDocs ----------

const companyDocMetadataSchema = z.record(z.string(), z.unknown()).optional().nullable();

export const companyDocsRouter = router({
  list: protectedProcedure
    .input(z.object({ kind: z.enum(COMPANY_DOCUMENT_KINDS).optional() }).optional())
    .query(({ ctx, input }) => bidDocs.getCompanyDocuments(ctxBusinessId(ctx), input?.kind)),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getCompanyDocOrThrow(ctxBusinessId(ctx), input.id)),

  create: protectedProcedure
    .input(
      z.object({
        kind: z.enum(COMPANY_DOCUMENT_KINDS),
        title: z.string().min(1).max(255),
        fileName: z.string().min(1).max(255).optional().nullable(),
        expiresAt: z.coerce.date().optional().nullable(),
        metadata: companyDocMetadataSchema,
        /** Optional file (base64) — omit for metadata-only rows. */
        fileBase64: z.string().min(1).optional().nullable(),
        contentType: z.string().min(1).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      let storageKey: string | null = null;
      let storedFileName: string | null = null;
      if (input.fileBase64 != null) {
        if (!input.contentType || !input.fileName) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "fileName and contentType are required when a file is uploaded",
          });
        }
        const bytes = bidDocs.decodeBase64Upload(input.fileBase64, bidDocs.MAX_BID_DOC_BYTES);
        const extension = { "application/pdf": ".pdf", "text/plain": ".txt", "text/markdown": ".md" }[input.contentType];
        if (!extension) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Unsupported document content type "${input.contentType}"`,
          });
        }
        storageKey = await bidDocs.storeBidDocFile(businessId, bytes, extension, "company");
        storedFileName = input.fileName;
      }
      try {
        const id = await bidDocs.createCompanyDocument({
          businessId,
          kind: input.kind,
          title: input.title,
          fileName: storedFileName ?? input.fileName ?? null,
          storageKey,
          expiresAt: input.expiresAt ?? null,
          metadata: input.metadata ?? null,
        });
        return getCompanyDocOrThrow(businessId, id);
      } catch (error) {
        if (storageKey) await bidDocs.deleteBidDocFile(storageKey, businessId);
        throw error;
      }
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        title: z.string().min(1).max(255).optional(),
        expiresAt: z.coerce.date().optional().nullable(),
        metadata: companyDocMetadataSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getCompanyDocOrThrow(businessId, input.id);
      const { id, ...data } = input;
      await bidDocs.updateCompanyDocument(businessId, id, {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.expiresAt !== undefined ? { expiresAt: data.expiresAt } : {}),
        ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
      });
      return getCompanyDocOrThrow(businessId, id);
    }),

  delete: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const doc = await getCompanyDocOrThrow(businessId, input.id);
      await bidDocs.deleteCompanyDocument(businessId, input.id);
      if (doc.storageKey) await bidDocs.deleteBidDocFile(doc.storageKey, businessId);
      return { deleted: true };
    }),
});

// ---------- bidOutreach ----------

export const bidOutreachRouter = router({
  list: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (input?.opportunityId != null) await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidOutreach.getOutreachDrafts(businessId, input?.opportunityId);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getDraftOrThrow(ctxBusinessId(ctx), input.id)),

  /** Build + store a draft outreach (deterministic template, never labelled AI). */
  createDraft: protectedProcedure
    .input(
      z.object({
        opportunityId: z.number().int().positive().optional().nullable(),
        kind: z.enum(OUTREACH_DRAFT_KINDS),
        recipientName: z.string().min(1).max(255).optional().nullable(),
        recipientContact: z.string().min(1).max(320).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (input.opportunityId != null) await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidOutreach.draftOutreach(
        businessId,
        input.opportunityId ?? null,
        input.kind,
        input.recipientName ?? null,
        input.recipientContact ?? null,
        ctx.user.id,
      );
    }),

  /** Owner/admin approval — the only path toward sending. */
  approve: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDraftOrThrow(businessId, input.id);
      try {
        return await bidOutreach.approveOutreach(businessId, input.id);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  decline: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDraftOrThrow(businessId, input.id);
      try {
        return await bidOutreach.declineOutreach(businessId, input.id);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  /**
   * Send an APPROVED draft via the Phase 7 delivery layer (SendGrid /
   * Twilio) — only when that provider is configured. Unconfigured →
   * {sent:false, reason:'not_configured'} and the draft stays
   * 'approved'. Never sends without approval, never sends unconfigured.
   */
  send: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const draft = await getDraftOrThrow(businessId, input.id);
      let result: Awaited<ReturnType<typeof bidOutreach.sendOutreach>>;
      try {
        result = await bidOutreach.sendOutreach(businessId, input.id);
      } catch (error) {
        // e.g. sending a draft that was never approved.
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
      return { draft: await getDraftOrThrow(businessId, input.id), result, statusBeforeSend: draft.status };
    }),
});

// ---------- bidPackets ----------

export const bidPacketsRouter = router({
  get: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      return bidForms.getBidPacketByOpportunity(businessId, input.opportunityId);
    }),

  /**
   * Assemble (or re-assemble) the packet: completeness is computed
   * from the live rows and stored as a snapshot. Status becomes
   * 'assembled' ONLY when nothing is missing — otherwise 'draft'
   * with the missing list. Returns {packet, missing}.
   */
  assemble: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.opportunityId);
      try {
        return await bidForms.assemblePacket(businessId, input.opportunityId);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  /** Generate the packet PDF on demand from the live rows (no stored blob). */
  exportPdf: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const opp = await getOpportunityOrThrow(businessId, input.opportunityId);
      const settings = await db.getBusinessSettings(businessId);
      const checklist = await bidForms.getBidChecklistItems(businessId, input.opportunityId);
      const takeoffs = await bidTakeoffs.getBidTakeoffs(businessId, input.opportunityId);
      const forms = await bidForms.getBidForms(businessId, input.opportunityId);
      const companyDocs = await bidDocs.getCompanyDocuments(businessId);
      const packet = await bidForms.getBidPacketByOpportunity(businessId, input.opportunityId);
      const completeness =
        packet?.completeness ??
        bidForms.computePacketCompleteness({
          bondingRequired: opp.bondingRequired,
          checklist: checklist.map((c) => ({ status: c.status, title: c.title })),
          forms: forms.map((f) => ({ formKey: f.formKey, status: f.status })),
          companyDocKinds: [...new Set(companyDocs.map((d) => d.kind))],
        });
      const pdf = bidForms.generateBidPacketPdf({
        businessName: settings?.businessName ?? null,
        businessAddress: settings?.address ?? null,
        businessPhone: settings?.phone ?? null,
        businessEmail: settings?.email ?? null,
        opportunity: {
          title: opp.title,
          agency: opp.agency,
          location: opp.location,
          bidDueAt: opp.bidDueAt,
          estimatedValue: opp.estimatedValue,
          bondingRequired: opp.bondingRequired,
        },
        completeness,
        checklist: checklist.map((c) => ({
          category: c.category,
          title: c.title,
          status: c.status,
          detail: c.detail,
        })),
        takeoffs: takeoffs.map((t) => ({
          label: t.label,
          quantity: Number(t.quantity),
          unit: t.unit,
          unitPrice: t.unitPrice != null ? Number(t.unitPrice) : null,
          lineTotal: t.lineTotal != null ? Number(t.lineTotal) : null,
        })),
        forms: forms.map((f) => ({ formName: f.formName, status: f.status })),
        companyDocs: companyDocs.map((d) => ({ kind: d.kind, title: d.title, expiresAt: d.expiresAt })),
      });
      return {
        fileName: `bid-packet-${opp.id}.pdf`,
        base64: pdf.toString("base64"),
        packetStatus: packet?.status ?? "draft",
        completeness,
      };
    }),
});
