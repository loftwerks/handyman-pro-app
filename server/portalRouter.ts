import { randomBytes } from "node:crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { parse as parseCookieHeader } from "cookie";
import { publicProcedure, adminProcedure, router } from "./_core/trpc";
import { getSessionCookieOptions } from "./_core/cookies";
import { signPortalToken, verifyPortalToken } from "./_core/portalAuth";
import { hashPassword, verifyPassword } from "./_core/passwords";
import type { TrpcContext } from "./_core/context";
import type { Client } from "../drizzle/schema";
import * as db from "./db";
import * as portalDb from "./portalDb";

/**
 * Customer-portal router (Phase 0).
 *
 * Portal auth is separate from staff auth: a portal JWT (purpose "portal",
 * subject = clientId, 30-day expiry) is required for every portal
 * procedure except login / password reset. Staff session tokens do NOT
 * grant portal access (they fail portal verification: no purpose claim),
 * and portal tokens do NOT grant staff access (staff procedures require
 * ctx.user, which portal tokens never produce).
 *
 * No email provider exists in this phase, so password-reset links are
 * logged to the server console AND kept in an in-memory map exposed via
 * the admin-only listResetRequests procedure, so the business owner can
 * hand the link to the client. Phase 2/7 must replace this with real
 * email delivery (and then the in-memory map goes away).
 */

export const PORTAL_COOKIE_NAME = "portal_session";
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

/** Dev-only handoff store: accountId -> raw reset token (never persisted). */
const pendingResetTokens = new Map<number, string>();

function buildResetLink(token: string): string {
  return `/portal/reset?token=${token}`;
}

export type PortalClient = { clientId: number; accountId: number; client: Client };

type PortalContext = TrpcContext & { portalClient: PortalClient };

function extractPortalToken(ctx: TrpcContext): string | null {
  const headers = (ctx.req as { headers?: Record<string, unknown> } | undefined)?.headers;
  if (!headers) return null;

  const authHeader = headers.authorization ?? headers.Authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim();
  }

  const portalHeader = headers["x-portal-token"];
  if (typeof portalHeader === "string" && portalHeader.length > 0) return portalHeader;

  const cookieHeader = headers.cookie;
  if (typeof cookieHeader === "string") {
    const cookies = parseCookieHeader(cookieHeader);
    const fromCookie = cookies[PORTAL_COOKIE_NAME];
    if (fromCookie) return fromCookie;
  }

  return null;
}

export const portalProcedure = publicProcedure.use(async (opts) => {
  const { ctx, next } = opts;
  const token = extractPortalToken(ctx);
  const clientId = await verifyPortalToken(token);
  if (clientId === null) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Portal sign-in required" });
  }
  const account = await portalDb.getPortalAccountByClientId(clientId);
  const client = await db.getClientById(clientId);
  if (!account || !client) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Portal sign-in required" });
  }
  return next({
    ctx: { ...ctx, portalClient: { clientId, accountId: account.id, client } } as PortalContext,
  });
});

function forbidden(): never {
  throw new TRPCError({ code: "FORBIDDEN", message: "You can only access your own records" });
}

export const portalRouter = router({
  login: publicProcedure
    .input(z.object({ email: z.string().email(), password: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const account = await portalDb.getPortalAccountByEmail(input.email);
      // Generic failure either way: never reveal whether the email has an account.
      const valid = account ? await verifyPassword(input.password, account.passwordHash) : false;
      if (!account || !valid) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid email or password" });
      }
      const client = await db.getClientById(account.clientId);
      if (!client) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid email or password" });
      }
      const token = await signPortalToken(account.clientId);
      const res = ctx.res as unknown as { cookie?: (name: string, value: string, opts: Record<string, unknown>) => void };
      if (typeof res?.cookie === "function") {
        const cookieOptions = getSessionCookieOptions(ctx.req);
        res.cookie(PORTAL_COOKIE_NAME, token, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 });
      }
      return {
        token,
        client: { id: client.id, name: client.name, email: client.email },
      } as const;
    }),

  me: portalProcedure.query(({ ctx }) => (ctx as PortalContext).portalClient.client),

  myRequests: portalProcedure.query(({ ctx }) =>
    db.getServiceRequests({ clientId: (ctx as PortalContext).portalClient.clientId }),
  ),

  myRequest: portalProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const request = await db.getServiceRequestById(input.id);
    if (!request) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Request not found" });
    }
    if (request.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
    return request;
  }),

  myInvoices: portalProcedure.query(({ ctx }) =>
    db.getInvoices({ clientId: (ctx as PortalContext).portalClient.clientId }),
  ),

  myInvoice: portalProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const invoice = await db.getInvoiceById(input.id);
    if (!invoice) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
    }
    if (invoice.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
    return invoice;
  }),

  createRequest: portalProcedure
    .input(
      z.object({
        title: z.string().min(1).max(255),
        description: z.string().optional().nullable(),
        priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
        categoryId: z.number().optional().nullable(),
        scheduledDate: z.string().optional().nullable(),
        scheduledStartTime: z.string().optional().nullable(),
        address: z.string().optional().nullable(),
        notes: z.string().optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => {
      // clientId is forced to the caller's own id — a portal caller can
      // never create a request for another client.
      const data = {
        ...input,
        clientId: (ctx as PortalContext).portalClient.clientId,
        scheduledDate: input.scheduledDate ? new Date(input.scheduledDate) : null,
      };
      return db.createServiceRequest(data);
    }),

  requestReset: publicProcedure.input(z.object({ email: z.string().email() })).mutation(async ({ input }) => {
    // Always succeeds with the same response: never reveal whether the
    // email has a portal account.
    const account = await portalDb.getPortalAccountByEmail(input.email);
    if (account) {
      const token = randomBytes(32).toString("hex");
      const tokenHash = await hashPassword(token);
      const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await portalDb.setResetToken(account.id, tokenHash, expiresAt);
      const resetLink = buildResetLink(token);
      pendingResetTokens.set(account.id, token);
      // No email provider exists (Phase 0): log the link and expose it to
      // the admin via listResetRequests so the owner can hand it over.
      console.log(
        `[Portal] Password reset requested for ${input.email}. Reset link (expires in 1 hour): ${resetLink}`,
      );
    }
    return { success: true } as const;
  }),

  resetPassword: publicProcedure
    .input(z.object({ token: z.string().min(1), newPassword: z.string().min(8) }))
    .mutation(async ({ input }) => {
      const account = await portalDb.verifyResetToken(input.token);
      if (!account) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid or expired reset link" });
      }
      const passwordHash = await hashPassword(input.newPassword);
      await portalDb.updatePortalPassword(account.id, passwordHash);
      pendingResetTokens.delete(account.id);
      return { success: true } as const;
    }),

  listResetRequests: adminProcedure.query(async () => {
    const accounts = await portalDb.listPendingResetAccounts();
    return accounts.map((account) => ({
      accountId: account.id,
      clientId: account.clientId,
      email: account.email,
      resetExpiresAt: account.resetExpiresAt,
      resetLink: pendingResetTokens.has(account.id)
        ? buildResetLink(pendingResetTokens.get(account.id) as string)
        : null,
    }));
  }),
});
