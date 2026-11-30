/**
 * Phase 5 — CRM, lead pipeline, public booking, completed portal,
 * communications log, reviews.
 *
 * Mocked-db section: the db module is an in-memory store so the real
 * routers run against it (same pattern as tests/scheduling.test.ts).
 * Real-DB coverage lives in tests/crm-phase5-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter, __resetBookingRateLimits } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { signPortalToken } from "../server/_core/portalAuth";
import * as db from "../server/db";
import * as portalDb from "../server/portalDb";
import { clientsToCsv, parseClientCsv, parsePreferredWindow } from "../server/crm";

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

vi.mock("../server/_core/sdk", () => ({
  sdk: {
    createSessionToken: vi.fn(async () => "test-session-token"),
  },
}));

// Mocked portalDb: in-memory accounts.
vi.mock("../server/portalDb", () => {
  const fn = () => vi.fn();
  return {
    getPortalAccountByEmail: fn(),
    getPortalAccountByClientId: fn(),
    createPortalAccount: fn(),
    setResetToken: fn(),
    verifyResetToken: fn(),
    updatePortalPassword: fn(),
    updatePortalAccountEmail: fn(),
    listPendingResetAccounts: fn(),
  };
});

// Mocked db: every export the routers can call, default no-op; the
// Phase 5 functions and the reads the tests need are implemented
// against the in-memory stores in beforeEach.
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
    getServiceRequestsInRange: fn(),
    getUnassignedServiceRequests: fn(),
    getScheduleSlotById: fn(),
    notifyJobRescheduled: fn(),
    createServiceRequest: fn(),
    updateServiceRequest: fn(),
    deleteServiceRequest: fn(),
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
    getBusinessBySlug: fn(),
    getBusinessOwnerId: fn(),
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
    getJobTimeEntries: fn(),
    getJobChecklistItems: fn(),
    getJobPhotos: fn(),
    getJobPhotoById: fn(),
    getJobPhotoByStorageKey: fn(),
    // Phase 5 — CRM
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
    generateInitialPortalPassword: fn(),
  };
});

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    businessId: 1,
    id: 1,
    openId: "admin-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "email",
    role: "admin",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    ...overrides,
  } as UserRow;
}

const adminUser = makeUser({ id: 1, role: "admin" });
const techUser = makeUser({ id: 5, openId: "tech-openid", name: "Mike Tech", email: "tech@example.com", role: "technician" });

function makeStaffCtx(user: UserRow | null, ip?: string) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

function makePortalCtx(token?: string) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user: null,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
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

// --- In-memory stores ---
let clients: Map<number, any>;
let properties: Map<number, any>;
let tags: Map<number, any>;
let tagLinks: { clientId: number; tagId: number }[];
let notes: any[];
let leads: Map<number, any>;
let comms: Map<number, any>;
let reviews: Map<number, any>;
let jobs: Map<number, any>;
let notifications: any[];
let portalAccounts: Map<number, any>;
let nextId: number;

const categories = [
  { id: 1, name: "Plumbing", isActive: true },
  { id: 2, name: "Electrical", isActive: true },
  { id: 3, name: "Painting", isActive: false },
];

function resetStores() {
  clients = new Map([
    [1, { id: 1, businessId: 1, name: "Alice Client", email: "alice@example.com", phone: "555-0101", address: "1 Main St", city: "Detroit", state: "MI", zipCode: "48201", notes: null, segment: "residential", totalJobs: 2, totalSpent: "100.00", createdAt: new Date(), updatedAt: new Date() }],
    [2, { id: 2, businessId: 1, name: "Bob Client", email: "bob@example.com", phone: "555-0102", address: "2 Oak St", city: "Detroit", state: "MI", zipCode: "48202", notes: null, segment: null, totalJobs: 1, totalSpent: "50.00", createdAt: new Date(), updatedAt: new Date() }],
  ]);
  properties = new Map([
    [1, { id: 1, clientId: 1, label: "Home", address: "1 Main St", city: "Detroit", state: "MI", zipCode: "48201", propertyType: "house", isPrimary: true, createdAt: new Date(), updatedAt: new Date() }],
  ]);
  tags = new Map([[1, { id: 1, name: "VIP", color: "#gold", createdAt: new Date() }]]);
  tagLinks = [{ clientId: 1, tagId: 1 }];
  notes = [{ id: 1, clientId: 1, authorUserId: 1, body: "Prefers mornings.", createdAt: new Date() }];
  leads = new Map();
  comms = new Map();
  reviews = new Map();
  jobs = new Map([
    [10, { id: 10, clientId: 1, categoryId: 1, title: "Fix faucet", description: null, status: "scheduled", priority: "medium", technicianId: 7, scheduledDate: new Date("2026-12-05T14:00:00Z"), scheduledStartTime: "09:00", scheduledEndTime: "10:00", actualStartTime: null, actualEndTime: null, estimatedCost: null, actualCost: null, address: "1 Main St", latitude: null, longitude: null, photos: null, notes: null, customerNotes: null, completionNotes: null, materialsUsed: null, createdAt: new Date(), updatedAt: new Date() }],
    [11, { id: 11, clientId: 1, categoryId: 1, title: "Fixed leak", description: null, status: "completed", priority: "medium", technicianId: 7, scheduledDate: new Date("2026-11-20T14:00:00Z"), scheduledStartTime: "09:00", scheduledEndTime: "10:00", actualStartTime: null, actualEndTime: null, estimatedCost: null, actualCost: null, address: "1 Main St", latitude: null, longitude: null, photos: null, notes: null, customerNotes: null, completionNotes: null, materialsUsed: null, createdAt: new Date(), updatedAt: new Date() }],
    [12, { id: 12, clientId: 2, categoryId: 2, title: "Panel upgrade", description: null, status: "completed", priority: "high", technicianId: 7, scheduledDate: new Date("2026-11-21T14:00:00Z"), scheduledStartTime: "09:00", scheduledEndTime: "12:00", actualStartTime: null, actualEndTime: null, estimatedCost: null, actualCost: null, address: "2 Oak St", latitude: null, longitude: null, photos: null, notes: null, customerNotes: null, completionNotes: null, materialsUsed: null, createdAt: new Date(), updatedAt: new Date() }],
    [13, { id: 13, clientId: 1, categoryId: null, title: "Unassigned drain", description: null, status: "new", priority: "medium", technicianId: null, scheduledDate: null, scheduledStartTime: null, scheduledEndTime: null, actualStartTime: null, actualEndTime: null, estimatedCost: null, actualCost: null, address: "1 Main St", latitude: null, longitude: null, photos: null, notes: null, customerNotes: null, completionNotes: null, materialsUsed: null, createdAt: new Date(), updatedAt: new Date() }],
  ]);
  notifications = [];
  portalAccounts = new Map([
    [10, { id: 10, businessId: 1, clientId: 1, email: "alice@example.com", passwordHash: "x", resetTokenHash: null, resetExpiresAt: null, createdAt: new Date(), updatedAt: new Date() }],
    [11, { id: 11, businessId: 1, clientId: 2, email: "bob@example.com", passwordHash: "x", resetTokenHash: null, resetExpiresAt: null, createdAt: new Date(), updatedAt: new Date() }],
  ]);
  nextId = 100;
}

function leadRow(lead: any) {
  const service = lead.serviceCategoryId
    ? (categories.find((c) => c.id === lead.serviceCategoryId)?.name ?? null)
    : null;
  return { ...lead, service, preferredWindow: lead.preferredTimeWindow ?? null };
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetBookingRateLimits();
  resetStores();
  const mockedDb = vi.mocked(db);
  const mockedPortalDb = vi.mocked(portalDb);

  mockedDb.getBusinessBySlug.mockImplementation(async (slug: string) =>
    (slug === "handypro-demo-co" ? ({ id: 1, slug, status: "active", plan: "pro" } as never) : null),
  );
  mockedDb.getBusinessOwnerId.mockImplementation(async () => 1 as never);
  mockedDb.getClients.mockImplementation(async () => [...clients.values()]);
  mockedDb.getClientById.mockImplementation(async (_businessId: number, id: number) => {
    // Fresh copy per call, like a real DB row: the router snapshots
    // the row before mutating it (e.g. requests.update compares the
    // old status after the update), so a live reference would lie.
    const c = clients.get(id);
    return c ? { ...c } : undefined;
  });
  mockedDb.getClientByEmail.mockImplementation(async (_businessId: number, email: string) => {
    for (const c of clients.values()) if (c.email === email) return c;
    return null;
  });
  mockedDb.createClient.mockImplementation(async (data: any) => {
    const id = nextId++;
    clients.set(id, { id, segment: null, totalJobs: 0, totalSpent: "0.00", createdAt: new Date(), updatedAt: new Date(), ...data });
    return id;
  });
  mockedDb.updateClient.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const c = clients.get(id);
    if (c) Object.assign(c, data);
  });
  mockedDb.getServiceCategories.mockImplementation(async () => categories as never);
  mockedDb.getServiceRequests.mockImplementation(async (_businessId: number, filters?: any) => {
    let rows = [...jobs.values()];
    if (filters?.clientId) rows = rows.filter((j) => j.clientId === filters.clientId);
    if (filters?.status) rows = rows.filter((j) => j.status === filters.status);
    return rows as never;
  });
  mockedDb.getServiceRequestById.mockImplementation(async (_businessId: number, id: number) => {
    const j = jobs.get(id);
    return j ? { ...j } : undefined;
  });
  mockedDb.createServiceRequest.mockImplementation(async (data: any) => {
    const id = nextId++;
    jobs.set(id, { id, createdAt: new Date(), updatedAt: new Date(), ...data });
    return id;
  });
  mockedDb.updateServiceRequest.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const j = jobs.get(id);
    if (j) Object.assign(j, data);
  });
  mockedDb.getEstimates.mockImplementation(async () => []);
  mockedDb.getInvoices.mockImplementation(async () => []);
  mockedDb.getPaymentsByClient.mockImplementation(async () => []);
  mockedDb.getJobPhotos.mockImplementation(async (_businessId: number, jobId: number) =>
    jobId === 11
      ? [{ id: 1, businessId: 1, jobId: 11, storageKey: "photo-1.jpg", url: "/api/uploads/photo-1.jpg", caption: null, stage: "after", uploadedBy: 1, createdAt: new Date() }]
      : [],
  );
  mockedDb.getIncompleteRequiredChecklistItems.mockImplementation(async () => []);
  mockedDb.getJobSignatureByJobId.mockImplementation(async () => ({ id: 1, jobId: 10, signerName: "Alice", signatureData: "<svg/>", signedAt: new Date(), createdAt: new Date() }) as never);
  mockedDb.notifyStatusUpdate.mockImplementation(async () => undefined);
  mockedDb.notifyJobAssignment.mockImplementation(async () => undefined);
  mockedDb.notifyJobRescheduled.mockImplementation(async () => undefined);
  mockedDb.createNotification.mockImplementation(async (data: any) => {
    const id = nextId++;
    notifications.push({ id, ...data });
    return id;
  });

  // --- Phase 5 in-memory implementations ---
  mockedDb.getClientDetail.mockImplementation(async (_businessId: number, id: number) => {
    const client = clients.get(id);
    if (!client) return null;
    return {
      client,
      properties: [...properties.values()].filter((p) => p.clientId === id),
      tags: tagLinks.filter((l) => l.clientId === id).map((l) => tags.get(l.tagId)),
      notes: notes.filter((n) => n.clientId === id),
      jobs: [...jobs.values()].filter((j) => j.clientId === id),
      estimates: [],
      invoices: [],
      payments: [],
      communications: [...comms.values()].filter((c) => c.clientId === id),
      reviews: [...reviews.values()].filter((r) => r.clientId === id),
    } as never;
  });
  mockedDb.getClientProperties.mockImplementation(async (_businessId: number, clientId: number) =>
    [...properties.values()].filter((p) => p.clientId === clientId),
  );
  mockedDb.getClientPropertyById.mockImplementation(async (_businessId: number, id: number) => properties.get(id) ?? null);
  mockedDb.createClientProperty.mockImplementation(async (data: any) => {
    if (data.isPrimary) {
      for (const p of properties.values()) if (p.clientId === data.clientId) p.isPrimary = false;
    }
    const id = nextId++;
    const row = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
    properties.set(id, row);
    return row;
  });
  mockedDb.updateClientProperty.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const p = properties.get(id);
    if (!p) throw new Error(`Client property ${id} not found`);
    if (data.isPrimary) {
      for (const other of properties.values()) {
        if (other.clientId === p.clientId && other.id !== id) other.isPrimary = false;
      }
    }
    Object.assign(p, data);
    return p;
  });
  mockedDb.deleteClientProperty.mockImplementation(async (_businessId: number, id: number) => {
    properties.delete(id);
  });
  mockedDb.getClientTags.mockImplementation(async () => [...tags.values()]);
  mockedDb.getClientTagById.mockImplementation(async (_businessId: number, id: number) => tags.get(id) ?? null);
  mockedDb.createClientTag.mockImplementation(async (data: any) => {
    for (const t of tags.values()) if (t.name === data.name) return t;
    const id = nextId++;
    const row = { id, createdAt: new Date(), ...data };
    tags.set(id, row);
    return row;
  });
  mockedDb.addClientTag.mockImplementation(async (_businessId: number, clientId: number, tagId: number) => {
    if (!tagLinks.some((l) => l.clientId === clientId && l.tagId === tagId)) {
      tagLinks.push({ clientId, tagId });
    }
  });
  mockedDb.removeClientTag.mockImplementation(async (_businessId: number, clientId: number, tagId: number) => {
    tagLinks = tagLinks.filter((l) => !(l.clientId === clientId && l.tagId === tagId));
  });
  mockedDb.getClientNotes.mockImplementation(async (_businessId: number, clientId: number) =>
    notes.filter((n) => n.clientId === clientId),
  );
  mockedDb.createClientNote.mockImplementation(async (data: any) => {
    const id = nextId++;
    notes.push({ id, createdAt: new Date(), ...data });
    return id;
  });
  mockedDb.getLeads.mockImplementation(async (_businessId: number, status?: string) => {
    const rows = [...leads.values()];
    return (status ? rows.filter((l) => l.status === status) : rows) as never;
  });
  mockedDb.getLeadById.mockImplementation(async (_businessId: number, id: number) => leads.get(id) ?? null);
  mockedDb.getLeadByServiceRequestId.mockImplementation(async (_businessId: number, requestId: number) => {
    for (const l of leads.values()) if (l.serviceRequestId === requestId) return l;
    return null;
  });
  mockedDb.createLead.mockImplementation(async (data: any) => {
    const id = nextId++;
    leads.set(id, { id, createdAt: new Date(), updatedAt: new Date(), ...data });
    return id;
  });
  mockedDb.updateLead.mockImplementation(async (_businessId: number, id: number, data: any) => {
    const l = leads.get(id);
    if (!l) return null;
    Object.assign(l, data);
    return l;
  });
  mockedDb.getLeadRows.mockImplementation(async (_businessId: number, status?: string) => {
    const rows = [...leads.values()];
    const filtered = status ? rows.filter((l) => l.status === status) : rows;
    return filtered.map(leadRow) as never;
  });
  mockedDb.getLeadRowById.mockImplementation(async (_businessId: number, id: number) => {
    const l = leads.get(id);
    return l ? leadRow(l) : null;
  });
  mockedDb.resolveServiceCategoryId.mockImplementation(async (_businessId: number, service: string) => {
    const found = categories.find((c) => c.name.toLowerCase() === service.trim().toLowerCase());
    return found ? found.id : null;
  });
  mockedDb.convertLead.mockImplementation(async (_businessId: number, id: number, opts?: { clientId?: number | null }) => {
    if (id === 99) throw new Error("Lead 99 not found");
    const lead = leads.get(id);
    if (!lead) throw new Error(`Lead ${id} not found`);
    if (lead.status === "won") throw new Error(`Lead ${id} is already won`);
    let clientId: number;
    if (opts?.clientId) {
      if (!clients.has(opts.clientId)) throw new Error(`Client ${opts.clientId} not found`);
      clientId = opts.clientId;
    } else {
      clientId = await mockedDb.createClient({ businessId: 1, name: lead.name, email: lead.email, phone: lead.phone });
    }
    const client = clients.get(clientId);
    const serviceRequestId = await mockedDb.createServiceRequest({
      businessId: 1,
      clientId,
      categoryId: lead.serviceCategoryId ?? null,
      title: `Service request — ${lead.name}`,
      description: lead.message ?? null,
      status: "new",
      priority: "medium",
      technicianId: null,
      scheduledDate: lead.preferredDate ?? null,
      scheduledStartTime: null,
      scheduledEndTime: null,
      notes: `From lead #${id}.`,
    });
    lead.status = "won";
    lead.clientId = clientId;
    lead.serviceRequestId = serviceRequestId;
    return {
      lead,
      clientId,
      client,
      serviceRequestId,
      job: jobs.get(serviceRequestId),
      portalAccountCreated: true,
      initialPassword: "TempPass123!",
      portalPassword: "TempPass123!",
    };
  });
  mockedDb.getClientCommunications.mockImplementation(async (_businessId: number, clientId: number) =>
    [...comms.values()].filter((c) => c.clientId === clientId),
  );
  mockedDb.logCommunication.mockImplementation(async (data: any) => {
    const id = nextId++;
    comms.set(id, { id, createdAt: new Date(), ...data });
    return id;
  });
  mockedDb.getClientCommunicationById.mockImplementation(async (_businessId: number, id: number) => comms.get(id) ?? null);
  mockedDb.getReviewByServiceRequestId.mockImplementation(async (_businessId: number, requestId: number) => {
    for (const r of reviews.values()) if (r.serviceRequestId === requestId) return r;
    return null;
  });
  mockedDb.createClientReview.mockImplementation(async (data: any) => {
    const id = nextId++;
    reviews.set(id, { id, createdAt: new Date(), ...data });
    return id;
  });
  mockedDb.getClientReviews.mockImplementation(async (_businessId: number, clientId: number) =>
    [...reviews.values()].filter((r) => r.clientId === clientId),
  );
  mockedDb.requestReviewForJob.mockImplementation(async (_businessId: number, jobId: number) => {
    const job = jobs.get(jobId);
    if (!job || job.status !== "completed") return;
    notifications.push({ id: nextId++, recipientType: "client", recipientId: job.clientId, type: "status_update", title: "How was your service?", message: "review", relatedEntityType: "serviceRequest", relatedEntityId: jobId });
  });

  mockedPortalDb.getPortalAccountByClientId.mockImplementation(async (clientId: number) => {
    for (const a of portalAccounts.values()) if (a.clientId === clientId) return a;
    return undefined;
  });
  mockedPortalDb.getPortalAccountByEmail.mockImplementation(async (email: string) => {
    for (const a of portalAccounts.values()) if (a.email === email) return a;
    return undefined;
  });
  mockedPortalDb.createPortalAccount.mockImplementation(async (_businessId: number, clientId: number, email: string, passwordHash: string) => {
    const id = nextId++;
    portalAccounts.set(id, { id, businessId: _businessId, clientId, email, passwordHash, resetTokenHash: null, resetExpiresAt: null, createdAt: new Date(), updatedAt: new Date() });
    return id;
  });
  mockedPortalDb.updatePortalAccountEmail.mockImplementation(async (_businessId: number, accountId: number, email: string) => {
    const a = portalAccounts.get(accountId);
    if (a) a.email = email;
  });
});

function adminCaller() {
  const { ctx } = makeStaffCtx(adminUser);
  return appRouter.createCaller(ctx);
}

function techCaller() {
  const { ctx } = makeStaffCtx(techUser);
  return appRouter.createCaller(ctx);
}

async function portalTokenFor(clientId: number): Promise<string> {
  return signPortalToken(clientId);
}

function portalCaller(token: string) {
  const { ctx } = makePortalCtx(token);
  return appRouter.createCaller(ctx);
}

describe("crm — client detail, properties, tags, notes, segment", () => {
  it("detail returns the whole client record in one call; missing client is NOT_FOUND", async () => {
    const caller = adminCaller();
    const detail = await caller.clients.detail({ id: 1 });
    expect(detail.client.name).toBe("Alice Client");
    expect(detail.properties.length).toBe(1);
    expect(detail.tags.map((t: any) => t.name)).toEqual(["VIP"]);
    expect(detail.notes.length).toBe(1);
    expect(detail.jobs.length).toBe(3);
    expect(detail.communications).toEqual([]);
    expect(detail.reviews).toEqual([]);
    await expectCode(caller.clients.detail({ id: 999 }), "NOT_FOUND");
  });

  it("createProperty defaults the label to the address; marking a second property primary clears the first", async () => {
    const caller = adminCaller();
    const created = await caller.clients.createProperty({
      clientId: 1,
      address: "88 Oak St",
      city: "Detroit",
      state: "MI",
      zipCode: "48226",
      propertyType: "duplex",
    });
    expect(created.label).toBe("88 Oak St");
    expect(created.propertyType).toBe("duplex");
    const updated = await caller.clients.updateProperty({ id: created.id, isPrimary: true });
    expect(updated.isPrimary).toBe(true);
    const detail = await caller.clients.detail({ id: 1 });
    expect(detail.properties.find((p: any) => p.id === 1)?.isPrimary).toBe(false);
    expect(detail.properties.find((p: any) => p.id === created.id)?.isPrimary).toBe(true);
    await caller.clients.deleteProperty({ id: created.id });
    expect((await caller.clients.detail({ id: 1 })).properties.length).toBe(1);
  });

  it("tags: create returns the row, add/remove link, duplicate name returns the existing tag", async () => {
    const caller = adminCaller();
    const tag = await caller.clients.createTag({ name: "Repeat", color: "#00f" });
    expect(tag.id).toBeGreaterThan(0);
    expect(tag.name).toBe("Repeat");
    const again = await caller.clients.createTag({ name: "Repeat" });
    expect(again.id).toBe(tag.id);
    await caller.clients.addTag({ clientId: 2, tagId: tag.id });
    expect((await caller.clients.detail({ id: 2 })).tags.map((t: any) => t.name)).toEqual(["Repeat"]);
    await caller.clients.removeTag({ clientId: 2, tagId: tag.id });
    expect((await caller.clients.detail({ id: 2 })).tags).toEqual([]);
  });

  it("addNote records the staff author; setSegment stores the segment", async () => {
    const caller = adminCaller();
    await caller.clients.addNote({ clientId: 2, body: "Call after 5pm." });
    const detail = await caller.clients.detail({ id: 2 });
    expect(detail.notes[0].body).toBe("Call after 5pm.");
    expect(detail.notes[0].authorUserId).toBe(1);
    await caller.clients.setSegment({ id: 2, segment: "commercial" });
    expect((await caller.clients.detail({ id: 2 })).client.segment).toBe("commercial");
  });

  it("technicians cannot run admin-only CRM mutations", async () => {
    const caller = techCaller();
    await expectCode(caller.clients.createProperty({ clientId: 1, label: "X", address: "1 Main St" }), "FORBIDDEN");
    await expectCode(caller.clients.createTag({ name: "X" }), "FORBIDDEN");
    await expectCode(caller.clients.importCsv({ csv: "name\nX" }), "FORBIDDEN");
    await expectCode(caller.leads.convert({ id: 1 }), "FORBIDDEN");
  });
});

describe("crm — CSV export / import", () => {
  it("exportCsv returns { csv } with a header and one row per client", async () => {
    const caller = adminCaller();
    const { csv } = await caller.clients.exportCsv();
    const lines = csv.split("\n");
    expect(lines[0]).toBe("name,email,phone,address,city,state,zipCode,segment,notes");
    expect(lines.length).toBe(3);
    expect(csv).toContain("Alice Client");
    expect(csv).toContain("alice@example.com");
  });

  it("importCsv creates new clients, skips duplicate emails, and reports bad rows without crashing", async () => {
    const caller = adminCaller();
    const csv = [
      "name,email,phone,address,city,state,zipCode,segment,notes",
      "New Person,new.person@example.com,555-0199,5 Elm St,Detroit,MI,48201,,",
      "Alice Again,alice@example.com,,,,,,,",
      "Bad Email,not-an-email,,,,,,,",
      ",noname@example.com,,,,,,,",
      "New Person,new.person@example.com,,,,,,,",
      '"Quoted, Name",quoted@example.com,,,,,,,',
    ].join("\n");
    const result = await caller.clients.importCsv({ csv });
    expect(result.created).toBe(2);
    expect(result.skipped).toBe(4);
    expect(result.errors.length).toBe(3); // bad email, missing name, in-file duplicate
    expect(result.errors.some((e: string) => e.includes("not-an-email"))).toBe(true);
    const all = await caller.clients.list();
    expect(all.some((c: any) => c.email === "new.person@example.com")).toBe(true);
    expect(all.some((c: any) => c.email === "quoted@example.com")).toBe(true);
    expect(all.filter((c: any) => c.email === "new.person@example.com").length).toBe(1);
  });
});

describe("crm — leads", () => {
  it("create resolves a free-text service name to a category; list/get expose service + preferredWindow", async () => {
    const caller = adminCaller();
    const id = await caller.leads.create({
      name: "Dana Lead",
      email: "dana@example.com",
      service: "Plumbing",
      message: "Leak",
      preferredDate: "2026-12-10",
      preferredTimeWindow: "09:00-11:00",
    });
    const row = await caller.leads.get({ id });
    expect(row?.service).toBe("Plumbing");
    expect(row?.serviceCategoryId).toBe(1);
    expect(row?.preferredWindow).toBe("09:00-11:00");
    expect(row?.status).toBe("new");
    const listed = await caller.leads.list({ status: "new" });
    expect(listed.length).toBe(1);
    expect(await caller.leads.list({ status: "quoted" })).toEqual([]);
    expect(await caller.leads.get({ id: 999 })).toBeNull();
  });

  it("updateStatus moves a lead; unknown lead is NOT_FOUND", async () => {
    const caller = adminCaller();
    const id = await caller.leads.create({ name: "Eve Lead" });
    const updated = await caller.leads.updateStatus({ id, status: "contacted" });
    expect(updated.status).toBe("contacted");
    await expectCode(caller.leads.updateStatus({ id: 999, status: "lost" }), "NOT_FOUND");
  });

  it("convert marks the lead won and returns client + job + the one-time portal password", async () => {
    const caller = adminCaller();
    const id = await caller.leads.create({
      name: "Frank Lead",
      email: "frank@example.com",
      serviceCategoryId: 1,
      message: "Fix sink",
      preferredDate: "2026-12-12",
      preferredTimeWindow: "09:00-11:00",
    });
    const result = await caller.leads.convert({ id });
    expect(result.lead.status).toBe("won");
    expect(result.client.name).toBe("Frank Lead");
    expect(result.client.email).toBe("frank@example.com");
    expect(result.job?.title).toContain("Frank Lead");
    expect(result.job?.status).toBe("new");
    expect(result.portalPassword).toBe("TempPass123!");
    expect(result.initialPassword).toBe("TempPass123!");
    expect(result.portalAccountCreated).toBe(true);
    await expectCode(caller.leads.convert({ id: 99 }), "NOT_FOUND");
    await expectCode(caller.leads.convert({ id }), "BAD_REQUEST");
  });

  it("convert can link an existing client instead of creating one", async () => {
    const caller = adminCaller();
    const id = await caller.leads.create({ name: "Grace Lead", email: "grace@example.com" });
    const result = await caller.leads.convert({ id, clientId: 2 });
    expect(result.clientId).toBe(2);
    expect(result.client.name).toBe("Bob Client");
  });
});

describe("crm — public booking", () => {
  it("services lists id+name only (no internal data)", async () => {
    const { ctx } = makeStaffCtx(null);
    const caller = appRouter.createCaller(ctx);
    const services = await caller.booking.services({ businessSlug: "handypro-demo-co" });
    expect(services).toEqual([
      { id: 1, name: "Plumbing" },
      { id: 2, name: "Electrical" },
    ]);
    expect(services[0]).not.toHaveProperty("description");
  });

  it("submit creates a booking lead and returns { leadId } only; bad service is rejected", async () => {
    const { ctx } = makeStaffCtx(null, "203.0.113.1");
    const caller = appRouter.createCaller(ctx);
    const { leadId } = await caller.booking.submit({
      businessSlug: "handypro-demo-co",
      name: "Hank Booker",
      email: "hank@example.com",
      serviceId: 1,
      message: "Tap leak",
      preferredDate: "2026-12-15",
      preferredWindow: "Morning",
    });
    expect(typeof leadId).toBe("number");
    const lead = await adminCaller().leads.get({ id: leadId });
    expect(lead?.source).toBe("booking");
    expect(lead?.preferredWindow).toBe("Morning");
    await expectCode(
      caller.booking.submit({ businessSlug: "handypro-demo-co", name: "X", email: "x@example.com", serviceId: 999 }),
      "BAD_REQUEST",
    );
  });

  it("rate limit: 5 submissions per IP per hour, 6th is 429; another IP is unaffected", async () => {
    const ip = "203.0.113.9";
    const { ctx } = makeStaffCtx(null, ip);
    const caller = appRouter.createCaller(ctx);
    for (let i = 0; i < 5; i++) {
      await caller.booking.submit({ businessSlug: "handypro-demo-co", name: `Person ${i}`, email: `person${i}@example.com` });
    }
    await expectCode(
      caller.booking.submit({ businessSlug: "handypro-demo-co", name: "Sixth", email: "sixth@example.com" }),
      "TOO_MANY_REQUESTS",
    );
    const { ctx: ctx2 } = makeStaffCtx(null, "203.0.113.10");
    const other = appRouter.createCaller(ctx2);
    await expect(other.booking.submit({ businessSlug: "handypro-demo-co", name: "Other", email: "other@example.com" })).resolves.toMatchObject({});
  });
});

describe("crm — portal completion", () => {
  it("myAppointments returns only the caller's upcoming jobs", async () => {
    const token = await portalTokenFor(1);
    const caller = portalCaller(token);
    const appts = await caller.portal.myAppointments();
    expect(appts.map((a: any) => a.id)).toEqual([10]);
    const tokenB = await portalTokenFor(2);
    expect(await portalCaller(tokenB).portal.myAppointments()).toEqual([]);
  });

  it("myServiceHistory returns completed jobs with their photos", async () => {
    const token = await portalTokenFor(1);
    const history = await portalCaller(token).portal.myServiceHistory();
    expect(history.map((h: any) => h.id)).toEqual([11]);
    expect(history[0].photos.length).toBe(1);
    expect(history[0].photos[0].url).toBe("/api/uploads/photo-1.jpg");
  });

  it("sendMessage stores the message (business perspective inbound) and myMessages shows it as the customer's own outbound", async () => {
    const token = await portalTokenFor(1);
    const caller = portalCaller(token);
    const sent = await caller.portal.sendMessage({ body: "Can we move to Friday?" });
    expect("body" in sent && sent.body).toBe("Can we move to Friday?");
    // Stored row (staff view): inbound to the business.
    const stored = [...comms.values()].find((c) => c.id === (sent as any).id);
    expect(stored.direction).toBe("inbound");
    expect(stored.channel).toBe("portal");
    // Portal view: the customer's own message is "outbound".
    const messages = await caller.portal.myMessages();
    expect(messages[0].direction).toBe("outbound");
    expect(messages[0].body).toBe("Can we move to Friday?");
    // The office was notified.
    expect(notifications.some((n) => n.title === "New portal message")).toBe(true);
    // Client B cannot see client A's messages.
    expect(await portalCaller(await portalTokenFor(2)).portal.myMessages()).toEqual([]);
  });

  it("submitReview works only for the caller's own completed jobs, once", async () => {
    const token = await portalTokenFor(1);
    const caller = portalCaller(token);
    const review = await caller.portal.submitReview({ serviceRequestId: 11, rating: 5, feedback: "Great work" });
    expect(review.rating).toBe(5);
    await expectCode(
      caller.portal.submitReview({ serviceRequestId: 11, rating: 4 }),
      "BAD_REQUEST",
    );
    // Another client's completed job -> FORBIDDEN.
    await expectCode(
      caller.portal.submitReview({ serviceRequestId: 12, rating: 5 }),
      "FORBIDDEN",
    );
    // Own job that is not completed -> BAD_REQUEST.
    await expectCode(
      caller.portal.submitReview({ serviceRequestId: 10, rating: 5 }),
      "BAD_REQUEST",
    );
    await expectCode(
      caller.portal.submitReview({ serviceRequestId: 999, rating: 5 }),
      "NOT_FOUND",
    );
  });

  it("updateContact edits the caller's own details and syncs the portal login email", async () => {
    const token = await portalTokenFor(1);
    const caller = portalCaller(token);
    const updated = await caller.portal.updateContact({ phone: "555-9999", email: "alice.new@example.com" });
    expect(updated?.phone).toBe("555-9999");
    expect(updated?.email).toBe("alice.new@example.com");
    const account = [...portalAccounts.values()].find((a) => a.clientId === 1);
    expect(account.email).toBe("alice.new@example.com");
  });

  it("myCommunications returns only the caller's history", async () => {
    const token = await portalTokenFor(1);
    const caller = portalCaller(token);
    await caller.portal.sendMessage({ body: "Hello" });
    const mine = await caller.portal.myCommunications();
    expect(mine.length).toBe(1);
    expect(await portalCaller(await portalTokenFor(2)).portal.myCommunications()).toEqual([]);
  });

  it("portal createRequest feeds the lead pipeline (source portal, linked to client + request)", async () => {
    const token = await portalTokenFor(1);
    const caller = portalCaller(token);
    const requestId = await caller.portal.createRequest({
      title: "Leaky pipe",
      description: "Under sink",
      categoryId: 1,
      scheduledStartTime: "09:00",
    });
    const lead = [...leads.values()].find((l) => l.serviceRequestId === requestId);
    expect(lead).toBeDefined();
    expect(lead.source).toBe("portal");
    expect(lead.clientId).toBe(1);
    expect(lead.serviceCategoryId).toBe(1);
  });
});

describe("crm — review follow-up on completion", () => {
  it("requests.update to completed triggers the review request (admin branch)", async () => {
    const caller = adminCaller();
    await caller.requests.update({ id: 10, status: "completed" });
    expect(notifications.some((n) => n.title === "How was your service?" && n.relatedEntityId === 10)).toBe(true);
    expect(vi.mocked(db.requestReviewForJob)).toHaveBeenCalledWith(1, 10);
  });

  it("requests.update to a non-completed status does not trigger it", async () => {
    const caller = adminCaller();
    await caller.requests.update({ id: 10, status: "in_progress" });
    expect(vi.mocked(db.requestReviewForJob)).not.toHaveBeenCalled();
  });
});

describe("crm — pure helpers", () => {
  it("parseClientCsv handles quoted commas and reports bad rows", () => {
    const { rows, errors } = parseClientCsv(
      'name,email,phone\n"Last, First",first@example.com,555-1\nBad,bad-email,\n,noname@example.com,',
    );
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe("Last, First");
    expect(errors.length).toBe(2);
  });

  it("clientsToCsv escapes commas and quotes", () => {
    const csv = clientsToCsv([{ name: 'Say "Hi", Friend', email: "a@example.com" }]);
    expect(csv.split("\n")[1]).toBe('"Say ""Hi"", Friend",a@example.com,,,,,,,');
  });

  it("parsePreferredWindow parses HH:MM windows and keeps free text as unparsed", () => {
    expect(parsePreferredWindow("09:00-11:00")).toEqual({ startTime: "09:00", endTime: "11:00", unparsed: null });
    expect(parsePreferredWindow("09:00")).toEqual({ startTime: "09:00", endTime: null, unparsed: null });
    expect(parsePreferredWindow("Morning")).toEqual({ startTime: null, endTime: null, unparsed: "Morning" });
    expect(parsePreferredWindow("11:00-09:00")).toEqual({ startTime: null, endTime: null, unparsed: "11:00-09:00" });
    expect(parsePreferredWindow(null)).toEqual({ startTime: null, endTime: null, unparsed: null });
  });
});
