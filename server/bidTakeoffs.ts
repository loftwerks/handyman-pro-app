/**
 * Phase 10B — takeoff lines (server/bidTakeoffs.ts).
 *
 * - A takeoff is a measured quantity for one opportunity (label,
 *   quantity, unit). It is created by STAFF confirming a generator
 *   candidate (or by hand) — never auto-created. `createBidTakeoff`
 *   is IDEMPOTENT: confirming the same candidate twice returns the
 *   existing row instead of a duplicate (QA D1, 2026-12-01 — same
 *   pattern as 10A createScreenedOpportunity).
 * - `linkTakeoffToPriceBook` snapshots the CURRENT price-book
 *   unitPrice onto the takeoff (Phase 6 rule) and recomputes
 *   lineTotal. A later price-book change never re-prices the takeoff.
 * - `applyTakeoffToEstimate` adds ONE line to a Phase 6 estimate,
 *   reusing the exact Phase 9 measurements line-add path (append the
 *   line, recompute totals with computeEstimateTotals, append a
 *   $0-price note to internalNotes when unpriced). With a snapshot it
 *   uses the snapshot price; without a price-book item (or with a
 *   null snapshot) the line is $0 — NEVER invent a price (Phase 9
 *   measurement rule). Only DRAFT estimates accept new lines (same
 *   rule as estimates.update).
 *
 * TENANCY (Phase 8): every function takes businessId first;
 * single-row getters return null, never undefined.
 */
import { and, asc, eq } from "drizzle-orm";
import { bidTakeoffs, type BidTakeoffUnit, type InsertBidTakeoff } from "../drizzle/schema";
import { getDb } from "./db";
import * as db from "./db";
import { computeEstimateTotals, estimateLineItemSchema, parseEstimateLineItems } from "./estimates";

