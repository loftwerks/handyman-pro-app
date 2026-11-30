/**
 * Phase 8 — billing + platform admin routers.
 *
 * - `billing.*` (owner/admin of the caller's business): `plans` (list
 *   with limits + current plan), `createCheckoutSession {plan}` (Stripe
 *   Checkout, subscription mode; 14-day trial on the first paid plan),
 *   `cancelSubscription` (cancel at period end — honest), `subscriptionStatus`.
 * - `platform.*` (`platform_admin` only, businessId null): `businesses`
 *   (counts only — NO customer PII: no client names/emails, no job
 *   addresses), `businessSummary {businessId}` (counts + scheduler
 *   last-tick), `setPlan`, `suspendBusiness`, `reactivateBusiness`,
 *   `auditLog` (platform-level events).
 *
 * Platform setPlan is an administrative override: it changes the plan
 * on the business row only and does NOT create or cancel a Stripe
 * subscription. Subscription changes go through billing.* + webhooks.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, platformAdminProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as db from "./db";
import {
  cancelStripeSubscriptionAtPeriodEnd,
  createSubscriptionCheckoutSession,
  subscriptionStatusView,
} from "./billing";
import {
  getAppBaseUrl,
  getStripeClient,
  isStripeConfigured,
  STRIPE_NOT_CONFIGURED_MESSAGE,
} from "./stripe";
import { PLAN_LIST } from "./plans";
import { getSchedulerStatus } from "./recurring-scheduler";

const planSchema = z.enum(["trial", "starter", "pro"]);

export const billingRouter = router({
  /** All plans with limits, plus the caller's current plan/status. */
  plans: adminProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const business = await db.getBusinessById(businessId);
    if (!business)
      throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
    return {
      currentPlan: business.plan,
      status: business.status,
      trialEndsAt: business.trialEndsAt,
      graceEndsAt: business.graceEndsAt,
      plans: PLAN_LIST.map((plan) => ({
        id: plan.id,
        name: plan.name,
        priceUsdPerMonth: plan.priceUsdPerMonth,
        trialDays: plan.trialDays,
        limits: plan.limits,
        description: plan.description,
      })),
    };
  }),

  /** Stripe Checkout session for a subscription (starter/pro only). */
  createCheckoutSession: adminProcedure
    .input(z.object({ plan: z.enum(["starter", "pro"]) }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const business = await db.getBusinessById(businessId);
      if (!business)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Business not found",
        });
      if (!isStripeConfigured()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: STRIPE_NOT_CONFIGURED_MESSAGE,
        });
      }
      const client = getStripeClient();
      if (!client)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: STRIPE_NOT_CONFIGURED_MESSAGE,
        });
      return createSubscriptionCheckoutSession(client, business, input.plan, {
        baseUrl: getAppBaseUrl(),
      });
    }),

  /** Cancel at period end — access continues until the period ends. */
  cancelSubscription: adminProcedure.mutation(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const business = await db.getBusinessById(businessId);
    if (!business)
      throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
    if (!isStripeConfigured()) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: STRIPE_NOT_CONFIGURED_MESSAGE,
      });
    }
    const client = getStripeClient();
    if (!client)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: STRIPE_NOT_CONFIGURED_MESSAGE,
      });
    return cancelStripeSubscriptionAtPeriodEnd(client, business, {
      actorUserId: ctx.user.id,
    });
  }),

  /** Stored billing state + live cancel/period info from Stripe when available. */
  subscriptionStatus: adminProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const business = await db.getBusinessById(businessId);
    if (!business)
      throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
    return subscriptionStatusView(
      isStripeConfigured() ? getStripeClient() : null,
      business,
    );
  }),
});

function platformBusinessRow(
  business: NonNullable<Awaited<ReturnType<typeof db.getBusinessById>>>,
  counts: Awaited<ReturnType<typeof db.getBusinessCounts>>,
) {
  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    plan: business.plan,
    status: business.status,
    trialEndsAt: business.trialEndsAt,
    counts: { users: counts.users, clients: counts.clients, jobs: counts.jobs },
    createdAt: business.createdAt,
  };
}

