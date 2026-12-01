/**
 * Phase 10A (app) — pure helpers in lib/phase10a-utils.ts: opportunity
 * status labels, due-date urgency, sort/filter, screening-reason
 * display, whole-dollar money, source honesty labels, manual-entry
 * and bid-profile form validation, profile summary. No DB, no
 * network — deterministic.
 */
import { describe, it, expect } from "vitest";
import {
  oppStatusLabel,
  isScreeningStage,
  isPipelineStage,
  primeOrSubLabel,
  sourceKindLabel,
  daysUntilDue,
  dueUrgency,
  dueRelativeLabel,
  formatDueDate,
  sortOpportunitiesByDue,
  filterOpportunities,
  screeningReasons,
  screeningSummary,
  formatWholeDollars,
  parseWholeDollars,
  sourceConfiguredLabel,
  validateOpportunityForm,
  validateBidProfileForm,
  normalizeChipList,
  describeBidProfile,
  type OpportunityFormInput,
  type BidProfileFormInput,
} from "../lib/phase10a-utils";

const NOW = new Date("2026-12-01T12:00:00Z");

describe("opportunity status labels", () => {
  it("labels every status", () => {
    expect(oppStatusLabel("new")).toBe("New");
    expect(oppStatusLabel("screened_in")).toBe("Screened in");
    expect(oppStatusLabel("screened_out")).toBe("Screened out");
    expect(oppStatusLabel("bid")).toBe("Bid");
    expect(oppStatusLabel("won")).toBe("Won");
    expect(oppStatusLabel("lost")).toBe("Lost");
    expect(oppStatusLabel("expired")).toBe("Expired");
    expect(oppStatusLabel("nope")).toBe("nope");
    expect(oppStatusLabel(null)).toBe("Unknown");
  });

  it("classifies screening vs pipeline stages (server re-screen rule)", () => {
    for (const s of ["new", "screened_in", "screened_out"]) {
      expect(isScreeningStage(s)).toBe(true);
      expect(isPipelineStage(s)).toBe(false);
    }
    for (const s of ["bid", "won", "lost", "expired"]) {
      expect(isScreeningStage(s)).toBe(false);
      expect(isPipelineStage(s)).toBe(true);
    }
  });

  it("labels prime/sub and source kinds", () => {
    expect(primeOrSubLabel("prime")).toBe("Prime");
    expect(primeOrSubLabel("sub")).toBe("Sub");
    expect(sourceKindLabel("sam_gov")).toBe("SAM.gov");
    expect(sourceKindLabel("manual")).toBe("Manual entry");
    expect(sourceKindLabel("state")).toBe("State board");
    expect(sourceKindLabel("gc")).toBe("General contractor");
  });
});

describe("due-date urgency", () => {
  it("classifies overdue / due soon (<=7d) / upcoming", () => {
    expect(dueUrgency("2026-11-30T12:00:00Z", NOW)).toBe("overdue");
    expect(dueUrgency("2026-12-01T12:00:00Z", NOW)).toBe("due_soon");
    expect(dueUrgency("2026-12-08T12:00:00Z", NOW)).toBe("due_soon");
    expect(dueUrgency("2026-12-09T12:00:00Z", NOW)).toBe("upcoming");
    expect(dueUrgency(null, NOW)).toBeNull();
    expect(dueUrgency("not-a-date", NOW)).toBeNull();
  });

  it("counts whole days until due (negative when overdue)", () => {
    expect(daysUntilDue("2026-12-06T12:00:00Z", NOW)).toBe(5);
    expect(daysUntilDue("2026-11-29T12:00:00Z", NOW)).toBe(-2);
    expect(daysUntilDue(null, NOW)).toBeNull();
  });

  it("writes relative due labels", () => {
    expect(dueRelativeLabel("2026-11-30T12:00:00Z", NOW)).toBe("Overdue by 1 day");
    expect(dueRelativeLabel("2026-11-28T12:00:00Z", NOW)).toBe("Overdue by 3 days");
    expect(dueRelativeLabel("2026-12-01T18:00:00Z", NOW)).toBe("Due today");
    expect(dueRelativeLabel("2026-12-02T12:00:00Z", NOW)).toBe("Due tomorrow");
    expect(dueRelativeLabel("2026-12-06T12:00:00Z", NOW)).toBe("Due in 5 days");
    expect(dueRelativeLabel(null, NOW)).toBe("No due date");
  });

  it("formats a due date, dash when missing", () => {
    expect(formatDueDate("2026-12-12T14:00:00Z")).toContain("Dec 12, 2026");
    expect(formatDueDate(null)).toBe("—");
    expect(formatDueDate("garbage")).toBe("—");
  });
});

