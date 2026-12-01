/**
 * Phase 10C — backend (MOCKED db).
 *
 * Covers the pure functions directly (classification rule table,
 * TwiML builders, follow-up templates, approval-gate transition,
 * Twilio Voice status/probe) and the receptionist + followUp routers
 * against in-memory mocks of the 10C data layer. The live proofs
 * (real db + real routers) are in tests/phase10c-backend-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as receptionist from "../server/receptionist";
import * as followUp from "../server/followUp";
import { followUpRouter, receptionistRouter } from "../server/receptionistRouter";
import { classifyCall } from "../server/receptionist";
import { buildFollowUpContent, outboundSendTransition } from "../server/followUp";
import {
  buildCollectTwiml,
  buildGreetingTwiml,
  buildTransferTwiml,
  buildUnavailableTwiml,
  buildVoicemailTwiml,
  getTwilioVoiceStatus,
  probeTwilioVoice,
} from "../server/integrations/twilioVoice";
import { verifyTwilioSignature } from "../server/integrations/twilio";
import type {
  CallDetail,
  CallerProfile,
  OutboundMessage,
  PhoneCall,
  ReceptionistSettings,
} from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getBusinessById: fn(),
    isBusinessUsable: fn(),
    getBusinessSettings: fn(),
    getClientById: fn(),
    getClients: fn(),
    getLeads: fn(),
    getLeadById: fn(),
    getEstimateById: fn(),
    getServiceRequestById: fn(),
    getInvoiceById: fn(),
    getTechnicianById: fn(),
    getIntegrationSettings: fn(),
    logCommunication: fn(),
    createMessageDelivery: fn(),
    createLead: fn(),
    getDb: fn(),
  };
});

vi.mock("../server/receptionist", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/receptionist")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getReceptionistSettings: fn(),
    upsertReceptionistSettings: fn(),
    getEffectiveReceptionistSettings: fn(),
    getPhoneCallById: fn(),
    getPhoneCalls: fn(),
    getPhoneCallsForClient: fn(),
    getCallDetails: fn(),
    createCall: fn(),
    getCallerProfileByPhone: fn(),
    identifyCaller: fn(),
    completeCall: fn(),
  };
});

vi.mock("../server/followUp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/followUp")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getOutboundMessages: fn(),
    getOutboundMessageById: fn(),
    draftFollowUp: fn(),
    updateOutboundMessageContent: fn(),
    approveOutboundMessage: fn(),
    declineOutboundMessage: fn(),
    sendOutboundMessage: fn(),
    countPendingOutboundMessages: fn(),
  };
});

const mockedDb = vi.mocked(db);
const mockedReceptionist = vi.mocked(receptionist);
const mockedFollowUp = vi.mocked(followUp);

const testRouter = router({
  receptionist: receptionistRouter,
  followUp: followUpRouter,
});

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    id: 1,
    businessId: 1,
    openId: "owner-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "password",
    role: "owner",
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    ...overrides,
  } as UserRow;
}

const ownerUser = makeUser({});
const b2OwnerUser = makeUser({ id: 6, businessId: 2, openId: "owner2-openid", email: "owner2@example.com" });
const officeUser = makeUser({ id: 3, openId: "office-openid", email: "office@example.com", role: "office" });
const techUser = makeUser({ id: 10, openId: "tech-openid", email: "tech@example.com", role: "technician" });

function callerFor(user: UserRow | null, ip = "203.0.113.1") {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
    res,
  } as unknown as TrpcContext;
  return testRouter.createCaller(ctx);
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

const SETTINGS: ReceptionistSettings = {
  id: 1,
  businessId: 1,
  greetingName: "HandyPro Demo Co.",
  voicePersona: "warm, Southern manners — greets by name, never rushes",
  voiceNumber: null,
  businessHoursJson: { open: "08:00", close: "17:00", days: ["Mon", "Tue", "Wed", "Thu", "Fri"] },
  afterHoursMessage: null,
  emergencyKeywords: ["flood", "burst pipe", "no heat", "no water", "gas leak", "sewage", "fire", "emergency"],
  enabled: true,
  requireApprovalForAutomatedFollowUps: true,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const CALL: PhoneCall = {
  id: 1,
  businessId: 1,
  callerNumber: "3135550142",
  callerName: "Marcus Johnson",
  direction: "inbound",
  classification: "emergency",
  clientId: 1,
  leadId: null,
  providerCallSid: "CA123",
  startedAt: new Date("2026-01-01T10:00:00Z"),
  durationSeconds: 183,
  transcript: null,
  summary: "Emergency call — burst pipe.",
  urgent: true,
  handledBy: "receptionist",
  completedAt: new Date("2026-01-01T10:03:00Z"),
  notes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const PROFILE: CallerProfile = {
  id: 1,
  businessId: 1,
  phoneNumber: "3135550142",
  displayName: "Marcus Johnson",
  clientId: 1,
  callCount: 1,
  lastCalledAt: new Date("2026-01-01T10:00:00Z"),
  notes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const DETAIL: CallDetail = {
  id: 1,
  businessId: 1,
  callId: 1,
  fieldKey: "service_needed",
  fieldValue: "Fix leaking kitchen faucet",
  createdAt: new Date("2026-01-01T10:01:00Z"),
};

const MESSAGE: OutboundMessage = {
  id: 1,
  businessId: 1,
  kind: "estimate_followup",
  clientId: 2,
  leadId: null,
  estimateId: 2,
  invoiceId: null,
  serviceRequestId: null,
  channel: "email",
  recipientAddress: "angela.torres@example.com",
  subject: "Estimate EST-DEMO-0002 — following up",
  body: "Hi Angela,",
  status: "draft",
  approvedByUserId: null,
  approvedAt: null,
  sentAt: null,
  providerMessageId: null,
  failureReason: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedDb.getBusinessById.mockResolvedValue({ id: 1, status: "active" } as never);
  mockedDb.isBusinessUsable.mockReturnValue(true);
  // The router's status procedure reads the real Twilio Voice status
  // from process.env — guarantee the unconfigured state here.
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_VOICE_NUMBER;
  delete process.env.TWILIO_VOICE_WEBHOOK_URL;
});

// ---------------------------------------------------------------------------
// Pure: classifyCall — the rule table, every branch
// ---------------------------------------------------------------------------

describe("classifyCall rule table", () => {
  it("emergency keywords win over everything, urgent=true", () => {
    expect(classifyCall({ transcriptText: "There's a burst pipe in the kitchen, water everywhere!" })).toEqual({
      classification: "emergency",
      urgent: true,
    });
    expect(classifyCall({ transcriptText: "FLOOD in the basement" })).toEqual({ classification: "emergency", urgent: true });
    expect(classifyCall({ transcriptText: "I smell a gas leak", callerClient: { id: 1 } })).toEqual({
      classification: "emergency",
      urgent: true,
    });
  });

  it("matched client -> customer (unless emergency)", () => {
    expect(classifyCall({ transcriptText: "My faucet is dripping again", callerClient: { id: 1 } })).toEqual({
      classification: "customer",
      urgent: false,
    });
  });

  it("matched client beats vendor language", () => {
    expect(
      classifyCall({ transcriptText: "I'm calling about the invoice for the materials delivery", callerClient: { id: 1 } }),
    ).toEqual({ classification: "customer", urgent: false });
  });

  it("vendor language from an unknown number -> vendor", () => {
    for (const text of [
      "Calling about invoice 4421, it hasn't been paid",
      "I'm your supplier, the delivery is delayed",
      "Materials order for the job site",
      "I'm a subcontractor checking in",
    ]) {
      expect(classifyCall({ transcriptText: text }).classification).toBe("vendor");
    }
  });

  it("vendor language beats a matched lead", () => {
    expect(classifyCall({ transcriptText: "Supplier here about the purchase order", callerLead: { id: 5 } })).toEqual({
      classification: "vendor",
      urgent: false,
    });
  });

  it("matched lead -> new_lead", () => {
    expect(classifyCall({ transcriptText: "Hi, it's me again about the quote", callerLead: { id: 5 } })).toEqual({
      classification: "new_lead",
      urgent: false,
    });
  });

  it("unknown number + service language -> new_lead", () => {
    expect(classifyCall({ transcriptText: "My faucet is leaking, I need a repair quote" })).toEqual({
      classification: "new_lead",
      urgent: false,
    });
    expect(classifyCall({ transcriptText: "Can you install a ceiling fan next week?" })).toEqual({
      classification: "new_lead",
      urgent: false,
    });
  });

  it("unknown number + no signal -> unknown", () => {
    expect(classifyCall({ transcriptText: "Hello? Is anyone there?" })).toEqual({ classification: "unknown", urgent: false });
    expect(classifyCall({})).toEqual({ classification: "unknown", urgent: false });
    expect(classifyCall({ transcriptText: null })).toEqual({ classification: "unknown", urgent: false });
  });

  it("custom emergency keywords replace the defaults", () => {
    expect(classifyCall({ transcriptText: "flood in the basement", emergencyKeywords: ["sewage backup"] })).toEqual({
      classification: "unknown",
      urgent: false,
    });
    expect(classifyCall({ transcriptText: "sewage backup in the yard", emergencyKeywords: ["sewage backup"] })).toEqual({
      classification: "emergency",
      urgent: true,
    });
  });

  it("never returns 'other' — that is staff-only", () => {
    const inputs: Array<Parameters<typeof classifyCall>[0]> = [
      {},
      { transcriptText: "hello" },
      { transcriptText: "burst pipe", callerClient: { id: 1 }, callerLead: { id: 2 } },
      { transcriptText: "invoice", callerLead: { id: 2 } },
    ];
    for (const input of inputs) {
      expect(classifyCall(input).classification).not.toBe("other");
    }
  });
});

// ---------------------------------------------------------------------------
// Pure: TwiML builders
// ---------------------------------------------------------------------------

describe("TwiML builders", () => {
  it("greeting greets a known caller by name and gathers their reason", () => {
    const xml = buildGreetingTwiml({ greetingName: "HandyPro Demo Co." }, "Marcus Johnson");
    expect(xml).toContain("Hi Marcus Johnson, thank you for calling HandyPro Demo Co.");
    expect(xml).toContain("<Gather");
    expect(xml).toContain('action="/api/integrations/twilio/voice/gather"');
    expect(xml).toContain('input="speech"');
    expect(xml).toContain('<Say voice="alice">');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Response>')).toBe(true);
  });

  it("greeting without a known caller does not invent a name", () => {
    const xml = buildGreetingTwiml({ greetingName: "HandyPro Demo Co." });
    expect(xml).toContain("Hi, thank you for calling HandyPro Demo Co.");
    expect(xml).not.toContain("null");
    expect(xml).not.toContain("undefined");
  });

  it("greeting escapes XML in the business name", () => {
    const xml = buildGreetingTwiml({ greetingName: "Tom & Jerry's Fix-It <LLC>" });
    expect(xml).toContain("Tom &amp; Jerry&apos;s Fix-It &lt;LLC&gt;");
    expect(xml).not.toContain("Tom & Jerry");
  });

  it("collect wraps the prompt in a speech gather", () => {
    const xml = buildCollectTwiml("What is the address for the job?");
    expect(xml).toContain("What is the address for the job?");
    expect(xml).toContain("<Gather");
  });

  it("transfer dials only when a number is supplied", () => {
    const withNumber = buildTransferTwiml("HandyPro Demo Co.", "+13135550100");
    expect(withNumber).toContain("<Dial>+13135550100</Dial>");
    const withoutNumber = buildTransferTwiml("HandyPro Demo Co.");
    expect(withoutNumber).not.toContain("<Dial>");
    expect(withoutNumber).toContain("call you back");
    expect(withoutNumber).toContain("emergency services");
    expect(withoutNumber).not.toContain("connecting you");
  });

  it("voicemail is a callback promise, not a recording", () => {
    const xml = buildVoicemailTwiml("HandyPro Demo Co.");
    expect(xml).toContain("will call you back");
    expect(xml).not.toContain("<Record>");
    expect(xml).toContain("<Hangup/>");
  });

  it("unavailable TwiML never pretends the receptionist works", () => {
    const xml = buildUnavailableTwiml();
    expect(xml).toContain("unavailable");
    expect(xml).not.toContain("<Gather>");
    expect(xml).toContain("<Hangup/>");
  });
});

// ---------------------------------------------------------------------------
// Pure: Twilio Voice status + probe
// ---------------------------------------------------------------------------

describe("getTwilioVoiceStatus", () => {
  it("reports not_configured with the exact missing vars", () => {
    const status = getTwilioVoiceStatus({});
    expect(status).toEqual({
      configured: false,
      status: "not_configured",
      missingVars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VOICE_NUMBER"],
      liveVerified: false,
      liveVerifiedAt: null,
      voiceNumber: null,
      webhookUrl: null,
    });
  });

  it("reports configured when all three vars are present; webhook URL is noted, not required", () => {
    const status = getTwilioVoiceStatus({
      TWILIO_ACCOUNT_SID: "AC123",
      TWILIO_AUTH_TOKEN: "tok",
      TWILIO_VOICE_NUMBER: "+13135550100",
      TWILIO_VOICE_WEBHOOK_URL: "https://example.com/api/integrations/twilio/voice",
    });
    expect(status.configured).toBe(true);
    expect(status.status).toBe("configured");
    expect(status.missingVars).toEqual([]);
    expect(status.liveVerified).toBe(false);
    expect(status.voiceNumber).toBe("+13135550100");
    expect(status.webhookUrl).toBe("https://example.com/api/integrations/twilio/voice");
  });
});

describe("probeTwilioVoice", () => {
  const env = {
    TWILIO_ACCOUNT_SID: "AC123",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_VOICE_NUMBER: "+13135550100",
  };

  it("refuses without credentials (never called live without a key)", async () => {
    const result = await probeTwilioVoice({ env: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("TWILIO_ACCOUNT_SID");
  });

  it("live-verifies when the number is on the account (mocked fetch)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        incoming_phone_numbers: [{ friendly_name: "Main line", phone_number: "+13135550100" }],
      }),
    });
    const result = await probeTwilioVoice({ env, fetchImpl: fetchImpl as never });
    expect(result).toMatchObject({ ok: true, liveVerified: true, voiceNumber: "+13135550100", friendlyName: "Main line" });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const url = String(fetchImpl.mock.calls[0][0]);
    expect(url).toContain("/Accounts/AC123/IncomingPhoneNumbers.json");
    expect(url).toContain(encodeURIComponent("+13135550100"));
  });

  it("errors when the number is not on the account", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ incoming_phone_numbers: [] }),
    });
    const result = await probeTwilioVoice({ env, fetchImpl: fetchImpl as never });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("not found on this Twilio account");
  });

  it("errors on a non-2xx probe and on a fetch throw", async () => {
    const failing = vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => "Authenticate" });
    const r1 = await probeTwilioVoice({ env, fetchImpl: failing as never });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toContain("401");
    const throwing = vi.fn().mockRejectedValue(new Error("network down"));
    const r2 = await probeTwilioVoice({ env, fetchImpl: throwing as never });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toContain("network down");
  });
});

describe("verifyTwilioSignature (voice routes reuse the SMS check)", () => {
  it("verifies a correctly computed signature and rejects a bogus one", () => {
    const authToken = "test-token-123";
    const url = "http://127.0.0.1:3000/api/integrations/twilio/voice";
    const params = { CallSid: "CA123", From: "+13135550142", To: "+13135550100" };
    const data = Object.keys(params).sort().reduce((acc, key) => acc + key + params[key as keyof typeof params], url);
    const signature = createHmac("sha1", authToken).update(data).digest("base64");
    expect(verifyTwilioSignature({ authToken, url, params, signature })).toBe(true);
    expect(verifyTwilioSignature({ authToken, url, params, signature: "bogus" })).toBe(false);
    expect(verifyTwilioSignature({ authToken, url, params, signature: null })).toBe(false);
    expect(verifyTwilioSignature({ authToken, url, params: { ...params, From: "+19995550199" }, signature })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Pure: follow-up templates + approval-gate transition
// ---------------------------------------------------------------------------

describe("buildFollowUpContent", () => {
  const business = "HandyPro Demo Co.";

  it("appointment reminder uses real date/time/tech, needsReview false", () => {
    const { subject, body, needsReview } = buildFollowUpContent("appointment_reminder", {
      businessName: business,
      clientName: "Tom Becker",
      jobTitle: "Install new water heater",
      jobDate: new Date("2026-12-02T09:00:00Z"),
      jobTime: "09:00",
      technicianName: "Andre Whitfield",
    });
    expect(subject).toContain("Install new water heater");
    expect(body).toContain("Tom Becker");
    expect(body).toContain("09:00");
    expect(body).toContain("Andre Whitfield");
    expect(body).not.toContain("[no ");
    expect(needsReview).toBe(false);
  });

  it("appointment reminder with missing data leaves named placeholders and needs review", () => {
    const { body, needsReview } = buildFollowUpContent("appointment_reminder", {
      businessName: business,
      clientName: "Tom Becker",
      jobTitle: "Install new water heater",
    });
    expect(body).toContain("[no appointment date on file]");
    expect(body).toContain("[no appointment time on file]");
    expect(body).toContain("[no technician assigned]");
    expect(needsReview).toBe(true);
  });

  it("estimate follow-up uses the real number, total and sent date", () => {
    const { subject, body, needsReview } = buildFollowUpContent("estimate_followup", {
      businessName: business,
      clientName: "Angela Torres",
      estimateNumber: "EST-DEMO-0002",
      estimateTotal: "233.20",
      estimateSentAt: new Date("2026-11-22T14:00:00Z"),
      jobTitle: "Install ceiling fan in living room",
    });
    expect(subject).toContain("EST-DEMO-0002");
    expect(body).toContain("$233.20");
    expect(body).not.toContain("[no ");
    expect(needsReview).toBe(false);
  });

  it("estimate follow-up with missing data leaves named placeholders", () => {
    const { body, needsReview } = buildFollowUpContent("estimate_followup", {
      businessName: business,
      clientName: "Angela Torres",
    });
    expect(body).toContain("[no estimate number on file]");
    expect(body).toContain("[no total on file]");
    expect(body).toContain("[no sent date on file]");
    expect(needsReview).toBe(true);
  });

  it("review request names the completed job; missing job is a placeholder", () => {
    const done = buildFollowUpContent("review_request", {
      businessName: business,
      clientName: "Marcus Johnson",
      jobTitle: "Fix leaking kitchen faucet",
    });
    expect(done.body).toContain("Fix leaking kitchen faucet");
    expect(done.needsReview).toBe(false);
    const missing = buildFollowUpContent("review_request", { businessName: business, clientName: "Marcus Johnson" });
    expect(missing.body).toContain("[no completed job on file]");
    expect(missing.needsReview).toBe(true);
  });

  it("past-customer check-in uses the last job date when known", () => {
    const done = buildFollowUpContent("past_customer_checkin", {
      businessName: business,
      clientName: "Marcus Johnson",
      lastJobDate: new Date("2026-11-16T10:00:00Z"),
    });
    expect(done.body).toContain("Nov 16, 2026");
    expect(done.needsReview).toBe(false);
    const missing = buildFollowUpContent("past_customer_checkin", { businessName: business, clientName: "Marcus Johnson" });
    expect(missing.body).toContain("[no previous job on file]");
    expect(missing.needsReview).toBe(true);
  });

  it("'other' always needs review", () => {
    const { needsReview } = buildFollowUpContent("other", { businessName: business, clientName: "Sam Patel" });
    expect(needsReview).toBe(true);
  });
});

describe("outboundSendTransition (approval-gate state machine)", () => {
  it("approved + sent -> sent with provider id and sentAt", () => {
    const patch = outboundSendTransition("approved", { sent: true, providerMessageId: "SM123" });
    expect(patch).toMatchObject({ status: "sent", providerMessageId: "SM123" });
    expect(patch?.sentAt).toBeInstanceOf(Date);
  });

  it("approved + not_configured -> NO patch (row stays approved)", () => {
    expect(outboundSendTransition("approved", { sent: false, reason: "not_configured" })).toBeNull();
  });

  it("approved + provider error -> failed with the reason", () => {
    const patch = outboundSendTransition("approved", { sent: false, reason: "error", error: "Twilio 401" });
    expect(patch).toMatchObject({ status: "failed", failureReason: "Twilio 401" });
  });

  it("any non-approved status throws — send is refused", () => {
    for (const status of ["draft", "pending_approval", "sent", "declined", "failed", "not_configured"] as const) {
      expect(() => outboundSendTransition(status, { sent: true, providerMessageId: "SM1" })).toThrow(
        `Outbound message is ${status}`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Routers (mocked data layer)
// ---------------------------------------------------------------------------

describe("receptionist router", () => {
  it("status returns the voice status + receptionist enabled flag", async () => {
    mockedReceptionist.getEffectiveReceptionistSettings.mockResolvedValue({
      ...SETTINGS,
      businessHours: { open: "08:00", close: "17:00", days: ["Mon", "Tue", "Wed", "Thu", "Fri"] },
      emergencyKeywordList: [...SETTINGS.emergencyKeywords!],
    } as never);
    const caller = callerFor(ownerUser);
    const status = await caller.receptionist.status();
    expect(status.voice.status).toBe("not_configured");
    expect(status.enabled).toBe(true);
    expect(status.requireApprovalForAutomatedFollowUps).toBe(true);
  });

  it("settings.get returns the stored row; update is admin-only", async () => {
    mockedReceptionist.getReceptionistSettings.mockResolvedValue({
      ...SETTINGS,
      businessHours: null,
      emergencyKeywordList: [...SETTINGS.emergencyKeywords!],
    } as never);
    const caller = callerFor(ownerUser);
    expect(await caller.receptionist.settings.get()).toMatchObject({ greetingName: "HandyPro Demo Co." });
    mockedReceptionist.upsertReceptionistSettings.mockResolvedValue({
      ...SETTINGS,
      greetingName: "Renamed Co.",
      businessHours: null,
      emergencyKeywordList: [...SETTINGS.emergencyKeywords!],
    } as never);
    const updated = await caller.receptionist.settings.update({ greetingName: "Renamed Co." });
    expect(updated?.greetingName).toBe("Renamed Co.");
    expect(mockedReceptionist.upsertReceptionistSettings).toHaveBeenCalledWith(1, { greetingName: "Renamed Co." });
    await expectCode(callerFor(officeUser).receptionist.settings.update({ enabled: false }), "FORBIDDEN");
    await expectCode(callerFor(techUser).receptionist.settings.update({ enabled: false }), "FORBIDDEN");
  });

  it("calls.list passes filters through; calls.get is NOT_FOUND when missing", async () => {
    mockedReceptionist.getPhoneCalls.mockResolvedValue([CALL]);
    const caller = callerFor(ownerUser);
    const rows = await caller.receptionist.calls.list({ classification: "emergency" });
    expect(rows).toEqual([CALL]);
    expect(mockedReceptionist.getPhoneCalls).toHaveBeenCalledWith(1, { classification: "emergency" });
    mockedReceptionist.getPhoneCallById.mockResolvedValue(CALL);
    expect(await caller.receptionist.calls.get({ id: 1 })).toEqual(CALL);
    mockedReceptionist.getPhoneCallById.mockResolvedValue(null);
    await expectCode(caller.receptionist.calls.get({ id: 999 }), "NOT_FOUND");
  });

  it("callsForClient is NOT_FOUND for a missing client and for a cross-tenant client", async () => {
    mockedDb.getClientById.mockResolvedValue({ id: 1 } as never);
    mockedReceptionist.getPhoneCallsForClient.mockResolvedValue([CALL]);
    const caller = callerFor(ownerUser);
    expect(await caller.receptionist.callsForClient({ clientId: 1 })).toEqual([CALL]);
    mockedDb.getClientById.mockResolvedValue(null);
    await expectCode(caller.receptionist.callsForClient({ clientId: 999 }), "NOT_FOUND");
  });

  it("completeCall is staff-callable and NOT_FOUND when the call is missing", async () => {
    mockedReceptionist.getPhoneCallById.mockResolvedValue(CALL);
    mockedReceptionist.completeCall.mockResolvedValue({ ...CALL, completedAt: new Date() });
    const caller = callerFor(officeUser);
    const done = await caller.receptionist.completeCall({
      callId: 1,
      outcome: { durationSeconds: 120, summary: "Handled by staff." },
    });
    expect(done?.completedAt).toBeInstanceOf(Date);
    expect(mockedReceptionist.completeCall).toHaveBeenCalledWith(1, 1, {
      durationSeconds: 120,
      summary: "Handled by staff.",
    });
    mockedReceptionist.getPhoneCallById.mockResolvedValue(null);
    await expectCode(caller.receptionist.completeCall({ callId: 999 }), "NOT_FOUND");
  });

  it("createCall passes the input through and returns the created call; a bad number is BAD_REQUEST", async () => {
    mockedReceptionist.createCall.mockResolvedValue(CALL);
    const caller = callerFor(officeUser);
    const created = await caller.receptionist.createCall({
      phoneNumber: "(313) 555-0142",
      summary: "Logged by staff.",
      details: [{ fieldKey: "service_needed", fieldValue: "leak repair" }],
    });
    expect(created).toEqual(CALL);
    expect(mockedReceptionist.createCall).toHaveBeenCalledWith(1, {
      phoneNumber: "(313) 555-0142",
      summary: "Logged by staff.",
      details: [{ fieldKey: "service_needed", fieldValue: "leak repair" }],
    });
    mockedReceptionist.createCall.mockRejectedValue(new Error("Cannot log a call for unusable number: 000-0000"));
    await expectCode(caller.receptionist.createCall({ phoneNumber: "000-0000" }), "BAD_REQUEST");
  });

  it("calls.details returns the call's details; a missing or cross-tenant call is NOT_FOUND", async () => {
    mockedReceptionist.getPhoneCallById.mockResolvedValue(CALL);
    mockedReceptionist.getCallDetails.mockResolvedValue([DETAIL]);
    const caller = callerFor(ownerUser);
    expect(await caller.receptionist.calls.details({ callId: 1 })).toEqual([DETAIL]);
    expect(mockedReceptionist.getCallDetails).toHaveBeenCalledWith(1, 1);
    mockedReceptionist.getPhoneCallById.mockResolvedValue(null);
    await expectCode(caller.receptionist.calls.details({ callId: 999 }), "NOT_FOUND");
  });

  it("callerProfile returns the profile or null; identify returns the match", async () => {
    mockedReceptionist.getCallerProfileByPhone.mockResolvedValue(PROFILE);
    const caller = callerFor(ownerUser);
    expect(await caller.receptionist.callerProfile({ phoneNumber: "3135550142" })).toEqual(PROFILE);
    mockedReceptionist.getCallerProfileByPhone.mockResolvedValue(null);
    expect(await caller.receptionist.callerProfile({ phoneNumber: "3135550999" })).toBeNull();
    mockedReceptionist.identifyCaller.mockResolvedValue({ profile: PROFILE, client: { id: 1 } as never, lead: null });
    const identified = await caller.receptionist.identify({ phoneNumber: "3135550142" });
    expect(identified.profile).toEqual(PROFILE);
    expect(identified.client).toMatchObject({ id: 1 });
  });

  it("unauthenticated callers get UNAUTHORIZED", async () => {
    const caller = callerFor(null);
    await expectCode(caller.receptionist.status(), "UNAUTHORIZED");
    await expectCode(caller.receptionist.calls.list(), "UNAUTHORIZED");
  });
});

describe("followUp router", () => {
  it("list passes kind/status/channel filters through; get is NOT_FOUND when missing", async () => {
    mockedFollowUp.getOutboundMessages.mockResolvedValue([MESSAGE]);
    const caller = callerFor(ownerUser);
    const rows = await caller.followUp.list({ status: "draft" });
    expect(rows).toEqual([MESSAGE]);
    expect(mockedFollowUp.getOutboundMessages).toHaveBeenCalledWith(1, { status: "draft" });
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(MESSAGE);
    expect(await caller.followUp.get({ id: 1 })).toEqual(MESSAGE);
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(null);
    await expectCode(caller.followUp.get({ id: 999 }), "NOT_FOUND");
  });

  it("draft creates a draft and reports needsReview; a target is required", async () => {
    mockedFollowUp.draftFollowUp.mockResolvedValue({ message: MESSAGE, needsReview: false });
    const caller = callerFor(ownerUser);
    const result = await caller.followUp.draft({
      kind: "estimate_followup",
      channel: "email",
      target: { estimateId: 2, clientId: 2 },
    });
    expect(result.message).toEqual(MESSAGE);
    expect(result.needsReview).toBe(false);
    await expectCode(
      caller.followUp.draft({ kind: "estimate_followup", channel: "email", target: {} }),
      "BAD_REQUEST",
    );
  });

  it("update edits a draft or pending-approval body/subject and is admin-only", async () => {
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(MESSAGE);
    mockedFollowUp.updateOutboundMessageContent.mockResolvedValue({ ...MESSAGE, body: "Hi Angela, edited." });
    const caller = callerFor(ownerUser);
    const edited = await caller.followUp.update({ id: 1, body: "Hi Angela, edited." });
    expect(edited?.body).toBe("Hi Angela, edited.");
    expect(mockedFollowUp.updateOutboundMessageContent).toHaveBeenCalledWith(1, 1, {
      body: "Hi Angela, edited.",
      subject: undefined,
    });
    const pending = { ...MESSAGE, status: "pending_approval" as const };
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(pending);
    mockedFollowUp.updateOutboundMessageContent.mockResolvedValue({ ...pending, subject: "New subject" });
    expect((await caller.followUp.update({ id: 1, subject: "New subject" }))?.subject).toBe("New subject");
    await expectCode(callerFor(officeUser).followUp.update({ id: 1, body: "x" }), "FORBIDDEN");
    await expectCode(callerFor(techUser).followUp.update({ id: 1, body: "x" }), "FORBIDDEN");
    await expectCode(caller.followUp.update({ id: 1 }), "BAD_REQUEST");
  });

  it("update refuses approved/sent/declined/failed rows as BAD_REQUEST and missing rows as NOT_FOUND", async () => {
    const caller = callerFor(ownerUser);
    for (const status of ["approved", "sent", "declined", "failed"] as const) {
      mockedFollowUp.getOutboundMessageById.mockResolvedValue({ ...MESSAGE, status });
      mockedFollowUp.updateOutboundMessageContent.mockRejectedValue(
        new Error(`Outbound message 1 is ${status} — only drafts or pending approvals can be edited`),
      );
      await expectCode(caller.followUp.update({ id: 1, body: "Too late." }), "BAD_REQUEST");
    }
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(null);
    await expectCode(caller.followUp.update({ id: 999, body: "x" }), "NOT_FOUND");
  });

  it("approve / decline / send are admin-only; missing rows are NOT_FOUND", async () => {
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(MESSAGE);
    mockedFollowUp.approveOutboundMessage.mockResolvedValue({ ...MESSAGE, status: "approved" });
    mockedFollowUp.declineOutboundMessage.mockResolvedValue({ ...MESSAGE, status: "declined" });
    mockedFollowUp.sendOutboundMessage.mockResolvedValue({ sent: false, reason: "not_configured" });
    const caller = callerFor(ownerUser);
    expect((await caller.followUp.approve({ id: 1 }))?.status).toBe("approved");
    expect(mockedFollowUp.approveOutboundMessage).toHaveBeenCalledWith(1, 1, 1);
    expect((await caller.followUp.decline({ id: 1 }))?.status).toBe("declined");
    expect(await caller.followUp.send({ id: 1 })).toEqual({ sent: false, reason: "not_configured" });
    const office = callerFor(officeUser);
    await expectCode(office.followUp.approve({ id: 1 }), "FORBIDDEN");
    await expectCode(office.followUp.decline({ id: 1 }), "FORBIDDEN");
    await expectCode(office.followUp.send({ id: 1 }), "FORBIDDEN");
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(null);
    await expectCode(caller.followUp.approve({ id: 999 }), "NOT_FOUND");
    await expectCode(caller.followUp.send({ id: 999 }), "NOT_FOUND");
  });

  it("send on a non-approved row surfaces the gate as BAD_REQUEST", async () => {
    mockedFollowUp.getOutboundMessageById.mockResolvedValue(MESSAGE);
    mockedFollowUp.sendOutboundMessage.mockRejectedValue(new Error("Outbound message 1 is draft — only approved messages can be sent"));
    const caller = callerFor(ownerUser);
    await expectCode(caller.followUp.send({ id: 1 }), "BAD_REQUEST");
  });

  it("pendingCount returns the awaiting-approval count", async () => {
    mockedFollowUp.countPendingOutboundMessages.mockResolvedValue(1);
    const caller = callerFor(ownerUser);
    expect(await caller.followUp.pendingCount()).toBe(1);
    expect(mockedFollowUp.countPendingOutboundMessages).toHaveBeenCalledWith(1);
  });

  it("cross-tenant reads are NOT_FOUND (b2 owner asking for a b1 row)", async () => {
    // The mocked getter returns null for business 2 — the router maps it to NOT_FOUND.
    mockedFollowUp.getOutboundMessageById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? MESSAGE : null,
    );
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.followUp.get({ id: 1 }), "NOT_FOUND");
    await expectCode(b2.followUp.approve({ id: 1 }), "NOT_FOUND");
  });
});
