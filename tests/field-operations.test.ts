/**
 * Phase 3 — field operations: time tracking, checklists, photos,
 * signatures, and the completion gate on requests.update.
 *
 * The db module is mocked with a small in-memory store so the state
 * machine, the completion gate and role scoping run against the real
 * routers.ts / timeMath.ts code. Photo files go to a temp dir
 * (HANDYPRO_UPLOADS_DIR) so the real server/jobPhotos.ts write path is
 * exercised. No test here touches the real database.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import type { JobChecklistItem, JobPhoto, JobSignature, JobTimeEntry, ServiceRequest } from "../drizzle/schema";

// Vitest does not load the repo .env — give the sdk/env a test secret.
vi.mock("../server/_core/env", () => ({
  ENV: {
    appId: "test-app",
    cookieSecret: "test-portal-secret-do-not-use-in-prod",
    databaseUrl: "",
    oAuthServerUrl: "",
    ownerOpenId: "",
    isProduction: false,
    forgeApiUrl: "",
    forgeApiKey: "",
  },
}));

vi.mock("../server/portalDb", () => {
  const fn = () => vi.fn();
  return {
    getPortalAccountByEmail: fn(),
    getPortalAccountByClientId: fn(),
    createPortalAccount: fn(),
    setResetToken: fn(),
    verifyResetToken: fn(),
    updatePortalPassword: fn(),
    listPendingResetAccounts: fn(),
  };
});

// In-memory store backing the mocked db module.
let jobs: Map<number, ServiceRequest>;
let timeEntries: Map<number, JobTimeEntry>;
let checklistItems: Map<number, JobChecklistItem>;
let photos: Map<number, JobPhoto>;
let signatures: Map<number, JobSignature>;
let nextId: number;
let uploadDir: string;

function makeJob(partial: Partial<ServiceRequest> & { id: number }): ServiceRequest {
  return {
    clientId: 1,
    categoryId: null,
    title: `Job ${partial.id}`,
    description: null,
    status: "in_progress",
    priority: "medium",
    technicianId: 7,
    scheduledDate: null,
    scheduledStartTime: null,
    scheduledEndTime: null,
    actualStartTime: null,
    actualEndTime: null,
    estimatedCost: null,
    actualCost: null,
    address: null,
    latitude: null,
    longitude: null,
    photos: null,
    notes: null,
    customerNotes: null,
    completionNotes: null,
    materialsUsed: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  } as ServiceRequest;
}

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getTechnicianByUserId: fn(),
    getServiceRequestById: fn(),
    updateServiceRequest: fn(),
    notifyJobAssignment: fn(),
    notifyStatusUpdate: fn(),
    requestReviewForJob: fn(),
    createJobTimeEntry: fn(),
    getJobTimeEntries: fn(),
    getJobTimeEntryById: fn(),
    updateJobTimeEntry: fn(),
    getTimeEntriesByTechnician: fn(),
    createJobChecklistItem: fn(),
    getJobChecklistItems: fn(),
    getJobChecklistItemById: fn(),
    updateJobChecklistItem: fn(),
    deleteJobChecklistItem: fn(),
    getIncompleteRequiredChecklistItems: fn(),
    createJobPhoto: fn(),
    getJobPhotos: fn(),
    getJobPhotoById: fn(),
    getJobPhotoByStorageKey: fn(),
    deleteJobPhoto: fn(),
    createJobSignature: fn(),
    getJobSignatureByJobId: fn(),
  };
});

const mockedDb = vi.mocked(db);

function installStoreMocks() {
  mockedDb.getTechnicianByUserId.mockImplementation(async (_businessId: number, userId: number) => {
    if (userId === 5) return { id: 7, userId: 5, name: "Mike Tech" } as never;
    if (userId === 6) return { id: 8, userId: 6, name: "Sara Tech" } as never;
    return undefined;
  });
  mockedDb.getServiceRequestById.mockImplementation(async (_businessId: number, id: number) => jobs.get(id));
  mockedDb.updateServiceRequest.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = jobs.get(id);
    if (row) jobs.set(id, { ...row, ...data });
  });
  mockedDb.notifyStatusUpdate.mockImplementation(async () => undefined);
  mockedDb.notifyJobAssignment.mockImplementation(async () => undefined);

  mockedDb.createJobTimeEntry.mockImplementation(async (data) => {
    const id = nextId++;
    timeEntries.set(id, { id, ...data, createdAt: new Date() } as JobTimeEntry);
    return id;
  });
  mockedDb.getJobTimeEntries.mockImplementation(async (_businessId: number, jobId: number) =>
    [...timeEntries.values()]
      .filter((e) => e.jobId === jobId)
      .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id),
  );
  mockedDb.getJobTimeEntryById.mockImplementation(async (_businessId: number, id: number) => timeEntries.get(id));
  mockedDb.updateJobTimeEntry.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = timeEntries.get(id);
    if (row) timeEntries.set(id, { ...row, ...data });
  });
  mockedDb.getTimeEntriesByTechnician.mockImplementation(async (_businessId: number, technicianId: number) =>
    [...timeEntries.values()]
      .filter((e) => e.technicianId === technicianId)
      .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id),
  );

  mockedDb.createJobChecklistItem.mockImplementation(async (data) => {
    const id = nextId++;
    checklistItems.set(id, { id, ...data, doneBy: null, doneAt: null, createdAt: new Date() } as JobChecklistItem);
    return id;
  });
  mockedDb.getJobChecklistItems.mockImplementation(async (_businessId: number, jobId: number) =>
    [...checklistItems.values()]
      .filter((i) => i.jobId === jobId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
  );
  mockedDb.getJobChecklistItemById.mockImplementation(async (_businessId: number, id: number) => checklistItems.get(id));
  mockedDb.updateJobChecklistItem.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = checklistItems.get(id);
    if (row) checklistItems.set(id, { ...row, ...data });
  });
  mockedDb.deleteJobChecklistItem.mockImplementation(async (_businessId: number, id: number) => {
    checklistItems.delete(id);
  });
  mockedDb.getIncompleteRequiredChecklistItems.mockImplementation(async (_businessId: number, jobId: number) =>
    [...checklistItems.values()].filter((i) => i.jobId === jobId && i.required && !i.done),
  );

  mockedDb.createJobPhoto.mockImplementation(async (data) => {
    const id = nextId++;
    photos.set(id, { id, ...data, createdAt: new Date() } as JobPhoto);
    return id;
  });
  mockedDb.getJobPhotos.mockImplementation(async (_businessId: number, jobId: number) =>
    [...photos.values()].filter((p) => p.jobId === jobId).sort((a, b) => a.id - b.id),
  );
  mockedDb.getJobPhotoById.mockImplementation(async (_businessId: number, id: number) => photos.get(id) ?? null);
  mockedDb.getJobPhotoByStorageKey.mockImplementation(async (key: string) =>
    [...photos.values()].find((p) => p.storageKey === key),
  );
  mockedDb.deleteJobPhoto.mockImplementation(async (_businessId: number, id: number) => {
    photos.delete(id);
  });

  mockedDb.createJobSignature.mockImplementation(async (data) => {
    const id = nextId++;
    signatures.set(id, { id, ...data, createdAt: new Date() } as JobSignature);
    return id;
  });
  mockedDb.getJobSignatureByJobId.mockImplementation(async (_businessId: number, jobId: number) => {
    const rows = [...signatures.values()].filter((s) => s.jobId === jobId);
    rows.sort((a, b) => b.signedAt.getTime() - a.signedAt.getTime() || b.id - a.id);
    return rows[0] ?? null;
  });
}

function makeUser(overrides: Partial<NonNullable<TrpcContext["user"]>>) {
  return {
    businessId: 1,
    id: 1,
    openId: "admin-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "email",
    role: "admin",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
    ...overrides,
  } as NonNullable<TrpcContext["user"]>;
}

const adminUser = makeUser({});
const techUser = makeUser({ id: 5, openId: "tech-openid", name: "Mike Tech", email: "tech@example.com", role: "technician" });
const otherTechUser = makeUser({ id: 6, openId: "tech2-openid", name: "Sara Tech", email: "tech2@example.com", role: "technician" });

function ctxFor(user: NonNullable<TrpcContext["user"]>) {
  return {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {} },
    res: { cookie: vi.fn(), clearCookie: vi.fn() },
  } as unknown as TrpcContext;
}

async function expectCode(
  promise: Promise<unknown>,
  code: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST" | "NOT_FOUND",
) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

/** 1x1 transparent PNG, base64. */
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const SVG_SIGNATURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="80" viewBox="0 0 220 80"><path d="M12 52 C 28 18, 38 20, 44 48 S 62 22, 74 44" fill="none" stroke="#111" stroke-width="2.5"/></svg>';

