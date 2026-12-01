/**
 * Phase 10D — live tests against the real dev database.
 *
 * No mocks here: real db + real routers. Skipped when DATABASE_URL is
 * not set. Every scratch row created is deleted in afterAll (tracked by
 * id, children first). Seeded rows are read, and where a test must
 * mutate one (the seeded social post / review response approval gate)
 * the status is restored to draft afterwards.
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import * as bidBoard from "../server/bidBoard";
import * as pipeline from "../server/pipeline";
import * as followUp from "../server/followUp";
import {
  bidOpportunities,
  businesses,
  clientReviews,
  clients,
  jobPhotos,
  jobSignatures,
  leads,
  messageDeliveries,
  clientCommunications,
  outboundMessages,
  reviewResponses,
  serviceRequests,
  socialPosts,
  users,
  estimates,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const RUN_ID = Date.now().toString(36);

function makeStaffCtx(
  businessId: number,
  role: "owner" | "admin" | "office" | "technician" = "owner",
  userId = businessId === 1 ? 1 : 6,
) {
  const user = {
    id: userId,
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

const scratchLeadIds: number[] = [];
const scratchOppIds: number[] = [];
const scratchPostIds: number[] = [];
const scratchResponseIds: number[] = [];
const scratchJobIds: number[] = [];
const scratchMessageIds: number[] = [];
const scratchEstimateIds: number[] = [];
const scratchBusinessIds: number[] = [];
const scratchUserIds: number[] = [];

async function cleanupScratch(): Promise<void> {
  const conn = await db.getDb();
  if (!conn) return;
  // Children first, then parents.
  for (const id of scratchMessageIds) {
    await conn.delete(messageDeliveries).where(eq(messageDeliveries.relatedId, id)).catch(() => undefined);
    await conn.delete(clientCommunications).where(eq(clientCommunications.relatedId, id)).catch(() => undefined);
    await conn.delete(outboundMessages).where(eq(outboundMessages.id, id)).catch(() => undefined);
  }
  for (const id of scratchResponseIds) {
    await conn.delete(reviewResponses).where(eq(reviewResponses.id, id)).catch(() => undefined);
  }
  for (const id of scratchPostIds) {
    await conn.delete(socialPosts).where(eq(socialPosts.id, id)).catch(() => undefined);
  }
  for (const id of scratchJobIds) {
    await conn.delete(jobPhotos).where(eq(jobPhotos.jobId, id)).catch(() => undefined);
    await conn.delete(jobSignatures).where(eq(jobSignatures.jobId, id)).catch(() => undefined);
    await conn.delete(clientReviews).where(eq(clientReviews.serviceRequestId, id)).catch(() => undefined);
    await conn.delete(serviceRequests).where(eq(serviceRequests.id, id)).catch(() => undefined);
  }
  for (const id of scratchEstimateIds) {
    // Estimates are referenced by leads (estimateId) — leads are
    // deleted below; delete the estimate row directly.
    await conn.delete(estimates).where(eq(estimates.id, id)).catch(() => undefined);
  }
  for (const id of scratchLeadIds) {
    await conn.delete(leads).where(eq(leads.id, id)).catch(() => undefined);
  }
  for (const id of scratchOppIds) {
    await conn.delete(bidOpportunities).where(eq(bidOpportunities.id, id)).catch(() => undefined);
  }
  for (const id of scratchBusinessIds) {
    await db.deleteTenantData(id).catch(() => undefined);
    await conn.delete(businesses).where(eq(businesses.id, id)).catch(() => undefined);
  }
  for (const id of scratchUserIds) {
    await conn.delete(users).where(eq(users.id, id)).catch(() => undefined);
  }
  scratchLeadIds.length = 0;
  scratchOppIds.length = 0;
  scratchPostIds.length = 0;
  scratchResponseIds.length = 0;
  scratchJobIds.length = 0;
  scratchMessageIds.length = 0;
  scratchEstimateIds.length = 0;
  scratchBusinessIds.length = 0;
  scratchUserIds.length = 0;
}

describe.skipIf(!hasDb)("phase10d live", () => {
  const b1 = appRouter.createCaller(makeStaffCtx(1, "owner"));
  const b2 = appRouter.createCaller(makeStaffCtx(2, "owner"));
  const tech = appRouter.createCaller(makeStaffCtx(1, "technician"));

  beforeAll(async () => {
    const conn = await db.getDb();
    expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
    await cleanupScratch();
  });

  afterAll(async () => {
    // Restore the two seeded approval-gate rows to draft in case a
    // test left them approved (the gate tests restore them inline,
    // this is a belt-and-braces pass).
    const posts = await db.getSocialPosts(1);
    for (const post of posts) {
      if (post.id === 1 && post.status !== "draft") {
        await db.updateSocialPost(1, 1, { status: "draft", approvedByUserId: null, approvedAt: null });
      }
    }
    const responses = await db.getReviewResponses(1);
    for (const row of responses) {
      if (row.id === 1 && row.status !== "draft") {
        await db.updateReviewResponse(1, 1, { status: "draft", approvedByUserId: null, approvedAt: null });
      }
    }
    await cleanupScratch();
  });

  // ------------------------------------------------------------------
  // Seed invariants (migration 0021 + seed)
  // ------------------------------------------------------------------

  it("seed carries the bid lead, real job photos, a social draft and a review draft", async () => {
    const bidLead = await db.getLeadByBidOpportunityId(1, 4);
    expect(bidLead).not.toBeNull();
    expect(bidLead?.source).toBe("bid");
    expect(bidLead?.status).toBe("bid");
    expect(bidLead?.name).toBe("Wayne County");
    expect(bidLead?.message).toContain("Bid opportunity #4");

    const photos = await db.getJobPhotos(1, 1);
    expect(photos.length).toBe(2);
    expect(photos.map((p) => p.stage).sort()).toEqual(["after", "before"]);

    const posts = await db.getSocialPosts(1);
    const seededPost = posts.find((p) => p.id === 1);
    expect(seededPost).toBeDefined();
    expect(seededPost?.status).toBe("draft");
    expect(seededPost?.jobId).toBe(1);
    expect(seededPost?.platforms).toEqual(["facebook", "instagram"]);
    expect(seededPost?.body).toContain("Detroit, MI");
    expect(seededPost?.body).not.toContain("Marcus");

    const responses = await db.getReviewResponses(1);
    const seededResponse = responses.find((r) => r.id === 1);
    expect(seededResponse).toBeDefined();
    expect(seededResponse?.status).toBe("draft");
    expect(seededResponse?.body).toContain("Thank you");
  });

  // ------------------------------------------------------------------
  // Bid -> lead wiring (live, real router)
  // ------------------------------------------------------------------

  it("bidBoard.markBid creates the bid lead once; a second call links the same lead", async () => {
    const oppId = await bidBoard.insertBidOpportunity({
      businessId: 1,
      sourceId: null,
      title: `10D test courthouse ${RUN_ID}`,
      agency: "Test County",
      location: "Detroit, MI",
      state: "MI",
      serviceArea: [],
      description: "Scratch opportunity for the 10D live test.",
      primeOrSub: "prime",
      bidDueAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      estimatedValue: 50000,
      bondingRequired: false,
      status: "new",
    });
    scratchOppIds.push(oppId);

    const first = await b1.bidBoard.markBid({ id: oppId });
    expect(first.opportunity.status).toBe("bid");
    expect(first.leadCreated).toBe(true);
    expect(first.lead?.source).toBe("bid");
    expect(first.lead?.status).toBe("bid");
    expect(first.lead?.bidOpportunityId).toBe(oppId);
    if (first.lead) scratchLeadIds.push(first.lead.id);

    const second = await b1.bidBoard.markBid({ id: oppId });
    expect(second.leadCreated).toBe(false);
    expect(second.lead?.id).toBe(first.lead?.id);
    const leadsForOpp = (await db.getLeadByBidOpportunityId(1, oppId)) ? 1 : 0;
    expect(leadsForOpp).toBe(1);
  });

  it("bidBoard.update to won moves the bid lead to contract with a note", async () => {
    const oppId = await bidBoard.insertBidOpportunity({
      businessId: 1,
      sourceId: null,
      title: `10D test library ${RUN_ID}`,
      agency: "Test County",
      location: "Detroit, MI",
      state: "MI",
      serviceArea: [],
      description: "Scratch opportunity for the 10D won test.",
      primeOrSub: "prime",
      bidDueAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      estimatedValue: 40000,
      bondingRequired: false,
      status: "bid",
    });
    scratchOppIds.push(oppId);
    const { lead } = await pipeline.ensureBidLead(1, oppId);
    scratchLeadIds.push(lead.id);
    expect(lead.status).toBe("bid");

    await b1.bidBoard.update({ id: oppId, status: "won" });
    const moved = await db.getLeadById(1, lead.id);
    expect(moved?.status).toBe("contract");
    expect(moved?.message).toContain(`bid opportunity #${oppId} marked won`);
    expect(moved?.message).toContain("bid → contract");
  });

  it("bidBoard.update to bid (from new) creates the bid lead via the status hook", async () => {
    const oppId = await bidBoard.insertBidOpportunity({
      businessId: 1,
      sourceId: null,
      title: `10D test school ${RUN_ID}`,
      agency: "Test County",
      location: "Detroit, MI",
      state: "MI",
      serviceArea: [],
      description: "Scratch opportunity for the 10D status-hook test.",
      primeOrSub: "prime",
      bidDueAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      estimatedValue: 30000,
      bondingRequired: false,
      status: "new",
    });
    scratchOppIds.push(oppId);
    await b1.bidBoard.update({ id: oppId, status: "bid" });
    const lead = await db.getLeadByBidOpportunityId(1, oppId);
    expect(lead).not.toBeNull();
    expect(lead?.status).toBe("bid");
    if (lead) scratchLeadIds.push(lead.id);
  });

  it("pipeline.applyEvent is idempotent live: the second identical event changes nothing", async () => {
    const leadId = await db.createLead({
      businessId: 1,
      source: "bid",
      name: "Idempotency County",
      status: "bid",
      message: "arrived via bid board",
    });
    scratchLeadIds.push(leadId);
    const first = await b1.pipeline.applyEvent({
      leadId,
      event: "opportunity_won",
      source: { kind: "opportunity", id: 4242 },
    });
    expect(first.changed).toBe(true);
    expect(first.to).toBe("contract");
    const messageAfterFirst = (await db.getLeadById(1, leadId))?.message ?? "";
    const second = await b1.pipeline.applyEvent({
      leadId,
      event: "opportunity_won",
      source: { kind: "opportunity", id: 4242 },
    });
    expect(second.changed).toBe(false);
    expect((await db.getLeadById(1, leadId))?.message).toBe(messageAfterFirst);
  });

  // ------------------------------------------------------------------
  // Estimate approve + job completion hooks (live, real db)
  // ------------------------------------------------------------------

  it("estimate approval moves a bid lead to contract (hook, live)", async () => {
    const estimateId = await db.createEstimate({
      businessId: 1,
      estimateNumber: `EST-10D-${RUN_ID}`,
      clientId: 1,
      title: "10D live test estimate",
      subtotal: "100.00",
      total: "100.00",
      status: "approved",
    });
    scratchEstimateIds.push(estimateId);
    const leadId = await db.createLead({
      businessId: 1,
      source: "bid",
      name: "Estimate County",
      status: "bid",
      estimateId,
      message: "arrived via bid board",
    });
    scratchLeadIds.push(leadId);

    await pipeline.onEstimateApproved(1, estimateId);
    const moved = await db.getLeadById(1, leadId);
    expect(moved?.status).toBe("contract");
    expect(moved?.message).toContain(`estimate #${estimateId} approved`);

    // Idempotent: a second approval writes no duplicate note.
    const messageAfterFirst = moved?.message ?? "";
    await pipeline.onEstimateApproved(1, estimateId);
    expect((await db.getLeadById(1, leadId))?.message).toBe(messageAfterFirst);
  });

  it("job completion via requests.update moves the lead to completed (router hook, live)", async () => {
    const jobId = await db.createServiceRequest({
      businessId: 1,
      clientId: 1,
      title: "10D live test job",
      description: "Scratch job for the 10D completion hook.",
      status: "in_progress",
      priority: "medium",
    });
    scratchJobIds.push(jobId);
    const leadId = await db.createLead({
      businessId: 1,
      source: "bid",
      name: "Completion County",
      status: "contract",
      serviceRequestId: jobId,
      message: "arrived via bid board",
    });
    scratchLeadIds.push(leadId);
    // Completion gate: a customer signature is required.
    await db.createJobSignature({
      businessId: 1,
      jobId,
      signerName: "Test Signer",
      signatureData: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    });

    await b1.requests.update({ id: jobId, status: "completed" });
    const moved = await db.getLeadById(1, leadId);
    expect(moved?.status).toBe("completed");
    expect(moved?.message).toContain(`job #${jobId} completed`);
    expect(moved?.message).toContain("contract → completed");
  });

  // ------------------------------------------------------------------
  // Auto-capture: lead-addressed follow-up send attempts write a lead note
  // ------------------------------------------------------------------

  it("a lead-addressed follow-up refusal is logged on the lead's notes", async () => {
    const leadId = await db.createLead({
      businessId: 1,
      source: "phone",
      name: "Follow-up Test",
      phone: "3135550177",
      status: "contacted",
      message: "arrived via phone call",
    });
    scratchLeadIds.push(leadId);
    const messageId = await followUp.createOutboundMessage({
      businessId: 1,
      kind: "estimate_followup",
      leadId,
      channel: "sms",
      recipientAddress: "+13135550177",
      body: "Hi, just following up on your estimate.",
      status: "approved",
    });
    scratchMessageIds.push(messageId);

    const result = await followUp.sendOutboundMessage(1, messageId);
    expect(result).toEqual({
      sent: false,
      reason: "not_configured",
      missingVars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"],
    });

    const deliveries = await db.listMessageDeliveries(1, { relatedId: messageId });
    expect(deliveries.length).toBeGreaterThanOrEqual(1);
    // messageDeliveries has no `outcome` column: a refusal is a row
    // with status "queued" and the refusal in `error`.
    expect(deliveries[0]?.status).toBe("queued");
    expect(deliveries[0]?.error).toContain("Send refused: twilio not configured");
    const lead = await db.getLeadById(1, leadId);
    expect(lead?.message).toContain("Follow-up (estimate_followup) via sms");
    expect(lead?.message).toContain("send refused — provider not configured");
  });

  // ------------------------------------------------------------------
  // Social posts — approval gate (live)
  // ------------------------------------------------------------------

  it("social post approval gate live: draft -> approved -> post refuses not_configured, row stays approved", async () => {
    const { post } = await b1.socialPosts.draft({ jobId: 1, platforms: ["facebook"] });
    scratchPostIds.push(post.id);
    expect(post.status).toBe("draft");
    expect(post.body).toContain("Detroit, MI");

    await expectCode(b1.socialPosts.post({ id: post.id }), "BAD_REQUEST");
    const approved = await b1.socialPosts.approve({ id: post.id });
    expect(approved?.status).toBe("approved");
    const result = await b1.socialPosts.post({ id: post.id });
    expect(result).toEqual({
      posted: false,
      reason: "not_configured",
      missingVars: ["FACEBOOK_PAGE_ACCESS_TOKEN", "INSTAGRAM_ACCESS_TOKEN"],
    });
    const stillApproved = await b1.socialPosts.get({ id: post.id });
    expect(stillApproved.status).toBe("approved");
    // Restore to draft so the seed stays clean for the next run.
    await db.updateSocialPost(1, post.id, { status: "draft", approvedByUserId: null, approvedAt: null });
  });

  it("social post schedule + decline live; tech FORBIDDEN on admin actions; cross-tenant NOT_FOUND", async () => {
    const { post } = await b1.socialPosts.draft({ jobId: 1, platforms: ["instagram"] });
    scratchPostIds.push(post.id);
    await expectCode(tech.socialPosts.approve({ id: post.id }), "FORBIDDEN");
    await expectCode(tech.socialPosts.post({ id: post.id }), "FORBIDDEN");
    await expectCode(b2.socialPosts.get({ id: post.id }), "NOT_FOUND");
    await expectCode(b2.socialPosts.approve({ id: post.id }), "NOT_FOUND");
    const scheduled = await b1.socialPosts.schedule({
      id: post.id,
      scheduledFor: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    expect(scheduled?.status).toBe("scheduled");
    const count = await b1.socialPosts.pendingCount();
    expect(count).toBeGreaterThanOrEqual(1);
    const declined = await b1.socialPosts.decline({ id: post.id });
    expect(declined?.status).toBe("declined");
  });

  // ------------------------------------------------------------------
  // Review responses — approval gate (live)
  // ------------------------------------------------------------------

  it("review response approval gate live: draft -> approved -> send refuses not_configured, row stays approved", async () => {
    const seeded = await db.getReviewResponses(1);
    const draftRow = seeded.find((r) => r.id === 1);
    expect(draftRow?.status).toBe("draft");
    await expectCode(b1.reviewResponses.send({ id: 1 }), "BAD_REQUEST");
    const approved = await b1.reviewResponses.approve({ id: 1 });
    expect(approved?.status).toBe("approved");
    const result = await b1.reviewResponses.send({ id: 1 });
    expect(result).toEqual({
      sent: false,
      reason: "not_configured",
      missingVars: [
        "GOOGLE_BUSINESS_CLIENT_ID",
        "GOOGLE_BUSINESS_CLIENT_SECRET",
        "GOOGLE_BUSINESS_LOCATION_ID",
      ],
    });
    const stillApproved = await b1.reviewResponses.get({ id: 1 });
    expect(stillApproved.status).toBe("approved");
    await db.updateReviewResponse(1, 1, { status: "draft", approvedByUserId: null, approvedAt: null });
  });

  it("review response draft is idempotent per review; tech FORBIDDEN; cross-tenant NOT_FOUND", async () => {
    const first = await b1.reviewResponses.draft({ reviewId: 1 });
    expect(first.created).toBe(false); // the seeded draft already exists
    expect(first.response.id).toBe(1);
    await expectCode(tech.reviewResponses.approve({ id: 1 }), "FORBIDDEN");
    await expectCode(tech.reviewResponses.send({ id: 1 }), "FORBIDDEN");
    await expectCode(b2.reviewResponses.get({ id: 1 }), "NOT_FOUND");
    await expectCode(b2.reviewResponses.draft({ reviewId: 1 }), "NOT_FOUND");
  });

  // ------------------------------------------------------------------
  // Google Business — live statusAll + listing check
  // ------------------------------------------------------------------

  it("statusAll is six live and googleBusinessListing refuses honestly when unconfigured", async () => {
    const all = await b1.integrations.statusAll();
    expect(all).toHaveLength(6);
    const gb = all.find((r) => r.integration === "google_business");
    expect(gb?.status).toBe("not_configured");
    expect(gb?.missingEnvVars).toEqual([
      "GOOGLE_BUSINESS_CLIENT_ID",
      "GOOGLE_BUSINESS_CLIENT_SECRET",
      "GOOGLE_BUSINESS_LOCATION_ID",
    ]);
    const check = await b1.integrations.googleBusinessListing();
    expect(check.ok).toBe(false);
    expect(check.reason).toBe("not_configured");
  });

  it("pipeline.forOpportunity on a missing opportunity is NOT_FOUND live", async () => {
    await expectCode(b1.pipeline.forOpportunity({ opportunityId: 999999 }), "NOT_FOUND");
  });

  // ------------------------------------------------------------------
  // deleteTenantData wipes the new tables (scratch business)
  // ------------------------------------------------------------------

  it("deleteTenantData wipes socialPosts and reviewResponses for the tenant", async () => {
    const businessId = await db.createBusiness({
      name: `10D Test ${RUN_ID}`,
      slug: `phase10d-test-${RUN_ID}`,
      timezone: "America/New_York",
      plan: "trial",
      status: "trialing",
      trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    });
    scratchBusinessIds.push(businessId);
    const clientId = await db.createClient({
      businessId,
      name: "Scratch Client",
      phone: "3135550144",
    });
    const jobId = await db.createServiceRequest({
      businessId,
      clientId,
      title: "Scratch job",
      status: "completed",
      priority: "medium",
    });
    const reviewId = await db.createClientReview({
      businessId,
      clientId,
      serviceRequestId: jobId,
      rating: 5,
      feedback: "Great work.",
    });
    const postId = await db.createSocialPost({
      businessId,
      jobId,
      photoKeys: [],
      body: "Scratch draft",
      platforms: ["facebook"],
      status: "draft",
    });
    const responseId = await db.createReviewResponse({
      businessId,
      reviewId,
      clientId,
      serviceRequestId: jobId,
      body: "Thank you!",
      status: "draft",
    });
    expect((await db.getSocialPosts(businessId)).length).toBe(1);
    expect((await db.getReviewResponses(businessId)).length).toBe(1);
    expect(postId).toBeGreaterThan(0);
    expect(responseId).toBeGreaterThan(0);

    await db.deleteTenantData(businessId);
    expect((await db.getSocialPosts(businessId)).length).toBe(0);
    expect((await db.getReviewResponses(businessId)).length).toBe(0);
    // The business row itself is deleted by cleanupScratch.
  });
});
