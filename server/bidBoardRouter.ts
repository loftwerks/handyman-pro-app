/**
 * Phase 10A — bid board routers (backend only; app worker follows).
 *
 * - `bidSources`: per-business bid sources (SAM.gov, state, local, GC,
 *   manual). Admin for create/update/delete; status reports the honest
 *   env truth for sam_gov sources (configured only when SAM_API_KEY
 *   exists; liveVerified only after a real successful pull).
 * - `bidBoard`: opportunities — list (filtered, due-date sorted), get,
 *   manual create (screening applied on create), update (status
 *   transitions incl. 'bid'/'won'/'lost'; pipeline wiring to leads is
 *   10D's job — update returns the opp only), screen (re-run screening
 *   for one opp), pullNow (admin; one source, honest not_configured
 *   when no key), deadlines (due within N days).
 * - `bidProfile`: the business's bidding profile (admin for update).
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
import * as bidBoard from "./bidBoard";
import { BID_OPPORTUNITY_STATUSES, BID_SOURCE_KINDS } from "../drizzle/schema";

async function getSourceOrThrow(businessId: number, id: number) {
  const source = await bidBoard.getBidSourceById(businessId, id);
  if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Bid source not found" });
  return source;
}

async function getOpportunityOrThrow(businessId: number, id: number) {
  const opp = await bidBoard.getBidOpportunityById(businessId, id);
  if (!opp) throw new TRPCError({ code: "NOT_FOUND", message: "Bid opportunity not found" });
  return opp;
}

const bidSourceKindSchema = z.enum(BID_SOURCE_KINDS);
const bidOpportunityStatusSchema = z.enum(BID_OPPORTUNITY_STATUSES);

const opportunityInputSchema = z.object({
  sourceId: z.number().int().positive().optional().nullable(),
  title: z.string().min(1).max(255),
  agency: z.string().min(1).max(255),
  location: z.string().min(1).max(255),
  state: z.string().min(1).max(10),
  serviceArea: z.array(z.string().min(1).max(100)).max(20).optional(),
  description: z.string().max(10000).optional().nullable(),
  naicsCode: z.string().min(1).max(10).optional().nullable(),
  setAside: z.string().min(1).max(255).optional().nullable(),
  primeOrSub: z.enum(["prime", "sub"]).optional(),
  gcName: z.string().min(1).max(255).optional().nullable(),
  bidDueAt: z.coerce.date(),
  postedAt: z.coerce.date().optional().nullable(),
  estimatedValue: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
  bondingRequired: z.boolean().optional(),
  licenseRequired: z.string().min(1).max(255).optional().nullable(),
  url: z.string().url().max(2000).optional().nullable(),
});

const profileInputSchema = z.object({
  licenseTypes: z.array(z.string().min(1).max(100)).max(20),
  bondingCapacity: z.number().int().min(0).max(1_000_000_000).nullable(),
  bondingSingleLimit: z.number().int().min(0).max(1_000_000_000).nullable(),
  serviceStates: z.array(z.string().min(1).max(10)).max(60),
  serviceRadiusMiles: z.number().int().min(0).max(5000).nullable(),
  keywords: z.array(z.string().min(1).max(100)).max(50),
  excludedKeywords: z.array(z.string().min(1).max(100)).max(50),
});

// ---------- bidSources ----------

export const bidSourcesRouter = router({
  list: protectedProcedure.query(({ ctx }) => bidBoard.getBidSources(ctxBusinessId(ctx))),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getSourceOrThrow(ctxBusinessId(ctx), input.id)),

  create: adminProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        kind: bidSourceKindSchema,
        baseUrl: z.string().url().max(2000).optional().nullable(),
        enabled: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const id = await bidBoard.createBidSource({
        businessId,
        name: input.name,
        kind: input.kind,
        baseUrl: input.baseUrl ?? null,
        // Manual sources need no key; a sam_gov source starts honestly
        // unconfigured until SAM_API_KEY exists in server env.
        apiKeyConfigured: input.kind === "manual",
        enabled: input.enabled ?? true,
      });
      return getSourceOrThrow(businessId, id);
    }),

  update: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        name: z.string().min(1).max(255).optional(),
        baseUrl: z.string().url().max(2000).optional().nullable(),
        enabled: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getSourceOrThrow(businessId, input.id);
      const { id, ...data } = input;
      await bidBoard.updateBidSource(businessId, id, data);
      return getSourceOrThrow(businessId, id);
    }),

  delete: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getSourceOrThrow(businessId, input.id);
      await bidBoard.deleteBidSource(businessId, input.id);
      return { deleted: true };
    }),

  /**
   * Per-source status: enabled + the honest SAM.gov state for sam_gov
   * sources (configured from env, liveVerified only after a real
   * successful pull). Never exposes a key — only whether one exists.
   */
  status: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const status = await bidBoard.getBidSourceStatus(businessId, input.id);
      if (!status) throw new TRPCError({ code: "NOT_FOUND", message: "Bid source not found" });
      return status;
    }),
});

