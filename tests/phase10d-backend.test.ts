/**
 * Phase 10D — backend (MOCKED db).
 *
 * Covers the pure functions directly (pipeline rule table, social
 * draft generator incl. placeholders + no-invented-facts, review
 * response templates, Google Business status/probe, social posting
 * status) and the pipeline + socialPosts + reviewResponses +
 * integrations routers against in-memory mocks of the 10D data layer.
 * The live proofs (real db + real routers) are in
 * tests/phase10d-backend-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { nextPipelineStage, applyPipelineEvent, ensureBidLead } from "../server/pipeline";
import { buildSocialPostDraft } from "../server/socialPosts";
import { buildReviewResponseDraft } from "../server/reviewResponses";
import {
  getGoogleBusinessStatus,
  probeGoogleBusiness,
  getSocialPostingStatus,
  GOOGLE_BUSINESS_REQUIRED_ENV,
} from "../server/integrations/googleBusiness";
import { pipelineRouter } from "../server/pipelineRouter";
import { reviewResponsesRouter, socialPostsRouter } from "../server/socialRouters";
import { integrationsRouter } from "../server/integrations/router";
import type {
  BidOpportunity,
  Lead,
  ReviewResponse,
  ServiceRequest,
  SocialPost,
} from "../drizzle/schema";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getBusinessSettings: fn(),
    getServiceCategories: fn(),
    getAllJobPhotos: fn(),
    getClientById: fn(),
    getServiceRequestById: fn(),
    getJobPhotos: fn(),
    getLeadById: fn(),
    getLeadByBidOpportunityId: fn(),
    getLeadByEstimateId: fn(),
    getLeadByServiceRequestId: fn(),
    createLead: fn(),
    updateLead: fn(),
    getReviewById: fn(),
    getSocialPosts: fn(),
    getSocialPostById: fn(),
    createSocialPost: fn(),
    updateSocialPost: fn(),
    countPendingSocialPosts: fn(),
    getReviewResponses: fn(),
    getReviewResponseById: fn(),
    getOpenReviewResponseByReviewId: fn(),
    createReviewResponse: fn(),
    updateReviewResponse: fn(),
    getIntegrationSettings: fn(),
    getIntegrationToken: fn(),
    upsertIntegrationSettings: fn(),
    getDb: fn(),
  };
});

vi.mock("../server/bidBoard", () => ({
  getBidOpportunityById: vi.fn(),
}));

import { getBidOpportunityById } from "../server/bidBoard";

const mockedDb = vi.mocked(db);
const mockedGetBidOpportunityById = vi.mocked(getBidOpportunityById);

const testRouter = router({
  pipeline: pipelineRouter,
  socialPosts: socialPostsRouter,
  reviewResponses: reviewResponsesRouter,
  integrations: integrationsRouter,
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

const GB_ENV_VARS = [
  "GOOGLE_BUSINESS_CLIENT_ID",
  "GOOGLE_BUSINESS_CLIENT_SECRET",
  "GOOGLE_BUSINESS_LOCATION_ID",
  "FACEBOOK_PAGE_ACCESS_TOKEN",
  "INSTAGRAM_ACCESS_TOKEN",
  "QUICKBOOKS_CLIENT_ID",
  "QUICKBOOKS_CLIENT_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "SENDGRID_API_KEY",
  "SENDGRID_FROM_EMAIL",
  "GOOGLE_MAPS_API_KEY",
];

beforeEach(() => {
  vi.clearAllMocks();
  for (const name of GB_ENV_VARS) delete process.env[name];
  mockedDb.getIntegrationSettings.mockResolvedValue(null);
  mockedDb.getIntegrationToken.mockResolvedValue(null);
  mockedDb.upsertIntegrationSettings.mockImplementation(
    async (_businessId: number, _integration: string, data: Record<string, unknown>) =>
      ({ integration: _integration, enabled: true, ...data }) as never,
  );
});

// ---------------------------------------------------------------------------
// In-memory stores behind the mocked db (leads / posts / responses)
// ---------------------------------------------------------------------------

let leadSeq = 100;
const leadStore = new Map<number, Lead>();

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: ++leadSeq,
    businessId: 1,
    source: "manual",
    name: "Test Lead",
    email: null,
    phone: null,
    serviceCategoryId: null,
    message: null,
    preferredDate: null,
    preferredTimeWindow: null,
    status: "new",
    clientId: null,
    serviceRequestId: null,
    estimateId: null,
    bidOpportunityId: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function installLeadStore(leads: Lead[]) {
  leadStore.clear();
  leadSeq = 100;
  for (const lead of leads) leadStore.set(lead.id, lead);
  // Business-scoped, like the real getters: a lead of another business
  // reads as missing (the router turns that into NOT_FOUND).
  const inBusiness = (lead: Lead | undefined, b: number) => (lead && lead.businessId === b ? lead : null);
  mockedDb.getLeadById.mockImplementation(async (b: number, id: number) => inBusiness(leadStore.get(id), b));
  mockedDb.getLeadByBidOpportunityId.mockImplementation(async (b: number, oppId: number) => {
    for (const lead of leadStore.values()) if (lead.businessId === b && lead.bidOpportunityId === oppId) return lead;
    return null;
  });
  mockedDb.getLeadByEstimateId.mockImplementation(async (b: number, estimateId: number) => {
    for (const lead of leadStore.values()) if (lead.businessId === b && lead.estimateId === estimateId) return lead;
    return null;
  });
  mockedDb.getLeadByServiceRequestId.mockImplementation(async (b: number, jobId: number) => {
    for (const lead of leadStore.values()) if (lead.businessId === b && lead.serviceRequestId === jobId) return lead;
    return null;
  });
  mockedDb.createLead.mockImplementation(async (data: Parameters<typeof db.createLead>[0]) => {
    const id = ++leadSeq;
    const lead = makeLead({ ...data, id } as Partial<Lead>);
    leadStore.set(id, lead);
    return id;
  });
  mockedDb.updateLead.mockImplementation(async (_b: number, id: number, data: Partial<Lead>) => {
    const row = leadStore.get(id);
    if (!row) return null;
    const updated = { ...row, ...data };
    leadStore.set(id, updated);
    return updated;
  });
}

let postSeq = 200;
const postStore = new Map<number, SocialPost>();

function makePost(overrides: Partial<SocialPost> = {}): SocialPost {
  return {
    id: ++postSeq,
    businessId: 1,
    jobId: 1,
    photoKeys: ["1-aaa.png"],
    body: "Draft body",
    platforms: ["facebook"],
    status: "draft",
    scheduledFor: null,
    approvedByUserId: null,
    approvedAt: null,
    postedAt: null,
    providerPostId: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function installPostStore(posts: SocialPost[]) {
  postStore.clear();
  postSeq = 200;
  for (const post of posts) postStore.set(post.id, post);
  mockedDb.getSocialPostById.mockImplementation(async (_b: number, id: number) => postStore.get(id) ?? null);
  mockedDb.getSocialPosts.mockImplementation(async (_b: number) => [...postStore.values()]);
  mockedDb.createSocialPost.mockImplementation(async (data: Parameters<typeof db.createSocialPost>[0]) => {
    const id = ++postSeq;
    postStore.set(id, makePost({ ...data, id } as Partial<SocialPost>));
    return id;
  });
  mockedDb.updateSocialPost.mockImplementation(async (_b: number, id: number, data: Partial<SocialPost>) => {
    const row = postStore.get(id);
    if (!row) return null;
    const updated = { ...row, ...data };
    postStore.set(id, updated);
    return updated;
  });
}

let responseSeq = 300;
const responseStore = new Map<number, ReviewResponse>();

function makeResponse(overrides: Partial<ReviewResponse> = {}): ReviewResponse {
  return {
    id: ++responseSeq,
    businessId: 1,
    reviewId: 1,
    clientId: 1,
    serviceRequestId: 1,
    body: "Draft reply",
    status: "draft",
    approvedByUserId: null,
    approvedAt: null,
    sentAt: null,
    providerMessageId: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function installResponseStore(rows: ReviewResponse[]) {
  responseStore.clear();
  responseSeq = 300;
  for (const row of rows) responseStore.set(row.id, row);
  mockedDb.getReviewResponseById.mockImplementation(async (_b: number, id: number) => responseStore.get(id) ?? null);
  mockedDb.getReviewResponses.mockImplementation(async (_b: number) => [...responseStore.values()]);
  mockedDb.getOpenReviewResponseByReviewId.mockImplementation(async (_b: number, reviewId: number) => {
    for (const row of responseStore.values()) {
      if (row.reviewId === reviewId && (row.status === "draft" || row.status === "approved")) return row;
    }
    return null;
  });
  mockedDb.createReviewResponse.mockImplementation(async (data: Parameters<typeof db.createReviewResponse>[0]) => {
    const id = ++responseSeq;
    responseStore.set(id, makeResponse({ ...data, id } as Partial<ReviewResponse>));
    return id;
  });
  mockedDb.updateReviewResponse.mockImplementation(async (_b: number, id: number, data: Partial<ReviewResponse>) => {
    const row = responseStore.get(id);
    if (!row) return null;
    const updated = { ...row, ...data };
    responseStore.set(id, updated);
    return updated;
  });
}

const OPP: BidOpportunity = {
  id: 4,
  businessId: 1,
  sourceId: 2,
  title: "Courthouse lobby renovation",
  agency: "Wayne County",
  location: "Detroit, MI",
  state: "MI",
  serviceArea: [],
  description: "Lobby renovation",
  naicsCode: null,
  setAside: null,
  primeOrSub: "prime",
  gcName: null,
  bidDueAt: new Date("2026-12-16T19:00:00Z"),
  postedAt: null,
  estimatedValue: 250000,
  bondingRequired: true,
  licenseRequired: null,
  url: null,
  status: "bid",
  screeningNotes: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const JOB: ServiceRequest = {
  id: 1,
  businessId: 1,
  clientId: 1,
  technicianId: 1,
  categoryId: 1,
  title: "Fix leaking kitchen faucet",
  description: "Kitchen faucet drips constantly.",
  status: "completed",
  priority: "medium",
  scheduledDate: new Date("2026-01-01T00:00:00Z"),
  scheduledStartTime: "09:00",
  scheduledEndTime: "11:00",
  actualStartTime: null,
  actualEndTime: null,
  estimatedCost: "180.00",
  actualCost: "165.00",
  notes: null,
  completionNotes: "Replaced cartridge and supply lines. Leak resolved.",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
} as unknown as ServiceRequest;

// ===========================================================================
// Pure: pipeline rule table
// ===========================================================================

describe("pipeline rule table (pure)", () => {
  it.each([
    ["new", "opportunity_tracked", "bid"],
    ["contacted", "opportunity_tracked", "bid"],
    ["quoted", "opportunity_tracked", "bid"],
    ["bid", "opportunity_tracked", null],
    ["contract", "opportunity_tracked", null],
    ["won", "opportunity_tracked", null],
    ["lost", "opportunity_tracked", null],
    ["bid", "opportunity_won", "contract"],
    ["quoted", "opportunity_won", null],
    ["contract", "opportunity_won", null],
    ["won", "opportunity_won", null],
    ["bid", "estimate_approved", "contract"],
    ["quoted", "estimate_approved", "contract"],
    ["new", "estimate_approved", null],
    ["contract", "estimate_approved", null],
    ["won", "estimate_approved", null],
    ["bid", "job_created", "contract"],
    ["quoted", "job_created", null],
    ["won", "job_created", null],
    ["bid", "job_completed", "completed"],
    ["contract", "job_completed", "completed"],
    ["won", "job_completed", "completed"],
    ["new", "job_completed", null],
    ["quoted", "job_completed", null],
    ["completed", "job_completed", null],
    ["lost", "job_completed", null],
  ] as const)("nextPipelineStage(%s, %s) = %s", (current, event, expected) => {
    expect(nextPipelineStage(current, event)).toBe(expected);
  });

  it("never moves a lead backwards", () => {
    // A won lead never regresses to contract; a completed lead never moves.
    expect(nextPipelineStage("won", "opportunity_won")).toBeNull();
    expect(nextPipelineStage("won", "estimate_approved")).toBeNull();
    expect(nextPipelineStage("completed", "opportunity_tracked")).toBeNull();
    expect(nextPipelineStage("contract", "opportunity_tracked")).toBeNull();
  });
});

// ===========================================================================
// Pure: social post draft generator
// ===========================================================================

describe("buildSocialPostDraft (pure, deterministic)", () => {
  const full = {
    businessName: "HandyPro Demo Co.",
    serviceName: "Plumbing",
    jobTitle: "Fix leaking kitchen faucet",
    city: "Detroit",
    state: "MI",
    zipCode: "48208",
    photos: [
      { storageKey: "1-before.png", stage: "before" as const, caption: "Leak at the base" },
      { storageKey: "1-after.png", stage: "after" as const, caption: "New cartridge fitted" },
    ],
    platforms: ["facebook", "instagram"] as ("facebook" | "instagram")[],
  };

  it("builds a draft from real job data only, needsReview false", () => {
    const draft = buildSocialPostDraft({ ...full, platforms: ["facebook"] });
    expect(draft.needsReview).toBe(false);
    expect(draft.body).toContain("Plumbing");
    expect(draft.body).toContain("Detroit, MI");
    expect(draft.body).toContain("Before: 1-before.png");
    expect(draft.body).toContain("After: 1-after.png");
    expect(draft.photoKeys).toEqual(["1-before.png", "1-after.png"]);
  });

  it("never uses the client name, never invents a price, testimonial or metric", () => {
    const draft = buildSocialPostDraft(full);
    expect(draft.body).not.toContain("Marcus");
    expect(draft.body).not.toContain("Johnson");
    expect(draft.body).not.toMatch(/\$\d/);
    expect(draft.body.toLowerCase()).not.toContain("5-star");
    expect(draft.body.toLowerCase()).not.toContain("best");
    expect(draft.body.toLowerCase()).not.toContain("guarantee");
  });

  it("falls back to the job title when no service category is known", () => {
    const draft = buildSocialPostDraft({ ...full, serviceName: null });
    expect(draft.body).toContain("Fix leaking kitchen faucet");
    expect(draft.needsReview).toBe(false);
  });

  it("missing data becomes a named placeholder and needsReview true", () => {
    const draft = buildSocialPostDraft({
      businessName: "HandyPro Demo Co.",
      serviceName: null,
      jobTitle: null,
      city: null,
      state: null,
      zipCode: null,
      photos: [],
      platforms: ["facebook"],
    });
    expect(draft.needsReview).toBe(true);
    expect(draft.body).toContain("[service not recorded]");
    expect(draft.body).toContain("[location not recorded]");
    expect(draft.body).toContain("[no before photo yet]");
    expect(draft.body).toContain("[no after photo yet]");
    expect(draft.photoKeys).toEqual([]);
  });

  it("a missing after photo is a named placeholder, never an invented photo", () => {
    const draft = buildSocialPostDraft({
      ...full,
      photos: [{ storageKey: "1-before.png", stage: "before" as const, caption: null }],
    });
    expect(draft.needsReview).toBe(true);
    expect(draft.body).toContain("[no after photo yet]");
    expect(draft.photoKeys).toEqual(["1-before.png"]);
  });

  it("uses the ZIP when no city/state is on file", () => {
    const draft = buildSocialPostDraft({ ...full, city: null, state: null });
    expect(draft.body).toContain("48208");
    expect(draft.needsReview).toBe(false);
  });
});

// ===========================================================================
// Pure: review response templates
// ===========================================================================

describe("buildReviewResponseDraft (pure, deterministic)", () => {
  it("5 stars gets a thank-you draft naming the real job", () => {
    const draft = buildReviewResponseDraft({
      businessName: "HandyPro Demo Co.",
      rating: 5,
      feedback: "Fixed the leak fast and left everything clean.",
      jobTitle: "Fix leaking kitchen faucet",
    });
    expect(draft.needsReview).toBe(false);
    expect(draft.body).toContain("Thank you");
    expect(draft.body).toContain("Fix leaking kitchen faucet");
    expect(draft.body).not.toContain("contact us");
  });

  it("4 stars is positive too", () => {
    const draft = buildReviewResponseDraft({ businessName: "HandyPro Demo Co.", rating: 4, jobTitle: "Job" });
    expect(draft.body).toContain("Thank you");
  });

  it("2 stars gets a courteous contact-us draft with the real phone", () => {
    const draft = buildReviewResponseDraft({
      businessName: "HandyPro Demo Co.",
      rating: 2,
      feedback: "The crew scratched my hardwood floor and left a mess.",
      jobTitle: "Repaint master bedroom",
      businessPhone: "(313) 555-0100",
    });
    expect(draft.needsReview).toBe(false);
    expect(draft.body).toContain("(313) 555-0100");
    expect(draft.body).toContain("Repaint master bedroom");
    // Never admits fault for specifics not stated, never repeats the
    // customer's specifics back as an admission.
    expect(draft.body).not.toContain("scratched");
    expect(draft.body).not.toContain("hardwood");
    expect(draft.body).not.toContain("mess");
    expect(draft.body.toLowerCase()).not.toContain("our fault");
    expect(draft.body.toLowerCase()).not.toContain("we apologize for scratching");
  });

  it("1 star without contact details is a named placeholder + needsReview", () => {
    const draft = buildReviewResponseDraft({
      businessName: "HandyPro Demo Co.",
      rating: 1,
      feedback: "Not happy.",
      jobTitle: null,
    });
    expect(draft.needsReview).toBe(true);
    expect(draft.body).toContain("[no business phone or email on file]");
    expect(draft.body).toContain("your recent job");
  });
});

// ===========================================================================
// Pure: Google Business + social posting status
// ===========================================================================

describe("Google Business status (pure)", () => {
  it("reports not_configured with the exact three missing vars and liveVerified false", () => {
    const status = getGoogleBusinessStatus({});
    expect(status.configured).toBe(false);
    expect(status.missingVars).toEqual([...GOOGLE_BUSINESS_REQUIRED_ENV]);
    expect(status.liveVerified).toBe(false);
    expect(status.liveVerifiedAt).toBeNull();
  });

  it("is configured (not connected) when all three vars are present", () => {
    const status = getGoogleBusinessStatus({
      GOOGLE_BUSINESS_CLIENT_ID: "cid",
      GOOGLE_BUSINESS_CLIENT_SECRET: "csecret",
      GOOGLE_BUSINESS_LOCATION_ID: "locations/123",
    });
    expect(status.configured).toBe(true);
    expect(status.missingVars).toEqual([]);
    expect(status.liveVerified).toBe(false);
  });

  it("probe refuses honestly without a token or location", async () => {
    const noToken = await probeGoogleBusiness({ locationId: "locations/123" });
    expect(noToken.ok).toBe(false);
    expect(noToken.liveVerified).toBe(false);
    const noLocation = await probeGoogleBusiness({ accessToken: "tok" });
    expect(noLocation.ok).toBe(false);
  });

  it("probe verifies on a real 200 with mocked fetch", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ name: "locations/123" }) }) as never);
    const result = await probeGoogleBusiness({ accessToken: "tok", locationId: "locations/123", fetchImpl });
    expect(result.ok).toBe(true);
    expect(result.liveVerified).toBe(true);
    expect(result.liveVerifiedAt).not.toBeNull();
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://mybusinessbusinessinformation.googleapis.com/v1/locations/123",
      expect.objectContaining({ headers: { Authorization: "Bearer tok" } }),
    );
  });

  it("probe fails honestly on a non-2xx with mocked fetch", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 401, text: async () => "unauthorized" }) as never);
    const result = await probeGoogleBusiness({ accessToken: "tok", locationId: "locations/123", fetchImpl });
    expect(result.ok).toBe(false);
    expect(result.liveVerified).toBe(false);
    expect(result.message).toContain("401");
  });

  it("social posting status names the two provider tokens", () => {
    const status = getSocialPostingStatus({});
    expect(status.configured).toBe(false);
    expect(status.missingVars).toEqual(["FACEBOOK_PAGE_ACCESS_TOKEN", "INSTAGRAM_ACCESS_TOKEN"]);
    expect(status.liveVerified).toBe(false);
  });
});

// ===========================================================================
// Pipeline functions + router (mocked db)
// ===========================================================================

describe("pipeline — ensureBidLead + applyPipelineEvent", () => {
  beforeEach(() => {
    installLeadStore([]);
    mockedGetBidOpportunityById.mockResolvedValue(OPP);
  });

  it("ensureBidLead creates a bid lead with source bid, stage bid, and an arrival note", async () => {
    const { lead, created } = await ensureBidLead(1, 4);
    expect(created).toBe(true);
    expect(lead.source).toBe("bid");
    expect(lead.status).toBe("bid");
    expect(lead.bidOpportunityId).toBe(4);
    expect(lead.name).toBe("Wayne County");
    expect(lead.message).toContain("Bid opportunity #4");
    expect(lead.message).toContain("Courthouse lobby renovation");
    expect(lead.message).toContain("Wayne County");
  });

  it("ensureBidLead never duplicates: the second call links the existing lead", async () => {
    const first = await ensureBidLead(1, 4);
    const second = await ensureBidLead(1, 4);
    expect(second.created).toBe(false);
    expect(second.lead.id).toBe(first.lead.id);
    expect(leadStore.size).toBe(1);
  });

  it("ensureBidLead throws when the opportunity does not exist", async () => {
    mockedGetBidOpportunityById.mockResolvedValue(null);
    await expect(ensureBidLead(1, 999)).rejects.toThrow("not found");
  });

  it("applyPipelineEvent moves the stage and writes a note naming the driver", async () => {
    const lead = makeLead({ id: 101, status: "bid", source: "bid", bidOpportunityId: 4, message: "arrived via bid board" });
    installLeadStore([lead]);
    const result = await applyPipelineEvent(1, 101, "opportunity_won", { kind: "opportunity", id: 4 });
    expect(result?.changed).toBe(true);
    expect(result?.from).toBe("bid");
    expect(result?.to).toBe("contract");
    const stored = leadStore.get(101);
    expect(stored?.status).toBe("contract");
    expect(stored?.message).toContain("bid opportunity #4 marked won");
    expect(stored?.message).toContain("bid → contract");
  });

  it("applyPipelineEvent is idempotent: a second identical event changes nothing and writes no duplicate note", async () => {
    const lead = makeLead({ id: 101, status: "bid", source: "bid", bidOpportunityId: 4, message: "arrived" });
    installLeadStore([lead]);
    const first = await applyPipelineEvent(1, 101, "opportunity_won", { kind: "opportunity", id: 4 });
    const messageAfterFirst = leadStore.get(101)?.message ?? "";
    const second = await applyPipelineEvent(1, 101, "opportunity_won", { kind: "opportunity", id: 4 });
    expect(first?.changed).toBe(true);
    expect(second?.changed).toBe(false);
    expect(leadStore.get(101)?.message).toBe(messageAfterFirst);
  });

  it("applyPipelineEvent returns null for a missing lead", async () => {
    installLeadStore([]);
    await expect(applyPipelineEvent(1, 999, "job_completed", { kind: "job", id: 1 })).resolves.toBeNull();
  });
});

describe("pipeline router (mocked)", () => {
  beforeEach(() => {
    installLeadStore([]);
    mockedGetBidOpportunityById.mockResolvedValue(OPP);
  });

  it("forOpportunity creates the bid lead; a second call links it", async () => {
    const caller = callerFor(ownerUser);
    const first = await caller.pipeline.forOpportunity({ opportunityId: 4 });
    expect(first.created).toBe(true);
    expect(first.lead.status).toBe("bid");
    const second = await caller.pipeline.forOpportunity({ opportunityId: 4 });
    expect(second.created).toBe(false);
    expect(second.lead.id).toBe(first.lead.id);
  });

  it("forOpportunity on a missing opportunity is NOT_FOUND", async () => {
    mockedGetBidOpportunityById.mockResolvedValue(null);
    const caller = callerFor(ownerUser);
    await expectCode(caller.pipeline.forOpportunity({ opportunityId: 999 }), "NOT_FOUND");
  });

  it("applyEvent moves a lead and refuses a missing lead with NOT_FOUND", async () => {
    const lead = makeLead({ id: 101, status: "quoted" });
    installLeadStore([lead]);
    const caller = callerFor(ownerUser);
    const result = await caller.pipeline.applyEvent({
      leadId: 101,
      event: "estimate_approved",
      source: { kind: "estimate", id: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.to).toBe("contract");
    await expectCode(
      caller.pipeline.applyEvent({ leadId: 999, event: "job_completed", source: { kind: "job", id: 1 } }),
      "NOT_FOUND",
    );
  });

  it("applyEvent on another business's lead is NOT_FOUND", async () => {
    // The lead belongs to business 1; the caller is business 2.
    const lead = makeLead({ id: 101, status: "bid", businessId: 1 });
    installLeadStore([lead]);
    const caller = callerFor(b2OwnerUser);
    await expectCode(
      caller.pipeline.applyEvent({ leadId: 101, event: "job_completed", source: { kind: "job", id: 1 } }),
      "NOT_FOUND",
    );
  });
});

// ===========================================================================
// socialPosts router (mocked)
// ===========================================================================

describe("socialPosts router (mocked)", () => {
  beforeEach(() => {
    installPostStore([]);
    mockedDb.getServiceRequestById.mockResolvedValue(JOB);
    mockedDb.getBusinessSettings.mockResolvedValue({
      businessName: "HandyPro Demo Co.",
      phone: "(313) 555-0100",
      email: "office@demo.handyman",
      address: "1420 W Grand Blvd, Detroit, MI 48208",
      timezone: "America/New_York",
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    } as never);
    mockedDb.getClientById.mockResolvedValue({
      id: 1,
      name: "Marcus Johnson",
      city: "Detroit",
      state: "MI",
      zipCode: "48208",
    } as never);
    mockedDb.getServiceCategories.mockResolvedValue([{ id: 1, name: "Plumbing" }] as never);
    mockedDb.getJobPhotos.mockResolvedValue([
      { storageKey: "1-before.png", stage: "before", caption: "Leak" },
      { storageKey: "1-after.png", stage: "after", caption: "Fixed" },
    ] as never);
  });

  it("draft builds from the real job + photos, never the client name", async () => {
    const caller = callerFor(ownerUser);
    const { post, needsReview } = await caller.socialPosts.draft({ jobId: 1, platforms: ["facebook", "instagram"] });
    expect(post.status).toBe("draft");
    expect(post.jobId).toBe(1);
    expect(post.platforms).toEqual(["facebook", "instagram"]);
    expect(needsReview).toBe(false);
    expect(post.body).toContain("Plumbing");
    expect(post.body).toContain("Detroit, MI");
    expect(post.body).not.toContain("Marcus");
  });

  it("draft on a missing job is NOT_FOUND", async () => {
    mockedDb.getServiceRequestById.mockResolvedValue(null);
    const caller = callerFor(ownerUser);
    await expectCode(caller.socialPosts.draft({ jobId: 999, platforms: ["facebook"] }), "NOT_FOUND");
  });

  it("approval gate: draft -> approved -> post refuses not_configured, row stays approved", async () => {
    installPostStore([makePost({ id: 201, status: "draft" })]);
    const caller = callerFor(ownerUser);
    const approved = await caller.socialPosts.approve({ id: 201 });
    expect(approved?.status).toBe("approved");
    expect(approved?.approvedByUserId).toBe(1);
    expect(approved?.approvedAt).not.toBeNull();
    const result = await caller.socialPosts.post({ id: 201 });
    expect(result).toEqual({
      posted: false,
      reason: "not_configured",
      missingVars: ["FACEBOOK_PAGE_ACCESS_TOKEN", "INSTAGRAM_ACCESS_TOKEN"],
    });
    const stillApproved = await caller.socialPosts.get({ id: 201 });
    expect(stillApproved.status).toBe("approved");
  });

  it("post on a draft is BAD_REQUEST; approve on an approved row is BAD_REQUEST", async () => {
    installPostStore([makePost({ id: 201, status: "draft" }), makePost({ id: 202, status: "approved" })]);
    const caller = callerFor(ownerUser);
    await expectCode(caller.socialPosts.post({ id: 201 }), "BAD_REQUEST");
    await expectCode(caller.socialPosts.approve({ id: 202 }), "BAD_REQUEST");
  });

  it("schedule moves a draft to scheduled; decline works from approved", async () => {
    installPostStore([makePost({ id: 201, status: "draft" }), makePost({ id: 202, status: "approved" })]);
    const caller = callerFor(ownerUser);
    const scheduled = await caller.socialPosts.schedule({ id: 201, scheduledFor: new Date("2026-12-02T15:00:00Z") });
    expect(scheduled?.status).toBe("scheduled");
    const declined = await caller.socialPosts.decline({ id: 202 });
    expect(declined?.status).toBe("declined");
  });

  it("tech cannot approve/decline/schedule/post (FORBIDDEN); cross-tenant get is NOT_FOUND", async () => {
    installPostStore([makePost({ id: 201, status: "draft" })]);
    const tech = callerFor(techUser);
    await expectCode(tech.socialPosts.approve({ id: 201 }), "FORBIDDEN");
    await expectCode(tech.socialPosts.decline({ id: 201 }), "FORBIDDEN");
    await expectCode(tech.socialPosts.schedule({ id: 201, scheduledFor: new Date() }), "FORBIDDEN");
    await expectCode(tech.socialPosts.post({ id: 201 }), "FORBIDDEN");
    mockedDb.getSocialPostById.mockImplementation(async (b: number, id: number) =>
      b === 1 ? (postStore.get(id) ?? null) : null,
    );
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.socialPosts.get({ id: 201 }), "NOT_FOUND");
  });
});

// ===========================================================================
// reviewResponses router (mocked)
// ===========================================================================

describe("reviewResponses router (mocked)", () => {
  const REVIEW = {
    id: 1,
    businessId: 1,
    clientId: 1,
    serviceRequestId: 1,
    rating: 5,
    feedback: "Fixed the leak fast and left everything clean.",
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };

  beforeEach(() => {
    installResponseStore([]);
    mockedDb.getReviewById.mockResolvedValue(REVIEW as never);
    mockedDb.getBusinessSettings.mockResolvedValue({
      businessName: "HandyPro Demo Co.",
      phone: "(313) 555-0100",
      email: "office@demo.handyman",
    } as never);
    mockedDb.getServiceRequestById.mockResolvedValue(JOB);
  });

  it("draft creates a thank-you reply; a second draft returns the same row (no duplicate)", async () => {
    const caller = callerFor(ownerUser);
    const first = await caller.reviewResponses.draft({ reviewId: 1 });
    expect(first.created).toBe(true);
    expect(first.response.status).toBe("draft");
    expect(first.response.body).toContain("Thank you");
    expect(first.response.body).toContain("Fix leaking kitchen faucet");
    const second = await caller.reviewResponses.draft({ reviewId: 1 });
    expect(second.created).toBe(false);
    expect(second.response.id).toBe(first.response.id);
    expect(responseStore.size).toBe(1);
  });

  it("draft on a missing review is NOT_FOUND", async () => {
    mockedDb.getReviewById.mockResolvedValue(null);
    const caller = callerFor(ownerUser);
    await expectCode(caller.reviewResponses.draft({ reviewId: 999 }), "NOT_FOUND");
  });

  it("approval gate: draft -> approved -> send refuses not_configured, row stays approved", async () => {
    installResponseStore([makeResponse({ id: 301, status: "draft" })]);
    const caller = callerFor(ownerUser);
    const approved = await caller.reviewResponses.approve({ id: 301 });
    expect(approved?.status).toBe("approved");
    const result = await caller.reviewResponses.send({ id: 301 });
    expect(result).toEqual({
      sent: false,
      reason: "not_configured",
      missingVars: [
        "GOOGLE_BUSINESS_CLIENT_ID",
        "GOOGLE_BUSINESS_CLIENT_SECRET",
        "GOOGLE_BUSINESS_LOCATION_ID",
      ],
    });
    const stillApproved = await caller.reviewResponses.get({ id: 301 });
    expect(stillApproved.status).toBe("approved");
  });

  it("send on a draft is BAD_REQUEST; approve on an approved row is BAD_REQUEST", async () => {
    installResponseStore([makeResponse({ id: 301, status: "draft" }), makeResponse({ id: 302, status: "approved" })]);
    const caller = callerFor(ownerUser);
    await expectCode(caller.reviewResponses.send({ id: 301 }), "BAD_REQUEST");
    await expectCode(caller.reviewResponses.approve({ id: 302 }), "BAD_REQUEST");
  });

  it("tech cannot approve/decline/send (FORBIDDEN); cross-tenant get is NOT_FOUND", async () => {
    installResponseStore([makeResponse({ id: 301, status: "draft" })]);
    const tech = callerFor(techUser);
    await expectCode(tech.reviewResponses.approve({ id: 301 }), "FORBIDDEN");
    await expectCode(tech.reviewResponses.decline({ id: 301 }), "FORBIDDEN");
    await expectCode(tech.reviewResponses.send({ id: 301 }), "FORBIDDEN");
    mockedDb.getReviewResponseById.mockImplementation(async (b: number, id: number) =>
      b === 1 ? (responseStore.get(id) ?? null) : null,
    );
    const b2 = callerFor(b2OwnerUser);
    await expectCode(b2.reviewResponses.get({ id: 301 }), "NOT_FOUND");
  });
});

// ===========================================================================
// integrations router — sixth integration (mocked)
// ===========================================================================

describe("integrations router — google_business (mocked)", () => {
  it("statusAll reports six integrations, google_business not_configured with the exact vars", async () => {
    const caller = callerFor(ownerUser);
    const all = await caller.integrations.statusAll();
    expect(all).toHaveLength(6);
    const gb = all.find((r) => r.integration === "google_business");
    expect(gb).toBeDefined();
    expect(gb?.status).toBe("not_configured");
    expect(gb?.configured).toBe(false);
    expect(gb?.missingEnvVars).toEqual([
      "GOOGLE_BUSINESS_CLIENT_ID",
      "GOOGLE_BUSINESS_CLIENT_SECRET",
      "GOOGLE_BUSINESS_LOCATION_ID",
    ]);
    expect(gb?.liveVerified).toBe(false);
    for (const row of all) expect(row.liveVerified).toBe(false);
  });

  it("status google_business is configured (not connected) when env is present", async () => {
    process.env.GOOGLE_BUSINESS_CLIENT_ID = "cid";
    process.env.GOOGLE_BUSINESS_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_BUSINESS_LOCATION_ID = "locations/123";
    const caller = callerFor(ownerUser);
    const row = await caller.integrations.status({ integration: "google_business" });
    expect(row.status).toBe("configured");
    expect(row.configured).toBe(true);
    expect(row.liveVerified).toBe(false);
  });

  it("googleBusinessListing refuses honestly when unconfigured", async () => {
    const caller = callerFor(ownerUser);
    const check = await caller.integrations.googleBusinessListing();
    expect(check.ok).toBe(false);
    expect(check.reason).toBe("not_configured");
    expect(check.missingVars).toEqual([
      "GOOGLE_BUSINESS_CLIENT_ID",
      "GOOGLE_BUSINESS_CLIENT_SECRET",
      "GOOGLE_BUSINESS_LOCATION_ID",
    ]);
    expect(check.items).toEqual([]);
  });

  it("googleBusinessListing reports ready/missing items from real settings when configured", async () => {
    process.env.GOOGLE_BUSINESS_CLIENT_ID = "cid";
    process.env.GOOGLE_BUSINESS_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_BUSINESS_LOCATION_ID = "locations/123";
    mockedDb.getBusinessSettings.mockResolvedValue({
      businessName: "HandyPro Demo Co.",
      phone: "(313) 555-0100",
      email: "office@demo.handyman",
      address: "1420 W Grand Blvd, Detroit, MI 48208",
      timezone: "America/New_York",
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    } as never);
    mockedDb.getServiceCategories.mockResolvedValue([
      { id: 1, name: "Plumbing", isActive: true },
      { id: 2, name: "Electrical", isActive: true },
    ] as never);
    mockedDb.getAllJobPhotos.mockResolvedValue([{ id: 1 }, { id: 2 }] as never);
    const caller = callerFor(ownerUser);
    const check = await caller.integrations.googleBusinessListing();
    expect(check.ok).toBe(true);
    expect(check.locationId).toBe("locations/123");
    expect(check.readyCount).toBe(6);
    expect(check.missingCount).toBe(0);
    expect(check.items.find((i) => i.field === "services")?.value).toContain("Plumbing");
    expect(check.items.find((i) => i.field === "photos")?.value).toContain("2 job photo(s)");
    expect(check.note).toContain("Dry-run only");
  });

  it("googleBusinessListing flags missing phone and photos honestly", async () => {
    process.env.GOOGLE_BUSINESS_CLIENT_ID = "cid";
    process.env.GOOGLE_BUSINESS_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_BUSINESS_LOCATION_ID = "locations/123";
    mockedDb.getBusinessSettings.mockResolvedValue({
      businessName: "HandyPro Demo Co.",
      phone: null,
      email: null,
      address: "1420 W Grand Blvd",
      timezone: "America/New_York",
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
    } as never);
    mockedDb.getServiceCategories.mockResolvedValue([] as never);
    mockedDb.getAllJobPhotos.mockResolvedValue([] as never);
    const caller = callerFor(ownerUser);
    const check = await caller.integrations.googleBusinessListing();
    expect(check.ok).toBe(true);
    expect(check.readyCount).toBe(3);
    expect(check.missingCount).toBe(3);
    expect(check.items.find((i) => i.field === "phone")?.status).toBe("missing");
    expect(check.items.find((i) => i.field === "photos")?.status).toBe("missing");
  });

  it("testConnection google_business refuses honestly with no env", async () => {
    const caller = callerFor(ownerUser);
    const result = await caller.integrations.testConnection({ integration: "google_business" });
    expect(result.ok).toBe(false);
    expect(result.status).toBe("not_configured");
    expect(result.liveVerifiedAt).toBeNull();
  });

  it("tech cannot read statusAll or the listing check (FORBIDDEN)", async () => {
    const tech = callerFor(techUser);
    await expectCode(tech.integrations.statusAll(), "FORBIDDEN");
    await expectCode(tech.integrations.googleBusinessListing(), "FORBIDDEN");
  });
});
