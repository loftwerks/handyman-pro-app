/**
 * Phase 9 (app) — pure helpers in lib/phase9-utils.ts: feature-flag
 * metadata, instant-quote answer validation, measurement math preview
 * (mirrors server/measurements.ts exactly), automation / campaign /
 * suggestion labels. No DB, no network — deterministic.
 */
import { describe, it, expect } from "vitest";
import {
  FEATURE_FLAG_META,
  featureFlagMeta,
  quoteUrlForSlug,
  quoteStatusLabel,
  validateQuoteAnswers,
  isValidQuestionKey,
  formatMoney,
  generatedByLabel,
  previewMeasurement,
  automationRuleLabel,
  automationRuleDescription,
  campaignDeliveryStatusLabel,
  leadSourceLabel,
  measurementKindLabel,
  measurementUnitLabel,
} from "../lib/phase9-utils";

describe("feature flags", () => {
  it("covers all six Phase 9 features", () => {
    expect(FEATURE_FLAG_META.map((m) => m.feature)).toEqual([
      "instant_quotes",
      "ai_assist",
      "measurements",
      "automations",
      "campaigns",
      "financing",
    ]);
  });

  it("resolves metadata by feature, null for unknown", () => {
    expect(featureFlagMeta("instant_quotes")?.label).toBe("Instant quotes");
    expect(featureFlagMeta("nope")).toBeNull();
  });

  it("quote URL carries the slug in the path; no fallback business", () => {
    expect(quoteUrlForSlug("handypro-demo-co")).toBe("/quote/handypro-demo-co");
  });

  it("labels every instant-quote status", () => {
    expect(quoteStatusLabel("pending_review")).toBe("Pending review");
    expect(quoteStatusLabel("approved")).toBe("Approved");
    expect(quoteStatusLabel("converted")).toBe("Converted");
    expect(quoteStatusLabel("dismissed")).toBe("Dismissed");
  });
});

describe("instant-quote answer validation (mirrors the server)", () => {
  const questions = [
    { key: "faucet_type", label: "What kind of faucet?", type: "choice" as const, required: true, options: [{ value: "standard", label: "Standard" }] },
    { key: "rooms", label: "How many rooms?", type: "number" as const, required: false },
    { key: "notes", label: "Anything else?", type: "text" as const, required: false },
  ];

  it("accepts a complete valid answer set", () => {
    expect(validateQuoteAnswers(questions, { faucet_type: "standard", rooms: 2, notes: "hi" })).toEqual([]);
  });

  it("flags a missing required question", () => {
    expect(validateQuoteAnswers(questions, { rooms: 2 })).toEqual([`"What kind of faucet?" is required`]);
  });

  it("flags a choice answer that is not one of the options", () => {
    const errors = validateQuoteAnswers(questions, { faucet_type: "gold-plated" });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("must be one of");
  });

  it("flags a number answer given as text", () => {
    expect(validateQuoteAnswers(questions, { faucet_type: "standard", rooms: "two" })).toEqual([
      `"How many rooms?" must be a number`,
    ]);
  });

  it("optional unanswered questions are fine", () => {
    expect(validateQuoteAnswers(questions, { faucet_type: "standard" })).toEqual([]);
  });
});

describe("question keys", () => {
  it("accepts lowercase/digits/underscores only", () => {
    expect(isValidQuestionKey("faucet_type")).toBe(true);
    expect(isValidQuestionKey("room2")).toBe(true);
    expect(isValidQuestionKey("Faucet")).toBe(false);
    expect(isValidQuestionKey("faucet-type")).toBe(false);
    expect(isValidQuestionKey("")).toBe(false);
  });
});

describe("money formatting", () => {
  it("formats numbers and decimal strings", () => {
    expect(formatMoney(195)).toBe("$195.00");
    expect(formatMoney("285.5")).toBe("$285.50");
    expect(formatMoney(null)).toBe("$0.00");
    expect(formatMoney("nope")).toBe("$0.00");
  });
});

describe("suggestion labelling — deterministic output is never called AI", () => {
  it("labels deterministic-rules as rule-based, llm as AI", () => {
    expect(generatedByLabel("deterministic-rules")).toBe("Rule-based suggestions (not AI)");
    expect(generatedByLabel("llm")).toBe("AI-generated");
    expect(generatedByLabel(null)).toBe("Rule-based suggestions (not AI)");
  });
});

