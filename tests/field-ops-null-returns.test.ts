/**
 * Regression test for the on-device Phase 3 crash (2026-11-29):
 * opening a job with no signature yet threw
 * "Query data cannot be undefined" from TanStack Query, because
 * getJobSignatureByJobId returned undefined instead of null.
 *
 * tRPC query procedures must never resolve undefined — TanStack Query
 * rejects it. Single-row getters that can miss must return null.
 * Read-only: no rows are created, so no cleanup is needed.
 */
import "dotenv/config";
import { describe, it, expect } from "vitest";
import * as db from "../server/db";

describe("single-row getters return null (never undefined) on a miss", () => {
  it("getJobSignatureByJobId returns null for a job with no signature", async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    const result = await db.getJobSignatureByJobId(1, 999999);
    expect(result).toBeNull();
  });

  it("getJobPhotoById returns null for an unknown photo", async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    const result = await db.getJobPhotoById(1, 999999);
    expect(result).toBeNull();
  });

  it("getNotificationPreferences returns null for an unknown recipient", async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    const result = await db.getNotificationPreferences(1, "admin", 999999);
    expect(result).toBeNull();
  });
});
