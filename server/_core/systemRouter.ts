import { z } from "zod";
import { notifyOwner } from "./notification";
import { getSchedulerStatus, runSchedulerTick } from "../recurring-scheduler";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./trpc";
import { ctxBusinessId } from "../tenancy";

export const systemRouter = router({
  health: publicProcedure
    .input(
      z.object({
        timestamp: z.number().min(0, "timestamp cannot be negative"),
      }),
    )
    .query(() => ({
      ok: true,
    })),

  notifyOwner: adminProcedure
    .input(
      z.object({
        title: z.string().min(1, "title is required"),
        content: z.string().min(1, "content is required"),
      }),
    )
    .mutation(async ({ input }) => {
      const delivered = await notifyOwner(input);
      return {
        success: delivered,
      } as const;
    }),

  // Last scheduler tick status (recurring generation + appointment
  // reminders). A null lastRunAt or a stale lastRunAt / non-null lastError
  // means the scheduler has not run or has failed — surfaced on the dashboard.
  // Per-business view: a business admin only ever sees their own slice.
  schedulerStatus: protectedProcedure.query(({ ctx }) => getSchedulerStatus(ctxBusinessId(ctx))),

  // Manually trigger a scheduler tick now (admin only). Returns the
  // updated last-run status.
  // Runs the tick for every usable business, but returns only the
  // caller's own slice (the aggregate would leak other tenants' counts).
  runSchedulerNow: adminProcedure.mutation(async ({ ctx }) => {
    await runSchedulerTick();
    return getSchedulerStatus(ctxBusinessId(ctx));
  }),
});
