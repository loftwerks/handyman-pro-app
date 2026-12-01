import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import {
  clients,
  estimates,
  invoices,
  notifications,
  outboundMessages,
  pushTokens,
  recurringServiceInstances,
  recurringServices,
  serviceRequests,
} from "../drizzle/schema";
import * as db from "../server/db";
import { runSchedulerTick, sendAppointmentReminders } from "../server/recurring-scheduler";

// Mock the Expo server SDK so no test ever hits the real Expo push API.
// The mock records every call so tests can assert the exact payload and
// simulate ticket/receipt outcomes (including DeviceNotRegistered).
const expoMock = vi.hoisted(() => ({
  sendPushNotificationsAsync: vi.fn(),
  getPushNotificationReceiptsAsync: vi.fn(),
  chunkPushNotifications: vi.fn((messages: unknown[]) => [messages]),
  chunkPushNotificationReceiptIds: vi.fn((ids: unknown[]) => [ids]),
}));

vi.mock("expo-server-sdk", () => {
  class MockExpo {
    static isExpoPushToken(token: unknown) {
      return typeof token === "string" && token.startsWith("ExponentPushToken[");
    }
    static pushNotificationChunkSizeLimit = 100;
    static pushNotificationReceiptChunkSizeLimit = 1000;
    sendPushNotificationsAsync = expoMock.sendPushNotificationsAsync;
    getPushNotificationReceiptsAsync = expoMock.getPushNotificationReceiptsAsync;
    chunkPushNotifications = expoMock.chunkPushNotifications;
    chunkPushNotificationReceiptIds = expoMock.chunkPushNotificationReceiptIds;
  }
  return { Expo: MockExpo, default: MockExpo };
});

const TEST_CLIENT_NAME = "Phase0 Scheduler Test Client";

let clientId = 0;
const createdRequestIds: number[] = [];
const createdRecurringIds: number[] = [];
const createdInvoiceIds: number[] = [];
const createdEstimateIds: number[] = [];

async function cleanupTestRows() {
  const conn = await db.getDb();
  if (!conn) return;
  // Delete in dependency order (children first).
  if (createdRequestIds.length > 0) {
    for (const id of createdRequestIds) {
      await conn.delete(notifications).where(eq(notifications.relatedEntityId, id));
    }
    await conn.delete(recurringServiceInstances).where(eq(recurringServiceInstances.recurringServiceId, createdRecurringIds[0] ?? -1));
    for (const id of createdRequestIds) {
      await conn.delete(serviceRequests).where(eq(serviceRequests.id, id));
    }
  }
  for (const id of createdRecurringIds) {
    await conn.delete(recurringServices).where(eq(recurringServices.id, id));
  }
  if (clientId) {
    await conn.delete(pushTokens).where(eq(pushTokens.recipientId, clientId));
    await conn.delete(notifications).where(eq(notifications.recipientId, clientId));
    for (const id of createdInvoiceIds) {
      await conn.delete(invoices).where(eq(invoices.id, id));
    }
    for (const id of createdEstimateIds) {
      await conn.delete(estimates).where(eq(estimates.id, id));
    }
    // Phase 10C: a scheduler tick during the run may queue approval-gated
    // follow-ups for this client — outboundMessages FK-references clients.
    await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, clientId));
    await conn.delete(clients).where(eq(clients.id, clientId));
  }
  createdRequestIds.length = 0;
  createdRecurringIds.length = 0;
  createdInvoiceIds.length = 0;
  createdEstimateIds.length = 0;
}

beforeAll(async () => {
  const conn = await db.getDb();
  expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
  clientId = await db.createClient({ businessId: 1, name: TEST_CLIENT_NAME });
});

afterAll(async () => {
  await cleanupTestRows();
});

beforeEach(() => {
  vi.clearAllMocks();
  expoMock.sendPushNotificationsAsync.mockResolvedValue([]);
  expoMock.getPushNotificationReceiptsAsync.mockResolvedValue({});
});

