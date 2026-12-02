/**
 * Phase 10D (app) — pure helpers in lib/phase10d-utils.ts: pipeline
 * stage labels / order, lead source labels, note-history splitting,
 * manual-advance options (the pipeline.applyEvent rule table),
 * social-post / review-response status labels and approval-gate
 * button rules, pending-count display, schedule + draft-form
 * validation, post/send result labels (never a fake success),
 * Google Business honesty labels and listing-check summary. No DB,
 * no network — deterministic.
 *
 * Fixtures below are the real seeded rows (verified live against
 * :3000 on 2026-12-01): the social draft body for job 1 and the
 * review-reply body for review 1 — both must carry no client name
 * (the client on both is Marcus; the drafts name service + location
 * only, no consent flag exists).
 */
import { describe, it, expect } from "vitest";
import {
  GOOGLE_BUSINESS_REQUIRED_VARS,
  PIPELINE_ORDER,
  PIPELINE_STAGES,
  REVIEW_RESPONSE_STATUSES,
  SOCIAL_POST_STATUSES,
  canApproveReviewResponse,
  canApproveSocialPost,
  canDeclineReviewResponse,
  canDeclineSocialPost,
  canPostSocialPost,
  canScheduleSocialPost,
  canSendReviewResponse,
  formatShortDateTime,
  googleBusinessStatusLabel,
  lastPipelineNoteLine,
  leadSourceLabel,
  listingCheckSummary,
  mentionsName,
  nextPipelineEvents,
  parseScheduleDateTime,
  pendingSocialCountLabel,
  photoStageLabel,
  pipelineApplyResultLabel,
  pipelineNoteLines,
  pipelineStageLabel,
  reviewResponseSendResultLabel,
  reviewResponseStatusLabel,
  reviewStarsText,
  socialDraftResultLabel,
  socialPostPlatformLabel,
  socialPostResultLabel,
  socialPostStatusLabel,
  sortReviewResponses,
  sortSocialPosts,
  splitLeadNoteLines,
  validateDraftFromJobForm,
  validateScheduleForm,
  type ReviewResponseSendResult,
  type SocialPostResult,
} from "../lib/phase10d-utils";

/** Seeded social draft body (socialPosts id 1, job 1, live 2026-12-01). */
const SEEDED_SOCIAL_BODY =
  "Another Plumbing job wrapped up in Detroit, MI!\n\n— HandyPro Demo Co.\n\nBefore: 1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png\nAfter: 1-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png";

/** Seeded review reply body (reviewResponses id 1, review 1, live 2026-12-01). */
const SEEDED_REVIEW_BODY =
  "Thank you so much for the kind words about Fix leaking kitchen faucet! We're glad you're happy with the work, and we appreciate you taking the time to share it.\n\n— HandyPro Demo Co.";

/** Seeded bid lead arrival message (leads id 6, live 2026-12-01). */
const SEEDED_BID_LEAD_MESSAGE =
  'Bid opportunity #4: "Wayne County — Courthouse Lobby Renovation" — Wayne County, Detroit, MI (due 2026-12-16). Arrived via the bid board (prime opportunity).';

describe("pipeline stage labels and order", () => {
  it("labels every stage", () => {
    expect(pipelineStageLabel("new")).toBe("New");
    expect(pipelineStageLabel("contacted")).toBe("Contacted");
    expect(pipelineStageLabel("quoted")).toBe("Quoted");
    expect(pipelineStageLabel("bid")).toBe("Bid");
    expect(pipelineStageLabel("contract")).toBe("Contract");
    expect(pipelineStageLabel("won")).toBe("Won");
    expect(pipelineStageLabel("completed")).toBe("Completed");
    expect(pipelineStageLabel("lost")).toBe("Lost");
    expect(pipelineStageLabel("bogus")).toBe("bogus");
    expect(pipelineStageLabel(null)).toBe("Unknown");
  });

  it("orders forward stages without lost, and lists lost last", () => {
    expect([...PIPELINE_ORDER]).toEqual([
      "new",
      "contacted",
      "quoted",
      "bid",
      "contract",
      "won",
      "completed",
    ]);
    expect([...PIPELINE_STAGES]).toEqual([...PIPELINE_ORDER, "lost"]);
    expect(PIPELINE_ORDER).not.toContain("lost");
  });

  it("labels every lead source, including bid", () => {
    expect(leadSourceLabel("booking")).toBe("Booking");
    expect(leadSourceLabel("portal")).toBe("Portal");
    expect(leadSourceLabel("manual")).toBe("Manual");
    expect(leadSourceLabel("instant_quote")).toBe("Instant quote");
    expect(leadSourceLabel("phone")).toBe("Phone");
    expect(leadSourceLabel("bid")).toBe("Bid board");
    expect(leadSourceLabel(null)).toBe("Unknown");
  });
});

