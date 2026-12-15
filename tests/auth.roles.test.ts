import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { COOKIE_NAME, ONE_YEAR_MS } from "../shared/const";
import { hashPassword } from "../server/_core/passwords";
import * as db from "../server/db";

// Mock the whole db module: no test here may touch the real database.
vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    setUserPasswordHash: fn(),
    getTechnicianByUserId: fn(),
    getPushTokenByToken: fn(),
    upsertUser: fn(),
    getUserByOpenId: fn(),
    getClients: fn(),
    getClientById: fn(),
    createClient: fn(),
    updateClient: fn(),
    deleteClient: fn(),
    getClientByEmail: fn(),
    // Phase 5 — CRM (detail, properties, tags, notes, leads, comms, reviews)
    getClientDetail: fn(),
    getClientProperties: fn(),
    getClientPropertyById: fn(),
    createClientProperty: fn(),
    updateClientProperty: fn(),
    deleteClientProperty: fn(),
    getClientTags: fn(),
    getClientTagById: fn(),
    getClientTagsForClient: fn(),
    createClientTag: fn(),
    addClientTag: fn(),
    removeClientTag: fn(),
    getClientNotes: fn(),
    createClientNote: fn(),
    getLeads: fn(),
    getLeadById: fn(),
    getLeadByServiceRequestId: fn(),
    createLead: fn(),
    updateLead: fn(),
    convertLead: fn(),
    getLeadRows: fn(),
    getLeadRowById: fn(),
    resolveServiceCategoryId: fn(),
    getClientCommunications: fn(),
    logCommunication: fn(),
    getClientCommunicationById: fn(),
    getClientReviews: fn(),
    getReviewByServiceRequestId: fn(),
    createClientReview: fn(),
    requestReviewForJob: fn(),
    getPaymentsByClient: fn(),
    getJobPhotos: fn(),
    getTechnicians: fn(),
    getTechnicianById: fn(),
    createTechnician: fn(),
    updateTechnician: fn(),
    updateTechnicianLocation: fn(),
    deleteTechnician: fn(),
    getServiceCategories: fn(),
    createServiceCategory: fn(),
    updateServiceCategory: fn(),
    getServiceRequests: fn(),
    getServiceRequestById: fn(),
    getServiceRequestsByDate: fn(),
    // Phase 4 — scheduling (conflict check + reschedule notifications)
    getServiceRequestsInRange: fn(),
    getUnassignedServiceRequests: fn(),
    getScheduleSlotById: fn(),
    notifyJobRescheduled: fn(),
    createServiceRequest: fn(),
    updateServiceRequest: fn(),
    deleteServiceRequest: fn(),
    // Phase 3 — completion gate (requests.update -> completed)
    getIncompleteRequiredChecklistItems: fn(),
    getJobSignatureByJobId: fn(),
    getInvoices: fn(),
    getInvoiceById: fn(),
    createInvoice: fn(),
    updateInvoice: fn(),
    deleteInvoice: fn(),
    generateInvoiceNumber: fn(),
    getPayments: fn(),
    createPayment: fn(),
    updatePayment: fn(),
    getScheduleSlots: fn(),
    createScheduleSlot: fn(),
    updateScheduleSlot: fn(),
    deleteScheduleSlot: fn(),
    getBusinessSettings: fn(),
    upsertBusinessSettings: fn(),
    getDashboardStats: fn(),
    getNotifications: fn(),
    getNotificationById: fn(),
    createNotification: fn(),
    markNotificationRead: fn(),
    markAllNotificationsRead: fn(),
    getUnreadNotificationCount: fn(),
    deleteNotification: fn(),
    getNotificationPreferences: fn(),
    upsertNotificationPreferences: fn(),
    getPushTokens: fn(),
    registerPushToken: fn(),
    deactivatePushToken: fn(),
    sendNotification: fn(),
    notifyJobAssignment: fn(),
    notifyAppointmentReminder: fn(),
    notifyPaymentConfirmation: fn(),
    notifyStatusUpdate: fn(),
    getRecurringServices: fn(),
    getRecurringServiceById: fn(),
    createRecurringService: fn(),
    updateRecurringService: fn(),
    deleteRecurringService: fn(),
    pauseRecurringService: fn(),
    resumeRecurringService: fn(),
    calculateNextServiceDate: fn(),
    // Phase 1 — estimates (staff router)
    getEstimates: fn(),
    getEstimateById: fn(),
    createEstimate: fn(),
    updateEstimate: fn(),
    deleteEstimate: fn(),
    generateEstimateNumber: fn(),
    sendEstimate: fn(),
    markEstimateViewed: fn(),
    respondToEstimate: fn(),
    convertEstimate: fn(),
    expireDueEstimates: fn(),
    getUnansweredEstimates: fn(),
    queueEstimateReminder: fn(),
    getEstimateTemplates: fn(),
    getEstimateTemplateById: fn(),
    createEstimateTemplate: fn(),
    updateEstimateTemplate: fn(),
    deleteEstimateTemplate: fn(),
  };
});