function startOfDay(d: Date) {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

describe("scheduler tick (real dev DB)", () => {
  it("generates a service request from a due recurring service", async () => {
    const today = startOfDay(new Date());
    const recurringId = await db.createRecurringService({
      businessId: 1,
      clientId,
      title: "Phase0 Test Weekly Clean",
      frequency: "weekly",
      status: "active",
      startDate: today,
      nextServiceDate: today,
    });
    createdRecurringIds.push(recurringId);

    const status = await runSchedulerTick();

    expect(status.servicesExamined).toBeGreaterThanOrEqual(1);
    expect(status.jobsGenerated).toBeGreaterThanOrEqual(1);
    expect(status.lastRunAt).not.toBeNull();
    expect(status.lastError).toBeNull();

    const jobs = await db.getServiceRequests(1, { clientId });
    const generated = jobs.filter((j) => j.title === "Phase0 Test Weekly Clean");
    expect(generated.length).toBe(1);
    expect(generated[0].status).toBe("scheduled");
    createdRequestIds.push(generated[0].id);

    // The recurring service advanced to its next date.
    const updated = await db.getRecurringServiceById(1, recurringId);
    expect(updated?.nextServiceDate).not.toBeNull();
    expect(new Date(updated!.nextServiceDate!).getTime()).toBeGreaterThan(today.getTime());
  });
});

describe("Expo push delivery (mocked Expo API)", () => {
  const fakeToken = "ExponentPushToken[phase0-test-token-000000000001]";

  it("sends the right payload to the Expo endpoint for a test token", async () => {
    expoMock.sendPushNotificationsAsync.mockResolvedValue([{ status: "ok", id: "receipt-1" }]);
    expoMock.getPushNotificationReceiptsAsync.mockResolvedValue({ "receipt-1": { status: "ok" } });

    await db.registerPushToken(1, {
      businessId: 1,
      recipientType: "client",
      recipientId: clientId,
      token: fakeToken,
      platform: "android",
    });

    const notificationId = await db.sendNotification(1, {
      recipientType: "client",
      recipientId: clientId,
      type: "general",
      title: "Phase0 Test Push",
      message: "Hello from the Phase 0 push test",
    });

    // In-app notification record is still created exactly as before.
    expect(notificationId).not.toBeNull();
    const stored = await db.getNotificationById(1, notificationId as number);
    expect(stored?.title).toBe("Phase0 Test Push");

    // The Expo client was called with the token, title, body and data.
    expect(expoMock.sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
    const sentMessages = expoMock.sendPushNotificationsAsync.mock.calls[0][0] as {
      to: string;
      title: string;
      body: string;
      data: Record<string, unknown>;
    }[];
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].to).toBe(fakeToken);
    expect(sentMessages[0].title).toBe("Phase0 Test Push");
    expect(sentMessages[0].body).toBe("Hello from the Phase 0 push test");
    expect(sentMessages[0].data.type).toBe("general");

    // Receipts were checked and the token stays active on success.
    expect(expoMock.getPushNotificationReceiptsAsync).toHaveBeenCalledWith(["receipt-1"]);
    const tokenRow = await db.getPushTokenByToken(fakeToken);
    expect(tokenRow?.isActive).toBe(true);
  });

  it("deactivates the token when a receipt reports DeviceNotRegistered", async () => {
    expoMock.sendPushNotificationsAsync.mockResolvedValue([{ status: "ok", id: "receipt-2" }]);
    expoMock.getPushNotificationReceiptsAsync.mockResolvedValue({
      "receipt-2": {
        status: "error",
        message: "DeviceNotRegistered",
        details: { error: "DeviceNotRegistered" },
      },
    });

    await db.sendNotification(1, {
      recipientType: "client",
      recipientId: clientId,
      type: "general",
      title: "Phase0 Test Push 2",
      message: "This token is dead",
    });

    const tokenRow = await db.getPushTokenByToken(fakeToken);
    expect(tokenRow?.isActive).toBe(false);
  });

  it("deactivates the token on a ticket-level DeviceNotRegistered error", async () => {
    // Re-activate the token for this case.
    await db.registerPushToken(1, {
      businessId: 1,
      recipientType: "client",
      recipientId: clientId,
      token: fakeToken,
      platform: "android",
    });
    expoMock.sendPushNotificationsAsync.mockResolvedValue([
      { status: "error", message: "DeviceNotRegistered", details: { error: "DeviceNotRegistered" } },
    ]);

    await db.sendNotification(1, {
      recipientType: "client",
      recipientId: clientId,
      type: "general",
      title: "Phase0 Test Push 3",
      message: "Ticket-level failure",
    });

    const tokenRow = await db.getPushTokenByToken(fakeToken);
    expect(tokenRow?.isActive).toBe(false);
  });
});

