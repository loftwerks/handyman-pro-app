/**
 * Phase 9 — backend (MOCKED db).
 *
 * Covers the Phase 9 routers in server/phase9Router.ts against an
 * in-memory mock of the db / phase9 / delivery / automations modules,
 * plus the pure modules (instant-quote pricing, deterministic
 * generator, measurement math, LLM adapter with mocked fetch) with no
 * mocks at all. The live proofs (real db + real routers) are in
 * tests/phase9-backend-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as phase9 from "../server/phase9";
import { sendClientMessage } from "../server/integrations/delivery";
import { runAutomationRule } from "../server/automations";
import {
  __resetInstantQuoteRateLimits,
  aiAssistRouter,
  automationsRouter,
  campaignsRouter,
  featureFlagsRouter,
  financeRouter,
  instantQuoteFlowsRouter,
  instantQuotesRouter,
  measurementsRouter,
} from "../server/phase9Router";
import { computeIndicativeRange, validateInstantQuoteAnswers } from "../server/instantQuotes";
import { generateDeterministicSuggestions, generateLlmSuggestions, getAiAssistStatus } from "../server/aiAssist";
import { computeMeasurement } from "../server/measurements";
import type { PriceBookItem } from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    getBusinessBySlug: fn(),
    getBusinessById: fn(),
    isBusinessUsable: fn(),
    getServiceCategories: fn(),
    getPriceBookItemById: fn(),
    getPriceBookItems: fn(),
    getClientById: fn(),
    getClients: fn(),
    getClientTags: fn(),
    createLead: fn(),
    getEstimateById: fn(),
    updateEstimate: fn(),
    getServiceRequestById: fn(),
    getInvoiceById: fn(),
    getLeadById: fn(),
  };
});

vi.mock("../server/phase9", () => {
  const fn = () => vi.fn();
  return {
    getFeatureFlags: fn(),
    isFeatureEnabled: fn(),
    upsertFeatureFlag: fn(),
    getInstantQuoteFlowById: fn(),
    getInstantQuoteFlows: fn(),
    createInstantQuoteFlow: fn(),
    updateInstantQuoteFlow: fn(),
    deleteInstantQuoteFlow: fn(),
    getInstantQuotes: fn(),
    getInstantQuoteById: fn(),
    createInstantQuote: fn(),
    updateInstantQuote: fn(),
    approveInstantQuote: fn(),
    getDraftSuggestions: fn(),
    getDraftSuggestionById: fn(),
    createDraftSuggestion: fn(),
    updateDraftSuggestion: fn(),
    getMeasurements: fn(),
    getMeasurementById: fn(),
    createMeasurement: fn(),
    getAutomationRules: fn(),
    getAutomationRuleById: fn(),
    updateAutomationRule: fn(),
    getAutomationRuns: fn(),
    getCampaigns: fn(),
    getCampaignById: fn(),
    createCampaign: fn(),
    updateCampaign: fn(),
    createCampaignDelivery: fn(),
    getCampaignDeliveries: fn(),
    getClientsByTagId: fn(),
    getLeadSourceCounts: fn(),
    setEstimateFinanceEligible: fn(),
    setInvoiceFinanceEligible: fn(),
  };
});

vi.mock("../server/integrations/delivery", () => ({
  sendClientMessage: vi.fn(),
}));

vi.mock("../server/automations", () => ({
  runAutomationRule: vi.fn(),
}));

const mockedDb = vi.mocked(db);
const mockedPhase9 = vi.mocked(phase9);
const mockedSendClientMessage = vi.mocked(sendClientMessage);
const mockedRunAutomationRule = vi.mocked(runAutomationRule);

// The three routers under one caller, like the real appRouter mount.
const phase9AppRouter = router({
  featureFlags: featureFlagsRouter,
  instantQuoteFlows: instantQuoteFlowsRouter,
  instantQuotes: instantQuotesRouter,
  aiAssist: aiAssistRouter,
  measurements: measurementsRouter,
  automations: automationsRouter,
  campaigns: campaignsRouter,
  finance: financeRouter,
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

function makeCtx(user: UserRow | null, ip = "203.0.113.1") {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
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

const FAUCET_FLOW = {
  id: 10,
  businessId: 1,
  serviceCategoryId: 1,
  name: "Faucet replacement",
  active: true,
  questions: [
    {
      key: "faucet_type",
      label: "What kind of faucet?",
      type: "choice",
      required: true,
      options: [
        { value: "standard", label: "Standard faucet", priceDelta: 0 },
        { value: "premium", label: "Premium brushed-nickel faucet", priceDelta: 120 },
      ],
    },
    {
      key: "supply_lines",
      label: "Replace the supply lines too?",
      type: "choice",
      required: true,
      options: [
        { value: "yes", label: "Yes — replace supply lines", priceBookItemId: 4 },
        { value: "no", label: "No — keep existing supply lines", priceDelta: 0 },
      ],
    },
    { key: "faucet_count", label: "How many faucets?", type: "number", required: true },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetInstantQuoteRateLimits();
  delete process.env.AI_API_KEY;
  delete process.env.AI_MODEL;
  delete process.env.AI_BASE_URL;
  mockedDb.getBusinessById.mockImplementation(async (id: number) => ({
    id,
    name: id === 1 ? "HandyPro Demo Co." : "Harbor City Handyman",
    slug: id === 1 ? "handypro-demo-co" : "harbor-city-handyman",
    timezone: "America/New_York",
    plan: "pro",
    status: "active",
    trialEndsAt: null,
    graceEndsAt: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    stripePriceId: null,
    logo: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as never);
  mockedDb.isBusinessUsable.mockReturnValue(true);
  mockedPhase9.isFeatureEnabled.mockResolvedValue(true);
});

describe("instant-quote pricing math (pure)", () => {
  const lookup = (id: number) => {
    if (id === 4) return { unitPrice: 75, active: true };
    return null;
  };

  it("prices chosen options from the price book and deltas", () => {
    const range = computeIndicativeRange(
      FAUCET_FLOW.questions as never,
      { faucet_type: "premium", supply_lines: "yes", faucet_count: 2 },
      lookup,
    );
    expect(range).toEqual({ low: 195, high: 195, notes: [] });
  });

  it("falls back to priceDelta (or 0) when the item is missing, and notes it", () => {
    const range = computeIndicativeRange(
      FAUCET_FLOW.questions as never,
      { faucet_type: "standard", supply_lines: "yes", faucet_count: 1 },
      () => null, // every item missing
    );
    expect(range.low).toBe(0);
    expect(range.high).toBe(0);
    expect(range.notes.length).toBe(1);
    expect(range.notes[0]).toContain("not found");
  });

  it("falls back to priceDelta when the item is inactive, and notes it", () => {
    const range = computeIndicativeRange(
      [
        {
          key: "opt",
          label: "Option",
          type: "choice",
          required: true,
          options: [{ value: "a", label: "A", priceDelta: 30, priceBookItemId: 9 }],
        },
      ] as never,
      { opt: "a" },
      () => ({ unitPrice: 999, active: false }),
    );
    expect(range.low).toBe(30);
    expect(range.notes[0]).toContain("inactive");
  });

  it("ranges up to the most expensive option for unanswered optional questions", () => {
    const range = computeIndicativeRange(
      [
        {
          key: "req",
          label: "Required",
          type: "choice",
          required: true,
          options: [{ value: "a", label: "A", priceDelta: 100 }],
        },
        {
          key: "opt",
          label: "Optional",
          type: "choice",
          required: false,
          options: [
            { value: "none", label: "None", priceDelta: 0 },
            { value: "extra", label: "Extra", priceDelta: 60 },
          ],
        },
      ] as never,
      { req: "a" },
      () => null,
    );
    expect(range.low).toBe(100);
    expect(range.high).toBe(160);
  });

  it("validates required answers and unknown choice values", () => {
    expect(
      validateInstantQuoteAnswers(FAUCET_FLOW.questions as never, { faucet_type: "premium" }),
    ).toEqual(['"Replace the supply lines too?" is required', '"How many faucets?" is required']);
    expect(
      validateInstantQuoteAnswers(FAUCET_FLOW.questions as never, {
        faucet_type: "gold",
        supply_lines: "yes",
        faucet_count: 1,
      }),
    ).toEqual(['"What kind of faucet?" must be one of: standard, premium']);
    expect(
      validateInstantQuoteAnswers(FAUCET_FLOW.questions as never, {
        faucet_type: "standard",
        supply_lines: "no",
        faucet_count: 1,
      }),
    ).toEqual([]);
  });
});

describe("deterministic generator (pure)", () => {
  const catalogue = [
    { id: 1, businessId: 1, type: "service", name: "Faucet repair labour", description: "Billable labour for faucet repair", unit: "hour", unitPrice: "45.00", labourRate: "65.00", markupPercent: null, category: "Plumbing", active: true, createdAt: new Date(), updatedAt: new Date() },
    { id: 4, businessId: 1, type: "material", name: "Faucet cartridge + supply lines", description: "Cartridge and supply lines for a standard kitchen faucet", unit: "each", unitPrice: "75.00", labourRate: null, markupPercent: "25", category: "Plumbing", active: true, createdAt: new Date(), updatedAt: new Date() },
    { id: 5, businessId: 1, type: "material", name: "50-gal water heater", description: "50-gallon electric water heater", unit: "each", unitPrice: "720.00", labourRate: null, markupPercent: "15", category: "Plumbing", active: true, createdAt: new Date(), updatedAt: new Date() },
    { id: 9, businessId: 1, type: "material", name: "52-inch ceiling fan + fan-rated box", description: "52-inch ceiling fan with remote", unit: "each", unitPrice: "120.00", labourRate: null, markupPercent: "20", category: "Electrical", active: true, createdAt: new Date(), updatedAt: new Date() },
  ] satisfies PriceBookItem[];

  it("matches faucet wording to faucet items, priced from the current price book", () => {
    const items = generateDeterministicSuggestions(
      "Replace kitchen faucet and supply lines. Faucet cartridge is leaking.",
      catalogue,
      "Plumbing",
    );
    expect(items.map((i) => i.description)).toEqual([
      "Faucet cartridge + supply lines",
      "Faucet repair labour",
    ]);
    expect(items[0]).toEqual({ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75, priceBookItemId: 4 });
  });

  it("does not suggest a water heater for a faucet job (category alone is not a match)", () => {
    const items = generateDeterministicSuggestions("Fix the leaking kitchen faucet.", catalogue, "Plumbing");
    expect(items.some((i) => i.description.includes("water heater"))).toBe(false);
  });

  it("maps synonyms (tap/leak) and skips inactive items", () => {
    const withInactive = catalogue.map((c) =>
      c.id === 4 ? { ...c, active: false } : c,
    );
    const items = generateDeterministicSuggestions("The kitchen tap drips constantly.", withInactive, "Plumbing");
    expect(items.map((i) => i.description)).toEqual(["Faucet repair labour"]);
  });

  it("returns nothing for empty text", () => {
    expect(generateDeterministicSuggestions("", catalogue, "Plumbing")).toEqual([]);
  });
});

describe("measurement math (pure)", () => {
  it("computes rectangle area and fence perimeter", () => {
    expect(computeMeasurement("lawn", { lengthFt: 40, widthFt: 25 })).toEqual({
      computedAreaSqFt: 1000,
      computedQuantity: 1000,
      unit: "sq_ft",
    });
    expect(computeMeasurement("fence", { lengthFt: 24, widthFt: 16 })).toEqual({
      computedAreaSqFt: null,
      computedQuantity: 80,
      unit: "linear_ft",
    });
    expect(computeMeasurement("fence", { perimeterFt: 60.5 })).toEqual({
      computedAreaSqFt: null,
      computedQuantity: 60.5,
      unit: "linear_ft",
    });
  });

  it("applies the slope factor to roof area", () => {
    expect(computeMeasurement("roof", { lengthFt: 30, widthFt: 20, slopeFactor: 1.25 })).toEqual({
      computedAreaSqFt: 750,
      computedQuantity: 750,
      unit: "sq_ft",
    });
    expect(computeMeasurement("roof", { lengthFt: 30, widthFt: 20 })).toEqual({
      computedAreaSqFt: 600,
      computedQuantity: 600,
      unit: "sq_ft",
    });
  });

  it("rounds to 2 decimals and rejects non-positive inputs", () => {
    expect(computeMeasurement("lawn", { lengthFt: 10.005, widthFt: 3 })).toEqual({
      computedAreaSqFt: 30.02,
      computedQuantity: 30.02,
      unit: "sq_ft",
    });
    expect(() => computeMeasurement("lawn", { lengthFt: 0, widthFt: 3 })).toThrow("lengthFt must be a number greater than 0");
    expect(() => computeMeasurement("lawn", { lengthFt: -5, widthFt: 3 })).toThrow();
    expect(() => computeMeasurement("roof", { lengthFt: 10, widthFt: 10, slopeFactor: 0.9 })).toThrow("slopeFactor must be a number >= 1");
    expect(() => computeMeasurement("roof", { lengthFt: 10 })).toThrow("roof measurement needs lengthFt and widthFt");
    expect(() => computeMeasurement("fence", {})).toThrow("fence measurement needs");
  });
});

describe("AI assist status + LLM adapter (mocked fetch)", () => {
  it("reports not_configured without a key and configured with one", () => {
    expect(getAiAssistStatus({})).toEqual({
      provider: "deterministic",
      configured: false,
      liveVerified: false,
      missingVars: ["AI_API_KEY"],
      model: null,
    });
    expect(getAiAssistStatus({ AI_API_KEY: "sk-test", AI_MODEL: "gpt-4o" })).toEqual({
      provider: "llm",
      configured: true,
      liveVerified: false,
      missingVars: [],
      model: "gpt-4o",
    });
  });

  it("calls the provider with fetch and parses the JSON array", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const fetchImpl = (async (url: string, init: Record<string, unknown>) => {
      calls.push([url, init]);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '[{"description":"Faucet cartridge","quantity":1,"unitPrice":75,"priceBookItemId":4}]' } }],
        }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;
    const items = await generateLlmSuggestions("leaking faucet", [], {
      fetchImpl,
      env: { AI_API_KEY: "sk-test" },
    });
    expect(items).toEqual([{ description: "Faucet cartridge", quantity: 1, unitPrice: 75, priceBookItemId: 4 }]);
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0];
    expect(url).toContain("chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(["Bearer ", "sk-test"].join(""));
  });

  it("throws on a provider error so the caller falls back to deterministic", async () => {
    const fetchImpl = (async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
      text: async () => "invalid key",
    })) as unknown as typeof fetch;
    await expect(
      generateLlmSuggestions("leaking faucet", [], { fetchImpl, env: { AI_API_KEY: "sk-bad" } }),
    ).rejects.toThrow("401");
  });

  it("throws without a key", async () => {
    await expect(generateLlmSuggestions("x", [], { env: {} })).rejects.toThrow("not configured");
  });
});

describe("featureFlags router (mocked)", () => {
  it("lists all six flags and updates one", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getFeatureFlags.mockResolvedValue([
      { feature: "instant_quotes", enabled: true },
      { feature: "ai_assist", enabled: true },
      { feature: "measurements", enabled: true },
      { feature: "automations", enabled: true },
      { feature: "campaigns", enabled: true },
      { feature: "financing", enabled: true },
    ] as never);
    const flags = await caller.featureFlags.list();
    expect(flags).toHaveLength(6);
    expect(mockedPhase9.getFeatureFlags).toHaveBeenCalledWith(1);

    mockedPhase9.getFeatureFlags.mockResolvedValue([
      { feature: "instant_quotes", enabled: false },
    ] as never);
    await caller.featureFlags.update({ feature: "instant_quotes", enabled: false });
    expect(mockedPhase9.upsertFeatureFlag).toHaveBeenCalledWith({
      businessId: 1,
      feature: "instant_quotes",
      enabled: false,
    });
  });

  it("refuses update for non-admin staff", async () => {
    const { ctx } = makeCtx(officeUser);
    const caller = phase9AppRouter.createCaller(ctx);
    await expectCode(caller.featureFlags.update({ feature: "campaigns", enabled: false }), "FORBIDDEN");
  });
});

describe("instantQuotes.submit (mocked)", () => {
  const submitInput = {
    businessSlug: "handypro-demo-co",
    flowId: 10,
    customerName: "Nia Thompson",
    customerEmail: "nia@example.com",
    customerPhone: "(313) 555-0133",
    answers: { faucet_type: "premium", supply_lines: "yes", faucet_count: 2 },
  };

  function mockSubmitDeps() {
    mockedDb.getBusinessBySlug.mockResolvedValue({ id: 1, slug: "handypro-demo-co" } as never);
    mockedPhase9.getInstantQuoteFlowById.mockResolvedValue(FAUCET_FLOW as never);
    mockedDb.getPriceBookItemById.mockImplementation(async (_b: number, id: number) =>
      id === 4 ? ({ id: 4, unitPrice: "75.00", active: true } as never) : null,
    );
    mockedDb.createLead.mockResolvedValue(33);
    mockedPhase9.createInstantQuote.mockResolvedValue(7);
  }

  it("creates an instant_quote lead + quote and returns the indicative range", async () => {
    mockSubmitDeps();
    const { ctx } = makeCtx(null);
    const caller = phase9AppRouter.createCaller(ctx);
    const result = await caller.instantQuotes.submit(submitInput);
    expect(result).toEqual({ quoteId: 7, leadId: 33, indicativeLow: 195, indicativeHigh: 195 });
    expect(mockedDb.createLead).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: 1, source: "instant_quote", name: "Nia Thompson" }),
    );
    expect(mockedPhase9.createInstantQuote).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: 1, flowId: 10, leadId: 33, status: "pending_review" }),
    );
  });

  it("notes a missing price book item in the stored answers and falls back", async () => {
    mockSubmitDeps();
    mockedDb.getPriceBookItemById.mockResolvedValue(null);
    const { ctx } = makeCtx(null);
    const caller = phase9AppRouter.createCaller(ctx);
    const result = await caller.instantQuotes.submit(submitInput);
    expect(result.indicativeLow).toBe(120); // premium delta only; supply-lines item missing -> 0
    const storedAnswers = mockedPhase9.createInstantQuote.mock.calls[0][0].answers as Record<string, unknown>;
    expect(storedAnswers._pricingNotes).toBeDefined();
    expect(String((storedAnswers._pricingNotes as string[])[0])).toContain("not found");
  });

  it("refuses when the flow is inactive, the business is unknown, or answers are invalid", async () => {
    mockSubmitDeps();
    mockedPhase9.getInstantQuoteFlowById.mockResolvedValue({ ...FAUCET_FLOW, active: false } as never);
    const { ctx } = makeCtx(null);
    const caller = phase9AppRouter.createCaller(ctx);
    await expectCode(caller.instantQuotes.submit(submitInput), "NOT_FOUND");

    mockedPhase9.getInstantQuoteFlowById.mockResolvedValue(FAUCET_FLOW as never);
    mockedDb.getBusinessBySlug.mockResolvedValue(null);
    await expectCode(caller.instantQuotes.submit(submitInput), "NOT_FOUND");

    mockedDb.getBusinessBySlug.mockResolvedValue({ id: 1, slug: "handypro-demo-co" } as never);
    await expectCode(
      caller.instantQuotes.submit({ ...submitInput, answers: { faucet_type: "premium" } }),
      "BAD_REQUEST",
    );
  });

  it("refuses when instant quotes are disabled for the business", async () => {
    mockSubmitDeps();
    mockedPhase9.isFeatureEnabled.mockResolvedValue(false);
    const { ctx } = makeCtx(null);
    const caller = phase9AppRouter.createCaller(ctx);
    await expectCode(caller.instantQuotes.submit(submitInput), "BAD_REQUEST");
  });

  it("rate-limits to 5 submissions per IP per hour", async () => {
    mockSubmitDeps();
    const { ctx } = makeCtx(null, "203.0.113.55");
    const caller = phase9AppRouter.createCaller(ctx);
    for (let i = 0; i < 5; i++) {
      await caller.instantQuotes.submit(submitInput);
    }
    await expectCode(caller.instantQuotes.submit(submitInput), "TOO_MANY_REQUESTS");
  });
});

describe("instantQuotes review + convert (mocked)", () => {
  it("approve delegates to approveInstantQuote; dismiss updates the status", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    const pending = { id: 7, businessId: 1, status: "pending_review", estimateId: null };
    // review(approve): getQuoteOrThrow -> pending, then the return read
    // -> approved. review(dismiss): getQuoteOrThrow -> pending, then
    // the return read -> dismissed.
    mockedPhase9.getInstantQuoteById
      .mockResolvedValueOnce(pending as never)
      .mockResolvedValueOnce({ ...pending, status: "approved", estimateId: 42 } as never)
      .mockResolvedValueOnce(pending as never)
      .mockResolvedValueOnce({ ...pending, status: "dismissed" } as never);
    mockedPhase9.approveInstantQuote.mockResolvedValue({
      quoteId: 7,
      estimateId: 42,
      estimateNumber: "EST-000008",
      clientId: 11,
      portalPassword: "once-only",
    });
    const approved = await caller.instantQuotes.review({ id: 7, action: "approve" });
    expect(mockedPhase9.approveInstantQuote).toHaveBeenCalledWith(1, 7);
    // The approve branch returns {...result, quote}; the dismiss branch
    // returns {quote} only, so narrow via the quote row + `in`.
    expect(approved.quote?.estimateId).toBe(42);
    expect("portalPassword" in approved ? approved.portalPassword : undefined).toBe("once-only");

    await caller.instantQuotes.review({ id: 7, action: "dismiss" });
    expect(mockedPhase9.updateInstantQuote).toHaveBeenCalledWith(1, 7, { status: "dismissed" });
  });

  it("refuses review on a non-pending quote and convert without an approved estimate", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getInstantQuoteById.mockResolvedValue({
      id: 7,
      businessId: 1,
      status: "approved",
      estimateId: null,
    } as never);
    await expectCode(caller.instantQuotes.review({ id: 7, action: "approve" }), "BAD_REQUEST");
    await expectCode(caller.instantQuotes.convert({ id: 7 }), "BAD_REQUEST");
  });

  it("converts an approved quote that has an estimate", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getInstantQuoteById.mockResolvedValue({
      id: 7,
      businessId: 1,
      status: "approved",
      estimateId: 42,
    } as never);
    await caller.instantQuotes.convert({ id: 7 });
    expect(mockedPhase9.updateInstantQuote).toHaveBeenCalledWith(1, 7, { status: "converted" });
  });
});

describe("aiAssist router (mocked)", () => {
  it("generates deterministic suggestions for an estimate and reports the honest generator", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedDb.getEstimateById.mockResolvedValue({
      id: 1,
      businessId: 1,
      title: "Replace kitchen faucet",
      customerNotes: null,
      internalNotes: "leaking tap",
      lineItems: [{ description: "Faucet cartridge", quantity: 1, unitPrice: 75 }],
      categoryId: 1,
      discountAmount: "0.00",
      taxRate: "6.00",
      depositAmount: "0.00",
    } as never);
    mockedDb.getServiceCategories.mockResolvedValue([{ id: 1, name: "Plumbing" }] as never);
    mockedDb.getPriceBookItems.mockResolvedValue([
      { id: 4, name: "Faucet cartridge + supply lines", description: "cartridge", unitPrice: "75.00", category: "Plumbing", active: true, type: "material" },
    ] as never);
    mockedPhase9.createDraftSuggestion.mockResolvedValue(5);
    const result = await caller.aiAssist.generate({ estimateId: 1 });
    expect(result.generatedBy).toBe("deterministic-rules");
    expect(result.provider).toBe("deterministic");
    expect(result.llmFallback).toBe(false);
    expect(result.items.length).toBeGreaterThan(0);
    expect(mockedPhase9.createDraftSuggestion).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: 1, estimateId: 1, provider: "deterministic", status: "pending" }),
    );
  });

  it("requires exactly one of estimateId / serviceRequestId and respects the flag", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    await expectCode(caller.aiAssist.generate({}), "BAD_REQUEST");
    await expectCode(caller.aiAssist.generate({ estimateId: 1, serviceRequestId: 2 }), "BAD_REQUEST");
    mockedPhase9.isFeatureEnabled.mockResolvedValue(false);
    await expectCode(caller.aiAssist.generate({ estimateId: 1 }), "BAD_REQUEST");
  });

  it("apply appends items and recomputes totals server-side", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    const suggestion = {
      id: 5,
      businessId: 1,
      estimateId: 1,
      status: "pending",
      suggestedItems: [{ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75, priceBookItemId: 4 }],
    };
    mockedPhase9.getDraftSuggestionById.mockResolvedValue(suggestion as never);
    mockedDb.getEstimateById.mockResolvedValue({
      id: 1,
      businessId: 1,
      lineItems: [{ description: "Labor", quantity: 2, unitPrice: 45 }],
      discountAmount: "0.00",
      taxRate: "6.00",
      depositAmount: "0.00",
    } as never);
    await caller.aiAssist.applySuggestion({ id: 5 });
    expect(mockedDb.updateEstimate).toHaveBeenCalledWith(
      1,
      1,
      expect.objectContaining({ subtotal: "165.00", total: "174.90" }),
    );
    expect(mockedPhase9.updateDraftSuggestion).toHaveBeenCalledWith(1, 5, { status: "applied" });
  });

  it("refuses apply on a non-pending suggestion or a service-request suggestion", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getDraftSuggestionById.mockResolvedValue({
      id: 5,
      businessId: 1,
      estimateId: null,
      serviceRequestId: 3,
      status: "pending",
      suggestedItems: [],
    } as never);
    await expectCode(caller.aiAssist.applySuggestion({ id: 5 }), "BAD_REQUEST");
    mockedPhase9.getDraftSuggestionById.mockResolvedValue({
      id: 5,
      businessId: 1,
      estimateId: 1,
      status: "applied",
      suggestedItems: [],
    } as never);
    await expectCode(caller.aiAssist.applySuggestion({ id: 5 }), "BAD_REQUEST");
  });
});

describe("measurements router (mocked)", () => {
  it("creates a roof measurement with slope-adjusted area", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.createMeasurement.mockResolvedValue(9);
    mockedPhase9.getMeasurementById.mockResolvedValue({
      id: 9,
      kind: "roof",
      computedAreaSqFt: "750.00",
      computedQuantity: "750.00",
      unit: "sq_ft",
    } as never);
    const row = await caller.measurements.create({
      kind: "roof",
      label: "Main roof",
      inputs: { lengthFt: 30, widthFt: 20, slopeFactor: 1.25 },
    });
    expect(row?.computedQuantity).toBe("750.00");
    expect(mockedPhase9.createMeasurement).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "roof", computedQuantity: "750.00", unit: "sq_ft" }),
    );
  });

  it("rejects invalid measurement inputs", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    await expectCode(
      caller.measurements.create({ kind: "roof", label: "Roof", inputs: { lengthFt: 30 } }),
      "BAD_REQUEST",
    );
  });

  it("applyToEstimate prices from the price book, or 0 with a clear note", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getMeasurementById.mockResolvedValue({
      id: 9,
      businessId: 1,
      kind: "fence",
      label: "Back fence",
      computedQuantity: "80.00",
      unit: "linear_ft",
    } as never);
    mockedDb.getEstimateById.mockResolvedValue({
      id: 1,
      businessId: 1,
      lineItems: [],
      internalNotes: null,
      discountAmount: "0.00",
      taxRate: "0.00",
      depositAmount: "0.00",
    } as never);
    mockedDb.getPriceBookItemById.mockResolvedValue({
      id: 13,
      name: "Joists + hardware",
      unitPrice: "92.00",
      active: true,
    } as never);
    const withPrice = await caller.measurements.applyToEstimate({ id: 9, estimateId: 1, priceBookItemId: 13 });
    expect(withPrice.priceNote).toBeNull();
    const pricedItem = (mockedDb.updateEstimate.mock.calls[0][2] as { lineItems: { unitPrice: number }[] }).lineItems[0];
    expect(pricedItem.unitPrice).toBe(92);

    const withoutPrice = await caller.measurements.applyToEstimate({ id: 9, estimateId: 1 });
    expect(withoutPrice.priceNote).toContain("unit price $0");
    const freeItem = (mockedDb.updateEstimate.mock.calls[1][2] as { lineItems: { unitPrice: number }[] }).lineItems[0];
    expect(freeItem.unitPrice).toBe(0);
  });

  it("satelliteStatus is honest: no live fetch exists", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    const status = await caller.measurements.satelliteStatus();
    expect(status.satelliteFetch).toBe("not_built");
    expect(status.configured).toBe(false);
    expect(status.missingVars).toContain("GOOGLE_MAPS_API_KEY");
  });
});

describe("automations router (mocked)", () => {
  it("lists rules with the flag state and runs one rule on demand", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getAutomationRules.mockResolvedValue([
      { id: 1, businessId: 1, type: "unanswered_quote", enabled: true, config: { delayDays: 3 } },
    ] as never);
    const rules = await caller.automations.rules();
    expect(rules.rules).toHaveLength(1);
    expect(rules.featureEnabled).toBe(true);

    mockedPhase9.getAutomationRuleById.mockResolvedValue({
      id: 1,
      businessId: 1,
      type: "unanswered_quote",
      enabled: true,
    } as never);
    mockedRunAutomationRule.mockResolvedValue({
      ruleId: 1,
      type: "unanswered_quote",
      actions: { sent: 0, queued: 2, skipped: 0, failed: 0 },
      error: null,
    });
    const result = await caller.automations.runNow({ ruleId: 1 });
    expect(mockedRunAutomationRule).toHaveBeenCalledWith(1, 1);
    expect(result.actions.queued).toBe(2);
  });

  it("updateRule merges config and refuses a missing rule", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getAutomationRuleById.mockResolvedValue({
      id: 2,
      businessId: 1,
      type: "winback",
      enabled: true,
      config: { delayDays: 0, windowDays: 180 },
    } as never);
    await caller.automations.updateRule({ id: 2, config: { windowDays: 90 } });
    expect(mockedPhase9.updateAutomationRule).toHaveBeenCalledWith(
      1,
      2,
      expect.objectContaining({ config: { delayDays: 0, windowDays: 90 } }),
    );
    mockedPhase9.getAutomationRuleById.mockResolvedValue(null);
    await expectCode(caller.automations.updateRule({ id: 99, enabled: false }), "NOT_FOUND");
  });
});

describe("campaigns router (mocked)", () => {
  it("send resolves the all-clients segment and records honest not_configured rows", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getCampaignById.mockResolvedValue({
      id: 3,
      businessId: 1,
      name: "Spring check-in",
      tagId: null,
      subject: "Spring?",
      body: "Hi!",
      status: "draft",
    } as never);
    mockedDb.getClients.mockResolvedValue([
      { id: 1, businessId: 1, name: "Has Both", email: "a@example.com", phone: "(313) 555-0100" },
      { id: 2, businessId: 1, name: "No Contact", email: null, phone: null },
    ] as never);
    mockedSendClientMessage.mockResolvedValue({
      sent: false,
      channel: "email",
      reason: "not_configured",
    } as never);
    const result = await caller.campaigns.send({ id: 3 });
    expect(result.deliveries).toEqual({ total: 2, sent: 0, failed: 0, notConfigured: 2, skipped: 1 });
    expect(mockedPhase9.createCampaignDelivery).toHaveBeenCalledTimes(2);
    expect(mockedPhase9.createCampaignDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ campaignId: 3, clientId: 1, channel: "email", status: "not_configured" }),
    );
    expect(mockedPhase9.updateCampaign).toHaveBeenCalledWith(
      1,
      3,
      expect.objectContaining({ status: "sent", sentAt: expect.any(Date) }),
    );
    const note = (mockedPhase9.updateCampaign.mock.calls[0][2] as { deliveryNote: string }).deliveryNote;
    expect(note).toContain("not_configured");
  });

  it("send resolves a tag segment and refuses an already-sent campaign", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getCampaignById.mockResolvedValue({
      id: 4,
      businessId: 1,
      name: "VIP",
      tagId: 7,
      subject: "VIP",
      body: "Hi VIP",
      status: "draft",
    } as never);
    mockedPhase9.getClientsByTagId.mockResolvedValue([
      { id: 5, businessId: 1, name: "VIP One", email: "vip@example.com", phone: null },
    ] as never);
    mockedSendClientMessage.mockResolvedValue({
      sent: true,
      channel: "email",
      providerMessageId: "msg-1",
      deliveryId: 1,
    } as never);
    const result = await caller.campaigns.send({ id: 4 });
    expect(mockedPhase9.getClientsByTagId).toHaveBeenCalledWith(1, 7);
    expect(mockedDb.getClients).not.toHaveBeenCalled();
    expect(result.deliveries.sent).toBe(1);

    mockedPhase9.getCampaignById.mockResolvedValue({
      id: 4,
      businessId: 1,
      status: "sent",
    } as never);
    await expectCode(caller.campaigns.send({ id: 4 }), "BAD_REQUEST");
  });

  it("sourceReport returns counts by lead source", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedPhase9.getLeadSourceCounts.mockResolvedValue([
      { source: "booking", count: 1 },
      { source: "instant_quote", count: 2 },
    ]);
    const report = await caller.campaigns.sourceReport();
    expect(report).toEqual({
      counts: [
        { source: "booking", count: 1 },
        { source: "instant_quote", count: 2 },
      ],
      total: 3,
      featureEnabled: true,
    });
  });
});

describe("finance router (mocked)", () => {
  it("status is always not_configured with no provider", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    const status = await caller.finance.status();
    expect(status).toEqual({
      configured: false,
      provider: "none",
      missingVars: ["FINANCE_PROVIDER_API_KEY"],
      featureEnabled: true,
    });
  });

  it("setEligible verifies parent ownership before writing", async () => {
    const { ctx } = makeCtx(ownerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedDb.getEstimateById.mockResolvedValue({ id: 1, businessId: 1 } as never);
    const result = await caller.finance.setEligible({ type: "estimate", id: 1, eligible: true });
    expect(result).toEqual({ type: "estimate", id: 1, eligible: true });
    expect(mockedPhase9.setEstimateFinanceEligible).toHaveBeenCalledWith(1, 1, true);

    mockedDb.getInvoiceById.mockResolvedValue(null);
    await expectCode(caller.finance.setEligible({ type: "invoice", id: 99, eligible: true }), "NOT_FOUND");
    expect(mockedPhase9.setInvoiceFinanceEligible).not.toHaveBeenCalled();
  });
});

describe("instantQuoteFlows.publicList (public — added by the Phase 9 app worker)", () => {
  it("returns active flows only, with questions, for a known slug", async () => {
    const { ctx } = makeCtx(null);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedDb.getBusinessBySlug.mockResolvedValue({ id: 1, slug: "handypro-demo-co" } as never);
    mockedPhase9.isFeatureEnabled.mockResolvedValue(true);
    mockedPhase9.getInstantQuoteFlows.mockResolvedValue([
      FAUCET_FLOW,
      { ...FAUCET_FLOW, id: 11, name: "Old flow", active: false },
    ] as never);
    const result = await caller.instantQuoteFlows.publicList({ businessSlug: "handypro-demo-co" });
    expect(result.featureEnabled).toBe(true);
    expect(result.flows).toHaveLength(1);
    expect(result.flows[0].id).toBe(10);
    expect(mockedPhase9.getInstantQuoteFlows).toHaveBeenCalledWith(1);
  });

  it("unknown slug -> NOT_FOUND; feature off -> empty list, never the flows", async () => {
    const { ctx } = makeCtx(null);
    const caller = phase9AppRouter.createCaller(ctx);
    mockedDb.getBusinessBySlug.mockResolvedValue(null);
    await expectCode(
      caller.instantQuoteFlows.publicList({ businessSlug: "no-such-business" }),
      "NOT_FOUND",
    );

    mockedDb.getBusinessBySlug.mockResolvedValue({ id: 1, slug: "handypro-demo-co" } as never);
    mockedPhase9.isFeatureEnabled.mockResolvedValue(false);
    const off = await caller.instantQuoteFlows.publicList({ businessSlug: "handypro-demo-co" });
    expect(off).toEqual({ flows: [], featureEnabled: false });
    expect(mockedPhase9.getInstantQuoteFlows).not.toHaveBeenCalled();
  });
});

describe("cross-tenant reads return NOT_FOUND on every new router (mocked)", () => {
  it("b2 owner sees nothing of b1 rows", async () => {
    const { ctx } = makeCtx(b2OwnerUser);
    const caller = phase9AppRouter.createCaller(ctx);
    // Every single-row getter returns null for the other tenant's id.
    mockedPhase9.getInstantQuoteFlowById.mockResolvedValue(null);
    mockedPhase9.getInstantQuoteById.mockResolvedValue(null);
    mockedPhase9.getDraftSuggestionById.mockResolvedValue(null);
    mockedPhase9.getMeasurementById.mockResolvedValue(null);
    mockedPhase9.getCampaignById.mockResolvedValue(null);
    mockedPhase9.getAutomationRuleById.mockResolvedValue(null);
    mockedDb.getEstimateById.mockResolvedValue(null);

    await expectCode(caller.instantQuoteFlows.get({ id: 1 }), "NOT_FOUND");
    await expectCode(caller.instantQuotes.get({ id: 1 }), "NOT_FOUND");
    await expectCode(caller.aiAssist.get({ id: 1 }), "NOT_FOUND");
    await expectCode(caller.measurements.get({ id: 1 }), "NOT_FOUND");
    await expectCode(caller.campaigns.get({ id: 1 }), "NOT_FOUND");
    await expectCode(caller.campaigns.deliveries({ campaignId: 1 }), "NOT_FOUND");
    await expectCode(caller.automations.updateRule({ id: 1, enabled: false }), "NOT_FOUND");
    await expectCode(caller.automations.runNow({ ruleId: 1 }), "NOT_FOUND");
    await expectCode(caller.finance.setEligible({ type: "estimate", id: 1, eligible: true }), "NOT_FOUND");
    await expectCode(caller.aiAssist.applySuggestion({ id: 1 }), "NOT_FOUND");
    await expectCode(caller.measurements.applyToEstimate({ id: 1, estimateId: 1 }), "NOT_FOUND");
    await expectCode(caller.instantQuotes.review({ id: 1, action: "approve" }), "NOT_FOUND");
    await expectCode(caller.instantQuotes.convert({ id: 1 }), "NOT_FOUND");
  });
});
