/**
 * Phase 6 — price book / job costing / reports: PURE logic, no DB access.
 *
 * Kept in its own module (like server/estimates.ts, server/crm.ts,
 * server/timeMath.ts) so the routers, the seed script and the tests all
 * import the same code and a rule cannot drift between the API and the
 * tests. The routers fetch rows through server/db.ts and hand plain
 * arrays to these functions.
 *
 * TIMEZONE RULE (Phase 3/4 lesson): every period bound is computed in
 * the BUSINESS timezone from businessSettings (default
 * America/New_York), NEVER in server-local time. Inputs are calendar
 * dates ("YYYY-MM-DD"); the period is [local midnight on startDate,
 * local midnight on the day after endDate) — an inclusive date range.
 *
 * MONEY: decimals arrive from MySQL as strings; all math here is in
 * integer cents (no float drift) and formatted back to "0.00" strings.
 */

import { computeWorkedMinutes } from "./timeMath";
import { dateKeyInZone, nextDateStr, zonedTimeToUtc } from "./scheduling";

// ---------------------------------------------------------------------------
// Money helpers
// ---------------------------------------------------------------------------

export const toCents = (dollars: number | string | null | undefined): number =>
  Math.round((typeof dollars === "string" ? parseFloat(dollars) : Number(dollars ?? 0)) * 100);

export const fromCents = (cents: number): string => (cents / 100).toFixed(2);

/** Parse a MySQL decimal (string) / number / null into a plain number. */
export function num(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "string" ? parseFloat(value) : value;
  return Number.isNaN(n) ? 0 : n;
}

// ---------------------------------------------------------------------------
// Period bounds (business timezone)
// ---------------------------------------------------------------------------

export interface PeriodBounds {
  start: Date;
  end: Date;
}

/**
 * [start, end) UTC instants bounding an inclusive "YYYY-MM-DD" date
 * range in `timeZone`: local midnight on startDate to local midnight on
 * the day after endDate. A row dated by an instant inside [start, end)
 * belongs to the period, in every zone.
 */
export function periodBounds(startDate: string, endDate: string, timeZone: string): PeriodBounds {
  if (endDate < startDate) throw new Error(`endDate ${endDate} is before startDate ${startDate}`);
  return {
    start: zonedTimeToUtc(startDate, "00:00", timeZone),
    end: zonedTimeToUtc(nextDateStr(endDate), "00:00", timeZone),
  };
}

/** "YYYY-MM-DD" key of a Date in the business timezone (for grouping). */
export function periodKey(date: Date | string | null | undefined, timeZone: string): string | null {
  if (!date) return null;
  return dateKeyInZone(new Date(date), timeZone);
}

function inBounds(date: Date | string | null | undefined, bounds: PeriodBounds): boolean {
  if (!date) return false;
  const t = new Date(date).getTime();
  return t >= bounds.start.getTime() && t < bounds.end.getTime();
}

// ---------------------------------------------------------------------------
// CSV (hand-rolled, no new deps — same pattern as server/crm.ts)
// ---------------------------------------------------------------------------

