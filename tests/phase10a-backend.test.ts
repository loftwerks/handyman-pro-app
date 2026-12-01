/**
 * Phase 10A — backend (MOCKED db).
 *
 * Covers the pure screening function (every out-reason), the SAM.gov
 * adapter (request construction + not_configured path, mocked fetch),
 * and the bid board routers against an in-memory mock of the bidBoard
 * data layer. The live proofs (real db + real routers) are in
 * tests/phase10a-backend-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as bidBoard from "../server/bidBoard";
import {
  bidBoardRouter,
  bidProfileRouter,
  bidSourcesRouter,
} from "../server/bidBoardRouter";
import {
  fetchSamOpportunities,
  getSamGovStatus,
  mapSamOpportunity,
  probeSamGov,
} from "../server/integrations/samGov";
import { dedupeKey, screenOpportunity, type BidProfileInput } from "../server/bidBoard";
import type { BidOpportunity, BidSource, BusinessBidProfile } from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getBusinessById: fn(),
    isBusinessUsable: fn(),
  };
});

vi.mock("../server/bidBoard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/bidBoard")>();
  const fn = () => vi.fn();
  return {
    ...actual,
    getBidSources: fn(),
    getBidSourceById: fn(),
    createBidSource: fn(),
    updateBidSource: fn(),
    deleteBidSource: fn(),
    getBidOpportunities: fn(),
    getBidOpportunityById: fn(),
    createScreenedOpportunity: fn(),
    updateBidOpportunity: fn(),
    rescreenBidOpportunity: fn(),
    getBidDeadlines: fn(),
    getBidProfileRow: fn(),
    upsertBidProfile: fn(),
    pullBidSource: fn(),
    getBidSourceStatus: fn(),
  };
});

const mockedDb = vi.mocked(db);
const mockedBidBoard = vi.mocked(bidBoard);

// The three routers under one caller, like the real appRouter mount.
const bidAppRouter = router({
  bidSources: bidSourcesRouter,
  bidBoard: bidBoardRouter,
  bidProfile: bidProfileRouter,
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

function callerFor(user: UserRow | null, ip = "203.0.113.1") {
  const { ctx } = makeCtx(user, ip);
  return bidAppRouter.createCaller(ctx);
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

const PROFILE: BidProfileInput = {
  licenseTypes: ["residential builder", "commercial builder"],
  bondingCapacity: 500000,
  bondingSingleLimit: 250000,
  serviceStates: ["MI"],
  serviceRadiusMiles: 100,
  keywords: ["remodel", "renovation", "roofing", "plumbing"],
  excludedKeywords: ["asbestos abatement"],
};

const PROFILE_ROW: BusinessBidProfile = {
  id: 1,
  businessId: 1,
  ...PROFILE,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const SAM_SOURCE: BidSource = {
  id: 1,
  businessId: 1,
  name: "SAM.gov",
  kind: "sam_gov",
  baseUrl: "https://api.sam.gov/opportunities/v2/search",
  apiKeyConfigured: false,
  enabled: true,
  lastPulledAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

const MANUAL_SOURCE: BidSource = {
  id: 2,
  businessId: 1,
  name: "Manual entry",
  kind: "manual",
  baseUrl: null,
  apiKeyConfigured: true,
  enabled: true,
  lastPulledAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

const OPP: BidOpportunity = {
  id: 1,
  businessId: 1,
  sourceId: 1,
  title: "City of Detroit — Roof Replacement, Main Library Branch",
  agency: "City of Detroit",
  location: "Detroit, MI",
  state: "MI",
  serviceArea: ["detroit-metro"],
  description: "Roofing replacement and gutter work.",
  naicsCode: "238160",
  setAside: null,
  primeOrSub: "prime",
  gcName: null,
  bidDueAt: new Date("2026-12-11T17:00:00Z"),
  postedAt: new Date("2026-11-30T09:00:00Z"),
  estimatedValue: 120000,
  bondingRequired: true,
  licenseRequired: "Residential builder",
  url: "https://sam.gov/opp/demo-detroit-roof-001",
  status: "screened_in",
  screeningNotes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const VALID_OPP_INPUT = {
  title: "Wayne County — Courthouse Lobby Renovation",
  agency: "Wayne County",
  location: "Detroit, MI",
  state: "MI",
  description: "Lobby renovation including drywall, paint and flooring.",
  primeOrSub: "prime" as const,
  bidDueAt: new Date("2026-12-16T17:00:00Z"),
  estimatedValue: 180000,
  bondingRequired: true,
  licenseRequired: "Commercial builder",
};

describe("screenOpportunity (pure)", () => {
  const base = {
    state: "MI",
    title: "Kitchen remodel and roofing repair",
    description: "Full remodel of the kitchen plus roofing repair.",
    bondingRequired: false,
    estimatedValue: 80000,
    licenseRequired: null as string | null,
  };

  it("screens in a matching Michigan opportunity", () => {
    const result = screenOpportunity(PROFILE, base);
    expect(result.verdict).toBe("in");
    expect(result.reasons).toEqual([]);
  });

  it("screens out with no profile — never silently passes", () => {
    const result = screenOpportunity(null, base);
    expect(result.verdict).toBe("out");
    expect(result.reasons.length).toBeGreaterThan(0);
    expect(result.reasons.join(" ")).toContain("No bidding profile");
  });

  it("screens out out-of-state with an explainable reason", () => {
    const result = screenOpportunity(PROFILE, { ...base, state: "OH" });
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("OH");
    expect(result.reasons.join(" ")).toContain("MI");
  });

  it("matches service states case-insensitively", () => {
    expect(screenOpportunity(PROFILE, { ...base, state: "mi" }).verdict).toBe("in");
  });

  it("screens out when no service states are configured", () => {
    const result = screenOpportunity({ ...PROFILE, serviceStates: [] }, base);
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("No service states");
  });

  it("screens out bonding-required work above the single-job limit", () => {
    const result = screenOpportunity(PROFILE, {
      ...base,
      bondingRequired: true,
      estimatedValue: 300000,
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("250,000");
  });

  it("screens in bonding-required work under the limit", () => {
    const result = screenOpportunity(PROFILE, {
      ...base,
      bondingRequired: true,
      estimatedValue: 250000,
    });
    expect(result.verdict).toBe("in");
  });

  it("screens out bonding-required work when no limit is set", () => {
    const result = screenOpportunity({ ...PROFILE, bondingSingleLimit: null }, {
      ...base,
      bondingRequired: true,
      estimatedValue: 10000,
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("no single-job bonding limit");
  });

  it("does not penalise unbonded work above the limit", () => {
    const result = screenOpportunity(PROFILE, {
      ...base,
      bondingRequired: false,
      estimatedValue: 900000,
    });
    expect(result.verdict).toBe("in");
  });

  it("screens out a license the profile does not hold", () => {
    const result = screenOpportunity(PROFILE, {
      ...base,
      licenseRequired: "Electrical contractor",
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("Electrical contractor");
  });

  it("matches licenses case-insensitively by substring", () => {
    expect(
      screenOpportunity(PROFILE, { ...base, licenseRequired: "Residential Builder license required" }).verdict,
    ).toBe("in");
    // Reverse direction: a short required license inside a profile type.
    expect(screenOpportunity(PROFILE, { ...base, licenseRequired: "builder" }).verdict).toBe("in");
  });

  it("screens out when a license is required but the profile lists none", () => {
    const result = screenOpportunity({ ...PROFILE, licenseTypes: [] }, {
      ...base,
      licenseRequired: "Residential builder",
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("no license types");
  });

  it("screens out when no profile keyword matches title/description", () => {
    const result = screenOpportunity(PROFILE, {
      ...base,
      title: "Install new windows and siding",
      description: "Window replacement for a two-storey home.",
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.join(" ")).toContain("keyword");
  });

  it("screens out on an excluded keyword even when a keyword matches", () => {
    const result = screenOpportunity(PROFILE, {
      ...base,
      title: "Roof removal with asbestos abatement",
      description: "Full roofing tear-off; asbestos abatement required first.",
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.some((r) => r.includes("asbestos abatement"))).toBe(true);
  });

  it("accumulates every out-reason (deterministic, explainable)", () => {
    const result = screenOpportunity(PROFILE, {
      state: "OH",
      title: "Install new windows",
      description: "Window replacement.",
      bondingRequired: true,
      estimatedValue: 400000,
      licenseRequired: "Electrical contractor",
    });
    expect(result.verdict).toBe("out");
    expect(result.reasons.length).toBe(4); // area + bonding + license + keywords
  });

  it("is deterministic: same inputs, same verdict and reasons", () => {
    const a = screenOpportunity(PROFILE, { ...base, state: "OH" });
    const b = screenOpportunity(PROFILE, { ...base, state: "OH" });
    expect(a).toEqual(b);
  });
});

describe("dedupeKey (pure — shared by manual create and ingest)", () => {
  const base = {
    sourceId: 3 as number | null,
    url: "https://sam.gov/opp/123" as string | null,
    title: "Roof Replacement",
    agency: "City of Detroit",
    bidDueAt: new Date("2026-12-20T15:00:00.000Z"),
  };

  it("keys by (sourceId + url) when a url exists", () => {
    expect(dedupeKey(base)).toBe(dedupeKey({ ...base, title: "Different title", agency: "Other agency" }));
    expect(dedupeKey(base)).not.toBe(dedupeKey({ ...base, url: "https://sam.gov/opp/456" }));
    expect(dedupeKey(base)).not.toBe(dedupeKey({ ...base, sourceId: 4 }));
  });

  it("keys by (title + agency + bidDueAt) when there is no url", () => {
    const noUrl = { ...base, sourceId: null, url: null };
    expect(dedupeKey(noUrl)).toBe(dedupeKey({ ...noUrl, sourceId: 9 }));
    expect(dedupeKey(noUrl)).not.toBe(dedupeKey({ ...noUrl, title: "Other title" }));
    expect(dedupeKey(noUrl)).not.toBe(dedupeKey({ ...noUrl, agency: "Other agency" }));
    expect(dedupeKey(noUrl)).not.toBe(dedupeKey({ ...noUrl, bidDueAt: new Date("2026-12-21T15:00:00.000Z") }));
  });

  it("truncates bidDueAt to whole seconds (MySQL TIMESTAMP drops milliseconds)", () => {
    const noUrl = { ...base, sourceId: null, url: null };
    // Same instant after a DB round-trip: milliseconds stripped.
    expect(dedupeKey(noUrl)).toBe(
      dedupeKey({ ...noUrl, bidDueAt: new Date("2026-12-20T15:00:00.999Z") }),
    );
    expect(dedupeKey(noUrl)).toBe(dedupeKey({ ...noUrl, bidDueAt: new Date("2026-12-20T15:00:00.000Z") }));
    // A different second is still a different opportunity.
    expect(dedupeKey(noUrl)).not.toBe(dedupeKey({ ...noUrl, bidDueAt: new Date("2026-12-20T15:00:01.000Z") }));
  });

  it("normalises title/agency case and whitespace", () => {
    const noUrl = { ...base, sourceId: null, url: null };
    expect(dedupeKey(noUrl)).toBe(
      dedupeKey({ ...noUrl, title: "  ROOF replacement ", agency: "city of detroit" }),
    );
  });
});

describe("SAM.gov adapter", () => {
  /** Minimal fetch stub returning one canned response (cast: the
   * adapter only uses ok/status/json/text). */
  function mockFetchResponse(body: unknown, status = 200, ok = status >= 200 && status < 300): typeof fetch {
    return (async () => ({
      ok,
      status,
      json: async () => body,
      text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    })) as unknown as typeof fetch;
  }

  it("reports not_configured without SAM_API_KEY", () => {
    const status = getSamGovStatus({});
    expect(status.configured).toBe(false);
    expect(status.missingVars).toEqual(["SAM_API_KEY"]);
    expect(status.liveVerified).toBe(false);
    expect(status.liveVerifiedAt).toBeNull();
  });

  it("reports configured (never liveVerified) with a key present", () => {
    const status = getSamGovStatus({ SAM_API_KEY: "test-key" });
    expect(status.configured).toBe(true);
    expect(status.missingVars).toEqual([]);
    expect(status.liveVerified).toBe(false);
  });

  it("fetch without a key returns not_configured, never throws", async () => {
    const result = await fetchSamOpportunities({
      apiKey: "",
      postedFrom: "12/01/2026",
      postedTo: "12/02/2026",
    });
    expect(result).toEqual({ ok: false, reason: "not_configured", missingVars: ["SAM_API_KEY"] });
  });

  it("builds the search URL with api_key, MM/DD/YYYY window, limit and naicsCode", async () => {
    let capturedUrl = "";
    const fetchImpl = (async (url: string | URL | Request) => {
      capturedUrl = String(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ opportunitiesData: [], totalRecords: 0 }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;
    const result = await fetchSamOpportunities({
      apiKey: "test-key",
      postedFrom: new Date(2026, 11, 1),
      postedTo: new Date(2026, 11, 2),
      naicsCode: "238160",
      limit: 10,
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    expect(capturedUrl).toContain("https://api.sam.gov/opportunities/v2/search?");
    expect(capturedUrl).toContain("api_key=test-key");
    expect(capturedUrl).toContain("postedFrom=12%2F01%2F2026");
    expect(capturedUrl).toContain("postedTo=12%2F02%2F2026");
    expect(capturedUrl).toContain("limit=10");
    expect(capturedUrl).toContain("naicsCode=238160");
  });

  it("maps SAM fields onto bidOpportunities rows", () => {
    const mapped = mapSamOpportunity({
      title: "Roof Replacement",
      departmentName: "Department of Veterans Affairs",
      placeOfPerformance: { city: { code: "US", name: "Detroit" }, state: { code: "MI", name: "Michigan" } },
      naicsCode: "238160",
      typeOfSetAside: { code: "SBA", description: "Total Small Business Set-Aside" },
      responseDeadLine: "2026-12-20T17:00:00-05:00",
      postedDate: "2026-12-01",
      description: "Replace the roof.",
      uiLink: "https://sam.gov/opp/abc",
    });
    expect(mapped).not.toBeNull();
    expect(mapped?.title).toBe("Roof Replacement");
    expect(mapped?.agency).toBe("Department of Veterans Affairs");
    expect(mapped?.location).toBe("Detroit, MI");
    expect(mapped?.state).toBe("MI");
    expect(mapped?.naicsCode).toBe("238160");
    expect(mapped?.setAside).toBe("Total Small Business Set-Aside");
    expect(mapped?.primeOrSub).toBe("prime");
    expect(mapped?.bidDueAt.toISOString()).toContain("2026-12-20");
    expect(mapped?.url).toBe("https://sam.gov/opp/abc");
    expect(mapped?.bondingRequired).toBe(false);
    expect(mapped?.estimatedValue).toBeNull();
  });

  it("skips a SAM record with no parseable response deadline", () => {
    expect(
      mapSamOpportunity({ title: "No deadline", departmentName: "Dept", responseDeadLine: "not-a-date" }),
    ).toBeNull();
    expect(mapSamOpportunity({ title: "No deadline", departmentName: "Dept" })).toBeNull();
  });

  it("probe without a key is an honest failure, never a fake success", async () => {
    const result = await probeSamGov({ env: {} });
    expect(result.ok).toBe(false);
    expect(result.liveVerified).toBe(false);
    expect(result.message).toContain("SAM_API_KEY");
  });

  it("probe succeeds on HTTP 200 with a JSON body", async () => {
    const fetchImpl = mockFetchResponse({ opportunitiesData: [], totalRecords: 0 }, 200);
    const result = await probeSamGov({ apiKey: "test-key", fetchImpl });
    expect(result.ok).toBe(true);
    expect(result.liveVerified).toBe(true);
    expect(result.liveVerifiedAt).not.toBeNull();
  });

  it("probe fails honestly on a non-2xx response", async () => {
    const fetchImpl = mockFetchResponse({}, 500, false);
    const result = await probeSamGov({ apiKey: "test-key", fetchImpl });
    expect(result.ok).toBe(false);
    expect(result.liveVerified).toBe(false);
    expect(result.message).toContain("500");
  });

  it("fetch returns an error result on a non-2xx response", async () => {
    const fetchImpl = mockFetchResponse({}, 401, false);
    const result = await fetchSamOpportunities({
      apiKey: "bad-key",
      postedFrom: "12/01/2026",
      postedTo: "12/02/2026",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    if (!result.ok && result.reason === "error") {
      expect(result.message).toContain("401");
    } else {
      expect.unreachable("expected an error result");
    }
  });
});

describe("bid board routers (mocked db)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedDb.getBusinessById.mockImplementation(async (id: number) => ({
      id,
      name: id === 1 ? "HandyPro Demo Co." : "Harbor City Handyman",
      slug: id === 1 ? "handypro-demo-co" : "harbor-city-handyman",
      plan: "pro",
      status: "active",
      trialEndsAt: null,
      graceEndsAt: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      stripePriceId: null,
      logo: null,
      timezone: "America/New_York",
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as never);
    mockedDb.isBusinessUsable.mockReturnValue(true);

    mockedBidBoard.getBidSources.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [SAM_SOURCE, MANUAL_SOURCE] : [],
    );
    mockedBidBoard.getBidSourceById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? SAM_SOURCE : null,
    );
    mockedBidBoard.createBidSource.mockResolvedValue(10);
    mockedBidBoard.updateBidSource.mockResolvedValue(undefined);
    mockedBidBoard.deleteBidSource.mockResolvedValue(undefined);
    mockedBidBoard.getBidOpportunities.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [OPP] : [],
    );
    mockedBidBoard.getBidOpportunityById.mockImplementation(async (businessId: number) =>
      businessId === 1 ? OPP : null,
    );
    mockedBidBoard.createScreenedOpportunity.mockResolvedValue(20);
    mockedBidBoard.updateBidOpportunity.mockResolvedValue(undefined);
    mockedBidBoard.rescreenBidOpportunity.mockImplementation(async () => ({
      ...OPP,
      status: "screened_in",
      screeningNotes: null,
    }));
    mockedBidBoard.getBidDeadlines.mockImplementation(async (businessId: number) =>
      businessId === 1 ? [OPP] : [],
    );
    mockedBidBoard.getBidProfileRow.mockImplementation(async (businessId: number) =>
      businessId === 1 ? PROFILE_ROW : null,
    );
    mockedBidBoard.upsertBidProfile.mockResolvedValue(undefined);
    mockedBidBoard.pullBidSource.mockResolvedValue({
      sourceId: 1,
      status: "skipped",
      inserted: 0,
      duplicates: 0,
      screenedIn: 0,
      screenedOut: 0,
      note: "SAM.gov not configured: SAM_API_KEY is not set in server env",
      missingVars: ["SAM_API_KEY"],
    });
    mockedBidBoard.getBidSourceStatus.mockResolvedValue({
      id: 1,
      name: "SAM.gov",
      kind: "sam_gov",
      enabled: true,
      configured: false,
      missingVars: ["SAM_API_KEY"],
      liveVerified: false,
      liveVerifiedAt: null,
      lastPulledAt: null,
    });
  });

  it("bidSources.list returns the business's sources; other business sees none", async () => {
    const b1 = callerFor(ownerUser);
    const b2 = callerFor(b2OwnerUser);
    expect((await b1.bidSources.list()).length).toBe(2);
    expect(await b2.bidSources.list()).toEqual([]);
  });

  it("bidSources.get cross-tenant returns NOT_FOUND", async () => {
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.bidSources.get({ id: 1 }), "NOT_FOUND");
  });

  it("bidSources.create is admin-only and records the honest key flag", async () => {
    const office = callerFor(officeUser);
    await expectCode(
      office.bidSources.create({ name: "X", kind: "sam_gov" }),
      "FORBIDDEN",
    );
    const b1 = callerFor(ownerUser);
    await b1.bidSources.create({ name: "SAM.gov", kind: "sam_gov" });
    expect(mockedBidBoard.createBidSource).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "sam_gov", apiKeyConfigured: false }),
    );
    await b1.bidSources.create({ name: "Manual", kind: "manual" });
    expect(mockedBidBoard.createBidSource).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "manual", apiKeyConfigured: true }),
    );
  });

  it("bidSources.update/delete enforce ownership", async () => {
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.bidSources.update({ id: 1, enabled: false }), "NOT_FOUND");
    await expectCode(b2.bidSources.delete({ id: 1 }), "NOT_FOUND");
    const b1 = callerFor(ownerUser);
    expect(await b1.bidSources.delete({ id: 1 })).toEqual({ deleted: true });
  });

  it("bidSources.status reports honest not_configured for SAM.gov", async () => {
    const b1 = callerFor(ownerUser);
    const status = await b1.bidSources.status({ id: 1 });
    expect(status.configured).toBe(false);
    expect(status.missingVars).toEqual(["SAM_API_KEY"]);
    expect(status.liveVerified).toBe(false);
  });

  it("bidBoard.list/get are business-scoped; cross-tenant get is NOT_FOUND", async () => {
    const b1 = callerFor(ownerUser);
    const b2 = callerFor(b2OwnerUser);
    expect((await b1.bidBoard.list({})).length).toBe(1);
    expect(await b2.bidBoard.list({})).toEqual([]);
    expect((await b1.bidBoard.get({ id: 1 })).title).toContain("Roof Replacement");
    await expectCode(b2.bidBoard.get({ id: 1 }), "NOT_FOUND");
  });

  it("bidBoard.createOpportunity validates the source belongs to the business", async () => {
    const b1 = callerFor(ownerUser);
    mockedBidBoard.getBidSourceById.mockResolvedValueOnce(null);
    await expectCode(
      b1.bidBoard.createOpportunity({ ...VALID_OPP_INPUT, sourceId: 999 }),
      "NOT_FOUND",
    );
    const created = await b1.bidBoard.createOpportunity({ ...VALID_OPP_INPUT, sourceId: 1 });
    expect(created.id).toBe(1);
    expect(mockedBidBoard.createScreenedOpportunity).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ title: VALID_OPP_INPUT.title, primeOrSub: "prime" }),
    );
  });

  it("bidBoard.createOpportunity rejects bad input", async () => {
    const b1 = callerFor(ownerUser);
    await expectCode(
      b1.bidBoard.createOpportunity({ ...VALID_OPP_INPUT, title: "" }),
      "BAD_REQUEST",
    );
    await expectCode(
      b1.bidBoard.createOpportunity({ ...VALID_OPP_INPUT, estimatedValue: -5 }),
      "BAD_REQUEST",
    );
  });

  it("bidBoard.update moves an opportunity through bid/won/lost", async () => {
    const b1 = callerFor(ownerUser);
    for (const status of ["bid", "won", "lost"] as const) {
      await b1.bidBoard.update({ id: 1, status });
      expect(mockedBidBoard.updateBidOpportunity).toHaveBeenCalledWith(
        1,
        1,
        expect.objectContaining({ status }),
      );
    }
  });

  it("bidBoard.update cross-tenant returns NOT_FOUND", async () => {
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.bidBoard.update({ id: 1, status: "bid" }), "NOT_FOUND");
  });

  it("bidBoard.screen re-runs screening; a pipeline opp is refused", async () => {
    const b1 = callerFor(ownerUser);
    const screened = await b1.bidBoard.screen({ id: 1 });
    expect(screened?.status).toBe("screened_in");
    mockedBidBoard.rescreenBidOpportunity.mockRejectedValueOnce(
      new Error("Bid opportunity 1 is bid — only new/screened opportunities can be re-screened"),
    );
    await expectCode(b1.bidBoard.screen({ id: 1 }), "BAD_REQUEST");
  });

  it("bidBoard.pullNow returns the honest not_configured result without a key", async () => {
    const b1 = callerFor(ownerUser);
    const result = await b1.bidBoard.pullNow({ sourceId: 1 });
    expect(result.status).toBe("skipped");
    expect(result.missingVars).toEqual(["SAM_API_KEY"]);
    expect(result.inserted).toBe(0);
    expect(mockedBidBoard.pullBidSource).toHaveBeenCalledWith(1, 1, { force: true });
  });

  it("bidBoard.pullNow cross-tenant returns NOT_FOUND", async () => {
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.bidBoard.pullNow({ sourceId: 1 }), "NOT_FOUND");
  });

  it("bidBoard.deadlines returns due opportunities in order", async () => {
    const b1 = callerFor(ownerUser);
    const rows = await b1.bidBoard.deadlines({ days: 7 });
    expect(rows.length).toBe(1);
    expect(mockedBidBoard.getBidDeadlines).toHaveBeenCalledWith(1, 7);
  });

  it("bidProfile.get returns the row; other business sees null", async () => {
    const b1 = callerFor(ownerUser);
    const b2 = callerFor(b2OwnerUser);
    expect((await b1.bidProfile.get())?.bondingSingleLimit).toBe(250000);
    expect(await b2.bidProfile.get()).toBeNull();
  });

  it("bidProfile.update is admin-only and upserts for the caller's business", async () => {
    const office = callerFor(officeUser);
    await expectCode(office.bidProfile.update({ ...PROFILE }), "FORBIDDEN");
    const b1 = callerFor(ownerUser);
    await b1.bidProfile.update({ ...PROFILE, serviceRadiusMiles: 150 });
    expect(mockedBidBoard.upsertBidProfile).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ serviceRadiusMiles: 150 }),
    );
  });

  it("unauthenticated callers are rejected", async () => {
    const anon = callerFor(null);
    await expectCode(anon.bidBoard.list({}), "UNAUTHORIZED");
    await expectCode(anon.bidProfile.get(), "UNAUTHORIZED");
  });
});
