/**
 * Phase 10A — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Every row created is deleted in afterAll (scratch rows use
 * a RUN_ID marker in titles/names). Seeded rows are read and, where a
 * test must mutate one, the seeded bid profile is updated and restored
 * in a finally. The seeded SAM.gov source is never pulled (no key) —
 * pull tests use a scratch sam_gov source created by the test itself.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, like, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as bidBoard from "../server/bidBoard";
import {
  bidOpportunities,
  bidPullRuns,
  bidSources,
  leads,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

/** Exact seeded opportunity titles — the deadlines test matches these, never a RUN_ID filter. */
const SEEDED_TITLES = new Set([
  "City of Detroit — Roof Replacement, Main Library Branch",
  "Subcontractor — Plumbing Rough-In, Riverside Apartments",
  "Ohio DOT — Rest Area Renovation, I-75",
  "Wayne County — Courthouse Lobby Renovation",
]);

/** Scratch-opportunity title prefixes used by this file (all carry a RUN_ID suffix). */
const SCRATCH_TITLE_PREFIXES = [
  "Kitchen remodel ",
  "Lobby remodel ",
  "School roofing ",
  "Roof tear-off ",
  "Rescreen me ",
  "Ingest dedupe ",
  "Manual dedupe ",
];

function makeStaffCtx(businessId: number, role: "owner" | "admin" | "office" = "owner") {
  const user = {
    id: businessId === 1 ? 1 : 6,
    businessId,
    openId: businessId === 1 ? "owner-openid" : "owner2-openid",
    name: "Owner",
    email: businessId === 1 ? "owner@example.com" : "owner2@example.com",
    loginMethod: "email",
    role,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
  } as unknown as TrpcContext["user"];
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip: `203.0.113.${businessId === 1 ? 201 : 202}` },
    res,
  } as unknown as TrpcContext;
  return ctx;
}