export function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Serialise rows to CSV: header + one row per entry, columns in order. */
export function rowsToCsv(columns: string[], rows: (string | number | null | undefined)[][]): string {
  const lines = [columns.map(escapeCsvField).join(",")];
  for (const row of rows) lines.push(row.map(escapeCsvField).join(","));
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Revenue by period
// ---------------------------------------------------------------------------

export interface InvoiceLike {
  id: number;
  total: string | number;
  amountPaid?: string | number | null;
  status: string;
  paidAt?: Date | string | null;
  createdAt: Date | string;
  dueDate?: Date | string | null;
  clientId?: number;
  serviceRequestId?: number | null;
  invoiceNumber?: string;
}

/** Effective payment date: paidAt when set, otherwise createdAt (same rule as dashboard stats). */
export function effectivePaidDate(invoice: InvoiceLike): Date {
  return new Date(invoice.paidAt ?? invoice.createdAt);
}

export interface RevenuePeriodResult {
  startDate: string;
  endDate: string;
  revenue: string;
  invoiceCount: number;
  comparison: {
    startDate: string;
    endDate: string;
    revenue: string;
    invoiceCount: number;
    delta: string;
    deltaPercent: number | null;
  } | null;
}

/**
 * Paid-invoice revenue inside a period, with an optional prior-period
 * comparison. Only status "paid" counts; the date used is the effective
 * payment date (paidAt, falling back to createdAt).
 */
export function revenueByPeriod(
  invoices: InvoiceLike[],
  startDate: string,
  endDate: string,
  timeZone: string,
  compare?: { startDate: string; endDate: string } | null,
): RevenuePeriodResult {
  const bounds = periodBounds(startDate, endDate, timeZone);
  const paid = invoices.filter((inv) => inv.status === "paid");
  const inPeriod = paid.filter((inv) => inBounds(effectivePaidDate(inv), bounds));
  const revenueCents = inPeriod.reduce((sum, inv) => sum + toCents(inv.total), 0);
  let comparison: RevenuePeriodResult["comparison"] = null;
  if (compare) {
    const cBounds = periodBounds(compare.startDate, compare.endDate, timeZone);
    const cInPeriod = paid.filter((inv) => inBounds(effectivePaidDate(inv), cBounds));
    const cRevenueCents = cInPeriod.reduce((sum, inv) => sum + toCents(inv.total), 0);
    comparison = {
      startDate: compare.startDate,
      endDate: compare.endDate,
      revenue: fromCents(cRevenueCents),
      invoiceCount: cInPeriod.length,
      delta: fromCents(revenueCents - cRevenueCents),
      deltaPercent: cRevenueCents === 0 ? null : Number((((revenueCents - cRevenueCents) / cRevenueCents) * 100).toFixed(1)),
    };
  }
  return {
    startDate,
    endDate,
    revenue: fromCents(revenueCents),
    invoiceCount: inPeriod.length,
    comparison,
  };
}

// ---------------------------------------------------------------------------
// Jobs by status / by source
// ---------------------------------------------------------------------------

export interface JobLike {
  id: number;
  clientId: number;
  status: string;
  technicianId?: number | null;
  scheduledDate?: Date | string | null;
  createdAt?: Date | string;
}

export function jobsByStatus(jobs: JobLike[]): { status: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const job of jobs) counts.set(job.status, (counts.get(job.status) ?? 0) + 1);
  return [...counts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status));
}

/**
 * How a job originated, from what the data actually records — never
 * invented. A lead linked to the job wins (its source: booking |
 * portal | manual); next, an estimate converted into this job
 * ("estimate"); next, a recurring-service instance that generated it
 * ("recurring"); otherwise "unknown". A job can only have one source:
 * leads.convert and convertEstimate both create the job, and the
 * scheduler creates recurring jobs, so the precedence above is
 * unambiguous in practice.
 */
export function jobSource(
  job: JobLike,
  leadSourceByJobId: Map<number, string>,
  convertedJobIds: Set<number>,
  recurringJobIds: Set<number>,
): string {
  const leadSource = leadSourceByJobId.get(job.id);
  if (leadSource) return leadSource;
  if (convertedJobIds.has(job.id)) return "estimate";
  if (recurringJobIds.has(job.id)) return "recurring";
  return "unknown";
}

