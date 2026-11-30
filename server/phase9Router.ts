/**
 * Phase 9 — differentiation routers (backend only; app worker follows).
 *
 * - `featureFlags`: per-business on/off switches for the six Phase 9
 *   features. A missing row means ENABLED (default-on).
 * - `instantQuoteFlows` / `instantQuotes`: public instant-quote
 *   questionnaires (per-IP rate-limited 5/hour, same pattern as
 *   booking.submit) + staff review (approve = human review step that
 *   creates a real draft estimate).
 * - `aiAssist`: deterministic (rule-based, works today) + LLM-adapter
 *   suggestions. Deterministic output is never labelled AI output.
 * - `measurements`: pure-math measurements + apply-to-estimate.
 * - `automations`: rule config + runs + runNow (the scheduler tick
 *   runs the rules per business — see server/recurring-scheduler.ts).
 * - `campaigns`: tag-segmented email/SMS campaigns via the Phase 7
 *   delivery layer (honest not_configured rows when unconfigured).
 * - `finance`: financing affordance only — a flag, no provider.
 *
 * Scoping (Phase 8 rules): every business procedure uses
 * ctxBusinessId(ctx); cross-tenant single-row reads return NOT_FOUND;
 * single-row getters return null, never undefined. When a feature is
 * OFF, its public submit and staff mutating endpoints refuse with a
 * clear error; read endpoints return the flag state.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as db from "./db";
import * as phase9 from "./phase9";
import {
  computeIndicativeRange,
  validateInstantQuoteAnswers,
  type InstantQuoteQuestion,
} from "./instantQuotes";
import {
  generateDeterministicSuggestions,
  generateLlmSuggestions,
  getAiAssistStatus,
} from "./aiAssist";
import { computeMeasurement } from "./measurements";
import { runAutomationRule } from "./automations";
import { sendClientMessage } from "./integrations/delivery";
import { getEnvConfig } from "./integrations/config";
import {
  computeEstimateTotals,
  estimateLineItemSchema,
  parseEstimateLineItems,
} from "./estimates";
import type { FeatureFlagName } from "../drizzle/schema";

// ---------- Phase 9 — public instant-quote rate limit ----------
// Same pattern as the booking form (routers.ts): max 5 submissions per
// IP per hour, process-local. Reset is exported for tests.
const INSTANT_QUOTE_RATE_LIMIT_MAX = 5;
const INSTANT_QUOTE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const instantQuoteSubmissionsByIp = new Map<string, number[]>();

export function __resetInstantQuoteRateLimits(): void {
  instantQuoteSubmissionsByIp.clear();
}

function getRequestIp(ctx: { req?: unknown }): string {
  const req = ctx.req as { ip?: unknown; headers?: Record<string, unknown> } | undefined;
  if (typeof req?.ip === "string" && req.ip) return req.ip;
  const forwarded = req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function checkInstantQuoteRateLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (instantQuoteSubmissionsByIp.get(ip) ?? []).filter(
    (t) => now - t < INSTANT_QUOTE_RATE_LIMIT_WINDOW_MS,
  );
  if (recent.length >= INSTANT_QUOTE_RATE_LIMIT_MAX) {
    instantQuoteSubmissionsByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  instantQuoteSubmissionsByIp.set(ip, recent);
  return true;
}

// ---------- Feature-flag helpers ----------

const FEATURE_LABELS: Record<FeatureFlagName, string> = {
  instant_quotes: "Instant quotes",
  ai_assist: "AI-assisted estimating",
  measurements: "Measurements",
  automations: "Automations",
  campaigns: "Marketing campaigns",
  financing: "Financing",
};

const FEATURE_VERBS: Record<FeatureFlagName, { verb: string; pronoun: string }> = {
  instant_quotes: { verb: "are", pronoun: "them" },
  ai_assist: { verb: "is", pronoun: "it" },
  measurements: { verb: "are", pronoun: "them" },
  automations: { verb: "are", pronoun: "them" },
  campaigns: { verb: "are", pronoun: "them" },
  financing: { verb: "is", pronoun: "it" },
};

/** Mutating endpoints refuse when the feature is OFF for this business. */
async function requireFeatureEnabled(businessId: number, feature: FeatureFlagName): Promise<void> {
  if (!(await phase9.isFeatureEnabled(businessId, feature))) {
    const { verb, pronoun } = FEATURE_VERBS[feature];
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${FEATURE_LABELS[feature]} ${verb} disabled for this business. An admin can re-enable ${pronoun} in feature flags.`,
    });
  }
}

async function getFlowOrThrow(businessId: number, flowId: number) {
  const flow = await phase9.getInstantQuoteFlowById(businessId, flowId);
  if (!flow) throw new TRPCError({ code: "NOT_FOUND", message: "Instant quote flow not found" });
  return flow;
}

async function getQuoteOrThrow(businessId: number, id: number) {
  const quote = await phase9.getInstantQuoteById(businessId, id);
  if (!quote) throw new TRPCError({ code: "NOT_FOUND", message: "Instant quote not found" });
  return quote;
}

// ---------- Flow question validation ----------

const flowOptionSchema = z.object({
  value: z.string().min(1).max(100),
  label: z.string().min(1).max(255),
  priceDelta: z.number().min(0).max(1_000_000).optional(),
  priceBookItemId: z.number().int().positive().optional(),
});

const flowQuestionSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .max(50)
      .regex(/^[a-z0-9_]+$/, "question key must be lowercase letters, digits and underscores"),
    label: z.string().min(1).max(255),
    type: z.enum(["choice", "number", "text"]),
    options: z.array(flowOptionSchema).min(1).optional(),
    required: z.boolean(),
  })
  .refine((q) => q.type !== "choice" || (q.options && q.options.length > 0), {
    message: "choice questions need at least one option",
  });

const flowQuestionsSchema = z
  .array(flowQuestionSchema)
  .min(1)
  .max(20)
  .refine((qs) => new Set(qs.map((q) => q.key)).size === qs.length, {
    message: "question keys must be unique",
  });

/** Referenced price book items must exist in this business (else the flow would price from another tenant's items). */
async function assertFlowPriceBookItems(businessId: number, questions: InstantQuoteQuestion[]): Promise<void> {
  const ids = new Set<number>();
  for (const q of questions) {
    for (const opt of q.options ?? []) {
      if (opt.priceBookItemId != null) ids.add(opt.priceBookItemId);
    }
  }
  for (const id of ids) {
    const item = await db.getPriceBookItemById(businessId, id);
    if (!item) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Price book item ${id} not found` });
    }
  }
}

