/**
 * Phase 9 — instant-quote pricing (PURE, no DB, no network).
 *
 * The router resolves price book lookups and passes them in as a
 * function, so this math is unit-testable without a database and the
 * seed script and the API can never drift apart.
 *
 * Pricing rule (per flow question):
 * - `choice`: the chosen option contributes its referenced price book
 *   item's CURRENT unitPrice when the item exists and is active.
 *   Otherwise it contributes `priceDelta` when present, else 0 — and
 *   the fallback is recorded in `notes` (the caller merges those notes
 *   into the stored answers as `_pricingNotes`). A price is never
 *   invented: a missing/inactive item with no priceDelta contributes 0.
 * - `number` / `text`: no price contribution (quantities are context
 *   for the human reviewer, not priced inputs — the flow schema has no
 *   per-unit price for them).
 *
 * Range: `low` is the sum of the chosen options' contributions.
 * `high` adds, for each UNANSWERED optional choice question, the most
 * expensive option's contribution — the range honestly covers "what
 * you picked" up to "what it could be with the optional extras".
 * When every question is answered, high == low.
 */
export interface InstantQuoteOption {
  value: string;
  label: string;
  priceDelta?: number;
  priceBookItemId?: number;
}

export interface InstantQuoteQuestion {
  key: string;
  label: string;
  type: "choice" | "number" | "text";
  options?: InstantQuoteOption[];
  required: boolean;
}

export interface PriceBookLookup {
  unitPrice: number;
  active: boolean;
}

export interface IndicativeRange {
  low: number;
  high: number;
  /** Fallback notes, e.g. a referenced price book item was missing/inactive. */
  notes: string[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Price contribution of one option, given the price-book lookup. */
function optionContribution(
  option: InstantQuoteOption,
  lookup: (priceBookItemId: number) => PriceBookLookup | null,
  notes: string[],
): number {
  if (option.priceBookItemId != null) {
    const item = lookup(option.priceBookItemId);
    if (item && item.active) return item.unitPrice;
    // Missing or inactive item: fall back to priceDelta (or 0) and say so.
    notes.push(
      item
        ? `Price book item ${option.priceBookItemId} ("${option.label}") is inactive — used priceDelta $${option.priceDelta ?? 0} instead`
        : `Price book item ${option.priceBookItemId} ("${option.label}") not found — used priceDelta $${option.priceDelta ?? 0} instead`,
    );
    return option.priceDelta ?? 0;
  }
  return option.priceDelta ?? 0;
}

/** Contribution without notes — for the "most expensive option" top of the range, where a fallback note would be noise. */
function optionContributionQuiet(
  option: InstantQuoteOption,
  lookup: (priceBookItemId: number) => PriceBookLookup | null,
): number {
  if (option.priceBookItemId != null) {
    const item = lookup(option.priceBookItemId);
    if (item && item.active) return item.unitPrice;
    return option.priceDelta ?? 0;
  }
  return option.priceDelta ?? 0;
}

export function computeIndicativeRange(
  questions: InstantQuoteQuestion[],
  answers: Record<string, unknown>,
  lookup: (priceBookItemId: number) => PriceBookLookup | null,
): IndicativeRange {
  const notes: string[] = [];
  let low = 0;
  let high = 0;
  for (const question of questions) {
    if (question.type !== "choice" || !question.options || question.options.length === 0) {
      continue;
    }
    const answered = answers[question.key];
    if (typeof answered === "string") {
      const option = question.options.find((o) => o.value === answered);
      if (!option) {
        notes.push(`Answer "${answered}" for "${question.label}" is not a known option — ignored for pricing`);
        continue;
      }
      const contribution = optionContribution(option, lookup, notes);
      low += contribution;
      high += contribution;
    } else if (!question.required) {
      // Unanswered optional question: low adds nothing, high adds the
      // most expensive option — the top of the honest range.
      high += Math.max(...question.options.map((o) => optionContributionQuiet(o, lookup)));
    }
    // Unanswered REQUIRED questions are rejected by the router before
    // this runs; if one slips through it contributes 0 to both ends.
  }
  return { low: round2(low), high: round2(high), notes };
}

/** Validate submitted answers against a flow's questions. Returns human-readable errors (empty = valid). */
export function validateInstantQuoteAnswers(
  questions: InstantQuoteQuestion[],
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
      if (typeof value !== "string" || !question.options?.some((o) => o.value === value)) {
        errors.push(`"${question.label}" must be one of: ${(question.options ?? []).map((o) => o.value).join(", ")}`);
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

/** Build draft-estimate line items from a flow's answered questions (approve step). */
export function buildInstantQuoteLineItems(
  questions: InstantQuoteQuestion[],
  answers: Record<string, unknown>,
  lookup: (priceBookItemId: number) => PriceBookLookup | null,
): { description: string; quantity: number; unitPrice: number; priceBookItemId?: number | null }[] {
  const notes: string[] = [];
  const items: { description: string; quantity: number; unitPrice: number; priceBookItemId?: number | null }[] = [];
  for (const question of questions) {
    if (question.type !== "choice" || !question.options) continue;
    const answered = answers[question.key];
    if (typeof answered !== "string") continue;
    const option = question.options.find((o) => o.value === answered);
    if (!option) continue;
    const unitPrice = optionContribution(option, lookup, notes);
    items.push({
      description: `${question.label}: ${option.label}`,
      quantity: 1,
      unitPrice,
      priceBookItemId: option.priceBookItemId ?? null,
    });
  }
  return items;
}
