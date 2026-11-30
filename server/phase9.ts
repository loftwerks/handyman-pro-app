/**
 * Phase 9 — differentiation data layer.
 *
 * Plain data access for the Phase 9 tables (feature flags, instant
 * quotes, AI draft suggestions, measurements, automation rules/runs,
 * campaigns + deliveries). Every function takes `businessId` first and
 * filters by it; single-row getters return `null`, never `undefined`
 * (Phase 3 lesson); cross-tenant reads therefore return null and the
 * routers turn that into NOT_FOUND, never leaking existence.
 *
 * REPO QUIRK (verified live 2026-11-29): Drizzle/mysql2 returns `json()`
 * columns as JSON *strings*, not parsed values. Every read of a JSON
 * column goes through the parse helpers below; never call `.map` on a
 * raw row's JSON field.
 *
 * Business logic lives in the sibling pure modules (instantQuotes.ts,
 * aiAssist.ts, measurements.ts) and the rule engine (automations.ts);
 * this file is storage only, mirroring server/db.ts conventions.
 */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import {
  automationRules,
  automationRuns,
  businessFeatureFlags,
  campaignDeliveries,
  campaigns,
  clientCommunications,
  clients,
  clientTagLinks,
  estimates,
  estimateDraftSuggestions,
  instantQuoteFlows,
  instantQuotes,
  invoices,
  leads,
  measurements,
  portalAccounts,
  type AutomationRuleType,
  type FeatureFlagName,
  type InsertAutomationRule,
  type InsertAutomationRun,
  type InsertBusinessFeatureFlag,
  type InsertCampaign,
  type InsertCampaignDelivery,
  type InsertEstimateDraftSuggestion,
  type InsertInstantQuote,
  type InsertInstantQuoteFlow,
  type InsertMeasurement,
  AUTOMATION_RULE_TYPES,
  FEATURE_FLAG_NAMES,
} from "../drizzle/schema";
import {
  createClient,
  createEstimate,
  generateEstimateNumber,
  generateInitialPortalPassword,
  getBusinessSettings,
  getClientById,
  getDb,
  getLeadById,
  getPriceBookItemById,
  updateLead,
} from "./db";
import { hashPassword } from "./_core/passwords";
import { computeEstimateTotals } from "./estimates";
import { buildInstantQuoteLineItems } from "./instantQuotes";

// ---------------------------------------------------------------------------
// JSON normalization (repo quirk — see header)
// ---------------------------------------------------------------------------

function parseJsonObject<T>(value: unknown): T | null {
  if (value == null) return null;
  if (typeof value === "object") return value as T;
  if (typeof value === "string" && value.trim() !== "") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return null;
}

function parseJsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

// ---------------------------------------------------------------------------
// Feature flags
// ---------------------------------------------------------------------------

export const ALL_FEATURE_FLAGS: readonly FeatureFlagName[] = FEATURE_FLAG_NAMES;

/**
 * A missing row means ENABLED (default-on): a new business gets every
 * Phase 9 feature until an admin turns one off. `list` materialises all
 * six flags so the app always sees the full set.
 */
export async function getFeatureFlags(
  businessId: number,
): Promise<{ feature: FeatureFlagName; enabled: boolean }[]> {
  const db = await getDb();
  if (!db) return FEATURE_FLAG_NAMES.map((feature) => ({ feature, enabled: true }));
  const rows = await db
    .select()
    .from(businessFeatureFlags)
    .where(eq(businessFeatureFlags.businessId, businessId));
  const byFeature = new Map(rows.map((r) => [r.feature as FeatureFlagName, r.enabled]));
  return FEATURE_FLAG_NAMES.map((feature) => ({
    feature,
    enabled: byFeature.get(feature) ?? true,
  }));
}

export async function isFeatureEnabled(businessId: number, feature: FeatureFlagName): Promise<boolean> {
  const db = await getDb();
  if (!db) return true;
  const rows = await db
    .select()
    .from(businessFeatureFlags)
    .where(
      and(eq(businessFeatureFlags.businessId, businessId), eq(businessFeatureFlags.feature, feature)),
    )
    .limit(1);
  // No row = default-on.
  return rows.length === 0 ? true : Boolean(rows[0].enabled);
}