// ---------- featureFlags ----------

export const featureFlagsRouter = router({
  list: protectedProcedure.query(({ ctx }) => phase9.getFeatureFlags(ctxBusinessId(ctx))),

  update: adminProcedure
    .input(
      z.object({
        feature: z.enum([
          "instant_quotes",
          "ai_assist",
          "measurements",
          "automations",
          "campaigns",
          "financing",
        ]),
        enabled: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await phase9.upsertFeatureFlag({ businessId, feature: input.feature, enabled: input.enabled });
      return phase9.getFeatureFlags(businessId);
    }),
});

// ---------- instantQuoteFlows ----------

export const instantQuoteFlowsRouter = router({
  /**
   * Public flow list for the instant-quote page (`/quote/<slug>`).
   * Added by the Phase 9 APP worker: the landed backend had no public
   * way to read flows, so a public visitor could not pick a flow or
   * answer its questions — only staff (protected `list`/`get`) could.
   * Returns ACTIVE flows only (questions included — they are the
   * public questionnaire by design), plus the feature state. Unknown
   * slug -> NOT_FOUND, same as `instantQuotes.submit`. When the
   * feature is OFF the list is empty and the page shows the honest
   * disabled state instead of a form.
   */
  publicList: publicProcedure
    .input(z.object({ businessSlug: z.string().min(1).max(255) }))
    .query(async ({ input }) => {
      const business = await db.getBusinessBySlug(input.businessSlug);
      if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
      const featureEnabled = await phase9.isFeatureEnabled(business.id, "instant_quotes");
      if (!featureEnabled) return { flows: [], featureEnabled: false };
      const flows = (await phase9.getInstantQuoteFlows(business.id)).filter((f) => f.active);
      return { flows, featureEnabled: true };
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const [flows, featureEnabled] = await Promise.all([
      phase9.getInstantQuoteFlows(businessId),
      phase9.isFeatureEnabled(businessId, "instant_quotes"),
    ]);
    return { flows, featureEnabled };
  }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => getFlowOrThrow(ctxBusinessId(ctx), input.id)),

  create: adminProcedure
    .input(
      z.object({
        serviceCategoryId: z.number().int().positive().optional().nullable(),
        name: z.string().min(1).max(255),
        active: z.boolean().optional(),
        questions: flowQuestionsSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "instant_quotes");
      if (input.serviceCategoryId != null) {
        const categories = await db.getServiceCategories(businessId);
        if (!categories.some((c) => c.id === input.serviceCategoryId)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Service category not found" });
        }
      }
      await assertFlowPriceBookItems(businessId, input.questions);
      const id = await phase9.createInstantQuoteFlow({
        businessId,
        serviceCategoryId: input.serviceCategoryId ?? null,
        name: input.name,
        active: input.active ?? true,
        questions: input.questions,
      });
      return phase9.getInstantQuoteFlowById(businessId, id);
    }),

  update: adminProcedure
    .input(
      z.object({
        id: z.number(),
        serviceCategoryId: z.number().int().positive().optional().nullable(),
        name: z.string().min(1).max(255).optional(),
        active: z.boolean().optional(),
        questions: flowQuestionsSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "instant_quotes");
      const existing = await getFlowOrThrow(businessId, input.id);
      const questions = input.questions ?? ((existing.questions ?? []) as InstantQuoteQuestion[]);
      if (input.serviceCategoryId !== undefined && input.serviceCategoryId !== null) {
        const categories = await db.getServiceCategories(businessId);
        if (!categories.some((c) => c.id === input.serviceCategoryId)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Service category not found" });
        }
      }
      await assertFlowPriceBookItems(businessId, questions);
      const { id, ...data } = input;
      await phase9.updateInstantQuoteFlow(businessId, id, {
        ...data,
        questions: input.questions,
      });
      return phase9.getInstantQuoteFlowById(businessId, id);
    }),

  delete: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "instant_quotes");
      await getFlowOrThrow(businessId, input.id);
      const quotes = await phase9.getInstantQuotes(businessId, { flowId: input.id });
      if (quotes.length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Flow has ${quotes.length} instant quote(s) — deactivate it instead of deleting`,
        });
      }
      await phase9.deleteInstantQuoteFlow(businessId, input.id);
      return { deleted: true };
    }),
});

// ---------- instantQuotes ----------

export const instantQuotesRouter = router({
  /**
   * Public submit. SECURITY BOUNDARY: no auth, so the response carries
   * only { quoteId, leadId, indicativeLow, indicativeHigh } and errors
   * are generic where they could leak business existence. Per-IP rate
   * limit: 5 submissions/hour (429 beyond).
   */
  submit: publicProcedure
    .input(
      z.object({
        businessSlug: z.string().min(1).max(255),
        flowId: z.number(),
        customerName: z.string().trim().min(1).max(255),
        customerEmail: z.string().trim().email().max(320),
        customerPhone: z.string().trim().max(20).optional(),
        answers: z.record(z.string(), z.unknown()),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!checkInstantQuoteRateLimit(getRequestIp(ctx))) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many instant quote requests. Please try again later.",
        });
      }
      const business = await db.getBusinessBySlug(input.businessSlug);
      if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "Business not found" });
      const flow = await phase9.getInstantQuoteFlowById(business.id, input.flowId);
      if (!flow || !flow.active) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Instant quote flow not found" });
      }
      await requireFeatureEnabled(business.id, "instant_quotes");
      const questions = (flow.questions ?? []) as InstantQuoteQuestion[];
      const errors = validateInstantQuoteAnswers(questions, input.answers);
      if (errors.length > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: errors.join("; ") });
      }
      // The pricing math takes a sync lookup, so every referenced price
      // book item is resolved up front (a missing item resolves to
      // null -> priceDelta/0 fallback, noted in the stored answers).
      const syncLookup = new Map<number, { unitPrice: number; active: boolean } | null>();
      for (const q of questions) {
        for (const opt of q.options ?? []) {
          if (opt.priceBookItemId != null && !syncLookup.has(opt.priceBookItemId)) {
            const item = await db.getPriceBookItemById(business.id, opt.priceBookItemId);
            syncLookup.set(
              opt.priceBookItemId,
              item ? { unitPrice: Number(item.unitPrice), active: item.active } : null,
            );
          }
        }
      }
      const range = computeIndicativeRange(questions, input.answers, (id) => syncLookup.get(id) ?? null);
      const storedAnswers: Record<string, unknown> = { ...input.answers };
      if (range.notes.length > 0) storedAnswers._pricingNotes = range.notes;
      try {
        const answerSummary = questions
          .map((q) => {
            const value = input.answers[q.key];
            if (value === undefined || value === null || value === "") return null;
            const label =
              q.type === "choice" && typeof value === "string"
                ? (q.options?.find((o) => o.value === value)?.label ?? value)
                : String(value);
            return `${q.label}: ${label}`;
          })
          .filter(Boolean)
          .join("; ");
        const leadId = await db.createLead({
          businessId: business.id,
          source: "instant_quote",
          name: input.customerName,
          email: input.customerEmail,
          phone: input.customerPhone ?? null,
          serviceCategoryId: flow.serviceCategoryId ?? null,
          message: `Instant quote via "${flow.name}"${answerSummary ? `: ${answerSummary}` : ""}`,
          status: "new",
        });
        const quoteId = await phase9.createInstantQuote({
          businessId: business.id,
          flowId: flow.id,
          leadId,
          customerName: input.customerName,
          customerEmail: input.customerEmail,
          customerPhone: input.customerPhone ?? null,
          answers: storedAnswers,
          indicativeLow: range.low.toFixed(2),
          indicativeHigh: range.high.toFixed(2),
          status: "pending_review",
        });
        return { quoteId, leadId, indicativeLow: range.low, indicativeHigh: range.high };
      } catch {
        // Generic: never leak internal/DB detail to a public caller.
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Something went wrong. Please try again later.",
        });
      }
    }),

  list: protectedProcedure
    .input(
      z
        .object({
          status: z.enum(["pending_review", "approved", "converted", "dismissed"]).optional(),
          flowId: z.number().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const [quotes, featureEnabled] = await Promise.all([
        phase9.getInstantQuotes(businessId, input),
        phase9.isFeatureEnabled(businessId, "instant_quotes"),
      ]);
      return { quotes, featureEnabled };
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const quote = await getQuoteOrThrow(businessId, input.id);
      const flow = await phase9.getInstantQuoteFlowById(businessId, quote.flowId);
      return { quote, flow };
    }),

  /**
   * Human review step. Approve creates a real DRAFT estimate for the
   * lead's client (client created from the lead when none exists;
   * lead marked "quoted", NOT won) and moves the quote to approved.
   * Dismiss moves it to dismissed.
   */
  review: adminProcedure
    .input(z.object({ id: z.number(), action: z.enum(["approve", "dismiss"]) }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "instant_quotes");
      const quote = await getQuoteOrThrow(businessId, input.id);
      if (quote.status !== "pending_review") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Instant quote is ${quote.status}, not pending_review`,
        });
      }
      if (input.action === "dismiss") {
        await phase9.updateInstantQuote(businessId, quote.id, { status: "dismissed" });
        return { quote: await phase9.getInstantQuoteById(businessId, quote.id) };
      }
      try {
        const result = await phase9.approveInstantQuote(businessId, quote.id);
        return {
          ...result,
          quote: await phase9.getInstantQuoteById(businessId, quote.id),
        };
      } catch (err) {
        const message = (err as Error).message ?? "";
        if (message.includes("not found")) {
          throw new TRPCError({ code: "NOT_FOUND", message });
        }
        throw new TRPCError({ code: "BAD_REQUEST", message });
      }
    }),

  /** Marks an approved quote converted (only from approved, and only when a draft estimate exists). */
  convert: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "instant_quotes");
      const quote = await getQuoteOrThrow(businessId, input.id);
      if (quote.status !== "approved") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Instant quote is ${quote.status} — only an approved quote can convert`,
        });
      }
      if (!quote.estimateId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Instant quote has no estimate yet — approve it first",
        });
      }
      await phase9.updateInstantQuote(businessId, quote.id, { status: "converted" });
      return phase9.getInstantQuoteById(businessId, quote.id);
    }),
});

// ---------- aiAssist ----------

export const aiAssistRouter = router({
  /** Provider status (Phase 7 pattern): configured only when AI_API_KEY exists; liveVerified is always false — no probe exists yet. */
  status: adminProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    return {
      ...getAiAssistStatus(),
      featureEnabled: await phase9.isFeatureEnabled(businessId, "ai_assist"),
    };
  }),

  generate: protectedProcedure
    .input(
      z.object({
        estimateId: z.number().optional(),
        serviceRequestId: z.number().optional(),
        source: z.enum(["notes", "photo", "manual"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "ai_assist");
      if ((input.estimateId == null) === (input.serviceRequestId == null)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Provide exactly one of estimateId or serviceRequestId",
        });
      }
      let text = "";
      let categoryName: string | null = null;
      let estimateId: number | null = null;
      let serviceRequestId: number | null = null;
      if (input.estimateId != null) {
        const estimate = await db.getEstimateById(businessId, input.estimateId);
        if (!estimate) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
        estimateId = estimate.id;
        const items = parseEstimateLineItems(estimate.lineItems)
          .map((i) => i.description)
          .join("; ");
        text = [estimate.title, estimate.customerNotes, estimate.internalNotes, items]
          .filter(Boolean)
          .join("\n");
        if (estimate.categoryId) {
          const categories = await db.getServiceCategories(businessId);
          categoryName = categories.find((c) => c.id === estimate.categoryId)?.name ?? null;
        }
      } else {
        const job = await db.getServiceRequestById(businessId, input.serviceRequestId as number);
        if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Service request not found" });
        serviceRequestId = job.id;
        text = [job.title, job.description, job.notes, job.completionNotes].filter(Boolean).join("\n");
        if (job.categoryId) {
          const categories = await db.getServiceCategories(businessId);
          categoryName = categories.find((c) => c.id === job.categoryId)?.name ?? null;
        }
      }
      const priceBookItems = await db.getPriceBookItems(businessId, { activeOnly: true });
      const status = getAiAssistStatus();
      let items = generateDeterministicSuggestions(text, priceBookItems, categoryName);
      let provider: "deterministic" | "llm" = "deterministic";
      let generatedBy: "deterministic-rules" | "llm" = "deterministic-rules";
      let llmFallback = false;
      if (status.configured) {
        try {
          items = await generateLlmSuggestions(text, priceBookItems);
          provider = "llm";
          generatedBy = "llm";
        } catch (error) {
          // LLM failure falls back to deterministic — and says so.
          console.warn("[aiAssist] LLM generate failed, falling back to deterministic:", error);
          llmFallback = true;
          items = generateDeterministicSuggestions(text, priceBookItems, categoryName);
        }
      }
      const suggestionId = await phase9.createDraftSuggestion({
        businessId,
        estimateId,
        serviceRequestId,
        source: input.source ?? "notes",
        provider,
        suggestedItems: items,
        status: "pending",
      });
      return { suggestionId, generatedBy, provider, items, llmFallback };
    }),

  list: protectedProcedure
    .input(
      z
        .object({
          estimateId: z.number().optional(),
          serviceRequestId: z.number().optional(),
          status: z.enum(["pending", "applied", "dismissed"]).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const [suggestions, featureEnabled] = await Promise.all([
        phase9.getDraftSuggestions(businessId, input),
        phase9.isFeatureEnabled(businessId, "ai_assist"),
      ]);
      return { suggestions, featureEnabled };
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const suggestion = await phase9.getDraftSuggestionById(ctxBusinessId(ctx), input.id);
      if (!suggestion) throw new TRPCError({ code: "NOT_FOUND", message: "Suggestion not found" });
      return suggestion;
    }),

  /**
   * HUMAN ACTION (`applySuggestion` — the name `apply` is reserved by
   * tRPC and cannot be a procedure name): appends the suggested items
   * to the estimate and recomputes totals server-side. Only from
   * pending, only the owning business's estimate, and only suggestions
   * linked to an estimate (service-request suggestions cannot apply to
   * an estimate).
   */
  applySuggestion: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "ai_assist");
      const suggestion = await phase9.getDraftSuggestionById(businessId, input.id);
      if (!suggestion) throw new TRPCError({ code: "NOT_FOUND", message: "Suggestion not found" });
      if (suggestion.status !== "pending") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Suggestion is ${suggestion.status}, not pending`,
        });
      }
      if (!suggestion.estimateId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Suggestion is linked to a service request, not an estimate",
        });
      }
      const estimate = await db.getEstimateById(businessId, suggestion.estimateId);
      if (!estimate) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      const existing = parseEstimateLineItems(estimate.lineItems);
      const appended = (suggestion.suggestedItems ?? []).map((item) =>
        estimateLineItemSchema.parse({
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          priceBookItemId: item.priceBookItemId ?? null,
        }),
      );
      const merged = [...existing, ...appended];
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
      });
      await phase9.updateDraftSuggestion(businessId, suggestion.id, { status: "applied" });
      return {
        suggestion: await phase9.getDraftSuggestionById(businessId, suggestion.id),
        estimate: await db.getEstimateById(businessId, estimate.id),
      };
    }),

  dismiss: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "ai_assist");
      const suggestion = await phase9.getDraftSuggestionById(businessId, input.id);
      if (!suggestion) throw new TRPCError({ code: "NOT_FOUND", message: "Suggestion not found" });
      if (suggestion.status !== "pending") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Suggestion is ${suggestion.status}, not pending`,
        });
      }
      await phase9.updateDraftSuggestion(businessId, suggestion.id, { status: "dismissed" });
      return phase9.getDraftSuggestionById(businessId, suggestion.id);
    }),
});

// ---------- measurements ----------

const measurementInputsSchema = z.object({
  lengthFt: z.number().positive().optional(),
  widthFt: z.number().positive().optional(),
  heightFt: z.number().positive().optional(),
  perimeterFt: z.number().positive().optional(),
  slopeFactor: z.number().min(1).optional(),
  referenceObjectLengthFt: z.number().positive().optional(),
});

export const measurementsRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        estimateId: z.number().optional(),
        serviceRequestId: z.number().optional(),
        kind: z.enum(["fence", "roof", "lawn", "driveway", "other"]),
        label: z.string().min(1).max(255),
        inputs: measurementInputsSchema,
        source: z.enum(["manual", "photo", "satellite"]).optional(),
        photoNote: z.string().max(2000).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "measurements");
      if (input.estimateId != null) {
        const estimate = await db.getEstimateById(businessId, input.estimateId);
        if (!estimate) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      }
      if (input.serviceRequestId != null) {
        const job = await db.getServiceRequestById(businessId, input.serviceRequestId);
        if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Service request not found" });
      }
      let computed;
      try {
        computed = computeMeasurement(input.kind, input.inputs);
      } catch (err) {
        throw new TRPCError({ code: "BAD_REQUEST", message: (err as Error).message });
      }
      const id = await phase9.createMeasurement({
        businessId,
        estimateId: input.estimateId ?? null,
        serviceRequestId: input.serviceRequestId ?? null,
        kind: input.kind,
        label: input.label,
        inputs: input.inputs,
        computedAreaSqFt: computed.computedAreaSqFt === null ? null : computed.computedAreaSqFt.toFixed(2),
        computedQuantity: computed.computedQuantity.toFixed(2),
        unit: computed.unit,
        source: input.source ?? "manual",
        photoNote: input.photoNote ?? null,
      });
      return phase9.getMeasurementById(businessId, id);
    }),

  list: protectedProcedure
    .input(
      z
        .object({
          estimateId: z.number().optional(),
          serviceRequestId: z.number().optional(),
          kind: z.enum(["fence", "roof", "lawn", "driveway", "other"]).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const [rows, featureEnabled] = await Promise.all([
        phase9.getMeasurements(businessId, input),
        phase9.isFeatureEnabled(businessId, "measurements"),
      ]);
      return { measurements: rows, featureEnabled };
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const measurement = await phase9.getMeasurementById(ctxBusinessId(ctx), input.id);
      if (!measurement) throw new TRPCError({ code: "NOT_FOUND", message: "Measurement not found" });
      return measurement;
    }),

  /**
   * HUMAN ACTION: adds a line item to the estimate with quantity =
   * computedQuantity and unitPrice from the passed price book item —
   * or 0 with a clear note in the estimate's internal notes when no
   * item was passed (or the item is inactive). Never invents a price.
   */
  applyToEstimate: adminProcedure
    .input(
      z.object({
        id: z.number(),
        estimateId: z.number(),
        priceBookItemId: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "measurements");
      const measurement = await phase9.getMeasurementById(businessId, input.id);
      if (!measurement) throw new TRPCError({ code: "NOT_FOUND", message: "Measurement not found" });
      const estimate = await db.getEstimateById(businessId, input.estimateId);
      if (!estimate) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
      let unitPrice = 0;
      let priceNote: string | null = null;
      if (input.priceBookItemId != null) {
        const item = await db.getPriceBookItemById(businessId, input.priceBookItemId);
        if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Price book item not found" });
        if (item.active) {
          unitPrice = Number(item.unitPrice);
        } else {
          priceNote = `Measurement "${measurement.label}" applied with unit price $0 — price book item "${item.name}" is inactive. Set the price before sending.`;
        }
      } else {
        priceNote = `Measurement "${measurement.label}" applied with unit price $0 — no price book item supplied. Set the price before sending.`;
      }
      const existing = parseEstimateLineItems(estimate.lineItems);
      const unitLabel = measurement.unit === "sq_ft" ? "sq ft" : measurement.unit === "linear_ft" ? "linear ft" : "each";
      const lineItem = estimateLineItemSchema.parse({
        description: `${measurement.label} — ${measurement.kind} (${Number(measurement.computedQuantity)} ${unitLabel})`,
        quantity: Number(measurement.computedQuantity),
        unitPrice,
        priceBookItemId: input.priceBookItemId ?? null,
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
      return {
        measurement,
        estimate: await db.getEstimateById(businessId, estimate.id),
        priceNote,
      };
    }),

  /**
   * Satellite measurement status. The live satellite fetch is NOT
   * built: satellite-source rows store caller-supplied pre-computed
   * values only. This reports the env honestly (same var as the
   * Phase 7 Google Maps integration).
   */
  satelliteStatus: protectedProcedure.query(() => {
    const cfg = getEnvConfig("google_maps");
    return {
      configured: cfg.configured,
      missingVars: cfg.missingEnvVars,
      satelliteFetch: "not_built" as const,
      note: "Satellite measurement fetch is not built; satellite-source rows store caller-supplied pre-computed values only.",
    };
  }),
});

// ---------- automations ----------

export const automationsRouter = router({
  rules: protectedProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const [rules, featureEnabled] = await Promise.all([
      phase9.getAutomationRules(businessId),
      phase9.isFeatureEnabled(businessId, "automations"),
    ]);
    return { rules, featureEnabled };
  }),

  updateRule: adminProcedure
    .input(
      z.object({
        id: z.number(),
        enabled: z.boolean().optional(),
        config: z
          .object({
            delayDays: z.number().int().min(0).max(365).optional(),
            maxSends: z.number().int().min(1).max(100).optional().nullable(),
            template: z.string().max(2000).optional().nullable(),
            windowDays: z.number().int().min(1).max(730).optional(),
          })
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "automations");
      const rule = await phase9.getAutomationRuleById(businessId, input.id);
      if (!rule) throw new TRPCError({ code: "NOT_FOUND", message: "Automation rule not found" });
      const { id, config, ...rest } = input;
      // Null in the input clears that config key (the schema type has
      // no nulls); merge over the stored config, dropping nulls.
      const mergedConfig = { ...(rule.config ?? {}) };
      if (config) {
        for (const [key, value] of Object.entries(config)) {
          if (value === null) {
            delete (mergedConfig as Record<string, unknown>)[key];
          } else if (value !== undefined) {
            (mergedConfig as Record<string, unknown>)[key] = value;
          }
        }
      }
      await phase9.updateAutomationRule(businessId, id, {
        ...rest,
        ...(config ? { config: mergedConfig } : {}),
      });
      return phase9.getAutomationRuleById(businessId, id);
    }),

  runs: protectedProcedure
    .input(z.object({ ruleId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const [runs, featureEnabled] = await Promise.all([
        phase9.getAutomationRuns(businessId, input),
        phase9.isFeatureEnabled(businessId, "automations"),
      ]);
      return { runs, featureEnabled };
    }),

  /** Execute one rule immediately (testing). Returns the run summary. */
  runNow: adminProcedure
    .input(z.object({ ruleId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "automations");
      const rule = await phase9.getAutomationRuleById(businessId, input.ruleId);
      if (!rule) throw new TRPCError({ code: "NOT_FOUND", message: "Automation rule not found" });
      return runAutomationRule(businessId, rule.id);
    }),
});

// ---------- campaigns ----------

async function getClientTagOrThrow(businessId: number, tagId: number) {
  const tags = await db.getClientTags(businessId);
  if (!tags.some((t) => t.id === tagId)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Client tag not found" });
  }
}

export const campaignsRouter = router({
  create: adminProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        tagId: z.number().int().positive().optional().nullable(),
        subject: z.string().min(1).max(255),
        body: z.string().min(1).max(10000),
        scheduledAt: z.string().optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "campaigns");
      if (input.tagId != null) await getClientTagOrThrow(businessId, input.tagId);
      const id = await phase9.createCampaign({
        businessId,
        name: input.name,
        tagId: input.tagId ?? null,
        subject: input.subject,
        body: input.body,
        status: input.scheduledAt ? "scheduled" : "draft",
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
      });
      return phase9.getCampaignById(businessId, id);
    }),

  list: protectedProcedure
    .input(z.object({ status: z.enum(["draft", "scheduled", "sent"]).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const [rows, featureEnabled] = await Promise.all([
        phase9.getCampaigns(businessId, input),
        phase9.isFeatureEnabled(businessId, "campaigns"),
      ]);
      return { campaigns: rows, featureEnabled };
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const campaign = await phase9.getCampaignById(ctxBusinessId(ctx), input.id);
      if (!campaign) throw new TRPCError({ code: "NOT_FOUND", message: "Campaign not found" });
      return campaign;
    }),

  update: adminProcedure
    .input(
      z.object({
        id: z.number(),
        name: z.string().min(1).max(255).optional(),
        tagId: z.number().int().positive().optional().nullable(),
        subject: z.string().min(1).max(255).optional(),
        body: z.string().min(1).max(10000).optional(),
        scheduledAt: z.string().optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "campaigns");
      const campaign = await phase9.getCampaignById(businessId, input.id);
      if (!campaign) throw new TRPCError({ code: "NOT_FOUND", message: "Campaign not found" });
      if (campaign.status === "sent") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Campaign already sent — it cannot be edited" });
      }
      if (input.tagId !== undefined && input.tagId !== null) {
        await getClientTagOrThrow(businessId, input.tagId);
      }
      const { id, scheduledAt, ...rest } = input;
      await phase9.updateCampaign(businessId, id, {
        ...rest,
        ...(scheduledAt !== undefined
          ? { scheduledAt: scheduledAt ? new Date(scheduledAt) : null }
          : {}),
      });
      return phase9.getCampaignById(businessId, id);
    }),

  /**
   * HUMAN ACTION: resolves the segment (tag -> clients with that Phase
   * 5 tag; null -> all clients of the business) and creates one
   * delivery row per client per channel (email when the client has an
   * email, SMS when they have a phone) via the Phase 7 delivery layer.
   * When unconfigured, rows are status "not_configured" with the
   * honest reason and the campaign still flips to sent with a
   * deliveryNote saying so — delivery is never pretended.
   */
  send: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "campaigns");
      const campaign = await phase9.getCampaignById(businessId, input.id);
      if (!campaign) throw new TRPCError({ code: "NOT_FOUND", message: "Campaign not found" });
      if (campaign.status === "sent") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Campaign already sent" });
      }
      const segment =
        campaign.tagId != null
          ? await phase9.getClientsByTagId(businessId, campaign.tagId)
          : await db.getClients(businessId);
      let sent = 0;
      let failed = 0;
      let notConfigured = 0;
      let skipped = 0;
      for (const client of segment) {
        const channels: ("email" | "sms")[] = [];
        if (client.email) channels.push("email");
        if (client.phone) channels.push("sms");
        if (channels.length === 0) {
          skipped += 1;
          continue;
        }
        for (const channel of channels) {
          const outcome = await sendClientMessage(businessId, {
            clientId: client.id,
            channel,
            subject: campaign.subject,
            body: campaign.body,
            relatedType: "campaign",
            relatedId: campaign.id,
          });
          if (outcome.sent) {
            sent += 1;
            await phase9.createCampaignDelivery({
              campaignId: campaign.id,
              businessId,
              clientId: client.id,
              channel,
              status: "sent",
            });
          } else if (outcome.reason === "not_configured" || outcome.reason === "disabled") {
            notConfigured += 1;
            await phase9.createCampaignDelivery({
              campaignId: campaign.id,
              businessId,
              clientId: client.id,
              channel,
              status: "not_configured",
              error: `No ${channel} provider configured (${outcome.reason}) — message not sent`,
            });
          } else {
            failed += 1;
            await phase9.createCampaignDelivery({
              campaignId: campaign.id,
              businessId,
              clientId: client.id,
              channel,
              status: "failed",
              error: outcome.error ?? outcome.reason,
            });
          }
        }
      }
      const deliveryNote =
        `Segment: ${segment.length} client(s)` +
        (campaign.tagId != null ? ` (tag ${campaign.tagId})` : " (all clients)") +
        ` — ${sent} sent, ${notConfigured} not_configured (no provider), ${failed} failed, ${skipped} skipped (no email or phone).` +
        (notConfigured > 0
          ? " No email/SMS provider is configured, so nothing was actually delivered — rows are recorded as not_configured."
          : "");
      await phase9.updateCampaign(businessId, campaign.id, {
        status: "sent",
        sentAt: new Date(),
        deliveryNote,
      });
      return {
        campaign: await phase9.getCampaignById(businessId, campaign.id),
        deliveries: { total: sent + failed + notConfigured, sent, failed, notConfigured, skipped },
      };
    }),

  deliveries: protectedProcedure
    .input(z.object({ campaignId: z.number() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const campaign = await phase9.getCampaignById(businessId, input.campaignId);
      if (!campaign) throw new TRPCError({ code: "NOT_FOUND", message: "Campaign not found" });
      return phase9.getCampaignDeliveries(businessId, input.campaignId);
    }),

  /** Lead counts by source for the business (reuses existing leads data; no new tracking). */
  sourceReport: protectedProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const counts = await phase9.getLeadSourceCounts(businessId);
    return {
      counts,
      total: counts.reduce((sum, c) => sum + c.count, 0),
      featureEnabled: await phase9.isFeatureEnabled(businessId, "campaigns"),
    };
  }),
});

// ---------- finance (affordance only) ----------

export const financeRouter = router({
  /** No provider exists: always not_configured. The app surfaces the flag only. */
  status: protectedProcedure.query(async ({ ctx }) => ({
    configured: false,
    provider: "none" as const,
    missingVars: ["FINANCE_PROVIDER_API_KEY"],
    featureEnabled: await phase9.isFeatureEnabled(ctxBusinessId(ctx), "financing"),
  })),

  /** Staff-mark a draft estimate or invoice as finance-eligible. Parent ownership is verified first (cross-tenant -> NOT_FOUND). */
  setEligible: adminProcedure
    .input(
      z.object({
        type: z.enum(["estimate", "invoice"]),
        id: z.number(),
        eligible: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await requireFeatureEnabled(businessId, "financing");
      if (input.type === "estimate") {
        const estimate = await db.getEstimateById(businessId, input.id);
        if (!estimate) throw new TRPCError({ code: "NOT_FOUND", message: "Estimate not found" });
        await phase9.setEstimateFinanceEligible(businessId, input.id, input.eligible);
      } else {
        const invoice = await db.getInvoiceById(businessId, input.id);
        if (!invoice) throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
        await phase9.setInvoiceFinanceEligible(businessId, input.id, input.eligible);
      }
      return { type: input.type, id: input.id, eligible: input.eligible };
    }),
});
