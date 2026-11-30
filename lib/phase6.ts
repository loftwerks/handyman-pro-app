/**
 * Phase 6 — Price book, job costing, reports, rebuilt dashboard (APP side).
 *
 * INTEGRATION CONTRACT — LANDED BACKEND (commit 660f6fe, "Phase 6 backend:
 * price book + job costing schema (0014), reports module, price-book
 * estimate resolution"). Types below are derived directly from the real
 * routers (`inferRouterOutputs<AppRouter>`), no casts — the same rule as
 * lib/phase5.ts. If the backend changes a procedure name or shape,
 * `pnpm check` fails here first.
 *
 * LANDED SHAPES (verified against server/routers.ts, server/reports.ts,
 * server/db.ts, drizzle/schema.ts as landed in 660f6fe):
 * - priceBook.list { search?, category?, type?: "service"|"material",
 *   activeOnly? } -> PriceBookItem[]; row { id, type, name, description,
 *   unit, unitPrice, labourRate, markupPercent, category, active,
 *   createdAt, updatedAt }. NOTE the flag is `active`, not `isActive`.
 * - priceBook.get { id } -> item | null. create takes { type, name,
 *   description?, unit? (defaults "each"), unitPrice (number),
 *   labourRate? (number|null), markupPercent? (number|null), category?,
 *   active? }; update is the same + id, all optional. delete { id } ->
 *   { deleted, referenced } — deleting a referenced item is REFUSED
 *   (deleted:false); deactivate it instead.
 * - jobCosts.list { jobId } -> entries; entry { id, jobId, kind,
 *   description, quantity, unitCost, totalCost, technicianId?,
 *   createdAt, updatedAt }. NOTE the stored total is `totalCost`.
 * - jobCosts.add { jobId, kind: "material"|"other" (kind is REQUIRED;
 *   "labour" is rejected — labour is derived, never stored), description,
 *   quantity? (default 1), unitCost, technicianId? }.
 * - jobCosts.remove { id } -> { deleted: true } (NOT `delete`).
 * - jobCosts.margin { jobId } -> { jobId, invoicedTotal, invoiceCount,
 *   labourMinutes, labourCost, labourByTechnician[], unratedMinutes,
 *   materialsCost, otherCost, totalCost, grossMargin,
 *   grossMarginPercent (number|null) }. NO entries array — pair it with
 *   jobCosts.list for the entries.
 * - reports date input is { startDate, endDate, compareStartDate?,
 *   compareEndDate? } (YYYY-MM-DD), NOT { from, to }.
 * - reports.revenueByPeriod -> { startDate, endDate, revenue,
 *   invoiceCount, comparison: { startDate, endDate, revenue,
 *   invoiceCount, delta, deltaPercent (number|null) } | null }.
 * - reports.jobsByStatus (no input) -> { status, count }[];
 *   reports.jobsBySource (no input) -> { source, count }[].
 * - reports.quoteConversion -> { startDate, endDate, created, sent,
 *   approved, converted, declined, expired, conversionRate
 *   (number|null) }. Conversion = (approved + converted) / sent.
 * - reports.technicianPerformance (no input) -> rows { technicianId,
 *   technicianName, jobs, completedJobs, hours, revenue, reviewCount,
 *   averageRating (number|null) }.
 * - reports.outstandingBalances (no input) -> { rows: [{ invoiceId,
 *   invoiceNumber, clientId, clientName, total, amountPaid, balanceDue,
 *   dueDate, status, daysOverdue (number|null) }], count, totalBalance,
 *   overdueCount, overdueBalance }.
 * - reports.recurringRevenue -> { startDate, endDate, revenue,
 *   invoiceCount, activeServices: [{ id, title, frequency,
 *   estimatedCost, clientId }], estimatedMonthlyRecurringRevenue }.
 * - Every report has a sibling *Csv procedure returning { csv }, and
 *   reports.accountantExport (admin) returns { clientsCsv, invoicesCsv,
 *   paymentsCsv, jobsCsv }.
 * - dashboard.overview (no input) -> { timezone, today,
 *   revenueThisMonth, revenueLastMonth, revenueDelta,
 *   revenueDeltaPercent (number|null), overdueCount, overdueBalance,
 *   unansweredCount, unansweredEstimates, todayJobs[] } where todayJobs
 *   are withClient rows carrying clientName + scheduledStartTime. There
 *   is NO week figure in overview — the dashboard keeps deriving
 *   revenue-this-week / jobs-this-week from the landed stats + requests
 *   list.
 * - Estimate line items gain optional priceBookItemId; create/update
 *   re-price referenced lines from the CURRENT price book (strict — an
 *   inactive/missing item fails the save). The builder MUST pass
 *   priceBookItemId through (see app/estimates/new.tsx and
 *   app/estimates/edit/[id].tsx); template lines resolve the same way
 *   server-side with the template price as fallback.
 *
 * MONEY: amounts arrive as decimal strings; every consumer goes through
 * `toNumber()` / `formatMoney()`.
 */
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";

// Pure helpers live in lib/phase6-utils.ts (no imports) so vitest can
// load them; re-exported here so screens import everything from one place.
export {
  toNumber,
  formatMoney,
  toDateInput,
  startOfMonth,
  startOfLastMonth,
  endOfLastMonth,
  startOfWeek,
  previousPeriod,
  toCsv,
  entryTotal,
  isNotImplementedError,
  type CsvColumn,
} from "./phase6-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Price book
// ---------------------------------------------------------------------------

export type PriceBookItem = RouterOutputs["priceBook"]["list"][number];
export type PriceBookItemType = PriceBookItem["type"];

/** Create/update input (landed zod shape; `active`, not `isActive`). */
export interface PriceBookInput {
  name: string;
  description?: string | null;
  /** Landed zod: unit is string-only (no null) — omit to use "each". */
  unit?: string;
  unitPrice: number;
  labourRate?: number | null;
  markupPercent?: number | null;
  category?: string | null;
  type: PriceBookItemType;
  active?: boolean;
}

export const PRICE_BOOK_TYPES: PriceBookItemType[] = ["service", "material"];

// ---------------------------------------------------------------------------
// Job costing
// ---------------------------------------------------------------------------

export type JobCostEntry = RouterOutputs["jobCosts"]["list"][number];
export type JobCostSummary = RouterOutputs["jobCosts"]["margin"];

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/** Landed reports date-range input: YYYY-MM-DD start/end (+ comparison). */
export interface DateRangeInput {
  startDate: string;
  endDate: string;
  compareStartDate?: string;
  compareEndDate?: string;
}

export type RevenueReport = RouterOutputs["reports"]["revenueByPeriod"];
export type JobsByStatusReport = RouterOutputs["reports"]["jobsByStatus"];
export type JobsBySourceReport = RouterOutputs["reports"]["jobsBySource"];
export type ConversionReport = RouterOutputs["reports"]["quoteConversion"];
export type TechnicianPerformanceRow = RouterOutputs["reports"]["technicianPerformance"][number];
export type TechnicianReport = RouterOutputs["reports"]["technicianPerformance"];
export type BalancesReport = RouterOutputs["reports"]["outstandingBalances"];
export type BalanceRow = BalancesReport["rows"][number];
export type RecurringReport = RouterOutputs["reports"]["recurringRevenue"];

// ---------------------------------------------------------------------------
// Dashboard overview
// ---------------------------------------------------------------------------

export type DashboardOverview = RouterOutputs["dashboard"]["overview"];
export type TodayScheduleJob = DashboardOverview["todayJobs"][number];
