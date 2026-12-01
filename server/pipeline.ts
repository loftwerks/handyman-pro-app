/**
 * Phase 10D — lead pipeline auto-advance (lead → bid → contract → completed).
 *
 * The pipeline stages live on the Phase 5 `leads.status` enum (extended
 * in 10D with "bid" | "contract" | "completed" — the existing enum
 * genuinely could not express them, so it was extended, not replaced
 * with a parallel pipeline table). The forward order is:
 *
 *   new < contacted < quoted < bid < contract < won < completed
 *
 * "lost" is terminal (a side state, never a forward step). Transitions
 * only ever move forward; a rule that would move a lead backwards or
 * sideways is a no-op. Every transition is idempotent: running the same
 * event twice changes nothing the second time and writes no duplicate
 * note.
 *
 * Rule table (pure — `nextPipelineStage`, unit-tested):
 * - opportunity_tracked (a bid opportunity moves to a tracked/bid
 *   state): new/contacted/quoted → "bid".
 * - opportunity_won (the opportunity is marked won): "bid" → "contract".
 * - estimate_approved (an estimate linked to the lead is approved):
 *   "bid"/"quoted" → "contract".
 * - job_created (a job is created from the bid/estimate): "bid" →
 *   "contract". (leads.convert sets "won" itself, which is past
 *   "contract" — a won lead never regresses.)
 * - job_completed (the job linked to the lead completes):
 *   "bid"/"contract"/"won" → "completed".
 *
 * Every transition writes a note recording what drove it (event, source
 * record id, date). Leads have no communications table in Phase 5, so
 * the note is appended to the lead's `message` field
 * (`appendLeadNote`) — the same pattern 10C uses for lead-addressed
 * follow-up send attempts. A lead that already has a client gets the
 * note on the lead only (the client record is not double-written).
 *
 * TENANCY (Phase 8): every function takes `businessId` first;
 * single-row getters return null, never undefined.
 */
import * as db from "./db";
import type { Lead } from "../drizzle/schema";
import { getBidOpportunityById } from "./bidBoard";

// ---------------------------------------------------------------------------
// Pure rule table
// ---------------------------------------------------------------------------

/** Forward pipeline order (lost is terminal and outside this order). */
export const PIPELINE_ORDER = ["new", "contacted", "quoted", "bid", "contract", "won", "completed"] as const;

export type PipelineStage = (typeof PIPELINE_ORDER)[number] | "lost";

export type PipelineEvent =
  | "opportunity_tracked"
  | "opportunity_won"
  | "estimate_approved"
  | "job_created"
  | "job_completed";

/**
 * PURE: the stage a lead moves to for one pipeline event, or null when
 * the event changes nothing (already at/past the target stage, or the
 * event does not apply to this stage). Never moves a lead backwards.
 */