beforeEach(() => {
  vi.clearAllMocks();
  jobs = new Map();
  timeEntries = new Map();
  checklistItems = new Map();
  photos = new Map();
  signatures = new Map();
  nextId = 100;
  // Job 10: Mike's in-progress job. Job 11: Sara's in-progress job.
  jobs.set(10, makeJob({ id: 10, technicianId: 7 }));
  jobs.set(11, makeJob({ id: 11, technicianId: 8 }));
  jobs.set(12, makeJob({ id: 12, technicianId: 7, status: "in_progress" }));
  installStoreMocks();
  uploadDir = mkdtempSync(join(tmpdir(), "handypro-photos-"));
  process.env.HANDYPRO_UPLOADS_DIR = uploadDir;
});

afterEach(() => {
  rmSync(uploadDir, { recursive: true, force: true });
  delete process.env.HANDYPRO_UPLOADS_DIR;
});

describe("timeTracking state machine", () => {
  it("runs clock-in -> pause -> resume -> clock-out and stamps actual start/end", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const inResult = await caller.timeTracking.clockIn({ jobId: 10, note: "Starting" });
    expect(inResult.state).toBe("clocked_in");
    expect(jobs.get(10)?.actualStartTime).toBeInstanceOf(Date);

    const paused = await caller.timeTracking.pause({ jobId: 10 });
    expect(paused.state).toBe("paused");
    const resumed = await caller.timeTracking.resume({ jobId: 10 });
    expect(resumed.state).toBe("clocked_in");
    const out = await caller.timeTracking.clockOut({ jobId: 10, note: "Done" });
    expect(out.state).toBe("clocked_out");
    expect(jobs.get(10)?.actualEndTime).toBeInstanceOf(Date);
    // First clock-in stamped the start; the end is after the start.
    expect(jobs.get(10)!.actualEndTime!.getTime()).toBeGreaterThanOrEqual(
      jobs.get(10)!.actualStartTime!.getTime(),
    );
  });

  it("rejects illegal transitions", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(caller.timeTracking.pause({ jobId: 10 }), "BAD_REQUEST");
    await expectCode(caller.timeTracking.resume({ jobId: 10 }), "BAD_REQUEST");
    await expectCode(caller.timeTracking.clockOut({ jobId: 10 }), "BAD_REQUEST");

    await caller.timeTracking.clockIn({ jobId: 10 });
    await expectCode(caller.timeTracking.clockIn({ jobId: 10 }), "BAD_REQUEST");
    await expectCode(caller.timeTracking.resume({ jobId: 10 }), "BAD_REQUEST");

    await caller.timeTracking.pause({ jobId: 10 });
    await expectCode(caller.timeTracking.pause({ jobId: 10 }), "BAD_REQUEST");
    await expectCode(caller.timeTracking.clockIn({ jobId: 10 }), "BAD_REQUEST");

    await caller.timeTracking.clockOut({ jobId: 10 });
    await expectCode(caller.timeTracking.clockOut({ jobId: 10 }), "BAD_REQUEST");
    // Re-clock-in after clock-out is allowed (rework).
    await expect(caller.timeTracking.clockIn({ jobId: 10 })).resolves.toMatchObject({ state: "clocked_in" });
  });

  it("rejects a technician clocking another technician's job (403) and allows their own", async () => {
    const mike = appRouter.createCaller(ctxFor(techUser));
    await expectCode(mike.timeTracking.clockIn({ jobId: 11 }), "FORBIDDEN");
    await expect(mike.timeTracking.clockIn({ jobId: 10 })).resolves.toMatchObject({ state: "clocked_in" });
    // The entry is recorded against Mike's technician record.
    const entries = await appRouter.createCaller(ctxFor(adminUser)).timeTracking.listByJob({ jobId: 10 });
    expect(entries.entries[0].technicianId).toBe(7);
  });

  it("rejects clock actions on a missing job", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(caller.timeTracking.clockIn({ jobId: 999 }), "NOT_FOUND");
  });
});