export async function upsertFeatureFlag(data: InsertBusinessFeatureFlag): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const existing = await db
    .select()
    .from(businessFeatureFlags)
    .where(
      and(
        eq(businessFeatureFlags.businessId, data.businessId),
        eq(businessFeatureFlags.feature, data.feature),
      ),
    )
    .limit(1);
  if (existing.length > 0) {
    await db
      .update(businessFeatureFlags)
      .set({ enabled: data.enabled })
      .where(eq(businessFeatureFlags.id, existing[0].id));
    return;
  }
  await db.insert(businessFeatureFlags).values(data);
}

// ---------------------------------------------------------------------------
// Instant-quote flows
// ---------------------------------------------------------------------------

function normalizeFlowRow<T extends { questions?: unknown }>(row: T): T {
  return { ...row, questions: parseJsonArray((row as { questions?: unknown }).questions) };
}

export async function getInstantQuoteFlows(businessId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(instantQuoteFlows)
    .where(eq(instantQuoteFlows.businessId, businessId))
    .orderBy(desc(instantQuoteFlows.createdAt), desc(instantQuoteFlows.id));
  return rows.map(normalizeFlowRow);
}

export async function getInstantQuoteFlowById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(instantQuoteFlows)
    .where(and(eq(instantQuoteFlows.businessId, businessId), eq(instantQuoteFlows.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeFlowRow(result[0]) : null;
}

export async function createInstantQuoteFlow(data: InsertInstantQuoteFlow): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(instantQuoteFlows).values(data);
  return result[0].insertId;
}

export async function updateInstantQuoteFlow(
  businessId: number,
  id: number,
  data: Partial<InsertInstantQuoteFlow>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(instantQuoteFlows)
    .set(data)
    .where(and(eq(instantQuoteFlows.businessId, businessId), eq(instantQuoteFlows.id, id)));
}

export async function deleteInstantQuoteFlow(businessId: number, id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .delete(instantQuoteFlows)
    .where(and(eq(instantQuoteFlows.businessId, businessId), eq(instantQuoteFlows.id, id)));
}

// ---------------------------------------------------------------------------
// Instant quotes
// ---------------------------------------------------------------------------

function normalizeQuoteRow<T extends { answers?: unknown }>(row: T): T {
  return { ...row, answers: parseJsonObject((row as { answers?: unknown }).answers) ?? {} };
}

export async function getInstantQuotes(
  businessId: number,
  filters?: { status?: string; flowId?: number },
) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(instantQuotes.businessId, businessId)];
  if (filters?.status) {
    conditions.push(eq(instantQuotes.status, filters.status as "pending_review" | "approved" | "converted" | "dismissed"));
  }
  if (filters?.flowId) {
    conditions.push(eq(instantQuotes.flowId, filters.flowId));
  }
  const rows = await db
    .select()
    .from(instantQuotes)
    .where(and(...conditions))
    .orderBy(desc(instantQuotes.createdAt), desc(instantQuotes.id));
  return rows.map(normalizeQuoteRow);
}

