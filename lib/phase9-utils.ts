/**
 * Phase 9 — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase9.ts deliberately: that file imports the tRPC
 * client, which pulls the expo / react-native chain that vitest cannot
 * load (no `@/` alias in the vitest run). These helpers are imported by
 * both the screens (via lib/phase9.ts, which re-exports them) and the
 * unit tests (tests/phase9-app.test.ts, directly).
 *
 * MEASUREMENT MATH is a deliberate mirror of server/measurements.ts
 * (computeMeasurement) so the entry screen shows exactly what the
 * server will store: rectangle area, perimeter (explicit or
 * 2×(l+w)), slope-adjusted roof area (l×w×slopeFactor, factor ≥ 1),
 * fence = linear ft, 2-decimal rounding. The server is the authority
 * on save — this preview never writes anything.
 *
 * ANSWER VALIDATION mirrors server/instantQuotes.ts
 * (validateInstantQuoteAnswers) so the public form catches missing /
 * invalid answers before the submit round-trip.
 */

// ---------------------------------------------------------------------------
// Feature flags
// ---------------------------------------------------------------------------

export type FeatureFlagName =
  | "instant_quotes"
  | "ai_assist"
  | "measurements"
  | "automations"
  | "campaigns"
  | "financing";

export const FEATURE_FLAG_NAMES: readonly FeatureFlagName[] = [
  "instant_quotes",
  "ai_assist",
  "measurements",
  "automations",
  "campaigns",
  "financing",
];

export interface FeatureFlagMeta {
  feature: FeatureFlagName;
  label: string;
  description: string;
}

export const FEATURE_FLAG_META: readonly FeatureFlagMeta[] = [
  {
    feature: "instant_quotes",
    label: "Instant quotes",
    description: "Public quote forms and staff review of instant quotes.",
  },
  {
    feature: "ai_assist",
    label: "AI-assisted estimating",
    description: "Draft line-item suggestions for estimates (rule-based unless an AI key is configured).",
  },
  {
    feature: "measurements",
    label: "Measurements",
    description: "Fence, roof, lawn and driveway measurements that can be added to estimates.",
  },
  {
    feature: "automations",
    label: "Automations",
    description: "Automatic follow-ups: unanswered quotes, review requests, reminders, overdue, win-back.",
  },
  {
    feature: "campaigns",
    label: "Marketing campaigns",
    description: "Email / SMS campaigns to clients by tag segment.",
  },
  {
    feature: "financing",
    label: "Financing",
    description: "Mark estimates and invoices as finance-eligible. No finance provider is connected.",
  },
];

export function featureFlagMeta(feature: string | null | undefined): FeatureFlagMeta | null {
  return FEATURE_FLAG_META.find((m) => m.feature === feature) ?? null;
}

/** Public instant-quote URL for a business. The slug is REQUIRED — no fallback business. */
export function quoteUrlForSlug(slug: string): string {
  return `/quote/${slug}`;
}

// ---------------------------------------------------------------------------
// Instant quotes
// ---------------------------------------------------------------------------

export type InstantQuoteStatus = "pending_review" | "approved" | "converted" | "dismissed";

export const INSTANT_QUOTE_STATUSES: readonly InstantQuoteStatus[] = [
  "pending_review",
  "approved",
  "converted",
  "dismissed",
];

export function quoteStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "pending_review":
      return "Pending review";
    case "approved":
      return "Approved";
    case "converted":
      return "Converted";
    case "dismissed":
      return "Dismissed";
    default:
      return status ? String(status) : "Unknown";
  }
}

export type InstantQuoteQuestionType = "choice" | "number" | "text";

export interface InstantQuoteOptionInput {
  value: string;
  label: string;
  priceDelta?: number;
  priceBookItemId?: number;
}

export interface InstantQuoteQuestionInput {
  key: string;
  label: string;
  type: InstantQuoteQuestionType;
  options?: InstantQuoteOptionInput[];
  required: boolean;
}

/**
 * Mirror of server/instantQuotes.ts validateInstantQuoteAnswers:
 * required questions must be present; choice answers must be one of
 * the options; number answers must be numbers; text answers must be
 * strings. Returns error strings (empty = valid).
 */