describe("appointment reminder dedupe (real dev DB)", () => {
  it("second tick on the same day sends nothing new", async () => {
    // The reminder window is (0, 24] hours before the job (default
    // reminderHoursBefore = 24). "Tomorrow 10:00" is more than 24h away
    // when this test runs before 10:00, so the first tick would send
    // nothing. Schedule ~2h out instead — in-window at any time of day.
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const hhmm = `${soon.getHours()}:${String(soon.getMinutes()).padStart(2, "0")}`;

    const requestId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      title: "Phase0 Test Reminder Job",
      status: "scheduled",
      scheduledDate: soon,
      scheduledStartTime: hhmm,
    });
    createdRequestIds.push(requestId);

    const first = await sendAppointmentReminders(1);
    expect(first.sent).toBeGreaterThanOrEqual(1);

    const remindersAfterFirst = await db.getNotifications(1, { type: "appointment_reminder" });
    const forJobAfterFirst = remindersAfterFirst.filter((n) => n.relatedEntityId === requestId);
    expect(forJobAfterFirst.length).toBe(1);

    // No new reminder for THIS job on the second tick — that is the
    // dedupe guarantee. Do NOT assert the global sent count is 0:
    // sendAppointmentReminders scans every job in the shared dev DB, and
    // a parallel test file can create a reminder-eligible job between the
    // two ticks (known shared-DB interference — same class as the
    // invoice-pdf-delivery overdue-tick flake in the Phase 2/3 notes).
    await sendAppointmentReminders(1);

    const remindersAfterSecond = await db.getNotifications(1, { type: "appointment_reminder" });
    const forJobAfterSecond = remindersAfterSecond.filter((n) => n.relatedEntityId === requestId);
    expect(forJobAfterSecond.length).toBe(1);
  });
});

describe("Phase 2 Step 0 fixes (real dev DB)", () => {
  it("scheduler tick expires a sent estimate past its expiry date, leaves a live one alone", async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 7);

    const expiredId = await db.createEstimate({
      businessId: 1,
      estimateNumber: await db.generateEstimateNumber(1),
      clientId,
      title: "Phase2 Test Expired Quote",
      lineItems: [{ description: "Fix sink", quantity: 1, unitPrice: 200 }],
      subtotal: "200.00",
      total: "200.00",
      status: "sent",
      expiryDate: yesterday,
      sentAt: yesterday,
    });
    createdEstimateIds.push(expiredId);
    const liveId = await db.createEstimate({
      businessId: 1,
      estimateNumber: await db.generateEstimateNumber(1),
      clientId,
      title: "Phase2 Test Live Quote",
      lineItems: [{ description: "Fix sink", quantity: 1, unitPrice: 200 }],
      subtotal: "200.00",
      total: "200.00",
      status: "sent",
      expiryDate: nextWeek,
      sentAt: new Date(),
    });
    createdEstimateIds.push(liveId);

    const status = await runSchedulerTick();

    expect(status.estimatesExpired).toBeGreaterThanOrEqual(1);
    expect(status.lastError).toBeNull();
    expect((await db.getEstimateById(1, expiredId))?.status).toBe("expired");
    expect((await db.getEstimateById(1, liveId))?.status).toBe("sent");
  });

  it("decline reason and change-request message persist on the estimate row", async () => {
    const declinedId = await db.createEstimate({
      businessId: 1,
      estimateNumber: await db.generateEstimateNumber(1),
      clientId,
      title: "Phase2 Test Declined Quote",
      lineItems: [{ description: "Paint room", quantity: 1, unitPrice: 500 }],
      subtotal: "500.00",
      total: "500.00",
      status: "sent",
      sentAt: new Date(),
    });
    createdEstimateIds.push(declinedId);
    const changedId = await db.createEstimate({
      businessId: 1,
      estimateNumber: await db.generateEstimateNumber(1),
      clientId,
      title: "Phase2 Test Change-Request Quote",
      lineItems: [{ description: "Paint room", quantity: 1, unitPrice: 500 }],
      subtotal: "500.00",
      total: "500.00",
      status: "viewed",
      sentAt: new Date(),
    });
    createdEstimateIds.push(changedId);

    const declined = await db.respondToEstimate(1, declinedId, "declined", "Too expensive right now");
    expect(declined?.status).toBe("declined");
    expect(declined?.declineReason).toBe("Too expensive right now");
    // Readable via the staff estimates.get path.
    expect((await db.getEstimateById(1, declinedId))?.declineReason).toBe("Too expensive right now");

    const changed = await db.recordChangeRequest(1, changedId, "Can you use eggshell finish?");
    expect(changed?.status).toBe("viewed");
    expect(changed?.respondedAt).toBeNull();
    expect(changed?.changeRequestMessage).toBe("Can you use eggshell finish?");
    expect(changed?.changeRequestedAt).not.toBeNull();
    expect((await db.getEstimateById(1, changedId))?.changeRequestMessage).toBe(
      "Can you use eggshell finish?",
    );
  });

  it("invoice reads return items as a parsed array, not a JSON string", async () => {
    const items = [
      { description: "Labor", quantity: 2, unitPrice: 75, total: 150 },
      { description: "Parts", quantity: 1, unitPrice: 40, total: 40 },
    ];
    const invoiceId = await db.createInvoice({
      businessId: 1,
      invoiceNumber: "INV-P2-ITEMS",
      clientId,
      items,
      subtotal: "190.00",
      total: "190.00",
      status: "sent",
    });
    createdInvoiceIds.push(invoiceId);

    // getInvoiceById: the single-invoice path used by the detail screen.
    const byId = await db.getInvoiceById(1, invoiceId);
    expect(Array.isArray(byId?.items)).toBe(true);
    expect(byId?.items).toEqual(items);

    // getInvoices: the list path.
    const listed = (await db.getInvoices(1, { clientId })).find((i) => i.id === invoiceId);
    expect(Array.isArray(listed?.items)).toBe(true);
    expect(listed?.items).toEqual(items);
  });
});