// Mock the session-token issuer: no test here may sign a real JWT.
vi.mock("../server/_core/sdk", () => ({
  sdk: {
    createSessionToken: vi.fn(async () => "test-session-token"),
  },
}));

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    businessId: 1,
    id: 1,
    openId: "user-openid",
    name: "Test User",
    email: "test@example.com",
    loginMethod: "email",
    role: "user",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    resetTokenHash: null,
    resetTokenExpiresAt: null,
    tokenVersion: 0,
    ...overrides,
  } as UserRow;
}

const adminUser = makeUser({ id: 1, openId: "admin-openid", name: "Owner", email: "owner@example.com", role: "admin" });
const techUser = makeUser({ id: 5, openId: "tech-openid", name: "Mike Tech", email: "tech@example.com", role: "technician" });
const plainUser = makeUser({ id: 9, openId: "plain-openid", name: "Plain User", email: "plain@example.com", role: "user" });

function makeCtx(user: UserRow | null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {} },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

/** Call a procedure on a caller by its dotted path, e.g. "clients.list". */
function callPath(caller: ReturnType<typeof appRouter.createCaller>, path: string): Promise<unknown> {
  const segments = path.split(".");
  let target: unknown = caller;
  for (const segment of segments) {
    target = (target as Record<string, unknown>)[segment];
  }
  if (typeof target !== "function") throw new Error(`No procedure at path ${path}`);
  return (target as (input?: unknown) => Promise<unknown>)();
}

async function expectCode(promise: Promise<unknown>, code: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST") {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

const ownRequest = {
  id: 10,
  clientId: 1,
  technicianId: 7,
  title: "Fix leaky faucet",
  status: "scheduled",
  priority: "medium",
};
const otherRequest = {
  id: 11,
  clientId: 1,
  technicianId: 99,
  title: "Other job",
  status: "scheduled",
  priority: "medium",
};
const techRow = { id: 7, userId: 5, name: "Mike Tech", email: "tech@example.com", status: "available" };
const ownNotification = {
  id: 20,
  recipientType: "technician",
  recipientId: 7,
  type: "job_assignment",
  title: "New Job",
  message: "Assigned",
  isRead: false,
};
const otherNotification = { ...ownNotification, id: 21, recipientId: 99 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(db.getTechnicianByUserId).mockImplementation(async (_businessId: number, userId: number) =>
    userId === 5 ? (techRow as never) : undefined,
  );
  vi.mocked(db.getServiceRequests).mockImplementation(async (_businessId: number, filters?: { technicianId?: number }) =>
    filters?.technicianId === 7 ? [ownRequest as never] : [ownRequest as never, otherRequest as never],
  );
  vi.mocked(db.getServiceRequestById).mockImplementation(async (_businessId: number, id: number) =>
    id === 10 ? (ownRequest as never) : (otherRequest as never),
  );
  vi.mocked(db.getServiceRequestsByDate).mockResolvedValue([ownRequest as never, otherRequest as never]);
  // Phase 4 — conflict check defaults: empty calendar, business hours 08:00–18:00 ET.
  vi.mocked(db.getServiceRequestsInRange).mockResolvedValue([]);
  vi.mocked(db.getScheduleSlots).mockResolvedValue([]);
  vi.mocked(db.getBusinessSettings).mockResolvedValue({
    timezone: "America/New_York",
    workingHoursStart: "08:00",
    workingHoursEnd: "18:00",
  } as never);
  vi.mocked(db.getTechnicianById).mockImplementation(async (_businessId: number, id: number) =>
    id === 7 ? (techRow as never) : undefined,
  );
  vi.mocked(db.getNotifications).mockResolvedValue([ownNotification as never]);
  vi.mocked(db.getNotificationById).mockImplementation(async (_businessId: number, id: number) =>
    id === 20 ? (ownNotification as never) : (otherNotification as never),
  );
  vi.mocked(db.getPushTokenByToken).mockResolvedValue(undefined);
  vi.mocked(db.getUserByEmail).mockResolvedValue(undefined);
});

