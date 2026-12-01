/**
 * Phase 10C — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Every row created is deleted in afterAll (scratch rows are
 * tracked by id). Seeded rows are read and, where a test must mutate
 * one, the change is restored (settings round-trip, approval gate).
 * The Twilio webhook signature gate is proven against a real Express
 * app on an ephemeral port (the :3000 server predates this code and
 * cannot be restarted by this worker).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as receptionist from "../server/receptionist";
import * as followUp from "../server/followUp";
import { runAutomationRule } from "../server/automations";
import { getAutomationRules } from "../server/phase9";
import { registerIntegrationRoutes } from "../server/integrations/webhooks";
import {
  handleVoiceGather,
  handleVoiceInbound,
  handleVoiceStatus,
} from "../server/receptionist";
import {
  automationRuns,
  callDetails,
  callerProfiles,
  clientCommunications,
  leads,
  messageDeliveries,
  outboundMessages,
  phoneCalls,
  receptionistSettings,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

/** Scratch phone numbers (fictional 313 numbers, never a real client). */
const SCRATCH_PHONE = "3135550199";
const SCRATCH_PHONE_2 = "3135550188";
const SCRATCH_PHONE_3 = "3135550166";

function makeStaffCtx(businessId: number, role: "owner" | "admin" | "office" | "technician" = "owner") {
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

const scratchCallIds: number[] = [];
const scratchLeadIds: number[] = [];
const scratchMessageIds: number[] = [];
const scratchPhones = new Set<string>([SCRATCH_PHONE, SCRATCH_PHONE_2, SCRATCH_PHONE_3]);

async function cleanupScratch(): Promise<void> {
  const conn = await db.getDb();
  if (!conn) return;
  // Children first: details -> calls -> leads -> profiles; deliveries/comms by related id.
  if (scratchCallIds.length > 0) {
    for (const id of scratchCallIds) {
      await conn.delete(callDetails).where(eq(callDetails.callId, id)).catch(() => undefined);
    }
    for (const id of scratchCallIds) {
      await conn.delete(phoneCalls).where(eq(phoneCalls.id, id)).catch(() => undefined);
    }
  }
  if (scratchMessageIds.length > 0) {
    for (const id of scratchMessageIds) {
      await conn.delete(messageDeliveries).where(eq(messageDeliveries.relatedId, id)).catch(() => undefined);
      await conn.delete(clientCommunications).where(eq(clientCommunications.relatedId, id)).catch(() => undefined);
      await conn.delete(outboundMessages).where(eq(outboundMessages.id, id)).catch(() => undefined);
    }
  }
  for (const id of scratchLeadIds) {
    await conn.delete(leads).where(eq(leads.id, id)).catch(() => undefined);
  }
  for (const phone of scratchPhones) {
    await conn.delete(callerProfiles).where(eq(callerProfiles.phoneNumber, phone)).catch(() => undefined);
  }
  scratchCallIds.length = 0;
  scratchLeadIds.length = 0;
  scratchMessageIds.length = 0;
}

describe("phase10c live", () => {
  const b1 = appRouter.createCaller(makeStaffCtx(1, "owner"));
  const b2 = appRouter.createCaller(makeStaffCtx(2, "owner"));
  const office = appRouter.createCaller(makeStaffCtx(1, "office"));
  const tech = appRouter.createCaller(makeStaffCtx(1, "technician"));

  beforeAll(async () => {
    if (!hasDb) return;
    await cleanupScratch();
  });

  afterAll(async () => {
    if (!hasDb) return;
    await cleanupScratch();
    // Restore the seeded b1 settings no matter what a test left behind.
    await receptionist.upsertReceptionistSettings(1, {
      greetingName: "HandyPro Demo Co.",
      requireApprovalForAutomatedFollowUps: true,
    });
  });

  it("migration tables exist with the seeded Phase 10C state", async () => {
    if (!hasDb) return;
    const conn = await db.getDb();
    expect(conn).not.toBeNull();
    const count = async (table: any) => {
      const rows = await conn!.select({ c: sql<number>`COUNT(*)` }).from(table);
      return Number(rows[0]?.c ?? 0);
    };
    expect(await count(receptionistSettings)).toBe(2);
    expect(await count(phoneCalls)).toBe(3);
    expect(await count(callDetails)).toBe(5);
    expect(await count(callerProfiles)).toBe(2);
    // outboundMessages is written by the scheduler tick too (other live
    // files run automation rules during the suite), so assert the four
    // seeded rows exist rather than an exact global count.
    const seededMessages = await followUp.getOutboundMessages(1);
    expect(seededMessages.filter((m) => m.status === "draft" && m.kind === "estimate_followup").length).toBeGreaterThanOrEqual(1);
    expect(seededMessages.filter((m) => m.status === "pending_approval" && m.kind === "appointment_reminder").length).toBeGreaterThanOrEqual(1);
    expect(seededMessages.filter((m) => m.status === "approved" && m.kind === "review_request").length).toBeGreaterThanOrEqual(1);
    expect(seededMessages.filter((m) => m.status === "declined" && m.kind === "past_customer_checkin").length).toBeGreaterThanOrEqual(1);
    const allLeads = await db.getLeads(1);
    expect(allLeads.length).toBeGreaterThanOrEqual(5);
    expect(allLeads.filter((l) => l.source === "phone").length).toBeGreaterThanOrEqual(1);
    const comms = await db.getClientCommunications(1, 1);
    expect(comms.length).toBeGreaterThanOrEqual(1);
    expect(comms.some((c) => c.channel === "phone" && c.subject === "Phone call — emergency")).toBe(true);
  });

  it("seeded calls are exactly the three scenarios (transcripts empty — no real calls)", async () => {
    if (!hasDb) return;
    const calls = await receptionist.getPhoneCalls(1);
    expect(calls.length).toBe(3);
    const byNumber = new Map(calls.map((c) => [c.callerNumber, c]));
    const emergency = byNumber.get("3135550142")!;
    expect(emergency.classification).toBe("emergency");
    expect(emergency.urgent).toBe(true);
    expect(emergency.clientId).toBe(1);
    expect(emergency.completedAt).not.toBeNull();
    expect(emergency.transcript).toBeNull();
    const newLead = byNumber.get("3135550177")!;
    expect(newLead.classification).toBe("new_lead");
    expect(newLead.leadId).not.toBeNull();
    expect(newLead.completedAt).not.toBeNull();
    const missed = byNumber.get("3135550188")!;
    expect(missed.classification).toBe("unknown");
    expect(missed.handledBy).toBe("missed");
    expect(missed.completedAt).toBeNull();
    const details = await receptionist.getCallDetails(1, emergency.id);
    expect(details.map((d) => d.fieldKey).sort()).toEqual(["address", "callback_number", "service_needed"]);
    const profiles = await receptionist.getCallerProfiles(1);
    expect(profiles.map((p) => p.phoneNumber).sort()).toEqual(["3135550142", "3135550177"]);
  });

  it("seeded outbound messages cover the four gate states, none sent", async () => {
    if (!hasDb) return;
    const messages = await followUp.getOutboundMessages(1);
    // The scheduler tick may add rows during the suite — match the seeded
    // four by (kind, status, client) instead of an exact count.
    const seeded = [
      { kind: "estimate_followup", status: "draft", clientId: 2, recipient: "angela.torres@example.com" },
      { kind: "appointment_reminder", status: "pending_approval", clientId: 7, recipient: "tom.becker@example.com" },
      { kind: "review_request", status: "approved", clientId: 1, recipient: "marcus.johnson@example.com" },
      { kind: "past_customer_checkin", status: "declined", clientId: 1, recipient: "marcus.johnson@example.com" },
    ] as const;
    for (const s of seeded) {
      expect(
        messages.some((m) => m.kind === s.kind && m.status === s.status && m.clientId === s.clientId && m.recipientAddress === s.recipient),
      ).toBe(true);
    }
    expect(messages.some((m) => m.status === "sent")).toBe(false);
    expect(messages.find((m) => m.kind === "review_request" && m.status === "approved")?.approvedByUserId).toBe(1);
  });

  it("receptionist.status reports Voice not_configured + the gate on", async () => {
    if (!hasDb) return;
    const status = await b1.receptionist.status();
    expect(status.voice.status).toBe("not_configured");
    expect(status.voice.configured).toBe(false);
    expect(status.voice.liveVerified).toBe(false);
    expect(status.voice.missingVars).toEqual(
      expect.arrayContaining(["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VOICE_NUMBER"]),
    );
    expect(status.enabled).toBe(true);
    expect(status.requireApprovalForAutomatedFollowUps).toBe(true);
  });

  it("settings get/update round-trips and restores", async () => {
    if (!hasDb) return;
    const before = await b1.receptionist.settings.get();
    expect(before?.greetingName).toBe("HandyPro Demo Co.");
    const updated = await b1.receptionist.settings.update({ greetingName: "Temp Name 10C" });
    expect(updated?.greetingName).toBe("Temp Name 10C");
    await b1.receptionist.settings.update({ greetingName: "HandyPro Demo Co." });
    const restored = await b1.receptionist.settings.get();
    expect(restored?.greetingName).toBe("HandyPro Demo Co.");
    await expectCode(office.receptionist.settings.update({ enabled: false }), "FORBIDDEN");
  });

  it("identify matches a client, a phone lead, and nothing for an unknown number", async () => {
    if (!hasDb) return;
    const marcus = await b1.receptionist.identify({ phoneNumber: "(313) 555-0142" });
    expect(marcus.client?.id).toBe(1);
    expect(marcus.profile?.displayName).toBe("Marcus Johnson");
    const lead = await b1.receptionist.identify({ phoneNumber: "3135550177" });
    expect(lead.client).toBeNull();
    expect(lead.lead?.source).toBe("phone");
    const unknown = await b1.receptionist.identify({ phoneNumber: "3135550999" });
    expect(unknown).toEqual({ profile: null, client: null, lead: null });
  });

  it("callsForClient lists Marcus's calls; clients.detail keeps its 10 sections", async () => {
    if (!hasDb) return;
    const calls = await b1.receptionist.callsForClient({ clientId: 1 });
    expect(calls.length).toBe(1);
    expect(calls[0].classification).toBe("emergency");
    const detail = await b1.clients.detail({ id: 1 });
    expect(Object.keys(detail!).length).toBe(10);
    expect(detail).not.toHaveProperty("calls");
    await expectCode(b2.receptionist.callsForClient({ clientId: 1 }), "NOT_FOUND");
  });

  it("completeCall is idempotent — second completion bumps nothing", async () => {
    if (!hasDb) return;
    const callId = await receptionist.createPhoneCall({
      businessId: 1,
      callerNumber: SCRATCH_PHONE,
      callerName: null,
      direction: "inbound",
      classification: "unknown",
      clientId: null,
      leadId: null,
      providerCallSid: null,
      startedAt: new Date(),
      durationSeconds: null,
      transcript: null,
      summary: null,
      urgent: false,
      handledBy: "receptionist",
      completedAt: null,
      notes: null,
    });
    scratchCallIds.push(callId);
    const first = await receptionist.completeCall(1, callId, { durationSeconds: 45, summary: "Scratch call." });
    expect(first?.completedAt).not.toBeNull();
    const profileAfterFirst = await receptionist.getCallerProfileByPhone(1, SCRATCH_PHONE);
    expect(profileAfterFirst?.callCount).toBe(1);
    const second = await receptionist.completeCall(1, callId, { durationSeconds: 99, summary: "Second close." });
    expect(second?.completedAt).toEqual(first?.completedAt);
    expect(second?.durationSeconds).toBe(45);
    const profileAfterSecond = await receptionist.getCallerProfileByPhone(1, SCRATCH_PHONE);
    expect(profileAfterSecond?.callCount).toBe(1);
  });

  it("completeCall on the seeded new-lead number links the existing lead (no duplicate)", async () => {
    if (!hasDb) return;
    const seededLead = (await db.getLeads(1)).find((l) => l.source === "phone");
    expect(seededLead).toBeDefined();
    const before = (await db.getLeads(1)).filter((l) => l.phone === "3135550177").length;
    expect(before).toBe(1);
    // Capture the seeded caller profile so the completion's bump can be
    // restored exactly afterwards (canonical seed state).
    const profileBefore = await receptionist.getCallerProfileByPhone(1, "3135550177");
    const callId = await receptionist.createPhoneCall({
      businessId: 1,
      callerNumber: "3135550177",
      callerName: null,
      direction: "inbound",
      classification: "new_lead",
      clientId: null,
      leadId: null,
      providerCallSid: null,
      startedAt: new Date(),
      durationSeconds: null,
      transcript: null,
      summary: null,
      urgent: false,
      handledBy: "receptionist",
      completedAt: null,
      notes: null,
    });
    scratchCallIds.push(callId);
    const done = await receptionist.completeCall(1, callId, { durationSeconds: 60, summary: "Second call from the same lead." });
    expect(done?.leadId).toBe(seededLead!.id);
    const after = (await db.getLeads(1)).filter((l) => l.phone === "3135550177").length;
    expect(after).toBe(1);
    if (profileBefore) {
      const conn = await db.getDb();
      await conn!
        .update(callerProfiles)
        .set({ callCount: profileBefore.callCount, lastCalledAt: profileBefore.lastCalledAt })
        .where(eq(callerProfiles.id, profileBefore.id));
    }
  });

  it("completeCall on a fresh number creates exactly one lead; a second call links it", async () => {
    if (!hasDb) return;
    const makeCall = async () =>
      receptionist.createPhoneCall({
        businessId: 1,
        callerNumber: SCRATCH_PHONE_2,
        callerName: null,
        direction: "inbound",
        classification: "new_lead",
        clientId: null,
        leadId: null,
        providerCallSid: null,
        startedAt: new Date(),
        durationSeconds: null,
        transcript: null,
        summary: null,
        urgent: false,
        handledBy: "receptionist",
        completedAt: null,
        notes: null,
      });
    const firstId = await makeCall();
    scratchCallIds.push(firstId);
    const first = await receptionist.completeCall(1, firstId, { durationSeconds: 30, summary: "First call from a fresh number." });
    expect(first?.leadId).not.toBeNull();
    scratchLeadIds.push(first!.leadId!);
    const secondId = await makeCall();
    scratchCallIds.push(secondId);
    const second = await receptionist.completeCall(1, secondId, { durationSeconds: 20, summary: "Second call, same number." });
    expect(second?.leadId).toBe(first?.leadId);
    const matches = (await db.getLeads(1)).filter((l) => l.phone === SCRATCH_PHONE_2);
    expect(matches.length).toBe(1);
    expect(matches[0].source).toBe("phone");
    expect(matches[0].name).toBe(`Unknown caller ${SCRATCH_PHONE_2}`);
  });

  it("createCall links a matched client, creates a profile for a new number, and creates no lead", async () => {
    if (!hasDb) return;
    // Matched client: Marcus's number links client 1 + his name, stays unclassified.
    const marcusCall = await b1.receptionist.createCall({
      phoneNumber: "(313) 555-0142",
      summary: "Logged by staff.",
    });
    expect(marcusCall).not.toBeNull();
    scratchCallIds.push(marcusCall!.id);
    expect(marcusCall?.clientId).toBe(1);
    expect(marcusCall?.leadId).toBeNull();
    expect(marcusCall?.callerName).toBe("Marcus Johnson");
    expect(marcusCall?.classification).toBe("unknown");
    expect(marcusCall?.handledBy).toBe("staff");
    expect(marcusCall?.completedAt).toBeNull();
    // Fresh number: profile created with callCount 0, no lead, explicit classification kept.
    const leadsBefore = (await db.getLeads(1)).length;
    const fresh = await b1.receptionist.createCall({
      phoneNumber: SCRATCH_PHONE_3,
      callerName: "Scratch Caller",
      classification: "other",
      details: [{ fieldKey: "service_needed", fieldValue: "leak repair" }],
    });
    expect(fresh).not.toBeNull();
    scratchCallIds.push(fresh!.id);
    expect(fresh?.clientId).toBeNull();
    expect(fresh?.leadId).toBeNull();
    expect(fresh?.classification).toBe("other");
    expect(fresh?.callerName).toBe("Scratch Caller");
    const profile = await receptionist.getCallerProfileByPhone(1, SCRATCH_PHONE_3);
    expect(profile).not.toBeNull();
    expect(profile?.displayName).toBe("Scratch Caller");
    expect(profile?.callCount).toBe(0);
    expect(profile?.lastCalledAt).toBeNull();
    expect((await db.getLeads(1)).length).toBe(leadsBefore);
    // Details round-trip through the new query, oldest first.
    const details = await b1.receptionist.calls.details({ callId: fresh!.id });
    expect(details.map((d) => `${d.fieldKey}: ${d.fieldValue}`)).toEqual(["service_needed: leak repair"]);
    // The row is invisible to the other tenant.
    await expectCode(b2.receptionist.calls.get({ id: fresh!.id }), "NOT_FOUND");
    await expectCode(b2.receptionist.calls.details({ callId: fresh!.id }), "NOT_FOUND");
  });

  it("calls.details returns the seeded call's details oldest first", async () => {
    if (!hasDb) return;
    const calls = await receptionist.getPhoneCalls(1);
    // The seeded emergency call (not the scratch Marcus call logged by
    // the createCall test above, which shares the number).
    const emergency = calls.find((c) => c.callerNumber === "3135550142" && c.classification === "emergency")!;
    expect(emergency).toBeDefined();
    const details = await b1.receptionist.calls.details({ callId: emergency.id });
    expect(details.map((d) => d.fieldKey)).toEqual(["service_needed", "address", "callback_number"]);
  });

  it("followUp.update edits draft and pending_approval wording, then approve keeps the new body; locked rows refuse", async () => {
    if (!hasDb) return;
    const { message } = await b1.followUp.draft({
      kind: "review_request",
      channel: "email",
      target: { clientId: 1 },
    });
    scratchMessageIds.push(message.id);
    const editedDraft = await b1.followUp.update({ id: message.id, body: "Hi Marcus,\n\nEdited before approval." });
    expect(editedDraft?.body).toContain("Edited before approval");
    expect(editedDraft?.status).toBe("draft");
    // Pending-approval row: queue one for a distinct target (a tick row
    // for the same target dedupes to the same pending_approval row).
    const queued = await followUp.queueFromAutomation(1, {
      kind: "past_customer_checkin",
      clientId: 10,
      channel: "email",
      recipientAddress: "grace.miller@example.com",
      subject: "Checking in — ready for your next project?",
      body: "Hi Grace Miller,\n\nOriginal body.",
    });
    expect(queued.queued).toBe(true);
    expect(queued.message).not.toBeNull();
    expect(queued.message?.status).toBe("pending_approval");
    scratchMessageIds.push(queued.message!.id);
    const editedPending = await b1.followUp.update({
      id: queued.message!.id,
      subject: "Edited subject",
      body: "Hi Grace Miller,\n\nEdited body.",
    });
    expect(editedPending?.subject).toBe("Edited subject");
    expect(editedPending?.body).toContain("Edited body");
    expect(editedPending?.status).toBe("pending_approval");
    // Approve the draft: the edited body survives approval.
    const approved = await b1.followUp.approve({ id: message.id });
    expect(approved?.status).toBe("approved");
    expect(approved?.body).toContain("Edited before approval");
    // Approved + declined rows are immutable now.
    await expectCode(b1.followUp.update({ id: message.id, body: "Too late." }), "BAD_REQUEST");
    const declined = (await followUp.getOutboundMessages(1)).find(
      (m) => m.status === "declined" && m.kind === "past_customer_checkin",
    );
    expect(declined).toBeDefined();
    await expectCode(b1.followUp.update({ id: declined!.id, body: "Nope." }), "BAD_REQUEST");
    // Cross-tenant: b2 cannot see or edit either row.
    await expectCode(b2.followUp.update({ id: message.id, body: "x" }), "NOT_FOUND");
    await expectCode(b2.followUp.update({ id: queued.message!.id, body: "x" }), "NOT_FOUND");
    // Office staff cannot edit (admin-only).
    await expectCode(office.followUp.update({ id: queued.message!.id, body: "x" }), "FORBIDDEN");
  });

  it("approval gate end-to-end: draft -> approve -> send refuses not_configured, row stays approved", async () => {
    if (!hasDb) return;
    // pendingCount is global — the scheduler tick may add pending rows
    // during the suite, so assert the delta, not an absolute number.
    const pendingBefore = await b1.followUp.pendingCount();
    const { message, needsReview } = await b1.followUp.draft({
      kind: "estimate_followup",
      channel: "email",
      target: { clientId: 2, estimateId: 2 },
    });
    scratchMessageIds.push(message.id);
    expect(message.status).toBe("draft");
    expect(needsReview).toBe(false);
    expect(message.body).toContain("EST-DEMO-0002");
    expect(message.body).toContain("$233.20");
    await expectCode(b1.followUp.send({ id: message.id }), "BAD_REQUEST");
    const approved = await b1.followUp.approve({ id: message.id });
    expect(approved?.status).toBe("approved");
    expect(approved?.approvedByUserId).toBe(1);
    const result = await b1.followUp.send({ id: message.id });
    expect(result).toEqual({ sent: false, reason: "not_configured", missingVars: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"] });
    const after = await b1.followUp.get({ id: message.id });
    expect(after?.status).toBe("approved");
    expect(after?.sentAt).toBeNull();
    const conn = await db.getDb();
    const deliveries = await conn!
      .select()
      .from(messageDeliveries)
      .where(eq(messageDeliveries.relatedId, message.id));
    expect(deliveries.length).toBe(1);
    expect(deliveries[0].status).toBe("queued");
    expect(deliveries[0].error).toContain("not configured");
    const comms = await conn!
      .select()
      .from(clientCommunications)
      .where(eq(clientCommunications.relatedId, message.id));
    expect(comms.length).toBe(1);
    expect(comms[0].status).toBe("queued");
    // This test never creates a pending_approval row (draft -> approved),
    // so the count must not drop; it may rise if another live file's
    // scheduler tick queues a follow-up mid-test (shared dev DB).
    expect(await b1.followUp.pendingCount()).toBeGreaterThanOrEqual(pendingBefore);
  });

  it("draft templates use named placeholders for missing data (live)", async () => {
    if (!hasDb) return;
    // Grace Miller has no completed job on file, so the check-in draft
    // must carry the placeholder instead of inventing a date.
    const { message, needsReview } = await b1.followUp.draft({
      kind: "past_customer_checkin",
      channel: "email",
      target: { clientId: 10 },
    });
    scratchMessageIds.push(message.id);
    expect(needsReview).toBe(true);
    expect(message.body).toContain("[no previous job on file]");
    await b1.followUp.decline({ id: message.id });
  });

  it("queueFromAutomation queues once, dedupes, and respects the gate", async () => {
    if (!hasDb) return;
    const input = {
      kind: "past_customer_checkin" as const,
      clientId: 10,
      channel: "email" as const,
      recipientAddress: "grace.miller@example.com",
      subject: "Checking in — ready for your next project?",
      body: "Hi Grace Miller,\n\nIt's been a while since your last job with us [no previous job on file].",
    };
    const first = await followUp.queueFromAutomation(1, input);
    expect(first.queued).toBe(true);
    expect(first.message?.status).toBe("pending_approval");
    scratchMessageIds.push(first.message!.id);
    const second = await followUp.queueFromAutomation(1, input);
    expect(second.queued).toBe(true);
    expect(second.deduped).toBe(true);
    expect(second.message?.id).toBe(first.message?.id);
    const other = await followUp.queueFromAutomation(1, { ...input, kind: "other" });
    expect(other.queued).toBe(false);
    await receptionist.upsertReceptionistSettings(1, { requireApprovalForAutomatedFollowUps: false });
    const gatedOff = await followUp.queueFromAutomation(1, {
      ...input,
      kind: "review_request",
      serviceRequestId: 2,
    });
    expect(gatedOff.queued).toBe(false);
    await receptionist.upsertReceptionistSettings(1, { requireApprovalForAutomatedFollowUps: true });
    expect(await followUp.shouldQueueForApproval(1, "estimate_followup")).toBe(true);
    expect(await followUp.shouldQueueForApproval(1, "other")).toBe(false);
  });

  it("automation rule run sends nothing (gate on) and logs queued, not sent", async () => {
    if (!hasDb) return;
    const rules = await getAutomationRules(1);
    const rule = rules.find((r) => r.type === "unanswered_quote");
    expect(rule).toBeDefined();
    const conn = await db.getDb();
    const beforeIds = new Set((await followUp.getOutboundMessages(1)).map((m) => m.id));
    const result = await runAutomationRule(1, rule!.id, new Date());
    expect(result.error).toBeNull();
    expect(result.actions.sent).toBe(0);
    const after = await followUp.getOutboundMessages(1);
    expect(after.some((m) => m.status === "sent")).toBe(false);
    // Delete anything the rule queued RIGHT NOW (not in afterAll): the
    // shared rule acts on every unanswered estimate in the DB, including
    // a scratch estimate a parallel live test is about to delete — a
    // lingering outboundMessages row would FK-block that test's cleanup.
    for (const m of after) {
      if (!beforeIds.has(m.id)) {
        await conn!
          .delete(outboundMessages)
          .where(eq(outboundMessages.id, m.id));
      }
    }
    const runs = await conn!
      .select()
      .from(automationRuns)
      .where(eq(automationRuns.ruleId, rule!.id));
    expect(runs.length).toBeGreaterThan(0);
  });

  it("voice handlers refuse honestly for unclaimed numbers and unknown CallSids", async () => {
    if (!hasDb) return;
    const before = (await receptionist.getPhoneCalls(1)).length;
    const inbound = await handleVoiceInbound({ To: "+19995550100", From: "+13135550142", CallSid: "CA10c-test-1" });
    expect(inbound.twiml).toContain("unavailable");
    expect(inbound.twiml).not.toContain("<Gather>");
    expect(inbound.callId).toBeNull();
    expect((await receptionist.getPhoneCalls(1)).length).toBe(before);
    const gather = await handleVoiceGather({ CallSid: "CA10c-unknown", SpeechResult: "burst pipe, water everywhere" });
    expect(gather.twiml).toContain("unavailable");
    expect(await handleVoiceStatus({ CallSid: "CA10c-unknown", CallStatus: "completed", CallDuration: "42" })).toBe(false);
  });

  it("deleteTenantData wipes 10C rows (tenant delete does not FK-fail)", async () => {
    if (!hasDb) return;
    const slug = `10c-tenant-${RUN_ID}`;
    const businessId = await db.createBusiness({
      name: `10C Tenant Test ${RUN_ID}`,
      slug,
      plan: "trial",
      status: "trialing",
    });
    try {
      const conn = await db.getDb();
      await conn!.insert(receptionistSettings).values({
        businessId,
        greetingName: "Scratch Co.",
        voicePersona: null,
        businessHoursJson: null,
        afterHoursMessage: null,
        emergencyKeywords: ["flood"],
        enabled: true,
        voiceNumber: null,
        requireApprovalForAutomatedFollowUps: true,
      });
      const callId = await receptionist.createPhoneCall({
        businessId,
        callerNumber: SCRATCH_PHONE,
        callerName: null,
        direction: "inbound",
        classification: "unknown",
        clientId: null,
        leadId: null,
        providerCallSid: null,
        startedAt: new Date(),
        durationSeconds: null,
        transcript: null,
        summary: null,
        urgent: false,
        handledBy: "missed",
        completedAt: null,
        notes: null,
      });
      await conn!.insert(callDetails).values({
        businessId,
        callId,
        fieldKey: "service_needed",
        fieldValue: "leak",
      });
      await conn!.insert(callerProfiles).values({
        businessId,
        phoneNumber: SCRATCH_PHONE,
        displayName: "Scratch Caller",
        clientId: null,
        callCount: 1,
        lastCalledAt: new Date(),
        notes: null,
      });
      await conn!.insert(outboundMessages).values({
        businessId,
        kind: "other",
        clientId: null,
        leadId: null,
        estimateId: null,
        invoiceId: null,
        serviceRequestId: null,
        channel: "email",
        recipientAddress: "scratch@example.com",
        subject: "Scratch",
        body: "Scratch body.",
        status: "draft",
        approvedByUserId: null,
        approvedAt: null,
        sentAt: null,
        providerMessageId: null,
        failureReason: null,
      });
      expect((await receptionist.getReceptionistSettings(businessId))?.greetingName).toBe("Scratch Co.");
      await db.deleteTenantData(businessId);
      expect(await db.getBusinessById(businessId)).toBeNull();
      expect(await receptionist.getReceptionistSettings(businessId)).toBeNull();
      expect(await receptionist.getPhoneCalls(businessId)).toEqual([]);
      expect(await followUp.getOutboundMessages(businessId)).toEqual([]);
    } finally {
      // If the delete failed, remove the scratch tenant so it cannot
      // pollute later runs (best effort; the test already failed then).
      await db.deleteTenantData(businessId).catch(() => undefined);
    }
  });

  it("cross-tenant reads are NOT_FOUND; techs cannot approve/send/update settings", async () => {
    if (!hasDb) return;
    const calls = await receptionist.getPhoneCalls(1);
    const messages = await followUp.getOutboundMessages(1);
    await expectCode(b2.receptionist.calls.get({ id: calls[0].id }), "NOT_FOUND");
    await expectCode(b2.followUp.get({ id: messages[0].id }), "NOT_FOUND");
    await expectCode(b2.followUp.approve({ id: messages[0].id }), "NOT_FOUND");
    await expectCode(tech.followUp.approve({ id: messages[0].id }), "FORBIDDEN");
    await expectCode(tech.followUp.send({ id: messages[0].id }), "FORBIDDEN");
    await expectCode(tech.receptionist.settings.update({ enabled: false }), "FORBIDDEN");
  });

  describe("voice webhooks over HTTP (in-process Express)", () => {
    let server: import("node:http").Server | null = null;
    let port = 0;

    beforeAll(async () => {
      const app = express();
      app.use(express.urlencoded({ extended: false }));
      registerIntegrationRoutes(app);
      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          port = (server!.address() as { port: number }).port;
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        if (server) server.close(() => resolve());
        else resolve();
      });
      delete process.env.TWILIO_AUTH_TOKEN;
    });

    const postVoice = async (path: string, params: Record<string, string>, signature?: string) => {
      const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
      if (signature !== undefined) headers["X-Twilio-Signature"] = signature;
      return fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers,
        body: new URLSearchParams(params).toString(),
      });
    };

    it("403s on bogus or missing signatures for all three voice routes", async () => {
      if (!hasDb) return;
      for (const path of ["/api/integrations/twilio/voice", "/api/integrations/twilio/voice/gather", "/api/integrations/twilio/voice/status"]) {
        const bogus = await postVoice(path, { CallSid: "CA1", From: "+13135550142" }, "bogus-signature");
        expect(bogus.status).toBe(403);
        const missing = await postVoice(path, { CallSid: "CA1", From: "+13135550142" });
        expect(missing.status).toBe(403);
      }
    });

    it("a valid signature reaches the handler, which refuses honestly while Voice is unconfigured", async () => {
      if (!hasDb) return;
      const authToken = "10c-test-token";
      process.env.TWILIO_AUTH_TOKEN = authToken;
      try {
        const path = "/api/integrations/twilio/voice";
        const url = `http://127.0.0.1:${port}${path}`;
        const params = { CallSid: "CA10c-test-2", From: "+13135550142", To: "+13135550100" };
        const data = Object.keys(params).sort().reduce((acc, key) => acc + key + params[key as keyof typeof params], url);
        const signature = createHmac("sha1", authToken).update(data).digest("base64");
        const res = await postVoice(path, params, signature);
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text).toContain("unavailable");
        expect(text).not.toContain("<Gather>");
      } finally {
        delete process.env.TWILIO_AUTH_TOKEN;
      }
    });
  });
});
