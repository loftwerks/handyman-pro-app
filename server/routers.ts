import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME, NOT_ADMIN_ERR_MSG, ONE_YEAR_MS } from "../shared/const.js";
import type { InsertEstimate, User } from "../drizzle/schema";
import { getSessionCookieOptions } from "./_core/cookies";
import { hashPassword, verifyPassword } from "./_core/passwords";
import { sdk } from "./_core/sdk";
import { systemRouter } from "./_core/systemRouter";
import { tenancyRouter, businessesRouter, teamRouter } from "./tenancyRouter";
import { billingRouter, platformRouter } from "./billingRouter";
import { portalRouter } from "./portalRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { ctxBusinessId, isBusinessAdmin } from "./tenancy";
import * as db from "./db";
import {
  assertEstimateTransition,
  computeEstimateTotals,
  estimateLineItemSchema,
  type EstimateLineItem,
  type EstimateStatus,
} from "./estimates";
import {
  createCheckoutSessionForInvoice,
  getStripePublishableKey,
  isStripeConfigured,
  recomputeInvoicePaidAmount,
  refundStripePayment,
} from "./stripe";
import { deleteJobPhotoFile, saveJobPhoto } from "./jobPhotos";
import { assertWithinPlanLimits } from "./billing";
import { clientsToCsv, parseClientCsv } from "./crm";
import {
  computeWorkedMinutes,
  deriveClockState,
  minutesInWindow,
  timeSegments,
  type ClockState,
} from "./timeMath";
import {
  checkConflicts,
  dateKeyInZone,
  dayWindowInZone,
  jobLateness,
  parseTimeToMinutes,
  zonedTimeToUtc,
  type ScheduleWarning,
} from "./scheduling";
import {
  computeJobMargin,
  jobsBySource,
  jobsByStatus,
  outstandingBalances,
  quoteConversion,
  recurringRevenue,
  revenueByPeriod,
  rowsToCsv,
  technicianPerformance,
} from "./reports";
import { integrationsRouter } from "./integrations/router";
import {
  aiAssistRouter,
  automationsRouter,
  campaignsRouter,
  featureFlagsRouter,
  financeRouter,
  instantQuoteFlowsRouter,
  instantQuotesRouter,
  measurementsRouter,
} from "./phase9Router";
import { bidBoardRouter, bidProfileRouter, bidSourcesRouter } from "./bidBoardRouter";
import {
  bidChecklistRouter,
  bidDocsRouter,
  bidFormsRouter,
  bidOutreachRouter,
  bidPacketsRouter,
  bidTakeoffsRouter,
  companyDocsRouter,
} from "./bidPacketRouter";
import { followUpRouter, receptionistRouter } from "./receptionistRouter";
import { pipelineRouter } from "./pipelineRouter";
import { reviewResponsesRouter, socialPostsRouter } from "./socialRouters";
import {
  documentTemplatesRouter,
  jobDocumentsRouter,
  jobFoldersRouter,
  nightlyDigestRouter,
} from "./phase10eRouters";
import * as pipeline from "./pipeline";
import { sendEstimateEmail, sendInvoiceEmail } from "./integrations/delivery";
import { sendEmail } from "./integrations/sendgrid";
import { randomBytes } from "node:crypto";
import { getGoogleCalendarWarnings } from "./integrations/service";

// ---------- Phase 5 — public booking rate limit ----------
// In-memory per-IP rate limit for the public booking form: max 5
// submissions per IP per hour. The map is process-local (one server),
// which is enough for a public enquiry form; a multi-instance deploy
// would need a shared store. Reset is exported for tests.
const BOOKING_RATE_LIMIT_MAX = 5;
const BOOKING_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const bookingSubmissionsByIp = new Map<string, number[]>();

export function __resetBookingRateLimits(): void {
  bookingSubmissionsByIp.clear();
}

function getRequestIp(ctx: { req?: unknown }): string {
  const req = ctx.req as { ip?: unknown; headers?: Record<string, unknown> } | undefined;
  if (typeof req?.ip === "string" && req.ip) return req.ip;
  const forwarded = req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function checkBookingRateLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (bookingSubmissionsByIp.get(ip) ?? []).filter(
    (t) => now - t < BOOKING_RATE_LIMIT_WINDOW_MS,
  );
  if (recent.length >= BOOKING_RATE_LIMIT_MAX) {
    bookingSubmissionsByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  bookingSubmissionsByIp.set(ip, recent);
  return true;
}

// ---------- Staff password reset ----------
// Enumeration-safe: requestPasswordReset always returns the same success
// response whether or not the email has an account, is rate-limited, or
// email delivery is unconfigured. The raw token is only ever emailed to
// the account holder — never logged, never returned (unlike the portal
// owner-handoff flow, staff reset has no admin list to hand links over).
const RESET_RATE_LIMIT_MAX = 5;
const RESET_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const resetRequestsByKey = new Map<string, number[]>();

export function __resetPasswordResetRateLimits(): void {
  resetRequestsByKey.clear();
}

function checkResetRateLimit(key: string): boolean {
  const now = Date.now();
  const recent = (resetRequestsByKey.get(key) ?? []).filter(
    (t) => now - t < RESET_RATE_LIMIT_WINDOW_MS,
  );
  if (recent.length >= RESET_RATE_LIMIT_MAX) {
    resetRequestsByKey.set(key, recent);
    return false;
  }
  recent.push(now);
  resetRequestsByKey.set(key, recent);
  return true;
}

const STAFF_RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

async function sendStaffResetEmail(toEmail: string, token: string): Promise<void> {
  const apiKey = process.env.SENDGRID_API_KEY;
  const fromEmail = process.env.SENDGRID_FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    // Honest not_configured: the request still succeeds to the client
    // (enumeration safety), but no email leaves and the token/link is
    // never written to logs. Set SENDGRID_API_KEY + SENDGRID_FROM_EMAIL
    // in Vercel env to enable delivery (docs/vercel.md).
    console.warn("[Auth] Password reset email not sent: SendGrid not_configured");
    return;
  }
  const appUrl = (process.env.APP_URL ?? "http://localhost:8081").replace(/\/$/, "");
  const resetLink = `${appUrl}/reset-password?token=${token}`;
  await sendEmail({
    apiKey,
    fromEmail,
    fromName: process.env.SENDGRID_FROM_NAME ?? "HandyPro",
    toEmail,
    message: {
      subject: "Reset your HandyPro password",
      text: [
        "A password reset was requested for your HandyPro staff account.",
        "",
        `Reset your password: ${resetLink}`,
        "",
        "This link works once and expires in 1 hour. If you did not request it, ignore this email — your password is unchanged.",
      ].join("\n"),
      html: [
        "<p>A password reset was requested for your HandyPro staff account.</p>",
        `<p><a href="${resetLink}">Reset your password</a></p>`,
        "<p>This link works once and expires in 1 hour. If you did not request it, ignore this email — your password is unchanged.</p>",
      ].join(""),
    },
  });
}

// ---------- Auth scoping helpers (Phase 0) ----------

function forbidden(): never {
  throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
}

// ---------- Estimates helpers (Phase 1) ----------

/** Shared money/line-item fields for estimate create. */
const estimateFieldsInput = z.object({
  clientId: z.number(),
  categoryId: z.number().optional().nullable(),
  title: z.string().min(1).max(255),
  propertyAddress: z.string().optional().nullable(),
  propertyType: z.enum(["residential", "commercial"]).optional(),
  poNumber: z.string().max(100).optional().nullable(),
  billingContact: z.string().max(255).optional().nullable(),
  lineItems: z.array(estimateLineItemSchema).min(1),
  discountAmount: z.number().min(0).optional(),
  taxRate: z.number().min(0).max(100).optional(),
  depositAmount: z.number().min(0).optional(),
  expiryDate: z.string().optional().nullable(),
  terms: z.string().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
  customerNotes: z.string().optional().nullable(),
});

/** Update input: same fields, all optional except id. */
const estimateUpdateInput = z.object({
  id: z.number(),
  categoryId: z.number().optional().nullable(),
  title: z.string().min(1).max(255).optional(),
  propertyAddress: z.string().optional().nullable(),
  propertyType: z.enum(["residential", "commercial"]).optional(),
  poNumber: z.string().max(100).optional().nullable(),
  billingContact: z.string().max(255).optional().nullable(),
  lineItems: z.array(estimateLineItemSchema).min(1).optional(),
  discountAmount: z.number().min(0).optional(),
  taxRate: z.number().min(0).max(100).optional(),
  depositAmount: z.number().min(0).optional(),
  expiryDate: z.string().optional().nullable(),
  terms: z.string().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
  customerNotes: z.string().optional().nullable(),
});

type EstimateMoneyInput = {
  lineItems: EstimateLineItem[];
  discountAmount?: number;
  taxRate?: number;
  depositAmount?: number;
};

/** Validate line items (applies the optional=false default) and compute server-side totals. */
function totalsForEstimateInput(input: EstimateMoneyInput) {
  const items = input.lineItems.map((item) => estimateLineItemSchema.parse(item));
  const totals = computeEstimateTotals(items, {
    discountAmount: input.discountAmount ?? 0,
    taxRatePct: input.taxRate ?? 0,
    depositAmount: input.depositAmount ?? 0,
  });
  return { items, totals };
}

/** Map router input fields to InsertEstimate columns (money/totals handled by the caller). */
function estimateDbFields(input: {
  clientId?: number;
  categoryId?: number | null;
  title?: string;
  propertyAddress?: string | null;
  propertyType?: "residential" | "commercial";
  poNumber?: string | null;
  billingContact?: string | null;
  expiryDate?: string | null;
  terms?: string | null;
  internalNotes?: string | null;
  customerNotes?: string | null;
}): Partial<InsertEstimate> {
  const out: Partial<InsertEstimate> = {};
  if (input.clientId !== undefined) out.clientId = input.clientId;
  if (input.categoryId !== undefined) out.categoryId = input.categoryId;
  if (input.title !== undefined) out.title = input.title;
  if (input.propertyAddress !== undefined) out.propertyAddress = input.propertyAddress;
  if (input.propertyType !== undefined) out.propertyType = input.propertyType;
  if (input.poNumber !== undefined) out.poNumber = input.poNumber;
  if (input.billingContact !== undefined) out.billingContact = input.billingContact;
  if (input.expiryDate !== undefined) out.expiryDate = input.expiryDate ? new Date(input.expiryDate) : null;
  if (input.terms !== undefined) out.terms = input.terms;
  if (input.internalNotes !== undefined) out.internalNotes = input.internalNotes;
  if (input.customerNotes !== undefined) out.customerNotes = input.customerNotes;
  return out;
}

async function getEstimateOrThrow(businessId: number, id: number) {
  const estimate = await db.getEstimateById(businessId, id);
  if (!estimate) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
  return estimate;
}

// ---------- Phase 6 — price book resolution ----------

/**
 * Resolve line-item prices from the CURRENT price book. A line that
 * references a price book item gets its unitPrice replaced by the
 * item's current unitPrice (the snapshot stored on the estimate);
 * free-form lines pass through untouched.
 *
 * Strict mode (estimates.create / update): a missing or inactive
 * referenced item is a BAD_REQUEST — the caller explicitly priced from
 * an item that no longer exists. Lenient mode (createFromTemplate):
 * the template's own stored price is kept as the fallback, so a
 * template never breaks because one item was deactivated.
 */
async function resolvePriceBookPrices(
  businessId: number,
  items: EstimateLineItem[],
  opts: { strict: boolean },
): Promise<EstimateLineItem[]> {
  const out: EstimateLineItem[] = [];
  for (const item of items) {
    if (item.priceBookItemId == null) {
      out.push(item);
      continue;
    }
    const pb = await db.getPriceBookItemById(businessId, item.priceBookItemId);
    if (!pb || !pb.active) {
      if (opts.strict) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: pb
            ? `Price book item ${item.priceBookItemId} ("${pb.name}") is inactive`
            : `Price book item ${item.priceBookItemId} not found`,
        });
      }
      out.push(item);
      continue;
    }
    out.push({ ...item, unitPrice: parseFloat(pb.unitPrice) });
  }
  return out;
}

/** "YYYY-MM-DD" date-range input shared by every reports procedure. */
const dateRangeInput = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "startDate must be YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "endDate must be YYYY-MM-DD"),
  compareStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "compareStartDate must be YYYY-MM-DD").optional(),
  compareEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "compareEndDate must be YYYY-MM-DD").optional(),
});

function assertDateRange(input: {
  startDate: string;
  endDate: string;
  compareStartDate?: string;
  compareEndDate?: string;
}): void {
  if (input.endDate < input.startDate) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `endDate ${input.endDate} is before startDate ${input.startDate}` });
  }
  if ((input.compareStartDate === undefined) !== (input.compareEndDate === undefined)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "compareStartDate and compareEndDate must be given together",
    });
  }
  if (
    input.compareStartDate !== undefined &&
    input.compareEndDate !== undefined &&
    input.compareEndDate < input.compareStartDate
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `compareEndDate ${input.compareEndDate} is before compareStartDate ${input.compareStartDate}`,
    });
  }
}

/** Business timezone for reports (businessSettings, default America/New_York). */
async function getReportTimezone(businessId: number): Promise<string> {
  const settings = await db.getBusinessSettings(businessId);
  return settings?.timezone ?? "America/New_York";
}

/**
 * Job-origin maps for jobsBySource: leads linked to jobs, estimates
 * converted into jobs, recurring instances that generated jobs.
 */
async function getJobSourceMaps(businessId: number): Promise<{
  leadSourceByJobId: Map<number, string>;
  convertedJobIds: Set<number>;
  recurringJobIds: Set<number>;
}> {
  const [allLeads, allEstimates, instances] = await Promise.all([
    db.getLeads(businessId),
    db.getEstimates(businessId),
    db.getRecurringServiceInstances(businessId),
  ]);
  return {
    leadSourceByJobId: new Map(
      allLeads
        .filter((l) => l.serviceRequestId != null)
        .map((l) => [l.serviceRequestId as number, l.source]),
    ),
    convertedJobIds: new Set(
      allEstimates
        .filter((e) => e.convertedServiceRequestId != null)
        .map((e) => e.convertedServiceRequestId as number),
    ),
    recurringJobIds: new Set(
      instances
        .filter((i) => i.serviceRequestId != null)
        .map((i) => i.serviceRequestId as number),
    ),
  };
}

/** Technician record id linked to the calling staff user (via technicians.userId), or null. */
async function getOwnTechnicianId(businessId: number, user: User): Promise<number | null> {
  if (user.role !== "technician") return null;
  const tech = await db.getTechnicianByUserId(businessId, user.id);
  return tech ? tech.id : null;
}

// ---------- Phase 3 — field operations helpers ----------

/** Load a job or throw NOT_FOUND. */
async function getJobOrThrow(businessId: number, jobId: number) {
  const job = await db.getServiceRequestById(businessId, jobId);
  if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Service request not found" });
  return job;
}

/**
 * Read access to a job's field data (time, checklist, photos, signature):
 * admins and plain staff see any job; a technician sees only jobs
 * assigned to their own technician record.
 */
async function getJobReadableByStaff(ctx: { user: User }, jobId: number) {
  const job = await getJobOrThrow(ctxBusinessId(ctx), jobId);
  if (ctx.user.role === "technician") {
    const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
    if (techId === null || job.technicianId !== techId) forbidden();
  }
  return job;
}

/**
 * Write access to a job's field data: admin may act on any job; a
 * technician only on jobs assigned to their own technician record;
 * any other role is forbidden.
 */