describe("auth roles — unauthenticated access", () => {
  it("returns UNAUTHORIZED for every business procedure (enumerated from the router)", async () => {
    const { ctx } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);
    // Public procedures that must stay open: auth.me, auth.logout, auth.login,
    // auth.requestPasswordReset, auth.resetPassword (staff password reset),
    // portal.login, portal.requestReset, portal.resetPassword (portal has its
    // own auth flow; the rest of the portal router requires a portal token),
    // booking.services, booking.submit (public online booking form),
    // instantQuotes.submit (public instant-quote form),
    // instantQuoteFlows.publicList (public instant-quote flow picker —
    // added by the Phase 9 app worker; the form cannot work without it),
    // and
    // system.health (a public liveness check).
    const publicPaths = new Set([
      "auth.me",
      "auth.logout",
      "auth.login",
      "auth.requestPasswordReset",
      "auth.resetPassword",
      "portal.login",
      "portal.requestReset",
      "portal.resetPassword",
      "booking.services",
      "booking.submit",
      "instantQuotes.submit",
      "instantQuoteFlows.publicList",
      "system.health",
      "tenancy.signup",
      "tenancy.acceptInvite",
    ]);
    const paths = Object.keys(appRouter._def.procedures).filter((p) => !publicPaths.has(p));

    expect(paths.length).toBeGreaterThan(50);
    expect(paths).toContain("clients.list");
    expect(paths).toContain("clients.create");
    expect(paths).toContain("requests.update");
    expect(paths).toContain("settings.update");
    expect(paths).toContain("system.notifyOwner");

    for (const path of paths) {
      await expectCode(callPath(caller, path), "UNAUTHORIZED");
    }
  });

  it("still allows the public auth procedures without a session", async () => {
    const { ctx } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.auth.me()).resolves.toBeNull();
  });
});

