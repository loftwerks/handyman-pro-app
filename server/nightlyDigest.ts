/**
 * Phase 10E — nightly digest builder (generation only).
 *
 * The digest answers two questions for the owner, for one business
 * and one calendar date (in the BUSINESS timezone — the Phase 6
 * reports.ts pattern, never server-local time):
 *   (a) WHAT CAME IN — counts + itemised lists (id, title, link) of
 *       phone calls, new leads, bid opportunities, outbound messages,
 *       social posts drafted, review responses drafted, jobs
 *       completed, estimates/invoices created, payments received.
 *   (b) WHAT NEEDS THE OWNER — approvals pending (follow-up queue,
 *       social posts, review responses, job documents), deadlines in
 *       the next 7 days (bid due dates, estimate expiries, invoice
 *       overdue/due — all from real rows), urgent flags (uncompleted
 *       urgent calls, emergencies), unanswered estimates, overdue
 *       invoices. Each item carries its id + the action needed.
 *
 * Everything comes from real rows in the date window — never
 * invented, never sampled. There is NO closing-date field anywhere
 * in the data model, so no "closing dates" appear in the deadlines
 * list (a Saginaw-style closing would need a date column on the
 * opportunity/lead first — flagged in the notes, not faked).
 *
 * buildNightlyDigest is PURE (plain rows in, digest object out) so
 * it is unit-testable without a database. generateNightlyDigest
 * does the DB reads + the idempotent upsert (re-running returns the
 * stored digest unless forced). Scheduling the nightly run itself
 * is the coordinator's job — the scheduler tick calls
 * generateDailyDigestIfMissing best-effort (once per day per
 * business, deduped by the nightlyDigests row).
 *
 * The digest JSON is normalised on read (MySQL returns JSON columns
 * as strings — the Phase 10D lesson), so the API always returns a
 * real object, never a string.
 */
import * as db from "./db";
import { getBidOpportunities } from "./bidBoard";
import { getPhoneCalls } from "./receptionist";
import { getOutboundMessages } from "./followUp";
import { periodBounds } from "./reports";
import { dateKeyInZone } from "./scheduling";
import type {
  BidOpportunity,
  Estimate,
  Invoice,
  JobDocument,
  Lead,
  OutboundMessage,
  Payment,
  PhoneCall,
  ReviewResponse,
  ServiceRequest,
  SocialPost,
} from "../drizzle/schema";
import type { UnansweredEstimate } from "./db";

// ---------------------------------------------------------------------------
// Digest shape
// ---------------------------------------------------------------------------

export interface DigestItem {
  id: number;
  kind: string;
  title: string;
  link: string;
  detail?: string | null;
  /** What the owner needs to do about this item (needs-owner section). */
  action?: string | null;
  dueAt?: string | null;
}

export interface NightlyDigestData {
  businessId: number;
  date: string;
  generatedAt: string;
  cameIn: {
    phoneCalls: { count: number; byClassification: Record<string, number>; urgent: number; items: DigestItem[] };
    leads: { count: number; bySource: Record<string, number>; items: DigestItem[] };
    bidOpportunities: { newCount: number; newItems: DigestItem[]; dueSoon: DigestItem[] };
    outboundMessages: { sent: number; pendingApproval: number; items: DigestItem[] };
    socialPostsDrafted: DigestItem[];
    reviewResponsesDrafted: DigestItem[];
    jobsCompleted: DigestItem[];
    estimatesCreated: DigestItem[];
    invoicesCreated: DigestItem[];
    paymentsReceived: { count: number; total: string; items: DigestItem[] };
  };
  needsOwner: {
    approvals: {
      followUp: DigestItem[];
      socialPosts: DigestItem[];
      reviewResponses: DigestItem[];
      jobDocuments: DigestItem[];
      totalCount: number;
    };
    deadlines: DigestItem[];
    urgent: DigestItem[];
    unansweredEstimates: DigestItem[];
    overdueInvoices: DigestItem[];
  };
}

// ---------------------------------------------------------------------------
// Pure builder
// ---------------------------------------------------------------------------

