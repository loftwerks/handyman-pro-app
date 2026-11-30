/**
 * Estimates — pure logic (Phase 1).
 *
 * This module has NO database access on purpose: the staff router, the
 * db layer, the seed script and the tests all import the same code, so a
 * rule cannot drift between the UI, the API and the tests.
 *
 * - Line-item validation (Zod) — estimates store line items as validated
 *   JSON, the same pattern as invoices.items.
 * - Money math in integer cents (no float drift).
 * - The status-transition table — the single source of truth for which
 *   estimate status changes are legal.
 * - buildServiceRequestFromEstimate — converts an approved estimate into
 *   the serviceRequest row, carrying line items and totals over verbatim.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";

// ---------------------------------------------------------------------------
// Statuses + transitions
// ---------------------------------------------------------------------------

export const ESTIMATE_STATUSES = [
  "draft",
  "sent",
  "viewed",
  "approved",
  "declined",
  "expired",
  "converted",
] as const;
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];

/**
 * Legal transitions. Terminal: declined, expired, converted.
 * Approve/decline happen from sent or viewed (portal approve step);
 * convert only from approved; expire from draft/sent/viewed.
 */
export const ESTIMATE_TRANSITIONS: Record<EstimateStatus, EstimateStatus[]> = {
  draft: ["sent", "expired"],
  sent: ["viewed", "approved", "declined", "expired"],
  viewed: ["approved", "declined", "expired"],
  approved: ["converted"],
  declined: [],
  expired: [],
  converted: [],
};

export function canTransition(from: EstimateStatus, to: EstimateStatus): boolean {
  return (ESTIMATE_TRANSITIONS[from] ?? []).includes(to);
}