describe("auth roles — admin-only mutations", () => {
  // Valid inputs for each admin-only mutation.
  const adminMutations: { path: string; input: unknown }[] = [
    { path: "clients.create", input: { name: "New Client" } },
    { path: "clients.update", input: { id: 1, name: "Renamed" } },
    { path: "clients.delete", input: { id: 1 } },
    // Phase 5 — CRM admin mutations
    { path: "clients.createProperty", input: { clientId: 1, label: "Home", address: "1 Main St" } },
    { path: "clients.updateProperty", input: { id: 1, label: "Renamed" } },
    { path: "clients.deleteProperty", input: { id: 1 } },
    { path: "clients.createTag", input: { name: "VIP" } },
    { path: "clients.addTag", input: { clientId: 1, tagId: 1 } },
    { path: "clients.removeTag", input: { clientId: 1, tagId: 1 } },
    { path: "clients.addNote", input: { clientId: 1, body: "Note" } },
    { path: "clients.setSegment", input: { id: 1, segment: "vip" } },
    { path: "clients.importCsv", input: { csv: "name,email\nAcme,acme@example.com" } },
    { path: "leads.convert", input: { id: 1 } },
    { path: "technicians.create", input: { name: "New Tech" } },
    { path: "technicians.update", input: { id: 7, name: "Renamed" } },
    { path: "technicians.delete", input: { id: 7 } },
    { path: "categories.create", input: { name: "Plumbing" } },
    { path: "categories.update", input: { id: 1, name: "Renamed" } },
    { path: "requests.create", input: { clientId: 1, title: "New job" } },
    { path: "requests.delete", input: { id: 10 } },
    { path: "invoices.create", input: { clientId: 1, subtotal: "10.00", total: "10.00" } },
    { path: "invoices.update", input: { id: 1, total: "12.00" } },
    { path: "invoices.delete", input: { id: 1 } },
    { path: "payments.create", input: { invoiceId: 1, clientId: 1, amount: "5.00", method: "cash" } },
    { path: "payments.update", input: { id: 1, status: "refunded" } },
    { path: "schedule.create", input: { technicianId: 7, date: "2026-01-05", startTime: "09:00", endTime: "10:00", type: "break" } },
    { path: "schedule.update", input: { id: 1, startTime: "10:00" } },
    { path: "schedule.delete", input: { id: 1 } },
    { path: "requests.reschedule", input: { id: 10, technicianId: 7 } },
    { path: "settings.update", input: { businessName: "New Name" } },
    {
      path: "notifications.send",
      input: { recipientType: "technician", recipientId: 7, type: "general", title: "Hi", message: "Hello" },
    },
    { path: "recurringServices.create", input: { clientId: 1, title: "Monthly", frequency: "monthly", startDate: "2026-01-01" } },
    { path: "recurringServices.update", input: { id: 1, title: "Renamed" } },
    { path: "recurringServices.delete", input: { id: 1 } },
    { path: "recurringServices.pause", input: { id: 1 } },
    { path: "recurringServices.resume", input: { id: 1 } },
    { path: "estimates.create", input: { clientId: 1, title: "Job", lineItems: [{ description: "Work", quantity: 1, unitPrice: 10 }] } },
    { path: "estimates.update", input: { id: 1, title: "Renamed" } },
    { path: "estimates.delete", input: { id: 1 } },
    { path: "estimates.send", input: { id: 1 } },
    { path: "estimates.markViewed", input: { id: 1 } },
    { path: "estimates.expire", input: { id: 1 } },
    { path: "estimates.expireDue", input: undefined },
    { path: "estimates.convert", input: { id: 1 } },
    { path: "estimates.remind", input: { id: 1 } },
    { path: "estimates.createFromTemplate", input: { templateId: 1, clientId: 1, title: "Job" } },
    { path: "estimates.templates.create", input: { name: "Template", lineItems: [{ description: "Work", quantity: 1, unitPrice: 10 }] } },
    { path: "estimates.templates.update", input: { id: 1, name: "Renamed" } },
    { path: "estimates.templates.delete", input: { id: 1 } },
  ];

  it.each([
    ["technician", techUser],
    ["plain user", plainUser],
  ])("%s gets FORBIDDEN on every admin-only mutation and no write happens", async (_label, user) => {
    const { ctx } = makeCtx(user);
    const caller = appRouter.createCaller(ctx);
    for (const { path, input } of adminMutations) {
      const segments = path.split(".");
      let target: unknown = caller;
      for (const segment of segments) target = (target as Record<string, unknown>)[segment];
      await expectCode((target as (input: unknown) => Promise<unknown>)(input), "FORBIDDEN");
    }
    expect(db.createClient).not.toHaveBeenCalled();
    expect(db.deleteClient).not.toHaveBeenCalled();
    expect(db.createInvoice).not.toHaveBeenCalled();
    expect(db.upsertBusinessSettings).not.toHaveBeenCalled();
    expect(db.sendNotification).not.toHaveBeenCalled();
  });

  it("admin can perform admin-only mutations", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    vi.mocked(db.createClient).mockResolvedValue(42);
    await expect(caller.clients.create({ name: "New Client" })).resolves.toBe(42);
    expect(db.createClient).toHaveBeenCalledWith(expect.objectContaining({ name: "New Client", businessId: 1 }));
    await expect(caller.settings.update({ businessName: "New Name" })).resolves.toBeUndefined();
    expect(db.upsertBusinessSettings).toHaveBeenCalledWith(1, { businessName: "New Name" });
  });
});