describe("lead note history (the audit trail in the message field)", () => {
  const message =
    "Bid opportunity #4: \"Wayne County — Courthouse Lobby Renovation\" — Wayne County, Detroit, MI (due 2026-12-16). Arrived via the bid board (prime opportunity).\n" +
    "[2026-12-01] Pipeline: bid opportunity #4 marked won — stage bid → contract.\n" +
    "[2026-12-02] Pipeline: job #7 completed — stage contract → completed.\n";

  it("splits the message into verbatim lines", () => {
    expect(splitLeadNoteLines(message)).toHaveLength(3);
    expect(splitLeadNoteLines(message)[0]).toBe(SEEDED_BID_LEAD_MESSAGE);
    expect(splitLeadNoteLines(null)).toEqual([]);
    expect(splitLeadNoteLines("")).toEqual([]);
  });

  it("keeps only the dated audit lines, verbatim", () => {
    const lines = pipelineNoteLines(message);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("[2026-12-01] Pipeline: bid opportunity #4 marked won — stage bid → contract.");
    expect(lines[1]).toContain("job #7 completed");
    expect(pipelineNoteLines(SEEDED_BID_LEAD_MESSAGE)).toEqual([]);
  });

  it("returns the most recent dated line, or null", () => {
    expect(lastPipelineNoteLine(message)).toContain("job #7 completed");
    expect(lastPipelineNoteLine(SEEDED_BID_LEAD_MESSAGE)).toBeNull();
    expect(lastPipelineNoteLine(null)).toBeNull();
  });
});

describe("manual pipeline advance options (pipeline.applyEvent rule table)", () => {
  const base = { status: "bid", bidOpportunityId: 4, estimateId: null, serviceRequestId: null };

  it("offers opportunity_won for a bid lead with a linked opportunity", () => {
    const options = nextPipelineEvents(base);
    expect(options.map((o) => o.event)).toEqual(["opportunity_won"]);
    expect(options[0].source).toEqual({ kind: "opportunity", id: 4 });
    expect(options[0].label).toBe("Mark opportunity won");
  });

  it("offers opportunity_tracked for new/contacted/quoted leads with an opportunity", () => {
    for (const status of ["new", "contacted", "quoted"]) {
      const options = nextPipelineEvents({ ...base, status });
      expect(options.map((o) => o.event)).toEqual(["opportunity_tracked"]);
      expect(options[0].source).toEqual({ kind: "opportunity", id: 4 });
    }
  });

  it("offers estimate_approved for quoted/bid leads with a linked estimate", () => {
    expect(
      nextPipelineEvents({ status: "quoted", bidOpportunityId: null, estimateId: 9, serviceRequestId: null }).map(
        (o) => o.event,
      ),
    ).toEqual(["estimate_approved"]);
    expect(
      nextPipelineEvents({ status: "bid", bidOpportunityId: null, estimateId: 9, serviceRequestId: null }).map(
        (o) => o.event,
      ),
    ).toEqual(["estimate_approved"]);
  });

  it("offers job_created and job_completed for a bid lead with a linked job", () => {
    expect(
      nextPipelineEvents({ status: "bid", bidOpportunityId: null, estimateId: null, serviceRequestId: 7 }).map(
        (o) => o.event,
      ),
    ).toEqual(["job_created", "job_completed"]);
    expect(
      nextPipelineEvents({ status: "won", bidOpportunityId: null, estimateId: null, serviceRequestId: 7 }).map(
        (o) => o.event,
      ),
    ).toEqual(["job_completed"]);
  });

  it("offers nothing for lost/completed leads or leads with no linked records", () => {
    expect(nextPipelineEvents({ ...base, status: "lost" })).toEqual([]);
    expect(nextPipelineEvents({ ...base, status: "completed" })).toEqual([]);
    expect(
      nextPipelineEvents({
        status: "bid",
        bidOpportunityId: null,
        estimateId: null,
        serviceRequestId: null,
      }),
    ).toEqual([]);
    expect(
      nextPipelineEvents({ status: "new", bidOpportunityId: null, estimateId: null, serviceRequestId: null }),
    ).toEqual([]);
  });

  it("labels apply results honestly — changed vs no change", () => {
    expect(pipelineApplyResultLabel({ changed: true, from: "bid", to: "contract" })).toContain(
      "Moved from Bid to Contract",
    );
    expect(pipelineApplyResultLabel({ changed: true, from: "bid", to: "contract" })).toContain(
      "dated note",
    );
    expect(pipelineApplyResultLabel({ changed: false, from: "contract", to: "contract" })).toContain(
      "No change",
    );
  });
});