export async function getInstantQuoteById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(instantQuotes)
    .where(and(eq(instantQuotes.businessId, businessId), eq(instantQuotes.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeQuoteRow(result[0]) : null;
}

export async function createInstantQuote(data: InsertInstantQuote): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(instantQuotes).values(data);
  return result[0].insertId;
}

export async function updateInstantQuote(
  businessId: number,
  id: number,
  data: Partial<InsertInstantQuote>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(instantQuotes)
    .set(data)
    .where(and(eq(instantQuotes.businessId, businessId), eq(instantQuotes.id, id)));
}

export interface ApproveInstantQuoteResult {
  quoteId: number;
  estimateId: number;
  estimateNumber: string;
  clientId: number;
  /** Staff-set initial portal password — returned ONCE when a new portal account was created. */
  portalPassword: string | null;
}

/**
 * Approve a pending instant quote (HUMAN REVIEW STEP): creates a real
 * DRAFT estimate for the lead's client — creating the client from the
 * lead first when none exists yet (follows the leads.convert pattern:
 * client + portal account with a staff-set initial password, returned
 * once) — links the estimate, and moves the quote to "approved".
 * The lead is marked "quoted" (NOT "won": no job exists yet, and the
 * quote still has to convert). Throws when the quote/lead/flow does
 * not exist or the quote is not pending_review.
 */
export async function approveInstantQuote(
  businessId: number,
  quoteId: number,
): Promise<ApproveInstantQuoteResult> {
  const quote = await getInstantQuoteById(businessId, quoteId);
  if (!quote) throw new Error(`Instant quote ${quoteId} not found`);
  if (quote.status !== "pending_review") {
    throw new Error(`Instant quote ${quoteId} is ${quote.status}, not pending_review`);
  }
  const flow = await getInstantQuoteFlowById(businessId, quote.flowId);
  if (!flow) throw new Error(`Instant quote flow ${quote.flowId} not found`);
  const lead = quote.leadId ? await getLeadById(businessId, quote.leadId) : null;
  if (quote.leadId && !lead) throw new Error(`Lead ${quote.leadId} not found`);

  // Client: reuse the lead's linked client, else create one from the
  // lead (or, when the quote has no lead, from the quote itself).
  let clientId: number;
  let portalPassword: string | null = null;
  if (lead?.clientId) {
    const linked = await getClientById(businessId, lead.clientId);
    if (!linked) throw new Error(`Client ${lead.clientId} not found`);
    clientId = linked.id;
  } else {
    const name = lead?.name ?? quote.customerName;
    const email = lead?.email ?? quote.customerEmail;
    const phone = lead?.phone ?? quote.customerPhone ?? null;
    clientId = await createClient({ businessId, name, email: email ?? null, phone });
  }
  const client = await getClientById(businessId, clientId);
  if (!client) throw new Error(`Client ${clientId} not found`);

  // Portal account (convertLead pattern): only when the client has an
  // email and no account yet; the initial password is returned ONCE.
  if (client.email) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    const existing = await db
      .select()
      .from(portalAccounts)
      .where(
        and(eq(portalAccounts.businessId, businessId), eq(portalAccounts.clientId, clientId)),
      )
      .limit(1);
    if (existing.length === 0) {
      portalPassword = generateInitialPortalPassword();
      await db.insert(portalAccounts).values({
        businessId,
        clientId,
        email: client.email,
        passwordHash: await hashPassword(portalPassword),
      });
    }
  }

  // Draft estimate from the answered questions: priced option lines
  // (current price book, same lookup as submit). With no priced
  // answers, one honest line at the indicative low — never an empty
  // estimate, never an invented price. The line-item builder takes a
  // sync lookup, so every referenced price book item is resolved up
  // front (a missing item resolves to null -> priceDelta/0 fallback).
  const questions = (flow.questions ?? []) as Parameters<typeof buildInstantQuoteLineItems>[0];
  const answers = (quote.answers ?? {}) as Record<string, unknown>;
  const syncLookup = new Map<number, { unitPrice: number; active: boolean } | null>();
  for (const q of questions) {
    for (const opt of q.options ?? []) {
      if (opt.priceBookItemId != null && !syncLookup.has(opt.priceBookItemId)) {
        const item = await getPriceBookItemById(businessId, opt.priceBookItemId);
        syncLookup.set(
          opt.priceBookItemId,
          item ? { unitPrice: Number(item.unitPrice), active: item.active } : null,
        );
      }
    }
  }
  let lineItems = buildInstantQuoteLineItems(questions, answers, (id) => syncLookup.get(id) ?? null);
  if (lineItems.length === 0) {
    lineItems = [
      {
        description: `Instant quote — ${flow.name}`,
        quantity: 1,
        unitPrice: Number(quote.indicativeLow),
        priceBookItemId: null,
      },
    ];
  }
  const settings = await getBusinessSettings(businessId);
  const taxRatePct = Number(settings?.taxRate ?? 0);
  const totals = computeEstimateTotals(lineItems, { taxRatePct });
  const estimateNumber = await generateEstimateNumber(businessId);
  const estimateId = await createEstimate({
    businessId,
    estimateNumber,
    clientId,
    categoryId: flow.serviceCategoryId ?? null,
    title: `${flow.name} — ${quote.customerName}`,
    propertyAddress: null,
    propertyType: "residential",
    poNumber: null,
    billingContact: null,
    lineItems,
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    taxRate: taxRatePct.toFixed(2),
    taxAmount: totals.taxAmount,
    depositAmount: totals.depositAmount,
    total: totals.total,
    status: "draft",
    expiryDate: null,
    terms: "Instant quote — indicative pricing, to be confirmed by staff before sending.",
    internalNotes: `From instant quote #${quote.id} (${flow.name}); indicative range $${quote.indicativeLow}–$${quote.indicativeHigh}.`,
    customerNotes: null,
    sentAt: null,
    viewedAt: null,
    respondedAt: null,
    declineReason: null,
    changeRequestMessage: null,
    changeRequestedAt: null,
    convertedServiceRequestId: null,
    deliveryStatus: null,
    deliveryNote: null,
  });

  if (lead) {
    await updateLead(businessId, lead.id, { status: "quoted", estimateId, clientId });
  }
  await updateInstantQuote(businessId, quote.id, { estimateId, status: "approved" });
  return { quoteId: quote.id, estimateId, estimateNumber, clientId, portalPassword };
}

