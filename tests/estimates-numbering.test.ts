/**
 * Phase 1 — quote-numbering concurrency test (LIVE database).
 *
 * Unlike the mocked router tests, this one hits the real local MariaDB:
 * N simultaneous generateEstimateNumber() calls must return N distinct,
 * well-formed numbers. This is the property the old invoice pattern
 * (count rows) cannot guarantee.
 *
 * Skipped automatically when DATABASE_URL is not set (e.g. CI without a
 * dev DB). The counter is a scratch row — incrementing it is harmless and
 * the seed resets it on re-seed.
 */
import "dotenv/config";
import { describe, it, expect } from "vitest";
import { generateEstimateNumber } from "../server/db";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("generateEstimateNumber — concurrency (live DB)", () => {
  it("returns unique, sequential, well-formed numbers under concurrent creation", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => generateEstimateNumber(1)),
    );
    expect(results).toHaveLength(10);
    expect(new Set(results).size).toBe(10);
    for (const n of results) {
      expect(n).toMatch(/^EST-\d{6}$/);
    }
    const nums = results.map((n) => parseInt(n.slice(4), 10)).sort((a, b) => a - b);
    for (let i = 1; i < nums.length; i++) {
      expect(nums[i] - nums[i - 1]).toBe(1);
    }
  });
});