describe("social post labels", () => {
  it("labels every status", () => {
    expect(socialPostStatusLabel("draft")).toBe("Draft");
    expect(socialPostStatusLabel("scheduled")).toBe("Scheduled");
    expect(socialPostStatusLabel("approved")).toBe("Approved");
    expect(socialPostStatusLabel("posted")).toBe("Posted");
    expect(socialPostStatusLabel("declined")).toBe("Declined");
    expect(socialPostStatusLabel(null)).toBe("Unknown");
  });

  it("lists all five statuses", () => {
    expect([...SOCIAL_POST_STATUSES]).toEqual(["draft", "scheduled", "approved", "posted", "declined"]);
  });

  it("labels platforms and photo stages", () => {
    expect(socialPostPlatformLabel("facebook")).toBe("Facebook");
    expect(socialPostPlatformLabel("instagram")).toBe("Instagram");
    expect(photoStageLabel("before")).toBe("Before");
    expect(photoStageLabel("during")).toBe("During");
    expect(photoStageLabel("after")).toBe("After");
  });
});

describe("social post approval-gate button enablement", () => {
  it("approve is allowed only from draft or scheduled", () => {
    expect(canApproveSocialPost("draft")).toBe(true);
    expect(canApproveSocialPost("scheduled")).toBe(true);
    for (const s of ["approved", "posted", "declined", null]) {
      expect(canApproveSocialPost(s)).toBe(false);
    }
  });

  it("decline is allowed from draft, scheduled or approved", () => {
    expect(canDeclineSocialPost("draft")).toBe(true);
    expect(canDeclineSocialPost("scheduled")).toBe(true);
    expect(canDeclineSocialPost("approved")).toBe(true);
    for (const s of ["posted", "declined", null]) {
      expect(canDeclineSocialPost(s)).toBe(false);
    }
  });

  it("schedule is allowed only from draft", () => {
    expect(canScheduleSocialPost("draft")).toBe(true);
    for (const s of ["scheduled", "approved", "posted", "declined", null]) {
      expect(canScheduleSocialPost(s)).toBe(false);
    }
  });

  it("post is allowed ONLY when approved — the hard gate", () => {
    expect(canPostSocialPost("approved")).toBe(true);
    for (const s of ["draft", "scheduled", "posted", "declined", null]) {
      expect(canPostSocialPost(s)).toBe(false);
    }
  });

  it("sorts scheduled posts first, then newest first", () => {
    const posts = [
      { id: 1, status: "draft", createdAt: new Date("2026-12-01T10:00:00Z") },
      { id: 2, status: "scheduled", createdAt: new Date("2026-11-30T10:00:00Z") },
      { id: 3, status: "approved", createdAt: new Date("2026-12-01T11:00:00Z") },
      { id: 4, status: "scheduled", createdAt: new Date("2026-12-01T09:00:00Z") },
    ];
    expect(sortSocialPosts(posts).map((p) => p.id)).toEqual([4, 2, 3, 1]);
  });
});

describe("social pending count display", () => {
  it("labels the scheduled count", () => {
    expect(pendingSocialCountLabel(0)).toBe("Nothing scheduled");
    expect(pendingSocialCountLabel(1)).toBe("Scheduled: 1");
    expect(pendingSocialCountLabel(4)).toBe("Scheduled: 4");
  });
});

describe("social post result labels", () => {
  it("never fakes a post on an unconfigured refusal", () => {
    const refused: SocialPostResult = {
      posted: false,
      reason: "not_configured",
      missingVars: ["FACEBOOK_PAGE_ACCESS_TOKEN", "INSTAGRAM_ACCESS_TOKEN"],
    };
    const label = socialPostResultLabel(refused);
    expect(label).toContain("Not posted");
    expect(label).toContain("FACEBOOK_PAGE_ACCESS_TOKEN");
    expect(label).toContain("stays approved");
    expect(label).not.toContain("Posted —");
  });

  it("labels a real post", () => {
    expect(socialPostResultLabel({ posted: true, providerPostId: "123" })).toContain("Posted —");
  });

  it("labels draft results, flagging placeholders for review", () => {
    expect(socialDraftResultLabel({ needsReview: true })).toContain("placeholders");
    expect(socialDraftResultLabel({ needsReview: false })).toContain("Draft created");
  });
});