// ---------------------------------------------------------------------------
// AI draft suggestions
// ---------------------------------------------------------------------------

function normalizeSuggestionRow<T extends { suggestedItems?: unknown }>(row: T): T {
  return {
    ...row,
    suggestedItems: parseJsonArray((row as { suggestedItems?: unknown }).suggestedItems),
  };
}

export async function getDraftSuggestions(
  businessId: number,
  filters?: { estimateId?: number; serviceRequestId?: number; status?: string },
) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(estimateDraftSuggestions.businessId, businessId)];
  if (filters?.estimateId) {
    conditions.push(eq(estimateDraftSuggestions.estimateId, filters.estimateId));
  }
  if (filters?.serviceRequestId) {
    conditions.push(eq(estimateDraftSuggestions.serviceRequestId, filters.serviceRequestId));
  }
  if (filters?.status) {
    conditions.push(
      eq(estimateDraftSuggestions.status, filters.status as "pending" | "applied" | "dismissed"),
    );
  }
  const rows = await db
    .select()
    .from(estimateDraftSuggestions)
    .where(and(...conditions))
    .orderBy(desc(estimateDraftSuggestions.createdAt), desc(estimateDraftSuggestions.id));
  return rows.map(normalizeSuggestionRow);
}

export async function getDraftSuggestionById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(estimateDraftSuggestions)
    .where(
      and(
        eq(estimateDraftSuggestions.businessId, businessId),
        eq(estimateDraftSuggestions.id, id),
      ),
    )
    .limit(1);
  return result.length > 0 ? normalizeSuggestionRow(result[0]) : null;
}

export async function createDraftSuggestion(data: InsertEstimateDraftSuggestion): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(estimateDraftSuggestions).values(data);
  return result[0].insertId;
}

export async function updateDraftSuggestion(
  businessId: number,
  id: number,
  data: Partial<InsertEstimateDraftSuggestion>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(estimateDraftSuggestions)
    .set(data)
    .where(
      and(eq(estimateDraftSuggestions.businessId, businessId), eq(estimateDraftSuggestions.id, id)),
    );
}

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

function normalizeMeasurementRow<T extends { inputs?: unknown }>(row: T): T {
  return { ...row, inputs: parseJsonObject((row as { inputs?: unknown }).inputs) ?? {} };
}

export async function getMeasurements(
  businessId: number,
  filters?: { estimateId?: number; serviceRequestId?: number; kind?: string },
) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(measurements.businessId, businessId)];
  if (filters?.estimateId) {
    conditions.push(eq(measurements.estimateId, filters.estimateId));
  }
  if (filters?.serviceRequestId) {
    conditions.push(eq(measurements.serviceRequestId, filters.serviceRequestId));
  }
  if (filters?.kind) {
    conditions.push(
      eq(measurements.kind, filters.kind as "fence" | "roof" | "lawn" | "driveway" | "other"),
    );
  }
  const rows = await db
    .select()
    .from(measurements)
    .where(and(...conditions))
    .orderBy(desc(measurements.createdAt), desc(measurements.id));
  return rows.map(normalizeMeasurementRow);
}

