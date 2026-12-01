import { randomBytes } from "node:crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { parse as parseCookieHeader } from "cookie";
import { publicProcedure, adminProcedure, router } from "./_core/trpc";
import { getSessionCookieOptions } from "./_core/cookies";
import { signPortalToken, verifyPortalToken } from "./_core/portalAuth";
import { hashPassword, verifyPassword } from "./_core/passwords";
import type { TrpcContext } from "./_core/context";
import type { Client, Estimate } from "../drizzle/schema";
import * as db from "./db";
import * as portalDb from "./portalDb";
import * as pipeline from "./pipeline";
import { createCheckoutSessionForInvoice } from "./stripe";
import { ctxBusinessId } from "./tenancy";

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

export type PortalClient = { clientId: number; accountId: number; client: Client; businessId: number };

/** Business id of the authenticated portal caller (from their client row). */
function pb(ctx: TrpcContext): number {
  return (ctx as PortalContext).portalClient.businessId;
}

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
  if (!account) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Portal sign-in required" });
  }
  const client = await db.getClientById(account.businessId, clientId);
  if (!client || client.businessId !== account.businessId) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Portal sign-in required" });
  }
  return next({
    ctx: { ...ctx, portalClient: { clientId, accountId: account.id, client, businessId: client.businessId } } as PortalContext,
  });
});

function forbidden(): never {
  throw new TRPCError({ code: "FORBIDDEN", message: "You can only access your own records" });
}

/**
 * Phase 2 Step 0: if a sent/viewed estimate's expiry date has passed, flip
 * it to "expired" and reject the live-quote action (approve / change
 * request). No-op for other statuses and for estimates without an expiry
 * date. The scheduler performs the same flip in bulk on its daily tick;
 * this is the synchronous guard so a stale-but-still-"sent" row can never
 * be approved between ticks.
 */
async function rejectIfExpired(estimate: Estimate): Promise<void> {
  if (estimate.status !== "sent" && estimate.status !== "viewed") return;
  if (!estimate.expiryDate) return;
  if (new Date(estimate.expiryDate).getTime() > Date.now()) return;
  await db.expireEstimate(estimate.businessId, estimate.id);
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `This estimate has expired (expiry date: ${new Date(estimate.expiryDate).toLocaleDateString()})`,
  });
}

// ---------------------------------------------------------------------------
// Estimates — portal-safe view (Phase 1).
//
// The estimates table + staff db functions live in server/db.ts (estimates
// engineer). The portal router only ever touches them through the shared
// db functions — getEstimates / getEstimateById / markEstimateViewed /
// respondToEstimate — which enforce the transition table in
// server/estimates.ts. The staff tRPC `estimates.markViewed` procedure is
// admin-only and is NOT used here; the portal calls the shared db function
// directly (same implementation, portal auth instead of staff auth).
//
// The portal never sees staff-only columns (internalNotes, delivery
// status/note). Optional (add-on) line items are split out of the stored
// lineItems array (they carry `optional: true` and are excluded from the
// totals) and their totals are computed here, since the stored items carry
// no `total` field. Decline reasons and change requests are persisted on
// the estimate row (declineReason / changeRequestMessage /
// changeRequestedAt, Phase 2 Step 0) and also notified to the office.
// ---------------------------------------------------------------------------

export type PortalEstimateLineItem = {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
};