describe("schedule form validation", () => {
  it("accepts a valid date and time", () => {
    expect(validateScheduleForm({ date: "2026-12-05", time: "09:30" })).toEqual([]);
    const parsed = parseScheduleDateTime({ date: "2026-12-05", time: "09:30" });
    expect(parsed).not.toBeNull();
    // Wall-clock assertion: the parsed instant is 09:30 in the operator's
    // local timezone. The old toISOString() check only passed under TZ=UTC
    // (09:30 EST is 14:30Z) and failed deterministically in America/New_York.
    expect(parsed?.getFullYear()).toBe(2026);
    expect(parsed?.getMonth()).toBe(11);
    expect(parsed?.getDate()).toBe(5);
    expect(parsed?.getHours()).toBe(9);
    expect(parsed?.getMinutes()).toBe(30);
  });

  it("rejects bad dates and times", () => {
    expect(validateScheduleForm({ date: "12/05/2026", time: "09:30" })).toContain(
      "Date must be YYYY-MM-DD, e.g. 2026-12-05.",
    );
    expect(validateScheduleForm({ date: "2026-12-05", time: "9:30am" })).toContain(
      "Time must be HH:MM (24-hour, e.g. 09:30).",
    );
    expect(validateScheduleForm({ date: "2026-12-05", time: "25:00" })).toHaveLength(1);
    expect(parseScheduleDateTime({ date: "bad", time: "09:30" })).toBeNull();
  });
});

describe("draft-from-job form validation", () => {
  it("accepts a job and one or two platforms", () => {
    expect(validateDraftFromJobForm({ jobId: 1, platforms: ["facebook"] })).toEqual([]);
    expect(validateDraftFromJobForm({ jobId: 1, platforms: ["facebook", "instagram"] })).toEqual([]);
  });

  it("requires a job and at least one valid platform", () => {
    expect(validateDraftFromJobForm({ jobId: null, platforms: ["facebook"] })).toContain(
      "Pick a job to draft from.",
    );
    expect(validateDraftFromJobForm({ jobId: 1, platforms: [] })).toContain(
      "Pick at least one platform.",
    );
    expect(validateDraftFromJobForm({ jobId: 1, platforms: ["facebook", "instagram", "tiktok"] })).toContain(
      "Pick at most two platforms.",
    );
    expect(validateDraftFromJobForm({ jobId: 1, platforms: ["tiktok"] })).toContain(
      "Platforms are Facebook and Instagram only.",
    );
  });
});

describe("no client name in social drafts", () => {
  it("the seeded draft names the service and location, never the client", () => {
    // The client on job 1 is Marcus — the draft must not name him.
    expect(mentionsName(SEEDED_SOCIAL_BODY, "Marcus")).toBe(false);
    expect(SEEDED_SOCIAL_BODY).toContain("Plumbing");
    expect(SEEDED_SOCIAL_BODY).toContain("Detroit, MI");
    expect(SEEDED_SOCIAL_BODY).toContain("HandyPro Demo Co.");
  });

  it("mentionsName matches whole words, case-insensitively", () => {
    expect(mentionsName("Another Plumbing job in Detroit!", "plumbing")).toBe(true);
    expect(mentionsName("Another Plumbing job in Detroit!", "Plumb")).toBe(false);
    expect(mentionsName("Marcus fixed it", "Marcus")).toBe(true);
    expect(mentionsName(null, "Marcus")).toBe(false);
    expect(mentionsName("text", null)).toBe(false);
  });

  it("the seeded review reply names the job, not the client", () => {
    expect(mentionsName(SEEDED_REVIEW_BODY, "Marcus")).toBe(false);
    expect(SEEDED_REVIEW_BODY).toContain("Fix leaking kitchen faucet");
  });
});

describe("review response labels", () => {
  it("labels every status", () => {
    expect(reviewResponseStatusLabel("draft")).toBe("Draft");
    expect(reviewResponseStatusLabel("approved")).toBe("Approved");
    expect(reviewResponseStatusLabel("sent")).toBe("Sent");
    expect(reviewResponseStatusLabel("declined")).toBe("Declined");
    expect(reviewResponseStatusLabel(null)).toBe("Unknown");
  });

  it("lists all four statuses", () => {
    expect([...REVIEW_RESPONSE_STATUSES]).toEqual(["draft", "approved", "sent", "declined"]);
  });

  it("renders the rating as stars text", () => {
    expect(reviewStarsText(5)).toBe("5 of 5 stars");
    expect(reviewStarsText(2)).toBe("2 of 5 stars");
    expect(reviewStarsText(null)).toBe("No rating");
  });
});