export interface DigestInputs {
  businessId: number;
  date: string;
  generatedAt: Date;
  /** [start, end) UTC instants bounding the date in the business timezone. */
  windowStart: Date;
  windowEnd: Date;
  phoneCalls: PhoneCall[];
  leads: Lead[];
  bidOpportunities: BidOpportunity[];
  outboundMessages: OutboundMessage[];
  socialPosts: SocialPost[];
  reviewResponses: ReviewResponse[];
  jobs: ServiceRequest[];
  estimates: Estimate[];
  invoices: Invoice[];
  payments: Payment[];
  jobDocuments: JobDocument[];
  unansweredEstimates: UnansweredEstimate[];
  overdueInvoices: Invoice[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function inWindow(date: Date | string | null | undefined, start: Date, end: Date): boolean {
  if (!date) return false;
  const t = new Date(date).getTime();
  return t >= start.getTime() && t < end.getTime();
}

function toIso(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function countBy<T>(rows: T[], key: (row: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const k = key(row);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

function moneySum(rows: { amount: string | number }[]): string {
  const cents = rows.reduce((sum, r) => sum + Math.round((parseFloat(String(r.amount)) || 0) * 100), 0);
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * PURE: build the digest for one business + date from plain rows.
 * Rows outside the window are ignored for "what came in"; the
 * "needs the owner" section is a snapshot (pending approvals,
 * deadlines, urgent flags) as of generation time.
 */
export function buildNightlyDigest(input: DigestInputs): NightlyDigestData {
  const { windowStart, windowEnd } = input;
  const horizonEnd = new Date(windowEnd.getTime() + 7 * DAY_MS);

  // --- (a) WHAT CAME IN -------------------------------------------------
  const callsInWindow = input.phoneCalls.filter((c) => inWindow(c.startedAt ?? c.createdAt, windowStart, windowEnd));
  const leadsInWindow = input.leads.filter((l) => inWindow(l.createdAt, windowStart, windowEnd));
  const newOpps = input.bidOpportunities.filter((o) => inWindow(o.createdAt, windowStart, windowEnd));
  const oppsDueSoon = input.bidOpportunities.filter(
    (o) =>
      o.status !== "lost" &&
      o.status !== "expired" &&
      o.bidDueAt &&
      new Date(o.bidDueAt).getTime() > windowEnd.getTime() &&
      new Date(o.bidDueAt).getTime() <= horizonEnd.getTime(),
  );
  const messagesInWindow = input.outboundMessages.filter((m) => inWindow(m.createdAt, windowStart, windowEnd));
  const postsInWindow = input.socialPosts.filter((p) => inWindow(p.createdAt, windowStart, windowEnd));
  const responsesInWindow = input.reviewResponses.filter((r) => inWindow(r.createdAt, windowStart, windowEnd));
  const jobsCompleted = input.jobs.filter(
    (j) => j.status === "completed" && inWindow(j.actualEndTime ?? j.updatedAt, windowStart, windowEnd),
  );
  const estimatesInWindow = input.estimates.filter((e) => inWindow(e.createdAt, windowStart, windowEnd));
  const invoicesInWindow = input.invoices.filter((i) => inWindow(i.createdAt, windowStart, windowEnd));
  const paymentsInWindow = input.payments.filter(
    (p) => p.status === "completed" && inWindow(p.createdAt, windowStart, windowEnd),
  );

  // --- (b) WHAT NEEDS THE OWNER ----------------------------------------
  const followUpPending = input.outboundMessages.filter((m) => m.status === "pending_approval");
  const postsPending = input.socialPosts.filter((p) => p.status === "scheduled");
  const responsesPending = input.reviewResponses.filter((r) => r.status === "draft");
  const docsPending = input.jobDocuments.filter((d) => d.status === "draft");

  const deadlines: DigestItem[] = [];
  for (const opp of oppsDueSoon) {
    deadlines.push({
      id: opp.id,
      kind: "bid_due",
      title: `Bid due: ${opp.title} (${opp.agency})`,
      link: `/bid-board/${opp.id}`,
      detail: opp.location,
      action: "Bid due — submit the packet or decline the opportunity",
      dueAt: toIso(opp.bidDueAt),
    });
  }
  for (const estimate of input.estimates) {
    if (
      (estimate.status === "sent" || estimate.status === "viewed") &&
      estimate.expiryDate &&
      new Date(estimate.expiryDate).getTime() > windowEnd.getTime() &&
      new Date(estimate.expiryDate).getTime() <= horizonEnd.getTime()
    ) {
      deadlines.push({
        id: estimate.id,
        kind: "estimate_expiry",
        title: `Estimate ${estimate.estimateNumber} expires (${estimate.title})`,
        link: `/estimates/${estimate.id}`,
        detail: `Total $${estimate.total}`,
        action: "Estimate expires — follow up or re-quote before it lapses",
        dueAt: toIso(estimate.expiryDate),
      });
    }
  }
  for (const invoice of input.overdueInvoices) {
    const balance = Math.max(0, Math.round((Number(invoice.total) - Number(invoice.amountPaid ?? 0)) * 100) / 100);
    deadlines.push({
      id: invoice.id,
      kind: "invoice_overdue",
      title: `Invoice ${invoice.invoiceNumber} overdue — $${balance.toFixed(2)} due`,
      link: `/invoices/${invoice.id}`,
      detail: `Total $${invoice.total}, paid $${invoice.amountPaid ?? "0.00"}`,
      action: "Invoice overdue — collect payment",
      dueAt: toIso(invoice.dueDate),
    });
  }
  for (const invoice of input.invoices) {
    if (
      invoice.status === "sent" &&
      invoice.dueDate &&
      new Date(invoice.dueDate).getTime() > windowEnd.getTime() &&
      new Date(invoice.dueDate).getTime() <= horizonEnd.getTime()
    ) {
      deadlines.push({
        id: invoice.id,
        kind: "invoice_due",
        title: `Invoice ${invoice.invoiceNumber} due — $${invoice.total}`,
        link: `/invoices/${invoice.id}`,
        detail: null,
        action: "Invoice due within 7 days — payment expected",
        dueAt: toIso(invoice.dueDate),
      });
    }
  }
  deadlines.sort((a, b) => (a.dueAt ?? "").localeCompare(b.dueAt ?? ""));

  const urgent: DigestItem[] = [];
  for (const call of input.phoneCalls) {
    const isUrgentOpen = call.urgent && !call.completedAt;
    const isEmergencyToday =
      call.classification === "emergency" && inWindow(call.startedAt ?? call.createdAt, windowStart, windowEnd);
    if (!isUrgentOpen && !isEmergencyToday) continue;
    urgent.push({
      id: call.id,
      kind: "urgent_call",
      title: `Urgent call from ${call.callerName ?? call.callerNumber}${call.classification === "emergency" ? " (emergency)" : ""}`,
      link: `/receptionist/calls/${call.id}`,
      detail: call.summary ?? call.notes ?? null,
      action: "Urgent call needs a callback",
      dueAt: toIso(call.startedAt ?? call.createdAt),
    });
  }

  return {
    businessId: input.businessId,
    date: input.date,
    generatedAt: input.generatedAt.toISOString(),
    cameIn: {
      phoneCalls: {
        count: callsInWindow.length,
        byClassification: countBy(callsInWindow, (c) => c.classification),
        urgent: callsInWindow.filter((c) => c.urgent).length,
        items: callsInWindow.map((c) => ({
          id: c.id,
          kind: "phone_call",
          title: `Call from ${c.callerName ?? c.callerNumber} (${c.classification}${c.urgent ? ", urgent" : ""})`,
          link: `/receptionist/calls/${c.id}`,
          detail: c.summary ?? null,
          dueAt: toIso(c.startedAt ?? c.createdAt),
        })),
      },
      leads: {
        count: leadsInWindow.length,
        bySource: countBy(leadsInWindow, (l) => l.source),
        items: leadsInWindow.map((l) => ({
          id: l.id,
          kind: "lead",
          title: `New lead: ${l.name ?? "unnamed"} (source: ${l.source}, stage: ${l.status})`,
          link: `/leads/${l.id}`,
          detail: l.message ? l.message.slice(0, 120) : null,
          dueAt: toIso(l.createdAt),
        })),
      },
      bidOpportunities: {
        newCount: newOpps.length,
        newItems: newOpps.map((o) => ({
          id: o.id,
          kind: "bid_opportunity",
          title: `New bid: ${o.title} (${o.agency})`,
          link: `/bid-board/${o.id}`,
          detail: `${o.location} — due ${toIso(o.bidDueAt)?.slice(0, 10) ?? "?"}`,
          dueAt: toIso(o.bidDueAt),
        })),
        dueSoon: oppsDueSoon.map((o) => ({
          id: o.id,
          kind: "bid_opportunity",
          title: `Bid due soon: ${o.title} (${o.agency})`,
          link: `/bid-board/${o.id}`,
          detail: o.location,
          dueAt: toIso(o.bidDueAt),
        })),
      },
      outboundMessages: {
        sent: messagesInWindow.filter((m) => m.status === "sent").length,
        pendingApproval: messagesInWindow.filter((m) => m.status === "pending_approval").length,
        items: messagesInWindow.map((m) => ({
          id: m.id,
          kind: "outbound_message",
          title: `${m.kind} (${m.channel}) — ${m.status}`,
          link: `/follow-up/${m.id}`,
          detail: m.subject ?? null,
          dueAt: toIso(m.createdAt),
        })),
      },
      socialPostsDrafted: postsInWindow.map((p) => ({
        id: p.id,
        kind: "social_post",
        title: `Social post drafted for job ${p.jobId} (${p.platforms?.join(", ") ?? "—"})`,
        link: `/social-posts/${p.id}`,
        detail: p.body.slice(0, 120),
        dueAt: toIso(p.createdAt),
      })),
      reviewResponsesDrafted: responsesInWindow.map((r) => ({
        id: r.id,
        kind: "review_response",
        title: `Review reply drafted (review ${r.reviewId})`,
        link: `/review-responses/${r.id}`,
        detail: r.body.slice(0, 120),
        dueAt: toIso(r.createdAt),
      })),
      jobsCompleted: jobsCompleted.map((j) => ({
        id: j.id,
        kind: "job_completed",
        title: `Job completed: ${j.title}`,
        link: `/requests/${j.id}`,
        detail: j.completionNotes ?? null,
        dueAt: toIso(j.actualEndTime ?? j.updatedAt),
      })),
      estimatesCreated: estimatesInWindow.map((e) => ({
        id: e.id,
        kind: "estimate",
        title: `Estimate ${e.estimateNumber} created (${e.title}) — $${e.total}`,
        link: `/estimates/${e.id}`,
        detail: `Status: ${e.status}`,
        dueAt: toIso(e.createdAt),
      })),
      invoicesCreated: invoicesInWindow.map((i) => ({
        id: i.id,
        kind: "invoice",
        title: `Invoice ${i.invoiceNumber} created — $${i.total} (${i.status})`,
        link: `/invoices/${i.id}`,
        detail: null,
        dueAt: toIso(i.createdAt),
      })),
      paymentsReceived: {
        count: paymentsInWindow.length,
        total: moneySum(paymentsInWindow),
        items: paymentsInWindow.map((p) => ({
          id: p.id,
          kind: "payment",
          title: `Payment received: $${p.amount} (${p.method ?? p.source ?? "—"})`,
          link: `/invoices/${p.invoiceId}`,
          detail: `Invoice ${p.invoiceId}`,
          dueAt: toIso(p.createdAt),
        })),
      },
    },
    needsOwner: {
      approvals: {
        followUp: followUpPending.map((m) => ({
          id: m.id,
          kind: "outbound_message",
          title: `${m.kind} (${m.channel}) awaiting approval`,
          link: `/follow-up/${m.id}`,
          detail: m.subject ?? null,
          action: "Approve or decline this follow-up before anything is sent",
        })),
        socialPosts: postsPending.map((p) => ({
          id: p.id,
          kind: "social_post",
          title: `Social post scheduled for job ${p.jobId} awaiting approval`,
          link: `/social-posts/${p.id}`,
          detail: p.body.slice(0, 120),
          action: "Approve or decline this post before it goes out",
        })),
        reviewResponses: responsesPending.map((r) => ({
          id: r.id,
          kind: "review_response",
          title: `Review reply draft (review ${r.reviewId}) awaiting approval`,
          link: `/review-responses/${r.id}`,
          detail: r.body.slice(0, 120),
          action: "Approve or decline this reply before it is sent",
        })),
        jobDocuments: docsPending.map((d) => ({
          id: d.id,
          kind: "job_document",
          title: `${d.title} awaiting approval`,
          link: `/requests/${d.jobId}`,
          detail: `Status: ${d.status}`,
          action: "Approve or void this document before it is sent",
        })),
        totalCount: followUpPending.length + postsPending.length + responsesPending.length + docsPending.length,
      },
      deadlines,
      urgent,
      unansweredEstimates: input.unansweredEstimates.map((e) => ({
        id: e.id,
        kind: "estimate",
        title: `Estimate ${e.estimateNumber} unanswered (${e.ageDays} days, ${e.title})`,
        link: `/estimates/${e.id}`,
        detail: `Total $${e.total}`,
        action: "Estimate unanswered — follow up with the client",
      })),
      overdueInvoices: input.overdueInvoices.map((i) => ({
        id: i.id,
        kind: "invoice",
        title: `Invoice ${i.invoiceNumber} overdue — $${Math.max(0, Math.round((Number(i.total) - Number(i.amountPaid ?? 0)) * 100) / 100).toFixed(2)} due`,
        link: `/invoices/${i.id}`,
        detail: `Total $${i.total}, paid $${i.amountPaid ?? "0.00"}`,
        action: "Invoice overdue — collect payment",
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// Orchestration (DB reads + idempotent store)
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" key of a Date in the business timezone. */
export function todayKeyInZone(timeZone: string, now: Date = new Date()): string {
  return dateKeyInZone(now, timeZone);
}

export interface GenerateDigestOptions {
  force?: boolean;
  generatedByUserId?: number | null;
  now?: Date;
}

export interface GenerateDigestResult {
  digest: NightlyDigestData;
  /** False when an existing stored digest was returned (idempotent path). */
  created: boolean;
  /** True when an existing digest was replaced (force path). */
  replaced: boolean;
}

/**
 * Generate (or return the stored) digest for a business + date.
 * Idempotent per (businessId, date): without force, a stored digest
 * is returned as-is; with force it regenerates and replaces.
 * Throws on a malformed date.
 */
export async function generateNightlyDigest(
  businessId: number,
  date: string,
  opts: GenerateDigestOptions = {},
): Promise<GenerateDigestResult> {
  if (!DATE_RE.test(date)) throw new Error(`Invalid digest date "${date}" — expected YYYY-MM-DD`);
  const now = opts.now ?? new Date();
  if (!opts.force) {
    const existing = await db.getNightlyDigestByDate(businessId, date);
    if (existing?.digest) {
      return { digest: existing.digest as unknown as NightlyDigestData, created: false, replaced: false };
    }
  }

  const settings = await db.getBusinessSettings(businessId);
  const timeZone = settings?.timezone ?? "America/New_York";
  const bounds = periodBounds(date, date, timeZone);

  const [
    phoneCalls,
    leads,
    bidOpportunities,
    outboundMessages,
    socialPosts,
    reviewResponses,
    jobs,
    estimates,
    invoices,
    payments,
    jobDocuments,
    unansweredEstimates,
    overdueInvoices,
  ] = await Promise.all([
    getPhoneCalls(businessId),
    db.getLeads(businessId),
    getBidOpportunities(businessId),
    getOutboundMessages(businessId),
    db.getSocialPosts(businessId),
    db.getReviewResponses(businessId),
    db.getServiceRequests(businessId),
    db.getEstimates(businessId),
    db.getInvoices(businessId),
    db.getPayments(businessId),
    db.getJobDocuments(businessId),
    db.getUnansweredEstimates(businessId),
    db.getOverdueInvoices(businessId),
  ]);

  const digest = buildNightlyDigest({
    businessId,
    date,
    generatedAt: now,
    windowStart: bounds.start,
    windowEnd: bounds.end,
    phoneCalls,
    leads,
    bidOpportunities,
    outboundMessages,
    socialPosts,
    reviewResponses,
    jobs,
    estimates,
    invoices,
    payments,
    jobDocuments,
    unansweredEstimates,
    overdueInvoices,
  });

  const stored = await db.upsertNightlyDigest(
    businessId,
    date,
    digest as unknown as Record<string, unknown>,
    opts.generatedByUserId ?? null,
  );
  return { digest, created: stored.created, replaced: !stored.created };
}

/** Latest stored digest for the business (any date), or null. */
export async function getLatestDigest(businessId: number) {
  const row = await db.getLatestNightlyDigest(businessId);
  return row?.digest ? (row.digest as unknown as NightlyDigestData) : null;
}

/**
 * Best-effort daily digest for the scheduler tick: generates today's
 * digest only when no row exists for today yet (idempotent dedupe
 * via the nightlyDigests row). Never throws — the tick must survive
 * a digest failure. Returns true when a digest was newly created.
 */
export async function generateDailyDigestIfMissing(businessId: number, now: Date = new Date()): Promise<boolean> {
  try {
    const settings = await db.getBusinessSettings(businessId);
    const timeZone = settings?.timezone ?? "America/New_York";
    const result = await generateNightlyDigest(businessId, todayKeyInZone(timeZone, now), { now });
    return result.created;
  } catch (error) {
    console.error(`[NightlyDigest] Daily digest failed for business ${businessId}:`, error);
    return false;
  }
}
