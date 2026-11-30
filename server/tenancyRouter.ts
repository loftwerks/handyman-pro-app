/**
 * Phase 8 — tenancy, businesses, team routers.
 *
 * - `tenancy.signup` (public, per-IP rate-limited 5/hour): creates a
 *   business (trialing 14d) + owner user (role owner) + businessSettings
 *   defaults + the 6 default service categories; returns {business, token}.
 * - `tenancy.acceptInvite` (public): accepts a team invitation by token.
 * - `businesses.profile` (get/update) + `businesses.updateProfile` (alias)
 *   + `businesses.onboarding` (checklist from real data).
 * - `team.list / team.invite / team.updateRole / team.deactivate /
 *   team.reactivate / team.auditLog` (owner/admin; last-owner guard).
 *
 * team.invite returns the invite link ONCE to the inviter (no email
 * provider exists — same honest one-time pattern as Phase 5 lead-convert
 * passwords). All team/signup actions are audit-logged.
 */
import { randomBytes } from "node:crypto";
import type { Request } from "express";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, publicProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import { hashPassword } from "./_core/passwords";
import { sdk } from "./_core/sdk";
import { getSessionCookieOptions } from "./_core/cookies";
import { COOKIE_NAME, ONE_YEAR_MS } from "../shared/const.js";
import * as db from "./db";
import { getStripeClient, isStripeConfigured } from "./stripe";
import type { Business, User } from "../drizzle/schema";

const SIGNUP_RATE_LIMIT_MAX = 5;
const SIGNUP_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const signupsByIp = new Map<string, number[]>();

export function __resetTenancyRateLimits(): void {
  signupsByIp.clear();
}

function getRequestIp(ctx: { req?: unknown }): string {
  const req = ctx.req as { ip?: unknown; headers?: Record<string, unknown> } | undefined;
  if (typeof req?.ip === "string" && req.ip) return req.ip;
  const forwarded = req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function checkSignupRateLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (signupsByIp.get(ip) ?? []).filter((t) => now - t < SIGNUP_RATE_LIMIT_WINDOW_MS);
  if (recent.length >= SIGNUP_RATE_LIMIT_MAX) {
    signupsByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  signupsByIp.set(ip, recent);
  return true;
}

const DEFAULT_CATEGORIES = [
  { name: "Plumbing", description: "Leaks, fixtures, drains and water heaters", icon: "wrench", color: "#2563EB" },
  { name: "Electrical", description: "Panels, outlets, lighting and wiring", icon: "zap", color: "#F59E0B" },
  { name: "Carpentry", description: "Decks, trim, doors and wood repair", icon: "hammer", color: "#92400E" },
  { name: "Painting", description: "Interior and exterior painting", icon: "paintbrush", color: "#7C3AED" },
  { name: "Drywall", description: "Drywall repair, patching and finishing", icon: "layers", color: "#64748B" },
  { name: "General Repairs", description: "Yard work, handyman jobs and odd repairs", icon: "tool", color: "#059669" },
];

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
  return slug || "business";
}

function assertValidTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Invalid timezone "${timezone}"` });
  }
}

function publicBusiness(business: Business) {
  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    logo: business.logo,
    timezone: business.timezone,
    plan: business.plan,
    status: business.status,
    trialEndsAt: business.trialEndsAt,
    graceEndsAt: business.graceEndsAt,
  };
}

function publicUser(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

async function logOwnerIn(ctx: { req?: Request; res?: unknown }, openId: string, name: string): Promise<string> {
  const token = await sdk.createSessionToken(openId, { name });
  const res = ctx.res as unknown as { cookie?: (name: string, value: string, opts: Record<string, unknown>) => void };
  if (typeof res?.cookie === "function" && ctx.req) {
    const cookieOptions = getSessionCookieOptions(ctx.req);
    res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: ONE_YEAR_MS });
  }
  return token;
}

const staffRoleSchema = z.enum(["owner", "admin", "office", "technician"]);

export const tenancyRouter = router({
  signup: publicProcedure
    .input(
      z.object({
        businessName: z.string().trim().min(1).max(255),
        ownerName: z.string().trim().min(1).max(255),
        ownerEmail: z.string().trim().email().max(320),
        password: z.string().min(8).max(255),
        timezone: z.string().max(50).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!checkSignupRateLimit(getRequestIp(ctx))) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many signups from this address. Please try again later.",
        });
      }
      const timezone = input.timezone ?? "America/New_York";
      assertValidTimezone(timezone);
      // Staff emails are globally unique (users_email_unique): one email
      // can only ever own one staff account, in one business.
      const existing = await db.getUserByEmail(input.ownerEmail);
      if (existing) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "An account with this email already exists" });
      }
      let slug = slugify(input.businessName);
      let suffix = 2;
      while (await db.getBusinessBySlug(slug)) {
        slug = `${slugify(input.businessName)}-${suffix}`;
        suffix += 1;
      }
      const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
      const businessId = await db.createBusiness({
        name: input.businessName,
        slug,
        timezone,
        plan: "trial",
        status: "trialing",
        trialEndsAt,
      });
      const openId = `pw-${randomBytes(16).toString("hex")}`;
      const ownerId = await db.createStaffUser({
        businessId,
        openId,
        name: input.ownerName,
        email: input.ownerEmail,
        role: "owner",
        passwordHash: await hashPassword(input.password),
        loginMethod: "password",
        isActive: true,
      });
      await db.upsertBusinessSettings(businessId, {
        businessName: input.businessName,
        timezone,
        email: input.ownerEmail,
      });
      for (const category of DEFAULT_CATEGORIES) {
        await db.createServiceCategory({ businessId, ...category, isActive: true });
      }
      await db.logAudit({
        businessId,
        actorUserId: ownerId,
        action: "business.signup",
        entityType: "business",
        entityId: businessId,
        details: { businessName: input.businessName, ownerEmail: input.ownerEmail },
      });
      const business = await db.getBusinessById(businessId);
      if (!business) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not load the new business" });
      const token = await logOwnerIn(ctx, openId, input.ownerName);
      return { business: publicBusiness(business), token };
    }),

  acceptInvite: publicProcedure
    .input(
      z.object({
        token: z.string().min(1),
        name: z.string().trim().min(1).max(255),
        password: z.string().min(8).max(255),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Generic failure: never reveal whether the token exists.
      const invitation = await db.findInvitationByToken(input.token);
      if (!invitation) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid or expired invitation" });
      }
      const existing = await db.getUserByEmail(invitation.email);
      if (existing) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "An account with this email already exists" });
      }
      const openId = `pw-${randomBytes(16).toString("hex")}`;
      const userId = await db.createStaffUser({
        businessId: invitation.businessId,
        openId,
        name: input.name,
        email: invitation.email,
        role: invitation.role,
        passwordHash: await hashPassword(input.password),
        loginMethod: "password",
        isActive: true,
      });
      await db.markInvitationAccepted(invitation.id);
      await db.logAudit({
        businessId: invitation.businessId,
        actorUserId: userId,
        action: "team.invite.accepted",
        entityType: "invitation",
        entityId: invitation.id,
        details: { email: invitation.email, role: invitation.role },
      });
      const business = await db.getBusinessById(invitation.businessId);
      if (!business) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not load the business" });
      const token = await logOwnerIn(ctx, openId, input.name);
      return { business: publicBusiness(business), token };
    }),
});

const profileInput = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  logo: z.string().max(2000).nullable().optional(),
  timezone: z.string().max(50).optional(),
  phone: z.string().max(20).nullable().optional(),
  email: z.string().email().max(320).nullable().optional(),
  address: z.string().max(1000).nullable().optional(),
});

async function readProfile(businessId: number) {
  const business = await db.getBusinessById(businessId);
  if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
  const settings = await db.getBusinessSettings(businessId);
  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    logo: business.logo ?? settings?.logo ?? null,
    timezone: business.timezone,
    plan: business.plan,
    status: business.status,
    trialEndsAt: business.trialEndsAt,
    graceEndsAt: business.graceEndsAt,
    phone: settings?.phone ?? null,
    email: settings?.email ?? null,
    address: settings?.address ?? null,
  };
}

async function profileHandler(ctx: { user: User }, input: z.infer<typeof profileInput>) {
  const businessId = ctxBusinessId(ctx);
  if (input.timezone !== undefined) assertValidTimezone(input.timezone);
  const businessPatch: Partial<{ name: string; logo: string | null; timezone: string }> = {};
  const settingsPatch: Partial<{ businessName: string; logo: string | null; timezone: string; phone: string | null; email: string | null; address: string | null }> = {};
  if (input.name !== undefined) {
    businessPatch.name = input.name;
    settingsPatch.businessName = input.name;
  }
  if (input.logo !== undefined) {
    businessPatch.logo = input.logo;
    settingsPatch.logo = input.logo;
  }
  if (input.timezone !== undefined) {
    businessPatch.timezone = input.timezone;
    settingsPatch.timezone = input.timezone;
  }
  if (input.phone !== undefined) settingsPatch.phone = input.phone;
  if (input.email !== undefined) settingsPatch.email = input.email;
  if (input.address !== undefined) settingsPatch.address = input.address;
  if (Object.keys(businessPatch).length > 0) await db.updateBusiness(businessId, businessPatch);
  if (Object.keys(settingsPatch).length > 0) await db.upsertBusinessSettings(businessId, settingsPatch);
  return readProfile(businessId);
}

export const businessesRouter = router({
  // Get when called with {} (or no fields); update when fields are given.
  // updateProfile below is the same handler under the explicit name.
  profile: adminProcedure.input(profileInput).mutation(async ({ ctx, input }) => profileHandler(ctx, input)),
  updateProfile: adminProcedure.input(profileInput).mutation(async ({ ctx, input }) => profileHandler(ctx, input)),

  /**
   * Phase 8 — tenant export (owner only). JSON bundle of every row the
   * business owns; password hashes and reset tokens are stripped (see
   * db.exportBusinessData). Audit-logged.
   */
  exportData: adminProcedure.mutation(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    if (ctx.user.role !== "owner") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Only the business owner can export tenant data",
      });
    }
    const business = await db.getBusinessById(businessId);
    if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
    const tables = await db.exportBusinessData(businessId);
    await db.logAudit({
      businessId,
      actorUserId: ctx.user.id,
      action: "business.exported",
      entityType: "business",
      entityId: businessId,
      details: { slug: business.slug },
    });
    return {
      business: { id: business.id, name: business.name, slug: business.slug, plan: business.plan },
      exportedAt: new Date(),
      tables,
    };
  }),

  /**
   * Phase 8 — tenant delete (owner only). Cancels the Stripe
   * subscription immediately, then deletes all business rows
   * transactionally (FK order, db.deleteTenantData). The audit entry is
   * written AFTER the delete (a row written inside the transaction
   * would be deleted with the rest) and survives as an orphan row
   * referencing the deleted business id. Platform admins may
   * suspend/reactivate but NOT delete tenant data.
   */
  deleteTenant: adminProcedure
    .input(z.object({ confirmSlug: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      if (ctx.user.role !== "owner") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only the business owner can delete the business",
        });
      }
      const business = await db.getBusinessById(businessId);
      if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
      if (input.confirmSlug !== business.slug) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `confirmSlug does not match this business slug ("${business.slug}") — tenant not deleted`,
        });
      }
      // Cancel billing first: never delete data while Stripe keeps charging.
      let stripeCancelled = false;
      if (business.stripeSubscriptionId) {
        if (!isStripeConfigured()) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "This business has a Stripe subscription but Stripe is not configured on this server — refusing to delete while billing may continue. Configure Stripe or cancel the subscription in the Stripe dashboard first.",
          });
        }
        const client = getStripeClient();
        if (!client) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Stripe is not configured on this server." });
        }
        const sub = await client.subscriptions.retrieve(business.stripeSubscriptionId);
        if (sub.status !== "canceled") {
          await client.subscriptions.cancel(sub.id);
        }
        stripeCancelled = true;
      }
      await db.deleteTenantData(businessId);
      await db.logAudit({
        businessId,
        actorUserId: ctx.user.id,
        action: "business.deleted",
        entityType: "business",
        entityId: businessId,
        details: { slug: business.slug, name: business.name, stripeCancelled },
      });
      return { deleted: true, slug: business.slug, stripeCancelled };
    }),

  onboarding: adminProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const [settings, categories, priceBook, users, invitations, clients, jobs, hasBooking] = await Promise.all([
      db.getBusinessSettings(businessId),
      db.getServiceCategories(businessId),
      db.getPriceBookItems(businessId, { activeOnly: true }),
      db.getBusinessUsers(businessId),
      db.getInvitationsForBusiness(businessId),
      db.getClients(businessId),
      db.getServiceRequests(businessId),
      // A public booking creates only a Lead (source "booking"), never a
      // serviceRequest — a booking-source lead IS a first booking.
      db.hasBookingLead(businessId),
    ]);
    const checklist = {
      profile: Boolean(settings?.businessName) && Boolean(settings?.phone || settings?.email || settings?.address),
      categories: categories.some((c) => c.isActive),
      priceBook: priceBook.length > 0,
      teamInvited: invitations.length > 0 || users.length > 1,
      firstClient: clients.length > 0,
      firstBooking: jobs.length > 0 || hasBooking,
    };
    return {
      ...checklist,
      allDone: Object.values(checklist).every(Boolean),
    };
  }),
});

async function assertLastOwnerGuard(businessId: number, target: User): Promise<void> {
  if (target.role !== "owner") return;
  const owners = await db.countBusinessOwners(businessId);
  if (owners <= 1) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Cannot remove the last owner of a business — assign another owner first",
    });
  }
}

export const teamRouter = router({
  list: adminProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const [users, invitations] = await Promise.all([
      db.getBusinessUsers(businessId),
      db.getInvitationsForBusiness(businessId),
    ]);
    const now = Date.now();
    return {
      users: users.map(publicUser),
      invitations: invitations
        .filter((inv) => !inv.acceptedAt && new Date(inv.expiresAt).getTime() > now)
        .map((inv) => ({ id: inv.id, email: inv.email, role: inv.role, expiresAt: inv.expiresAt, createdAt: inv.createdAt })),
    };
  }),

  invite: adminProcedure
    .input(z.object({ email: z.string().trim().email().max(320), role: staffRoleSchema }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const users = await db.getBusinessUsers(businessId);
      if (users.some((u) => u.email?.toLowerCase() === input.email.toLowerCase())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That email already belongs to a team member" });
      }
      const invitations = await db.getInvitationsForBusiness(businessId);
      const now = Date.now();
      if (
        invitations.some(
          (inv) =>
            inv.email.toLowerCase() === input.email.toLowerCase() &&
            !inv.acceptedAt &&
            new Date(inv.expiresAt).getTime() > now,
        )
      ) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That email already has a pending invitation" });
      }
      const token = randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const id = await db.createInvitation({
        businessId,
        email: input.email,
        role: input.role,
        tokenHash: await hashPassword(token),
        expiresAt,
      });
      await db.logAudit({
        businessId,
        actorUserId: ctx.user.id,
        action: "team.invite.created",
        entityType: "invitation",
        entityId: id,
        details: { email: input.email, role: input.role },
      });
      // Returned ONCE: no email provider exists to deliver it, so the
      // inviter hands this link to the invitee. It is never stored.
      return {
        invitation: { id, email: input.email, role: input.role, expiresAt },
        inviteLink: `/invite?token=${token}`,
      };
    }),

  updateRole: adminProcedure
    .input(z.object({ userId: z.number(), role: staffRoleSchema }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const target = await db.getBusinessUserById(businessId, input.userId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
      if (target.role === "owner" && input.role !== "owner") {
        await assertLastOwnerGuard(businessId, target);
      }
      const previousRole = target.role;
      await db.updateBusinessUser(businessId, input.userId, { role: input.role });
      await db.logAudit({
        businessId,
        actorUserId: ctx.user.id,
        action: "team.role.changed",
        entityType: "user",
        entityId: input.userId,
        details: { email: target.email, from: previousRole, to: input.role },
      });
      const updated = await db.getBusinessUserById(businessId, input.userId);
      return updated ? publicUser(updated) : null;
    }),

  deactivate: adminProcedure
    .input(z.object({ userId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const target = await db.getBusinessUserById(businessId, input.userId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
      await assertLastOwnerGuard(businessId, target);
      await db.updateBusinessUser(businessId, input.userId, { isActive: false });
      await db.logAudit({
        businessId,
        actorUserId: ctx.user.id,
        action: "team.deactivated",
        entityType: "user",
        entityId: input.userId,
        details: { email: target.email, role: target.role },
      });
      return { id: input.userId, isActive: false };
    }),

  reactivate: adminProcedure
    .input(z.object({ userId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const target = await db.getBusinessUserById(businessId, input.userId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
      await db.updateBusinessUser(businessId, input.userId, { isActive: true });
      await db.logAudit({
        businessId,
        actorUserId: ctx.user.id,
        action: "team.reactivated",
        entityType: "user",
        entityId: input.userId,
        details: { email: target.email, role: target.role },
      });
      return { id: input.userId, isActive: true };
    }),

  auditLog: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const rows = await db.getAuditLog(businessId, input?.limit ?? 50);
      return rows.map((row) => ({
        id: row.id,
        actorUserId: row.actorUserId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        details: row.details,
        createdAt: row.createdAt,
      }));
    }),
});
