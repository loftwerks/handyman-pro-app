import { describe, it, expect } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

const execFileAsync = promisify(execFile);
const script = join(process.cwd(), "scripts", "migrate.mjs");

/**
 * Migrate-on-deploy guards (scripts/migrate.mjs runs as the first
 * Vercel build step): a build without DATABASE_URL, and any
 * non-production Vercel build, must skip migrations and exit 0 —
 * never fail the build, and never touch the production database.
 */
describe("scripts/migrate.mjs guards", () => {
  it("exits 0 and skips when DATABASE_URL is unset", async () => {
    const env = { ...process.env };
    delete env.DATABASE_URL;
    delete env.VERCEL_ENV;
    const { stdout } = await execFileAsync("node", [script], { env });
    expect(stdout).toContain("DATABASE_URL is not set");
    expect(stdout).toContain("skipping migrations");
  });

  it("exits 0 and skips on non-production Vercel builds even with DATABASE_URL set", async () => {
    const { stdout } = await execFileAsync("node", [script], {
      env: {
        ...process.env,
        // Unroutable on purpose: the guard must return before any
        // connection attempt is made.
        DATABASE_URL: "mysql://user:pass@127.0.0.1:1/handypro",
        VERCEL_ENV: "preview",
      },
    });
    expect(stdout).toContain("VERCEL_ENV=preview");
    expect(stdout).toContain("skipping migrations");
  });
});