export async function getMeasurementById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(measurements)
    .where(and(eq(measurements.businessId, businessId), eq(measurements.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeMeasurementRow(result[0]) : null;
}

export async function createMeasurement(data: InsertMeasurement): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(measurements).values(data);
  return result[0].insertId;
}

// ---------------------------------------------------------------------------
// Automation rules + runs
// ---------------------------------------------------------------------------

export const DEFAULT_AUTOMATION_CONFIGS: Record<AutomationRuleType, { delayDays?: number; windowDays?: number }> = {
  unanswered_quote: { delayDays: 3 },
  review_request: { delayDays: 3 },
  recurring_reminder: { delayDays: 1 },
  overdue: { delayDays: 0 },
  winback: { delayDays: 0, windowDays: 180 },
};

function normalizeRuleRow<T extends { config?: unknown }>(row: T): T {
  return { ...row, config: parseJsonObject((row as { config?: unknown }).config) ?? {} };
}

/**
 * Create the five default rules for a business when none exist (lazy:
 * called from automations.rules and from the scheduler tick, so a
 * business created by signup — which never touches Phase 9 — still
 * gets its rules). All five are enabled, including winback with a
 * 180-day window. Returns the full rule set.
 */
export async function ensureAutomationRules(businessId: number) {
  const db = await getDb();
  if (!db) return [];
  const existing = await db
    .select()
    .from(automationRules)
    .where(eq(automationRules.businessId, businessId));
  const have = new Set(existing.map((r) => r.type));
  for (const type of AUTOMATION_RULE_TYPES) {
    if (have.has(type)) continue;
    const config = DEFAULT_AUTOMATION_CONFIGS[type];
    await db.insert(automationRules).values({
      businessId,
      type,
      enabled: true,
      config,
    } as InsertAutomationRule);
  }
  const rows = await db
    .select()
    .from(automationRules)
    .where(eq(automationRules.businessId, businessId))
    .orderBy(automationRules.type);
  return rows.map(normalizeRuleRow);
}

export async function getAutomationRules(businessId: number) {
  return ensureAutomationRules(businessId);
}

export async function getAutomationRuleById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(automationRules)
    .where(and(eq(automationRules.businessId, businessId), eq(automationRules.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeRuleRow(result[0]) : null;
}

export async function getAutomationRuleByType(businessId: number, type: AutomationRuleType) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(automationRules)
    .where(and(eq(automationRules.businessId, businessId), eq(automationRules.type, type)))
    .limit(1);
  return result.length > 0 ? normalizeRuleRow(result[0]) : null;
}

export async function updateAutomationRule(
  businessId: number,
  id: number,
  data: Partial<InsertAutomationRule>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(automationRules)
    .set(data)
    .where(and(eq(automationRules.businessId, businessId), eq(automationRules.id, id)));
}

export async function touchAutomationRuleRun(businessId: number, id: number, at: Date): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db
    .update(automationRules)
    .set({ lastRunAt: at })
    .where(and(eq(automationRules.businessId, businessId), eq(automationRules.id, id)));
}

export async function createAutomationRun(data: InsertAutomationRun): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(automationRuns).values(data);
  return result[0].insertId;
}

export async function getAutomationRuns(businessId: number, filters?: { ruleId?: number }) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(automationRuns.businessId, businessId)];
  if (filters?.ruleId) {
    conditions.push(eq(automationRuns.ruleId, filters.ruleId));
  }
  return db
    .select()
    .from(automationRuns)
    .where(and(...conditions))
    .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id));
}

/**
 * Per-day dedupe: has this rule already acted on this target today
 * (any terminal-ish status — queued/sent both count as "acted")?
 * The calendar day is the server-local day, matching the existing
 * scheduler dedupe style (startOfDay, local time).
 */
