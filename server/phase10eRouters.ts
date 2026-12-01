/**
 * Phase 10E — routers: jobDocuments, documentTemplates, jobFolders,
 * nightlyDigest.
 *
 * Approval gate (same hard rule as 10C/10D): approve / decline /
 * void / send / sign are admin-only, and send only works from
 * 'approved' via a configured provider — unconfigured it refuses
 * honestly with not_configured and the row stays 'approved'.
 * 'signed' is a staff-recorded state (no e-signature provider).
 *
 * All business-scoped; cross-tenant reads return NOT_FOUND.
 * Documents are DB-only (content JSON); exportPdf renders the PDF
 * on demand — no /api/job-docs serve route exists (unlike 10B's
 * uploaded files, there are no file bytes to serve).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as db from "./db";
import * as jobDocuments from "./jobDocuments";
import * as jobFolders from "./jobFolders";
import * as nightlyDigest from "./nightlyDigest";
import { JOB_DOCUMENT_KINDS, JOB_DOCUMENT_STATUSES } from "../drizzle/schema";

async function getDocOrThrow(businessId: number, id: number) {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Job document not found" });
  return doc;
}

async function getTemplateOrThrow(businessId: number, id: number) {
  const template = await db.getDocumentTemplateById(businessId, id);
  if (!template) throw new TRPCError({ code: "NOT_FOUND", message: "Document template not found" });
  return template;
}

const kindSchema = z.enum(JOB_DOCUMENT_KINDS);
const statusSchema = z.enum(JOB_DOCUMENT_STATUSES);

const changeLineSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().min(0).nullable(),
});

const materialLineSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().positive(),
  priceBookItemId: z.number().int().positive().nullable().optional(),
  unitPrice: z.number().min(0).nullable().optional(),
});

export const jobDocumentsRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          jobId: z.number().int().positive().optional(),
          kind: kindSchema.optional(),
          status: statusSchema.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => db.getJobDocuments(ctxBusinessId(ctx), input)),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getDocOrThrow(ctxBusinessId(ctx), input.id)),

  /**
   * Generate a draft document from real job data (deterministic,
   * never labelled AI). A contract refuses (BAD_REQUEST, missing
   * fields named) without client name, job address and scope lines.
   */
  generate: protectedProcedure
    .input(
      z.object({
        jobId: z.number().int().positive(),
        kind: kindSchema,
        estimateId: z.number().int().positive().nullable().optional(),
        changes: z.array(changeLineSchema).optional(),
        lines: z.array(materialLineSchema).optional(),
        reason: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      try {
        return await jobDocuments.generateJobDocument(
          businessId,
          {
            jobId: input.jobId,
            kind: input.kind,
            estimateId: input.estimateId ?? null,
            changes: input.changes ?? null,
            lines: input.lines ?? null,
            reason: input.reason ?? null,
          },
          ctx.user.id,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("not found")) {
          throw new TRPCError({ code: "NOT_FOUND", message });
        }
        throw new TRPCError({ code: "BAD_REQUEST", message });
      }
    }),

  /** Approve a draft (admin). */
  approve: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDocOrThrow(businessId, input.id);
      try {
        return await jobDocuments.approveJobDocument(businessId, input.id, ctx.user.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Decline a draft → void (admin). The pre-approval rejection. */
  decline: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDocOrThrow(businessId, input.id);
      try {
        return await jobDocuments.declineJobDocument(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Void a draft or approved document (admin). */
  void: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDocOrThrow(businessId, input.id);
      try {
        return await jobDocuments.voidJobDocument(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /**
   * Send an approved document by email (admin). Honest
   * not_configured refusal while SendGrid is unconfigured — the row
   * stays 'approved'. Nothing is sent without approval + credentials.
   */
  send: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDocOrThrow(businessId, input.id);
      try {
        return await jobDocuments.sendJobDocument(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /**
   * Record a signature on a sent document (admin). STAFF-RECORDED
   * only — no e-signature provider exists.
   */
  sign: adminProcedure
    .input(z.object({ id: z.number().int().positive(), signerName: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getDocOrThrow(businessId, input.id);
      try {
        return await jobDocuments.signJobDocument(businessId, input.id, input.signerName);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Render the stored document as a real PDF (base64, Phase 2 pattern). */
  exportPdf: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const doc = await getDocOrThrow(businessId, input.id);
      const pdf = await jobDocuments.exportJobDocumentPdf(businessId, input.id);
      return {
        fileName: `${doc.title.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`,
        contentType: "application/pdf",
        base64: pdf.toString("base64"),
      };
    }),
});

export const documentTemplatesRouter = router({
  list: protectedProcedure
    .input(z.object({ kind: kindSchema.optional() }).optional())
    .query(({ ctx, input }) => db.getDocumentTemplates(ctxBusinessId(ctx), input?.kind)),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getTemplateOrThrow(ctxBusinessId(ctx), input.id)),

  create: adminProcedure
    .input(
      z.object({
        kind: kindSchema,
        name: z.string().min(1),
        bodyTemplate: z.string().min(1),
        isDefault: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const id = await db.createDocumentTemplate({
        businessId,
        kind: input.kind,
        name: input.name,
        bodyTemplate: input.bodyTemplate,
        isDefault: input.isDefault ?? false,
      });
      return db.getDocumentTemplateById(businessId, id);
    }),

  update: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        name: z.string().min(1).optional(),
        bodyTemplate: z.string().min(1).optional(),
        isDefault: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getTemplateOrThrow(businessId, input.id);
      return db.updateDocumentTemplate(businessId, input.id, {
        name: input.name,
        bodyTemplate: input.bodyTemplate,
        isDefault: input.isDefault,
      });
    }),
});

export const jobFoldersRouter = router({
  /** One read-model view per job (aggregation, no new storage). */
  get: protectedProcedure
    .input(z.object({ jobId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      try {
        return await jobFolders.getJobFolder(businessId, input.jobId);
      } catch (error) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),
});

export const nightlyDigestRouter = router({
  /**
   * Generate (or return the stored) digest for a business + date.
   * Idempotent per business+date unless force:true (regenerates and
   * replaces). Admin-only — the digest is the owner's nightly summary.
   */
  generate: adminProcedure
    .input(
      z.object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
          .optional(),
        force: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const settings = await db.getBusinessSettings(businessId);
      const date = input.date ?? nightlyDigest.todayKeyInZone(settings?.timezone ?? "America/New_York");
      try {
        return await nightlyDigest.generateNightlyDigest(businessId, date, {
          force: input.force ?? false,
          generatedByUserId: ctx.user.id,
        });
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Latest stored digest (or the digest for one date), or null. */
  latest: protectedProcedure
    .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (input?.date) {
        const row = await db.getNightlyDigestByDate(businessId, input.date);
        return row?.digest ?? null;
      }
      return nightlyDigest.getLatestDigest(businessId);
    }),
});