export const platformRouter = router({
  /** Every business: identity + plan/status + counts only. No customer PII. */
  businesses: platformAdminProcedure.query(async () => {
    const all = await db.getAllBusinesses();
    const rows = [];
    for (const business of all) {
      rows.push(
        platformBusinessRow(business, await db.getBusinessCounts(business.id)),
      );
    }
    return rows;
  }),

  /** Counts + scheduler last-tick for one business (monitoring slice). */
  businessSummary: platformAdminProcedure
    .input(z.object({ businessId: z.number() }))
    .query(async ({ input }) => {
      const business = await db.getBusinessById(input.businessId);
      if (!business)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Business not found",
        });
      const counts = await db.getBusinessCounts(input.businessId);
      return {
        ...platformBusinessRow(business, counts),
        counts: {
          users: counts.users,
          technicians: counts.technicians,
          clients: counts.clients,
          jobs: counts.jobs,
          invoices: counts.invoices,
          estimates: counts.estimates,
          leads: counts.leads,
        },
        graceEndsAt: business.graceEndsAt,
        stripeCustomerId: business.stripeCustomerId,
        stripeSubscriptionId: business.stripeSubscriptionId,
        scheduler: getSchedulerStatus(input.businessId),
      };
    }),

  /** Administrative plan override (row only — no Stripe change). */
  setPlan: platformAdminProcedure
    .input(z.object({ businessId: z.number(), plan: planSchema }))
    .mutation(async ({ ctx, input }) => {
      const business = await db.getBusinessById(input.businessId);
      if (!business)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Business not found",
        });
      const previousPlan = business.plan;
      await db.updateBusiness(input.businessId, { plan: input.plan });
      await db.logAudit({
        businessId: input.businessId,
        actorUserId: ctx.user.id,
        action: "platform.plan.changed",
        entityType: "business",
        entityId: input.businessId,
        details: {
          from: previousPlan,
          to: input.plan,
          note: "administrative override — no Stripe change",
        },
      });
      const updated = await db.getBusinessById(input.businessId);
      return updated
        ? platformBusinessRow(
            updated,
            await db.getBusinessCounts(input.businessId),
          )
        : null;
    }),

  suspendBusiness: platformAdminProcedure
    .input(z.object({ businessId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const business = await db.getBusinessById(input.businessId);
      if (!business)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Business not found",
        });
      await db.updateBusiness(input.businessId, { status: "suspended" });
      await db.logAudit({
        businessId: input.businessId,
        actorUserId: ctx.user.id,
        action: "platform.business.suspended",
        entityType: "business",
        entityId: input.businessId,
        details: { previousStatus: business.status },
      });
      return { id: input.businessId, status: "suspended" as const };
    }),

  reactivateBusiness: platformAdminProcedure
    .input(z.object({ businessId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const business = await db.getBusinessById(input.businessId);
      if (!business)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Business not found",
        });
      // Back to trialing while the trial window is still open, else active.
      const status =
        business.plan === "trial" &&
        business.trialEndsAt &&
        new Date(business.trialEndsAt).getTime() > Date.now()
          ? "trialing"
          : "active";
      await db.updateBusiness(input.businessId, { status, graceEndsAt: null });
      await db.logAudit({
        businessId: input.businessId,
        actorUserId: ctx.user.id,
        action: "platform.business.reactivated",
        entityType: "business",
        entityId: input.businessId,
        details: { previousStatus: business.status, status },
      });
      return { id: input.businessId, status };
    }),

  /** Platform-level audit events (all businesses, newest first). */
  auditLog: platformAdminProcedure
    .input(
      z
        .object({ limit: z.number().int().min(1).max(200).optional() })
        .optional(),
    )
    .query(async ({ input }) => {
      const rows = await db.getPlatformAuditLog(input?.limit ?? 50);
      return rows.map((row) => ({
        id: row.id,
        businessId: row.businessId,
        actorUserId: row.actorUserId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        details: row.details,
        createdAt: row.createdAt,
      }));
    }),
});
