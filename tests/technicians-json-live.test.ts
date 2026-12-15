/**
 * Technicians JSON columns — live test against the real dev database.
 *
 * Regression test for the Dec 6, 2026 crash: MariaDB stores Drizzle
 * json() columns as LONGTEXT, so mysql2 returned technicians.skills /
 * certifications as strings ("[\"Plumbing\",\"Electrical\"]") and
 * app/technicians/[id].tsx crashed calling .map on the string
 * (TypeError: undefined is not a function). The fix is a pool typeCast
 * in server/db.ts that JSON.parses the known JSON columns on read.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. The row created here is deleted in afterAll. The seeded
 * technician id 1 (Andre Whitfield) is read but never modified.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

let techId = 0;

function makeStaffCtx(role: "admin" | "technician" = "admin") {
  const user = {
    id: 1,
    businessId: 1,
    openId: "admin-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "email",
    role,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
  } as unknown as TrpcContext["user"];
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip: "127.0.0.1" },
    res,
  } as unknown as TrpcContext;
  return ctx;
}

describe.skipIf(!hasDb)("technicians JSON columns — live (real db)", () => {
  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();

    techId = await db.createTechnician({
      businessId: 1,
      name: `JSON Test Technician ${RUN_ID}`,
      email: `json-test-${RUN_ID}@example.com`,
      skills: ["Plumbing", "Electrical"],
      certifications: ["EPA 608"],
    });
  });

  afterAll(async () => {
    if (techId) await db.deleteTechnician(1, techId);
  });

  it("technicians.get returns skills and certifications as arrays", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const tech = await caller.technicians.get({ id: techId });
    expect(tech).not.toBeNull();
    expect(Array.isArray(tech!.skills)).toBe(true);
    expect(tech!.skills).toEqual(["Plumbing", "Electrical"]);
    expect(Array.isArray(tech!.certifications)).toBe(true);
    expect(tech!.certifications).toEqual(["EPA 608"]);
  });

  it("technicians.get returns the seeded technician 1 skills as an array", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const tech = await caller.technicians.get({ id: 1 });
    expect(tech).not.toBeNull();
    expect(tech!.name).toBe("Andre Whitfield");
    expect(Array.isArray(tech!.skills)).toBe(true);
    expect(tech!.skills).toEqual(["Plumbing", "Electrical"]);
    expect(Array.isArray(tech!.certifications)).toBe(true);
    expect(tech!.certifications).toEqual(["Licensed Journeyman Plumber"]);
  });

  it("technicians.list returns skills as arrays, not JSON strings", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const list = await caller.technicians.list();
    const mine = list.find((t) => t.id === techId);
    expect(mine).toBeDefined();
    expect(Array.isArray(mine!.skills)).toBe(true);
    expect(mine!.skills).toEqual(["Plumbing", "Electrical"]);
    for (const t of list) {
      expect(t.skills === null || Array.isArray(t.skills)).toBe(true);
      expect(t.certifications === null || Array.isArray(t.certifications)).toBe(true);
    }
  });
});