describe("sort + filter", () => {
  const opps = [
    { id: 3, status: "screened_out", bidDueAt: "2026-12-13T00:00:00Z" },
    { id: 1, status: "screened_in", bidDueAt: "2026-12-06T00:00:00Z" },
    { id: 2, status: "bid", bidDueAt: "2026-12-11T00:00:00Z" },
  ];

  it("sorts by bidDueAt ascending", () => {
    expect(sortOpportunitiesByDue(opps).map((o) => o.id)).toEqual([1, 2, 3]);
  });

  it("filters by status, all passes everything through", () => {
    expect(filterOpportunities(opps, "all")).toHaveLength(3);
    expect(filterOpportunities(opps, "screened_out").map((o) => o.id)).toEqual([3]);
    expect(filterOpportunities(opps, "won")).toHaveLength(0);
  });
});

describe("screening-reason display", () => {
  it("splits server '; '-joined notes into reasons", () => {
    expect(
      screeningReasons("Outside service area: OH is not in the profile's service states (MI); License mismatch"),
    ).toEqual([
      "Outside service area: OH is not in the profile's service states (MI)",
      "License mismatch",
    ]);
    expect(screeningReasons(null)).toEqual([]);
    expect(screeningReasons("")).toEqual([]);
  });

  it("summarises the verdict: first out-reason, or the in-line", () => {
    expect(
      screeningSummary("screened_out", "Outside service area: OH is not in the profile's service states (MI)"),
    ).toBe("Outside service area: OH is not in the profile's service states (MI)");
    expect(screeningSummary("screened_out", null)).toBe("Screened out (no reason recorded)");
    expect(screeningSummary("screened_in", null)).toBe("Screened in — passed all checks");
    expect(screeningSummary("bid", null)).toBe("Bid");
  });
});

describe("whole-dollar money", () => {
  it("formats whole dollars with commas, no cents", () => {
    expect(formatWholeDollars(120000)).toBe("$120,000");
    expect(formatWholeDollars(0)).toBe("$0");
    expect(formatWholeDollars(null)).toBe("—");
    expect(formatWholeDollars("garbage")).toBe("—");
  });

  it("parses '$120,000' and plain digits, rejects junk", () => {
    expect(parseWholeDollars("$120,000")).toBe(120000);
    expect(parseWholeDollars("85000")).toBe(85000);
    expect(parseWholeDollars("")).toBeNull();
    expect(parseWholeDollars("12.50")).toBeNull();
    expect(parseWholeDollars("abc")).toBeNull();
  });
});

describe("source honesty labels", () => {
  it("never calls an unconfigured SAM.gov source connected", () => {
    expect(
      sourceConfiguredLabel({
        kind: "sam_gov",
        configured: false,
        missingVars: ["SAM_API_KEY"],
        liveVerified: false,
        liveVerifiedAt: null,
      }),
    ).toBe("Not connected — SAM_API_KEY missing");
  });

  it("calls a keyed-but-unverified SAM.gov source unverified, not connected", () => {
    expect(
      sourceConfiguredLabel({
        kind: "sam_gov",
        configured: true,
        missingVars: [],
        liveVerified: false,
        liveVerifiedAt: null,
      }),
    ).toBe("API key set — not yet verified by a pull");
  });

  it("says Connected only with a liveVerifiedAt", () => {
    expect(
      sourceConfiguredLabel({
        kind: "sam_gov",
        configured: true,
        missingVars: [],
        liveVerified: true,
        liveVerifiedAt: "2026-12-01T09:00:00Z",
      }),
    ).toContain("Connected — verified");
  });

  it("manual sources need no connection", () => {
    expect(
      sourceConfiguredLabel({
        kind: "manual",
        configured: true,
        missingVars: [],
        liveVerified: false,
        liveVerifiedAt: null,
      }),
    ).toBe("Manual entry — no connection needed");
  });
});

