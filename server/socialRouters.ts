/**
 * Phase 10D — socialPosts + reviewResponses routers.
 *
 * - `socialPosts`: list/get/draft (from a job)/schedule/approve/decline/
 *   post/pendingCount. Approve/decline/schedule/post are admin-only.
 * - `reviewResponses`: list/get/draft (from a review)/approve/decline/
 *   send. Approve/decline/send are admin-only.
 *
 * Both gates are the 10C hard rule: nothing moves to 'posted'/'sent'
 * without explicit owner/admin approval AND a configured provider —
 * and no provider exists, so post/send always refuse honestly with
 * not_configured and the row stays 'approved'.
 *
 * All business-scoped; cross-tenant reads return NOT_FOUND.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as db from "./db";
import * as socialPosts from "./socialPosts";
import * as reviewResponses from "./reviewResponses";
import { SOCIAL_POST_PLATFORMS, SOCIAL_POST_STATUSES, REVIEW_RESPONSE_STATUSES } from "../drizzle/schema";

async function getPostOrThrow(businessId: number, id: number) {
  const post = await db.getSocialPostById(businessId, id);
  if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Social post not found" });
  return post;
}

async function getResponseOrThrow(businessId: number, id: number) {
  const response = await db.getReviewResponseById(businessId, id);
  if (!response) throw new TRPCError({ code: "NOT_FOUND", message: "Review response not found" });
  return response;
}

const platformSchema = z.enum(SOCIAL_POST_PLATFORMS);

export const socialPostsRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          jobId: z.number().int().positive().optional(),
          status: z.enum(SOCIAL_POST_STATUSES).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => db.getSocialPosts(ctxBusinessId(ctx), input)),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getPostOrThrow(ctxBusinessId(ctx), input.id)),

  /** Draft a post from a real job + its real photos (deterministic, never labelled AI). */
  draft: protectedProcedure
    .input(
      z.object({
        jobId: z.number().int().positive(),
        platforms: z.array(platformSchema).min(1).max(2).default(["facebook"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      try {
        return await socialPosts.draftSocialPost(businessId, input.jobId, input.platforms);
      } catch (error) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  /** Schedule a draft for a future time (admin). Only from 'draft'. */
  schedule: adminProcedure
    .input(z.object({ id: z.number().int().positive(), scheduledFor: z.coerce.date() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getPostOrThrow(businessId, input.id);
      try {
        return await socialPosts.scheduleSocialPost(businessId, input.id, input.scheduledFor);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Approve a draft / scheduled post (admin). */
  approve: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getPostOrThrow(businessId, input.id);
      try {
        return await socialPosts.approveSocialPost(businessId, input.id, ctx.user.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Decline a draft / scheduled / approved post (admin). */
  decline: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getPostOrThrow(businessId, input.id);
      try {
        return await socialPosts.declineSocialPost(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Post an approved post (admin). Honest not_configured refusal while no provider exists. */
  post: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getPostOrThrow(businessId, input.id);
      try {
        return await socialPosts.postSocialPost(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Scheduled posts awaiting the owner. */
  pendingCount: protectedProcedure.query(({ ctx }) => db.countPendingSocialPosts(ctxBusinessId(ctx))),
});

export const reviewResponsesRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          reviewId: z.number().int().positive().optional(),
          status: z.enum(REVIEW_RESPONSE_STATUSES).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => db.getReviewResponses(ctxBusinessId(ctx), input)),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getResponseOrThrow(ctxBusinessId(ctx), input.id)),

  /** Draft a reply for one review (deterministic, never labelled AI). Idempotent per review. */
  draft: protectedProcedure
    .input(z.object({ reviewId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      try {
        return await reviewResponses.draftReviewResponse(businessId, input.reviewId);
      } catch (error) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  /** Approve a draft response (admin). */
  approve: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getResponseOrThrow(businessId, input.id);
      try {
        return await reviewResponses.approveReviewResponse(businessId, input.id, ctx.user.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Decline a draft / approved response (admin). */
  decline: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getResponseOrThrow(businessId, input.id);
      try {
        return await reviewResponses.declineReviewResponse(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),

  /** Send an approved response via Google Business (admin). Honest not_configured refusal while unconfigured. */
  send: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getResponseOrThrow(businessId, input.id);
      try {
        return await reviewResponses.sendReviewResponse(businessId, input.id);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
      }
    }),
});
