/**
 * Phase 6 (app) — pure helpers in lib/phase6-utils.ts: money/number
 * parsing, CSV building (quoting rules shared with the server CRM
 * exporter), date-range helpers, job-cost entry totals, and the
 * not-implemented-error detector the screens use to render their honest
 * "API not available yet" states. No DB, no network — deterministic.
 * The helpers live in the dependency-free lib/phase6-utils.ts because
 * lib/phase6.ts imports the tRPC client (expo chain, no `@/` alias in
 * the vitest run); they are re-exported from lib/phase6.ts for screens.
 */
import { describe, it, expect } from "vitest";
import {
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
} from "../lib/phase6-utils";

describe("toNumber / formatMoney", () => {
  it("parses decimal strings and numbers, 0 for junk", () => {
    expect(toNumber("123.45")).toBe(123.45);
    expect(toNumber(10)).toBe(10);
    expect(toNumber(null)).toBe(0);
    expect(toNumber(undefined)).toBe(0);
    expect(toNumber("")).toBe(0);
    expect(toNumber("abc")).toBe(0);
  });

  it("formats money with two decimals", () => {
    expect(formatMoney("302.1")).toBe("$302.10");
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(null)).toBe("$0.00");
    expect(formatMoney("1000")).toBe("$1,000.00");
  });
});

describe("date helpers", () => {
  it("toDateInput renders local YYYY-MM-DD", () => {
    expect(toDateInput(new Date(2026, 10, 30))).toBe("2026-11-30");
    expect(toDateInput(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("month boundaries are consistent", () => {
    const now = new Date(2026, 10, 30);
    expect(toDateInput(startOfMonth(now))).toBe("2026-11-01");
    expect(toDateInput(startOfLastMonth(now))).toBe("2026-10-01");
    expect(toDateInput(endOfLastMonth(now))).toBe("2026-10-31");
  });

  it("startOfWeek is the Monday of the same week", () => {
    // Monday Nov 30, 2026 is itself a Monday.
    expect(toDateInput(startOfWeek(new Date(2026, 10, 30)))).toBe("2026-11-30");
    // Sunday Dec 6, 2026 belongs to the week starting Mon Nov 30.
    expect(toDateInput(startOfWeek(new Date(2026, 11, 6)))).toBe("2026-11-30");
    // Saturday Dec 5, 2026 — same week.
    expect(toDateInput(startOfWeek(new Date(2026, 11, 5)))).toBe("2026-11-30");
  });

  it("previousPeriod returns the equal-length period ending the day before", () => {
    // Nov 1–30 (30 days) -> Oct 2–31 (30 days).
    expect(previousPeriod("2026-11-01", "2026-11-30")).toEqual({
      startDate: "2026-10-02",
      endDate: "2026-10-31",
    });
    // A single day compares against the previous day.
    expect(previousPeriod("2026-11-30", "2026-11-30")).toEqual({
      startDate: "2026-11-29",
      endDate: "2026-11-29",
    });
    // Last 90 days: 2026-09-01..2026-11-29 (90 days) -> 2026-06-03..2026-08-31.
    expect(previousPeriod("2026-09-01", "2026-11-29")).toEqual({
      startDate: "2026-06-03",
      endDate: "2026-08-31",
    });
  });
});

describe("toCsv", () => {
  it("writes a header plus one row per record", () => {
    const csv = toCsv(
      [
        { name: "Faucet", price: "120.00" },
        { name: "Pipe", price: "15.50" },
      ],
      [
        { key: "name", header: "Name" },
        { key: "price", header: "Price" },
      ],
    );
    expect(csv).toBe("Name,Price\nFaucet,120.00\nPipe,15.50");
  });

  it("quotes fields containing commas, quotes or newlines", () => {
    const csv = toCsv(
      [{ name: 'Copper pipe, 10 ft', note: 'Said "hi"\nthen left', price: "5" }],
      [
        { key: "name", header: "Name" },
        { key: "note", header: "Note" },
        { key: "price", header: "Price" },
      ],
    );
    expect(csv).toBe('Name,Note,Price\n"Copper pipe, 10 ft","Said ""hi""\nthen left",5');
  });

  it("renders null/undefined as empty cells", () => {
    const csv = toCsv([{ a: null, b: undefined, c: "x" }], [
      { key: "a", header: "A" },
      { key: "b", header: "B" },
      { key: "c", header: "C" },
    ]);
    expect(csv).toBe("A,B,C\n,,x");
  });
});

describe("entryTotal", () => {
  it("prefers the stored totalCost, else total, else quantity x unitCost", () => {
    expect(entryTotal({ quantity: 2, unitCost: "10.50", totalCost: "21.00" })).toBe(21);
    expect(entryTotal({ quantity: 2, unitCost: "10.50", total: "21.00" })).toBe(21);
    expect(entryTotal({ quantity: 3, unitCost: 10 })).toBe(30);
  });
});

describe("isNotImplementedError", () => {
  it("detects NOT_FOUND / unknown-procedure errors and nothing else", () => {
    expect(isNotImplementedError(null)).toBe(false);
    expect(isNotImplementedError(undefined)).toBe(false);
    expect(isNotImplementedError({ message: "No procedure found", data: { code: "NOT_FOUND" } })).toBe(true);
    expect(isNotImplementedError({ message: "Unknown procedure priceBook.list" })).toBe(true);
    expect(isNotImplementedError({ message: "UNAUTHORIZED", data: { code: "UNAUTHORIZED" } })).toBe(false);
    expect(isNotImplementedError({ message: "Database connection failed" })).toBe(false);
  });
});
