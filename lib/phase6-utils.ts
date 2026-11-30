/**
 * Phase 6 — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase6.ts deliberately: that file imports the tRPC
 * client, which pulls the expo / react-native chain that vitest cannot
 * load (no `@/` alias in the vitest run). These helpers are imported by
 * both the screens (via lib/phase6.ts, which re-exports them) and the
 * unit tests (tests/phase6-app.test.ts, directly).
 */

// ---------------------------------------------------------------------------
// Small value helpers
// ---------------------------------------------------------------------------

export function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : parseFloat(value);
  return Number.isNaN(n) ? 0 : n;
}

export function formatMoney(value: string | number | null | undefined): string {
  return `$${toNumber(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** YYYY-MM-DD in local time (server date inputs use this format). */
export function toDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function startOfMonth(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
export function startOfLastMonth(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth() - 1, 1);
}
export function endOfLastMonth(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), 0);
}
export function startOfWeek(d = new Date()): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() - ((copy.getDay() + 6) % 7)); // Monday
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/**
 * The equal-length period immediately before [from, to] (both YYYY-MM-DD),
 * for prior-period report comparisons. E.g. this month (Nov 1–30) compares
 * against Oct 2–31 — same day count, ending the day before `from`.
 */
export function previousPeriod(
  from: string,
  to: string,
): { startDate: string; endDate: string } {
  const fromDate = new Date(`${from}T00:00:00`);
  const toDate = new Date(`${to}T00:00:00`);
  const days = Math.max(1, Math.round((toDate.getTime() - fromDate.getTime()) / 86400000) + 1);
  const prevEnd = new Date(fromDate);
  prevEnd.setDate(prevEnd.getDate() - 1);
  const prevStart = new Date(prevEnd);
  prevStart.setDate(prevStart.getDate() - (days - 1));
  return { startDate: toDateInput(prevStart), endDate: toDateInput(prevEnd) };
}

// ---------------------------------------------------------------------------
// CSV (client-side; same quoting rules as the server CRM exporter)
// ---------------------------------------------------------------------------

export interface CsvColumn {
  key: string;
  header: string;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[], columns: CsvColumn[]): string {
  const header = columns.map((c) => csvCell(c.header)).join(",");
  const lines = rows.map((row) => columns.map((c) => csvCell(row[c.key])).join(","));
  return [header, ...lines].join("\n");
}

// ---------------------------------------------------------------------------
// Job-cost entry total
// ---------------------------------------------------------------------------

export interface JobCostEntryLike {
  quantity: string | number;
  unitCost: string | number;
  /** Stored total — `totalCost` on landed job-cost rows. */
  totalCost?: string | number;
  /** Legacy alias, kept for callers that already computed a total. */
  total?: string | number;
}

export function entryTotal(entry: JobCostEntryLike): number {
  if (entry.totalCost !== undefined) return toNumber(entry.totalCost);
  if (entry.total !== undefined) return toNumber(entry.total);
  return toNumber(entry.quantity) * toNumber(entry.unitCost);
}

/** True when a query error means "this Phase 6 procedure is not on the server yet". */
export function isNotImplementedError(
  error: { message?: string; data?: { code?: string } | null } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.data?.code;
  return (
    code === "NOT_FOUND" ||
    /not found|no procedure|unknown procedure|not implemented/i.test(error.message ?? "")
  );
}