describe("review response approval-gate button enablement", () => {
  it("approve is allowed only from draft", () => {
    expect(canApproveReviewResponse("draft")).toBe(true);
    for (const s of ["approved", "sent", "declined", null]) {
      expect(canApproveReviewResponse(s)).toBe(false);
    }
  });

  it("decline is allowed from draft or approved", () => {
    expect(canDeclineReviewResponse("draft")).toBe(true);
    expect(canDeclineReviewResponse("approved")).toBe(true);
    for (const s of ["sent", "declined", null]) {
      expect(canDeclineReviewResponse(s)).toBe(false);
    }
  });

  it("send is allowed ONLY when approved — the hard gate", () => {
    expect(canSendReviewResponse("approved")).toBe(true);
    for (const s of ["draft", "sent", "declined", null]) {
      expect(canSendReviewResponse(s)).toBe(false);
    }
  });

  it("sorts drafts first, then newest first", () => {
    const responses = [
      { id: 1, status: "approved", createdAt: new Date("2026-12-01T10:00:00Z") },
      { id: 2, status: "draft", createdAt: new Date("2026-11-30T10:00:00Z") },
      { id: 3, status: "draft", createdAt: new Date("2026-12-01T11:00:00Z") },
    ];
    expect(sortReviewResponses(responses).map((r) => r.id)).toEqual([3, 2, 1]);
  });
});

describe("review response send result labels", () => {
  it("never fakes a send on an unconfigured refusal", () => {
    const refused: ReviewResponseSendResult = {
      sent: false,
      reason: "not_configured",
      missingVars: ["GOOGLE_BUSINESS_CLIENT_ID", "GOOGLE_BUSINESS_CLIENT_SECRET", "GOOGLE_BUSINESS_LOCATION_ID"],
    };
    const label = reviewResponseSendResultLabel(refused);
    expect(label).toContain("Not sent");
    expect(label).toContain("GOOGLE_BUSINESS_CLIENT_ID");
    expect(label).toContain("stays approved");
    expect(label).not.toContain("Sent —");
  });

  it("labels a real send", () => {
    expect(reviewResponseSendResultLabel({ sent: true, providerMessageId: "abc" })).toContain("Sent —");
  });
});

describe("Google Business honesty label", () => {
  it("names the exact missing vars when not configured", () => {
    expect(
      googleBusinessStatusLabel({
        configured: false,
        status: "not_configured",
        missingVars: [...GOOGLE_BUSINESS_REQUIRED_VARS],
        liveVerifiedAt: null,
      }),
    ).toBe(
      "Not connected — missing: GOOGLE_BUSINESS_CLIENT_ID, GOOGLE_BUSINESS_CLIENT_SECRET, GOOGLE_BUSINESS_LOCATION_ID",
    );
  });

  it("never says Connected without a live verification", () => {
    expect(
      googleBusinessStatusLabel({ configured: true, status: "configured", missingVars: [], liveVerifiedAt: null }),
    ).toBe("Configured — not yet verified by a live probe");
    expect(
      googleBusinessStatusLabel({
        configured: true,
        status: "configured",
        missingVars: [],
        liveVerifiedAt: new Date("2026-12-01T10:00:00Z"),
      }),
    ).toContain("Connected — verified");
  });

  it("formats short date-times without Invalid Date", () => {
    expect(formatShortDateTime(null)).toBe("—");
    expect(formatShortDateTime("not a date")).toBe("—");
    expect(formatShortDateTime(new Date("2026-12-01T10:00:00Z"))).toContain("2026");
  });
});

describe("listing check summary", () => {
  it("reports ready/missing counts when the dry run ran", () => {
    expect(listingCheckSummary({ ok: true, readyCount: 4, missingCount: 2 })).toBe(
      "Ready 4 of 6 — 2 missing.",
    );
    expect(listingCheckSummary({ ok: true, readyCount: 6, missingCount: 0 })).toBe(
      "Ready 6 of 6 — 0 missing.",
    );
  });

  it("says unavailable honestly when unconfigured", () => {
    expect(
      listingCheckSummary({ ok: false, reason: "not_configured", readyCount: 0, missingCount: 0 }),
    ).toBe("Listing check unavailable — Google Business is not configured.");
  });
});