describe("auth roles — technician scoping", () => {
  it("technician can read lists", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    vi.mocked(db.getClients).mockResolvedValue([{ id: 1, name: "Acme" } as never]);
    vi.mocked(db.getTechnicians).mockResolvedValue([techRow as never]);
    vi.mocked(db.getInvoices).mockResolvedValue([]);
    await expect(caller.clients.list()).resolves.toEqual([{ id: 1, name: "Acme" }]);
    await expect(caller.technicians.list()).resolves.toEqual([techRow]);
    await expect(caller.invoices.list()).resolves.toEqual([]);
  });

  it("technician requests.list is forced to their own assigned jobs", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.requests.list();
    expect(db.getServiceRequests).toHaveBeenCalledWith(1, { technicianId: 7 });
    expect(result).toEqual([ownRequest]);
  });

  it("technician requests.get allows own job, forbids others", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.requests.get({ id: 10 })).resolves.toEqual(ownRequest);
    await expectCode(caller.requests.get({ id: 11 }), "FORBIDDEN");
  });

  it("technician requests.byDate and dashboard.todayJobs return only own jobs", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.requests.byDate({ date: "2026-01-05" })).resolves.toEqual([ownRequest]);
    await expect(caller.dashboard.todayJobs()).resolves.toEqual([ownRequest]);
  });

  it("technician requests.update allows only status/cost/notes/time fields on own jobs", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await caller.requests.update({
      id: 10,
      status: "in_progress",
      actualCost: "120.00",
      completionNotes: "Fixed",
      actualStartTime: "2026-01-05T09:00:00Z",
      // Fields a technician must NOT be able to change:
      title: "HACKED",
      technicianId: 99,
      estimatedCost: "1.00",
    });
    expect(db.updateServiceRequest).toHaveBeenCalledTimes(1);
    const [, , data] = vi.mocked(db.updateServiceRequest).mock.calls[0] as [number, number, Record<string, unknown>];
    expect(data).toMatchObject({ status: "in_progress", actualCost: "120.00", completionNotes: "Fixed" });
    expect(data).not.toHaveProperty("title");
    expect(data).not.toHaveProperty("technicianId");
    expect(data).not.toHaveProperty("estimatedCost");
    expect(data.actualStartTime).toBeInstanceOf(Date);
  });

  it("technician requests.update on a job assigned to someone else is FORBIDDEN", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.requests.update({ id: 11, status: "completed" }), "FORBIDDEN");
    expect(db.updateServiceRequest).not.toHaveBeenCalled();
  });

  it("admin requests.update may change any field", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await caller.requests.update({ id: 10, title: "Retitled", technicianId: 7, status: "scheduled" });
    expect(db.updateServiceRequest).toHaveBeenCalledWith(
      1,
      10,
      expect.objectContaining({ title: "Retitled", technicianId: 7 }),
    );
  });

  it("technician updateLocation works only for their own technician record", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expect(
      caller.technicians.updateLocation({ id: 7, latitude: "42.3", longitude: "-83.0" }),
    ).resolves.toBeUndefined();
    expect(db.updateTechnicianLocation).toHaveBeenCalledWith(1, 7, "42.3", "-83.0");
    await expectCode(
      caller.technicians.updateLocation({ id: 99, latitude: "42.3", longitude: "-83.0" }),
      "FORBIDDEN",
    );
    expect(db.updateTechnicianLocation).toHaveBeenCalledTimes(1);
  });

  it("plain user cannot update any technician location", async () => {
    const { ctx } = makeCtx(plainUser);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.technicians.updateLocation({ id: 7, latitude: "42.3", longitude: "-83.0" }),
      "FORBIDDEN",
    );
    expect(db.updateTechnicianLocation).not.toHaveBeenCalled();
  });

  it("technician notifications are scoped to their own recipient", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await caller.notifications.list({ recipientType: "client", recipientId: 1 });
    expect(db.getNotifications).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ recipientType: "technician", recipientId: 7 }),
    );
    await expect(caller.notifications.get({ id: 20 })).resolves.toEqual(ownNotification);
    await expectCode(caller.notifications.get({ id: 21 }), "FORBIDDEN");
    await caller.notifications.unreadCount({ recipientType: "client", recipientId: 1 });
    expect(db.getUnreadNotificationCount).toHaveBeenCalledWith(1, "technician", 7);
    await caller.notifications.markRead({ id: 20 });
    expect(db.markNotificationRead).toHaveBeenCalledWith(1, 20);
    await expectCode(caller.notifications.markRead({ id: 21 }), "FORBIDDEN");
    await caller.notifications.markAllRead({ recipientType: "client", recipientId: 1 });
    expect(db.markAllNotificationsRead).toHaveBeenCalledWith(1, "technician", 7);
  });

  it("technician pushTokens.register is forced to their own recipient", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await caller.pushTokens.register({
      recipientType: "client",
      recipientId: 1,
      token: "ExponentPushToken[abc]",
      platform: "android",
    });
    expect(db.registerPushToken).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        recipientType: "technician",
        recipientId: 7,
        token: "ExponentPushToken[abc]",
        platform: "android",
      }),
    );
  });

  it("notification delete and preference writes are self-scoped, not admin-only", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    // Own notification: allowed. Someone else's: forbidden.
    await expect(caller.notifications.delete({ id: 20 })).resolves.toBeUndefined();
    expect(db.deleteNotification).toHaveBeenCalledWith(1, 20);
    await expectCode(caller.notifications.delete({ id: 21 }), "FORBIDDEN");
    expect(db.deleteNotification).toHaveBeenCalledTimes(1);
    // Preference write for another recipient is forced to the caller's own scope.
    await caller.notificationPreferences.update({
      recipientType: "client",
      recipientId: 1,
      reminderHoursBefore: 6,
    });
    expect(db.upsertNotificationPreferences).toHaveBeenCalledWith(1, "technician", 7, {
      reminderHoursBefore: 6,
    });
  });

  it("technician pushTokens.deactivate works only for their own tokens", async () => {
    vi.mocked(db.getPushTokenByToken).mockImplementation(async (token: string) => {
      if (token === "own-token")
        return { id: 1, recipientType: "technician", recipientId: 7, token } as never;
      if (token === "other-token")
        return { id: 2, recipientType: "technician", recipientId: 99, token } as never;
      return undefined;
    });
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await expect(caller.pushTokens.deactivate({ token: "own-token" })).resolves.toBeUndefined();
    expect(db.deactivatePushToken).toHaveBeenCalledWith("own-token");
    await expectCode(caller.pushTokens.deactivate({ token: "other-token" }), "FORBIDDEN");
    expect(db.deactivatePushToken).toHaveBeenCalledTimes(1);
  });

  it("technician schedule.list is forced to their own slots", async () => {
    const { ctx } = makeCtx(techUser);
    const caller = appRouter.createCaller(ctx);
    await caller.schedule.list();
    expect(db.getScheduleSlots).toHaveBeenCalledWith(1, expect.objectContaining({ technicianId: 7 }));
  });

  it("admin notifications are unscoped", async () => {
    const { ctx } = makeCtx(adminUser);
    const caller = appRouter.createCaller(ctx);
    await caller.notifications.list({ recipientType: "client", recipientId: 1 });
    expect(db.getNotifications).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ recipientType: "client", recipientId: 1 }),
    );
    await expect(caller.notifications.get({ id: 21 })).resolves.toEqual(otherNotification);
  });
});