// ---------- bidBoard ----------

export const bidBoardRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        status: bidOpportunityStatusSchema.optional(),
        primeOrSub: z.enum(["prime", "sub"]).optional(),
        state: z.string().min(1).max(10).optional(),
        dueBefore: z.coerce.date().optional(),
      }),
    )
    .query(({ ctx, input }) => bidBoard.getBidOpportunities(ctxBusinessId(ctx), input)),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getOpportunityOrThrow(ctxBusinessId(ctx), input.id)),

  /** Manual entry — screening runs on create, same as ingestion. */
  createOpportunity: protectedProcedure
    .input(opportunityInputSchema)
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (input.sourceId != null) {
        await getSourceOrThrow(businessId, input.sourceId);
      }
      const id = await bidBoard.createScreenedOpportunity(businessId, {
        ...input,
        sourceId: input.sourceId ?? null,
        primeOrSub: input.primeOrSub ?? "prime",
        bondingRequired: input.bondingRequired ?? false,
      });
      return getOpportunityOrThrow(businessId, id);
    }),

  /**
   * Status transitions incl. 'bid' / 'won' / 'lost'. Field edits are
   * allowed alongside the transition; screening is NOT re-run here
   * (use `screen` for that) so a pipeline move never flips an opp
   * back to screened_out. Pipeline wiring to leads is 10D's job.
   */
  update: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        status: bidOpportunityStatusSchema.optional(),
        title: z.string().min(1).max(255).optional(),
        agency: z.string().min(1).max(255).optional(),
        location: z.string().min(1).max(255).optional(),
        state: z.string().min(1).max(10).optional(),
        serviceArea: z.array(z.string().min(1).max(100)).max(20).optional(),
        description: z.string().max(10000).optional().nullable(),
        naicsCode: z.string().min(1).max(10).optional().nullable(),
        setAside: z.string().min(1).max(255).optional().nullable(),
        primeOrSub: z.enum(["prime", "sub"]).optional(),
        gcName: z.string().min(1).max(255).optional().nullable(),
        bidDueAt: z.coerce.date().optional(),
        postedAt: z.coerce.date().optional().nullable(),
        estimatedValue: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
        bondingRequired: z.boolean().optional(),
        licenseRequired: z.string().min(1).max(255).optional().nullable(),
        url: z.string().url().max(2000).optional().nullable(),
        screeningNotes: z.string().max(10000).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.id);
      const { id, ...data } = input;
      await bidBoard.updateBidOpportunity(businessId, id, data);
      return getOpportunityOrThrow(businessId, id);
    }),

  /** Re-run screening for one opportunity (screening stages only). */
  screen: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getOpportunityOrThrow(businessId, input.id);
      try {
        return await bidBoard.rescreenBidOpportunity(businessId, input.id);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  /**
   * Admin pull for one source, now. Returns the counts, or the honest
   * not_configured result (status 'skipped' + missingVars) when no
   * SAM_API_KEY exists. Bypasses the per-day dedupe — it is an
   * explicit human action.
   */
  pullNow: adminProcedure
    .input(z.object({ sourceId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getSourceOrThrow(businessId, input.sourceId);
      return bidBoard.pullBidSource(businessId, input.sourceId, { force: true });
    }),

  /** Opportunities with a bid deadline within the next N days (default 7). */
  deadlines: protectedProcedure
    .input(z.object({ days: z.number().int().min(1).max(365).optional() }))
    .query(({ ctx, input }) =>
      bidBoard.getBidDeadlines(ctxBusinessId(ctx), input.days ?? 7),
    ),
});

// ---------- bidProfile ----------

export const bidProfileRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const profile = await bidBoard.getBidProfileRow(businessId);
    return profile ?? null;
  }),

  update: adminProcedure.input(profileInputSchema).mutation(async ({ ctx, input }) => {
    const businessId = ctxBusinessId(ctx);
    await bidBoard.upsertBidProfile(businessId, input);
    return bidBoard.getBidProfileRow(businessId);
  }),
});
