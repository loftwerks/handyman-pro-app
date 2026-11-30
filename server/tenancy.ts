/**
 * Phase 8 — tenancy helpers (shared by the tRPC middleware, routers,
 * portal, scheduler and integrations).
 *
 * - `isBusinessAdmin(user)`: owner OR admin. Office/tech/user roles are
 *   staff but never admin. platform_admin is NOT a business admin.
 * - `ctxBusinessId(ctx)`: the caller's business id; throws UNAUTHORIZED
 *   when null (platform admins have no business context and must never
 *   reach a business procedure).
 * - `assertBusinessUsable(businessId)`: loads the business and throws
 *   FORBIDDEN naming the status when it is suspended/cancelled or
 *   past-due past its grace window. Trial expiry never silently locks
 *   a business out — the billing worker flips it to past_due + grace.
 */
import { TRPCError } from "@trpc/server";
import type { User } from "../../drizzle/schema";
import * as db from "./db";

export function isBusinessAdmin(user: Pick<User, "role"> | null | undefined): boolean {
  return user?.role === "admin" || user?.role === "owner";
}

export function ctxBusinessId(ctx: { user: User | null }): number {
  const businessId = ctx.user?.businessId;
  if (businessId == null) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "No business context — platform admin accounts cannot call business procedures",
    });
  }
  return businessId;
}

/**
 * Enforce the business access rule for one business id. Loads the
 * business (one extra query per call — acceptable for a dev SaaS) and
 * rejects suspended/cancelled/past-due-past-grace with a FORBIDDEN that
 * names the status. Returns the loaded business for callers that need it.
 */
export async function assertBusinessUsable(businessId: number) {
  const business = await db.getBusinessById(businessId);
  if (!business) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Business not found" });
  }
  if (!db.isBusinessUsable(business)) {
    const detail =
      business.status === "past_due"
        ? "past due and past its grace period"
        : business.status;
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Billing suspended: this business is ${detail}. Contact support to restore access.`,
    });
  }
  return business;
}
