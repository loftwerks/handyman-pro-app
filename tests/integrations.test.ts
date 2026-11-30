/**
 * Phase 7 — integrations (mocked-db section).
 *
 * The db module is an in-memory store so the real routers, service and
 * delivery code run against it (same pattern as tests/phase6.test.ts).
 * Real-DB coverage lives in tests/integrations-live.test.ts. Adapter
 * request construction is tested against recorded fixtures by stubbing
 * global fetch. No network, no credentials, no live account is needed
 * for any test here — and none is claimed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import {
  invoiceToQuickBooks,
  paymentToQuickBooks,
  clientToQuickBooks,
  exchangeQuickBooksCode,
  refreshQuickBooksToken,
  qbCreateInvoice,
  buildQuickBooksAuthUrl,
} from "../server/integrations/quickbooks";
import {
  jobToCalendarEvent,
  freeBusyToWarnings,
  createCalendarEvent,
} from "../server/integrations/googleCalendar";
import {
  sendSms,
  verifyTwilioSignature,
  mapTwilioDeliveryStatus,
  normalizePhone,
} from "../server/integrations/twilio";
import { sendEmail } from "../server/integrations/sendgrid";
import {
  geocodeAddress,
  orderStopsByMatrix,
  totalRouteSeconds,
  distanceMatrix,
} from "../server/integrations/maps";
import {
  buildQuoteEmail,
  buildInvoiceEmail,
  buildAppointmentReminderSms,
  buildOverdueReminderSms,
} from "../server/integrations/messages";
import { getEnvConfig } from "../server/integrations/config";
import {
  getIntegrationStatus,
  testConnection,
  syncInvoiceToQuickBooks,
  syncPaymentToQuickBooks,
} from "../server/integrations/service";
import {
  sendEstimateEmail,
  sendInvoiceEmail,
  sendAppointmentReminderChannels,
  handleTwilioStatusWebhook,
  handleTwilioInboundSms,
} from "../server/integrations/delivery";
import { sendAppointmentReminders } from "../server/recurring-scheduler";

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

// Mocked db: only the exports the Phase 7 code (and the procedures it
// touches) call. Everything else is a no-op.
vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    upsertUser: fn(),
    getUserByOpenId: fn(),
    getClients: fn(),
    getClientById: fn(),
    getClientByPhone: fn(),
    getTechnicians: fn(),
    getTechnicianById: fn(),
    getTechnicianByUserId: fn(),
    getServiceRequests: fn(),
    getServiceRequestById: fn(),
    getServiceRequestsByDate: fn(),
    getServiceRequestsInRange: fn(),
    getInvoices: fn(),
    getInvoiceById: fn(),
    getOverdueInvoices: fn(),
    getPayments: fn(),
    getBusinessSettings: fn(),
    getDashboardStats: fn(),
    getEstimates: fn(),
    getEstimateById: fn(),
    createEstimate: fn(),
    updateEstimate: fn(),
    getEstimateTemplateById: fn(),
    getUnansweredEstimates: fn(),
    getJobTimeEntries: fn(),
    getAllJobTimeEntries: fn(),
    getAllClientReviews: fn(),
    getLeads: fn(),
    getRecurringServices: fn(),
    getRecurringServiceInstances: fn(),
    getPriceBookItems: fn(),
    getPriceBookItemById: fn(),
    createPriceBookItem: fn(),
    updatePriceBookItem: fn(),
    deletePriceBookItem: fn(),
    getJobCostEntries: fn(),
    getJobCostEntryById: fn(),
    createJobCostEntry: fn(),
    updateJobCostEntry: fn(),
    deleteJobCostEntry: fn(),
    getServiceCategories: fn(),
    createServiceRequest: fn(),
    updateServiceRequest: fn(),
    getJobSignatureByJobId: fn(),
    getIncompleteRequiredChecklistItems: fn(),
    getNotifications: fn(),
    createNotification: fn(),
    sendEstimate: fn(),
    markEstimateViewed: fn(),
    convertEstimate: fn(),
    expireDueEstimates: fn(),
    queueEstimateReminder: fn(),
    getEstimateTemplates: fn(),
    createEstimateTemplate: fn(),
    updateEstimateTemplate: fn(),
    deleteEstimateTemplate: fn(),
    getJobChecklistItems: fn(),
    getJobPhotos: fn(),
    getJobPhotoById: fn(),
    getScheduleSlots: fn(),
    getRecurringServiceById: fn(),
    createRecurringService: fn(),
    updateRecurringService: fn(),
    deleteRecurringService: fn(),
    pauseRecurringService: fn(),
    resumeRecurringService: fn(),
    calculateNextServiceDate: fn(),
    // Delivery / invoice queue (Phase 2) touched by the Phase 7 wiring.
    deliverInvoice: fn(),
    buildInvoicePdf: fn(),
    createInvoiceDelivery: fn(),
    getInvoiceDeliveries: fn(),
    updateInvoiceDeliveryStatus: fn(),
    getQueuedReminderDeliveries: fn(),
    logCommunication: fn(),
    getClientCommunications: fn(),
    getNotificationPreferences: fn(),
    hasAppointmentReminderToday: fn(),
    notifyAppointmentReminder: fn(),
    // Phase 7 integration tables.
    getIntegrationSettings: fn(),
    getAllIntegrationSettings: fn(),
    upsertIntegrationSettings: fn(),
    getIntegrationToken: fn(),
    upsertIntegrationToken: fn(),
    deleteIntegrationToken: fn(),
    getSyncState: fn(),
    listSyncStates: fn(),
    upsertSyncState: fn(),
    createMessageDelivery: fn(),
    getMessageDeliveryById: fn(),
    getMessageDeliveryByProviderId: fn(),
    listMessageDeliveries: fn(),
    updateMessageDeliveryStatus: fn(),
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

function makeCtx(user: UserRow | null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip: "127.0.0.1" },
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

// --- Fixtures ---

const client = {
  id: 1,
  name: "Marcus Johnson",
  email: "marcus.johnson@example.com",
  phone: "+1 (313) 555-0142",
  address: "123 Main St",
  city: "Detroit",
  state: "MI",
  zipCode: "48201",
};

const invoice = {
  id: 11,
  invoiceNumber: "INV-000011",
  clientId: 1,
  serviceRequestId: 1,
  items: [
    { description: "Faucet replacement", quantity: 1, unitPrice: 120, total: 120 },
    { description: "Supply lines", quantity: 2, unitPrice: 27.45, total: 54.9 },
  ],
  subtotal: "174.90",
  taxRate: "6.00",
  taxAmount: "10.49",
  total: "185.39",
  amountPaid: "50.00",
  depositAmount: "0.00",
  depositPercentage: "0.00",
  status: "sent",
  dueDate: new Date("2026-12-15T00:00:00Z"),
  createdAt: new Date("2026-11-20T00:00:00Z"),
  notes: "Net 30",
};

const estimate = {
  id: 3,
  estimateNumber: "EST-000003",
  clientId: 1,
  title: "Water heater replacement",
  total: "922.20",
  status: "draft",
  createdAt: new Date("2026-11-20T00:00:00Z"),
};

const businessSettings = {
  businessName: "HandyPro Demo Co.",
  phone: "(313) 555-0100",
  email: "office@demo.handyman",
  address: "100 Business Ave, Detroit, MI 48201",
  timezone: "America/New_York",
  taxRate: "6.00",
};

// --- Fetch stub ---

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

function jsonResponse(status: number, json: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => json,
    text: async () => (typeof json === "string" ? json : JSON.stringify(json)),
  };
}

function makeFetchStub(handler: (call: RecordedCall) => unknown) {
  const calls: RecordedCall[] = [];
  const stub = vi.fn(async (url: string, init: Record<string, unknown> = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call: RecordedCall = {
      url: String(url),
      method: String(init.method ?? "GET"),
      headers,
      body: typeof init.body === "string" ? init.body : init.body ? JSON.stringify(init.body) : null,
    };
    calls.push(call);
    return handler(call);
  });
  return { stub, calls };
}

const INTEGRATION_ENV_KEYS = [
  "QUICKBOOKS_CLIENT_ID",
  "QUICKBOOKS_CLIENT_SECRET",
  "QUICKBOOKS_REDIRECT_URI",
  "QUICKBOOKS_ENVIRONMENT",
  "QUICKBOOKS_REALM_ID",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "GOOGLE_CALENDAR_ID",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "SENDGRID_API_KEY",
  "SENDGRID_FROM_EMAIL",
  "SENDGRID_FROM_NAME",
  "GOOGLE_MAPS_API_KEY",
];

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv = {};
  for (const key of INTEGRATION_ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  // Defaults: no integration configured, no settings rows, no tokens.
  (db.getBusinessSettings as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(businessSettings);
  (db.getClientById as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (_businessId: number, id: number) =>
    id === 1 ? client : null,
  );
  (db.getIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  (db.getIntegrationToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  (db.getSyncState as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  (db.logCommunication as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(1);
  (db.createMessageDelivery as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(100);
  (db.getNotificationPreferences as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
});

afterEach(() => {
  for (const key of INTEGRATION_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.unstubAllGlobals();
});

// ===========================================================================
// QuickBooks mapping
// ===========================================================================

describe("QuickBooks mapping", () => {
  it("maps an invoice to the QB Invoice shape (lines, tax, doc number)", () => {
    const qb = invoiceToQuickBooks({ invoice, qbCustomerId: "12" });
    expect(qb.CustomerRef).toEqual({ value: "12" });
    expect(qb.DocNumber).toBe("INV-000011");
    expect(qb.Line).toHaveLength(2);
    expect(qb.Line[0]).toMatchObject({
      DetailType: "SalesItemLineDetail",
      Amount: 120,
      Description: "Faucet replacement",
    });
    expect(qb.Line[0].SalesItemLineDetail).toMatchObject({ Qty: 1, UnitPrice: 120 });
    expect(qb.Line[1].SalesItemLineDetail).toMatchObject({ Qty: 2, UnitPrice: 27.45 });
    expect(qb.TxnTaxDetail).toEqual({ TotalTax: 10.49 });
    expect(qb.DueDate).toBe("2026-12-15");
  });

  it("omits TxnTaxDetail when the invoice has no tax", () => {
    const qb = invoiceToQuickBooks({ invoice: { ...invoice, taxAmount: "0.00" }, qbCustomerId: "12" });
    expect(qb.TxnTaxDetail).toBeUndefined();
    expect(qb.Line[0].SalesItemLineDetail.TaxCodeRef).toBeUndefined();
  });

  it("does not fold amountPaid/deposit into the QB Invoice (payments sync separately)", () => {
    const qb = invoiceToQuickBooks({ invoice, qbCustomerId: "12" });
    expect(JSON.stringify(qb)).not.toContain("50");
    expect(qb.Line.reduce((sum, line) => sum + line.Amount, 0)).toBeCloseTo(174.9, 2);
  });

  it("emits a single services line for a zero-line invoice so QB accepts it", () => {
    const qb = invoiceToQuickBooks({ invoice: { ...invoice, items: [], subtotal: "85.00" }, qbCustomerId: "12" });
    expect(qb.Line).toHaveLength(1);
    expect(qb.Line[0].Amount).toBe(85);
  });

  it("maps a payment to the QB Payment shape linked to the QB invoice", () => {
    const payment = { amount: "50.00", notes: "Deposit", createdAt: new Date("2026-11-21T00:00:00Z") };
    const qb = paymentToQuickBooks(payment, "12", "34");
    expect(qb.CustomerRef).toEqual({ value: "12" });
    expect(qb.TotalAmt).toBe(50);
    expect(qb.Line[0].LinkedTxn).toEqual([{ TxnId: "34", TxnType: "Invoice" }]);
  });

  it("maps a client to the QB Customer shape", () => {
    const qb = clientToQuickBooks(client);
    expect(qb.DisplayName).toBe("Marcus Johnson");
    expect(qb.PrimaryEmailAddr).toEqual({ Address: "marcus.johnson@example.com" });
    expect(qb.PrimaryPhone).toEqual({ FreeFormNumber: "+1 (313) 555-0142" });
    expect(qb.BillAddr).toMatchObject({ Line1: "123 Main St", City: "Detroit", CountrySubDivisionCode: "MI", PostalCode: "48201" });
  });

  it("builds an OAuth authorization URL with the accounting scope", () => {
    const url = buildQuickBooksAuthUrl({
      clientId: "cid",
      redirectUri: "https://example.com/qb/callback",
      state: "state-123",
    });
    expect(url).toContain("appcenter.intuit.com/connect/oauth2");
    expect(url).toContain("client_id=cid");
    expect(url).toContain("scope=com.intuit.quickbooks.accounting");
    expect(url).toContain("state=state-123");
  });
});

// ===========================================================================
// QuickBooks adapter request construction (recorded fixtures)
// ===========================================================================

describe("QuickBooks adapter requests", () => {
  it("exchanges an auth code with Basic auth + form body", async () => {
    const { stub, calls } = makeFetchStub(() =>
      jsonResponse(200, { access_token: "at", refresh_token: "rt", token_type: "Bearer", expires_in: 3600, x_refresh_token_expires_in: 86400, realmId: "9341454758971433" }),
    );
    const tokens = await exchangeQuickBooksCode({
      code: "auth-code",
      redirectUri: "https://example.com/qb/callback",
      clientId: "cid",
      clientSecret: "csecret",
      fetchImpl: stub as unknown as typeof fetch,
    });
    expect(tokens.realmId).toBe("9341454758971433");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer");
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from("cid:csecret").toString("base64")}`);
    expect(calls[0].body).toContain("grant_type=authorization_code");
    expect(calls[0].body).toContain("code=auth-code");
  });

  it("refreshes with grant_type=refresh_token", async () => {
    const { stub, calls } = makeFetchStub(() =>
      jsonResponse(200, { access_token: "at2", refresh_token: "rt2", token_type: "Bearer", expires_in: 3600, x_refresh_token_expires_in: 86400 }),
    );
    await refreshQuickBooksToken({ refreshToken: "rt-old", clientId: "cid", clientSecret: "csecret", fetchImpl: stub as unknown as typeof fetch });
    expect(calls[0].body).toContain("grant_type=refresh_token");
    expect(calls[0].body).toContain("refresh_token=rt-old");
  });

  it("creates an invoice against the sandbox base with Bearer auth + minorversion", async () => {
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, { Invoice: { Id: "34", SyncToken: "0" } }));
    const id = await qbCreateInvoice({
      accessToken: "at",
      realmId: "9341454758971433",
      invoice: invoiceToQuickBooks({ invoice, qbCustomerId: "12" }),
      fetchImpl: stub as unknown as typeof fetch,
      env: { QUICKBOOKS_ENVIRONMENT: "sandbox" } as unknown as NodeJS.ProcessEnv,
    });
    expect(id).toBe("34");
    expect(calls[0].url).toBe("https://sandbox-quickbooks.api.intuit.com/v3/company/9341454758971433/invoice?minorversion=75");
    expect(calls[0].headers.Authorization).toBe("Bearer at");
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body.CustomerRef).toEqual({ value: "12" });
    expect(body.DocNumber).toBe("INV-000011");
  });

  it("throws with the provider message on a non-2xx", async () => {
    const { stub } = makeFetchStub(() => jsonResponse(401, { Fault: { Error: [{ Message: "Unauthorized" }] } }));
    await expect(
      qbCreateInvoice({
        accessToken: "bad",
        realmId: "9341454758971433",
        invoice: invoiceToQuickBooks({ invoice, qbCustomerId: "12" }),
        fetchImpl: stub as unknown as typeof fetch,
        env: { QUICKBOOKS_ENVIRONMENT: "sandbox" } as unknown as NodeJS.ProcessEnv,
      }),
    ).rejects.toThrow("401");
  });
});

// ===========================================================================
// Google Calendar mapping + freebusy
// ===========================================================================

describe("Google Calendar mapping", () => {
  it("maps a job to a calendar event in the business timezone", () => {
    const event = jobToCalendarEvent(
      {
        title: "Faucet replacement",
        date: "2026-11-30",
        startTime: "09:00",
        endTime: "10:30",
        address: "123 Main St, Detroit, MI",
        clientName: "Marcus Johnson",
        clientEmail: "marcus.johnson@example.com",
        technicianName: "Andre Whitfield",
      },
      "America/New_York",
    );
    expect(event).not.toBeNull();
    // 09:00 EST = 14:00 UTC (late November is standard time).
    expect(event?.start.dateTime).toBe("2026-11-30T14:00:00.000Z");
    expect(event?.end.dateTime).toBe("2026-11-30T15:30:00.000Z");
    expect(event?.start.timeZone).toBe("America/New_York");
    expect(event?.location).toBe("123 Main St, Detroit, MI");
    expect(event?.summary).toContain("Faucet replacement");
    expect(event?.summary).toContain("Marcus Johnson");
    expect(event?.attendees).toEqual([{ email: "marcus.johnson@example.com", displayName: "Marcus Johnson" }]);
  });

  it("returns null for a job with no start time (never invents one)", () => {
    const event = jobToCalendarEvent({ title: "Unscheduled", date: "2026-11-30", startTime: "", endTime: "" }, "America/New_York");
    expect(event).toBeNull();
  });

  it("defaults the end to start + 60 minutes", () => {
    const event = jobToCalendarEvent({ title: "Quick job", date: "2026-11-30", startTime: "09:00", endTime: "" }, "America/New_York");
    expect(event?.end.dateTime).toBe("2026-11-30T15:00:00.000Z");
  });

  it("creates an event with Bearer auth against the Calendar API", async () => {
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, { id: "evt-1", htmlLink: "https://calendar.google.com/event?eid=evt-1" }));
    const event = jobToCalendarEvent({ title: "Job", date: "2026-11-30", startTime: "09:00", endTime: "10:00" }, "America/New_York");
    const created = await createCalendarEvent({
      accessToken: "gat",
      calendarId: "primary",
      event: event as NonNullable<typeof event>,
      fetchImpl: stub as unknown as typeof fetch,
    });
    expect(created.id).toBe("evt-1");
    expect(calls[0].url).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events");
    expect(calls[0].headers.Authorization).toBe("Bearer gat");
  });

  it("freebusy overlap is half-open: touching blocks do not warn", () => {
    const warnings = freeBusyToWarnings(
      [
        { start: "2026-11-30T14:00:00.000Z", end: "2026-11-30T15:00:00.000Z" }, // 09:00–10:00 EST
        { start: "2026-11-30T15:00:00.000Z", end: "2026-11-30T16:00:00.000Z" }, // 10:00–11:00 EST, touches
      ],
      { date: "2026-11-30", startTime: "10:00", endTime: "11:00", timeZone: "America/New_York" },
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0].code).toBe("double_booking");
    expect(warnings[0].source).toBe("google_calendar");
  });

  it("freebusy with no overlapping block warns nothing", () => {
    const warnings = freeBusyToWarnings(
      [{ start: "2026-11-30T14:00:00.000Z", end: "2026-11-30T15:00:00.000Z" }],
      { date: "2026-11-30", startTime: "12:00", endTime: "13:00", timeZone: "America/New_York" },
    );
    expect(warnings).toHaveLength(0);
  });
});

// ===========================================================================
// Twilio
// ===========================================================================

describe("Twilio adapter", () => {
  it("sends via the Messages API with Basic auth + form body", async () => {
    const { stub, calls } = makeFetchStub(() =>
      jsonResponse(201, { sid: "SM123", status: "queued", to: "+13135550142", from: "+13135550100", body: "Hello" }),
    );
    const result = await sendSms({
      accountSid: "AC123",
      authToken: "tok",
      fromNumber: "+13135550100",
      to: "+13135550142",
      body: "Hello",
      fetchImpl: stub as unknown as typeof fetch,
    });
    expect(result.sid).toBe("SM123");
    expect(calls[0].url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from("AC123:tok").toString("base64")}`);
    expect(calls[0].body).toContain("To=%2B13135550142");
    expect(calls[0].body).toContain("Body=Hello");
  });

  it("throws on a Twilio error with the status", async () => {
    const { stub } = makeFetchStub(() => jsonResponse(400, { code: 21211, message: "Invalid 'To' number" }));
    await expect(
      sendSms({ accountSid: "AC123", authToken: "tok", fromNumber: "+13135550100", to: "bad", body: "x", fetchImpl: stub as unknown as typeof fetch }),
    ).rejects.toThrow("400");
  });

  it("verifies a real Twilio signature and rejects a tampered one", () => {
    const authToken = "test-auth-token";
    const url = "https://example.com/api/integrations/twilio/inbound";
    const params = { From: "+13135550142", To: "+13135550100", Body: "Yes, confirm" };
    const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k as keyof typeof params], url);
    const signature = createHmac("sha1", authToken).update(data).digest("base64");
    expect(verifyTwilioSignature({ authToken, url, params, signature })).toBe(true);
    expect(verifyTwilioSignature({ authToken, url, params: { ...params, Body: "No, cancel" }, signature })).toBe(false);
    expect(verifyTwilioSignature({ authToken, url, params, signature: null })).toBe(false);
  });

  it("maps Twilio delivery statuses honestly", () => {
    expect(mapTwilioDeliveryStatus("delivered")).toBe("delivered");
    expect(mapTwilioDeliveryStatus("failed")).toBe("failed");
    expect(mapTwilioDeliveryStatus("undelivered")).toBe("failed");
    expect(mapTwilioDeliveryStatus("sent")).toBe("sent");
    expect(mapTwilioDeliveryStatus("read")).toBeNull();
  });

  it("normalizes phones for lookup", () => {
    expect(normalizePhone("+1 (313) 555-0142")).toBe("3135550142");
    expect(normalizePhone("3135550142")).toBe("3135550142");
    expect(normalizePhone("555")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});

// ===========================================================================
// SendGrid
// ===========================================================================

describe("SendGrid adapter", () => {
  it("sends via v3 Mail Send with Bearer auth and the right body", async () => {
    const { stub, calls } = makeFetchStub(() => jsonResponse(202, {}, { "x-message-id": "msg-1" }));
    const result = await sendEmail({
      apiKey: "SG.test",
      fromEmail: "office@demo.handyman",
      fromName: "HandyPro Demo Co.",
      toEmail: "marcus.johnson@example.com",
      toName: "Marcus Johnson",
      message: { subject: "Your estimate", text: "Hi", html: "<p>Hi</p>" },
      fetchImpl: stub as unknown as typeof fetch,
    });
    expect(result.status).toBe(202);
    expect(result.messageId).toBe("msg-1");
    expect(calls[0].url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect(calls[0].headers.Authorization).toBe("Bearer SG.test");
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body.personalizations[0].to).toEqual([{ email: "marcus.johnson@example.com", name: "Marcus Johnson" }]);
    expect(body.from).toEqual({ email: "office@demo.handyman", name: "HandyPro Demo Co." });
    expect(body.content).toEqual([
      { type: "text/plain", value: "Hi" },
      { type: "text/html", value: "<p>Hi</p>" },
    ]);
  });

  it("attaches the invoice PDF when given", async () => {
    const { stub, calls } = makeFetchStub(() => jsonResponse(202, {}));
    await sendEmail({
      apiKey: "SG.test",
      fromEmail: "office@demo.handyman",
      toEmail: "a@example.com",
      message: { subject: "Invoice", text: "See attached", html: "<p>See attached</p>" },
      attachment: { filename: "INV-000011.pdf", base64Content: "JVBERi0=" },
      fetchImpl: stub as unknown as typeof fetch,
    });
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body.attachments).toEqual([
      { content: "JVBERi0=", filename: "INV-000011.pdf", type: "application/pdf", disposition: "attachment" },
    ]);
  });

  it("throws on a SendGrid auth failure", async () => {
    const { stub } = makeFetchStub(() => jsonResponse(401, { errors: [{ message: "Unauthorized" }] }));
    await expect(
      sendEmail({
        apiKey: "SG.bad",
        fromEmail: "office@demo.handyman",
        toEmail: "a@example.com",
        message: { subject: "x", text: "x", html: "<p>x</p>" },
        fetchImpl: stub as unknown as typeof fetch,
      }),
    ).rejects.toThrow("401");
  });
});

// ===========================================================================
// Google Maps
// ===========================================================================

describe("Google Maps adapter", () => {
  it("geocodes an address to coordinates", async () => {
    const { stub, calls } = makeFetchStub(() =>
      jsonResponse(200, {
        status: "OK",
        results: [
          {
            formatted_address: "123 Main St, Detroit, MI 48201, USA",
            place_id: "ChIJ1",
            geometry: { location: { lat: 42.3314, lng: -83.0458 } },
          },
        ],
      }),
    );
    const result = await geocodeAddress({ apiKey: "key", address: "123 Main St, Detroit, MI", fetchImpl: stub as unknown as typeof fetch });
    expect(result).toEqual({ formattedAddress: "123 Main St, Detroit, MI 48201, USA", latitude: 42.3314, longitude: -83.0458, placeId: "ChIJ1" });
    expect(calls[0].url).toContain("https://maps.googleapis.com/maps/api/geocode/json");
    expect(calls[0].url).toContain("address=123+Main+St");
  });

  it("returns null (not an error) when Google finds no match", async () => {
    const { stub } = makeFetchStub(() => jsonResponse(200, { status: "ZERO_RESULTS", results: [] }));
    const result = await geocodeAddress({ apiKey: "key", address: "Nowhere, XX", fetchImpl: stub as unknown as typeof fetch });
    expect(result).toBeNull();
  });

  it("throws on a Maps API error status", async () => {
    const { stub } = makeFetchStub(() => jsonResponse(200, { status: "REQUEST_DENIED", error_message: "API key invalid" }));
    await expect(geocodeAddress({ apiKey: "bad", address: "x", fetchImpl: stub as unknown as typeof fetch })).rejects.toThrow("REQUEST_DENIED");
  });

  it("parses a distance matrix into duration/distance grids", async () => {
    const { stub } = makeFetchStub(() =>
      jsonResponse(200, {
        status: "OK",
        rows: [
          { elements: [{ status: "OK", duration: { value: 0 }, distance: { value: 0 } }, { status: "OK", duration: { value: 600 }, distance: { value: 5000 } }] },
          { elements: [{ status: "OK", duration: { value: 600 }, distance: { value: 5000 } }, { status: "OK", duration: { value: 0 }, distance: { value: 0 } }] },
        ],
      }),
    );
    const matrix = await distanceMatrix({
      apiKey: "key",
      origins: [{ lat: 42.3, lng: -83.0 }, { lat: 42.4, lng: -83.1 }],
      destinations: [{ lat: 42.3, lng: -83.0 }, { lat: 42.4, lng: -83.1 }],
      fetchImpl: stub as unknown as typeof fetch,
    });
    expect(matrix.durationsSeconds).toEqual([[0, 600], [600, 0]]);
    expect(matrix.distancesMeters).toEqual([[0, 5000], [5000, 0]]);
  });

  it("orders stops nearest-neighbour from the start, ungeocoded last", () => {
    const stops = [
      { id: 1, label: "A", address: "A", latitude: 42.4, longitude: -83.1 },
      { id: 2, label: "B", address: "B", latitude: 42.35, longitude: -83.05 },
      { id: 3, label: "C (no address)", address: "(no address on file)", latitude: null, longitude: null },
    ];
    // Rows/cols: 0 = start, 1 = A, 2 = B. Start->B is 300s, start->A is 900s, B->A is 400s.
    const durations = [
      [0, 900, 300],
      [900, 0, 400],
      [300, 400, 0],
    ];
    const ordered = orderStopsByMatrix(stops, durations);
    expect(ordered.map((s) => s.id)).toEqual([2, 1, 3]);
    expect(ordered[0].travelSecondsFromPrevious).toBeNull(); // first stop
    expect(ordered[1].travelSecondsFromPrevious).toBe(400);
    expect(ordered[2].travelSecondsFromPrevious).toBeNull(); // ungeocoded
  });

  it("totals route seconds and counts unknown legs", () => {
    const { totalSeconds, unknownLegs } = totalRouteSeconds([
      { id: 1, label: "A", address: "A", latitude: 1, longitude: 1, travelSecondsFromPrevious: null, distanceMetersFromPrevious: null },
      { id: 2, label: "B", address: "B", latitude: 1, longitude: 1, travelSecondsFromPrevious: 300, distanceMetersFromPrevious: 2000 },
      { id: 3, label: "C", address: "C", latitude: null, longitude: null, travelSecondsFromPrevious: null, distanceMetersFromPrevious: null },
    ]);
    expect(totalSeconds).toBe(300);
    expect(unknownLegs).toBe(1);
  });
});

// ===========================================================================
// Message builders
// ===========================================================================

describe("message builders", () => {
  const business = { name: "HandyPro Demo Co.", phone: "(313) 555-0100", email: "office@demo.handyman" };

  it("quote email carries the number, title and total; no fake link when none exists", () => {
    const msg = buildQuoteEmail({ estimateNumber: "EST-000003", title: "Water heater replacement", total: "922.20", clientName: "Marcus Johnson", business });
    expect(msg.subject).toContain("EST-000003");
    expect(msg.text).toContain("$922.20");
    expect(msg.text).toContain("no online link");
    expect(msg.html).not.toContain("<a href");
  });

  it("quote email includes the view link when one exists", () => {
    const msg = buildQuoteEmail({ estimateNumber: "EST-000003", title: "Job", total: "100.00", clientName: "Marcus", business, viewUrl: "https://example.com/estimates/3" });
    expect(msg.text).toContain("https://example.com/estimates/3");
  });

  it("invoice email states the balance due and says so when no payment link exists", () => {
    const msg = buildInvoiceEmail({ invoiceNumber: "INV-000011", total: "185.39", balanceDue: "135.39", clientName: "Marcus", business });
    expect(msg.text).toContain("Balance due: $135.39");
    expect(msg.text).toContain("No online payment link");
  });

  it("appointment SMS has job, time, tech and address", () => {
    const sms = buildAppointmentReminderSms({
      jobTitle: "Faucet replacement",
      clientName: "Marcus",
      technicianName: "Andre Whitfield",
      whenFormatted: "Mon, Nov 30, 2026 at 09:00",
      address: "123 Main St, Detroit, MI",
      business,
    });
    expect(sms).toContain("Faucet replacement");
    expect(sms).toContain("Mon, Nov 30, 2026 at 09:00");
    expect(sms).toContain("Andre Whitfield");
    expect(sms).toContain("123 Main St");
  });

  it("overdue SMS states the overdue balance", () => {
    const sms = buildOverdueReminderSms({ invoiceNumber: "INV-000011", total: "185.39", balanceDue: "135.39", clientName: "Marcus", business });
    expect(sms).toContain("overdue");
    expect(sms).toContain("$135.39");
  });
});

// ===========================================================================
// Config + status
// ===========================================================================

describe("integration config + status", () => {
  it("reports missing env vars per integration", () => {
    const cfg = getEnvConfig("sendgrid", {} as unknown as NodeJS.ProcessEnv);
    expect(cfg.configured).toBe(false);
    expect(cfg.missingEnvVars).toEqual(["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"]);
    const cfg2 = getEnvConfig("sendgrid", { SENDGRID_API_KEY: "SG.x", SENDGRID_FROM_EMAIL: "a@b.co" } as unknown as NodeJS.ProcessEnv);
    expect(cfg2.configured).toBe(true);
    expect(cfg2.missingEnvVars).toEqual([]);
  });

  it("status is not_configured for every integration with no env and no settings", async () => {
    const status = await getIntegrationStatus(1, "sendgrid");
    expect(status.status).toBe("not_configured");
    expect(status.configured).toBe(false);
    expect(status.liveVerified).toBe(false);
    expect(status.oauthConnected).toBe(false);
  });

  it("status is error when the last probe failed, configured otherwise", async () => {
    process.env.SENDGRID_API_KEY = "SG.x";
    process.env.SENDGRID_FROM_EMAIL = "office@demo.handyman";
    (db.getIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      integration: "sendgrid",
      enabled: true,
      lastTestStatus: "failed",
      lastTestError: "401 Unauthorized",
      liveVerifiedAt: null,
      lastTestAt: new Date(),
    });
    const failed = await getIntegrationStatus(1, "sendgrid");
    expect(failed.status).toBe("error");
    expect(failed.lastTestError).toBe("401 Unauthorized");

    (db.getIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      integration: "sendgrid",
      enabled: true,
      lastTestStatus: "ok",
      lastTestError: null,
      liveVerifiedAt: new Date(),
      lastTestAt: new Date(),
    });
    const ok = await getIntegrationStatus(1, "sendgrid");
    expect(ok.status).toBe("configured");
    expect(ok.liveVerified).toBe(true);
  });
});

// ===========================================================================
// testConnection (real probes, stubbed fetch)
// ===========================================================================

describe("testConnection", () => {
  it("SendGrid probe succeeds on 200 scopes and records liveVerifiedAt", async () => {
    process.env.SENDGRID_API_KEY = "SG.x";
    process.env.SENDGRID_FROM_EMAIL = "office@demo.handyman";
    const { stub } = makeFetchStub(() => jsonResponse(200, { scopes: ["mail.send"] }));
    vi.stubGlobal("fetch", stub);
    // getIntegrationStatus (called by testConnection after the probe)
    // reads the stored row: reflect the probe having succeeded.
    (db.getIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      integration: "sendgrid",
      enabled: true,
      lastTestStatus: "ok",
      lastTestError: null,
      liveVerifiedAt: new Date(),
      lastTestAt: new Date(),
    });
    const upsert = db.upsertIntegrationSettings as unknown as ReturnType<typeof vi.fn>;
    const result = await testConnection(1, "sendgrid");
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("SendGrid API key valid");
    expect(result.liveVerifiedAt).not.toBeNull();
    expect(upsert).toHaveBeenCalledWith(
      1,
      "sendgrid",
      expect.objectContaining({ lastTestStatus: "ok", lastTestError: null }),
    );
  });

  it("SendGrid probe failure records error status, never 'connected'", async () => {
    process.env.SENDGRID_API_KEY = "SG.bad";
    process.env.SENDGRID_FROM_EMAIL = "office@demo.handyman";
    const { stub } = makeFetchStub(() => jsonResponse(401, { errors: [{ message: "Unauthorized" }] }));
    vi.stubGlobal("fetch", stub);
    const result = await testConnection(1, "sendgrid");
    expect(result.ok).toBe(false);
    expect(result.status).toBe("error");
    expect(result.liveVerifiedAt).toBeNull();
    expect((db.upsertIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mock.calls[0][2]).toMatchObject({
      lastTestStatus: "failed",
    });
  });

  it("missing env returns not_configured without calling the network", async () => {
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, {}));
    vi.stubGlobal("fetch", stub);
    const result = await testConnection(1, "twilio");
    expect(result.ok).toBe(false);
    expect(result.status).toBe("not_configured");
    expect(result.detail).toContain("TWILIO_ACCOUNT_SID");
    expect(calls).toHaveLength(0);
  });

  it("QuickBooks probe without a token reports oauth_not_completed (not an error)", async () => {
    process.env.QUICKBOOKS_CLIENT_ID = "cid";
    process.env.QUICKBOOKS_CLIENT_SECRET = "csecret";
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, {}));
    vi.stubGlobal("fetch", stub);
    const result = await testConnection(1, "quickbooks");
    expect(result.ok).toBe(false);
    expect(result.status).toBe("configured");
    expect(result.detail).toContain("OAuth has not been completed");
    expect(calls).toHaveLength(0);
    // Incomplete setup is not recorded as a failed probe.
    expect(db.upsertIntegrationSettings).not.toHaveBeenCalled();
  });

  it("Twilio probe succeeds on account read", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC123";
    process.env.TWILIO_AUTH_TOKEN = "tok";
    process.env.TWILIO_FROM_NUMBER = "+13135550100";
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, { friendly_name: "Demo Account" }));
    vi.stubGlobal("fetch", stub);
    const result = await testConnection(1, "twilio");
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("Demo Account");
    expect(calls[0].url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123.json");
  });

  it("Google Maps probe succeeds on a geocode hit", async () => {
    process.env.GOOGLE_MAPS_API_KEY = "key";
    const { stub } = makeFetchStub(() =>
      jsonResponse(200, { status: "OK", results: [{ formatted_address: "1600 Amphitheatre Pkwy, Mountain View, CA", geometry: { location: { lat: 37.42, lng: -122.08 } } }] }),
    );
    vi.stubGlobal("fetch", stub);
    const result = await testConnection(1, "google_maps");
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("geocoding works");
  });
});

// ===========================================================================
// QuickBooks sync orchestration
// ===========================================================================

describe("QuickBooks sync", () => {
  function qbEnv() {
    process.env.QUICKBOOKS_CLIENT_ID = "cid";
    process.env.QUICKBOOKS_CLIENT_SECRET = "csecret";
  }

  function tokenRow() {
    return {
      accessToken: "at",
      refreshToken: "rt",
      tokenType: "Bearer",
      expiresAt: new Date(Date.now() + 3600_000),
      scope: null,
      realmId: "9341454758971433",
    };
  }

  it("returns not_configured when the env is missing (no network, no sync row)", async () => {
    const result = await syncInvoiceToQuickBooks(1, 11);
    expect(result).toEqual({ synced: false, reason: "not_configured" });
    expect(db.upsertSyncState).not.toHaveBeenCalled();
  });

  it("returns oauth_not_completed when env exists but no token is stored", async () => {
    qbEnv();
    const result = await syncInvoiceToQuickBooks(1, 11);
    expect(result).toEqual({ synced: false, reason: "oauth_not_completed" });
  });

  it("syncs customer then invoice and records both sync states", async () => {
    qbEnv();
    (db.getIntegrationToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(tokenRow());
    (db.getInvoiceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(invoice);
    const syncRows: { entityType: string; entityId: number; patch: unknown }[] = [];
    (db.upsertSyncState as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_businessId: number, _integration: string, entityType: string, entityId: number, patch: unknown) => {
        syncRows.push({ entityType, entityId, patch });
        return { id: syncRows.length, integration: "quickbooks", entityType, entityId, ...(patch as object) };
      },
    );
    const { stub, calls } = makeFetchStub((call) => {
      if (call.url.includes("/customer")) return jsonResponse(200, { Customer: { Id: "12", SyncToken: "0" } });
      if (call.url.includes("/invoice")) return jsonResponse(200, { Invoice: { Id: "34", SyncToken: "0" } });
      return jsonResponse(404, {});
    });
    vi.stubGlobal("fetch", stub);

    const result = await syncInvoiceToQuickBooks(1, 11);
    expect(result).toEqual({ synced: true, providerId: "34" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://sandbox-quickbooks.api.intuit.com/v3/company/9341454758971433/customer?minorversion=75",
      "https://sandbox-quickbooks.api.intuit.com/v3/company/9341454758971433/invoice?minorversion=75",
    ]);
    const customerRow = syncRows.filter((r) => r.entityType === "customer").at(-1);
    const invoiceRow = syncRows.filter((r) => r.entityType === "invoice").at(-1);
    expect(customerRow?.patch).toMatchObject({ providerId: "12", status: "synced" });
    expect(invoiceRow?.patch).toMatchObject({ providerId: "34", status: "synced" });
  });

  it("does not re-create an already synced invoice", async () => {
    qbEnv();
    (db.getIntegrationToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(tokenRow());
    (db.getSyncState as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_businessId: number, _integration: string, entityType: string, entityId: number) =>
        entityType === "invoice" && entityId === 11
          ? { status: "synced", providerId: "34", attempts: 1 }
          : null,
    );
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, {}));
    vi.stubGlobal("fetch", stub);
    const result = await syncInvoiceToQuickBooks(1, 11);
    expect(result).toEqual({ synced: true, providerId: "34" });
    expect(calls).toHaveLength(0);
  });

  it("records failed + lastError when the provider rejects the invoice", async () => {
    qbEnv();
    (db.getIntegrationToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(tokenRow());
    (db.getInvoiceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(invoice);
    const syncRows: { entityType: string; patch: unknown }[] = [];
    (db.upsertSyncState as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_businessId: number, _integration: string, entityType: string, entityId: number, patch: unknown) => {
        syncRows.push({ entityType, patch });
        return { id: 1 };
      },
    );
    const { stub } = makeFetchStub((call) => {
      if (call.url.includes("/customer")) return jsonResponse(200, { Customer: { Id: "12" } });
      return jsonResponse(400, { Fault: { Error: [{ Message: "Invalid customer" }] } });
    });
    vi.stubGlobal("fetch", stub);
    const result = await syncInvoiceToQuickBooks(1, 11);
    expect(result.synced).toBe(false);
    expect(result.reason).toBe("error");
    expect(result.error).toContain("400");
    const invoiceRow = syncRows.filter((r) => r.entityType === "invoice").at(-1);
    expect(invoiceRow?.patch).toMatchObject({ status: "failed" });
    expect((invoiceRow?.patch as { lastError?: string }).lastError).toContain("400");
  });

  it("syncPayment refuses when the invoice is not synced yet", async () => {
    qbEnv();
    (db.getIntegrationToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(tokenRow());
    (db.getPayments as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 5, invoiceId: 11, clientId: 1, amount: "50.00", createdAt: new Date("2026-11-21T00:00:00Z") },
    ]);
    const result = await syncPaymentToQuickBooks(1, 5);
    expect(result.synced).toBe(false);
    expect(result.error).toContain("not synced to QuickBooks yet");
  });

  it("syncs a payment once invoice + customer are synced", async () => {
    qbEnv();
    (db.getIntegrationToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(tokenRow());
    (db.getPayments as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 5, invoiceId: 11, clientId: 1, amount: "50.00", createdAt: new Date("2026-11-21T00:00:00Z") },
    ]);
    (db.getSyncState as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_businessId: number, _integration: string, entityType: string) =>
        entityType === "invoice"
          ? { status: "synced", providerId: "34" }
          : entityType === "customer"
            ? { status: "synced", providerId: "12" }
            : null,
    );
    const { stub, calls } = makeFetchStub(() => jsonResponse(200, { Payment: { Id: "56" } }));
    vi.stubGlobal("fetch", stub);
    const result = await syncPaymentToQuickBooks(1, 5);
    expect(result).toEqual({ synced: true, providerId: "56" });
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body.Line[0].LinkedTxn).toEqual([{ TxnId: "34", TxnType: "Invoice" }]);
  });
});

// ===========================================================================
// Delivery paths (honest unconfigured + real sends via stubbed fetch)
// ===========================================================================

describe("delivery paths", () => {
  function sendgridEnv() {
    process.env.SENDGRID_API_KEY = "SG.x";
    process.env.SENDGRID_FROM_EMAIL = "office@demo.handyman";
  }

  function twilioEnv() {
    process.env.TWILIO_ACCOUNT_SID = "AC123";
    process.env.TWILIO_AUTH_TOKEN = "tok";
    process.env.TWILIO_FROM_NUMBER = "+13135550100";
  }

  it("sendEstimateEmail is honestly not_configured with no SendGrid key (no fetch)", async () => {
    (db.getEstimateById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(estimate);
    const { stub, calls } = makeFetchStub(() => jsonResponse(202, {}));
    vi.stubGlobal("fetch", stub);
    const result = await sendEstimateEmail(1, 3);
    expect(result).toMatchObject({ sent: false, channel: "email", reason: "not_configured" });
    expect(calls).toHaveLength(0);
    expect(db.updateEstimate).not.toHaveBeenCalled();
  });

  it("sendEstimateEmail sends for real when configured and marks the estimate sent", async () => {
    sendgridEnv();
    (db.getEstimateById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(estimate);
    const { stub, calls } = makeFetchStub(() => jsonResponse(202, {}, { "x-message-id": "msg-9" }));
    vi.stubGlobal("fetch", stub);
    const result = await sendEstimateEmail(1, 3);
    expect(result).toMatchObject({ sent: true, channel: "email", providerMessageId: "msg-9" });
    expect(calls[0].url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect(db.updateEstimate).toHaveBeenCalledWith(1, 3, expect.objectContaining({ deliveryStatus: "sent" }));
    expect(db.createMessageDelivery).toHaveBeenCalledWith(expect.objectContaining({ channel: "email", provider: "sendgrid", status: "queued" }));
    expect(db.updateMessageDeliveryStatus).toHaveBeenCalledWith(1, 100, expect.objectContaining({ status: "sent", providerMessageId: "msg-9" }));
  });

  it("sendEstimateEmail records failed + keeps the estimate honest when SendGrid rejects", async () => {
    sendgridEnv();
    (db.getEstimateById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(estimate);
    const { stub } = makeFetchStub(() => jsonResponse(401, { errors: [{ message: "Unauthorized" }] }));
    vi.stubGlobal("fetch", stub);
    const result = await sendEstimateEmail(1, 3);
    expect(result).toMatchObject({ sent: false, channel: "email", reason: "error" });
    expect(db.updateEstimate).toHaveBeenCalledWith(1, 3, expect.objectContaining({ deliveryStatus: "failed" }));
    expect(db.updateMessageDeliveryStatus).toHaveBeenCalledWith(1, 100, expect.objectContaining({ status: "failed" }));
  });

  it("sendEstimateEmail reports no_recipient when the client has no email", async () => {
    sendgridEnv();
    (db.getEstimateById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(estimate);
    (db.getClientById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ...client, email: null });
    const result = await sendEstimateEmail(1, 3);
    expect(result).toMatchObject({ sent: false, reason: "no_recipient" });
  });

  it("sendInvoiceEmail attaches the PDF and flips the delivery row to sent", async () => {
    sendgridEnv();
    (db.getInvoiceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(invoice);
    (db.getPayments as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (db.buildInvoicePdf as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      pdf: Buffer.from("%PDF-fake"),
      fileName: "INV-000011.pdf",
    });
    const { stub, calls } = makeFetchStub(() => jsonResponse(202, {}, { "x-message-id": "msg-10" }));
    vi.stubGlobal("fetch", stub);
    const result = await sendInvoiceEmail(1, 7, 11);
    expect(result).toMatchObject({ sent: true, channel: "email" });
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body.attachments[0].filename).toBe("INV-000011.pdf");
    expect(db.updateInvoiceDeliveryStatus).toHaveBeenCalledWith(7, expect.objectContaining({ status: "sent" }));
  });

  it("sendInvoiceEmail is honestly not_configured with no SendGrid key", async () => {
    (db.getInvoiceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(invoice);
    const result = await sendInvoiceEmail(1, 7, 11);
    expect(result).toMatchObject({ sent: false, reason: "not_configured" });
    expect(db.updateInvoiceDeliveryStatus).not.toHaveBeenCalled();
  });

  it("appointment reminder sends SMS + email when both providers are configured", async () => {
    sendgridEnv();
    twilioEnv();
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const job = {
      id: 9,
      clientId: 1,
      technicianId: 7,
      title: "Faucet replacement",
      status: "scheduled",
      scheduledDate: soon,
      scheduledStartTime: "10:00",
    };
    (db.getServiceRequestById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(job);
    (db.getTechnicianById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 7, name: "Andre Whitfield" });
    const { stub, calls } = makeFetchStub((call) => {
      if (call.url.includes("sendgrid")) return jsonResponse(202, {}, { "x-message-id": "msg-11" });
      if (call.url.includes("twilio")) return jsonResponse(201, { sid: "SM999", status: "queued" });
      return jsonResponse(404, {});
    });
    vi.stubGlobal("fetch", stub);
    const result = await sendAppointmentReminderChannels(1, 9);
    expect(result.sms).toMatchObject({ sent: true, providerMessageId: "SM999" });
    expect(result.email).toMatchObject({ sent: true, providerMessageId: "msg-11" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json",
      "https://api.sendgrid.com/v3/mail/send",
    ]);
    // Two attempts logged (SMS + email) on the client record.
    expect(db.createMessageDelivery).toHaveBeenCalledTimes(2);
  });

  it("appointment reminder is a no-op (null channels) with no providers", async () => {
    const job = { id: 9, clientId: 1, technicianId: null, title: "Job", status: "scheduled", scheduledDate: new Date(), scheduledStartTime: "10:00" };
    (db.getServiceRequestById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(job);
    const result = await sendAppointmentReminderChannels(1, 9);
    expect(result).toEqual({ sms: null, email: null });
    expect(db.createMessageDelivery).not.toHaveBeenCalled();
  });

  it("appointment reminder respects a client who opted out", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC123";
    process.env.TWILIO_AUTH_TOKEN = "tok";
    process.env.TWILIO_FROM_NUMBER = "+13135550100";
    const job = { id: 9, clientId: 1, technicianId: null, title: "Job", status: "scheduled", scheduledDate: new Date(), scheduledStartTime: "10:00" };
    (db.getServiceRequestById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(job);
    (db.getNotificationPreferences as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ appointmentReminders: false });
    const result = await sendAppointmentReminderChannels(1, 9);
    expect(result).toEqual({ sms: null, email: null });
  });

  it("Twilio status webhook updates the logged attempt (delivered / failed)", async () => {
    (db.getMessageDeliveryByProviderId as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (sid: string) => (sid === "SM999" ? { id: 100, businessId: 1, status: "sent" } : null),
    );
    const updated = await handleTwilioStatusWebhook({ MessageSid: "SM999", MessageStatus: "delivered" });
    expect(updated).toBe(true);
    expect(db.updateMessageDeliveryStatus).toHaveBeenCalledWith(1, 100, { status: "delivered" });
    const unknown = await handleTwilioStatusWebhook({ MessageSid: "SM000", MessageStatus: "delivered" });
    expect(unknown).toBe(false);
  });

  it("Twilio inbound SMS logs on the matched client and returns the client id", async () => {
    (db.getClientByPhone as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(client);
    const clientId = await handleTwilioInboundSms({ From: "+13135550142", Body: "Yes, confirm", MessageSid: "SM-in-1" });
    expect(clientId).toBe(1);
    expect(db.createMessageDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", direction: "inbound", clientId: 1, body: "Yes, confirm" }),
    );
    expect(db.logCommunication).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", direction: "inbound", body: "Yes, confirm" }),
    );
  });

  it("Twilio inbound SMS from an unknown number is NOT logged (no business can be determined)", async () => {
    (db.getClientByPhone as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const clientId = await handleTwilioInboundSms({ From: "+19995550199", Body: "Hello?", MessageSid: "SM-in-2" });
    expect(clientId).toBeNull();
    expect(db.createMessageDelivery).not.toHaveBeenCalled();
    expect(db.logCommunication).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// Router: integrations.*
// ===========================================================================

describe("integrations router", () => {
  it("statusAll reports not_configured for all five with no env", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const all = await caller.integrations.statusAll();
    expect(all).toHaveLength(5);
    for (const row of all) {
      expect(row.status).toBe("not_configured");
      expect(row.liveVerified).toBe(false);
    }
  });

  it("status is configured (not 'connected') when env is present", async () => {
    process.env.SENDGRID_API_KEY = "SG.x";
    process.env.SENDGRID_FROM_EMAIL = "office@demo.handyman";
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const row = await caller.integrations.status({ integration: "sendgrid" });
    expect(row.status).toBe("configured");
    expect(row.configured).toBe(true);
    expect(row.liveVerified).toBe(false);
  });

  it("updateSettings/getSettings round-trip non-secret settings only", async () => {
    const store = new Map<string, Record<string, unknown>>();
    (db.upsertIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_businessId: number, integration: string, data: Record<string, unknown>) => {
        const row = { integration, enabled: true, ...(store.get(integration) ?? {}), ...data };
        store.set(integration, row);
        return row;
      },
    );
    (db.getIntegrationSettings as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_businessId: number, integration: string) => store.get(integration) ?? null,
    );
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const updated = await caller.integrations.updateSettings({
      integration: "sendgrid",
      settings: { enabled: true, senderName: "HandyPro", senderEmail: "office@demo.handyman", reminderLeadHours: 48 },
    });
    expect(updated.senderEmail).toBe("office@demo.handyman");
    expect(updated.reminderLeadHours).toBe(48);
    const read = await caller.integrations.getSettings({ integration: "sendgrid" });
    expect(read.senderName).toBe("HandyPro");
    expect(read.reminderLeadHours).toBe(48);
  });

  it("non-admins cannot read integration status", async () => {
    const tech = makeUser({ id: 5, role: "technician" });
    const caller = appRouter.createCaller(makeCtx(tech));
    await expectCode(caller.integrations.statusAll(), "FORBIDDEN");
  });

  it("geocode fails honestly with no Maps key", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    await expectCode(caller.integrations.geocode({ address: "123 Main St, Detroit, MI" }), "BAD_REQUEST");
  });

  it("routeDay reports notConfigured with no Maps key and no stops", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.integrations.routeDay({ technicianId: 7, date: "2026-11-30" });
    expect(result.notConfigured).toBe(true);
    expect(result.stops).toEqual([]);
  });

  it("sendTestEmail fails honestly with no SendGrid key", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    await expectCode(
      caller.integrations.sendTestEmail({ toEmail: "a@example.com", subject: "Test", text: "hi" }),
      "BAD_REQUEST",
    );
  });

  it("sendTestSms fails honestly with no Twilio credentials", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    await expectCode(caller.integrations.sendTestSms({ to: "+13135550142", body: "test" }), "BAD_REQUEST");
  });

  it("authUrl returns null when the OAuth client id is not in env", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.integrations.authUrl({ integration: "quickbooks", state: "s1" });
    expect(result.authUrl).toBeNull();
  });

  it("authUrl builds a real authorization URL when env is present", async () => {
    process.env.QUICKBOOKS_CLIENT_ID = "cid";
    process.env.QUICKBOOKS_REDIRECT_URI = "https://example.com/qb/callback";
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.integrations.authUrl({ integration: "quickbooks", state: "s1" });
    expect(result.authUrl).toContain("appcenter.intuit.com");
    expect(result.authUrl).toContain("state=1%3As1");
  });

  it("syncInvoice via the router returns the honest not_configured result", async () => {
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.integrations.syncInvoice({ invoiceId: 11 });
    expect(result).toEqual({ synced: false, reason: "not_configured" });
  });

  it("deliveries lists the message log", async () => {
    (db.listMessageDeliveries as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 100, channel: "email", provider: "sendgrid", status: "sent" },
    ]);
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const rows = await caller.integrations.deliveries({});
    expect(rows).toHaveLength(1);
    expect((db.listMessageDeliveries as unknown as ReturnType<typeof vi.fn>).mock.calls[0]).toEqual([1, {}]);
  });
});

// ===========================================================================
// Router wiring: estimates.send / invoices.deliver / checkConflicts
// ===========================================================================

describe("existing delivery paths wired to Phase 7", () => {
  it("estimates.send queues honestly and reports not_configured when SendGrid is absent", async () => {
    (db.getEstimateById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ...estimate, status: "draft" });
    (db.sendEstimate as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ...estimate, status: "sent" });
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.estimates.send({ id: 3 });
    expect(result.status).toBe("sent");
    expect(result.emailDelivery).toMatchObject({ sent: false, reason: "not_configured" });
    expect(db.sendEstimate).toHaveBeenCalledWith(1, 3);
  });

  it("invoices.deliver queues honestly and reports not_configured when SendGrid is absent", async () => {
    (db.deliverInvoice as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      deliveryId: 7,
      invoice: { ...invoice, status: "sent" },
      pdfBase64: "JVBERi0=",
      fileName: "INV-000011.pdf",
      status: "queued",
    });
    (db.getInvoiceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(invoice);
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.invoices.deliver({ id: 11 });
    expect(result.status).toBe("queued");
    expect(result.emailDelivery).toMatchObject({ sent: false, reason: "not_configured" });
  });

  it("checkConflicts is unchanged when Google Calendar is not connected", async () => {
    (db.getBusinessSettings as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(businessSettings);
    (db.getServiceRequestsInRange as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 1, status: "scheduled", scheduledDate: new Date("2026-11-30T00:00:00Z"), scheduledStartTime: "09:00", scheduledEndTime: "10:00" },
    ]);
    (db.getScheduleSlots as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const caller = appRouter.createCaller(makeCtx(adminUser));
    const result = await caller.schedule.checkConflicts({
      technicianId: 7,
      date: "2026-11-30",
      startTime: "09:30",
      endTime: "10:30",
    });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].code).toBe("double_booking");
    expect(result.warnings[0].source).toBeUndefined();
  });
});

// ===========================================================================
// Scheduler reminder tick (mocked db): in-app reminder + honest SMS/email
// ===========================================================================

describe("scheduler reminder tick with Phase 7 legs", () => {
  it("sends the in-app reminder and reports zero provider sends when unconfigured", async () => {
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const hhmm = `${String(soon.getHours()).padStart(2, "0")}:${String(soon.getMinutes()).padStart(2, "0")}`;
    const job = { id: 9, clientId: 1, technicianId: null, title: "Faucet replacement", status: "scheduled", scheduledDate: soon, scheduledStartTime: hhmm };
    (db.getServiceRequests as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([job]);
    (db.hasAppointmentReminderToday as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (db.notifyAppointmentReminder as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (db.getServiceRequestById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(job);
    const result = await sendAppointmentReminders(1);
    expect(result.sent).toBe(1);
    expect(result.smsSent).toBe(0);
    expect(result.emailSent).toBe(0);
    expect(db.notifyAppointmentReminder).toHaveBeenCalledWith(1, 9);
  });
});