export function nextPipelineStage(
  current: Lead["status"],
  event: PipelineEvent,
): Lead["status"] | null {
  switch (event) {
    case "opportunity_tracked":
      return current === "new" || current === "contacted" || current === "quoted" ? "bid" : null;
    case "opportunity_won":
      return current === "bid" ? "contract" : null;
    case "estimate_approved":
      return current === "bid" || current === "quoted" ? "contract" : null;
    case "job_created":
      return current === "bid" ? "contract" : null;
    case "job_completed":
      return current === "bid" || current === "contract" || current === "won" ? "completed" : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Lead notes (the audit trail — leads have no communications table)
// ---------------------------------------------------------------------------

/** Append one dated audit line to a lead's message field. Never throws. */
export async function appendLeadNote(businessId: number, leadId: number, note: string): Promise<void> {
  try {
    const lead = await db.getLeadById(businessId, leadId);
    if (!lead) return;
    const dated = `[${new Date().toISOString().slice(0, 10)}] ${note}`;
    const message = lead.message ? `${lead.message}\n${dated}` : dated;
    await db.updateLead(businessId, leadId, { message });
  } catch (error) {
    console.warn(`[Pipeline] Failed to append note to lead ${leadId}:`, error);
  }
}

// ---------------------------------------------------------------------------
// Bid → lead wiring
// ---------------------------------------------------------------------------

export interface BidLeadResult {
  lead: Lead;
  /** True when this call created the lead (false = linked the existing one). */
  created: boolean;
}

/**
 * Get-or-create the lead for one bid opportunity. Never duplicates: a
 * lead with this opportunity id already linked is returned as-is. The
 * lead is created with source "bid" and stage "bid", and its message
 * records how it arrived (opportunity id + title + agency + due date).
 * Throws when the opportunity does not exist in this business.
 */
export async function ensureBidLead(businessId: number, opportunityId: number): Promise<BidLeadResult> {
  const existing = await db.getLeadByBidOpportunityId(businessId, opportunityId);
  if (existing) return { lead: existing, created: false };
  const opp = await getBidOpportunityById(businessId, opportunityId);
  if (!opp) throw new Error(`Bid opportunity ${opportunityId} not found`);
  const due = opp.bidDueAt instanceof Date ? opp.bidDueAt : new Date(opp.bidDueAt);
  const dueText = Number.isNaN(due.getTime()) ? "due date unknown" : `due ${due.toISOString().slice(0, 10)}`;
  const leadId = await db.createLead({
    businessId,
    source: "bid",
    name: opp.agency,
    email: null,
    phone: null,
    serviceCategoryId: null,
    message:
      `Bid opportunity #${opp.id}: "${opp.title}" — ${opp.agency}, ${opp.location} (${dueText}). ` +
      `Arrived via the bid board (${opp.primeOrSub === "sub" ? "subcontract" : "prime"} opportunity).`,
    preferredDate: null,
    preferredTimeWindow: null,
    status: "bid",
    clientId: null,
    serviceRequestId: null,
    estimateId: null,
    bidOpportunityId: opp.id,
  });
  const lead = await db.getLeadById(businessId, leadId);
  if (!lead) throw new Error("Failed to create bid lead");
  return { lead, created: true };
}

// ---------------------------------------------------------------------------
// Applying events
// ---------------------------------------------------------------------------

export interface ApplyPipelineEventResult {
  lead: Lead;
  /** True when the event moved the lead to a new stage (and wrote a note). */
  changed: boolean;
  from: Lead["status"];
  to: Lead["status"];
}

function describeEvent(event: PipelineEvent, source: { kind: string; id: number }): string {
  switch (event) {
    case "opportunity_tracked":
      return `Pipeline: bid opportunity #${source.id} moved to a tracked state`;
    case "opportunity_won":
      return `Pipeline: bid opportunity #${source.id} marked won`;
    case "estimate_approved":
      return `Pipeline: estimate #${source.id} approved`;
    case "job_created":
      return `Pipeline: job #${source.id} created from the bid`;
    case "job_completed":
      return `Pipeline: job #${source.id} completed`;
    default:
      return `Pipeline: ${event} (${source.kind} #${source.id})`;
  }
}

/**
 * Apply one pipeline event to one lead. Idempotent: when the rule
 * table says the event changes nothing, the lead is returned untouched
 * (no status change, no duplicate note). When it moves the lead, the
 * status is updated AND a note records what drove it (event + source
 * record id). Never throws for a missing lead — returns the lead as
 * null in that case (the router maps it to NOT_FOUND).
 */
export async function applyPipelineEvent(
  businessId: number,
  leadId: number,
  event: PipelineEvent,
  source: { kind: "opportunity" | "estimate" | "job"; id: number },
): Promise<ApplyPipelineEventResult | null> {
  const lead = await db.getLeadById(businessId, leadId);
  if (!lead) return null;
  const next = nextPipelineStage(lead.status, event);
  if (!next) return { lead, changed: false, from: lead.status, to: lead.status };
  const updated = await db.updateLead(businessId, leadId, { status: next });
  const note = `${describeEvent(event, source)} — stage ${lead.status} → ${next}.`;
  await appendLeadNote(businessId, leadId, note);
  return { lead: updated ?? lead, changed: true, from: lead.status, to: next };
}

/**
 * Apply a pipeline event to the lead linked to one bid opportunity
 * (creating the lead first when the opportunity has none). Used by the
 * bidBoard status flow. Returns null only when the opportunity does
 * not exist in this business.
 */
export async function applyPipelineEventForOpportunity(
  businessId: number,
  opportunityId: number,
  event: PipelineEvent,
): Promise<ApplyPipelineEventResult & { leadCreated: boolean }> {
  const { lead, created } = await ensureBidLead(businessId, opportunityId);
  const result = await applyPipelineEvent(businessId, lead.id, event, { kind: "opportunity", id: opportunityId });
  if (!result) throw new Error(`Bid lead ${lead.id} not found after ensure`);
  return { ...result, leadCreated: created };
}

// ---------------------------------------------------------------------------
// Hooks called from the existing flows (best-effort — never fatal)
// ---------------------------------------------------------------------------

/** An estimate was approved: the lead behind that estimate moves to "contract". */
export async function onEstimateApproved(businessId: number, estimateId: number): Promise<void> {
  try {
    const lead = await db.getLeadByEstimateId(businessId, estimateId);
    if (!lead) return;
    await applyPipelineEvent(businessId, lead.id, "estimate_approved", { kind: "estimate", id: estimateId });
  } catch (error) {
    console.warn(`[Pipeline] onEstimateApproved failed for estimate ${estimateId}:`, error);
  }
}

/**
 * A job was created (estimates.convert / leads.convert): the lead
 * behind that job moves to "contract" when it is still at "bid". A
 * bid lead already converted to "won" by leads.convert gets a note
 * instead (won is past contract — never regress it).
 */
export async function onJobCreated(businessId: number, serviceRequestId: number): Promise<void> {
  try {
    const lead = await db.getLeadByServiceRequestId(businessId, serviceRequestId);
    if (!lead) return;
    const result = await applyPipelineEvent(businessId, lead.id, "job_created", { kind: "job", id: serviceRequestId });
    if (!result?.changed && lead.status === "won" && lead.source === "bid") {
      // Idempotent: the note names the job, so a second call for the
      // same job must not append it again.
      const fresh = await db.getLeadById(businessId, lead.id);
      if (fresh && !fresh.message?.includes(`job #${serviceRequestId} created from the bid`)) {
        await appendLeadNote(
          businessId,
          lead.id,
          `Pipeline: job #${serviceRequestId} created from the bid — lead already won (converted), stage unchanged.`,
        );
      }
    }
  } catch (error) {
    console.warn(`[Pipeline] onJobCreated failed for job ${serviceRequestId}:`, error);
  }
}

/** A job completed: the lead behind that job moves to "completed". */
export async function onJobCompleted(businessId: number, serviceRequestId: number): Promise<void> {
  try {
    const lead = await db.getLeadByServiceRequestId(businessId, serviceRequestId);
    if (!lead) return;
    await applyPipelineEvent(businessId, lead.id, "job_completed", { kind: "job", id: serviceRequestId });
  } catch (error) {
    console.warn(`[Pipeline] onJobCompleted failed for job ${serviceRequestId}:`, error);
  }
}