export async function hasAutomationRunToday(
  businessId: number,
  ruleId: number,
  targetType: string,
  targetId: number,
  action: string,
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(automationRuns)
    .where(
      and(
        eq(automationRuns.businessId, businessId),
        eq(automationRuns.ruleId, ruleId),
        eq(automationRuns.targetType, targetType),
        eq(automationRuns.targetId, targetId),
        eq(automationRuns.action, action),
        gte(automationRuns.createdAt, startOfDay),
      ),
    );
  return (rows[0]?.count ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Campaigns + deliveries
// ---------------------------------------------------------------------------

export async function getCampaigns(businessId: number, filters?: { status?: string }) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(campaigns.businessId, businessId)];
  if (filters?.status) {
    conditions.push(eq(campaigns.status, filters.status as "draft" | "scheduled" | "sent"));
  }
  return db
    .select()
    .from(campaigns)
    .where(and(...conditions))
    .orderBy(desc(campaigns.createdAt), desc(campaigns.id));
}

export async function getCampaignById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.businessId, businessId), eq(campaigns.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createCampaign(data: InsertCampaign): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(campaigns).values(data);
  return result[0].insertId;
}

export async function updateCampaign(
  businessId: number,
  id: number,
  data: Partial<InsertCampaign>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(campaigns)
    .set(data)
    .where(and(eq(campaigns.businessId, businessId), eq(campaigns.id, id)));
}

export async function createCampaignDelivery(data: InsertCampaignDelivery): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(campaignDeliveries).values(data);
  return result[0].insertId;
}

export async function getCampaignDeliveries(businessId: number, campaignId: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(campaignDeliveries)
    .where(
      and(
        eq(campaignDeliveries.businessId, businessId),
        eq(campaignDeliveries.campaignId, campaignId),
      ),
    )
    .orderBy(campaignDeliveries.createdAt, campaignDeliveries.id);
}

/** Clients carrying a Phase 5 tag (campaign segment resolution). */
export async function getClientsByTagId(businessId: number, tagId: number) {
  const db = await getDb();
  if (!db) return [];
  const links = await db
    .select()
    .from(clientTagLinks)
    .where(and(eq(clientTagLinks.businessId, businessId), eq(clientTagLinks.tagId, tagId)));
  if (links.length === 0) return [];
  const ids = links.map((l) => l.clientId);
  const rows = await db
    .select()
    .from(clients)
    .where(and(eq(clients.businessId, businessId)));
  return rows.filter((c) => ids.includes(c.id));
}

/** Lead counts by source for the business (campaigns.sourceReport). Reuses existing leads data. */
export async function getLeadSourceCounts(businessId: number): Promise<{ source: string; count: number }[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ source: leads.source, count: sql<number>`COUNT(*)` })
    .from(leads)
    .where(eq(leads.businessId, businessId))
    .groupBy(leads.source);
  return rows.map((r) => ({ source: r.source, count: Number(r.count ?? 0) }));
}

// ---------------------------------------------------------------------------
// Financing affordance + review-request helper
// ---------------------------------------------------------------------------

export async function setEstimateFinanceEligible(
  businessId: number,
  id: number,
  eligible: boolean,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(estimates)
    .set({ financeEligible: eligible })
    .where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
}

export async function setInvoiceFinanceEligible(
  businessId: number,
  id: number,
  eligible: boolean,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(invoices)
    .set({ financeEligible: eligible })
    .where(and(eq(invoices.businessId, businessId), eq(invoices.id, id)));
}

/**
 * Has a review request already been logged for this job (the
 * requestReviewForJob dedupe: a "Review request queued" communication
 * on the job)? The automation engine checks this before calling
 * requestReviewForJob so it never logs a duplicate "sent" run row.
 */
export async function hasReviewRequestLogged(businessId: number, serviceRequestId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(clientCommunications)
    .where(
      and(
        eq(clientCommunications.businessId, businessId),
        eq(clientCommunications.relatedType, "serviceRequest"),
        eq(clientCommunications.relatedId, serviceRequestId),
        eq(clientCommunications.subject, "Review request queued"),
      ),
    );
  return (rows[0]?.count ?? 0) > 0;
}