export function validateQuoteAnswers(
  questions: InstantQuoteQuestionInput[],
  answers: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  for (const question of questions) {
    const value = answers[question.key];
    const present = value !== undefined && value !== null && value !== "";
    if (question.required && !present) {
      errors.push(`"${question.label}" is required`);
      continue;
    }
    if (!present) continue;
    if (question.type === "choice") {
      if (typeof value !== "string" || !(question.options ?? []).some((o) => o.value === value)) {
        errors.push(
          `"${question.label}" must be one of: ${(question.options ?? []).map((o) => o.value).join(", ")}`,
        );
      }
    }
    if (question.type === "number" && typeof value !== "number") {
      errors.push(`"${question.label}" must be a number`);
    }
    if (question.type === "text" && typeof value !== "string") {
      errors.push(`"${question.label}" must be text`);
    }
  }
  return errors;
}

/** Question key rule from the server schema: lowercase letters, digits, underscores. */
export function isValidQuestionKey(key: string): boolean {
  return /^[a-z0-9_]+$/.test(key) && key.length >= 1 && key.length <= 50;
}

export function formatMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "$0.00";
  const n = typeof value === "number" ? value : parseFloat(value);
  if (Number.isNaN(n)) return "$0.00";
  return `$${n.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// AI suggestions — honest labelling
// ---------------------------------------------------------------------------

/**
 * `generatedBy` as the API returns it. Deterministic output is NEVER
 * labelled AI: the row stores provider `deterministic` and the API
 * returns `generatedBy: 'deterministic-rules'`.
 */
export function generatedByLabel(generatedBy: string | null | undefined): string {
  if (generatedBy === "llm") return "AI-generated";
  return "Rule-based suggestions (not AI)";
}

export type DraftSuggestionStatus = "pending" | "applied" | "dismissed";

export function suggestionStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "pending":
      return "Pending review";
    case "applied":
      return "Applied";
    case "dismissed":
      return "Dismissed";
    default:
      return status ? String(status) : "Unknown";
  }
}

// ---------------------------------------------------------------------------
// Measurements — client-side preview mirroring server/measurements.ts
// ---------------------------------------------------------------------------

export type MeasurementKind = "fence" | "roof" | "lawn" | "driveway" | "other";
export type MeasurementUnit = "sq_ft" | "linear_ft" | "each";
export type MeasurementSource = "manual" | "photo" | "satellite";

export const MEASUREMENT_KINDS: readonly MeasurementKind[] = [
  "fence",
  "roof",
  "lawn",
  "driveway",
  "other",
];

export function measurementKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "fence":
      return "Fence";
    case "roof":
      return "Roof";
    case "lawn":
      return "Lawn";
    case "driveway":
      return "Driveway";
    case "other":
      return "Other";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

export function measurementUnitLabel(unit: string | null | undefined): string {
  switch (unit) {
    case "sq_ft":
      return "sq ft";
    case "linear_ft":
      return "linear ft";
    case "each":
      return "each";
    default:
      return unit ? String(unit) : "";
  }
}

export interface MeasurementInputsInput {
  lengthFt?: number;
  widthFt?: number;
  heightFt?: number;
  perimeterFt?: number;
  slopeFactor?: number;
  referenceObjectLengthFt?: number;
}

export interface ComputedMeasurementPreview {
  computedAreaSqFt: number | null;
  computedQuantity: number;
  unit: MeasurementUnit;
}

export type MeasurementPreviewResult =
  | { ok: true; computed: ComputedMeasurementPreview }
  | { ok: false; error: string };

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Mirror of server/measurements.ts computeMeasurement, as a
 * non-throwing preview: every supplied dimension must be > 0,
 * slopeFactor must be >= 1. Returns the same numbers the server
 * will store (2-decimal rounding, area null for linear-only).
 */
export function previewMeasurement(
  kind: MeasurementKind,
  rawInputs: MeasurementInputsInput,
): MeasurementPreviewResult {
  const positive = (name: string, value: number | undefined): number | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new Error(`${name} must be a number greater than 0`);
    }
    return value;
  };
  try {
    const lengthFt = positive("lengthFt", rawInputs.lengthFt);
    const widthFt = positive("widthFt", rawInputs.widthFt);
    positive("heightFt", rawInputs.heightFt);
    const perimeterFt = positive("perimeterFt", rawInputs.perimeterFt);
    const slopeFactor = rawInputs.slopeFactor;
    if (slopeFactor !== undefined && slopeFactor !== null) {
      if (typeof slopeFactor !== "number" || !Number.isFinite(slopeFactor) || slopeFactor < 1) {
        throw new Error("slopeFactor must be a number >= 1");
      }
    }
    if (rawInputs.referenceObjectLengthFt !== undefined) {
      positive("referenceObjectLengthFt", rawInputs.referenceObjectLengthFt);
    }

    switch (kind) {
      case "fence": {
        if (perimeterFt !== undefined) {
          return { ok: true, computed: { computedAreaSqFt: null, computedQuantity: round2(perimeterFt), unit: "linear_ft" } };
        }
        if (lengthFt !== undefined && widthFt !== undefined) {
          return { ok: true, computed: { computedAreaSqFt: null, computedQuantity: round2(2 * (lengthFt + widthFt)), unit: "linear_ft" } };
        }
        if (lengthFt !== undefined) {
          return { ok: true, computed: { computedAreaSqFt: null, computedQuantity: round2(lengthFt), unit: "linear_ft" } };
        }
        throw new Error("fence measurement needs perimeterFt, or lengthFt + widthFt, or lengthFt");
      }
      case "roof": {
        if (lengthFt === undefined || widthFt === undefined) {
          throw new Error("roof measurement needs lengthFt and widthFt");
        }
        const area = round2(lengthFt * widthFt * (slopeFactor ?? 1));
        return { ok: true, computed: { computedAreaSqFt: area, computedQuantity: area, unit: "sq_ft" } };
      }
      case "lawn":
      case "driveway": {
        if (lengthFt === undefined || widthFt === undefined) {
          throw new Error(`${kind} measurement needs lengthFt and widthFt`);
        }
        const area = round2(lengthFt * widthFt);
        return { ok: true, computed: { computedAreaSqFt: area, computedQuantity: area, unit: "sq_ft" } };
      }
      case "other": {
        if (lengthFt !== undefined && widthFt !== undefined) {
          const area = round2(lengthFt * widthFt);
          return { ok: true, computed: { computedAreaSqFt: area, computedQuantity: area, unit: "sq_ft" } };
        }
        if (perimeterFt !== undefined) {
          return { ok: true, computed: { computedAreaSqFt: null, computedQuantity: round2(perimeterFt), unit: "linear_ft" } };
        }
        return { ok: true, computed: { computedAreaSqFt: null, computedQuantity: 1, unit: "each" } };
      }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid measurement" };
  }
}

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

export type AutomationRuleType =
  | "unanswered_quote"
  | "review_request"
  | "recurring_reminder"
  | "overdue"
  | "winback";

export const AUTOMATION_RULE_TYPES: readonly AutomationRuleType[] = [
  "unanswered_quote",
  "review_request",
  "recurring_reminder",
  "overdue",
  "winback",
];

export function automationRuleLabel(type: string | null | undefined): string {
  switch (type) {
    case "unanswered_quote":
      return "Unanswered quote follow-up";
    case "review_request":
      return "Review request";
    case "recurring_reminder":
      return "Recurring service reminder";
    case "overdue":
      return "Overdue invoice follow-up";
    case "winback":
      return "Win-back (inactive clients)";
    default:
      return type ? String(type) : "Unknown";
  }
}

export function automationRuleDescription(type: string | null | undefined): string {
  switch (type) {
    case "unanswered_quote":
      return "Reminds customers about estimates sent but not answered.";
    case "review_request":
      return "Asks customers to leave a review after a job completes.";
    case "recurring_reminder":
      return "Reminds customers before a recurring service is due.";
    case "overdue":
      return "Follows up on overdue invoices by SMS (email is already sent by invoice delivery).";
    case "winback":
      return "Reaches out to clients who have not booked in a while. Logged only when no messaging provider is configured — nothing is sent.";
    default:
      return "";
  }
}

export type AutomationRunStatus = "queued" | "sent" | "failed" | "skipped";

export function automationRunStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "sent":
      return "Sent";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
    default:
      return status ? String(status) : "Unknown";
  }
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export type CampaignStatus = "draft" | "scheduled" | "sent";

export function campaignStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "scheduled":
      return "Scheduled";
    case "sent":
      return "Sent";
    default:
      return status ? String(status) : "Unknown";
  }
}

export type CampaignDeliveryStatus = "sent" | "failed" | "not_configured";

export function campaignDeliveryStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "sent":
      return "Sent";
    case "failed":
      return "Failed";
    case "not_configured":
      return "Not sent — no provider configured";
    default:
      return status ? String(status) : "Unknown";
  }
}

/** Lead source labels for the source report (reuses existing leads data). */
export function leadSourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "booking":
      return "Online booking";
    case "instant_quote":
      return "Instant quote";
    case "portal":
      return "Customer portal";
    case "manual":
      return "Manual";
    case "phone":
      return "Phone";
    case "referral":
      return "Referral";
    default:
      return source ? String(source) : "Unknown";
  }
}