async function getJobWritableByStaff(ctx: { user: User }, jobId: number) {
  const job = await getJobOrThrow(ctxBusinessId(ctx), jobId);
  if (isBusinessAdmin(ctx.user)) return job;
  if (ctx.user.role !== "technician") forbidden();
  const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
  if (techId === null || job.technicianId !== techId) forbidden();
  return job;
}

/**
 * Completion gate (Phase 3 roadmap requirement). A job may only move to
 * "completed" when (a) every REQUIRED checklist item on it is done
 * (if any exist) and (b) a customer signature exists for it. Applies to
 * admin and technician transitions alike; direct db.updateServiceRequest
 * calls (seed, scheduler, tests) bypass it deliberately — the gate is a
 * router-level business rule, not a DB constraint.
 */
async function assertCompletionReady(businessId: number, jobId: number): Promise<void> {
  const undone = await db.getIncompleteRequiredChecklistItems(businessId, jobId);
  if (undone.length > 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot complete job: ${undone.length} required checklist item(s) are not done (${undone.map((item) => item.label).join(", ")})`,
    });
  }
  const signature = await db.getJobSignatureByJobId(businessId, jobId);
  if (!signature) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Cannot complete job: a customer signature is required before completion",
    });
  }
}

// ---------- Phase 4 — scheduling helpers ----------

/** Business timezone + working hours, with the documented defaults. */
async function getSchedulingSettings(businessId: number): Promise<{ timezone: string; workingHoursStart: string; workingHoursEnd: string }> {
  const settings = await db.getBusinessSettings(businessId);
  return {
    timezone: settings?.timezone ?? "America/New_York",
    workingHoursStart: settings?.workingHoursStart ?? "08:00",
    workingHoursEnd: settings?.workingHoursEnd ?? "18:00",
  };
}

/**
 * Store a "YYYY-MM-DD" date input as the UTC instant of local midnight
 * on that date in the business timezone. That instant (a) keeps the
 * existing app convention — the Schedule tab keys days by
 * toISOString().split("T")[0], and ET midnight is 04:00/05:00 UTC on the
 * same UTC date — and (b) falls inside dayWindowInZone for that date,
 * so the job shows on the right business day in schedule.range /
 * dispatchBoard. The old `new Date("YYYY-MM-DD")` (UTC midnight) fails
 * (b): it lands on the previous ET day. Non-date strings (a full ISO
 * timestamp) fall back to `new Date(value)` unchanged.
 */
function dateInputToStored(value: string, timezone: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return zonedTimeToUtc(value, "00:00", timezone);
  return new Date(value);
}

/** "HH:MM" validation shared by every scheduling mutation. */
function assertValidTimeRange(startTime: string | null | undefined, endTime: string | null | undefined): void {
  if (startTime === undefined || endTime === undefined) return;
  if (startTime === null || endTime === null) return;
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "startTime and endTime must be HH:MM times" });
  }
  if (start >= end) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "startTime must be before endTime" });
  }
}

function warningsMessage(warnings: ScheduleWarning[]): string {
  return warnings.map((w) => w.message).join("; ");
}

/**
 * Check-before-save for a placement (job or non-job slot) on a
 * technician's calendar. No-op when the placement is unassigned or has
 * no date/times — there is nothing to conflict with. When warnings
 * exist and the caller has not acknowledged them, the save is REFUSED
 * (BAD_REQUEST listing the warnings); the client shows the warnings and
 * re-sends with acknowledgeWarnings:true after the user confirms.
 */
async function assertPlacementOk(args: {
  businessId: number;
  technicianId: number | null | undefined;
  date: string | null | undefined;
  startTime: string | null | undefined;
  endTime: string | null | undefined;
  excludeJobId?: number;
  excludeSlotId?: number;
  acknowledgeWarnings?: boolean;
}): Promise<void> {
  const { technicianId, date, startTime, endTime } = args;
  if (!technicianId || !date || !startTime || !endTime) return;
  assertValidTimeRange(startTime, endTime);

  const { timezone, workingHoursStart, workingHoursEnd } = await getSchedulingSettings(args.businessId);
  const window = dayWindowInZone(date, timezone);
  const [jobs, slots] = await Promise.all([
    db.getServiceRequestsInRange(args.businessId, window.start, window.end, technicianId),
    db.getScheduleSlots(args.businessId, { technicianId, startDate: window.start, endDate: window.end }),
  ]);
  const warnings = checkConflicts({
    date,
    startTime,
    endTime,
    jobs,
    slots,
    workingHoursStart,
    workingHoursEnd,
    excludeJobId: args.excludeJobId,
    excludeSlotId: args.excludeSlotId,
  });
  if (warnings.length > 0 && !args.acknowledgeWarnings) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot save: ${warnings.length} scheduling warning(s): ${warningsMessage(warnings)}. Pass acknowledgeWarnings:true to save anyway.`,
    });
  }
}

/** Business-day key ("YYYY-MM-DD") of a job's stored scheduledDate, or null when unscheduled. */
function jobDateKey(job: { scheduledDate?: Date | string | null }, timezone: string): string | null {
  if (!job.scheduledDate) return null;
  return dateKeyInZone(new Date(job.scheduledDate), timezone);
}

/** Enrich a job row with its client (name/phone) for queue + board views. */
async function withClient(businessId: number, job: {
  id: number;
  clientId: number;
  title: string;
  status: string;
  priority: string;
  technicianId: number | null;
  scheduledDate: Date | null;
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
  address: string | null;
  createdAt: Date;
}) {
  const client = await db.getClientById(businessId, job.clientId);
  return {
    id: job.id,
    clientId: job.clientId,
    clientName: client?.name ?? null,
    clientPhone: client?.phone ?? null,
    title: job.title,
    status: job.status,
    priority: job.priority,
    technicianId: job.technicianId,
    scheduledDate: job.scheduledDate,
    scheduledStartTime: job.scheduledStartTime,
    scheduledEndTime: job.scheduledEndTime,
    address: job.address,
    createdAt: job.createdAt,
  };
}

type TimeAction = "clock_in" | "pause" | "resume" | "clock_out";

const TIME_ACTION_LABELS: Record<TimeAction, string> = {
  clock_in: "clock in",
  pause: "pause",
  resume: "resume",
  clock_out: "clock out",
};

/**
 * One clock transition: enforce the state machine, record the entry,
 * and stamp the job's actual start/end times. Admins act on any job
 * (recorded against the job's assigned technician, or null when the job
 * is unassigned); technicians only on their own jobs.
 */
