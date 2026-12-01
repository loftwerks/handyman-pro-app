/**
 * Phase 7 — live tests against the real dev database.
 *
 * No mocks here: real db + real routers + real scheduler functions.
 * Skipped when DATABASE_URL is not set. Every row created is deleted
 * in afterAll. No provider credentials exist in this environment, so
 * every live leg asserts the HONEST unconfigured path (queued, not
 * sent) — nothing here claims a live send, sync, or probe success.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { getDb } from "../server/db";
import {
  clients,
  estimates,
  invoices,
  invoiceDeliveries,
  integrationSettings,
  integrationSyncState,
  messageDeliveries,
  notifications,
  outboundMessages,
  serviceRequests,
} from "../drizzle/schema";
import { sendAppointmentReminders } from "../server/recurring-scheduler";
import { handleTwilioInboundSms, handleTwilioStatusWebhook } from "../server/integrations/delivery";
import { testConnection } from "../server/integrations/service";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

let clientId = 0;
let estimateId = 0;
let invoiceId = 0;
let jobId = 0;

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

async function cleanPhase7Rows() {
  const conn = await getDb();
  if (!conn) return;
  await conn.delete(messageDeliveries);
  await conn.delete(integrationSyncState);
  await conn.delete(integrationSettings);
}

describe.skipIf(!hasDb)("Phase 7 live (real dev DB)", () => {
  beforeAll(async () => {
    await cleanPhase7Rows();
    // Scratch client with a unique phone (inbound-SMS matching).
    clientId = await db.createClient({
      businessId: 1,
      name: `Phase7 Test ${RUN_ID}`,
      email: `phase7-${RUN_ID}@example.com`,
      phone: "+1 (313) 555-0199",
      address: "1 Test Way",
      city: "Detroit",
      state: "MI",
      zipCode: "48201",
    });
  });

  afterAll(async () => {
    const conn = await getDb();
    if (!conn) return;
    if (jobId) await conn.delete(serviceRequests).where(eq(serviceRequests.id, jobId));
    if (estimateId) await conn.delete(estimates).where(eq(estimates.id, estimateId));
    if (invoiceId) {
      await conn.delete(invoiceDeliveries).where(eq(invoiceDeliveries.invoiceId, invoiceId));
      await conn.delete(invoices).where(eq(invoices.id, invoiceId));
    }
    if (clientId) {
      // Only my job's reminder notification — never touch other rows
      // in the shared dev DB.
      if (jobId) await conn.delete(notifications).where(eq(notifications.relatedEntityId, jobId));
      // Phase 10C: a scheduler tick during the run may queue
      // approval-gated follow-ups for this client.
      await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, clientId));
      await conn.delete(clients).where(eq(clients.id, clientId));
    }
    await cleanPhase7Rows();
  });

  it("integration settings persist (upsert + get round-trip)", async () => {
    const before = await db.getIntegrationSettings(1, "sendgrid");
    expect(before).toBeNull();
    const saved = await db.upsertIntegrationSettings(1, "sendgrid", {
      enabled: true,
      senderName: "HandyPro Test",
      senderEmail: "office@demo.handyman",
      reminderLeadHours: 48,
    });
    expect(saved?.senderEmail).toBe("office@demo.handyman");
    expect(saved?.reminderLeadHours).toBe(48);
    const read = await db.getIntegrationSettings(1, "sendgrid");
    expect(read?.senderName).toBe("HandyPro Test");
    const all = await db.getAllIntegrationSettings(1);
    expect(all.map((s) => s.integration)).toContain("sendgrid");
  });

  it("configJson round-trips as a parsed object (not a JSON string)", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    // The QuickBooks item override and the Calendar id override are the
    // two live consumers of configJson (service.ts:439,511). Drizzle/mysql2
    // returns json() columns as JSON *strings*, so before the fix the
    // getter returned the raw string: `config?.qbItemId` always fell back
    // to "1" and `config?.calendarId` always fell back to null. Mocked-db
    // tests return objects from the mock, so only this live test catches it.
    const updatedQb = await caller.integrations.updateSettings({
      integration: "quickbooks",
      settings: { config: { qbItemId: "42" } },
    });
    expect(typeof updatedQb.config).toBe("object");
    expect(updatedQb.config).not.toBeNull();
    expect(updatedQb.config?.qbItemId).toBe("42");

    const readQb = await caller.integrations.getSettings({ integration: "quickbooks" });
    expect(typeof readQb.config).toBe("object");
    expect(readQb.config?.qbItemId).toBe("42");

    const updatedCal = await caller.integrations.updateSettings({
      integration: "google_calendar",
      settings: { config: { calendarId: "primary" } },
    });
    expect(updatedCal.config?.calendarId).toBe("primary");

    // DB-level getters normalize too (getAll included).
    const dbRow = await db.getIntegrationSettings(1, "google_calendar");
    expect(typeof dbRow?.configJson).toBe("object");
    expect(dbRow?.configJson?.calendarId).toBe("primary");
    const all = await db.getAllIntegrationSettings(1);
    const calRow = all.find((s) => s.integration === "google_calendar");
    expect(calRow?.configJson?.calendarId).toBe("primary");
  });

  it("sync state transitions pending -> synced -> failed, attempts increment", async () => {
    const missing = await db.getSyncState(1, "quickbooks", "invoice", 999999);
    expect(missing).toBeNull();
    const pending = await db.upsertSyncState(1, "quickbooks", "invoice", 424242, { status: "pending" });
    expect(pending?.status).toBe("pending");
    expect(pending?.attempts).toBe(1);
    const synced = await db.upsertSyncState(1, "quickbooks", "invoice", 424242, {
      providerId: "34",
      status: "synced",
      lastError: null,
    });
    expect(synced?.status).toBe("synced");
    expect(synced?.providerId).toBe("34");
    expect(synced?.attempts).toBe(2);
    expect(synced?.lastSyncedAt).not.toBeNull();
    const failed = await db.upsertSyncState(1, "quickbooks", "invoice", 424242, {
      status: "failed",
      lastError: "401 Unauthorized",
    });
    expect(failed?.status).toBe("failed");
    expect(failed?.lastError).toBe("401 Unauthorized");
    expect(failed?.attempts).toBe(3);
    const rows = await db.listSyncStates(1, "quickbooks");
    expect(rows.some((r) => r.entityId === 424242)).toBe(true);
  });

  it("message delivery log records attempts and updates by provider id", async () => {
    const id = await db.createMessageDelivery({
      businessId: 1,
      channel: "sms",
      direction: "outbound",
      clientId,
      relatedType: "serviceRequest",
      relatedId: 1,
      provider: "twilio",
      providerMessageId: `SM-TEST-${RUN_ID}`,
      status: "queued",
      recipient: "+13135550199",
      subject: "Appointment reminder",
      body: "Reminder: test job",
    });
    expect(id).toBeGreaterThan(0);
    const byProvider = await db.getMessageDeliveryByProviderId(`SM-TEST-${RUN_ID}`);
    expect(byProvider?.id).toBe(id);
    const updated = await db.updateMessageDeliveryStatus(1, id, { status: "delivered" });
    expect(updated?.status).toBe("delivered");
    const listed = await db.listMessageDeliveries(1, { clientId });
    expect(listed.some((r) => r.id === id)).toBe(true);
    const missing = await db.getMessageDeliveryById(1, 999999999);
    expect(missing).toBeNull();
  });

  it("statusAll is honest with no provider credentials in env", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const all = await caller.integrations.statusAll();
    expect(all).toHaveLength(5);
    for (const row of all) {
      // No integration env vars exist in this environment, so every
      // integration reports not_configured — never "connected".
      expect(row.status).toBe("not_configured");
      expect(row.liveVerified).toBe(false);
      expect(row.liveVerifiedAt).toBeNull();
    }
  });

  it("testConnection with no env returns not_configured and records the probe", async () => {
    const result = await testConnection(1, "sendgrid");
    expect(result.ok).toBe(false);
    expect(result.status).toBe("not_configured");
    expect(result.detail).toContain("SENDGRID_API_KEY");
    const stored = await db.getIntegrationSettings(1, "sendgrid");
    expect(stored?.lastTestStatus).toBe("failed");
    expect(stored?.liveVerifiedAt).toBeNull();
  });

  it("estimates.send stays honestly queued with no email provider", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const created = await caller.estimates.create({
      clientId,
      title: "Phase 7 live estimate",
      lineItems: [{ description: "Test work", quantity: 1, unitPrice: 100 }],
    });
    estimateId = created as unknown as number;
    // create returns the insert id (number) in this codebase.
    expect(typeof estimateId).toBe("number");
    const sent = await caller.estimates.send({ id: estimateId });
    expect(sent.status).toBe("sent");
    expect(sent.emailDelivery).toMatchObject({ sent: false, reason: "not_configured" });
    const row = await db.getEstimateById(1, estimateId);
    expect(row?.deliveryStatus).toBe("queued");
  });

  it("invoices.deliver stays honestly queued with no email provider", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const created = await caller.invoices.create({
      clientId,
      subtotal: "100.00",
      total: "106.00",
      taxRate: "6.00",
      taxAmount: "6.00",
    });
    // createInvoice returns the insert id (number).
    invoiceId = created as unknown as number;
    expect(typeof invoiceId).toBe("number");
    const delivered = await caller.invoices.deliver({ id: invoiceId });
    expect(delivered.status).toBe("queued");
    expect(delivered.emailDelivery).toMatchObject({ sent: false, reason: "not_configured" });
    const rows = await db.getInvoiceDeliveries(1, invoiceId);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].status).toBe("queued");
  });

  it("routeDay is honestly not_configured with no Maps key", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const result = await caller.integrations.routeDay({ technicianId: 7, date: "2026-11-30" });
    expect(result.notConfigured).toBe(true);
    expect(result.stops).toEqual([]);
  });

  it("syncInvoice via the router is honestly not_configured", async () => {
    const caller = appRouter.createCaller(makeStaffCtx());
    const result = await caller.integrations.syncInvoice({ invoiceId });
    expect(result).toEqual({ synced: false, reason: "not_configured" });
    expect(await db.getSyncState(1, "quickbooks", "invoice", invoiceId)).toBeNull();
  });

  it("scheduler reminder tick sends in-app only (zero provider sends when unconfigured)", async () => {
    // The settings test earlier in this file set the default reminder
    // lead to 48h; restore the 24h default so a job ~2h out is due.
    await db.upsertIntegrationSettings(1, "sendgrid", { reminderLeadHours: null });
    await db.upsertIntegrationSettings(1, "twilio", { reminderLeadHours: null });
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const hhmm = `${String(soon.getHours()).padStart(2, "0")}:${String(soon.getMinutes()).padStart(2, "0")}`;
    jobId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      title: "Phase 7 Test Reminder Job",
      status: "scheduled",
      scheduledDate: soon,
      scheduledStartTime: hhmm,
    });
    const result = await sendAppointmentReminders(1);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(result.smsSent).toBe(0);
    expect(result.emailSent).toBe(0);
    const conn = await getDb();
    const notes = await conn!
      .select()
      .from(notifications)
      .where(eq(notifications.relatedEntityId, jobId));
    expect(notes.length).toBeGreaterThanOrEqual(1);
    expect(notes[0].type).toBe("appointment_reminder");
  });

  it("Twilio inbound SMS matches the scratch client by phone and logs it", async () => {
    const matched = await handleTwilioInboundSms({
      From: "+13135550199",
      Body: "Yes, confirm",
      MessageSid: `SM-IN-${RUN_ID}`,
    });
    expect(matched).toBe(clientId);
    const logged = await db.listMessageDeliveries(1, { clientId });
    expect(logged.some((r) => r.providerMessageId === `SM-IN-${RUN_ID}` && r.direction === "inbound")).toBe(true);
    const comms = await db.getClientCommunications(1, clientId);
    expect(comms.some((c) => c.direction === "inbound" && c.body === "Yes, confirm")).toBe(true);
  });

  it("Twilio status webhook updates a real logged attempt", async () => {
    const id = await db.createMessageDelivery({
      businessId: 1,
      channel: "sms",
      direction: "outbound",
      clientId,
      provider: "twilio",
      providerMessageId: `SM-ST-${RUN_ID}`,
      status: "sent",
      recipient: "+13135550199",
      body: "test",
    });
    const updated = await handleTwilioStatusWebhook({ MessageSid: `SM-ST-${RUN_ID}`, MessageStatus: "delivered" });
    expect(updated).toBe(true);
    const row = await db.getMessageDeliveryById(1, id);
    expect(row?.status).toBe("delivered");
    const unknown = await handleTwilioStatusWebhook({ MessageSid: `SM-NOPE-${RUN_ID}`, MessageStatus: "delivered" });
    expect(unknown).toBe(false);
  });

  it("getClientByPhone finds the scratch client and misses unknown numbers", async () => {
    const found = await db.getClientByPhone("(313) 555-0199");
    expect(found?.id).toBe(clientId);
    const missed = await db.getClientByPhone("+19995550199");
    expect(missed).toBeNull();
  });

  it("non-admins cannot use the integrations router", async () => {
    const caller = appRouter.createCaller(makeStaffCtx("technician"));
    try {
      await caller.integrations.statusAll();
      expect.unreachable("expected FORBIDDEN");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("FORBIDDEN");
    }
  });
});
