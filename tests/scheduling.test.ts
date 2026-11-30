/**
 * Phase 4 — scheduling and dispatch: unified model, conflict checks,
 * assign/reschedule, unassigned queue, dispatch board.
 *
 * The db module is mocked with a small in-memory store so the routers
 * run for real against server/scheduling.ts (pure) + server/routers.ts.
 * No test here touches the real database. Business timezone is
 * America/New_York throughout — day boundaries must come from it, never
 * server-local time (Phase 3 lesson).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import type { Client, ScheduleSlot, ServiceRequest, Technician } from "../drizzle/schema";
import {
  checkConflicts,
  dayWindowInZone,
  jobLateness,
  timesOverlap,
  zonedTimeToUtc,
} from "../server/scheduling";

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
let slots: Map<number, ScheduleSlot>;
let clients: Map<number, Client>;
let technicians: Map<number, Technician>;
let nextId: number;
let assignmentNotices: { jobId: number; technicianId: number }[];
let rescheduleNotices: number[];
let statusNotices: { jobId: number; status: string }[];

const TZ = "America/New_York";
/** Today's business-day key in America/New_York. */
const todayKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

function makeJob(partial: Partial<ServiceRequest> & { id: number }): ServiceRequest {
  return {
    clientId: 1,
    categoryId: null,
    title: `Job ${partial.id}`,
    description: null,
    status: "scheduled",
    priority: "medium",
    technicianId: 7,
    scheduledDate: zonedTimeToUtc(todayKey, "00:00", TZ),
    scheduledStartTime: "09:00",
    scheduledEndTime: "11:00",
    actualStartTime: null,
    actualEndTime: null,
    estimatedCost: null,
    actualCost: null,
    address: "1420 W Grand Blvd",
    latitude: null,
    longitude: null,
    photos: null,
    notes: null,
    customerNotes: null,
    completionNotes: null,
    materialsUsed: null,
    createdAt: new Date("2026-11-20T12:00:00Z"),
    updatedAt: new Date("2026-11-20T12:00:00Z"),
    ...partial,
  } as ServiceRequest;
}

function makeSlot(partial: Partial<ScheduleSlot> & { id: number }): ScheduleSlot {
  return {
    technicianId: 7,
    serviceRequestId: null,
    date: zonedTimeToUtc(todayKey, "00:00", TZ),
    startTime: "12:00",
    endTime: "12:30",
    type: "break",
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  } as ScheduleSlot;
}

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getTechnicianByUserId: fn(),
    getTechnicians: fn(),
    getTechnicianById: fn(),
    getClientById: fn(),
    getServiceRequestById: fn(),
    getServiceRequestsInRange: fn(),
    getUnassignedServiceRequests: fn(),
    getScheduleSlots: fn(),
    getScheduleSlotById: fn(),
    createScheduleSlot: fn(),
    updateScheduleSlot: fn(),
    deleteScheduleSlot: fn(),
    getBusinessSettings: fn(),
    createServiceRequest: fn(),
    updateServiceRequest: fn(),
    notifyJobAssignment: fn(),
    notifyJobRescheduled: fn(),
    notifyStatusUpdate: fn(),
    requestReviewForJob: fn(),
  };
});

const mockedDb = vi.mocked(db);