async function expectCode(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

function daysFromNow(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

describe.skipIf(!hasDb)("phase10a — live (real db)", () => {
  let callerB1: ReturnType<typeof appRouter.createCaller>;
  let callerB2: ReturnType<typeof appRouter.createCaller>;
  // Scratch rows created by these tests (cleaned up in afterAll).
  let scratchSourceId = 0;
  const scratchOppIds: number[] = [];

  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    callerB1 = appRouter.createCaller(makeStaffCtx(1));
    callerB2 = appRouter.createCaller(makeStaffCtx(2));

    // Self-heal: remove scratch rows left by an earlier crashed run
    // (a failed run's afterAll may miss rows, e.g. a duplicate inserted
    // after the id list was captured). Seeded rows never match these
    // prefixes or the scratch-source name.
    for (const prefix of SCRATCH_TITLE_PREFIXES) {
      // Phase 10D: moving an opportunity to "bid" creates a pipeline
      // lead (leads.bidOpportunityId FK, ON DELETE NO ACTION) — delete
      // those leads first, or the opportunity delete fails.
      await conn!.execute(
        sql`DELETE FROM leads WHERE bidOpportunityId IN (SELECT id FROM bidOpportunities WHERE title LIKE ${`${prefix}%`})`,
      );
      await conn!.delete(bidOpportunities).where(like(bidOpportunities.title, `${prefix}%`));
    }
    await conn!.execute(
      sql`DELETE FROM bidOpportunities WHERE sourceId IN (SELECT id FROM bidSources WHERE name LIKE 'SAM.gov scratch%')`,
    );
    await conn!.execute(
      sql`DELETE FROM bidPullRuns WHERE sourceId IN (SELECT id FROM bidSources WHERE name LIKE 'SAM.gov scratch%')`,
    );
    await conn!.delete(bidSources).where(like(bidSources.name, "SAM.gov scratch%"));

    // Scratch sam_gov source for the pull tests (the seeded SAM.gov
    // source is never pulled — no key exists — and pull tests must not
    // depend on whether the server already ticked today).
    scratchSourceId = await bidBoard.createBidSource({
      businessId: 1,
      name: `SAM.gov scratch ${RUN_ID}`,
      kind: "sam_gov",
      baseUrl: "https://api.sam.gov/opportunities/v2/search",
      apiKeyConfigured: false,
      enabled: true,
    });
  });

  afterAll(async () => {
    const conn = await db.getDb();
    if (!conn) return;
    // Children first (FK order), then parents. Scratch rows only.
    // Phase 10D: opportunities moved to "bid" carry a pipeline lead —
    // delete those leads before their opportunity (FK, NO ACTION).
    for (const id of scratchOppIds) {
      await conn.delete(leads).where(eq(leads.bidOpportunityId, id));
      await conn.delete(bidOpportunities).where(eq(bidOpportunities.id, id));
    }
    if (scratchSourceId) {
      // Delete the source's opportunities first (FK) — including any
      // duplicate a failed ingest may have inserted after the id list
      // was captured.
      await conn.execute(
        sql`DELETE FROM leads WHERE bidOpportunityId IN (SELECT id FROM bidOpportunities WHERE sourceId = ${scratchSourceId})`,
      );
      await conn.delete(bidOpportunities).where(eq(bidOpportunities.sourceId, scratchSourceId));
      await conn.delete(bidPullRuns).where(eq(bidPullRuns.sourceId, scratchSourceId));
      await conn.delete(bidSources).where(eq(bidSources.id, scratchSourceId));
    }
  });

  it("migration tables exist with the seeded state", async () => {
    // Profiles: one per business, exact spec values for b1.
    const b1Profile = await callerB1.bidProfile.get();
    expect(b1Profile).not.toBeNull();
    expect(b1Profile?.licenseTypes).toEqual(["residential builder", "commercial builder"]);
    expect(b1Profile?.bondingCapacity).toBe(500000);
    expect(b1Profile?.bondingSingleLimit).toBe(250000);
    expect(b1Profile?.serviceStates).toEqual(["MI"]);
    expect(b1Profile?.serviceRadiusMiles).toBe(100);
    expect(b1Profile?.keywords).toEqual(["remodel", "renovation", "roofing", "plumbing"]);
    expect(b1Profile?.excludedKeywords).toEqual(["asbestos abatement"]);
    const b2Profile = await callerB2.bidProfile.get();
    expect(b2Profile?.bondingCapacity).toBe(100000);
    expect(b2Profile?.bondingSingleLimit).toBe(50000);

    // Sources: SAM.gov + manual per business (plus the scratch source).
    const b1Sources = await callerB1.bidSources.list();
    expect(b1Sources.map((s) => s.kind).sort()).toEqual(["manual", "sam_gov", "sam_gov"]);
    expect(b1Sources.filter((s) => s.kind === "sam_gov").length).toBe(2); // seeded + scratch
    const b2Sources = await callerB2.bidSources.list();
    expect(b2Sources.map((s) => s.kind).sort()).toEqual(["manual", "sam_gov"]);

    // Opportunities: 4 seeded for b1 with the specified statuses.
    // Scoped to the seeded titles: other live test files create scratch
    // opportunities for b1 concurrently (shared dev DB), so a bare
    // total would flake. Scratch rows never match SEEDED_TITLES.
    const opps = (await callerB1.bidBoard.list({})).filter((o) => SEEDED_TITLES.has(o.title));
    expect(opps.length).toBe(4);
    const byStatus = new Map<string, number>();
    for (const o of opps) byStatus.set(o.status, (byStatus.get(o.status) ?? 0) + 1);
    expect(byStatus.get("screened_in")).toBe(2);
    expect(byStatus.get("screened_out")).toBe(1);
    expect(byStatus.get("bid")).toBe(1);
    const out = opps.find((o) => o.status === "screened_out");
    expect(out?.screeningNotes).toContain("OH");
    expect(out?.state).toBe("OH");
    // Sorted by bidDueAt ascending.
    const dues = opps.map((o) => new Date(o.bidDueAt).getTime());
    expect([...dues].sort((a, b) => a - b)).toEqual(dues);
  });

  it("bidSources.status reports honest not_configured for the seeded SAM.gov source", async () => {
    const sources = await callerB1.bidSources.list();
    const sam = sources.find((s) => s.kind === "sam_gov" && s.name === "SAM.gov");
    expect(sam).toBeDefined();
    const status = await callerB1.bidSources.status({ id: sam!.id });
    expect(status.enabled).toBe(true);
    expect(status.configured).toBe(false);
    expect(status.missingVars).toEqual(["SAM_API_KEY"]);
    expect(status.liveVerified).toBe(false);
    expect(status.liveVerifiedAt).toBeNull();
  });

  it("create -> screen flow: in-state screens in, out-of-state screens out with a reason", async () => {
    const inState = await callerB1.bidBoard.createOpportunity({
      title: `Kitchen remodel ${RUN_ID}`,
      agency: "City of Ann Arbor",
      location: "Ann Arbor, MI",
      state: "MI",
      description: "Full kitchen remodel with new cabinets.",
      primeOrSub: "prime",
      bidDueAt: daysFromNow(9),
      estimatedValue: 95000,
      bondingRequired: false,
      licenseRequired: "Residential builder",
    });
    scratchOppIds.push(inState.id);
    expect(inState.status).toBe("screened_in");
    expect(inState.screeningNotes).toBeNull();

    const outState = await callerB1.bidBoard.createOpportunity({
      title: `Lobby remodel ${RUN_ID}`,
      agency: "City of Cleveland",
      location: "Cleveland, OH",
      state: "OH",
      description: "Lobby remodel.",
      primeOrSub: "prime",
      bidDueAt: daysFromNow(9),
      estimatedValue: 95000,
      bondingRequired: false,
      licenseRequired: "Residential builder",
    });
    scratchOppIds.push(outState.id);
    expect(outState.status).toBe("screened_out");
    expect(outState.screeningNotes).toContain("OH");
  });

  it("create -> screen flow: bonding over the limit and excluded keywords screen out", async () => {
    const overBond = await callerB1.bidBoard.createOpportunity({
      title: `School roofing ${RUN_ID}`,
      agency: "Detroit Public Schools",
      location: "Detroit, MI",
      state: "MI",
      description: "Roofing replacement for an elementary school.",
      primeOrSub: "prime",
      bidDueAt: daysFromNow(12),
      estimatedValue: 400000,
      bondingRequired: true,
      licenseRequired: "Commercial builder",
    });
    scratchOppIds.push(overBond.id);
    expect(overBond.status).toBe("screened_out");
    expect(overBond.screeningNotes).toContain("250,000");

    const excluded = await callerB1.bidBoard.createOpportunity({
      title: `Roof tear-off ${RUN_ID}`,
      agency: "City of Detroit",
      location: "Detroit, MI",
      state: "MI",
      description: "Roofing tear-off; asbestos abatement required first.",
      primeOrSub: "prime",
      bidDueAt: daysFromNow(12),
      estimatedValue: 60000,
      bondingRequired: false,
      licenseRequired: "Residential builder",
    });
    scratchOppIds.push(excluded.id);
    expect(excluded.status).toBe("screened_out");
    expect(excluded.screeningNotes).toContain("asbestos abatement");
  });

  it("manual create dedupes: a second identical submit returns the existing row (QA D1)", async () => {
    const input = {
      title: `Manual dedupe ${RUN_ID}`,
      agency: "City of Detroit",
      location: "Detroit, MI",
      state: "MI",
      description: "Roofing work.",
      primeOrSub: "prime" as const,
      bidDueAt: daysFromNow(10),
      estimatedValue: 70000,
      bondingRequired: false,
      licenseRequired: "Residential builder",
    };
    const first = await callerB1.bidBoard.createOpportunity(input);
    scratchOppIds.push(first.id);
    expect(first.status).toBe("screened_in");

    // Identical second submit (a fresh date object for the same due
    // instant) returns the same row instead of creating a duplicate.
    const second = await callerB1.bidBoard.createOpportunity({ ...input, bidDueAt: daysFromNow(10) });
    expect(second.id).toBe(first.id);
    expect(second.status).toBe(first.status);

    // And no duplicate row exists in the business.
    const matching = (await callerB1.bidBoard.list({})).filter((o) => o.title === input.title);
    expect(matching.length).toBe(1);
    expect(matching[0].id).toBe(first.id);
  });

  it("ingest dedupes by (sourceId + url) and by (title + agency + bidDueAt)", async () => {
    const conn = await db.getDb();
    const rows: bidBoard.IngestRow[] = [
      {
        title: `Ingest dedupe A ${RUN_ID}`,
        agency: "City of Detroit",
        location: "Detroit, MI",
        state: "MI",
        description: "Roofing work.",
        primeOrSub: "prime",
        bidDueAt: daysFromNow(8),
        estimatedValue: 70000,
        bondingRequired: false,
        licenseRequired: "Residential builder",
        url: `https://sam.gov/opp/dedupe-${RUN_ID}`,
      },
      {
        // Same url + source -> duplicate of the first row.
        title: `Ingest dedupe A ${RUN_ID}`,
        agency: "City of Detroit",
        location: "Detroit, MI",
        state: "MI",
        description: "Roofing work.",
        primeOrSub: "prime",
        bidDueAt: daysFromNow(8),
        estimatedValue: 70000,
        bondingRequired: false,
        licenseRequired: "Residential builder",
        url: `https://sam.gov/opp/dedupe-${RUN_ID}`,
      },
      {
        // No url -> dedupes by title + agency + bidDueAt.
        title: `Ingest dedupe B ${RUN_ID}`,
        agency: "City of Detroit",
        location: "Detroit, MI",
        state: "MI",
        description: "Plumbing work.",
        primeOrSub: "prime",
        bidDueAt: daysFromNow(8),
        estimatedValue: 40000,
        bondingRequired: false,
        licenseRequired: "Residential builder",
        url: null,
      },
    ];
    const first = await bidBoard.ingestOpportunities(1, rows, scratchSourceId);
    expect(first).toEqual({ inserted: 2, duplicates: 1, screenedIn: 2, screenedOut: 0 });
    // Track the inserted rows for cleanup.
    const inserted = await conn!
      .select()
      .from(bidOpportunities)
      .where(eq(bidOpportunities.sourceId, scratchSourceId));
    for (const row of inserted) scratchOppIds.push(row.id);

    // Re-ingesting the same rows finds only duplicates.
    const second = await bidBoard.ingestOpportunities(1, rows, scratchSourceId);
    expect(second).toEqual({ inserted: 0, duplicates: 3, screenedIn: 0, screenedOut: 0 });
  });

  it("pullNow without a key returns honest not_configured and records a skipped run", async () => {
    const conn = await db.getDb();
    const before = await bidBoard.getBidPullRuns(1, scratchSourceId);
    const result = await callerB1.bidBoard.pullNow({ sourceId: scratchSourceId });
    expect(result.status).toBe("skipped");
    expect(result.missingVars).toEqual(["SAM_API_KEY"]);
    expect(result.note).toContain("SAM_API_KEY");
    expect(result.inserted).toBe(0);
    const after = await bidBoard.getBidPullRuns(1, scratchSourceId);
    expect(after.length).toBe(before.length + 1);
    expect(after[0].status).toBe("skipped");
    expect(after[0].note).toContain("SAM_API_KEY");
  });

  it("scheduler pull without a key skips honestly and never throws; per-day dedupe holds", async () => {
    // A scheduler pull records one skipped run per enabled sam_gov
    // source (no key) and never throws; a second pull the same day
    // records nothing more (per-day dedupe). The seeded source may
    // already have a skipped run today if the server ticked since
    // boot, so the test asserts on the *delta*, not absolute counts.
    const conn = await db.getDb();
    expect(conn).toBeTruthy();
    const seededSam = (await callerB1.bidSources.list()).find(
      (s) => s.kind === "sam_gov" && s.name === "SAM.gov",
    );
    const before = await bidBoard.getBidPullRuns(1, seededSam!.id);
    const beforeIds = new Set(before.map((r) => r.id));
    const result = await bidBoard.pullBidSourcesForBusiness(1);
    expect(result.errors).toBe(0);
    expect(result.inserted).toBe(0);
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    const after = await bidBoard.getBidPullRuns(1, seededSam!.id);
    const added = after.filter((r) => !beforeIds.has(r.id));
    expect(added.length).toBeLessThanOrEqual(1);
    if (added.length === 1) {
      expect(added[0].status).toBe("skipped");
      expect(added[0].note).toContain("SAM_API_KEY");
    }
    // Second pull the same day: no further run is recorded.
    await bidBoard.pullBidSourcesForBusiness(1);
    const third = await bidBoard.getBidPullRuns(1, seededSam!.id);
    expect(third.length).toBe(after.length);
    // Clean up only the runs this test added, so the seed stays canonical.
    for (const run of added) {
      await conn!.delete(bidPullRuns).where(eq(bidPullRuns.id, run.id));
    }
  });

  it("deadlines returns due opportunities sorted by bidDueAt", async () => {
    // Match the seeded four by exact title — scratch opps from this
    // file (any run) never match.
    const isSeeded = (o: { title: string }) => SEEDED_TITLES.has(o.title);
    const week = (await callerB1.bidBoard.deadlines({ days: 7 })).filter(isSeeded);
    // Only the GC sub opportunity (due in 5 days) falls in the window.
    expect(week.length).toBe(1);
    expect(week[0].primeOrSub).toBe("sub");
    const month = (await callerB1.bidBoard.deadlines({ days: 30 })).filter(isSeeded);
    // All four seeded opps are due within 30 days, sorted ascending.
    expect(month.length).toBe(4);
    const dues = month.map((o) => new Date(o.bidDueAt).getTime());
    expect([...dues].sort((a, b) => a - b)).toEqual(dues);
  });

  it("status transitions and re-screening work; pipeline opps cannot be re-screened", async () => {
    const opp = await callerB1.bidBoard.createOpportunity({
      title: `Rescreen me ${RUN_ID}`,
      agency: "City of Detroit",
      location: "Detroit, MI",
      state: "MI",
      description: "Renovation of a community centre.",
      primeOrSub: "prime",
      bidDueAt: daysFromNow(11),
      estimatedValue: 110000,
      bondingRequired: false,
      licenseRequired: "Commercial builder",
    });
    scratchOppIds.push(opp.id);
    expect(opp.status).toBe("screened_in");

    const rescreened = await callerB1.bidBoard.screen({ id: opp.id });
    expect(rescreened?.status).toBe("screened_in");

    const bidding = await callerB1.bidBoard.update({ id: opp.id, status: "bid" });
    expect(bidding.status).toBe("bid");
    await expectCode(callerB1.bidBoard.screen({ id: opp.id }), "BAD_REQUEST");

    const won = await callerB1.bidBoard.update({ id: opp.id, status: "won" });
    expect(won.status).toBe("won");
  });

  it("bidProfile.update round-trips and restores the seeded profile", async () => {
    const before = await callerB1.bidProfile.get();
    expect(before).not.toBeNull();
    try {
      const updated = await callerB1.bidProfile.update({
        licenseTypes: before!.licenseTypes ?? [],
        bondingCapacity: before!.bondingCapacity,
        bondingSingleLimit: before!.bondingSingleLimit,
        serviceStates: before!.serviceStates ?? [],
        serviceRadiusMiles: 150,
        keywords: before!.keywords ?? [],
        excludedKeywords: before!.excludedKeywords ?? [],
      });
      expect(updated?.serviceRadiusMiles).toBe(150);
    } finally {
      await callerB1.bidProfile.update({
        licenseTypes: before!.licenseTypes ?? [],
        bondingCapacity: before!.bondingCapacity,
        bondingSingleLimit: before!.bondingSingleLimit,
        serviceStates: before!.serviceStates ?? [],
        serviceRadiusMiles: before!.serviceRadiusMiles,
        keywords: before!.keywords ?? [],
        excludedKeywords: before!.excludedKeywords ?? [],
      });
    }
    const restored = await callerB1.bidProfile.get();
    expect(restored?.serviceRadiusMiles).toBe(100);
  });

  it("cross-tenant reads return NOT_FOUND and lists are isolated", async () => {
    const b1Opps = await callerB1.bidBoard.list({});
    expect(b1Opps.length).toBeGreaterThan(0);
    const first = b1Opps[0];
    await expectCode(callerB2.bidBoard.get({ id: first.id }), "NOT_FOUND");
    await expectCode(callerB2.bidBoard.update({ id: first.id, status: "bid" }), "NOT_FOUND");
    await expectCode(callerB2.bidBoard.screen({ id: first.id }), "NOT_FOUND");
    expect(await callerB2.bidBoard.list({})).toEqual([]);
    expect(await callerB2.bidBoard.deadlines({ days: 30 })).toEqual([]);
    const b1Sources = await callerB1.bidSources.list();
    await expectCode(callerB2.bidSources.get({ id: b1Sources[0].id }), "NOT_FOUND");
    await expectCode(callerB2.bidSources.status({ id: b1Sources[0].id }), "NOT_FOUND");
    await expectCode(callerB2.bidBoard.pullNow({ sourceId: scratchSourceId }), "NOT_FOUND");
  });

  it("office staff can read and create, but cannot manage sources or the profile", async () => {
    const office = appRouter.createCaller(makeStaffCtx(1, "office"));
    expect((await office.bidBoard.list({})).length).toBeGreaterThan(0);
    await expectCode(
      office.bidSources.create({ name: "X", kind: "manual" }),
      "FORBIDDEN",
    );
    await expectCode(
      office.bidProfile.update({
        licenseTypes: ["residential builder"],
        bondingCapacity: 100,
        bondingSingleLimit: 50,
        serviceStates: ["MI"],
        serviceRadiusMiles: 10,
        keywords: [],
        excludedKeywords: [],
      }),
      "FORBIDDEN",
    );
    await expectCode(office.bidBoard.pullNow({ sourceId: scratchSourceId }), "FORBIDDEN");
  });
});
