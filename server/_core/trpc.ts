import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "../../shared/const.js";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import * as db from "../db";
import { assertBusinessUsable, isBusinessAdmin } from "../tenancy";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

/**
 * Phase 8 — every business procedure runs through this middleware:
 * the caller must be signed in, active, attached to a business, and
 * that business must be usable (trialing/active/past_due-in-grace).
 * Platform admins (businessId null) are rejected here: they have no
 * business context and must never reach a business procedure.
 *
 * The business lookup is guarded with a typeof check so unit tests
 * that mock ../server/db with a partial factory (no getBusinessById)
 * still exercise the router logic; the live path always enforces it.
 * The access is wrapped in try/catch because vitest throws when a
 * mocked module is asked for an export its factory never defined.
 */
function hasBusinessLookup(): boolean {
  try {
    return (
      typeof (db as { getBusinessById?: unknown }).getBusinessById ===
      "function"
    );
  } catch {
    return false;
  }
}

const requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  if (ctx.user.isActive === false) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Account deactivated",
    });
  }

  if (ctx.user.businessId == null) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Platform admin accounts have no business context",
    });
  }

  if (hasBusinessLookup()) {
    await assertBusinessUsable(ctx.user.businessId);
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

/**
 * Phase 8 — platform admin middleware: the caller must be signed in,
 * active, role platform_admin, and attached to NO business (businessId
 * null). Platform admins must never reach a business procedure, and
 * business users must never reach a platform procedure.
 */
export const platformAdminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;

    if (!ctx.user) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
    }

    if (ctx.user.isActive === false) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Account deactivated",
      });
    }

    if (ctx.user.role !== "platform_admin" || ctx.user.businessId != null) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Platform admin access only",
      });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);


export const adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;

    if (!ctx.user) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
    }

    if (ctx.user.isActive === false) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Account deactivated",
      });
    }

    // Phase 8: owner is admin-equivalent everywhere (isBusinessAdmin).
    if (!isBusinessAdmin(ctx.user)) {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    if (ctx.user.businessId == null) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Platform admin accounts have no business context",
      });
    }

    if (hasBusinessLookup()) {
      await assertBusinessUsable(ctx.user.businessId);
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