export function jobsBySource(
  jobs: JobLike[],
  leadSourceByJobId: Map<number, string>,
  convertedJobIds: Set<number>,
  recurringJobIds: Set<number>,
): { source: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    const source = jobSource(job, leadSourceByJobId, convertedJobIds, recurringJobIds);
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

// ---------------------------------------------------------------------------
// Quote conversion
// ---------------------------------------------------------------------------

export interface EstimateLike {
  id: number;
  status: string;
  createdAt: Date | string;
  sentAt?: Date | string | null;
  convertedServiceRequestId?: number | null;
}

export interface QuoteConversionResult {
  startDate: string;
  endDate: string;
  created: number;
  sent: number;
  approved: number;
  converted: number;
  declined: number;
  expired: number;
  conversionRate: number | null;
}

/**
 * Estimates created in the period: how many were sent, approved,
 * converted, declined, expired. "Sent" = the estimate left draft
 * (sentAt set, or a status past draft). Conversion rate =
 * (approved + converted) / sent, null when nothing was sent — an
 * approved estimate counts as converted business even before the job
 * is created, so approved and converted are both in the numerator.
 */
export function quoteConversion(
  estimates: EstimateLike[],
  startDate: string,
  endDate: string,
  timeZone: string,
): QuoteConversionResult {
  const bounds = periodBounds(startDate, endDate, timeZone);
  const inPeriod = estimates.filter((e) => inBounds(e.createdAt, bounds));
  const sentStatuses = new Set(["sent", "viewed", "approved", "declined", "expired", "converted"]);
  const sent = inPeriod.filter((e) => e.sentAt != null || sentStatuses.has(e.status)).length;
  const approved = inPeriod.filter((e) => e.status === "approved").length;
  const converted = inPeriod.filter((e) => e.status === "converted").length;
  const declined = inPeriod.filter((e) => e.status === "declined").length;
  const expired = inPeriod.filter((e) => e.status === "expired").length;
  return {
    startDate,
    endDate,
    created: inPeriod.length,
    sent,
    approved,
    converted,
    declined,
    expired,
    conversionRate: sent === 0 ? null : Number((((approved + converted) / sent) * 100).toFixed(1)),
  };
}

// ---------------------------------------------------------------------------
// Technician performance
// ---------------------------------------------------------------------------

export interface TechnicianLike {
  id: number;
  name: string;
  hourlyRate?: string | number | null;
}

export interface TimeEntryLike {
  id: number;
  jobId: number;
  technicianId?: number | null;
  type: string;
  at: Date | string;
}

export interface ReviewLike {
  serviceRequestId: number;
  rating: number;
}

export interface TechnicianPerformanceRow {
  technicianId: number;
  technicianName: string;
  jobs: number;
  completedJobs: number;
  hours: number;
  revenue: string;
  reviewCount: number;
  averageRating: number | null;
}

/**
 * Per technician: jobs assigned, jobs completed, billable hours (from
 * Phase 3 time entries — entries with no technicianId are attributed
 * to the job's assigned technician), revenue (paid-invoice totals on
 * their jobs), and ratings (client reviews on their jobs). Hours are
 * computed per job with computeWorkedMinutes so pauses are excluded
 * and open clock-ins count up to `now`.
 */
export function technicianPerformance(
  technicians: TechnicianLike[],
  jobs: JobLike[],
  timeEntries: TimeEntryLike[],
  invoices: InvoiceLike[],
  reviews: ReviewLike[],
  now: Date = new Date(),
): TechnicianPerformanceRow[] {
  const jobsByTech = new Map<number, JobLike[]>();
  for (const job of jobs) {
    if (job.technicianId == null) continue;
    const list = jobsByTech.get(job.technicianId) ?? [];
    list.push(job);
    jobsByTech.set(job.technicianId, list);
  }
  const entriesByJob = new Map<number, TimeEntryLike[]>();
  for (const entry of timeEntries) {
    const list = entriesByJob.get(entry.jobId) ?? [];
    list.push(entry);
    entriesByJob.set(entry.jobId, list);
  }
  // Minutes per technician: entries carry their own technicianId; an
  // entry with none belongs to the job's assigned technician.
  const minutesByTech = new Map<number, number>();
  for (const [jobId, entries] of entriesByJob) {
    const job = jobs.find((j) => j.id === jobId);
    const minutes = computeWorkedMinutes(
      [...entries].sort(
        (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
      ) as { at: Date; type: "clock_in" | "pause" | "resume" | "clock_out" }[],
      now,
    );
    // Attribute the job's minutes to the technician(s) who worked it:
    // entries with a technicianId split by entry count is overkill —
    // attribute the whole job to each distinct technician on its
    // entries, falling back to the job's assignee.
    const techIds = new Set<number>();
    for (const e of entries) if (e.technicianId != null) techIds.add(e.technicianId);
    if (techIds.size === 0 && job?.technicianId != null) techIds.add(job.technicianId);
    for (const techId of techIds) {
      minutesByTech.set(techId, (minutesByTech.get(techId) ?? 0) + minutes);
    }
  }
  const paidByJob = new Map<number, number>();
  for (const inv of invoices) {
    if (inv.status !== "paid" || inv.serviceRequestId == null) continue;
    paidByJob.set(inv.serviceRequestId, (paidByJob.get(inv.serviceRequestId) ?? 0) + toCents(inv.total));
  }
  const reviewsByJob = new Map<number, number[]>();
  for (const review of reviews) {
    const list = reviewsByJob.get(review.serviceRequestId) ?? [];
    list.push(review.rating);
    reviewsByJob.set(review.serviceRequestId, list);
  }
  return technicians.map((tech) => {
    const techJobs = jobsByTech.get(tech.id) ?? [];
    const jobIds = new Set(techJobs.map((j) => j.id));
    const revenueCents = techJobs.reduce((sum, j) => sum + (paidByJob.get(j.id) ?? 0), 0);
    const ratings = techJobs.flatMap((j) => reviewsByJob.get(j.id) ?? []);
    return {
      technicianId: tech.id,
      technicianName: tech.name,
      jobs: techJobs.length,
      completedJobs: techJobs.filter((j) => j.status === "completed").length,
      hours: Math.round(((minutesByTech.get(tech.id) ?? 0) / 60) * 100) / 100,
      revenue: fromCents(revenueCents),
      reviewCount: ratings.length,
      averageRating:
        ratings.length === 0
          ? null
          : Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100,
    };
  });
}

// ---------------------------------------------------------------------------
// Outstanding / overdue balances
// ---------------------------------------------------------------------------

export interface OutstandingRow {
  invoiceId: number;
  invoiceNumber: string;
  clientId: number;
  clientName: string | null;
  total: string;
  amountPaid: string;
  balanceDue: string;
  dueDate: string | null;
  status: string;
  daysOverdue: number | null;
}

export interface OutstandingBalancesResult {
  rows: OutstandingRow[];
  count: number;
  totalBalance: string;
  overdueCount: number;
  overdueBalance: string;
}

/**
 * Open invoices (sent + overdue): balance due = total − amountPaid.
 * "Overdue" here reuses the Phase 2 rule — status "overdue" only; a
 * sent invoice past its due date is listed with daysOverdue set but
 * does NOT count in overdueCount until the scheduler flips it (see
 * markOverdueInvoices), so the report never disagrees with the
 * invoice list. daysOverdue is whole days past dueDate, null when
 * not yet due.
 */
export function outstandingBalances(
  invoices: InvoiceLike[],
  clientNameById: Map<number, string>,
  now: Date = new Date(),
): OutstandingBalancesResult {
  const open = invoices.filter((inv) => inv.status === "sent" || inv.status === "overdue");
  const rows: OutstandingRow[] = open.map((inv) => {
    const balanceCents = toCents(inv.total) - toCents(inv.amountPaid);
    const due = inv.dueDate ? new Date(inv.dueDate) : null;
    const daysOverdue =
      due && due.getTime() < now.getTime()
        ? Math.floor((now.getTime() - due.getTime()) / (24 * 60 * 60 * 1000))
        : null;
    return {
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber ?? "",
      clientId: inv.clientId ?? 0,
      clientName: clientNameById.get(inv.clientId ?? -1) ?? null,
      total: fromCents(toCents(inv.total)),
      amountPaid: fromCents(toCents(inv.amountPaid)),
      balanceDue: fromCents(balanceCents),
      dueDate: due ? due.toISOString() : null,
      status: inv.status,
      daysOverdue,
    };
  });
  rows.sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  const overdueRows = rows.filter((r) => r.status === "overdue");
  return {
    rows,
    count: rows.length,
    totalBalance: fromCents(rows.reduce((sum, r) => sum + toCents(r.balanceDue), 0)),
    overdueCount: overdueRows.length,
    overdueBalance: fromCents(overdueRows.reduce((sum, r) => sum + toCents(r.balanceDue), 0)),
  };
}

// ---------------------------------------------------------------------------
// Recurring-service revenue
// ---------------------------------------------------------------------------

export interface RecurringServiceLike {
  id: number;
  clientId: number;
  title: string;
  frequency: string;
  estimatedCost?: string | number | null;
  status: string;
}

export interface RecurringRevenueResult {
  startDate: string;
  endDate: string;
  revenue: string;
  invoiceCount: number;
  activeServices: { id: number; title: string; frequency: string; estimatedCost: string; clientId: number }[];
  /** Monthly equivalent of the active services' estimated prices. */
  estimatedMonthlyRecurringRevenue: string;
}

const FREQUENCY_MONTHS: Record<string, number> = {
  weekly: 52 / 12,
  biweekly: 26 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  semiannually: 1 / 6,
  annually: 1 / 12,
};

/**
 * Revenue actually collected in the period from jobs that originated
 * as recurring-service instances (paid invoices on those jobs), plus
 * the active recurring book and its monthly equivalent. A recurring
 * job with no invoice yet contributes nothing to `revenue` — the
 * figure is collected money, not expected money.
 */
export function recurringRevenue(
  invoices: InvoiceLike[],
  recurringJobIds: Set<number>,
  recurringServices: RecurringServiceLike[],
  startDate: string,
  endDate: string,
  timeZone: string,
): RecurringRevenueResult {
  const bounds = periodBounds(startDate, endDate, timeZone);
  const inPeriod = invoices.filter(
    (inv) =>
      inv.status === "paid" &&
      inv.serviceRequestId != null &&
      recurringJobIds.has(inv.serviceRequestId) &&
      inBounds(effectivePaidDate(inv), bounds),
  );
  const active = recurringServices.filter((s) => s.status === "active");
  const monthlyCents = active.reduce(
    (sum, s) => sum + toCents(num(s.estimatedCost) * (FREQUENCY_MONTHS[s.frequency] ?? 0)),
    0,
  );
  return {
    startDate,
    endDate,
    revenue: fromCents(inPeriod.reduce((sum, inv) => sum + toCents(inv.total), 0)),
    invoiceCount: inPeriod.length,
    activeServices: active.map((s) => ({
      id: s.id,
      title: s.title,
      frequency: s.frequency,
      estimatedCost: fromCents(toCents(s.estimatedCost)),
      clientId: s.clientId,
    })),
    estimatedMonthlyRecurringRevenue: fromCents(monthlyCents),
  };
}

// ---------------------------------------------------------------------------
// Job costing / margin
// ---------------------------------------------------------------------------

export interface JobCostEntryLike {
  id: number;
  jobId: number;
  kind: string;
  description: string;
  quantity: string | number;
  unitCost: string | number;
  totalCost: string | number;
  technicianId?: number | null;
}

export interface JobMarginResult {
  jobId: number;
  invoicedTotal: string;
  invoiceCount: number;
  labourMinutes: number;
  labourCost: string;
  labourByTechnician: { technicianId: number | null; technicianName: string | null; minutes: number; rate: string; cost: string }[];
  /** Minutes worked by a technician with no rate anywhere (tech rate + business default both missing). */
  unratedMinutes: number;
  materialsCost: string;
  otherCost: string;
  totalCost: string;
  grossMargin: string;
  grossMarginPercent: number | null;
}

/**
 * Gross margin for one job.
 *
 * - invoicedTotal: sum of NON-CANCELLED invoice totals linked to the
 *   job (draft/sent/paid/overdue all count — the work was priced; a
 *   cancelled invoice was never charged).
 * - labourCost: Phase 3 time entries × rate. Minutes are computed per
 *   job with computeWorkedMinutes (pauses excluded, open clock-in
 *   counts to `now`), then split by technician: each entry's
 *   technician (falling back to the job's assignee) is charged at that
 *   technician's hourlyRate, else the business defaultLabourRate, else
 *   the minutes are reported as unratedMinutes at $0.
 * - materialsCost / otherCost: sums of jobCostEntries kinds
 *   "material" / "other". A stored kind="labour" entry is IGNORED
 *   here — labour is derived from time entries, and counting a stored
 *   labour row too would double-count it (the router rejects
 *   kind="labour" creates for the same reason).
 */
export function computeJobMargin(args: {
  jobId: number;
  job: JobLike | null;
  invoices: InvoiceLike[];
  timeEntries: TimeEntryLike[];
  costEntries: JobCostEntryLike[];
  technicians: TechnicianLike[];
  defaultLabourRate?: string | number | null;
  now?: Date;
}): JobMarginResult {
  const now = args.now ?? new Date();
  const invoicedCents = args.invoices
    .filter((inv) => inv.serviceRequestId === args.jobId && inv.status !== "cancelled")
    .reduce((sum, inv) => sum + toCents(inv.total), 0);
  const invoiceCount = args.invoices.filter(
    (inv) => inv.serviceRequestId === args.jobId && inv.status !== "cancelled",
  ).length;

  // Labour minutes per technician, from the job's time segments.
  const sorted = [...args.timeEntries].sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime() || a.id - b.id,
  );
  const labourMinutes = computeWorkedMinutes(
    sorted as { at: Date; type: "clock_in" | "pause" | "resume" | "clock_out" }[],
    now,
  );
  // Split minutes across technicians by each segment's technician:
  // approximate by entry share — segments are attributed to the
  // technician of the clock_in/resume that opened them.
  const minutesByTech = new Map<number | null, number>();
  {
    // Re-walk the segments with their opening technician.
    let openTech: number | null = null;
    let openAt: Date | null = null;
    const add = (tech: number | null, from: Date, to: Date) => {
      const mins = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
      minutesByTech.set(tech, (minutesByTech.get(tech) ?? 0) + mins);
    };
    for (const entry of sorted) {
      const at = new Date(entry.at);
      if (entry.type === "clock_in" || entry.type === "resume") {
        if (openAt === null) {
          openAt = at;
          openTech = entry.technicianId ?? args.job?.technicianId ?? null;
        }
      } else if (entry.type === "pause" || entry.type === "clock_out") {
        if (openAt !== null) {
          add(openTech, openAt, at);
          openAt = null;
          openTech = null;
        }
      }
    }
    if (openAt !== null) add(openTech, openAt, now);
  }
  const techById = new Map(args.technicians.map((t) => [t.id, t]));
  const defaultRateCents = args.defaultLabourRate != null ? toCents(args.defaultLabourRate) : null;
  const labourByTechnician: JobMarginResult["labourByTechnician"] = [];
  let labourCostCents = 0;
  let unratedMinutes = 0;
  for (const [techId, minutes] of minutesByTech) {
    const tech = techId != null ? techById.get(techId) : undefined;
    const rateCents =
      tech?.hourlyRate != null ? toCents(tech.hourlyRate) : defaultRateCents;
    if (rateCents === null) {
      unratedMinutes += minutes;
      labourByTechnician.push({
        technicianId: techId,
        technicianName: tech?.name ?? null,
        minutes,
        rate: "0.00",
        cost: "0.00",
      });
      continue;
    }
    const costCents = Math.round((minutes / 60) * rateCents);
    labourCostCents += costCents;
    labourByTechnician.push({
      technicianId: techId,
      technicianName: tech?.name ?? null,
      minutes,
      rate: fromCents(rateCents),
      cost: fromCents(costCents),
    });
  }
  const materialsCents = args.costEntries
    .filter((e) => e.kind === "material")
    .reduce((sum, e) => sum + toCents(e.totalCost), 0);
  const otherCents = args.costEntries
    .filter((e) => e.kind === "other")
    .reduce((sum, e) => sum + toCents(e.totalCost), 0);
  const totalCostCents = labourCostCents + materialsCents + otherCents;
  const marginCents = invoicedCents - totalCostCents;
  return {
    jobId: args.jobId,
    invoicedTotal: fromCents(invoicedCents),
    invoiceCount,
    labourMinutes,
    labourCost: fromCents(labourCostCents),
    labourByTechnician,
    unratedMinutes,
    materialsCost: fromCents(materialsCents),
    otherCost: fromCents(otherCents),
    totalCost: fromCents(totalCostCents),
    grossMargin: fromCents(marginCents),
    grossMarginPercent:
      invoicedCents === 0 ? null : Number(((marginCents / invoicedCents) * 100).toFixed(1)),
  };
}