describe("timeTracking totals", () => {
  function seedEntries(jobId: number, technicianId: number, rows: { type: JobTimeEntry["type"]; at: Date }[]) {
    for (const row of rows) {
      const id = nextId++;
      timeEntries.set(id, {
        id,
        businessId: 1,
        jobId,
        technicianId,
        type: row.type,
        at: row.at,
        note: null,
        createdAt: row.at,
      });
    }
  }

  it("computes per-job totals excluding pauses", async () => {
    const day = new Date("2026-11-29T09:00:00Z");
    const at = (hour: number, minute = 0) => {
      const d = new Date(day);
      d.setUTCHours(hour, minute, 0, 0);
      return d;
    };
    seedEntries(10, 7, [
      { type: "clock_in", at: at(9) },
      { type: "pause", at: at(10) },
      { type: "resume", at: at(10, 15) },
      { type: "clock_out", at: at(11) },
    ]);
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.timeTracking.listByJob({ jobId: 10 });
    expect(result.entries).toHaveLength(4);
    expect(result.currentState).toBe("clocked_out");
    expect(result.totalMinutes).toBe(105); // 60 + 45, pause excluded
  });

  it("counts an open clock-in up to now", async () => {
    const started = new Date(Date.now() - 90 * 60 * 1000);
    seedEntries(10, 7, [{ type: "clock_in", at: started }]);
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.timeTracking.listByJob({ jobId: 10 });
    expect(result.currentState).toBe("clocked_in");
    expect(result.totalMinutes).toBeGreaterThanOrEqual(89);
    expect(result.totalMinutes).toBeLessThanOrEqual(91);
  });

  it("computes per-technician day/week totals", async () => {
    // Closed segments only, so the router's `now` (ms after ours) cannot
    // change the result: 2h ending 1h ago, and 1h ending 26h ago.
    // Expected values are computed with the real timeMath helpers from
    // the same window definitions the router uses (server-local day,
    // Monday-start week) — this pins the router's wiring + windows,
    // while the minute math itself is pinned by the listByJob test.
    const { minutesInWindow, timeSegments } = await import("../server/timeMath");
    const now = new Date();
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000);
    const rows = [
      { type: "clock_in" as const, at: hoursAgo(3) },
      { type: "clock_out" as const, at: hoursAgo(1) },
      { type: "clock_in" as const, at: hoursAgo(27) },
      { type: "clock_out" as const, at: hoursAgo(26) },
    ];
    seedEntries(10, 7, rows);
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOfWeek = new Date(startOfToday);
    startOfWeek.setDate(startOfWeek.getDate() - ((startOfWeek.getDay() + 6) % 7));
    const segments = timeSegments(rows, now);
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.timeTracking.listByTechnician({ technicianId: 7 });
    expect(result.todayMinutes).toBe(minutesInWindow(segments, startOfToday, now));
    expect(result.weekMinutes).toBe(minutesInWindow(segments, startOfWeek, now));
    expect(result.totalMinutes).toBe(180);
  });

  it("lets an admin correct an entry, and forbids a technician from doing so", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    const entryId = await callerTimeEntry(admin);
    const correctedAt = "2026-11-29T10:30:00Z";
    await admin.timeTracking.correct({ id: entryId, at: correctedAt, note: "Fixed start" });
    expect(timeEntries.get(entryId)?.at.toISOString()).toBe(new Date(correctedAt).toISOString());
    expect(timeEntries.get(entryId)?.note).toBe("Fixed start");

    const mike = appRouter.createCaller(ctxFor(techUser));
    await expectCode(mike.timeTracking.correct({ id: entryId, note: "nope" }), "FORBIDDEN");
  });

  async function callerTimeEntry(caller: ReturnType<typeof appRouter.createCaller>) {
    const result = await caller.timeTracking.clockIn({ jobId: 10 });
    return result.id;
  }
});