const validForm: OpportunityFormInput = {
  title: "Roof Replacement, Main Library Branch",
  agency: "City of Detroit",
  location: "Detroit",
  state: "MI",
  primeOrSub: "prime",
  gcName: "",
  bidDueAtText: "2026-12-12T14:00",
  estimatedValueText: "120000",
  licenseRequired: "Residential builder",
  naicsCode: "238160",
  url: "https://example.gov/opportunity/1",
  description: "Replace the roof.",
};

describe("manual opportunity form validation (mirrors server schema)", () => {
  it("accepts a complete valid form", () => {
    expect(validateOpportunityForm(validForm)).toEqual([]);
  });

  it("requires title, agency, location, state and a valid due date", () => {
    const errors = validateOpportunityForm({
      ...validForm,
      title: "  ",
      agency: "",
      location: "",
      state: "",
      bidDueAtText: "not a date",
    });
    expect(errors).toContain("Title is required");
    expect(errors).toContain("Agency is required");
    expect(errors).toContain("Location is required");
    expect(errors).toContain("State is required");
    expect(errors).toContain("Bid due date is not a valid date");
  });

  it("requires a GC name for sub opportunities only", () => {
    expect(
      validateOpportunityForm({ ...validForm, primeOrSub: "sub", gcName: "" }),
    ).toContain("GC name is required for a subcontractor opportunity");
    expect(validateOpportunityForm({ ...validForm, primeOrSub: "sub", gcName: "Great Lakes Builders" })).toEqual([]);
    expect(validateOpportunityForm(validForm)).toEqual([]);
  });

  it("rejects a bad URL and a negative estimated value", () => {
    const errors = validateOpportunityForm({
      ...validForm,
      url: "not a url",
      estimatedValueText: "-5",
    });
    expect(errors).toContain("URL must be a valid web address");
    expect(errors).toContain("Estimated value must be a whole-dollar amount of $0 or more");
  });
});

const validProfile: BidProfileFormInput = {
  licenseTypes: ["residential builder"],
  bondingCapacityText: "500000",
  bondingSingleLimitText: "250000",
  serviceStates: ["MI"],
  serviceRadiusMilesText: "100",
  keywords: ["remodel"],
  excludedKeywords: ["asbestos abatement"],
};

describe("bid profile form validation (mirrors server schema)", () => {
  it("accepts a complete valid profile", () => {
    expect(validateBidProfileForm(validProfile)).toEqual([]);
  });

  it("rejects negative bonding and a radius over 5000", () => {
    const errors = validateBidProfileForm({
      ...validProfile,
      bondingCapacityText: "-1",
      serviceRadiusMilesText: "5001",
    });
    expect(errors).toContain("Bonding capacity must be a whole-dollar amount of $0 or more");
    expect(errors).toContain("Service radius must be 5,000 miles or less");
  });

  it("normalises chip lists: trims, drops blanks, dedupes case-insensitively", () => {
    expect(normalizeChipList([" MI ", "mi", "", "OH", " oh "])).toEqual(["MI", "OH"]);
  });

  it("summarises screening in plain language", () => {
    const lines = describeBidProfile({
      licenseTypes: ["residential builder"],
      bondingCapacity: 500000,
      bondingSingleLimit: 250000,
      serviceStates: ["MI"],
      serviceRadiusMiles: 100,
      keywords: ["remodel"],
      excludedKeywords: ["asbestos abatement"],
    });
    expect(lines.join(" ")).toContain("Only opportunities in MI will screen in");
    expect(lines.join(" ")).toContain("$250,000");
    expect(lines.join(" ")).toContain("asbestos abatement");
  });

  it("warns plainly when no service states are set", () => {
    const lines = describeBidProfile({
      licenseTypes: [],
      bondingCapacity: null,
      bondingSingleLimit: null,
      serviceStates: [],
      serviceRadiusMiles: null,
      keywords: [],
      excludedKeywords: [],
    });
    expect(lines[0]).toContain("every opportunity will be screened out");
  });
});
