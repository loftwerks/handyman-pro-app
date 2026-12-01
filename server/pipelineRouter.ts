/**
 * Phase 10D — pipeline router (lead → bid → contract → completed).
 *
 * - `forOpportunity {opportunityId}` — get-or-create the lead for one
 *   bid opportunity (never duplicates; the lead carries source "bid"
 *   and stage "bid").
 * - `applyEvent {leadId, event, source}` — apply one pipeline event to
 *   one lead (idempotent; the rule table is server/pipeline.ts).
 *
 * Staff procedures (protectedProcedure). All business-scoped;
 * cross-tenant reads return NOT_FOUND.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as pipeline from "./pipeline";
import * as db from "./db";

const pipelineEventSchema = z.enum([
  "opportunity_tracked",
  "opportunity_won",
  "estimate_approved",
  "job_created",
  "job_completed",
]);

export const pipelineRouter = router({
  /** Get-or-create the bid lead for one opportunity (never duplicates). */
  forOpportunity: protectedProcedure
    .input(z.object({ opportunityId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      try {
        return await pipeline.ensureBidLead(businessId, input.opportunityId);
      } catch (error) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  /** Apply one pipeline event to one lead (idempotent). */
  applyEvent: protectedProcedure
    .input(
      z.object({
        leadId: z.number().int().positive(),
        event: pipelineEventSchema,
        source: z.object({
          kind: z.enum(["opportunity", "estimate", "job"]),
          id: z.number().int().positive(),
        }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const lead = await db.getLeadById(businessId, input.leadId);
      if (!lead) throw new TRPCError({ code: "NOT_FOUND", message: "Lead not found" });
      const result = await pipeline.applyPipelineEvent(businessId, input.leadId, input.event, input.source);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Lead not found" });
      return result;
    }),
});