describe("jobChecklists", () => {
  it("adds, toggles (stamping doneBy/doneAt) and removes items with role scoping", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    const itemId = await admin.jobChecklists.add({ jobId: 10, label: "Shut off water", required: true });
    let items = await admin.jobChecklists.list({ jobId: 10 });
    expect(items).toHaveLength(1);
    expect(items[0].required).toBe(true);
    expect(items[0].done).toBe(false);

    // The owning technician may toggle.
    const mike = appRouter.createCaller(ctxFor(techUser));
    await mike.jobChecklists.toggle({ id: itemId, done: true });
    items = await admin.jobChecklists.list({ jobId: 10 });
    expect(items[0].done).toBe(true);
    expect(items[0].doneBy).toBe(5);
    expect(items[0].doneAt).toBeInstanceOf(Date);
    await mike.jobChecklists.toggle({ id: itemId, done: false });
    expect((await admin.jobChecklists.list({ jobId: 10 }))[0].done).toBe(false);
    expect((await admin.jobChecklists.list({ jobId: 10 }))[0].doneAt).toBeNull();

    // Another technician may not touch this job's checklist.
    const sara = appRouter.createCaller(ctxFor(otherTechUser));
    await expectCode(sara.jobChecklists.add({ jobId: 10, label: "Nope" }), "FORBIDDEN");
    await expectCode(sara.jobChecklists.toggle({ id: itemId, done: true }), "FORBIDDEN");
    await expectCode(sara.jobChecklists.remove({ id: itemId }), "FORBIDDEN");
    await expectCode(sara.jobChecklists.list({ jobId: 10 }), "FORBIDDEN");

    // The owning technician may remove; admin may too.
    await mike.jobChecklists.remove({ id: itemId });
    expect(await admin.jobChecklists.list({ jobId: 10 })).toHaveLength(0);
  });

  it("returns 404 for unknown items", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(admin.jobChecklists.toggle({ id: 9999, done: true }), "NOT_FOUND");
    await expectCode(admin.jobChecklists.remove({ id: 9999 }), "NOT_FOUND");
  });
});