describe("measurement preview (mirrors server/measurements.ts)", () => {
  it("roof: slope-adjusted area, 2-decimal rounding", () => {
    const result = previewMeasurement("roof", { lengthFt: 30, widthFt: 20, slopeFactor: 1.25 });
    expect(result).toEqual({
      ok: true,
      computed: { computedAreaSqFt: 750, computedQuantity: 750, unit: "sq_ft" },
    });
  });

  it("roof without a slope factor defaults to 1", () => {
    const result = previewMeasurement("roof", { lengthFt: 10, widthFt: 10 });
    expect(result).toEqual({
      ok: true,
      computed: { computedAreaSqFt: 100, computedQuantity: 100, unit: "sq_ft" },
    });
  });

  it("lawn / driveway: rectangle area", () => {
    expect(previewMeasurement("lawn", { lengthFt: 24, widthFt: 16 })).toEqual({
      ok: true,
      computed: { computedAreaSqFt: 384, computedQuantity: 384, unit: "sq_ft" },
    });
  });

  it("fence: explicit perimeter wins, then 2×(l+w) (seeded 24×16 → 80 linear ft), then a single run", () => {
    expect(previewMeasurement("fence", { lengthFt: 24, widthFt: 16 })).toEqual({
      ok: true,
      computed: { computedAreaSqFt: null, computedQuantity: 80, unit: "linear_ft" },
    });
    expect(previewMeasurement("fence", { perimeterFt: 95.5 })).toEqual({
      ok: true,
      computed: { computedAreaSqFt: null, computedQuantity: 95.5, unit: "linear_ft" },
    });
    expect(previewMeasurement("fence", { lengthFt: 40 })).toEqual({
      ok: true,
      computed: { computedAreaSqFt: null, computedQuantity: 40, unit: "linear_ft" },
    });
  });

  it("other: area when dimensions given, linear when perimeter given, count 1 otherwise", () => {
    expect(previewMeasurement("other", { lengthFt: 5, widthFt: 4 })).toEqual({
      ok: true,
      computed: { computedAreaSqFt: 20, computedQuantity: 20, unit: "sq_ft" },
    });
    expect(previewMeasurement("other", { perimeterFt: 12 })).toEqual({
      ok: true,
      computed: { computedAreaSqFt: null, computedQuantity: 12, unit: "linear_ft" },
    });
    expect(previewMeasurement("other", {})).toEqual({
      ok: true,
      computed: { computedAreaSqFt: null, computedQuantity: 1, unit: "each" },
    });
  });

  it("rejects non-positive dimensions and a slope factor below 1", () => {
    expect(previewMeasurement("roof", { lengthFt: 0, widthFt: 10 }).ok).toBe(false);
    expect(previewMeasurement("roof", { lengthFt: 10, widthFt: 10, slopeFactor: 0.9 }).ok).toBe(false);
    expect(previewMeasurement("roof", { lengthFt: 10 }).ok).toBe(false);
    const err = previewMeasurement("roof", { lengthFt: 10 });
    if (!err.ok) expect(err.error).toContain("lengthFt and widthFt");
  });

  it("labels kinds and units", () => {
    expect(measurementKindLabel("fence")).toBe("Fence");
    expect(measurementKindLabel("roof")).toBe("Roof");
    expect(measurementUnitLabel("sq_ft")).toBe("sq ft");
    expect(measurementUnitLabel("linear_ft")).toBe("linear ft");
  });
});

describe("automation + campaign labels", () => {
  it("labels all five rule types with descriptions", () => {
    expect(automationRuleLabel("unanswered_quote")).toBe("Unanswered quote follow-up");
    expect(automationRuleLabel("review_request")).toBe("Review request");
    expect(automationRuleLabel("recurring_reminder")).toBe("Recurring service reminder");
    expect(automationRuleLabel("overdue")).toBe("Overdue invoice follow-up");
    expect(automationRuleLabel("winback")).toBe("Win-back (inactive clients)");
    for (const type of ["unanswered_quote", "review_request", "recurring_reminder", "overdue", "winback"]) {
      expect(automationRuleDescription(type).length).toBeGreaterThan(0);
    }
  });

  it("delivery statuses are honest about non-delivery", () => {
    expect(campaignDeliveryStatusLabel("not_configured")).toBe("Not sent — no provider configured");
    expect(campaignDeliveryStatusLabel("sent")).toBe("Sent");
    expect(campaignDeliveryStatusLabel("failed")).toBe("Failed");
  });

  it("labels lead sources including instant_quote", () => {
    expect(leadSourceLabel("instant_quote")).toBe("Instant quote");
    expect(leadSourceLabel("booking")).toBe("Online booking");
  });
});