function installStoreMocks() {
  mockedDb.getTechnicianByUserId.mockImplementation(async (_businessId: number, userId: number) => {
    if (userId === 5) return { id: 7, userId: 5, name: "Mike Tech" } as never;
    if (userId === 6) return { id: 8, userId: 6, name: "Sara Tech" } as never;
    return undefined;
  });
  mockedDb.getTechnicians.mockImplementation(async () => [...technicians.values()]);
  mockedDb.getTechnicianById.mockImplementation(async (_businessId: number, id: number) => technicians.get(id));
  mockedDb.getClientById.mockImplementation(async (_businessId: number, id: number) => clients.get(id));
  mockedDb.getBusinessSettings.mockImplementation(async () => ({
    timezone: TZ,
    workingHoursStart: "08:00",
    workingHoursEnd: "18:00",
  }) as never);

  mockedDb.getServiceRequestById.mockImplementation(async (_businessId: number, id: number) => jobs.get(id));
  mockedDb.getServiceRequestsInRange.mockImplementation(async (_businessId: number, start: Date, end: Date, technicianId?: number) =>
    [...jobs.values()].filter(
      (j) =>
        j.scheduledDate !== null &&
        new Date(j.scheduledDate) >= start &&
        new Date(j.scheduledDate) <= end &&
        (technicianId === undefined || j.technicianId === technicianId),
    ),
  );
  mockedDb.getUnassignedServiceRequests.mockImplementation(async () =>
    [...jobs.values()]
      .filter((j) => j.technicianId === null && (j.status === "new" || j.status === "scheduled"))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
  );
  mockedDb.createServiceRequest.mockImplementation(async (data) => {
    const id = nextId++;
    // NB: makeJob defaults (technicianId 7, status "scheduled") must NOT
    // leak into a create: the DB defaults are unassigned + "new".
    const job = makeJob({ id, ...data });
    job.technicianId = data.technicianId ?? null;
    job.status = data.status ?? "new";
    jobs.set(id, job);
    return id;
  });
  mockedDb.updateServiceRequest.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = jobs.get(id);
    if (row) jobs.set(id, { ...row, ...data });
  });

  mockedDb.getScheduleSlots.mockImplementation(async (_businessId: number, filters?: {
    technicianId?: number;
    date?: Date;
    startDate?: Date;
    endDate?: Date;
  }) => {
    let rows = [...slots.values()];
    if (filters?.technicianId !== undefined) rows = rows.filter((s) => s.technicianId === filters.technicianId);
    if (filters?.startDate && filters?.endDate)
      rows = rows.filter((s) => s.date >= filters.startDate! && s.date <= filters.endDate!);
    if (filters?.date) {
      const start = new Date(filters.date);
      start.setHours(0, 0, 0, 0);
      const end = new Date(filters.date);
      end.setHours(23, 59, 59, 999);
      rows = rows.filter((s) => s.date >= start && s.date <= end);
    }
    return rows.sort(
      (a, b) => a.date.getTime() - b.date.getTime() || a.startTime.localeCompare(b.startTime),
    );
  });
  mockedDb.getScheduleSlotById.mockImplementation(async (_businessId: number, id: number) => slots.get(id) ?? null);
  mockedDb.createScheduleSlot.mockImplementation(async (data) => {
    const id = nextId++;
    slots.set(id, makeSlot({ id, ...data }));
    return id;
  });
  mockedDb.updateScheduleSlot.mockImplementation(async (_businessId: number, id: number, data) => {
    const row = slots.get(id);
    if (row) slots.set(id, { ...row, ...data });
  });
  mockedDb.deleteScheduleSlot.mockImplementation(async (_businessId: number, id: number) => {
    slots.delete(id);
  });

  mockedDb.notifyJobAssignment.mockImplementation(async (_businessId: number, jobId: number, technicianId: number) => {
    assignmentNotices.push({ jobId, technicianId });
  });
  mockedDb.notifyJobRescheduled.mockImplementation(async (_businessId: number, jobId: number) => {
    rescheduleNotices.push(jobId);
  });
  mockedDb.notifyStatusUpdate.mockImplementation(async (_businessId: number, jobId: number, status: string) => {
    statusNotices.push({ jobId, status });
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

beforeEach(() => {
  vi.clearAllMocks();
  jobs = new Map();
  slots = new Map();
  clients = new Map();
  technicians = new Map();
  nextId = 100;
  assignmentNotices = [];
  rescheduleNotices = [];
  statusNotices = [];

  clients.set(1, {
    id: 1,
    name: "Marcus Johnson",
    email: "marcus.johnson@example.com",
    phone: "(313) 555-0142",
    address: "1420 W Grand Blvd",
    city: "Detroit",
    state: "MI",
    zipCode: "48208",
    notes: null,
    totalJobs: 0,
    totalSpent: "0.00",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Client);
  clients.set(2, {
    id: 2,
    name: "Angela Torres",
    email: "angela.torres@example.com",
    phone: "(313) 555-0187",
    address: "87 Elm St",
    city: "Dearborn",
    state: "MI",
    zipCode: "48124",
    notes: null,
    totalJobs: 0,
    totalSpent: "0.00",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Client);
  technicians.set(7, {
    id: 7,
    userId: 5,
    name: "Mike Tech",
    email: "tech@example.com",
    phone: null,
    avatar: null,
    skills: null,
    certifications: null,
    status: "available",
    currentLatitude: "42.33140000",
    currentLongitude: "-83.04580000",
    lastLocationUpdate: new Date("2026-11-29T14:00:00Z"),
    currentJobId: null,
    hourlyRate: "65.00",
    completedJobs: 0,
    rating: "4.90",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Technician);
  technicians.set(8, {
    id: 8,
    userId: 6,
    name: "Sara Tech",
    email: "tech2@example.com",
    phone: null,
    avatar: null,
    skills: null,
    certifications: null,
    status: "available",
    currentLatitude: null,
    currentLongitude: null,
    lastLocationUpdate: null,
    currentJobId: null,
    hourlyRate: "55.00",
    completedJobs: 0,
    rating: "4.80",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Technician);

  // Mike's day: job 10 (09:00–11:00) + lunch break slot 20 (12:00–12:30).
  jobs.set(10, makeJob({ id: 10, technicianId: 7, scheduledStartTime: "09:00", scheduledEndTime: "11:00" }));
  jobs.set(11, makeJob({ id: 11, technicianId: 8, scheduledStartTime: "09:00", scheduledEndTime: "10:00" }));
  slots.set(20, makeSlot({ id: 20, technicianId: 7, type: "break", startTime: "12:00", endTime: "12:30" }));
  installStoreMocks();
});

// ---------------------------------------------------------------------------
// Pure scheduling math (server/scheduling.ts)
// ---------------------------------------------------------------------------

describe("scheduling pure math", () => {
  it("timesOverlap is half-open: touching edges do not overlap", () => {
    expect(timesOverlap(540, 600, 600, 660)).toBe(false); // 09:00–10:00 vs 10:00–11:00
    expect(timesOverlap(540, 601, 600, 660)).toBe(true);
    expect(timesOverlap(540, 660, 600, 630)).toBe(true); // contained
    expect(timesOverlap(600, 630, 540, 660)).toBe(true); // container
    expect(timesOverlap(540, 600, 660, 720)).toBe(false);
  });

  it("dayWindowInZone bounds an ET day (winter: UTC-5)", () => {
    const window = dayWindowInZone("2026-01-15", TZ);
    expect(window.start.toISOString()).toBe("2026-01-15T05:00:00.000Z");
    expect(window.end.toISOString()).toBe("2026-01-16T05:00:00.000Z");
  });

  it("dayWindowInZone bounds an ET day in daylight time (summer: UTC-4)", () => {
    const window = dayWindowInZone("2026-07-15", TZ);
    expect(window.start.toISOString()).toBe("2026-07-15T04:00:00.000Z");
    expect(window.end.toISOString()).toBe("2026-07-16T04:00:00.000Z");
  });

  it("zonedTimeToUtc converts 09:00 ET to 14:00 UTC in winter", () => {
    expect(zonedTimeToUtc("2026-01-15", "09:00", TZ).toISOString()).toBe("2026-01-15T14:00:00.000Z");
  });

  it("checkConflicts flags overlap with another job", () => {
    const warnings = checkConflicts({
      date: todayKey,
      startTime: "10:30",
      endTime: "12:00",
      jobs: [{ id: 10, status: "scheduled", scheduledStartTime: "09:00", scheduledEndTime: "11:00" }],
      slots: [],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(warnings.map((w) => w.code)).toContain("double_booking");
    expect(warnings.find((w) => w.code === "double_booking")?.conflictingJobId).toBe(10);
  });

  it("checkConflicts allows touching edges (end == start)", () => {
    const warnings = checkConflicts({
      date: todayKey,
      startTime: "11:00",
      endTime: "12:00",
      jobs: [{ id: 10, status: "scheduled", scheduledStartTime: "09:00", scheduledEndTime: "11:00" }],
      slots: [],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(warnings).toEqual([]);
  });

  it("checkConflicts ignores completed and cancelled jobs", () => {
    const warnings = checkConflicts({
      date: todayKey,
      startTime: "09:30",
      endTime: "10:30",
      jobs: [
        { id: 10, status: "completed", scheduledStartTime: "09:00", scheduledEndTime: "11:00" },
        { id: 11, status: "cancelled", scheduledStartTime: "09:00", scheduledEndTime: "11:00" },
      ],
      slots: [],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(warnings).toEqual([]);
  });

  it("checkConflicts flags outside working hours", () => {
    const early = checkConflicts({
      date: todayKey,
      startTime: "07:00",
      endTime: "08:30",
      jobs: [],
      slots: [],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(early.map((w) => w.code)).toEqual(["outside_working_hours"]);
    const late = checkConflicts({
      date: todayKey,
      startTime: "17:00",
      endTime: "19:00",
      jobs: [],
      slots: [],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(late.map((w) => w.code)).toEqual(["outside_working_hours"]);
    const inside = checkConflicts({
      date: todayKey,
      startTime: "08:00",
      endTime: "18:00",
      jobs: [],
      slots: [],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(inside).toEqual([]);
  });

  it("checkConflicts flags off-duty time_off and double-books break/meeting", () => {
    const warnings = checkConflicts({
      date: todayKey,
      startTime: "12:15",
      endTime: "13:00",
      jobs: [],
      slots: [
        { id: 20, type: "break", startTime: "12:00", endTime: "12:30" },
        { id: 21, type: "time_off", startTime: "12:45", endTime: "17:00" },
      ],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    });
    expect(warnings.map((w) => w.code).sort()).toEqual(["double_booking", "off_duty"]);
    expect(warnings.find((w) => w.code === "off_duty")?.conflictingSlotId).toBe(21);
    expect(warnings.find((w) => w.code === "double_booking")?.conflictingSlotId).toBe(20);
  });

  it("checkConflicts excludes the job/slot being moved", () => {
    const warnings = checkConflicts({
      date: todayKey,
      startTime: "09:00",
      endTime: "11:00",
      jobs: [{ id: 10, status: "scheduled", scheduledStartTime: "09:00", scheduledEndTime: "11:00" }],
      slots: [{ id: 20, type: "break", startTime: "09:00", endTime: "11:00" }],
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
      excludeJobId: 10,
      excludeSlotId: 20,
    });
    expect(warnings).toEqual([]);
  });

  it("jobLateness: scheduled start passed + not started = late; in_progress/completed = not late", () => {
    const now = zonedTimeToUtc(todayKey, "12:00", TZ);
    const late = jobLateness(
      { id: 10, status: "scheduled", scheduledStartTime: "09:00", scheduledEndTime: "11:00" },
      todayKey,
      TZ,
      now,
    );
    expect(late).toEqual({ late: true, minutesLate: 180 });
    const started = jobLateness(
      { id: 10, status: "in_progress", scheduledStartTime: "09:00", scheduledEndTime: "11:00" },
      todayKey,
      TZ,
      now,
    );
    expect(started.late).toBe(false);
    const future = jobLateness(
      { id: 10, status: "scheduled", scheduledStartTime: "13:00", scheduledEndTime: "14:00" },
      todayKey,
      TZ,
      now,
    );
    expect(future.late).toBe(false);
    const unscheduled = jobLateness(
      { id: 10, status: "new", scheduledStartTime: null, scheduledEndTime: null },
      todayKey,
      TZ,
      now,
    );
    expect(unscheduled.late).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// schedule.checkConflicts (router)
// ---------------------------------------------------------------------------

describe("schedule.checkConflicts", () => {
  it("warns on double-booking and returns no warnings for a free slot", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const busy = await caller.schedule.checkConflicts({
      technicianId: 7,
      date: todayKey,
      startTime: "10:00",
      endTime: "12:00",
    });
    expect(busy.warnings.map((w) => w.code)).toContain("double_booking");
    expect(busy.timezone).toBe(TZ);
    const free = await caller.schedule.checkConflicts({
      technicianId: 7,
      date: todayKey,
      startTime: "13:00",
      endTime: "14:00",
    });
    expect(free.warnings).toEqual([]);
  });

  it("warns on a break overlap and on off-duty time_off", async () => {
    slots.set(21, makeSlot({ id: 21, technicianId: 7, type: "time_off", startTime: "14:00", endTime: "17:00" }));
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.schedule.checkConflicts({
      technicianId: 7,
      date: todayKey,
      startTime: "12:15",
      endTime: "14:30",
    });
    expect(result.warnings.map((w) => w.code).sort()).toEqual(["double_booking", "off_duty"]);
  });

  it("warns outside working hours", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.schedule.checkConflicts({
      technicianId: 8,
      date: todayKey,
      startTime: "07:00",
      endTime: "08:00",
    });
    expect(result.warnings.map((w) => w.code)).toEqual(["outside_working_hours"]);
  });

  it("a technician is forced to their own calendar", async () => {
    const caller = appRouter.createCaller(ctxFor(techUser));
    // Asking about Sara's (8) calendar still checks Mike's (7): 10:00 overlaps job 10.
    const result = await caller.schedule.checkConflicts({
      technicianId: 8,
      date: todayKey,
      startTime: "10:00",
      endTime: "10:30",
    });
    expect(result.warnings.map((w) => w.code)).toContain("double_booking");
  });

  it("excludeJobId lets a reschedule keep its own slot", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.schedule.checkConflicts({
      technicianId: 7,
      date: todayKey,
      startTime: "09:00",
      endTime: "11:00",
      excludeJobId: 10,
    });
    expect(result.warnings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// requests.reschedule + requests.update wiring
// ---------------------------------------------------------------------------

describe("requests.reschedule", () => {
  it("assigns an unassigned job, flips new -> scheduled, and notifies the technician", async () => {
    jobs.set(
      12,
      makeJob({
        id: 12,
        clientId: 2,
        title: "Unclog bathroom drain",
        status: "new",
        technicianId: null,
        scheduledDate: null,
        scheduledStartTime: null,
        scheduledEndTime: null,
        createdAt: new Date("2026-11-18T12:00:00Z"),
      }),
    );
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const updated = await caller.requests.reschedule({
      id: 12,
      technicianId: 7,
      scheduledDate: todayKey,
      scheduledStartTime: "13:00",
      scheduledEndTime: "14:00",
    });
    expect(updated).not.toBeNull();
    expect(updated?.technicianId).toBe(7);
    expect(updated?.status).toBe("scheduled");
    expect(assignmentNotices).toEqual([{ jobId: 12, technicianId: 7 }]);
    expect(rescheduleNotices).toContain(12);
  });

  it("refuses a double-booking without acknowledgement, saves with it", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(
      caller.requests.reschedule({ id: 11, technicianId: 7, scheduledDate: todayKey, scheduledStartTime: "10:00", scheduledEndTime: "11:00" }),
      "BAD_REQUEST",
    );
    expect(jobs.get(11)?.technicianId).toBe(8); // unchanged
    const updated = await caller.requests.reschedule({
      id: 11,
      technicianId: 7,
      scheduledDate: todayKey,
      scheduledStartTime: "10:00",
      scheduledEndTime: "11:00",
      acknowledgeWarnings: true,
    });
    expect(updated?.technicianId).toBe(7);
    expect(assignmentNotices).toEqual([{ jobId: 11, technicianId: 7 }]);
  });

  it("refuses an off-duty assignment without acknowledgement", async () => {
    slots.set(21, makeSlot({ id: 21, technicianId: 7, type: "time_off", startTime: "09:00", endTime: "17:00" }));
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(
      caller.requests.reschedule({ id: 11, technicianId: 7, scheduledDate: todayKey, scheduledStartTime: "10:00", scheduledEndTime: "11:00" }),
      "BAD_REQUEST",
    );
  });

  it("a pure time move notifies the reschedule channel, not assignment", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await caller.requests.reschedule({ id: 10, scheduledStartTime: "13:00", scheduledEndTime: "15:00" });
    expect(assignmentNotices).toEqual([]);
    expect(rescheduleNotices).toEqual([10]);
    expect(jobs.get(10)?.scheduledStartTime).toBe("13:00");
  });

  it("rejects start >= end and unknown jobs; technicians are forbidden", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(
      caller.requests.reschedule({ id: 10, scheduledStartTime: "11:00", scheduledEndTime: "09:00" }),
      "BAD_REQUEST",
    );
    await expectCode(caller.requests.reschedule({ id: 999, technicianId: 7 }), "NOT_FOUND");
    await expectCode(
      appRouter.createCaller(ctxFor(techUser)).requests.reschedule({ id: 10, scheduledStartTime: "13:00" }),
      "FORBIDDEN",
    );
  });
});

describe("requests.create / requests.update scheduling wiring", () => {
  it("creates a job unassigned (no technicianId)", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const id = await caller.requests.create({ clientId: 1, title: "New unassigned job" });
    const created = jobs.get(id);
    expect(created).toBeDefined();
    expect(created?.technicianId).toBeNull();
    expect(created?.status).toBe("new");
  });

  it("requests.update refuses a double-booking through the generic path", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(
      caller.requests.update({ id: 11, technicianId: 7, scheduledDate: todayKey, scheduledStartTime: "10:00", scheduledEndTime: "11:00" }),
      "BAD_REQUEST",
    );
    const updated = await caller.requests.update({
      id: 11,
      technicianId: 7,
      scheduledDate: todayKey,
      scheduledStartTime: "10:00",
      scheduledEndTime: "11:00",
      acknowledgeWarnings: true,
    });
    expect(updated).toBeUndefined(); // requests.update returns void (Phase 3)
    expect(jobs.get(11)?.technicianId).toBe(7);
  });

  it("requests.update re-saving the same technician does not trip the check", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await caller.requests.update({ id: 10, title: "Retitled", technicianId: 7, status: "scheduled" });
    expect(jobs.get(10)?.title).toBe("Retitled");
  });
});

// ---------------------------------------------------------------------------
// schedule slots: create / update / delete (non-job blocks only)
// ---------------------------------------------------------------------------

describe("schedule slots (non-job blocks)", () => {
  it("creates a break and refuses a job-type slot", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const id = await caller.schedule.create({
      technicianId: 8,
      date: todayKey,
      startTime: "12:00",
      endTime: "12:30",
      type: "break",
      notes: "Lunch",
    });
    expect(slots.get(id)?.type).toBe("break");
    // The old "job" type no longer exists in the input enum.
    await expectCode(
      caller.schedule.create({
        technicianId: 8,
        date: todayKey,
        startTime: "13:00",
        endTime: "14:00",
        // @ts-expect-error "job" is not a valid slot type any more
        type: "job",
      }),
      "BAD_REQUEST",
    );
  });

  it("refuses a break overlapping a job unless acknowledged", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    await expectCode(
      caller.schedule.create({ technicianId: 7, date: todayKey, startTime: "10:00", endTime: "10:30", type: "break" }),
      "BAD_REQUEST",
    );
    const id = await caller.schedule.create({
      technicianId: 7,
      date: todayKey,
      startTime: "10:00",
      endTime: "10:30",
      type: "break",
      acknowledgeWarnings: true,
    });
    expect(slots.get(id)?.type).toBe("break");
  });

  it("update excludes its own slot from the check; delete 404s on a missing slot", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    // Moving the lunch break 12:00–12:30 to 12:15–12:45 overlaps nothing.
    await caller.schedule.update({ id: 20, startTime: "12:15", endTime: "12:45" });
    expect(slots.get(20)?.startTime).toBe("12:15");
    await expectCode(caller.schedule.update({ id: 999, startTime: "09:00" }), "NOT_FOUND");
    await expectCode(caller.schedule.delete({ id: 999 }), "NOT_FOUND");
    await caller.schedule.delete({ id: 20 });
    expect(slots.has(20)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// schedule.range / unassigned / dispatchBoard
// ---------------------------------------------------------------------------

describe("schedule.range", () => {
  it("returns jobs + slots together for a date range", async () => {
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const result = await caller.schedule.range({ startDate: todayKey, endDate: todayKey });
    expect(result.timezone).toBe(TZ);
    expect(result.jobs.map((j) => j.id).sort()).toEqual([10, 11]);
    expect(result.jobs.find((j) => j.id === 10)?.clientName).toBe("Marcus Johnson");
    expect(result.slots.map((s) => s.id)).toEqual([20]);
  });

  it("a technician sees only their own jobs and slots", async () => {
    const caller = appRouter.createCaller(ctxFor(techUser));
    const result = await caller.schedule.range({ startDate: todayKey, endDate: todayKey });
    expect(result.jobs.map((j) => j.id)).toEqual([10]);
    expect(result.slots.map((s) => s.id)).toEqual([20]);
    const sara = appRouter.createCaller(ctxFor(otherTechUser));
    const saraResult = await sara.schedule.range({ startDate: todayKey, endDate: todayKey });
    expect(saraResult.jobs.map((j) => j.id)).toEqual([11]);
    expect(saraResult.slots).toEqual([]);
  });
});

describe("schedule.unassigned", () => {
  it("returns unassigned jobs oldest first with client + address + date", async () => {
    jobs.set(
      12,
      makeJob({
        id: 12,
        clientId: 2,
        title: "Unclog bathroom drain",
        status: "new",
        technicianId: null,
        scheduledDate: null,
        scheduledStartTime: null,
        scheduledEndTime: null,
        createdAt: new Date("2026-11-18T12:00:00Z"),
      }),
    );
    jobs.set(
      13,
      makeJob({
        id: 13,
        clientId: 1,
        title: "Add outdoor outlet",
        status: "new",
        technicianId: null,
        scheduledDate: null,
        scheduledStartTime: null,
        scheduledEndTime: null,
        createdAt: new Date("2026-11-19T12:00:00Z"),
      }),
    );
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const queue = await caller.schedule.unassigned();
    expect(queue.map((j) => j.id)).toEqual([12, 13]); // oldest first
    expect(queue[0].clientName).toBe("Angela Torres");
    expect(queue[0].address).toBe("1420 W Grand Blvd");
    expect(queue[0].scheduledDate).toBeNull();
  });

  it("technicians are forbidden from the dispatch queue", async () => {
    await expectCode(appRouter.createCaller(ctxFor(techUser)).schedule.unassigned(), "FORBIDDEN");
  });
});

describe("schedule.dispatchBoard", () => {
  it("returns per-technician jobs with lateness, live location, and the queue", async () => {
    // Lateness is computed against wall-clock now, so the start must be
    // safely in the past at ANY time of day. A fixed "00:01" start failed
    // for runs between 00:00 and 00:01 ET (pre-existing midnight flake —
    // jobLateness returns not-late when minutesLate <= 0). Use a start
    // 2h ago and board the date that start falls on, so the job is ~120
    // min late no matter when the suite runs.
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const boardDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(twoHoursAgo);
    const hhmm = new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    jobs.get(10)!.scheduledDate = zonedTimeToUtc(boardDate, "00:00", TZ);
    jobs.get(11)!.scheduledDate = zonedTimeToUtc(boardDate, "00:00", TZ);
    jobs.get(10)!.scheduledStartTime = hhmm.format(twoHoursAgo);
    jobs.get(10)!.scheduledEndTime = hhmm.format(new Date(Date.now() - 60 * 60 * 1000));
    const caller = appRouter.createCaller(ctxFor(adminUser));
    const board = await caller.schedule.dispatchBoard({ date: boardDate });
    expect(board.date).toBe(boardDate);
    expect(board.timezone).toBe(TZ);
    const mike = board.technicians.find((t) => t.technicianId === 7);
    expect(mike?.currentLatitude).toBe("42.33140000");
    expect(mike?.currentLongitude).toBe("-83.04580000");
    expect(mike?.lastLocationUpdate).not.toBeNull();
    const mikeJob = mike?.jobs.find((j) => j.id === 10);
    expect(mikeJob?.late).toBe(true);
    expect(mikeJob?.minutesLate).toBeGreaterThan(0);
    expect(mikeJob?.clientName).toBe("Marcus Johnson");
    const sara = board.technicians.find((t) => t.technicianId === 8);
    expect(sara?.currentLatitude).toBeNull();
    expect(sara?.jobs.map((j) => j.id)).toEqual([11]);
    expect(board.unassigned).toEqual([]);
  });

  it("a technician sees only their own row and no unassigned queue", async () => {
    jobs.set(
      12,
      makeJob({
        id: 12,
        clientId: 2,
        title: "Unclog bathroom drain",
        status: "new",
        technicianId: null,
        scheduledDate: null,
        scheduledStartTime: null,
        scheduledEndTime: null,
      }),
    );
    const caller = appRouter.createCaller(ctxFor(techUser));
    const board = await caller.schedule.dispatchBoard({ date: todayKey });
    expect(board.technicians.map((t) => t.technicianId)).toEqual([7]);
    expect(board.unassigned).toEqual([]);
  });
});