async function recordTimeEntry(
  ctx: { user: User },
  input: { jobId: number; note?: string | null },
  type: TimeAction,
) {
  const bid = ctxBusinessId(ctx);
  const job = await getJobOrThrow(bid, input.jobId);
  let technicianId: number | null;
  if (isBusinessAdmin(ctx.user)) {
    technicianId = job.technicianId ?? null;
  } else if (ctx.user.role === "technician") {
    const ownId = await getOwnTechnicianId(bid, ctx.user);
    if (ownId === null || job.technicianId !== ownId) forbidden();
    technicianId = ownId;
  } else {
    forbidden();
  }
  const entries = await db.getJobTimeEntries(bid, input.jobId);
  const state = deriveClockState(entries);
  const allowedFrom: Record<TimeAction, ClockState[]> = {
    clock_in: ["not_started", "clocked_out"],
    pause: ["clocked_in"],
    resume: ["paused"],
    clock_out: ["clocked_in", "paused"],
  };
  if (!allowedFrom[type].includes(state)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot ${TIME_ACTION_LABELS[type]}: job is currently ${state.replace("_", " ")}`,
    });
  }
  const now = new Date();
  const id = await db.createJobTimeEntry({ businessId: bid,
    jobId: input.jobId,
    technicianId,
    type,
    at: now,
    note: input.note ?? null,
  });
  // First clock-in ever stamps the job's actual start; clock-out stamps
  // the actual end (re-clocking after a clock-out does not move the start).
  if (type === "clock_in" && !entries.some((entry) => entry.type === "clock_in")) {
    await db.updateServiceRequest(bid, input.jobId, { actualStartTime: now });
  }
  if (type === "clock_out") {
    await db.updateServiceRequest(bid, input.jobId, { actualEndTime: now });
  }
  return {
    id,
    jobId: input.jobId,
    technicianId,
    type,
    at: now,
    state: deriveClockState([...entries, { type }]),
  };
}

type NotificationRecipient = { recipientType: "technician" | "client" | "admin"; recipientId: number };

/** The notification recipient identity a non-admin caller may act as. Admins are unscoped (null). */
async function resolveOwnRecipient(businessId: number, user: User): Promise<NotificationRecipient> {
  if (user.role === "technician") {
    const techId = await getOwnTechnicianId(businessId, user);
    return { recipientType: "technician", recipientId: techId ?? -1 };
  }
  return { recipientType: "admin", recipientId: user.id };
}

export const appRouter = router({
  system: systemRouter,

  // Phase 8 — tenancy / businesses / team (signup, onboarding, invites).
  tenancy: tenancyRouter,
  businesses: businessesRouter,
  team: teamRouter,
  // Phase 8 — billing + platform admin.
  billing: billingRouter,
  platform: platformRouter,
  portal: portalRouter,
  // Phase 7 — integrations (QuickBooks, Google Calendar, Twilio SMS,
  // SendGrid email, Google Maps). Admin-only for settings/status.
  integrations: integrationsRouter,
  // Phase 9 — differentiation (feature flags, instant quotes, AI assist,
  // measurements, automations, campaigns, financing). Backend only.
  featureFlags: featureFlagsRouter,
  instantQuoteFlows: instantQuoteFlowsRouter,
  instantQuotes: instantQuotesRouter,
  aiAssist: aiAssistRouter,
  measurements: measurementsRouter,
  automations: automationsRouter,
  campaigns: campaignsRouter,
  finance: financeRouter,
  // Phase 10A — bid board (opportunity model + ingestion + screening +
  // scheduler pull). Backend only.
  bidSources: bidSourcesRouter,
  bidBoard: bidBoardRouter,
  bidProfile: bidProfileRouter,
  // Phase 10B — bidding: document intake + takeoff + solicitation
  // checklists + bid forms + packet assembly + sub/supplier outreach
  // drafts. Backend only.
  bidDocs: bidDocsRouter,
  bidTakeoffs: bidTakeoffsRouter,
  bidChecklist: bidChecklistRouter,
  bidForms: bidFormsRouter,
  companyDocs: companyDocsRouter,
  bidOutreach: bidOutreachRouter,
  bidPackets: bidPacketsRouter,
  // Phase 10C — AI receptionist (Twilio Voice) + outbound follow-up
  // behind the owner-approval gate. Backend only.
  receptionist: receptionistRouter,
  followUp: followUpRouter,
  // Phase 10D — CRM automation: pipeline auto-advance (lead → bid →
  // contract → completed), social post drafts from real job photos,
  // review-response drafts. Backend only.
  pipeline: pipelineRouter,
  socialPosts: socialPostsRouter,
  reviewResponses: reviewResponsesRouter,
  // Phase 10E — paperwork (job documents + templates, approval-gated
  // send/sign), job folders (read aggregation), nightly digest
  // (generation only — scheduling is the coordinator's job).
  jobDocuments: jobDocumentsRouter,
  documentTemplates: documentTemplatesRouter,
  jobFolders: jobFoldersRouter,
  nightlyDigest: nightlyDigestRouter,
  auth: router({
    me: publicProcedure.query((opts) => {
      const user = opts.ctx.user;
      if (!user) return null;
      // Never expose credential material to the client.
      const { passwordHash: _ph, resetTokenHash: _rt, resetTokenExpiresAt: _re, ...safe } = user;
      return safe;
    }),
    login: publicProcedure
      .input(z.object({ email: z.string().email(), password: z.string().min(1) }))
      .mutation(async ({ ctx, input }) => {
        const user = await db.getUserByEmail(input.email);
        // Generic failure either way: never reveal whether the email exists
        // or whether a password hash is set for it.
        const valid = user?.passwordHash ? await verifyPassword(input.password, user.passwordHash) : false;
        if (!user || !valid) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid email or password" });
        }
        const token = await sdk.createSessionToken(user.openId, { name: user.name ?? "", tokenVersion: user.tokenVersion ?? 0 });
        const cookieOptions = getSessionCookieOptions(ctx.req);
        ctx.res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: ONE_YEAR_MS });
        await db.upsertUser({ openId: user.openId, lastSignedIn: new Date() });
        return {
          token,
          user: {
            id: user.id,
            openId: user.openId,
            name: user.name,
            email: user.email,
            role: user.role,
            businessId: user.businessId,
          },
        } as const;
      }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
    requestPasswordReset: publicProcedure
      .input(z.object({ email: z.string().trim().email().max(320) }))
      .mutation(async ({ ctx, input }) => {
        // Always the same response: never reveal whether the email has
        // a staff account, whether it was rate-limited, or whether
        // email delivery is configured.
        try {
          // Emails are stored as entered at signup (no case folding),
          // so look up exactly what was typed; only the rate-limit key
          // is case-folded.
          const email = input.email;
          if (checkResetRateLimit(`${getRequestIp(ctx)}:${email.toLowerCase()}`)) {
            const user = await db.getUserByEmail(email);
            if (user && user.isActive !== false) {
              const token = randomBytes(32).toString("hex");
              const tokenHash = await hashPassword(token);
              await db.setUserResetToken(user.id, tokenHash, new Date(Date.now() + STAFF_RESET_TOKEN_TTL_MS));
              await sendStaffResetEmail(email, token);
            }
          }
        } catch (error) {
          // Delivery/DB failures must not leak account existence either.
          console.error("[Auth] Password reset request failed:", error instanceof Error ? error.message : "unknown");
        }
        return { success: true } as const;
      }),
    resetPassword: publicProcedure
      .input(z.object({ token: z.string().min(1), newPassword: z.string().min(8).max(200) }))
      .mutation(async ({ input }) => {
        const user = await db.verifyUserResetToken(input.token);
        if (!user) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid or expired reset link" });
        }
        const passwordHash = await hashPassword(input.newPassword);
        // Clears the token (single-use) and bumps tokenVersion, revoking
        // every session issued before the reset.
        await db.updateUserPasswordAndRevokeSessions(user.id, passwordHash);
        return { success: true } as const;
      }),
  }),

  // Dashboard
  dashboard: router({
    stats: protectedProcedure.query(({ ctx }) => db.getDashboardStats(ctxBusinessId(ctx))),
    todayJobs: protectedProcedure.query(async ({ ctx }) => {
      const jobs = await db.getServiceRequestsByDate(ctxBusinessId(ctx), new Date());
      if (ctx.user.role === "technician") {
        const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
        return jobs.filter((job) => job.technicianId === techId);
      }
      return jobs;
    }),

    /**
     * Phase 6 — rebuilt dashboard data, all period-based in the BUSINESS
     * timezone: this month's revenue vs last month's, overdue exposure,
     * unanswered quotes, and today's schedule at a glance. dashboard.stats
     * is untouched (its period totals stay as they are).
     */
    overview: protectedProcedure.query(async ({ ctx }) => {
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const now = new Date();
      const todayKey = dateKeyInZone(now, timezone);
      const [year, month] = todayKey.split("-").map(Number);
      // First/last calendar day of this month and last month, in the business timezone.
      const monthRange = (y: number, m: number): { startDate: string; endDate: string } => {
        const first = `${y}-${String(m).padStart(2, "0")}-01`;
        const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
        const lastDay = new Date(Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5, 7)) - 1, 0)).getUTCDate();
        return { startDate: first, endDate: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}` };
      };
      const thisMonth = monthRange(year, month);
      const lastMonth = month === 1 ? monthRange(year - 1, 12) : monthRange(year, month - 1);
      const [invoices, overdue, unanswered] = await Promise.all([
        db.getInvoices(ctxBusinessId(ctx)),
        db.getOverdueInvoices(ctxBusinessId(ctx)),
        db.getUnansweredEstimates(ctxBusinessId(ctx)),
      ]);
      const thisMonthRevenue = revenueByPeriod(invoices, thisMonth.startDate, thisMonth.endDate, timezone);
      const lastMonthRevenue = revenueByPeriod(invoices, lastMonth.startDate, lastMonth.endDate, timezone);
      const overdueBalanceCents = overdue.reduce(
        (sum, inv) =>
          sum + Math.round((Number(inv.total) - Number(inv.amountPaid)) * 100),
        0,
      );
      const window = dayWindowInZone(todayKey, timezone);
      let todayJobsRaw = await db.getServiceRequestsInRange(ctxBusinessId(ctx), window.start, window.end);
      if (ctx.user.role === "technician") {
        const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
        todayJobsRaw = todayJobsRaw.filter((job) => job.technicianId === techId);
      }
      const todayJobs = await Promise.all(todayJobsRaw.map((job) => withClient(ctxBusinessId(ctx), job)));
      const thisCents = Math.round(Number(thisMonthRevenue.revenue) * 100);
      const lastCents = Math.round(Number(lastMonthRevenue.revenue) * 100);
      return {
        timezone,
        today: todayKey,
        revenueThisMonth: thisMonthRevenue.revenue,
        revenueLastMonth: lastMonthRevenue.revenue,
        revenueDelta: ((thisCents - lastCents) / 100).toFixed(2),
        revenueDeltaPercent: lastCents === 0 ? null : Number((((thisCents - lastCents) / lastCents) * 100).toFixed(1)),
        overdueCount: overdue.length,
        overdueBalance: (overdueBalanceCents / 100).toFixed(2),
        unansweredCount: unanswered.length,
        unansweredEstimates: unanswered,
        todayJobs,
      };
    }),
  }),

  // Clients
  clients: router({
    list: protectedProcedure
      .input(z.object({ search: z.string().optional() }).optional())
      .query(({ ctx, input }) => db.getClients(ctxBusinessId(ctx), input?.search)),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      // Null, never undefined, for a missing client (Phase 3 lesson).
      return (await db.getClientById(ctxBusinessId(ctx), input.id)) ?? null;
    }),

    create: adminProcedure
      .input(
        z.object({
          name: z.string().min(1).max(255),
          email: z.string().email().optional().nullable(),
          phone: z.string().optional().nullable(),
          address: z.string().optional().nullable(),
          city: z.string().optional().nullable(),
          state: z.string().optional().nullable(),
          zipCode: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          // Phase 5 (CRM): free-form segment, e.g. residential / commercial / vip.
          segment: z.string().max(50).optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Phase 8 — plan limits: the Starter/Trial plan allows 100 clients.
        const businessId = ctxBusinessId(ctx);
        await assertWithinPlanLimits(businessId, "clients");
        return db.createClient({ ...input, businessId });
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().min(1).max(255).optional(),
          email: z.string().email().optional().nullable(),
          phone: z.string().optional().nullable(),
          address: z.string().optional().nullable(),
          city: z.string().optional().nullable(),
          state: z.string().optional().nullable(),
          zipCode: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          segment: z.string().max(50).optional().nullable(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, ...data } = input;
        return db.updateClient(ctxBusinessId(ctx), id, data);
      }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.deleteClient(ctxBusinessId(ctx), input.id)),

    // --- Phase 5 (CRM): the full client record in ONE call. ---
    // client + properties + tags + notes + jobs + estimates + invoices
    // + payments + communications + reviews. NOT_FOUND when the client
    // does not exist — never undefined (Phase 3 lesson), and never null
    // (the client screen types the result as a non-null detail object).
    detail: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        const detail = await db.getClientDetail(ctxBusinessId(ctx), input.id);
        if (!detail) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
        return detail;
      }),

    // --- Phase 5 (CRM): properties ---
    createProperty: adminProcedure
      .input(
        z.object({
          clientId: z.number(),
          // Address is required; the label is optional and defaults to
          // the address when omitted.
          label: z.string().min(1).max(255).optional(),
          address: z.string().min(1),
          city: z.string().max(100).optional().nullable(),
          state: z.string().max(50).optional().nullable(),
          zipCode: z.string().max(20).optional().nullable(),
          // Free-form property type, e.g. "house", "duplex".
          propertyType: z.string().max(100).optional().nullable(),
          isPrimary: z.boolean().optional(),
        })
      )
      .mutation(({ ctx, input }) =>
        db.createClientProperty({ businessId: ctxBusinessId(ctx), ...input, label: input.label ?? input.address }),
      ),

    updateProperty: adminProcedure
      .input(
        z.object({
          id: z.number(),
          label: z.string().min(1).max(255).optional(),
          address: z.string().optional().nullable(),
          city: z.string().max(100).optional().nullable(),
          state: z.string().max(50).optional().nullable(),
          zipCode: z.string().max(20).optional().nullable(),
          propertyType: z.string().max(100).optional().nullable(),
          isPrimary: z.boolean().optional(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, ...data } = input;
        return db.updateClientProperty(ctxBusinessId(ctx), id, data);
      }),

    deleteProperty: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ ctx, input }) => db.deleteClientProperty(ctxBusinessId(ctx), input.id)),

    // --- Phase 5 (CRM): tags + notes + segment ---
    tags: protectedProcedure.query(({ ctx }) => db.getClientTags(ctxBusinessId(ctx))),

    createTag: adminProcedure
      .input(z.object({ name: z.string().min(1).max(100), color: z.string().max(20).optional().nullable() }))
      .mutation(({ ctx, input }) => db.createClientTag({ ...input, businessId: ctxBusinessId(ctx) })),

    addTag: adminProcedure
      .input(z.object({ clientId: z.number(), tagId: z.number() }))
      .mutation(({ ctx, input }) => db.addClientTag(ctxBusinessId(ctx), input.clientId, input.tagId)),

    removeTag: adminProcedure
      .input(z.object({ clientId: z.number(), tagId: z.number() }))
      .mutation(({ ctx, input }) => db.removeClientTag(ctxBusinessId(ctx), input.clientId, input.tagId)),

    addNote: adminProcedure
      .input(z.object({ clientId: z.number(), body: z.string().trim().min(1).max(5000) }))
      .mutation(({ ctx, input }) => db.createClientNote({ businessId: ctxBusinessId(ctx), ...input, authorUserId: ctx.user.id })),

    setSegment: adminProcedure
      .input(z.object({ id: z.number(), segment: z.string().max(50).nullable() }))
      .mutation(({ ctx, input }) => db.updateClient(ctxBusinessId(ctx), input.id, { segment: input.segment })),

    // --- Phase 5 (CRM): client list import / export ---
    // Export returns { csv }. Import validates every row, skips
    // duplicates by email, and never crashes on a bad row — bad rows
    // are reported in `errors` with their line number.
    exportCsv: adminProcedure.query(async ({ ctx }) => {
      const list = await db.getClients(ctxBusinessId(ctx));
      return {
        csv: clientsToCsv(
          list.map((c) => ({
            name: c.name,
            email: c.email,
            phone: c.phone,
            address: c.address,
            city: c.city,
            state: c.state,
            zipCode: c.zipCode,
            segment: c.segment,
            notes: c.notes,
          })),
        ),
      };
    }),

    importCsv: adminProcedure
      .input(z.object({ csv: z.string().min(1).max(1_000_000) }))
      .mutation(async ({ ctx, input }) => {
        const { rows, errors } = parseClientCsv(input.csv);
        let created = 0;
        // Rows rejected at parse time count as skipped too.
        let skipped = errors.length;
        const seenEmails = new Set<string>();
        for (const row of rows) {
          try {
            if (row.email) {
              const key = row.email.toLowerCase();
              if (seenEmails.has(key)) {
                skipped++;
                errors.push(`Line ${row.line}: duplicate email "${row.email}" in file`);
                continue;
              }
              seenEmails.add(key);
              const existing = await db.getClientByEmail(ctxBusinessId(ctx), row.email);
              if (existing) {
                skipped++;
                continue;
              }
            }
            await db.createClient({ businessId: ctxBusinessId(ctx), name: row.name,
              email: row.email,
              phone: row.phone,
              address: row.address,
              city: row.city,
              state: row.state,
              zipCode: row.zipCode,
              segment: row.segment,
              notes: row.notes,
            });
            created++;
          } catch (err) {
            skipped++;
            errors.push(`Line ${row.line}: ${(err as Error).message ?? "could not import row"}`);
          }
        }
        return { created, skipped, errors };
      }),
  }),

  // Phase 5 (CRM) — lead pipeline (staff).
  leads: router({
    list: protectedProcedure
      .input(
        z
          .object({
            // Phase 10D — the pipeline stages "bid" | "contract" |
            // "completed" are filterable here too (they live on the
            // same leads.status enum).
            status: z.enum(["new", "contacted", "quoted", "bid", "contract", "won", "completed", "lost"]).optional(),
          })
          .optional()
      )
      .query(({ ctx, input }) => db.getLeadRows(ctxBusinessId(ctx), input?.status)),

    get: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(({ ctx, input }) => db.getLeadRowById(ctxBusinessId(ctx), input.id)),

    create: protectedProcedure
      .input(
        z.object({
          name: z.string().min(1).max(255),
          email: z.string().email().optional().nullable(),
          phone: z.string().max(20).optional().nullable(),
          serviceCategoryId: z.number().optional().nullable(),
          // Free-text service name from the staff add-lead form; resolved
          // to a category by name when it matches one.
          service: z.string().trim().max(100).optional(),
          // Staff-created leads are always source "manual".
          source: z.enum(["manual"]).optional(),
          message: z.string().max(5000).optional().nullable(),
          preferredDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "preferredDate must be YYYY-MM-DD")
            .optional()
            .nullable(),
          preferredTimeWindow: z.string().max(50).optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { service, source: _source, serviceCategoryId, ...rest } = input;
        let resolvedCategoryId = serviceCategoryId ?? null;
        if (resolvedCategoryId === null && service) {
          resolvedCategoryId = await db.resolveServiceCategoryId(ctxBusinessId(ctx), service);
        }
        return db.createLead({ businessId: ctxBusinessId(ctx), ...rest,
          serviceCategoryId: resolvedCategoryId,
          source: "manual",
          status: "new",
          preferredDate: input.preferredDate ? new Date(input.preferredDate) : null,
        });
      }),

    updateStatus: protectedProcedure
      .input(
        z.object({
          id: z.number(),
          status: z.enum(["new", "contacted", "quoted", "bid", "contract", "won", "completed", "lost"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const updated = await db.updateLead(ctxBusinessId(ctx), input.id, { status: input.status });
        if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Lead not found" });
        return updated;
      }),

    // Admin only: creates or links the client, creates a portal
    // account with a staff-set initial password (returned ONCE),
    // creates a service request from the lead, marks the lead won.
    convert: adminProcedure
      .input(z.object({ id: z.number(), clientId: z.number().optional() }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await db.convertLead(ctxBusinessId(ctx), input.id, { clientId: input.clientId ?? null });
        } catch (err) {
          const message = (err as Error).message ?? "";
          if (message.includes("not found")) {
            throw new TRPCError({ code: "NOT_FOUND", message });
          }
          if (message.includes("already won")) {
            throw new TRPCError({ code: "BAD_REQUEST", message });
          }
          throw err;
        }
      }),
  }),

  // Phase 5 (CRM) — public online booking. SECURITY BOUNDARY: no auth,
  // so responses carry no staff/internal data and errors are generic.
  // services lists id+name only; submit creates a lead and returns
  // { leadId } only. Per-IP rate limit: 5 submissions/hour (429 beyond).
  booking: router({
    // Public booking is scoped by business slug: the caller names the
    // business in the URL (e.g. /book/<slug>) and the form posts the slug.
    // Unknown slug -> NOT_FOUND (never leak whether a slug exists via a
    // different error; NOT_FOUND is the same response a missing business
    // would give anywhere else).
    services: publicProcedure
      .input(z.object({ businessSlug: z.string().min(1).max(255) }))
      .query(async ({ input }) => {
        const business = await db.getBusinessBySlug(input.businessSlug);
        if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
        const categories = await db.getServiceCategories(business.id);
        return categories
          .filter((c) => c.isActive)
          .map((c) => ({ id: c.id, name: c.name }));
      }),

    submit: publicProcedure
      .input(
        z.object({
          businessSlug: z.string().min(1).max(255),
          name: z.string().trim().min(1).max(255),
          email: z.string().trim().email().max(320),
          phone: z.string().trim().max(20).optional(),
          serviceCategoryId: z.number().optional(),
          // Aliases used by the public booking form: `serviceId` is the
          // chosen service category id, `preferredWindow` the chosen
          // time window ("Morning" / "Afternoon" / "Evening" / "Any time"
          // or an HH:MM window). Both spellings are accepted.
          serviceId: z.number().optional(),
          message: z.string().trim().max(5000).optional(),
          preferredDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "preferredDate must be YYYY-MM-DD")
            .optional(),
          preferredTimeWindow: z.string().trim().max(50).optional(),
          preferredWindow: z.string().trim().max(50).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        if (!checkBookingRateLimit(getRequestIp(ctx))) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Too many booking requests. Please try again later.",
          });
        }
        const business = await db.getBusinessBySlug(input.businessSlug);
        if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
        const serviceCategoryId = input.serviceCategoryId ?? input.serviceId ?? null;
        const preferredTimeWindow = input.preferredTimeWindow ?? input.preferredWindow ?? null;
        if (serviceCategoryId !== null) {
          const categories = await db.getServiceCategories(business.id);
          if (!categories.some((c) => c.id === serviceCategoryId)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid service selected" });
          }
        }
        try {
          const leadId = await db.createLead({ businessId: business.id, source: "booking",
            name: input.name,
            email: input.email,
            phone: input.phone ?? null,
            serviceCategoryId,
            message: input.message ?? null,
            preferredDate: input.preferredDate ? new Date(input.preferredDate) : null,
            preferredTimeWindow,
            status: "new",
          });
          return { leadId };
        } catch {
          // Generic: never leak internal/DB detail to a public caller.
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Something went wrong. Please try again later.",
          });
        }
      }),
  }),

  // Technicians
  technicians: router({
    list: protectedProcedure.query(({ ctx }) => db.getTechnicians(ctxBusinessId(ctx))),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(({ ctx, input }) => db.getTechnicianById(ctxBusinessId(ctx), input.id)),

    create: adminProcedure
      .input(
        z.object({
          name: z.string().min(1).max(255),
          email: z.string().email().optional().nullable(),
          phone: z.string().optional().nullable(),
          avatar: z.string().optional().nullable(),
          skills: z.array(z.string()).optional().nullable(),
          certifications: z.array(z.string()).optional().nullable(),
          hourlyRate: z.string().optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Phase 8 — plan limits: the Starter/Trial plan allows 3 technicians.
        const businessId = ctxBusinessId(ctx);
        await assertWithinPlanLimits(businessId, "technicians");
        return db.createTechnician({ ...input, businessId });
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().min(1).max(255).optional(),
          email: z.string().email().optional().nullable(),
          phone: z.string().optional().nullable(),
          avatar: z.string().optional().nullable(),
          skills: z.array(z.string()).optional().nullable(),
          certifications: z.array(z.string()).optional().nullable(),
          status: z.enum(["available", "on_job", "off_duty", "break"]).optional(),
          hourlyRate: z.string().optional().nullable(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, ...data } = input;
        return db.updateTechnician(ctxBusinessId(ctx), id, data);
      }),

    updateLocation: protectedProcedure
      .input(
        z.object({
          id: z.number(),
          latitude: z.string(),
          longitude: z.string(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Admins may update any technician's location; a technician may only
        // update the technician record linked to their own user row.
        if (isBusinessAdmin(ctx.user)) {
          return db.updateTechnicianLocation(ctxBusinessId(ctx), input.id, input.latitude, input.longitude);
        }
        if (ctx.user.role !== "technician") forbidden();
        const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
        if (techId === null || techId !== input.id) forbidden();
        return db.updateTechnicianLocation(ctxBusinessId(ctx), input.id, input.latitude, input.longitude);
      }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.deleteTechnician(ctxBusinessId(ctx), input.id)),
  }),

  // Service Categories
  categories: router({
    list: protectedProcedure.query(({ ctx }) => db.getServiceCategories(ctxBusinessId(ctx))),

    create: adminProcedure
      .input(
        z.object({
          name: z.string().min(1).max(100),
          description: z.string().optional().nullable(),
          icon: z.string().optional().nullable(),
          color: z.string().optional().nullable(),
        })
      )
      .mutation(({ ctx, input }) => db.createServiceCategory({ ...input, businessId: ctxBusinessId(ctx) })),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          name: z.string().min(1).max(100).optional(),
          description: z.string().optional().nullable(),
          icon: z.string().optional().nullable(),
          color: z.string().optional().nullable(),
          isActive: z.boolean().optional(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, ...data } = input;
        return db.updateServiceCategory(ctxBusinessId(ctx), id, data);
      }),
  }),

  // Service Requests
  requests: router({
    list: protectedProcedure
      .input(
        z
          .object({
            status: z.string().optional(),
            clientId: z.number().optional(),
            technicianId: z.number().optional(),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        // Technicians see only their own assigned requests, regardless of the
        // technicianId filter a caller passes in.
        if (ctx.user.role === "technician") {
          const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
          if (techId === null) return [];
          return db.getServiceRequests(ctxBusinessId(ctx), { ...input, technicianId: techId });
        }
        return db.getServiceRequests(ctxBusinessId(ctx), input);
      }),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      const request = await db.getServiceRequestById(ctxBusinessId(ctx), input.id);
      // Cross-tenant or missing: as if the row does not exist (Phase 8).
      if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Service request not found" });
      if (ctx.user.role === "technician") {
        const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
        if (request.technicianId !== techId) forbidden();
      }
      return request;
    }),

    byDate: protectedProcedure.input(z.object({ date: z.string() })).query(async ({ ctx, input }) => {
      const jobs = await db.getServiceRequestsByDate(ctxBusinessId(ctx), new Date(input.date));
      if (ctx.user.role === "technician") {
        const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
        return jobs.filter((job) => job.technicianId === techId);
      }
      return jobs;
    }),

    create: adminProcedure
      .input(
        z.object({
          clientId: z.number(),
          categoryId: z.number().optional().nullable(),
          title: z.string().min(1).max(255),
          description: z.string().optional().nullable(),
          priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
          technicianId: z.number().optional().nullable(),
          scheduledDate: z.string().optional().nullable(),
          scheduledStartTime: z.string().optional().nullable(),
          scheduledEndTime: z.string().optional().nullable(),
          estimatedCost: z.string().optional().nullable(),
          address: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Unassigned creation already works: technicianId is optional /
        // nullable, and a job with no technician is a valid "new" job
        // (it surfaces in schedule.unassigned). No fix needed here.
        // Phase 8: the referenced client / technician must belong to the
        // caller's business — a foreign id is NOT_FOUND, never leaked.
        if (!(await db.getClientById(ctxBusinessId(ctx), input.clientId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
        }
        if (input.technicianId != null && !(await db.getTechnicianById(ctxBusinessId(ctx), input.technicianId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Technician not found" });
        }
        const { timezone } = await getSchedulingSettings(ctxBusinessId(ctx));
        const data = {
          ...input,
          scheduledDate: input.scheduledDate ? dateInputToStored(input.scheduledDate, timezone) : null,
        };
        return db.createServiceRequest({ ...data, businessId: ctxBusinessId(ctx) });
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.number(),
          categoryId: z.number().optional().nullable(),
          title: z.string().min(1).max(255).optional(),
          description: z.string().optional().nullable(),
          status: z.enum(["new", "scheduled", "in_progress", "completed", "cancelled"]).optional(),
          priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
          technicianId: z.number().optional().nullable(),
          scheduledDate: z.string().optional().nullable(),
          scheduledStartTime: z.string().optional().nullable(),
          scheduledEndTime: z.string().optional().nullable(),
          actualStartTime: z.string().optional().nullable(),
          actualEndTime: z.string().optional().nullable(),
          estimatedCost: z.string().optional().nullable(),
          actualCost: z.string().optional().nullable(),
          address: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          completionNotes: z.string().optional().nullable(),
          // Phase 3: free-form materials used, recorded on site.
          materialsUsed: z.string().optional().nullable(),
          // Phase 4: confirm a save that produced scheduling warnings
          // (see requests.reschedule / schedule.checkConflicts).
          acknowledgeWarnings: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { id, scheduledDate, actualStartTime, actualEndTime, acknowledgeWarnings, ...rest } = input;

        const toDate = (value: string | null | undefined) =>
          value !== undefined ? (value ? new Date(value) : null) : undefined;

        // Technicians may only update requests assigned to them, and only the
        // status / cost / completion-notes / materials / actual-time fields.
        if (!isBusinessAdmin(ctx.user)) {
          if (ctx.user.role !== "technician") forbidden();
          const currentRequest = await db.getServiceRequestById(ctxBusinessId(ctx), id);
          const techId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
          if (!currentRequest || currentRequest.technicianId !== techId) forbidden();
          // Phase 3 completion gate: required checklist + signature.
          if (rest.status === "completed" && currentRequest.status !== "completed") {
            await assertCompletionReady(ctxBusinessId(ctx), id);
          }
          const allowed: Record<string, unknown> = {};
          if (rest.status !== undefined) allowed.status = rest.status;
          if (rest.actualCost !== undefined) allowed.actualCost = rest.actualCost;
          if (rest.completionNotes !== undefined) allowed.completionNotes = rest.completionNotes;
          if (rest.materialsUsed !== undefined) allowed.materialsUsed = rest.materialsUsed;
          const start = toDate(actualStartTime);
          if (start !== undefined) allowed.actualStartTime = start;
          const end = toDate(actualEndTime);
          if (end !== undefined) allowed.actualEndTime = end;
          const result = await db.updateServiceRequest(ctxBusinessId(ctx), id, allowed);
          if (rest.status && rest.status !== currentRequest.status) {
            await db.notifyStatusUpdate(ctxBusinessId(ctx), id, rest.status);
            // Phase 5: a job that just completed triggers the review request.
            // Phase 10D: it also moves the lead behind the job to "completed".
            if (rest.status === "completed") {
              await db.requestReviewForJob(ctxBusinessId(ctx), id);
              await pipeline.onJobCompleted(ctxBusinessId(ctx), id);
            }
          }
          return result;
        }

        // Get the current request to check for changes
        const currentRequest = await db.getServiceRequestById(ctxBusinessId(ctx), id);

        // Phase 3 completion gate: required checklist + signature.
        if (input.status === "completed" && currentRequest && currentRequest.status !== "completed") {
          await assertCompletionReady(ctxBusinessId(ctx), id);
        }

        // Phase 4: any change to the scheduling fields runs the same
        // check-before-save as requests.reschedule, so a job cannot be
        // double-booked through the generic update path either. The
        // check is skipped when the effective placement is unchanged
        // (e.g. re-saving the same technician) or has no date/times.
        const schedulingChanged =
          input.technicianId !== undefined ||
          input.scheduledDate !== undefined ||
          input.scheduledStartTime !== undefined ||
          input.scheduledEndTime !== undefined;
        let timezone = "America/New_York";
        if (schedulingChanged && currentRequest) {
          timezone = (await getSchedulingSettings(ctxBusinessId(ctx))).timezone;
          await assertPlacementOk({
        businessId: ctxBusinessId(ctx),
            technicianId:
              input.technicianId !== undefined ? input.technicianId : currentRequest.technicianId,
            date:
              input.scheduledDate !== undefined
                ? input.scheduledDate
                : jobDateKey(currentRequest, timezone),
            startTime:
              input.scheduledStartTime !== undefined
                ? input.scheduledStartTime
                : currentRequest.scheduledStartTime,
            endTime:
              input.scheduledEndTime !== undefined ? input.scheduledEndTime : currentRequest.scheduledEndTime,
            excludeJobId: id,
            acknowledgeWarnings,
          });
        }

        const data = {
          ...rest,
          ...(scheduledDate !== undefined && { scheduledDate: scheduledDate ? dateInputToStored(scheduledDate, timezone) : null }),
          ...(actualStartTime !== undefined && { actualStartTime: actualStartTime ? new Date(actualStartTime) : null }),
          ...(actualEndTime !== undefined && { actualEndTime: actualEndTime ? new Date(actualEndTime) : null }),
        };

        const result = await db.updateServiceRequest(ctxBusinessId(ctx), id, data);

        // Send notification for technician assignment
        if (input.technicianId && currentRequest && input.technicianId !== currentRequest.technicianId) {
          await db.notifyJobAssignment(ctxBusinessId(ctx), id, input.technicianId);
        }

        // Phase 4: a date/time move notifies the customer + technician
        // (notifyJobRescheduled); an assignment change is covered above.
        if (currentRequest && schedulingChanged) {
          const dateChanged =
            input.scheduledDate !== undefined && input.scheduledDate !== jobDateKey(currentRequest, timezone);
          const startChanged =
            input.scheduledStartTime !== undefined && input.scheduledStartTime !== currentRequest.scheduledStartTime;
          const endChanged =
            input.scheduledEndTime !== undefined && input.scheduledEndTime !== currentRequest.scheduledEndTime;
          if (dateChanged || startChanged || endChanged) {
            await db.notifyJobRescheduled(ctxBusinessId(ctx), id);
          }
        }

        // Send notification for status change
        if (input.status && currentRequest && input.status !== currentRequest.status) {
          await db.notifyStatusUpdate(ctxBusinessId(ctx), id, input.status);
          // Phase 5: a job that just completed triggers the review request.
          // Phase 10D: it also moves the lead behind the job to "completed".
          if (input.status === "completed") {
            await db.requestReviewForJob(ctxBusinessId(ctx), id);
            await pipeline.onJobCompleted(ctxBusinessId(ctx), id);
          }
        }

        return result;
      }),

    // Phase 4 — assign / reschedule in one call (the dispatch mutation).
    // Changes technicianId / scheduledDate / scheduledStartTime /
    // scheduledEndTime together, runs the conflict check before saving,
    // and notifies the assigned technician (and the customer) on success.
    // A save that produces warnings is refused unless the client passes
    // acknowledgeWarnings:true after the user confirms — call
    // schedule.checkConflicts first to show the warnings.
    reschedule: adminProcedure
      .input(
        z.object({
          id: z.number(),
          technicianId: z.number().optional().nullable(),
          scheduledDate: z.string().optional().nullable(),
          scheduledStartTime: z.string().optional().nullable(),
          scheduledEndTime: z.string().optional().nullable(),
          acknowledgeWarnings: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const job = await getJobOrThrow(ctxBusinessId(ctx), input.id);
        const { timezone } = await getSchedulingSettings(ctxBusinessId(ctx));

        const effectiveTechnicianId =
          input.technicianId !== undefined ? input.technicianId : job.technicianId;
        const effectiveDate =
          input.scheduledDate !== undefined ? input.scheduledDate : jobDateKey(job, timezone);
        const effectiveStart =
          input.scheduledStartTime !== undefined ? input.scheduledStartTime : job.scheduledStartTime;
        const effectiveEnd =
          input.scheduledEndTime !== undefined ? input.scheduledEndTime : job.scheduledEndTime;

        await assertPlacementOk({
        businessId: ctxBusinessId(ctx),
          technicianId: effectiveTechnicianId,
          date: effectiveDate,
          startTime: effectiveStart,
          endTime: effectiveEnd,
          excludeJobId: input.id,
          acknowledgeWarnings: input.acknowledgeWarnings,
        });

        const technicianChanged =
          input.technicianId !== undefined && input.technicianId !== job.technicianId;
        const dateChanged = input.scheduledDate !== undefined && input.scheduledDate !== jobDateKey(job, timezone);
        const startChanged =
          input.scheduledStartTime !== undefined && input.scheduledStartTime !== job.scheduledStartTime;
        const endChanged =
          input.scheduledEndTime !== undefined && input.scheduledEndTime !== job.scheduledEndTime;

        const data: {
          technicianId?: number | null;
          scheduledDate?: Date | null;
          scheduledStartTime?: string | null;
          scheduledEndTime?: string | null;
          status?: "new" | "scheduled" | "in_progress" | "completed" | "cancelled";
        } = {};
        if (input.technicianId !== undefined) data.technicianId = input.technicianId;
        if (input.scheduledDate !== undefined)
          data.scheduledDate = input.scheduledDate ? dateInputToStored(input.scheduledDate, timezone) : null;
        if (input.scheduledStartTime !== undefined) data.scheduledStartTime = input.scheduledStartTime;
        if (input.scheduledEndTime !== undefined) data.scheduledEndTime = input.scheduledEndTime;
        // A "new" job that gains a technician + a date is now scheduled.
        if (
          job.status === "new" &&
          effectiveTechnicianId !== null &&
          effectiveTechnicianId !== undefined &&
          effectiveDate
        ) {
          data.status = "scheduled";
        }

        await db.updateServiceRequest(ctxBusinessId(ctx), input.id, data);

        if (technicianChanged && effectiveTechnicianId) {
          await db.notifyJobAssignment(ctxBusinessId(ctx), input.id, effectiveTechnicianId);
        }
        if (dateChanged || startChanged || endChanged) {
          await db.notifyJobRescheduled(ctxBusinessId(ctx), input.id);
        }

        // Never resolve undefined (TanStack Query throws) — null when the
        // row cannot be re-read.
        return (await db.getServiceRequestById(ctxBusinessId(ctx), input.id)) ?? null;
      }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.deleteServiceRequest(ctxBusinessId(ctx), input.id)),
  }),

  // Invoices
  invoices: router({
    list: protectedProcedure
      .input(
        z
          .object({
            status: z.string().optional(),
            clientId: z.number().optional(),
          })
          .optional()
      )
      .query(({ ctx, input }) => db.getInvoices(ctxBusinessId(ctx), input)),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      // Cross-tenant or missing: as if the row does not exist (Phase 8).
      const invoice = await db.getInvoiceById(ctxBusinessId(ctx), input.id);
      if (!invoice) throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
      return invoice;
    }),

    create: adminProcedure
      .input(
        z.object({
          clientId: z.number(),
          serviceRequestId: z.number().optional().nullable(),
          items: z
            .array(
              z.object({
                description: z.string(),
                quantity: z.number(),
                unitPrice: z.number(),
                total: z.number(),
              })
            )
            .optional()
            .nullable(),
          subtotal: z.string(),
          taxRate: z.string().optional(),
          taxAmount: z.string().optional(),
          total: z.string(),
          dueDate: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          // Phase 2 (Stripe): deposit requested on this invoice — a fixed
          // amount, or a percentage of the total (percentage wins). Both
          // default to 0 = no deposit requested.
          depositAmount: z.string().optional(),
          depositPercentage: z.string().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Phase 8: the referenced client / job must belong to the caller's
        // business — a foreign id is NOT_FOUND, never leaked.
        if (!(await db.getClientById(ctxBusinessId(ctx), input.clientId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
        }
        if (input.serviceRequestId != null && !(await db.getServiceRequestById(ctxBusinessId(ctx), input.serviceRequestId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Service request not found" });
        }
        const invoiceNumber = await db.generateInvoiceNumber(ctxBusinessId(ctx));
        const data = {
          ...input,
          invoiceNumber,
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
        };
        return db.createInvoice({ ...data, businessId: ctxBusinessId(ctx) });
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          items: z
            .array(
              z.object({
                description: z.string(),
                quantity: z.number(),
                unitPrice: z.number(),
                total: z.number(),
              })
            )
            .optional()
            .nullable(),
          subtotal: z.string().optional(),
          taxRate: z.string().optional(),
          taxAmount: z.string().optional(),
          total: z.string().optional(),
          status: z.enum(["draft", "sent", "paid", "overdue", "cancelled"]).optional(),
          dueDate: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          depositAmount: z.string().optional(),
          depositPercentage: z.string().optional(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, dueDate, ...rest } = input;
        const data = {
          ...rest,
          ...(dueDate !== undefined && { dueDate: dueDate ? new Date(dueDate) : null }),
        };
        return db.updateInvoice(ctxBusinessId(ctx), id, data);
      }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.deleteInvoice(ctxBusinessId(ctx), input.id)),

    // Phase 2 (invoicing): PDF download + delivery queue/log.
    // The PDF is generated on demand (server/invoicePdf.ts) and returned
    // as base64 — the mobile app has no file-save wired yet, so the staff
    // screen shows delivery history and the API is what QA verifies.
    pdf: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        const { pdf, fileName } = await db.buildInvoicePdf(ctxBusinessId(ctx), input.id);
        return { fileName, contentType: "application/pdf", base64: pdf.toString("base64") };
      }),

    // "Send" — honestly. Generates the PDF, records a QUEUED delivery
    // (no email provider exists; the row says so), flips draft -> sent.
    // Re-send adds another queued row; paid/cancelled invoices reject.
    // Phase 7: when SendGrid is configured the email is sent for real
    // (PDF attached) and the delivery row flips to sent; when not, the
    // honest queued behaviour above is unchanged.
    deliver: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const result = await db.deliverInvoice(ctxBusinessId(ctx), input.id);
        // Defensive: a mocked db may return undefined; never dereference
        // result.deliveryId blindly (same class as the estimates.remind
        // queued?.sent fix — single-row getters return null, mocked fns
        // may return undefined).
        const emailDelivery = result
          ? await sendInvoiceEmail(ctxBusinessId(ctx), result.deliveryId, input.id)
          : { sent: false, channel: "email", reason: "error", error: `Invoice ${input.id} delivery returned no result` } as const;
        return { ...result, emailDelivery };
      }),

    // Delivery history for one invoice (invoice sends, reminders, receipts).
    deliveries: protectedProcedure
      .input(z.object({ invoiceId: z.number() }))
      .query(({ ctx, input }) => db.getInvoiceDeliveries(ctxBusinessId(ctx), input.invoiceId)),

    // Overdue list for the dashboard / invoices screens.
    overdue: protectedProcedure.query(({ ctx }) => db.getOverdueInvoices(ctxBusinessId(ctx))),

    // Manual overdue reminder (queued/logged follow-up, no real email).
    // The daily scheduler tick also queues reminders automatically on the
    // configured cadence (businessSettings.overdueReminderDays).
    remind: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ ctx, input }) => db.queueOverdueReminder(ctxBusinessId(ctx), input.id)),

    // Receipts for one invoice (or all, when no invoiceId is given).
    receipts: protectedProcedure
      .input(z.object({ invoiceId: z.number().optional() }).optional())
      .query(({ ctx, input }) => db.getInvoiceReceipts(ctxBusinessId(ctx), input?.invoiceId)),

    // Receipt PDF download (base64, like invoices.pdf).
    receiptPdf: protectedProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        const { pdf, fileName } = await db.buildReceiptPdf(ctxBusinessId(ctx), input.id);
        return { fileName, contentType: "application/pdf", base64: pdf.toString("base64") };
      }),
  }),

  // Payments
  // Phase 2 (Stripe): gateway payments and manual payments are distinct.
  // A payment is only ever "completed" because the Stripe webhook said so
  // (gateway) or because a staff member recorded cash/cheque/bank transfer
  // (manual, with recordedBy/recordedAt audit fields). Nothing in this
  // router marks an invoice paid because a form was submitted.
  payments: router({
    list: protectedProcedure.input(z.object({ invoiceId: z.number().optional() }).optional()).query(({ ctx, input }) => db.getPayments(ctxBusinessId(ctx), input?.invoiceId)),

    // Staff view of Stripe configuration (keys themselves are never returned).
    stripeConfig: protectedProcedure.query(() => ({
      configured: isStripeConfigured(),
      publishableKey: getStripePublishableKey(),
    })),

    // Create a Stripe Checkout Session (hosted payment page) for an invoice.
    // Returns the URL the customer is sent to; the payment itself stays
    // "pending" until the webhook confirms it.
    createCheckoutSession: adminProcedure
      .input(z.object({ invoiceId: z.number(), payDeposit: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => {
        const invoice = await db.getInvoiceById(ctxBusinessId(ctx), input.invoiceId);
        if (!invoice) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
        }
        return createCheckoutSessionForInvoice(ctxBusinessId(ctx), invoice, { payDeposit: input.payDeposit });
      }),

    // Manual payment recording (cash / cheque / bank transfer / card taken
    // off-gateway, e.g. a terminal). Honest labelling: source "manual",
    // recordedBy/recordedAt stamped from the staff session, and the invoice
    // flips to paid only when the summed completed payments cover the total
    // — a partial manual payment leaves it sent/overdue with amountPaid
    // tracked. This never claims gateway verification.
    create: adminProcedure
      .input(
        z.object({
          invoiceId: z.number(),
          clientId: z.number(),
          amount: z.string(),
          method: z.enum(["cash", "credit_card", "debit_card", "check", "bank_transfer", "digital_wallet"]),
          transactionId: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const invoice = await db.getInvoiceById(ctxBusinessId(ctx), input.invoiceId);
        if (!invoice) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
        }
        if (invoice.clientId !== input.clientId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "clientId does not match the invoice's client" });
        }
        if (invoice.status === "cancelled") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Cannot record a payment on a cancelled invoice" });
        }
        if (Number(input.amount) <= 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Payment amount must be greater than 0" });
        }
        const paymentId = await db.createPayment({ businessId: ctxBusinessId(ctx), ...input,
          source: "manual",
          status: "completed",
          processedAt: new Date(),
          recordedBy: ctx.user.id,
          recordedAt: new Date(),
        });

        // Recompute from the completed-payments sum (shared with the
        // webhook path): partial payments track amountPaid, full payment
        // flips the invoice paid and notifies. Never flips on the form
        // submit alone — the sum is what decides.
        await recomputeInvoicePaidAmount(ctxBusinessId(ctx), input.invoiceId);

        return paymentId;
      }),

    // Refund a completed Stripe payment through the gateway. Manual
    // payments cannot be refunded here (use payments.update to record a
    // reversal — they were never charged at Stripe).
    refund: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ ctx, input }) => refundStripePayment(ctxBusinessId(ctx), input.id)),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          status: z.enum(["pending", "completed", "failed", "refunded"]).optional(),
          notes: z.string().optional().nullable(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, ...data } = input;
        return db.updatePayment(ctxBusinessId(ctx), id, data);
      }),
  }),

  // Schedule (Phase 4 — unified model).
  //
  // ONE SYSTEM: jobs (serviceRequests) are the source of truth for job
  // blocks; scheduleSlots holds only NON-JOB blocks (break, time_off,
  // meeting) on the same calendar. The old "job" slot type is gone
  // (migration 0011) — it mirrored jobs and no app code ever read it.
  // schedule.range is the unified read that feeds every calendar view.
  schedule: router({
    // Raw non-job slots only (the legacy list). Calendar views should
    // use `range`, which returns jobs + slots together.
    list: protectedProcedure
      .input(
        z
          .object({
            technicianId: z.number().optional(),
            date: z.string().optional(),
            startDate: z.string().optional(),
            endDate: z.string().optional(),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        // Technicians see only their own schedule, regardless of the
        // technicianId filter a caller passes in.
        let technicianId = input?.technicianId;
        if (ctx.user.role === "technician") {
          const ownId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
          if (ownId === null) return [];
          technicianId = ownId;
        }
        const filters =
          input || technicianId !== undefined
            ? {
                technicianId,
                date: input?.date ? new Date(input.date) : undefined,
                startDate: input?.startDate ? new Date(input.startDate) : undefined,
                endDate: input?.endDate ? new Date(input.endDate) : undefined,
              }
            : undefined;
        return db.getScheduleSlots(ctxBusinessId(ctx), filters);
      }),

    // Unified read: jobs + non-job slots for a date range, in business
    // timezone. One call feeds the week / month / day calendar views.
    // Jobs carry clientName for display. Technicians are forced to
    // their own calendar.
    range: protectedProcedure
      .input(
        z.object({
          startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "startDate must be YYYY-MM-DD"),
          endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "endDate must be YYYY-MM-DD"),
          technicianId: z.number().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const { timezone } = await getSchedulingSettings(ctxBusinessId(ctx));
        let technicianId = input.technicianId;
        if (ctx.user.role === "technician") {
          const ownId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
          if (ownId === null) return { timezone, startDate: input.startDate, endDate: input.endDate, jobs: [], slots: [] };
          technicianId = ownId;
        }
        const start = dayWindowInZone(input.startDate, timezone).start;
        const end = dayWindowInZone(input.endDate, timezone).end;
        const [jobs, slots] = await Promise.all([
          db.getServiceRequestsInRange(ctxBusinessId(ctx), start, end, technicianId),
          db.getScheduleSlots(ctxBusinessId(ctx), { technicianId, startDate: start, endDate: end }),
        ]);
        const enriched = await Promise.all(jobs.map((job) => withClient(ctxBusinessId(ctx), job)));
        return { timezone, startDate: input.startDate, endDate: input.endDate, jobs: enriched, slots };
      }),

    // Pure check-before-save: warnings for a proposed placement, without
    // saving anything. The app calls this before reschedule/assign and
    // shows the warnings; the save then passes acknowledgeWarnings:true.
    checkConflicts: protectedProcedure
      .input(
        z.object({
          technicianId: z.number(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
          startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "startTime must be HH:MM"),
          endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "endTime must be HH:MM"),
          excludeJobId: z.number().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const { timezone, workingHoursStart, workingHoursEnd } = await getSchedulingSettings(ctxBusinessId(ctx));
        let technicianId = input.technicianId;
        if (ctx.user.role === "technician") {
          const ownId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
          if (ownId === null) return { timezone, workingHoursStart, workingHoursEnd, warnings: [] };
          technicianId = ownId;
        }
        const window = dayWindowInZone(input.date, timezone);
        const [jobs, slots] = await Promise.all([
          db.getServiceRequestsInRange(ctxBusinessId(ctx), window.start, window.end, technicianId),
          db.getScheduleSlots(ctxBusinessId(ctx), { technicianId, startDate: window.start, endDate: window.end }),
        ]);
        const warnings = checkConflicts({
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          jobs,
          slots,
          workingHoursStart,
          workingHoursEnd,
          excludeJobId: input.excludeJobId,
        });
        // Phase 7: when Google Calendar is connected, a busy block on
        // the business calendar is an additional double-booking warning.
        // When it is not connected (the normal case until OAuth is done)
        // this adds nothing and the local check is unchanged; a Calendar
        // outage never blocks the check.
        const googleWarnings = await getGoogleCalendarWarnings(ctxBusinessId(ctx), {
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          timeZone: timezone,
        });
        return { timezone, workingHoursStart, workingHoursEnd, warnings: [...warnings, ...googleWarnings] };
      }),

    // Unassigned queue: jobs with no technician (status new/scheduled),
    // oldest first, with client + address + scheduled date.
    unassigned: adminProcedure.query(async ({ ctx }) => {
      const jobs = await db.getUnassignedServiceRequests(ctxBusinessId(ctx));
      return Promise.all(jobs.map((job) => withClient(ctxBusinessId(ctx), job)));
    }),

    // Dispatch board for one business day: per technician their jobs
    // (with lateness), their live location from Phase 3
    // (currentLatitude/currentLongitude/lastLocationUpdate), plus the
    // unassigned queue. Technicians see only their own row.
    dispatchBoard: protectedProcedure
      .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD") }))
      .query(async ({ ctx, input }) => {
        const { timezone } = await getSchedulingSettings(ctxBusinessId(ctx));
        const window = dayWindowInZone(input.date, timezone);
        const now = new Date();
        let technicians = await db.getTechnicians(ctxBusinessId(ctx));
        if (ctx.user.role === "technician") {
          const ownId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
          technicians = ownId === null ? [] : technicians.filter((t) => t.id === ownId);
        }
        const unassignedJobs =
          ctx.user.role === "technician" ? [] : await db.getUnassignedServiceRequests(ctxBusinessId(ctx));
        const rows = await Promise.all(
          technicians.map(async (tech) => {
            const jobs = await db.getServiceRequestsInRange(ctxBusinessId(ctx), window.start, window.end, tech.id);
            const enriched = await Promise.all(
              jobs.map(async (job) => {
                const base = await withClient(ctxBusinessId(ctx), job);
                const { late, minutesLate } = jobLateness(job, input.date, timezone, now);
                return { ...base, late, minutesLate };
              }),
            );
            return {
              technicianId: tech.id,
              technicianName: tech.name,
              technicianStatus: tech.status,
              currentLatitude: tech.currentLatitude,
              currentLongitude: tech.currentLongitude,
              lastLocationUpdate: tech.lastLocationUpdate,
              jobs: enriched,
            };
          }),
        );
        return {
          date: input.date,
          timezone,
          technicians: rows,
          unassigned: await Promise.all(unassignedJobs.map((job) => withClient(ctxBusinessId(ctx), job))),
        };
      }),

    // Create a NON-JOB block (break / time_off / meeting). Job blocks
    // are serviceRequests — create them via requests.create, not here.
    // Runs the conflict check: a break over a job, or time off that
    // collides with work, is refused unless acknowledged.
    create: adminProcedure
      .input(
        z.object({
          technicianId: z.number(),
          date: z.string(),
          startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "startTime must be HH:MM"),
          endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "endTime must be HH:MM"),
          type: z.enum(["break", "time_off", "meeting"]),
          notes: z.string().optional().nullable(),
          acknowledgeWarnings: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { timezone } = await getSchedulingSettings(ctxBusinessId(ctx));
        await assertPlacementOk({
        businessId: ctxBusinessId(ctx),
          technicianId: input.technicianId,
          date: /^\d{4}-\d{2}-\d{2}$/.test(input.date)
            ? input.date
            : dateKeyInZone(new Date(input.date), timezone),
          startTime: input.startTime,
          endTime: input.endTime,
          acknowledgeWarnings: input.acknowledgeWarnings,
        });
        const data = {
          technicianId: input.technicianId,
          serviceRequestId: null,
          date: dateInputToStored(input.date, timezone),
          startTime: input.startTime,
          endTime: input.endTime,
          type: input.type,
          notes: input.notes ?? null,
        };
        return db.createScheduleSlot({ ...data, businessId: ctxBusinessId(ctx) });
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          technicianId: z.number().optional(),
          date: z.string().optional(),
          startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "startTime must be HH:MM").optional(),
          endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "endTime must be HH:MM").optional(),
          type: z.enum(["break", "time_off", "meeting"]).optional(),
          notes: z.string().optional().nullable(),
          acknowledgeWarnings: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const slot = await db.getScheduleSlotById(ctxBusinessId(ctx), input.id);
        if (!slot) throw new TRPCError({ code: "NOT_FOUND", message: "Schedule slot not found" });
        const { timezone } = await getSchedulingSettings(ctxBusinessId(ctx));
        const effectiveTechnicianId = input.technicianId ?? slot.technicianId;
        const effectiveDate =
          input.date !== undefined
            ? /^\d{4}-\d{2}-\d{2}$/.test(input.date)
              ? input.date
              : dateKeyInZone(new Date(input.date), timezone)
            : dateKeyInZone(new Date(slot.date), timezone);
        const effectiveStart = input.startTime ?? slot.startTime;
        const effectiveEnd = input.endTime ?? slot.endTime;
        await assertPlacementOk({
        businessId: ctxBusinessId(ctx),
          technicianId: effectiveTechnicianId,
          date: effectiveDate,
          startTime: effectiveStart,
          endTime: effectiveEnd,
          excludeSlotId: input.id,
          acknowledgeWarnings: input.acknowledgeWarnings,
        });
        const data: {
          technicianId?: number;
          date?: Date;
          startTime?: string;
          endTime?: string;
          type?: "break" | "time_off" | "meeting";
          notes?: string | null;
        } = {};
        if (input.technicianId !== undefined) data.technicianId = input.technicianId;
        if (input.date !== undefined) data.date = dateInputToStored(input.date, timezone);
        if (input.startTime !== undefined) data.startTime = input.startTime;
        if (input.endTime !== undefined) data.endTime = input.endTime;
        if (input.type !== undefined) data.type = input.type;
        if (input.notes !== undefined) data.notes = input.notes;
        return db.updateScheduleSlot(ctxBusinessId(ctx), input.id, data);
      }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const slot = await db.getScheduleSlotById(ctxBusinessId(ctx), input.id);
      if (!slot) throw new TRPCError({ code: "NOT_FOUND", message: "Schedule slot not found" });
      return db.deleteScheduleSlot(ctxBusinessId(ctx), input.id);
    }),
  }),

  // Business Settings
  settings: router({
    get: protectedProcedure.query(({ ctx }) => db.getBusinessSettings(ctxBusinessId(ctx))),

    update: adminProcedure
      .input(
        z.object({
          businessName: z.string().optional().nullable(),
          phone: z.string().optional().nullable(),
          email: z.string().email().optional().nullable(),
          address: z.string().optional().nullable(),
          logo: z.string().optional().nullable(),
          taxRate: z.string().optional(),
          currency: z.string().optional(),
          timezone: z.string().optional(),
          workingHoursStart: z.string().optional(),
          workingHoursEnd: z.string().optional(),
          // Phase 2 (Stripe): cardFeeHandling defaults to "absorb" — the
          // business eats card fees, no surcharge. "pass_through" must only
          // be enabled by an explicit Lord decision. depositPercentage
          // defaults to 0 = no deposit requested.
          cardFeeHandling: z.enum(["absorb", "pass_through"]).optional(),
          depositPercentage: z.string().optional(),
          // Phase 2 (invoicing): days between overdue-payment reminders.
          // 0 = remind on every daily scheduler tick while overdue.
          overdueReminderDays: z.number().int().min(0).max(90).optional(),
        })
      )
      .mutation(({ ctx, input }) => db.upsertBusinessSettings(ctxBusinessId(ctx), input)),
  }),

  // Notifications
  notifications: router({
    list: protectedProcedure
      .input(
        z
          .object({
            recipientType: z.enum(["technician", "client", "admin"]).optional(),
            recipientId: z.number().optional(),
            isRead: z.boolean().optional(),
            type: z.enum(["job_assignment", "appointment_reminder", "payment_confirmation", "status_update", "general"]).optional(),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        // Non-admins see only their own notifications; admins see all.
        if (isBusinessAdmin(ctx.user)) return db.getNotifications(ctxBusinessId(ctx), input);
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        return db.getNotifications(ctxBusinessId(ctx), { ...input, recipientType: own.recipientType, recipientId: own.recipientId });
      }),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      const notification = await db.getNotificationById(ctxBusinessId(ctx), input.id);
      if (!isBusinessAdmin(ctx.user) && notification) {
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        if (notification.recipientType !== own.recipientType || notification.recipientId !== own.recipientId) {
          forbidden();
        }
      }
      return notification;
    }),

    unreadCount: protectedProcedure
      .input(
        z.object({
          recipientType: z.enum(["technician", "client", "admin"]),
          recipientId: z.number(),
        })
      )
      .query(async ({ ctx, input }) => {
        if (isBusinessAdmin(ctx.user)) return db.getUnreadNotificationCount(ctxBusinessId(ctx), input.recipientType, input.recipientId);
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        return db.getUnreadNotificationCount(ctxBusinessId(ctx), own.recipientType, own.recipientId);
      }),

    markRead: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      if (!isBusinessAdmin(ctx.user)) {
        const notification = await db.getNotificationById(ctxBusinessId(ctx), input.id);
        if (notification) {
          const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
          if (notification.recipientType !== own.recipientType || notification.recipientId !== own.recipientId) {
            forbidden();
          }
        }
      }
      return db.markNotificationRead(ctxBusinessId(ctx), input.id);
    }),

    markAllRead: protectedProcedure
      .input(
        z.object({
          recipientType: z.enum(["technician", "client", "admin"]),
          recipientId: z.number(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        if (isBusinessAdmin(ctx.user)) return db.markAllNotificationsRead(ctxBusinessId(ctx), input.recipientType, input.recipientId);
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        return db.markAllNotificationsRead(ctxBusinessId(ctx), own.recipientType, own.recipientId);
      }),

    delete: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      if (!isBusinessAdmin(ctx.user)) {
        const notification = await db.getNotificationById(ctxBusinessId(ctx), input.id);
        if (notification) {
          const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
          if (notification.recipientType !== own.recipientType || notification.recipientId !== own.recipientId) {
            forbidden();
          }
        }
      }
      return db.deleteNotification(ctxBusinessId(ctx), input.id);
    }),

    // Send a test notification
    send: adminProcedure
      .input(
        z.object({
          recipientType: z.enum(["technician", "client", "admin"]),
          recipientId: z.number(),
          type: z.enum(["job_assignment", "appointment_reminder", "payment_confirmation", "status_update", "general"]),
          title: z.string().min(1).max(255),
          message: z.string().min(1),
          relatedEntityType: z.string().optional(),
          relatedEntityId: z.number().optional(),
        })
      )
      .mutation(({ ctx, input }) => db.sendNotification(ctxBusinessId(ctx), input)),
  }),

  // Notification Preferences
  notificationPreferences: router({
    get: protectedProcedure
      .input(
        z.object({
          recipientType: z.enum(["technician", "client", "admin"]),
          recipientId: z.number(),
        })
      )
      .query(async ({ ctx, input }) => {
        if (isBusinessAdmin(ctx.user)) return db.getNotificationPreferences(ctxBusinessId(ctx), input.recipientType, input.recipientId);
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        return db.getNotificationPreferences(ctxBusinessId(ctx), own.recipientType, own.recipientId);
      }),

    update: protectedProcedure
      .input(
        z.object({
          recipientType: z.enum(["technician", "client", "admin"]),
          recipientId: z.number(),
          jobAssignments: z.boolean().optional(),
          appointmentReminders: z.boolean().optional(),
          paymentConfirmations: z.boolean().optional(),
          statusUpdates: z.boolean().optional(),
          reminderHoursBefore: z.number().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Non-admins may only change their own preferences.
        if (isBusinessAdmin(ctx.user)) {
          const { recipientType, recipientId, ...data } = input;
          return db.upsertNotificationPreferences(ctxBusinessId(ctx), recipientType, recipientId, data);
        }
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        const { recipientType: _ignoredType, recipientId: _ignoredId, ...data } = input;
        return db.upsertNotificationPreferences(ctxBusinessId(ctx), own.recipientType, own.recipientId, data);
      }),
  }),

  // Push Tokens
  pushTokens: router({
    register: protectedProcedure
      .input(
        z.object({
          recipientType: z.enum(["technician", "client", "admin"]),
          recipientId: z.number(),
          token: z.string().min(1),
          platform: z.enum(["ios", "android", "web"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Non-admins may only register tokens for themselves.
        if (isBusinessAdmin(ctx.user)) return db.registerPushToken(ctxBusinessId(ctx), { ...input, businessId: ctxBusinessId(ctx) });
        const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
        return db.registerPushToken(ctxBusinessId(ctx), { ...input, businessId: ctxBusinessId(ctx), recipientType: own.recipientType, recipientId: own.recipientId });
      }),

    deactivate: protectedProcedure.input(z.object({ token: z.string() })).mutation(async ({ ctx, input }) => {
      if (!isBusinessAdmin(ctx.user)) {
        const existing = await db.getPushTokenByToken(input.token);
        if (existing) {
          const own = await resolveOwnRecipient(ctxBusinessId(ctx), ctx.user);
          if (existing.recipientType !== own.recipientType || existing.recipientId !== own.recipientId) {
            forbidden();
          }
        }
      }
      return db.deactivatePushToken(input.token);
    }),
  }),

  // Recurring Services
  recurringServices: router({
    list: protectedProcedure
      .input(
        z
          .object({
            clientId: z.number().optional(),
            status: z.string().optional(),
          })
          .optional()
      )
      .query(({ ctx, input }) => db.getRecurringServices(ctxBusinessId(ctx), input)),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(({ ctx, input }) => db.getRecurringServiceById(ctxBusinessId(ctx), input.id)),

    create: adminProcedure
      .input(
        z.object({
          clientId: z.number(),
          categoryId: z.number().optional().nullable(),
          title: z.string().min(1).max(255),
          description: z.string().optional().nullable(),
          frequency: z.enum(["weekly", "biweekly", "monthly", "quarterly", "semiannually", "annually"]),
          dayOfWeek: z.number().optional().nullable(),
          dayOfMonth: z.number().optional().nullable(),
          monthOfYear: z.number().optional().nullable(),
          estimatedCost: z.string().optional().nullable(),
          address: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          startDate: z.string(),
          endDate: z.string().optional().nullable(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { startDate, endDate, ...rest } = input;
        return db.createRecurringService({ businessId: ctxBusinessId(ctx), ...rest,
          startDate: new Date(startDate),
          endDate: endDate ? new Date(endDate) : null,
          nextServiceDate: new Date(startDate),
        });
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          title: z.string().optional(),
          description: z.string().optional().nullable(),
          frequency: z.enum(["weekly", "biweekly", "monthly", "quarterly", "semiannually", "annually"]).optional(),
          dayOfWeek: z.number().optional().nullable(),
          dayOfMonth: z.number().optional().nullable(),
          monthOfYear: z.number().optional().nullable(),
          estimatedCost: z.string().optional().nullable(),
          address: z.string().optional().nullable(),
          notes: z.string().optional().nullable(),
          endDate: z.string().optional().nullable(),
          status: z.enum(["active", "paused", "completed", "cancelled"]).optional(),
        })
      )
      .mutation(({ ctx, input }) => {
        const { id, endDate, ...rest } = input;
        const data = {
          ...rest,
          ...(endDate !== undefined && { endDate: endDate ? new Date(endDate) : null }),
        };
        return db.updateRecurringService(ctxBusinessId(ctx), id, data);
      }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.deleteRecurringService(ctxBusinessId(ctx), input.id)),

    pause: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.pauseRecurringService(ctxBusinessId(ctx), input.id)),

    resume: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.resumeRecurringService(ctxBusinessId(ctx), input.id)),
  }),

  // Estimates (Phase 1) — staff side. All mutations are admin-only;
  // reads are protected (technicians can view, like invoices). Customer
  // approve/decline lives in the portal router (portal engineer) via
  // db.respondToEstimate — there is deliberately no staff approve here.
  // Totals are always recomputed server-side from the line items; client
  // input never carries totals.
  estimates: router({
    list: protectedProcedure
      .input(
        z
          .object({
            status: z.string().optional(),
            clientId: z.number().optional(),
          })
          .optional()
      )
      .query(({ ctx, input }) => db.getEstimates(ctxBusinessId(ctx), input)),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => getEstimateOrThrow(ctxBusinessId(ctx), input.id)),

    create: adminProcedure.input(estimateFieldsInput).mutation(async ({ ctx, input }) => {
      // Phase 8: the client must belong to the caller's business — a
      // foreign client id is NOT_FOUND, never leaked. Checked before any
      // number is burned on the per-business estimate counter.
      if (!(await db.getClientById(ctxBusinessId(ctx), input.clientId))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
      }
      // Phase 6: lines referencing a price book item are priced from
      // the CURRENT price book price (snapshot), not the caller's price.
      const resolvedItems = await resolvePriceBookPrices(ctxBusinessId(ctx), input.lineItems, { strict: true });
      const { items, totals } = totalsForEstimateInput({ ...input, lineItems: resolvedItems });
      const estimateNumber = await db.generateEstimateNumber(ctxBusinessId(ctx));
      return db.createEstimate({ businessId: ctxBusinessId(ctx), ...estimateDbFields(input),
        clientId: input.clientId,
        title: input.title,
        lineItems: items,
        estimateNumber,
        status: "draft",
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        taxRate: (input.taxRate ?? 0).toFixed(2),
        taxAmount: totals.taxAmount,
        depositAmount: totals.depositAmount,
        total: totals.total,
      });
    }),

    update: adminProcedure.input(estimateUpdateInput).mutation(async ({ ctx, input }) => {
      const { id, ...fields } = input;
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), id);
      if (current.status !== "draft") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only draft estimates can be edited" });
      }
      const moneyChanged =
        fields.lineItems !== undefined ||
        fields.discountAmount !== undefined ||
        fields.taxRate !== undefined ||
        fields.depositAmount !== undefined;
      const { lineItems: _lineItems, discountAmount: _discount, taxRate: _taxRate, depositAmount: _deposit, ...rest } = fields;
      const data: Partial<InsertEstimate> = { ...estimateDbFields(rest) };
      if (moneyChanged) {
        const merged = {
          lineItems:
            fields.lineItems !== undefined
              ? // Phase 6: re-price referenced lines from the current price book.
                await resolvePriceBookPrices(ctxBusinessId(ctx), fields.lineItems, { strict: true })
              : ((current.lineItems as EstimateLineItem[] | null) ?? []),
          discountAmount: fields.discountAmount ?? parseFloat(current.discountAmount),
          taxRate: fields.taxRate ?? parseFloat(current.taxRate),
          depositAmount: fields.depositAmount ?? parseFloat(current.depositAmount),
        };
        const { items, totals } = totalsForEstimateInput(merged);
        Object.assign(data, {
          lineItems: items,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          taxRate: (merged.taxRate ?? 0).toFixed(2),
          taxAmount: totals.taxAmount,
          depositAmount: totals.depositAmount,
          total: totals.total,
        });
      }
      return db.updateEstimate(ctxBusinessId(ctx), id, data);
    }),

    delete: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), input.id);
      if (current.status !== "draft") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only draft estimates can be deleted" });
      }
      return db.deleteEstimate(ctxBusinessId(ctx), input.id);
    }),

    send: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), input.id);
      assertEstimateTransition(current.status as EstimateStatus, "sent");
      const estimate = await db.sendEstimate(ctxBusinessId(ctx), input.id);
      // Phase 7: when SendGrid is configured the quote email is sent
      // for real; when not, the queued/logged behaviour in db.sendEstimate
      // stands and emailDelivery says so honestly.
      const emailDelivery = await sendEstimateEmail(ctxBusinessId(ctx), input.id);
      return { ...estimate, emailDelivery };
    }),

    markViewed: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), input.id);
      if (current.status === "viewed") return current;
      assertEstimateTransition(current.status as EstimateStatus, "viewed");
      return db.markEstimateViewed(ctxBusinessId(ctx), input.id);
    }),

    expire: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), input.id);
      assertEstimateTransition(current.status as EstimateStatus, "expired");
      return db.updateEstimate(ctxBusinessId(ctx), input.id, { status: "expired" });
    }),

    // Scheduler hook: expire every sent/viewed estimate past its expiry date.
    expireDue: adminProcedure.mutation(({ ctx }) => db.expireDueEstimates(ctxBusinessId(ctx))),

    convert: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), input.id);
      assertEstimateTransition(current.status as EstimateStatus, "converted");
      const result = await db.convertEstimate(ctxBusinessId(ctx), input.id);
      // Phase 10D — a job created from an estimate moves the lead
      // behind it to "contract" (best-effort, never fatal).
      await pipeline.onJobCreated(ctxBusinessId(ctx), result.serviceRequestId);
      return result;
    }),

    // Unanswered (sent/viewed, no response) estimates with age in days,
    // for the dashboard follow-up surface.
    unanswered: protectedProcedure.query(({ ctx }) => db.getUnansweredEstimates(ctxBusinessId(ctx))),

    remind: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const current = await getEstimateOrThrow(ctxBusinessId(ctx), input.id);
      if (current.status !== "sent" && current.status !== "viewed") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Cannot remind on an estimate with status "${current.status}"`,
        });
      }
      const queued = await db.queueEstimateReminder(ctxBusinessId(ctx), input.id);
      // Phase 7: a queued reminder is also re-sent by email when
      // SendGrid is configured (the quote email, sent again). When not
      // configured the queued/logged behaviour stands.
      const emailDelivery = queued?.sent ? await sendEstimateEmail(ctxBusinessId(ctx), input.id) : null;
      return { ...queued, emailDelivery };
    }),

    createFromTemplate: adminProcedure
      .input(
        z.object({
          templateId: z.number(),
          clientId: z.number(),
          title: z.string().min(1).max(255),
          categoryId: z.number().optional().nullable(),
          propertyAddress: z.string().optional().nullable(),
          propertyType: z.enum(["residential", "commercial"]).optional(),
          poNumber: z.string().max(100).optional().nullable(),
          billingContact: z.string().max(255).optional().nullable(),
          discountAmount: z.number().min(0).optional(),
          depositAmount: z.number().min(0).optional(),
          expiryDate: z.string().optional().nullable(),
          terms: z.string().optional().nullable(),
          internalNotes: z.string().optional().nullable(),
          customerNotes: z.string().optional().nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { templateId, ...fields } = input;
        const template = await db.getEstimateTemplateById(ctxBusinessId(ctx), templateId);
        if (!template) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate template not found" });
        // Phase 6 (the DoD hinge): template lines that reference a price
        // book item are priced from the CURRENT price book price, so a
        // price change flows into new quotes without editing the
        // template. Lines with no reference, or whose item is missing /
        // inactive, keep the template's stored price.
        const rawItems = (template.lineItems ?? []).map((item) => estimateLineItemSchema.parse(item));
        const items = await resolvePriceBookPrices(ctxBusinessId(ctx), rawItems, { strict: false });
        const taxRate = parseFloat(template.taxRate);
        const totals = computeEstimateTotals(items, {
          discountAmount: fields.discountAmount ?? 0,
          taxRatePct: taxRate,
          depositAmount: fields.depositAmount ?? 0,
        });
        const estimateNumber = await db.generateEstimateNumber(ctxBusinessId(ctx));
        return db.createEstimate({ businessId: ctxBusinessId(ctx), clientId: fields.clientId,
          categoryId: fields.categoryId ?? template.categoryId ?? null,
          title: fields.title,
          propertyAddress: fields.propertyAddress ?? null,
          propertyType: fields.propertyType ?? template.propertyType ?? "residential",
          poNumber: fields.poNumber ?? null,
          billingContact: fields.billingContact ?? null,
          lineItems: items,
          estimateNumber,
          status: "draft",
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          taxRate: taxRate.toFixed(2),
          taxAmount: totals.taxAmount,
          depositAmount: totals.depositAmount,
          total: totals.total,
          expiryDate: fields.expiryDate ? new Date(fields.expiryDate) : null,
          terms: fields.terms ?? template.terms ?? null,
          internalNotes: fields.internalNotes ?? null,
          customerNotes: fields.customerNotes ?? template.customerNotes ?? null,
        });
      }),

    templates: router({
      list: protectedProcedure.query(({ ctx }) => db.getEstimateTemplates(ctxBusinessId(ctx))),

      get: protectedProcedure.input(z.object({ id: z.number() })).query(({ ctx, input }) => db.getEstimateTemplateById(ctxBusinessId(ctx), input.id)),

      create: adminProcedure
        .input(
          z.object({
            name: z.string().min(1).max(255),
            category: z.string().max(100).optional().nullable(),
            categoryId: z.number().optional().nullable(),
            lineItems: z.array(estimateLineItemSchema).min(1),
            taxRate: z.number().min(0).max(100).optional(),
            terms: z.string().optional().nullable(),
            customerNotes: z.string().optional().nullable(),
            propertyType: z.enum(["residential", "commercial"]).optional(),
          })
        )
        .mutation(({ ctx, input }) => {
          const { taxRate, ...rest } = input;
          return db.createEstimateTemplate({ businessId: ctxBusinessId(ctx), ...rest,
            taxRate: (taxRate ?? 0).toFixed(2),
          });
        }),

      update: adminProcedure
        .input(
          z.object({
            id: z.number(),
            name: z.string().min(1).max(255).optional(),
            category: z.string().max(100).optional().nullable(),
            categoryId: z.number().optional().nullable(),
            lineItems: z.array(estimateLineItemSchema).min(1).optional(),
            taxRate: z.number().min(0).max(100).optional(),
            terms: z.string().optional().nullable(),
            customerNotes: z.string().optional().nullable(),
            propertyType: z.enum(["residential", "commercial"]).optional(),
          })
        )
        .mutation(({ ctx, input }) => {
          const { id, taxRate, ...rest } = input;
          return db.updateEstimateTemplate(ctxBusinessId(ctx), id, {
            ...rest,
            ...(taxRate !== undefined ? { taxRate: taxRate.toFixed(2) } : {}),
          });
        }),

      delete: adminProcedure.input(z.object({ id: z.number() })).mutation(({ ctx, input }) => db.deleteEstimateTemplate(ctxBusinessId(ctx), input.id)),
    }),
  }),

  // Time tracking (Phase 3) — clock-in / pause / resume / clock-out.
  // State machine (enforced here, not in the DB): clock-in from
  // not_started or clocked_out; pause only while clocked_in; resume only
  // while paused; clock-out only while clocked_in or paused. A
  // technician may only clock time on jobs assigned to their own
  // technician record; an admin may clock any job (recorded against the
  // job's assigned technician, or null when unassigned). First clock-in
  // stamps serviceRequests.actualStartTime; clock-out stamps
  // actualEndTime. Entries are append-only; `correct` (admin only) is
  // the sole fix-up path.
  timeTracking: router({
    clockIn: protectedProcedure
      .input(z.object({ jobId: z.number(), note: z.string().optional().nullable() }))
      .mutation(({ ctx, input }) => recordTimeEntry(ctx, input, "clock_in")),

    pause: protectedProcedure
      .input(z.object({ jobId: z.number(), note: z.string().optional().nullable() }))
      .mutation(({ ctx, input }) => recordTimeEntry(ctx, input, "pause")),

    resume: protectedProcedure
      .input(z.object({ jobId: z.number(), note: z.string().optional().nullable() }))
      .mutation(({ ctx, input }) => recordTimeEntry(ctx, input, "resume")),

    clockOut: protectedProcedure
      .input(z.object({ jobId: z.number(), note: z.string().optional().nullable() }))
      .mutation(({ ctx, input }) => recordTimeEntry(ctx, input, "clock_out")),

    listByJob: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
      await getJobReadableByStaff(ctx, input.jobId);
      const entries = await db.getJobTimeEntries(ctxBusinessId(ctx), input.jobId);
      return {
        jobId: input.jobId,
        entries,
        currentState: deriveClockState(entries),
        // Open clock-in counts up to now; pauses are excluded by construction.
        totalMinutes: computeWorkedMinutes(entries),
      };
    }),

    // Per-technician totals. Day = server-local calendar day, week =
    // Monday 00:00 to now (server local time; UTC on this VM). Segments
    // are clipped to each window, so a shift spanning midnight counts
    // its minutes on the right day.
    listByTechnician: protectedProcedure.input(z.object({ technicianId: z.number() })).query(async ({ ctx, input }) => {
      if (ctx.user.role === "technician") {
        const ownId = await getOwnTechnicianId(ctxBusinessId(ctx), ctx.user);
        if (ownId === null || ownId !== input.technicianId) forbidden();
      } else if (!isBusinessAdmin(ctx.user)) {
        forbidden();
      }
      const now = new Date();
      const entries = await db.getTimeEntriesByTechnician(ctxBusinessId(ctx), input.technicianId);
      const segments = timeSegments(entries, now);
      const startOfToday = new Date(now);
      startOfToday.setHours(0, 0, 0, 0);
      const startOfWeek = new Date(startOfToday);
      // Monday = 1 ... Sunday = 0; back up to Monday.
      startOfWeek.setDate(startOfWeek.getDate() - ((startOfWeek.getDay() + 6) % 7));
      return {
        technicianId: input.technicianId,
        entries,
        todayMinutes: minutesInWindow(segments, startOfToday, now),
        weekMinutes: minutesInWindow(segments, startOfWeek, now),
        totalMinutes: minutesInWindow(segments, new Date(0), now),
      };
    }),

    // Admin-only fix-up: adjust an entry's timestamp and/or note.
    correct: adminProcedure
      .input(
        z.object({
          id: z.number(),
          at: z.string().optional(),
          note: z.string().optional().nullable(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const entry = await db.getJobTimeEntryById(ctxBusinessId(ctx), input.id);
        if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Time entry not found" });
        const data: { at?: Date; note?: string | null } = {};
        if (input.at !== undefined) data.at = new Date(input.at);
        if (input.note !== undefined) data.note = input.note;
        await db.updateJobTimeEntry(ctxBusinessId(ctx), input.id, data);
      }),
  }),

  // Job checklists (Phase 3) — per-job task list. Required items gate
  // completion via requests.update; optional items are informational.
  jobChecklists: router({
    list: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
      await getJobReadableByStaff(ctx, input.jobId);
      return db.getJobChecklistItems(ctxBusinessId(ctx), input.jobId);
    }),

    add: protectedProcedure
      .input(z.object({ jobId: z.number(), label: z.string().min(1).max(255), required: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => {
        await getJobWritableByStaff(ctx, input.jobId);
        const existing = await db.getJobChecklistItems(ctxBusinessId(ctx), input.jobId);
        const sortOrder = existing.length > 0 ? Math.max(...existing.map((item) => item.sortOrder)) + 1 : 0;
        return db.createJobChecklistItem({ businessId: ctxBusinessId(ctx), jobId: input.jobId,
          label: input.label,
          required: input.required ?? false,
          done: false,
          sortOrder,
        });
      }),

    toggle: protectedProcedure
      .input(z.object({ id: z.number(), done: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        const item = await db.getJobChecklistItemById(ctxBusinessId(ctx), input.id);
        if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Checklist item not found" });
        await getJobWritableByStaff(ctx, item.jobId);
        await db.updateJobChecklistItem(ctxBusinessId(ctx), input.id, {
          done: input.done,
          doneBy: input.done ? ctx.user.id : null,
          doneAt: input.done ? new Date() : null,
        });
      }),

    remove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const item = await db.getJobChecklistItemById(ctxBusinessId(ctx), input.id);
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Checklist item not found" });
      await getJobWritableByStaff(ctx, item.jobId);
      await db.deleteJobChecklistItem(ctxBusinessId(ctx), input.id);
    }),
  }),

  // Job photos (Phase 3) — base64 upload, local-file storage (see
  // server/jobPhotos.ts). Files are served at /api/uploads/:key behind
  // the same staff session check as tRPC (server/_core/index.ts).
  // Removal is admin-only and deletes the file as well as the row.
  jobPhotos: router({
    list: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
      await getJobReadableByStaff(ctx, input.jobId);
      return db.getJobPhotos(ctxBusinessId(ctx), input.jobId);
    }),

    add: protectedProcedure
      .input(
        z.object({
          jobId: z.number(),
          base64: z.string().min(1),
          contentType: z.string().min(1),
          caption: z.string().optional().nullable(),
          stage: z.enum(["before", "during", "after"]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await getJobWritableByStaff(ctx, input.jobId);
        const id = await saveJobPhoto({
          businessId: ctxBusinessId(ctx),
          jobId: input.jobId,
          base64: input.base64,
          contentType: input.contentType,
          caption: input.caption ?? null,
          stage: input.stage,
          uploadedBy: ctx.user.id,
        });
        return db.getJobPhotoById(ctxBusinessId(ctx), id);
      }),

    remove: adminProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const photo = await db.getJobPhotoById(ctxBusinessId(ctx), input.id);
      if (!photo) throw new TRPCError({ code: "NOT_FOUND", message: "Photo not found" });
      await db.deleteJobPhoto(ctxBusinessId(ctx), input.id);
      await deleteJobPhotoFile(photo.storageKey, photo.businessId);
    }),
  }),

  // Job signatures (Phase 3) — customer sign-off captured on site as SVG
  // stroke data (react-native-svg). A signature is required before a job
  // can move to "completed". Re-signing adds a row; getByJob returns the
  // latest.
  jobSignatures: router({
    capture: protectedProcedure
      .input(
        z.object({
          jobId: z.number(),
          signerName: z.string().min(1).max(255),
          signatureData: z.string().min(1).max(100000),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await getJobWritableByStaff(ctx, input.jobId);
        return db.createJobSignature({ businessId: ctxBusinessId(ctx), jobId: input.jobId,
          signerName: input.signerName,
          signatureData: input.signatureData,
          signedAt: new Date(),
        });
      }),

    getByJob: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
      await getJobReadableByStaff(ctx, input.jobId);
      return db.getJobSignatureByJobId(ctxBusinessId(ctx), input.jobId);
    }),
  }),

  // Price book (Phase 6) — structured services/materials with standard
  // prices. Admin CRUD; staff list/search. Deleting a referenced item
  // is refused (returns {deleted:false}) — deactivate it instead, so
  // estimate history can never point at a vanished price.
  priceBook: router({
    list: protectedProcedure
      .input(
        z
          .object({
            search: z.string().optional(),
            category: z.string().optional(),
            type: z.enum(["service", "material"]).optional(),
            activeOnly: z.boolean().optional(),
          })
          .optional(),
      )
      .query(({ ctx, input }) => db.getPriceBookItems(ctxBusinessId(ctx), input ?? {})),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      // Null, never undefined, for a missing item (Phase 3 lesson).
      return (await db.getPriceBookItemById(ctxBusinessId(ctx), input.id)) ?? null;
    }),

    create: adminProcedure
      .input(
        z.object({
          type: z.enum(["service", "material"]),
          name: z.string().min(1).max(255),
          description: z.string().optional().nullable(),
          unit: z.string().max(50).optional(),
          unitPrice: z.number().min(0).max(1_000_000),
          labourRate: z.number().min(0).max(10000).optional().nullable(),
          markupPercent: z.number().min(0).max(1000).optional().nullable(),
          category: z.string().max(100).optional().nullable(),
          active: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const id = await db.createPriceBookItem({ businessId: ctxBusinessId(ctx), type: input.type,
          name: input.name,
          description: input.description ?? null,
          unit: input.unit ?? "each",
          unitPrice: input.unitPrice.toFixed(2),
          labourRate: input.labourRate != null ? input.labourRate.toFixed(2) : null,
          markupPercent: input.markupPercent != null ? input.markupPercent.toFixed(2) : null,
          category: input.category ?? null,
          active: input.active ?? true,
        });
        return db.getPriceBookItemById(ctxBusinessId(ctx), id);
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number(),
          type: z.enum(["service", "material"]).optional(),
          name: z.string().min(1).max(255).optional(),
          description: z.string().optional().nullable(),
          unit: z.string().max(50).optional(),
          unitPrice: z.number().min(0).max(1_000_000).optional(),
          labourRate: z.number().min(0).max(10000).optional().nullable(),
          markupPercent: z.number().min(0).max(1000).optional().nullable(),
          category: z.string().max(100).optional().nullable(),
          active: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { id, unitPrice, labourRate, markupPercent, ...rest } = input;
        const existing = await db.getPriceBookItemById(ctxBusinessId(ctx), id);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Price book item not found" });
        await db.updatePriceBookItem(ctxBusinessId(ctx), id, {
          ...rest,
          ...(unitPrice !== undefined ? { unitPrice: unitPrice.toFixed(2) } : {}),
          ...(labourRate !== undefined
            ? { labourRate: labourRate != null ? labourRate.toFixed(2) : null }
            : {}),
          ...(markupPercent !== undefined
            ? { markupPercent: markupPercent != null ? markupPercent.toFixed(2) : null }
            : {}),
        });
        return db.getPriceBookItemById(ctxBusinessId(ctx), id);
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const existing = await db.getPriceBookItemById(ctxBusinessId(ctx), input.id);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Price book item not found" });
        const deleted = await db.deletePriceBookItem(ctxBusinessId(ctx), input.id);
        return { deleted, referenced: !deleted };
      }),
  }),

  // Job costing (Phase 6) — manual material/other costs per job, plus
  // the margin endpoint. LABOUR is derived from Phase 3 time entries,
  // never stored: kind "labour" is rejected on add/update so it can
  // never double-count. Admins act on any job; a technician only on
  // jobs assigned to their own technician record.
  jobCosts: router({
    list: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
      await getJobReadableByStaff(ctx, input.jobId);
      return db.getJobCostEntries(ctxBusinessId(ctx), input.jobId);
    }),

    get: protectedProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
      const entry = await db.getJobCostEntryById(ctxBusinessId(ctx), input.id);
      if (!entry) return null;
      await getJobReadableByStaff(ctx, entry.jobId);
      return entry;
    }),

    add: protectedProcedure
      .input(
        z.object({
          jobId: z.number(),
          kind: z.enum(["material", "other"]),
          description: z.string().min(1).max(255),
          quantity: z.number().positive().max(10000).optional(),
          unitCost: z.number().min(0).max(1_000_000),
          technicianId: z.number().optional().nullable(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await getJobWritableByStaff(ctx, input.jobId);
        const quantity = input.quantity ?? 1;
        const totalCost = Math.round(quantity * input.unitCost * 100) / 100;
        const id = await db.createJobCostEntry({ businessId: ctxBusinessId(ctx), jobId: input.jobId,
          kind: input.kind,
          description: input.description,
          quantity: quantity.toFixed(2),
          unitCost: input.unitCost.toFixed(2),
          totalCost: totalCost.toFixed(2),
          technicianId: input.technicianId ?? null,
        });
        return db.getJobCostEntryById(ctxBusinessId(ctx), id);
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.number(),
          kind: z.enum(["material", "other"]).optional(),
          description: z.string().min(1).max(255).optional(),
          quantity: z.number().positive().max(10000).optional(),
          unitCost: z.number().min(0).max(1_000_000).optional(),
          technicianId: z.number().optional().nullable(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const entry = await db.getJobCostEntryById(ctxBusinessId(ctx), input.id);
        if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Job cost entry not found" });
        await getJobWritableByStaff(ctx, entry.jobId);
        const { id, quantity, unitCost, ...rest } = input;
        const newQuantity = quantity ?? parseFloat(entry.quantity);
        const newUnitCost = unitCost ?? parseFloat(entry.unitCost);
        const totalCost = Math.round(newQuantity * newUnitCost * 100) / 100;
        await db.updateJobCostEntry(ctxBusinessId(ctx), id, {
          ...rest,
          quantity: newQuantity.toFixed(2),
          unitCost: newUnitCost.toFixed(2),
          totalCost: totalCost.toFixed(2),
        });
        return db.getJobCostEntryById(ctxBusinessId(ctx), id);
      }),

    remove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const entry = await db.getJobCostEntryById(ctxBusinessId(ctx), input.id);
      if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Job cost entry not found" });
      await getJobWritableByStaff(ctx, entry.jobId);
      await db.deleteJobCostEntry(ctxBusinessId(ctx), input.id);
      return { deleted: true };
    }),

    margin: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
      const job = await getJobReadableByStaff(ctx, input.jobId);
      const [invoices, timeEntries, costEntries, technicians, settings] = await Promise.all([
        db.getInvoices(ctxBusinessId(ctx)),
        db.getJobTimeEntries(ctxBusinessId(ctx), input.jobId),
        db.getJobCostEntries(ctxBusinessId(ctx), input.jobId),
        db.getTechnicians(ctxBusinessId(ctx)),
        db.getBusinessSettings(ctxBusinessId(ctx)),
      ]);
      return computeJobMargin({
        jobId: input.jobId,
        job,
        invoices,
        timeEntries,
        costEntries,
        technicians,
        defaultLabourRate: settings?.defaultLabourRate ?? null,
      });
    }),
  }),

  // Reports (Phase 6) — all queries take explicit "YYYY-MM-DD" date
  // ranges and compute in the business timezone. Every report has a
  // sibling *Csv procedure returning {csv}. accountantExport (admin
  // only) dumps the underlying data for the business's accountant.
  reports: router({
    revenueByPeriod: protectedProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
      assertDateRange(input);
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const invoices = await db.getInvoices(ctxBusinessId(ctx));
      return revenueByPeriod(
        invoices,
        input.startDate,
        input.endDate,
        timezone,
        input.compareStartDate && input.compareEndDate
          ? { startDate: input.compareStartDate, endDate: input.compareEndDate }
          : null,
      );
    }),

    revenueByPeriodCsv: protectedProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
      assertDateRange(input);
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const invoices = await db.getInvoices(ctxBusinessId(ctx));
      const result = revenueByPeriod(
        invoices,
        input.startDate,
        input.endDate,
        timezone,
        input.compareStartDate && input.compareEndDate
          ? { startDate: input.compareStartDate, endDate: input.compareEndDate }
          : null,
      );
      return {
        csv: rowsToCsv(
          ["startDate", "endDate", "revenue", "invoiceCount", "comparisonStartDate", "comparisonEndDate", "comparisonRevenue", "comparisonInvoiceCount", "delta", "deltaPercent"],
          [[
            result.startDate,
            result.endDate,
            result.revenue,
            result.invoiceCount,
            result.comparison?.startDate ?? null,
            result.comparison?.endDate ?? null,
            result.comparison?.revenue ?? null,
            result.comparison?.invoiceCount ?? null,
            result.comparison?.delta ?? null,
            result.comparison?.deltaPercent ?? null,
          ]],
        ),
      };
    }),

    jobsByStatus: protectedProcedure.query(async ({ ctx }) => {
      const jobs = await db.getServiceRequests(ctxBusinessId(ctx));
      return jobsByStatus(jobs);
    }),

    jobsByStatusCsv: protectedProcedure.query(async ({ ctx }) => {
      const jobs = await db.getServiceRequests(ctxBusinessId(ctx));
      const rows = jobsByStatus(jobs);
      return { csv: rowsToCsv(["status", "count"], rows.map((r) => [r.status, r.count])) };
    }),

    jobsBySource: protectedProcedure.query(async ({ ctx }) => {
      const [jobs, maps] = await Promise.all([db.getServiceRequests(ctxBusinessId(ctx)), getJobSourceMaps(ctxBusinessId(ctx))]);
      return jobsBySource(jobs, maps.leadSourceByJobId, maps.convertedJobIds, maps.recurringJobIds);
    }),

    jobsBySourceCsv: protectedProcedure.query(async ({ ctx }) => {
      const [jobs, maps] = await Promise.all([db.getServiceRequests(ctxBusinessId(ctx)), getJobSourceMaps(ctxBusinessId(ctx))]);
      const rows = jobsBySource(jobs, maps.leadSourceByJobId, maps.convertedJobIds, maps.recurringJobIds);
      return { csv: rowsToCsv(["source", "count"], rows.map((r) => [r.source, r.count])) };
    }),

    quoteConversion: protectedProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
      assertDateRange(input);
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const estimates = await db.getEstimates(ctxBusinessId(ctx));
      return quoteConversion(estimates, input.startDate, input.endDate, timezone);
    }),

    quoteConversionCsv: protectedProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
      assertDateRange(input);
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const estimates = await db.getEstimates(ctxBusinessId(ctx));
      const result = quoteConversion(estimates, input.startDate, input.endDate, timezone);
      return {
        csv: rowsToCsv(
          ["startDate", "endDate", "created", "sent", "approved", "converted", "declined", "expired", "conversionRatePercent"],
          [[result.startDate, result.endDate, result.created, result.sent, result.approved, result.converted, result.declined, result.expired, result.conversionRate]],
        ),
      };
    }),

    technicianPerformance: protectedProcedure.query(async ({ ctx }) => {
      const [technicians, jobs, timeEntries, invoices, reviews] = await Promise.all([
        db.getTechnicians(ctxBusinessId(ctx)),
        db.getServiceRequests(ctxBusinessId(ctx)),
        db.getAllJobTimeEntries(ctxBusinessId(ctx)),
        db.getInvoices(ctxBusinessId(ctx)),
        db.getAllClientReviews(ctxBusinessId(ctx)),
      ]);
      return technicianPerformance(technicians, jobs, timeEntries, invoices, reviews);
    }),

    technicianPerformanceCsv: protectedProcedure.query(async ({ ctx }) => {
      const [technicians, jobs, timeEntries, invoices, reviews] = await Promise.all([
        db.getTechnicians(ctxBusinessId(ctx)),
        db.getServiceRequests(ctxBusinessId(ctx)),
        db.getAllJobTimeEntries(ctxBusinessId(ctx)),
        db.getInvoices(ctxBusinessId(ctx)),
        db.getAllClientReviews(ctxBusinessId(ctx)),
      ]);
      const rows = technicianPerformance(technicians, jobs, timeEntries, invoices, reviews);
      return {
        csv: rowsToCsv(
          ["technicianId", "technicianName", "jobs", "completedJobs", "hours", "revenue", "reviewCount", "averageRating"],
          rows.map((r) => [r.technicianId, r.technicianName, r.jobs, r.completedJobs, r.hours, r.revenue, r.reviewCount, r.averageRating]),
        ),
      };
    }),

    outstandingBalances: protectedProcedure.query(async ({ ctx }) => {
      const [invoices, clients] = await Promise.all([db.getInvoices(ctxBusinessId(ctx)), db.getClients(ctxBusinessId(ctx))]);
      return outstandingBalances(invoices, new Map(clients.map((c) => [c.id, c.name])));
    }),

    outstandingBalancesCsv: protectedProcedure.query(async ({ ctx }) => {
      const [invoices, clients] = await Promise.all([db.getInvoices(ctxBusinessId(ctx)), db.getClients(ctxBusinessId(ctx))]);
      const result = outstandingBalances(invoices, new Map(clients.map((c) => [c.id, c.name])));
      return {
        csv: rowsToCsv(
          ["invoiceId", "invoiceNumber", "clientId", "clientName", "total", "amountPaid", "balanceDue", "dueDate", "status", "daysOverdue"],
          result.rows.map((r) => [r.invoiceId, r.invoiceNumber, r.clientId, r.clientName, r.total, r.amountPaid, r.balanceDue, r.dueDate, r.status, r.daysOverdue]),
        ),
      };
    }),

    recurringRevenue: protectedProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
      assertDateRange(input);
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const [invoices, maps, services] = await Promise.all([
        db.getInvoices(ctxBusinessId(ctx)),
        getJobSourceMaps(ctxBusinessId(ctx)),
        db.getRecurringServices(ctxBusinessId(ctx)),
      ]);
      return recurringRevenue(invoices, maps.recurringJobIds, services, input.startDate, input.endDate, timezone);
    }),

    recurringRevenueCsv: protectedProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
      assertDateRange(input);
      const timezone = await getReportTimezone(ctxBusinessId(ctx));
      const [invoices, maps, services] = await Promise.all([
        db.getInvoices(ctxBusinessId(ctx)),
        getJobSourceMaps(ctxBusinessId(ctx)),
        db.getRecurringServices(ctxBusinessId(ctx)),
      ]);
      const result = recurringRevenue(invoices, maps.recurringJobIds, services, input.startDate, input.endDate, timezone);
      const rows: (string | number | null)[][] = [
        ["summary", result.startDate, result.endDate, result.revenue, result.invoiceCount, null, null, null, result.estimatedMonthlyRecurringRevenue],
        ...result.activeServices.map((s) => ["activeService", null, null, null, null, s.title, s.frequency, s.estimatedCost, null] as (string | number | null)[]),
      ];
      return {
        csv: rowsToCsv(
          ["section", "startDate", "endDate", "revenue", "invoiceCount", "title", "frequency", "estimatedCost", "estimatedMonthlyRecurringRevenue"],
          rows,
        ),
      };
    }),

    accountantExport: adminProcedure.query(async ({ ctx }) => {
      const [clients, invoices, payments, jobs] = await Promise.all([
        db.getClients(ctxBusinessId(ctx)),
        db.getInvoices(ctxBusinessId(ctx)),
        db.getPayments(ctxBusinessId(ctx)),
        db.getServiceRequests(ctxBusinessId(ctx)),
      ]);
      return {
        clientsCsv: clientsToCsv(clients),
        invoicesCsv: rowsToCsv(
          ["id", "invoiceNumber", "clientId", "serviceRequestId", "subtotal", "taxAmount", "total", "amountPaid", "status", "dueDate", "paidAt", "createdAt"],
          invoices.map((inv) => [
            inv.id,
            inv.invoiceNumber,
            inv.clientId,
            inv.serviceRequestId,
            inv.subtotal,
            inv.taxAmount,
            inv.total,
            inv.amountPaid,
            inv.status,
            inv.dueDate ? new Date(inv.dueDate).toISOString() : null,
            inv.paidAt ? new Date(inv.paidAt).toISOString() : null,
            new Date(inv.createdAt).toISOString(),
          ]),
        ),
        paymentsCsv: rowsToCsv(
          ["id", "invoiceId", "clientId", "amount", "method", "source", "status", "transactionId", "processedAt", "createdAt"],
          payments.map((p) => [
            p.id,
            p.invoiceId,
            p.clientId,
            p.amount,
            p.method,
            p.source,
            p.status,
            p.transactionId,
            p.processedAt ? new Date(p.processedAt).toISOString() : null,
            new Date(p.createdAt).toISOString(),
          ]),
        ),
        jobsCsv: rowsToCsv(
          ["id", "clientId", "title", "status", "priority", "technicianId", "scheduledDate", "estimatedCost", "actualCost", "createdAt"],
          jobs.map((j) => [
            j.id,
            j.clientId,
            j.title,
            j.status,
            j.priority,
            j.technicianId,
            j.scheduledDate ? new Date(j.scheduledDate).toISOString() : null,
            j.estimatedCost,
            j.actualCost,
            new Date(j.createdAt).toISOString(),
          ]),
        ),
      };
    }),
  }),
});

export type AppRouter = typeof appRouter;
