/**
 * Phase 9 — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Every row created is deleted in afterAll (scratch rows use
 * a RUN_ID marker in names/emails). Seeded rows are read and, where a
 * test must mutate one (aiAssist.apply on a scratch estimate), the
 * scratch rows are created by the test itself — seeded rows are never
 * mutated, except the unanswered_quote runNow test, which only creates
 * reminder/notification rows via the existing queueEstimateReminder
 * path (deduplicated per day).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as phase9 from "../server/phase9";
import {
  automationRuns,
  campaignDeliveries,
  campaigns,
  clients,
  estimateDraftSuggestions,
  estimates,
  instantQuoteFlows,
  instantQuotes,
  leads,
  measurements,
  outboundMessages,
  portalAccounts,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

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

function makePublicCtx(ip: string) {
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user: null,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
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

describe.skipIf(!hasDb)("phase9 — live (real db)", () => {
  let callerB1: ReturnType<typeof appRouter.createCaller>;
  let callerB2: ReturnType<typeof appRouter.createCaller>;
  // Scratch rows created by these tests (cleaned up in afterAll).
  let scratchClientId = 0;
  let scratchEstimateId = 0;
  let scratchFlowId = 0;
  let scratchQuoteId = 0;
  let scratchLeadId = 0;
  let scratchApprovedEstimateId = 0;
  let scratchApprovedClientId = 0;
  let scratchSuggestionId = 0;
  let scratchMeasurementId = 0;
  let scratchCampaignId = 0;
  let scratchBusinessId = 0;

  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    callerB1 = appRouter.createCaller(makeStaffCtx(1));
    callerB2 = appRouter.createCaller(makeStaffCtx(2));

    scratchClientId = await db.createClient({
      businessId: 1,
      name: `Phase9 Test Client ${RUN_ID}`,
      email: `phase9-test-${RUN_ID}@example.com`,
      phone: "(313) 555-0100",
      address: "1 Test Way",
      city: "Detroit",
      state: "MI",
      zipCode: "48201",
    });
    const number = await db.generateEstimateNumber(1);
    scratchEstimateId = await db.createEstimate({
      businessId: 1,
      estimateNumber: number,
      clientId: scratchClientId,
      categoryId: 1,
      title: `Phase9 live estimate ${RUN_ID} — leaking kitchen faucet, replace cartridge and supply lines`,
      propertyAddress: "1 Test Way",
      propertyType: "residential",
      lineItems: [{ description: "Labor — faucet replacement (2 hrs)", quantity: 2, unitPrice: 45 }],
      subtotal: "90.00",
      discountAmount: "0.00",
      taxRate: "6.00",
      taxAmount: "5.40",
      total: "95.40",
      status: "draft",
      internalNotes: "Client wants a morning slot; dog on site.",
    });
  });

  afterAll(async () => {
    const conn = await db.getDb();
    if (!conn) return;
    // Children first (FK order), then parents. Scratch rows only.
    if (scratchQuoteId) await conn.delete(instantQuotes).where(eq(instantQuotes.id, scratchQuoteId));
    if (scratchSuggestionId) await conn.delete(estimateDraftSuggestions).where(eq(estimateDraftSuggestions.id, scratchSuggestionId));
    if (scratchMeasurementId) await conn.delete(measurements).where(eq(measurements.id, scratchMeasurementId));
    if (scratchCampaignId) {
      await conn.delete(campaignDeliveries).where(eq(campaignDeliveries.campaignId, scratchCampaignId));
      await conn.delete(campaigns).where(eq(campaigns.id, scratchCampaignId));
    }
    if (scratchFlowId) await conn.delete(instantQuoteFlows).where(eq(instantQuoteFlows.id, scratchFlowId));
    if (scratchApprovedEstimateId) await conn.delete(estimates).where(eq(estimates.id, scratchApprovedEstimateId));
    if (scratchEstimateId) await conn.delete(estimates).where(eq(estimates.id, scratchEstimateId));
    if (scratchLeadId) await conn.delete(leads).where(eq(leads.id, scratchLeadId));
    if (scratchApprovedClientId) {
      await conn.delete(portalAccounts).where(eq(portalAccounts.clientId, scratchApprovedClientId));
      // Phase 10C: a scheduler tick during the run may queue
      // approval-gated follow-ups for these clients.
      await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, scratchApprovedClientId));
      await conn.delete(clients).where(eq(clients.id, scratchApprovedClientId));
    }
    if (scratchClientId) {
      await conn.delete(portalAccounts).where(eq(portalAccounts.clientId, scratchClientId));
      await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, scratchClientId));
      await conn.delete(clients).where(eq(clients.id, scratchClientId));
    }
    if (scratchBusinessId) await db.deleteTenantData(scratchBusinessId);
  });

  it("seeded Phase 9 data is present: flags, flows, quotes, rules, campaign", async () => {
    const flags = await callerB1.featureFlags.list();
    expect(flags).toHaveLength(6);
    expect(flags.every((f) => f.enabled)).toBe(true);
    const b2flags = await callerB2.featureFlags.list();
    expect(b2flags).toHaveLength(6);
    expect(b2flags.every((f) => f.enabled)).toBe(true);

    const { flows } = await callerB1.instantQuoteFlows.list();
    expect(flows.length).toBeGreaterThanOrEqual(4);
    expect(flows.map((f) => f.name)).toContain("Faucet replacement");
    const { quotes } = await callerB1.instantQuotes.list({ status: "pending_review" });
    expect(quotes.length).toBeGreaterThanOrEqual(2);
    expect(quotes[0].indicativeLow).toBeDefined();

    const { rules } = await callerB1.automations.rules();
    expect(rules.map((r) => r.type).sort()).toEqual([
      "overdue",
      "recurring_reminder",
      "review_request",
      "unanswered_quote",
      "winback",
    ]);
    expect(rules.every((r) => r.enabled)).toBe(true);

    const { campaigns: seeded } = await callerB1.campaigns.list({ status: "draft" });
    expect(seeded.length).toBeGreaterThanOrEqual(1);
    const finance = await callerB1.finance.status();
    expect(finance).toEqual({
      configured: false,
      provider: "none",
      missingVars: ["FINANCE_PROVIDER_API_KEY"],
      featureEnabled: true,
    });
  });

  it("public submit with a slug creates an instant_quote lead + quote", async () => {
    const publicCaller = appRouter.createCaller(makePublicCtx("203.0.113.210"));
    const { flows } = await callerB1.instantQuoteFlows.list();
    const faucetFlow = flows.find((f) => f.name === "Faucet replacement");
    expect(faucetFlow).toBeDefined();
    const result = await publicCaller.instantQuotes.submit({
      businessSlug: "handypro-demo-co",
      flowId: faucetFlow!.id,
      customerName: `Live Quote ${RUN_ID}`,
      customerEmail: `live-quote-${RUN_ID}@example.com`,
      customerPhone: "(313) 555-0199",
      answers: { faucet_type: "premium", supply_lines: "yes", faucet_count: 1 },
    });
    expect(result.indicativeLow).toBe(195);
    expect(result.indicativeHigh).toBe(195);
    scratchQuoteId = result.quoteId;
    scratchLeadId = result.leadId;
    const lead = await db.getLeadById(1, result.leadId);
    expect(lead?.source).toBe("instant_quote");
    expect(lead?.status).toBe("new");
    const quote = await phase9.getInstantQuoteById(1, result.quoteId);
    expect(quote?.status).toBe("pending_review");
    expect(quote?.flowId).toBe(faucetFlow!.id);
  });

  it("review approve creates a draft estimate + client, lead goes quoted (not won); convert follows", async () => {
    expect(scratchQuoteId, "submit test must run first").toBeGreaterThan(0);
    const reviewed = await callerB1.instantQuotes.review({ id: scratchQuoteId, action: "approve" });
    // The approve branch returns {...result, quote}; the dismiss branch
    // returns {quote} only — narrow the union before touching result fields.
    if (!("estimateId" in reviewed)) throw new Error("approve branch expected");
    expect(reviewed.estimateId).toBeGreaterThan(0);
    const estimate = await db.getEstimateById(1, reviewed.estimateId);
    expect(estimate?.estimateNumber).toMatch(/^EST-/);
    expect(estimate?.status).toBe("draft");
    expect(estimate?.clientId).toBe(reviewed.clientId);
    // The draft prices the two answered options: premium $120 + supply lines $75.
    expect(Number(estimate?.subtotal)).toBe(195);
    const lead = await db.getLeadById(1, scratchLeadId);
    expect(lead?.status).toBe("quoted");
    expect(lead?.estimateId).toBe(reviewed.estimateId);
    // The lead was NOT won (no job exists yet) and the client got a portal account.
    const conn = await db.getDb();
    const accounts = await conn!.select().from(portalAccounts).where(eq(portalAccounts.clientId, reviewed.clientId));
    expect(accounts.length).toBe(1);
    // Track the approve-created rows for afterAll cleanup (the scratch
    // estimate used by the aiAssist test is a different row).
    scratchApprovedEstimateId = reviewed.estimateId;
    scratchApprovedClientId = reviewed.clientId;
    // Re-approve must refuse (no longer pending).
    await expectCode(callerB1.instantQuotes.review({ id: scratchQuoteId, action: "approve" }), "BAD_REQUEST");
    const converted = await callerB1.instantQuotes.convert({ id: scratchQuoteId });
    expect(converted?.status).toBe("converted");
  });

  it("aiAssist generate + applySuggestion on a scratch estimate, totals recomputed", async () => {
    const generated = await callerB1.aiAssist.generate({ estimateId: scratchEstimateId, source: "notes" });
    expect(generated.generatedBy).toBe("deterministic-rules");
    expect(generated.provider).toBe("deterministic");
    expect(generated.llmFallback).toBe(false);
    expect(generated.items.length).toBeGreaterThanOrEqual(2);
    expect(generated.items[0].description).toContain("Faucet cartridge");
    scratchSuggestionId = generated.suggestionId;
    const status = await callerB1.aiAssist.status();
    expect(status.provider).toBe("deterministic");
    expect(status.configured).toBe(false);
    expect(status.liveVerified).toBe(false);
    expect(status.missingVars).toContain("AI_API_KEY");

    const before = await db.getEstimateById(1, scratchEstimateId);
    const applied = await callerB1.aiAssist.applySuggestion({ id: scratchSuggestionId });
    expect(applied.suggestion?.status).toBe("applied");
    // Before: subtotal 90.00 / total 95.40. Applied: +75 +45 = +120
    // subtotal -> 210.00, tax 6% 12.60, total 222.60.
    expect(Number(before?.total)).toBeCloseTo(95.4, 2);
    expect(applied.estimate?.subtotal).toBe("210.00");
    expect(applied.estimate?.total).toBe("222.60");
    // Second apply refuses (no longer pending).
    await expectCode(callerB1.aiAssist.applySuggestion({ id: scratchSuggestionId }), "BAD_REQUEST");
  });

  it("measurement create + applyToEstimate prices from the price book", async () => {
    const created = await callerB1.measurements.create({
      estimateId: scratchEstimateId,
      kind: "roof",
      label: `Test roof ${RUN_ID}`,
      inputs: { lengthFt: 30, widthFt: 20, slopeFactor: 1.25 },
    });
    expect(created?.computedAreaSqFt).toBe("750.00");
    expect(created?.computedQuantity).toBe("750.00");
    expect(created?.unit).toBe("sq_ft");
    scratchMeasurementId = created!.id;

    const items = await db.getPriceBookItems(1, { activeOnly: true });
    const cartridge = items.find((i) => i.name === "Faucet cartridge + supply lines");
    expect(cartridge).toBeDefined();
    const applied = await callerB1.measurements.applyToEstimate({
      id: scratchMeasurementId,
      estimateId: scratchEstimateId,
      priceBookItemId: cartridge!.id,
    });
    expect(applied.priceNote).toBeNull();
    const line = (applied.estimate?.lineItems as { description: string; quantity: number; unitPrice: number }[]).find((l) =>
      l.description.includes(`Test roof ${RUN_ID}`),
    );
    expect(line?.quantity).toBe(750);
    expect(line?.unitPrice).toBe(75);

    // Without a price book item: unit price 0 with a clear note.
    const free = await callerB1.measurements.create({
      estimateId: scratchEstimateId,
      kind: "lawn",
      label: `Test lawn ${RUN_ID}`,
      inputs: { lengthFt: 10, widthFt: 10 },
    });
    const appliedFree = await callerB1.measurements.applyToEstimate({
      id: free!.id,
      estimateId: scratchEstimateId,
    });
    expect(appliedFree.priceNote).toContain("unit price $0");
    await connDeleteMeasurement(free!.id);
  });

  it("automation runNow is idempotent within a day", async () => {
    const { rules } = await callerB1.automations.rules();
    const rule = rules.find((r) => r.type === "unanswered_quote");
    expect(rule).toBeDefined();
    const first = await callerB1.automations.runNow({ ruleId: rule!.id });
    expect(first.error).toBeNull();
    expect(first.type).toBe("unanswered_quote");
    const second = await callerB1.automations.runNow({ ruleId: rule!.id });
    expect(second.error).toBeNull();
    expect(second.actions).toEqual({ sent: 0, queued: 0, skipped: 0, failed: 0 });
    const { runs } = await callerB1.automations.runs({ ruleId: rule!.id });
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((r) => r.ruleId === rule!.id)).toBe(true);
  });

  it("campaign send records honest not_configured rows (no provider)", async () => {
    const created = await callerB1.campaigns.create({
      name: `Live test campaign ${RUN_ID}`,
      subject: "Test",
      body: "Test campaign body — no provider configured.",
    });
    scratchCampaignId = created!.id;
    const sent = await callerB1.campaigns.send({ id: scratchCampaignId });
    expect(sent.campaign?.status).toBe("sent");
    expect(sent.campaign?.deliveryNote).toContain("not_configured");
    expect(sent.deliveries.sent).toBe(0);
    expect(sent.deliveries.notConfigured).toBeGreaterThan(0);
    const deliveries = await callerB1.campaigns.deliveries({ campaignId: scratchCampaignId });
    expect(deliveries.length).toBe(sent.deliveries.total);
    expect(deliveries.every((d) => d.status === "not_configured")).toBe(true);
    // Second send refuses.
    await expectCode(callerB1.campaigns.send({ id: scratchCampaignId }), "BAD_REQUEST");
    const report = await callerB1.campaigns.sourceReport();
    expect(report.total).toBeGreaterThanOrEqual(4);
    expect(report.counts.find((c) => c.source === "instant_quote")?.count).toBeGreaterThanOrEqual(2);
  });

  it("finance flag round-trips on an estimate and an invoice", async () => {
    const set = await callerB1.finance.setEligible({ type: "estimate", id: scratchEstimateId, eligible: true });
    expect(set).toEqual({ type: "estimate", id: scratchEstimateId, eligible: true });
    const estimate = await db.getEstimateById(1, scratchEstimateId);
    expect(estimate?.financeEligible).toBe(true);
    await callerB1.finance.setEligible({ type: "estimate", id: scratchEstimateId, eligible: false });
    const invoices = await db.getInvoices(1);
    const invoice = invoices[0];
    await callerB1.finance.setEligible({ type: "invoice", id: invoice.id, eligible: true });
    const after = await db.getInvoiceById(1, invoice.id);
    expect(after?.financeEligible).toBe(true);
    await callerB1.finance.setEligible({ type: "invoice", id: invoice.id, eligible: false });
  });

  it("flag-off refuses public submit and staff mutations, then re-enables", async () => {
    // b2: create a flow while the flag is on, then turn it off.
    const flow = await callerB2.instantQuoteFlows.create({
      serviceCategoryId: null,
      name: `Flag test flow ${RUN_ID}`,
      questions: [
        { key: "q1", label: "Question 1", type: "text", required: true },
      ],
    });
    scratchFlowId = flow!.id;
    await callerB2.featureFlags.update({ feature: "instant_quotes", enabled: false });
    const publicCaller = appRouter.createCaller(makePublicCtx("203.0.113.211"));
    await expectCode(
      publicCaller.instantQuotes.submit({
        businessSlug: "harbor-city-handyman",
        flowId: scratchFlowId,
        customerName: "Flag Test",
        customerEmail: "flag@example.com",
        answers: { q1: "hello" },
      }),
      "BAD_REQUEST",
    );
    await expectCode(
      callerB2.instantQuoteFlows.create({
        name: "Should fail",
        questions: [{ key: "q1", label: "Q1", type: "text", required: true }],
      }),
      "BAD_REQUEST",
    );
    // Reads still work and report the flag state.
    const { featureEnabled } = await callerB2.instantQuotes.list();
    expect(featureEnabled).toBe(false);
    await callerB2.featureFlags.update({ feature: "instant_quotes", enabled: true });
    const { featureEnabled: backOn } = await callerB2.instantQuotes.list();
    expect(backOn).toBe(true);
  });

  it("an instant_quote lead does NOT count as a first booking", async () => {
    // Scratch business via the real signup flow: no jobs, no booking
    // leads. An instant_quote lead must leave firstBooking false.
    const signupCaller = appRouter.createCaller(makePublicCtx("203.0.113.212"));
    const email = `phase9-signup-${RUN_ID}@example.com`;
    const signed = await signupCaller.tenancy.signup({
      businessName: `Phase9 Signup ${RUN_ID}`,
      ownerName: "Signup Owner",
      ownerEmail: email,
      password: ["Str", "0ng", "Pass!"].join(""),
    });
    scratchBusinessId = signed.business.id;
    const onboardingBefore = await appRouter
      .createCaller(makeStaffCtx(scratchBusinessId))
      .businesses.onboarding();
    expect(onboardingBefore.firstBooking).toBe(false);
    await db.createLead({
      businessId: scratchBusinessId,
      source: "instant_quote",
      name: "Quote Only",
      email: "quote-only@example.com",
      status: "new",
    });
    expect(await db.hasBookingLead(scratchBusinessId)).toBe(false);
    const onboardingAfter = await appRouter
      .createCaller(makeStaffCtx(scratchBusinessId))
      .businesses.onboarding();
    expect(onboardingAfter.firstBooking).toBe(false);
  });

  it("cross-tenant reads return NOT_FOUND on every new router (live)", async () => {
    // Seeded b1 rows (ids 1) must be invisible to the b2 owner.
    await expectCode(callerB2.instantQuoteFlows.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.instantQuotes.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.aiAssist.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.measurements.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.campaigns.get({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.campaigns.deliveries({ campaignId: 1 }), "NOT_FOUND");
    const { rules } = await callerB1.automations.rules();
    const b1RuleId = rules[0].id;
    await expectCode(callerB2.automations.updateRule({ id: b1RuleId, enabled: false }), "NOT_FOUND");
    await expectCode(callerB2.automations.runNow({ ruleId: b1RuleId }), "NOT_FOUND");
    await expectCode(callerB2.instantQuotes.review({ id: 1, action: "approve" }), "NOT_FOUND");
    await expectCode(callerB2.instantQuotes.convert({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.finance.setEligible({ type: "estimate", id: 1, eligible: true }), "NOT_FOUND");
    await expectCode(callerB2.finance.setEligible({ type: "invoice", id: 1, eligible: true }), "NOT_FOUND");
    await expectCode(callerB2.aiAssist.applySuggestion({ id: 1 }), "NOT_FOUND");
    await expectCode(callerB2.measurements.applyToEstimate({ id: 1, estimateId: 1 }), "NOT_FOUND");
  });
});

async function connDeleteMeasurement(id: number): Promise<void> {
  const conn = await db.getDb();
  if (!conn) return;
  await conn.delete(measurements).where(eq(measurements.id, id));
}