export function assertEstimateTransition(from: EstimateStatus, to: EstimateStatus): void {
  if (!canTransition(from, to)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot move an estimate from "${from}" to "${to}"`,
    });
  }
}

// ---------------------------------------------------------------------------
// Line items + totals
// ---------------------------------------------------------------------------

export const estimateLineItemSchema = z.object({
  description: z.string().min(1, "Line item description is required").max(500),
  quantity: z.number().positive("Quantity must be greater than 0").max(10000),
  unitPrice: z.number().min(0, "Unit price cannot be negative").max(1_000_000),
  /** Optional (add-on) items are shown to the customer but excluded from the totals. */
  optional: z.boolean().optional().default(false),
  /**
   * Phase 6 (price book): the price book item this line was priced
   * from. `unitPrice` is always the SNAPSHOT price stored on the
   * estimate — when an estimate is created from a template, the
   * router re-resolves the CURRENT price book price into unitPrice,
   * so a price change flows into new quotes without editing the
   * template. A line with no priceBookItemId behaves exactly as
   * before (free-form price).
   */
  priceBookItemId: z.number().int().positive().optional().nullable(),
});

/**
 * Line-item type, as *input* (z.input): the JSON stored in the DB and in
 * seed data carries `optional` as an optional boolean, and the
 * `.default(false)` is only applied when the item is parsed at the
 * boundary (totalsForEstimateInput / create / update). Typing the
 * canonical EstimateLineItem as the zod *output* (optional: boolean,
 * required) made every DB/seed read fail type-checking.
 */
export type EstimateLineItem = z.input<typeof estimateLineItemSchema>;

/** Line-item shape accepted by the totals math — `optional` may be absent (treated as included). */
export type EstimateLineItemInput = {
  description: string;
  quantity: number;
  unitPrice: number;
  optional?: boolean;
  /** Phase 6: price book item this line was priced from (snapshot price in unitPrice). */
  priceBookItemId?: number | null;
};

/**
 * Parse a stored line-items value into an array.
 *
 * REPO QUIRK (verified live 2026-11-29): Drizzle/mysql2 returns `json()`
 * columns as JSON *strings*, not parsed values — `estimates.lineItems`
 * and (pre-existing) `invoices.items` both arrive as strings. Every
 * server read of estimate line items must go through this helper (the
 * db getters normalize on read); never call `.map`/`.filter` on a raw
 * row's lineItems.
 */
export function parseEstimateLineItems(value: unknown): EstimateLineItemInput[] {
  if (Array.isArray(value)) return value as EstimateLineItemInput[];
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as EstimateLineItemInput[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export interface EstimateTotalsInput {
  /** Flat discount in dollars. Clamped to [0, subtotal]. */
  discountAmount?: number;
  /** Tax rate in percent, e.g. 6 for 6%. */
  taxRatePct?: number;
  /** Required deposit in dollars. Clamped to [0, total]. */
  depositAmount?: number;
}

export interface EstimateTotals {
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  total: string;
  depositAmount: string;
  balanceDue: string;
}

const toCents = (dollars: number) => Math.round(dollars * 100);
const fromCents = (cents: number) => (cents / 100).toFixed(2);

/**
 * Totals over the INCLUDED line items only (optional items excluded).
 * subtotal = sum(qty * unitPrice); taxable = subtotal − discount;
 * tax = round(taxable * rate%); total = taxable + tax.
 */
export function computeEstimateTotals(
  items: EstimateLineItemInput[],
  opts: EstimateTotalsInput = {},
): EstimateTotals {
  const included = items.filter((item) => !item.optional);
  const subtotalCents = included.reduce(
    (sum, item) => sum + toCents(item.quantity * item.unitPrice),
    0,
  );
  const discountCents = Math.min(Math.max(toCents(opts.discountAmount ?? 0), 0), subtotalCents);
  const taxableCents = subtotalCents - discountCents;
  const taxCents = Math.round((taxableCents * (opts.taxRatePct ?? 0)) / 100);
  const totalCents = taxableCents + taxCents;
  const depositCents = Math.min(Math.max(toCents(opts.depositAmount ?? 0), 0), totalCents);
  return {
    subtotal: fromCents(subtotalCents),
    discountAmount: fromCents(discountCents),
    taxAmount: fromCents(taxCents),
    total: fromCents(totalCents),
    depositAmount: fromCents(depositCents),
    balanceDue: fromCents(totalCents - depositCents),
  };
}

/** "EST-000001" — zero-padded, 6 digits. */
export function formatEstimateNumber(n: number): string {
  return `EST-${String(n).padStart(6, "0")}`;
}

// ---------------------------------------------------------------------------
// Conversion: approved estimate -> service request (job)
// ---------------------------------------------------------------------------

export interface ConvertibleEstimate {
  id: number;
  estimateNumber: string;
  businessId: number;
  clientId: number;
  title: string;
  lineItems: EstimateLineItemInput[] | null;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  total: string;
  propertyAddress: string | null;
  internalNotes: string | null;
  customerNotes: string | null;
}

/**
 * Builds the serviceRequest insert for an approved estimate. Line items
 * and totals are carried over identically — no re-entry. serviceRequests
 * has no line-items column, so the full item list (JSON) is preserved in
 * `notes` alongside the internal notes, and a human-readable summary goes
 * in `description`. `estimatedCost` is the estimate total.
 */
export function buildServiceRequestFromEstimate(estimate: ConvertibleEstimate) {
  const items = estimate.lineItems ?? [];
  const included = items.filter((item) => !item.optional);
  const itemLines = included.map(
    (item) =>
      `  - ${item.description} x${item.quantity} @ $${item.unitPrice.toFixed(2)} = $${(
        item.quantity * item.unitPrice
      ).toFixed(2)}`,
  );
  const optionalLines = items
    .filter((item) => item.optional)
    .map((item) => `  - [optional, not included] ${item.description} x${item.quantity} @ $${item.unitPrice.toFixed(2)}`);
  const descriptionParts = [
    `Estimate ${estimate.estimateNumber}: ${estimate.title}`,
    ...itemLines,
    ...optionalLines,
    `Subtotal $${estimate.subtotal} · Discount $${estimate.discountAmount} · Tax $${estimate.taxAmount} · Total $${estimate.total}`,
  ];
  if (estimate.customerNotes) descriptionParts.push(`Customer notes: ${estimate.customerNotes}`);
  const notesParts = [`[From estimate ${estimate.estimateNumber}]`, `Line items: ${JSON.stringify(items)}`];
  if (estimate.internalNotes) notesParts.push(estimate.internalNotes);
  return {
    businessId: estimate.businessId,
    clientId: estimate.clientId,
    title: estimate.title,
    description: descriptionParts.join("\n"),
    status: "new" as const,
    priority: "medium" as const,
    estimatedCost: estimate.total,
    address: estimate.propertyAddress,
    notes: notesParts.join("\n"),
  };
}

/** Whole days between `from` and now (for "unanswered for N days" display). */
export function ageInDays(from: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / (24 * 60 * 60 * 1000)));
}