describe("completion gate on requests.update", () => {
  it("blocks completion while a required item is undone, then while no signature exists, then allows it", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    const itemId = await admin.jobChecklists.add({ jobId: 12, label: "Anchor shelving", required: true });
    await admin.jobChecklists.add({ jobId: 12, label: "Label zones", required: false });

    // Undone required item blocks, and the error names the item.
    try {
      await admin.requests.update({ id: 12, status: "completed" });
      expect.unreachable("completion should have been blocked");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("BAD_REQUEST");
      expect((err as TRPCError).message).toContain("Anchor shelving");
    }
    expect(jobs.get(12)?.status).not.toBe("completed");

    // Required items done, but no signature yet: still blocked.
    await admin.jobChecklists.toggle({ id: itemId, done: true });
    await expectCode(admin.requests.update({ id: 12, status: "completed" }), "BAD_REQUEST");
    try {
      await admin.requests.update({ id: 12, status: "completed" });
    } catch (err) {
      expect((err as TRPCError).message).toContain("signature");
    }

    // Signature captured: completion goes through, and the status
    // notification fires.
    await admin.jobSignatures.capture({ jobId: 12, signerName: "Marcus Johnson", signatureData: SVG_SIGNATURE });
    await admin.requests.update({ id: 12, status: "completed" });
    expect(jobs.get(12)?.status).toBe("completed");
    expect(mockedDb.notifyStatusUpdate).toHaveBeenCalledWith(1, 12, "completed");
  });

  it("does not gate non-completion transitions, and lets the owning technician complete", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    // No checklist items and no signature, but moving to in_progress is fine.
    await admin.requests.update({ id: 12, status: "in_progress" });
    expect(jobs.get(12)?.status).toBe("in_progress");

    // Technician completes their own job once the gate is satisfied.
    await admin.jobSignatures.capture({ jobId: 12, signerName: "Marcus Johnson", signatureData: SVG_SIGNATURE });
    const mike = appRouter.createCaller(ctxFor(techUser));
    await mike.requests.update({ id: 12, status: "completed", completionNotes: "All done" });
    expect(jobs.get(12)?.status).toBe("completed");
    expect(jobs.get(12)?.completionNotes).toBe("All done");
  });

  it("records materialsUsed from the technician's update", async () => {
    const mike = appRouter.createCaller(ctxFor(techUser));
    await mike.requests.update({ id: 10, materialsUsed: "2x drywall sheets, 1 gal mud" });
    expect(jobs.get(10)?.materialsUsed).toBe("2x drywall sheets, 1 gal mud");
  });
});