describe("auth.login", () => {
  it("succeeds with correct credentials, sets the session cookie and returns the token", async () => {
    const passwordHash = await hashPassword("correct-horse-battery");
    const staffUser = makeUser({ id: 1, role: "admin", email: "owner@example.com", passwordHash });
    vi.mocked(db.getUserByEmail).mockResolvedValue(staffUser as never);
    const { ctx, res } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);

    const result = await caller.auth.login({ email: "owner@example.com", password: "correct-horse-battery" });

    expect(result.token).toBe("test-session-token");
    expect(result.user).toMatchObject({ id: 1, email: "owner@example.com", role: "admin" });
    expect(res.cookie).toHaveBeenCalledTimes(1);
    const [name, token, options] = res.cookie.mock.calls[0] as [string, string, Record<string, unknown>];
    expect(name).toBe(COOKIE_NAME);
    expect(token).toBe("test-session-token");
    expect(options).toMatchObject({ maxAge: ONE_YEAR_MS, httpOnly: true, path: "/" });
  });

  it("rejects a wrong password with a generic UNAUTHORIZED and sets no cookie", async () => {
    const passwordHash = await hashPassword("correct-horse-battery");
    vi.mocked(db.getUserByEmail).mockResolvedValue(
      makeUser({ passwordHash }) as never,
    );
    const { ctx, res } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.auth.login({ email: "owner@example.com", password: "wrong-password" }),
      "UNAUTHORIZED",
    );
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it("rejects an unknown email with the same generic UNAUTHORIZED (no user enumeration)", async () => {
    vi.mocked(db.getUserByEmail).mockResolvedValue(undefined);
    const { ctx, res } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);
    let message = "";
    try {
      await caller.auth.login({ email: "nobody@example.com", password: "whatever" });
      expect.unreachable("login should have failed");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("UNAUTHORIZED");
      message = (err as TRPCError).message;
    }
    expect(message).toBe("Invalid email or password");
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it("rejects a user with no password hash set", async () => {
    vi.mocked(db.getUserByEmail).mockResolvedValue(makeUser({ passwordHash: null }) as never);
    const { ctx } = makeCtx(null);
    const caller = appRouter.createCaller(ctx);
    await expectCode(
      caller.auth.login({ email: "owner@example.com", password: "anything" }),
      "UNAUTHORIZED",
    );
  });
});