function toMoney(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

export function computeLineTotal(quantity: number, unitPrice: number | null): string | null {
  if (unitPrice == null) return null;
  return toMoney(quantity * unitPrice);
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function getBidTakeoffs(businessId: number, opportunityId: number) {
  const dbConn = await getDb();
  if (!dbConn) return [];
  return dbConn
    .select()
    .from(bidTakeoffs)
    .where(and(eq(bidTakeoffs.businessId, businessId), eq(bidTakeoffs.opportunityId, opportunityId)))
    .orderBy(asc(bidTakeoffs.id));
}

export async function getBidTakeoffById(businessId: number, id: number) {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(bidTakeoffs)
    .where(and(eq(bidTakeoffs.businessId, businessId), eq(bidTakeoffs.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/**
 * PURE: dedupe key for a takeoff row — (documentId, label, quantity,
 * unit). The label is compared case- and whitespace-insensitively
 * (mirror of the 10A dedupeKey normalisation: trim + lowercase, plus
 * collapsing internal whitespace); quantity is normalised to 2
 * decimals, the DB storage format, so 250 and "250.00" match.
 */
export function takeoffDedupeKey(row: {
  documentId: number | null;
  label: string;
  quantity: string | number;
  unit: string;
}): string {
  return `${row.documentId ?? "null"}|${row.label.trim().replace(/\s+/g, " ").toLowerCase()}|${toMoney(Number(row.quantity))}|${row.unit}`;
}

/**
 * Find an existing takeoff for this business + opportunity with the
 * same dedupe key as the candidate, or null. Same pattern as 10A
 * findDuplicateBidOpportunity (load the opp's rows, compare keys).
 */
export async function findDuplicateBidTakeoff(
  businessId: number,
  opportunityId: number,
  candidate: { documentId: number | null; label: string; quantity: string | number; unit: string },
) {
  const key = takeoffDedupeKey(candidate);
  const existing = await getBidTakeoffs(businessId, opportunityId);
  return existing.find((t) => takeoffDedupeKey(t) === key) ?? null;
}

export async function createBidTakeoff(data: InsertBidTakeoff): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  // Idempotent create (QA D1, 2026-12-01): confirming the same
  // candidate twice returns the existing row's id instead of creating
  // a duplicate — a double-tap / retry on "confirm" is harmless.
  const duplicate = await findDuplicateBidTakeoff(data.businessId, data.opportunityId, {
    documentId: data.documentId ?? null,
    label: data.label,
    quantity: data.quantity,
    unit: data.unit,
  });
  if (duplicate) return duplicate.id;
  const quantity = Number(data.quantity);
  const unitPrice = data.unitPrice != null ? Number(data.unitPrice) : null;
  const result = await dbConn.insert(bidTakeoffs).values({
    ...data,
    quantity: toMoney(quantity),
    unitPrice: unitPrice != null ? toMoney(unitPrice) : null,
    lineTotal: computeLineTotal(quantity, unitPrice),
  });
  return result[0].insertId;
}

export async function updateBidTakeoff(
  businessId: number,
  id: number,
  data: Partial<InsertBidTakeoff>,
): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const current = await getBidTakeoffById(businessId, id);
  if (!current) throw new Error(`Bid takeoff ${id} not found`);
  const quantity = data.quantity != null ? Number(data.quantity) : Number(current.quantity);
  const unitPrice =
    data.unitPrice !== undefined
      ? data.unitPrice != null
        ? Number(data.unitPrice)
        : null
      : current.unitPrice != null
        ? Number(current.unitPrice)
        : null;
  await dbConn
    .update(bidTakeoffs)
    .set({
      ...data,
      quantity: toMoney(quantity),
      unitPrice: unitPrice != null ? toMoney(unitPrice) : null,
      lineTotal: computeLineTotal(quantity, unitPrice),
    })
    .where(and(eq(bidTakeoffs.businessId, businessId), eq(bidTakeoffs.id, id)));
}

export async function deleteBidTakeoff(businessId: number, id: number): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .delete(bidTakeoffs)
    .where(and(eq(bidTakeoffs.businessId, businessId), eq(bidTakeoffs.id, id)));
}

// ---------------------------------------------------------------------------
// Price-book link (snapshot)
// ---------------------------------------------------------------------------

/**
 * Link a takeoff to a price-book item, snapshotting the item's CURRENT
 * unitPrice onto the takeoff. Throws when the takeoff or the item is
 * missing in this business. An INACTIVE item is refused — a snapshot
 * must come from a live price (the estimate builder's strict rule).
 * Returns the updated takeoff row.
 */
export async function linkTakeoffToPriceBook(
  businessId: number,
  takeoffId: number,
  priceBookItemId: number,
) {
  const takeoff = await getBidTakeoffById(businessId, takeoffId);
  if (!takeoff) throw new Error(`Bid takeoff ${takeoffId} not found`);
  const item = await db.getPriceBookItemById(businessId, priceBookItemId);
  if (!item) throw new Error(`Price book item ${priceBookItemId} not found`);
  if (!item.active) {
    throw new Error(`Price book item ${priceBookItemId} ("${item.name}") is inactive`);
  }
  const unitPrice = Number(item.unitPrice);
  await updateBidTakeoff(businessId, takeoffId, {
    priceBookItemId: item.id,
    unitPrice: toMoney(unitPrice),
  });
  return getBidTakeoffById(businessId, takeoffId);
}

/** Unlink a takeoff from its price-book item (snapshot + total cleared). */
export async function unlinkTakeoffFromPriceBook(businessId: number, takeoffId: number) {
  const takeoff = await getBidTakeoffById(businessId, takeoffId);
  if (!takeoff) throw new Error(`Bid takeoff ${takeoffId} not found`);
  await updateBidTakeoff(businessId, takeoffId, { priceBookItemId: null, unitPrice: null });
  return getBidTakeoffById(businessId, takeoffId);
}

// ---------------------------------------------------------------------------
// Apply to estimate (Phase 9 measurements line-add path)
// ---------------------------------------------------------------------------

export interface ApplyTakeoffResult {
  takeoff: NonNullable<Awaited<ReturnType<typeof getBidTakeoffById>>>;
  estimate: NonNullable<Awaited<ReturnType<typeof db.getEstimateById>>>;
  /** Set when the line was added at $0 (no snapshot) — the reason, for the UI. */
  priceNote: string | null;
}

/**
 * Add a takeoff as one line on a DRAFT estimate. unitPrice comes from
 * the takeoff's snapshot; with no snapshot the line is $0 and a note
 * is appended to the estimate's internalNotes (never invent a price).
 * The line carries the takeoff's priceBookItemId so the estimate
 * builder's re-price rule keeps the snapshot semantics.
 */
export async function applyTakeoffToEstimate(
  businessId: number,
  takeoffId: number,
  estimateId: number,
): Promise<ApplyTakeoffResult> {
  const takeoff = await getBidTakeoffById(businessId, takeoffId);
  if (!takeoff) throw new Error(`Bid takeoff ${takeoffId} not found`);
  const estimate = await db.getEstimateById(businessId, estimateId);
  if (!estimate) throw new Error(`Estimate ${estimateId} not found`);
  if (estimate.status !== "draft") {
    throw new Error(`Only draft estimates can be edited (estimate ${estimateId} is ${estimate.status})`);
  }
  const unitPrice = takeoff.unitPrice != null ? Number(takeoff.unitPrice) : 0;
  const priceNote =
    takeoff.unitPrice == null
      ? `Takeoff "${takeoff.label}" applied with unit price $0 — no price-book price linked. Set the price before sending.`
      : null;
  const existing = parseEstimateLineItems(estimate.lineItems);
  const unitLabel: Record<BidTakeoffUnit, string> = {
    ea: "each",
    lf: "linear ft",
    sf: "sq ft",
    sy: "sq yd",
    cy: "cu yd",
    hr: "hr",
    lot: "lot",
  };
  const lineItem = estimateLineItemSchema.parse({
    description: `${takeoff.label} (${Number(takeoff.quantity)} ${unitLabel[takeoff.unit]})`,
    quantity: Number(takeoff.quantity),
    unitPrice,
    priceBookItemId: takeoff.priceBookItemId ?? null,
  });
  const merged = [...existing, lineItem];
  const totals = computeEstimateTotals(merged, {
    discountAmount: Number(estimate.discountAmount ?? 0),
    taxRatePct: Number(estimate.taxRate ?? 0),
    depositAmount: Number(estimate.depositAmount ?? 0),
  });
  await db.updateEstimate(businessId, estimate.id, {
    lineItems: merged,
    subtotal: totals.subtotal,
    taxAmount: totals.taxAmount,
    total: totals.total,
    depositAmount: totals.depositAmount,
    ...(priceNote
      ? { internalNotes: [estimate.internalNotes, priceNote].filter(Boolean).join("\n") }
      : {}),
  });
  const updated = await db.getEstimateById(businessId, estimate.id);
  if (!updated) throw new Error(`Estimate ${estimateId} not found after update`);
  return { takeoff, estimate: updated, priceNote };
}