describe("jobPhotos", () => {
  it("adds, lists and removes a photo, writing and deleting the file", async () => {
    const mike = appRouter.createCaller(ctxFor(techUser));
    const row = await mike.jobPhotos.add({
      jobId: 10,
      base64: TINY_PNG_BASE64,
      contentType: "image/png",
      caption: "Before — cracked pipe",
      stage: "before",
    });
    expect(row).toBeDefined();
    expect(row!.jobId).toBe(10);
    expect(row!.stage).toBe("before");
    expect(row!.url).toMatch(/^\/api\/uploads\/10-[0-9a-f]{32}\.png$/);
    expect(row!.uploadedBy).toBe(5);
    // The file is really on disk, under the non-guessable key.
    expect(existsSync(join(uploadDir, "1", "job-photos", row!.storageKey))).toBe(true);

    const listed = await mike.jobPhotos.list({ jobId: 10 });
    expect(listed).toHaveLength(1);
    expect(listed[0].caption).toBe("Before — cracked pipe");

    // Removal is admin-only and deletes the file too.
    await expectCode(mike.jobPhotos.remove({ id: row!.id }), "FORBIDDEN");
    const admin = appRouter.createCaller(ctxFor(adminUser));
    await admin.jobPhotos.remove({ id: row!.id });
    expect(await admin.jobPhotos.list({ jobId: 10 })).toHaveLength(0);
    expect(existsSync(join(uploadDir, "1", "job-photos", row!.storageKey))).toBe(false);
  });

  it("rejects oversize photos and unsupported content types", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    // ~5 MiB + 1 byte of decoded data.
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0).toString("base64");
    await expectCode(
      admin.jobPhotos.add({ jobId: 10, base64: big, contentType: "image/jpeg", stage: "during" }),
      "BAD_REQUEST",
    );
    await expectCode(
      admin.jobPhotos.add({ jobId: 10, base64: TINY_PNG_BASE64, contentType: "application/pdf", stage: "during" }),
      "BAD_REQUEST",
    );
    await expectCode(
      admin.jobPhotos.add({ jobId: 10, base64: "not-base64!!!", contentType: "image/png", stage: "during" }),
      "BAD_REQUEST",
    );
    expect(await admin.jobPhotos.list({ jobId: 10 })).toHaveLength(0);
  });

  it("scopes photo access to the owning technician", async () => {
    const sara = appRouter.createCaller(ctxFor(otherTechUser));
    await expectCode(
      sara.jobPhotos.add({ jobId: 10, base64: TINY_PNG_BASE64, contentType: "image/png", stage: "after" }),
      "FORBIDDEN",
    );
    await expectCode(sara.jobPhotos.list({ jobId: 10 }), "FORBIDDEN");
  });
});

describe("jobSignatures", () => {
  it("captures a signature and returns the latest per job", async () => {
    const admin = appRouter.createCaller(ctxFor(adminUser));
    // No signature yet: null, never undefined — TanStack Query throws on
    // undefined (on-device crash 2026-11-29, job 5).
    expect(await admin.jobSignatures.getByJob({ jobId: 10 })).toBeNull();
    const id = await admin.jobSignatures.capture({
      jobId: 10,
      signerName: "Marcus Johnson",
      signatureData: SVG_SIGNATURE,
    });
    expect(typeof id).toBe("number");
    const latest = await admin.jobSignatures.getByJob({ jobId: 10 });
    expect(latest?.signerName).toBe("Marcus Johnson");
    expect(latest?.signatureData).toContain("<svg");
    expect(latest?.signedAt).toBeInstanceOf(Date);

    // Re-signing adds a row; getByJob returns the newest.
    await admin.jobSignatures.capture({ jobId: 10, signerName: "Angela Torres", signatureData: SVG_SIGNATURE });
    expect((await admin.jobSignatures.getByJob({ jobId: 10 }))?.signerName).toBe("Angela Torres");
  });

  it("scopes signature capture to the owning technician", async () => {
    const sara = appRouter.createCaller(ctxFor(otherTechUser));
    await expectCode(
      sara.jobSignatures.capture({ jobId: 10, signerName: "X", signatureData: SVG_SIGNATURE }),
      "FORBIDDEN",
    );
  });
});