/** Customer-facing estimate shape: only fields the portal may show. */
export type PortalEstimate = {
  id: number;
  estimateNumber: string;
  clientId: number;
  serviceRequestId: number | null;
  invoiceId: null;
  title: string;
  propertyAddress: string | null;
  propertyType: string;
  status: Estimate["status"];
  lineItems: PortalEstimateLineItem[];
  optionalItems: PortalEstimateLineItem[];
  subtotal: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  total: string;
  depositAmount: string;
  expiresAt: Date | null;
  terms: string | null;
  customerNotes: string | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  respondedAt: Date | null;
  declineReason: string | null;
  changeRequestMessage: string | null;
  changeRequestedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export function toPortalEstimate(estimate: Estimate): PortalEstimate {
  // Drizzle returns json() columns as strings on some read paths (the
  // estimates engineer's db getters normalize, but stay defensive here):
  // accept either a parsed array or a JSON string.
  let rawItems: unknown = estimate.lineItems;
  if (typeof rawItems === "string" && rawItems.trim() !== "") {
    try {
      rawItems = JSON.parse(rawItems);
    } catch {
      rawItems = [];
    }
  }
  const stored = (Array.isArray(rawItems) ? rawItems : []) as {
    description: string;
    quantity: number;
    unitPrice: number;
    optional?: boolean;
  }[];
  const withTotal = (item: (typeof stored)[number]): PortalEstimateLineItem => ({
    description: item.description,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    total: Math.round(item.quantity * item.unitPrice * 100) / 100,
  });
  return {
    id: estimate.id,
    estimateNumber: estimate.estimateNumber,
    clientId: estimate.clientId,
    serviceRequestId: estimate.convertedServiceRequestId,
    invoiceId: null,
    title: estimate.title,
    propertyAddress: estimate.propertyAddress,
    propertyType: estimate.propertyType,
    status: estimate.status,
    lineItems: stored.filter((item) => !item.optional).map(withTotal),
    optionalItems: stored.filter((item) => item.optional).map(withTotal),
    subtotal: estimate.subtotal,
    discountAmount: estimate.discountAmount,
    taxRate: estimate.taxRate,
    taxAmount: estimate.taxAmount,
    total: estimate.total,
    depositAmount: estimate.depositAmount,
    expiresAt: estimate.expiryDate,
    terms: estimate.terms,
    customerNotes: estimate.customerNotes,
    sentAt: estimate.sentAt,
    viewedAt: estimate.viewedAt,
    respondedAt: estimate.respondedAt,
    declineReason: estimate.declineReason ?? null,
    changeRequestMessage: estimate.changeRequestMessage ?? null,
    changeRequestedAt: estimate.changeRequestedAt ?? null,
    createdAt: estimate.createdAt,
    updatedAt: estimate.updatedAt,
  };
}

/**
 * Estimate decline reasons and change requests are persisted on the
 * estimate row (Phase 2 Step 0) AND notified to the office as admin
 * notifications, so the office sees them in-app even before opening the
 * estimate. The recipient is THAT business's owner (never a hardcoded
 * user id); when a business has no owner/admin user the notification is
 * skipped (the row is still persisted).
 */
async function notifyOffice(businessId: number, params: { title: string; message: string; estimateId: number }) {
  console.log(`[Estimate] ${params.title}: ${params.message}`);
  const ownerId = await db.getBusinessOwnerId(businessId);
  if (ownerId === null) return;
  await db.createNotification({ businessId,
    recipientType: "admin",
    recipientId: ownerId,
    type: "status_update",
    title: params.title,
    message: params.message,
    relatedEntityType: "estimate",
    relatedEntityId: params.estimateId,
  });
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
      const client = await db.getClientById(account.businessId, account.clientId);
      if (!client || client.businessId !== account.businessId) {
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
    db.getServiceRequests(pb(ctx), { clientId: (ctx as PortalContext).portalClient.clientId }),
  ),

  myRequest: portalProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const request = await db.getServiceRequestById(pb(ctx), input.id);
    if (!request) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Request not found" });
    }
    if (request.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
    return request;
  }),

  // --- Phase 5 (CRM): completed portal ---------------------------------
  // Every procedure below is scoped to the caller's own clientId via
  // portalProcedure — another client's data is never reachable here.

  // Upcoming jobs: new/scheduled/in-progress jobs with a date, soonest first.
  myAppointments: portalProcedure.query(async ({ ctx }) => {
    const clientId = (ctx as PortalContext).portalClient.clientId;
    const jobs = await db.getServiceRequests(pb(ctx), { clientId });
    return jobs
      .filter(
        (job) =>
          job.scheduledDate !== null &&
          (job.status === "new" || job.status === "scheduled" || job.status === "in_progress"),
      )
      .sort(
        (a, b) =>
          new Date(a.scheduledDate as Date).getTime() - new Date(b.scheduledDate as Date).getTime(),
      );
  }),

  // Completed jobs with their photos (Phase 3 photo gap, portal side).
  myServiceHistory: portalProcedure.query(async ({ ctx }) => {
    const clientId = (ctx as PortalContext).portalClient.clientId;
    const jobs = await db.getServiceRequests(pb(ctx), { clientId });
    const completed = jobs.filter((job) => job.status === "completed");
    return Promise.all(
      completed.map(async (job) => ({ ...job, photos: await db.getJobPhotos(pb(ctx), job.id) })),
    );
  }),

  // Portal-channel messages with the business, newest first.
  // Direction is presented from the CUSTOMER's perspective (the portal
  // is the customer's view): a message the customer sent is "outbound",
  // a message from the business is "inbound". The stored log keeps the
  // business's perspective, so the values are flipped here — the staff
  // detail view reads the stored rows, the portal reads these.
  myMessages: portalProcedure.query(async ({ ctx }) => {
    const clientId = (ctx as PortalContext).portalClient.clientId;
    const all = await db.getClientCommunications(pb(ctx), clientId);
    return all
      .filter((row) => row.channel === "portal")
      .map((row) => ({
        ...row,
        direction: row.direction === "outbound" ? "inbound" : "outbound",
      }));
  }),

  // Message the business. Stored as an inbound portal communication,
  // visible to staff via clients.detail; the office is notified in-app.
  sendMessage: portalProcedure
    .input(
      z.object({
        subject: z.string().trim().min(1).max(255).optional().nullable(),
        body: z.string().trim().min(1).max(5000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { clientId, client } = (ctx as PortalContext).portalClient;
      const id = await db.logCommunication({ businessId: pb(ctx), clientId,
        channel: "portal",
        direction: "inbound",
        subject: input.subject ?? null,
        body: input.body,
        relatedType: null,
        relatedId: null,
        status: "sent",
      });
      const ownerId = await db.getBusinessOwnerId(pb(ctx));
      if (ownerId !== null) {
        await db.createNotification({ businessId: pb(ctx),
          recipientType: "admin",
          recipientId: ownerId,
          type: "status_update",
          title: "New portal message",
          message: `Message from ${client.name} (${client.email ?? "no email"}): ${input.body.slice(0, 200)}`,
          relatedEntityType: "client",
          relatedEntityId: clientId,
        });
      }
      if (id === null) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not send message" });
      }
      return (await db.getClientCommunicationById(pb(ctx), id)) ?? { id };
    }),

  // All communication history for the caller (estimates, invoices,
  // reminders, portal messages, review requests).
  myCommunications: portalProcedure.query(({ ctx }) =>
    db.getClientCommunications(pb(ctx), (ctx as PortalContext).portalClient.clientId),
  ),

  // Submit a review for one of the caller's OWN completed jobs only.
  // One review per job; a second review is rejected.
  submitReview: portalProcedure
    .input(
      z.object({
        serviceRequestId: z.number(),
        rating: z.number().int().min(1).max(5),
        feedback: z.string().trim().max(5000).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const clientId = (ctx as PortalContext).portalClient.clientId;
      const job = await db.getServiceRequestById(pb(ctx), input.serviceRequestId);
      if (!job) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Request not found" });
      }
      if (job.clientId !== clientId) forbidden();
      if (job.status !== "completed") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Only completed jobs can be reviewed",
        });
      }
      const existing = await db.getReviewByServiceRequestId(pb(ctx), input.serviceRequestId);
      if (existing) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This job already has a review" });
      }
      const id = await db.createClientReview({ businessId: pb(ctx), clientId,
        serviceRequestId: input.serviceRequestId,
        rating: input.rating,
        feedback: input.feedback ?? null,
      });
      await db.logCommunication({ businessId: pb(ctx), clientId,
        channel: "portal",
        direction: "inbound",
        subject: "Review submitted",
        body: `Customer left a ${input.rating}/5 review for job #${input.serviceRequestId}${input.feedback ? `: ${input.feedback}` : ""}.`,
        relatedType: "serviceRequest",
        relatedId: input.serviceRequestId,
        status: "sent",
      });
      return { id, clientId, serviceRequestId: input.serviceRequestId, rating: input.rating, feedback: input.feedback ?? null };
    }),

  // Edit the caller's own contact details (name/email/phone/address).
  // When the email changes, the portal account's login email is kept
  // in sync so the customer can still sign in with the new address.
  updateContact: portalProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(255).optional(),
        email: z.string().trim().email().max(320).optional(),
        phone: z.string().trim().max(20).optional().nullable(),
        address: z.string().optional().nullable(),
        city: z.string().max(100).optional().nullable(),
        state: z.string().max(50).optional().nullable(),
        zipCode: z.string().max(20).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { clientId, accountId, client } = (ctx as PortalContext).portalClient;
      const { email, ...rest } = input;
      // Snapshot the old email BEFORE the update: the client row must
      // not be compared after it has been overwritten.
      const previousEmail = client.email;
      await db.updateClient(pb(ctx), clientId, { ...rest, ...(email !== undefined ? { email } : {}) });
      if (email !== undefined && email !== previousEmail) {
        try {
          await portalDb.updatePortalAccountEmail(pb(ctx), accountId, email);
        } catch (error) {
          console.error(`[Portal] Failed to sync portal account email for client ${clientId}:`, error);
        }
      }
      return (await db.getClientById(pb(ctx), clientId)) ?? null;
    }),

  myInvoices: portalProcedure.query(({ ctx }) =>
    db.getInvoices(pb(ctx), { clientId: (ctx as PortalContext).portalClient.clientId }),
  ),

  myInvoice: portalProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const invoice = await db.getInvoiceById(pb(ctx), input.id);
    if (!invoice) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
    }
    if (invoice.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
    return invoice;
  }),

  // Phase 2 (invoicing): the owning customer only may download their own
  // invoice PDF (base64). Cross-customer → 403, same as myInvoice.
  myInvoicePdf: portalProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const invoice = await db.getInvoiceById(pb(ctx), input.id);
    if (!invoice) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
    }
    if (invoice.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
    const { pdf, fileName } = await db.buildInvoicePdf(pb(ctx), input.id);
    return { fileName, contentType: "application/pdf", base64: pdf.toString("base64") };
  }),

  // Phase 2 (invoicing): receipts for the caller's own invoices only.
  myReceipts: portalProcedure
    .input(z.object({ invoiceId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const clientId = (ctx as PortalContext).portalClient.clientId;
      if (input?.invoiceId) {
        const invoice = await db.getInvoiceById(pb(ctx), input.invoiceId);
        if (!invoice) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
        }
        if (invoice.clientId !== clientId) forbidden();
        return db.getInvoiceReceipts(pb(ctx), input.invoiceId);
      }
      const all = await db.getInvoiceReceipts(pb(ctx), );
      return all.filter((receipt) => receipt.clientId === clientId);
    }),

  // Phase 2 (Stripe): create a Checkout Session for the caller's OWN
  // invoice and return the hosted payment URL. Ownership is checked
  // BEFORE any Stripe call (cross-customer → 403, no token → 401 via
  // portalProcedure). The payment stays "pending" until the Stripe
  // webhook confirms it — this procedure never marks anything paid.
  createCheckoutSession: portalProcedure
    .input(z.object({ id: z.number(), payDeposit: z.boolean().optional() }))
    .mutation(async ({ ctx, input }) => {
      const invoice = await db.getInvoiceById(pb(ctx), input.id);
      if (!invoice) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
      }
      if (invoice.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
      return createCheckoutSessionForInvoice(pb(ctx), invoice, { payDeposit: input.payDeposit });
    }),

  // --- Estimates (Phase 1, portal side) ---------------------------------
  // Ownership is enforced on every procedure: the row's clientId must match
  // the portal JWT's clientId, including direct API calls. State transitions
  // are enforced by the shared db functions (transition table in
  // server/estimates.ts): approve/decline only from sent/viewed, and a
  // change request only from sent/viewed with the status left untouched.

  myEstimates: portalProcedure.query(async ({ ctx }) => {
    const rows = await db.getEstimates(pb(ctx), {
      clientId: (ctx as PortalContext).portalClient.clientId,
    });
    return rows.map(toPortalEstimate);
  }),

  estimateById: portalProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const estimate = await db.getEstimateById(pb(ctx), input.id);
    if (!estimate) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
    }
    if (estimate.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
    // Viewed event: opening the detail flips sent -> viewed via the shared
    // db function (idempotent; already-viewed rows are not re-stamped).
    if (estimate.status === "sent") {
      const viewed = await db.markEstimateViewed(pb(ctx), estimate.id);
      if (!viewed) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not record estimate view" });
      }
      return toPortalEstimate(viewed);
    }
    return toPortalEstimate(estimate);
  }),

  approveEstimate: portalProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const estimate = await db.getEstimateById(pb(ctx), input.id);
      if (!estimate) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      }
      if (estimate.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
      // Phase 2 Step 0: a past-expiry estimate cannot be approved, even if
      // the scheduler has not flipped it to "expired" yet. Flip it now so
      // the row reflects reality, then reject.
      await rejectIfExpired(estimate);
      // respondToEstimate enforces sent/viewed -> approved (BAD_REQUEST
      // otherwise) and records respondedAt. Conversion to a job is a
      // separate staff action (estimates.convert).
      const updated = await db.respondToEstimate(pb(ctx), estimate.id, "approved");
      if (!updated) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not approve estimate" });
      }
      // Phase 10D — an approved estimate moves the lead behind it to
      // "contract" (best-effort, never fatal to the approval).
      await pipeline.onEstimateApproved(pb(ctx), estimate.id);
      return toPortalEstimate(updated);
    }),

  declineEstimate: portalProcedure
    .input(z.object({ id: z.number(), reason: z.string().trim().min(1).max(1000) }))
    .mutation(async ({ ctx, input }) => {
      const estimate = await db.getEstimateById(pb(ctx), input.id);
      if (!estimate) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      }
      if (estimate.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
      // Phase 2 Step 0 decision: a decline is ALLOWED even past expiry.
      // It is a definitive customer answer ("no") and the reason is worth
      // keeping; flipping to "expired" instead would discard it. Approve
      // and change requests are the live-quote actions, so only those are
      // blocked by expiry.
      const updated = await db.respondToEstimate(pb(ctx), estimate.id, "declined", input.reason);
      if (!updated) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not decline estimate" });
      }
      await notifyOffice(pb(ctx), {
        title: "Estimate declined",
        message:
          `Client declined estimate ${estimate.estimateNumber} (${estimate.title}) — ` +
          `reason: ${input.reason}`,
        estimateId: estimate.id,
      });
      return toPortalEstimate(updated);
    }),

  requestChanges: portalProcedure
    .input(z.object({ id: z.number(), message: z.string().trim().min(1).max(2000) }))
    .mutation(async ({ ctx, input }) => {
      const estimate = await db.getEstimateById(pb(ctx), input.id);
      if (!estimate) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      }
      if (estimate.clientId !== (ctx as PortalContext).portalClient.clientId) forbidden();
      if (estimate.status !== "sent" && estimate.status !== "viewed") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Only a sent or viewed estimate can have changes requested (current status: ${estimate.status})`,
        });
      }
      // Phase 2 Step 0: a change request implies the quote is still live,
      // so a past-expiry estimate is rejected (and flipped to expired),
      // same as approve. A decline is the only response allowed past expiry.
      await rejectIfExpired(estimate);
      // Status stays sent/viewed and respondedAt is NOT set: a change
      // request is not a decline and the estimate still awaits an office
      // reply, so dashboard "unanswered" follow-up keeps surfacing it.
      // The message is persisted on the row (Phase 2 Step 0) and notified
      // to the office.
      const updated = await db.recordChangeRequest(pb(ctx), estimate.id, input.message);
      if (!updated) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not record change request" });
      }
      await notifyOffice(pb(ctx), {
        title: "Estimate change requested",
        message:
          `Client requested changes to estimate ${estimate.estimateNumber} (${estimate.title}): ` +
          input.message,
        estimateId: estimate.id,
      });
      return toPortalEstimate(updated);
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
    .mutation(async ({ ctx, input }) => {
      // clientId is forced to the caller's own id — a portal caller can
      // never create a request for another client.
      const data = {
        ...input,
        clientId: (ctx as PortalContext).portalClient.clientId,
        scheduledDate: input.scheduledDate ? new Date(input.scheduledDate) : null,
      };
      const requestId = await db.createServiceRequest({ ...data, businessId: pb(ctx) });
      // Phase 5: the portal request form feeds the lead pipeline — a
      // lead (source "portal") linked to the client and the new request,
      // unless one already exists for this request. Best-effort: a lead
      // failure must never lose the customer's request itself.
      try {
        const existing = await db.getLeadByServiceRequestId(pb(ctx), requestId);
        if (!existing) {
          const { client } = (ctx as PortalContext).portalClient;
          await db.createLead({ businessId: pb(ctx), source: "portal",
            name: client.name,
            email: client.email ?? null,
            phone: client.phone ?? null,
            serviceCategoryId: input.categoryId ?? null,
            message: input.description ?? input.title,
            preferredDate: input.scheduledDate ? new Date(input.scheduledDate) : null,
            preferredTimeWindow: input.scheduledStartTime ?? null,
            status: "new",
            clientId: (ctx as PortalContext).portalClient.clientId,
            serviceRequestId: requestId,
          });
        }
      } catch (error) {
        console.error(`[Portal] Failed to create lead for request ${requestId}:`, error);
      }
      return requestId;
    }),

  requestReset: publicProcedure.input(z.object({ email: z.string().email() })).mutation(async ({ input }) => {
    // Always succeeds with the same response: never reveal whether the
    // email has a portal account.
    const account = await portalDb.getPortalAccountByEmail(input.email);
    if (account) {
      const token = randomBytes(32).toString("hex");
      const tokenHash = await hashPassword(token);
      const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await portalDb.setResetToken(account.businessId, account.id, tokenHash, expiresAt);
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
      await portalDb.updatePortalPassword(account.businessId, account.id, passwordHash);
      pendingResetTokens.delete(account.id);
      return { success: true } as const;
    }),

  listResetRequests: adminProcedure.query(async ({ ctx }) => {
    const accounts = await portalDb.listPendingResetAccounts(ctxBusinessId(ctx));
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