describe("dashboard stats periods (real dev DB)", () => {
  it("sums PAID invoices by paidAt into today / week / month buckets", async () => {
    const now = new Date();
    const today = startOfDay(now);
    const threeDaysAgo = new Date(today);
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    const tenDaysAgo = new Date(today);
    tenDaysAgo.setDate(tenDaysAgo.getDate() - 10);

    const mkInvoice = async (n: string, total: string, status: "paid" | "sent", paidAt: Date | null) => {
      const id = await db.createInvoice({
        businessId: 1,
        invoiceNumber: n,
        clientId,
        subtotal: total,
        total,
        status,
        paidAt,
      });
      createdInvoiceIds.push(id);
      return id;
    };

    // Baseline first: the dev DB may already hold seeded demo invoices, so
    // assert the DELTAS this test's invoices add, not absolute totals.
    const before = await db.getDashboardStats(1);
    const add = (base: string, delta: number) => (parseFloat(base) + delta).toFixed(2);

    // Fixtures: $100.00 paid today + $25.00 paid with null paidAt
    // (falls back to createdAt = today); $50.00 paid 3 days ago;
    // $200.00 paid 10 days ago; $999.00 sent (unpaid, counts nowhere).
    // Bucket boundaries mirror server/db.ts getDashboardStats: today
    // [startOfToday, startOfTomorrow], week [startOfWeek (Mon),
    // startOfTomorrow], month [startOfMonth, startOfNextMonth].
    // Fixed offsets are NOT always in the expected bucket — "3 days
    // ago" is last week on a Monday, "10 days ago" is last month early
    // in a month — so expectations are computed from each fixture's
    // actual bucket membership instead of hard-coded.
    await mkInvoice("INV-P0-TODAY", "100.00", "paid", today);
    await mkInvoice("INV-P0-NOPAIDAT", "25.00", "paid", null);
    await mkInvoice("INV-P0-WEEK", "50.00", "paid", threeDaysAgo);
    await mkInvoice("INV-P0-MONTH", "200.00", "paid", tenDaysAgo);
    await mkInvoice("INV-P0-UNPAID", "999.00", "sent", null);

    const startOfWeek = new Date(today);
    startOfWeek.setDate(startOfWeek.getDate() - ((startOfWeek.getDay() + 6) % 7));
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const startOfTomorrow = new Date(today);
    startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);
    const inRange = (d: Date, from: Date, to: Date) => d >= from && d <= to;
    const fixtures: Array<{ amount: number; date: Date }> = [
      { amount: 100, date: today },
      { amount: 25, date: now }, // null paidAt -> createdAt ≈ now
      { amount: 50, date: threeDaysAgo },
      { amount: 200, date: tenDaysAgo },
    ];
    let expToday = 0;
    let expWeek = 0;
    let expMonth = 0;
    for (const f of fixtures) {
      if (inRange(f.date, today, startOfTomorrow)) expToday += f.amount;
      if (inRange(f.date, startOfWeek, startOfTomorrow)) expWeek += f.amount;
      if (inRange(f.date, startOfMonth, startOfNextMonth)) expMonth += f.amount;
    }

    const stats = await db.getDashboardStats(1);

    expect(stats.revenueToday).toBe(add(before.revenueToday, expToday));
    expect(stats.revenueThisWeek).toBe(add(before.revenueThisWeek, expWeek));
    expect(stats.revenueThisMonth).toBe(add(before.revenueThisMonth, expMonth));
  });
});
