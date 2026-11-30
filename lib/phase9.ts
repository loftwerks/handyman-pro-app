/**
 * Phase 9 — App side: feature flags, instant quotes (public form +
 * staff review + flow manager), AI draft suggestions, measurements,
 * automations, campaigns, financing affordance.
 *
 * LANDED BACKEND (server/phase9Router.ts, HEAD 3c48348, plus the
 * `instantQuoteFlows.publicList` public procedure added by this phase's
 * app worker — see the header of server/phase9Router.ts). Types below
 * are derived from the landed router (`inferRouterOutputs<AppRouter>`),
 * no casts — `pnpm check` fails here first if the backend changes a
 * shape.
 *
 * HONESTY: suggestions carry `generatedBy` ('deterministic-rules' when
 * no LLM key is configured — the screens label that "Rule-based
 * suggestions (not AI)", never "AI"). Satellite measurement reports
 * `not_configured` / `not_built` — the screens show that state, never
 * a fake map. Finance is an affordance only: `finance.status` always
 * reports not configured; the screens show the flag, never an offer.
 * Single-row data is null, never undefined (Phase 3 lesson).
 *
 * Pure helpers live in lib/phase9-utils.ts (no imports) so vitest can
 * load them; re-exported here so screens import everything from one
 * place.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { trpc } from "@/lib/trpc";
import { isNotImplementedError } from "@/lib/phase6-utils";
import type { AppRouter } from "@/server/routers";
import type { MeasurementKind } from "./phase9-utils";

export {
  FEATURE_FLAG_NAMES,
  FEATURE_FLAG_META,
  featureFlagMeta,
  quoteUrlForSlug,
  INSTANT_QUOTE_STATUSES,
  quoteStatusLabel,
  validateQuoteAnswers,
  isValidQuestionKey,
  formatMoney,
  generatedByLabel,
  suggestionStatusLabel,
  MEASUREMENT_KINDS,
  measurementKindLabel,
  measurementUnitLabel,
  previewMeasurement,
  AUTOMATION_RULE_TYPES,
  automationRuleLabel,
  automationRuleDescription,
  automationRunStatusLabel,
  campaignStatusLabel,
  campaignDeliveryStatusLabel,
  leadSourceLabel,
  type FeatureFlagName,
  type FeatureFlagMeta,
  type InstantQuoteStatus,
  type InstantQuoteQuestionType,
  type InstantQuoteOptionInput,
  type InstantQuoteQuestionInput,
  type DraftSuggestionStatus,
  type MeasurementKind,
  type MeasurementUnit,
  type MeasurementSource,
  type MeasurementInputsInput,
  type ComputedMeasurementPreview,
  type MeasurementPreviewResult,
  type AutomationRuleType,
  type AutomationRunStatus,
  type CampaignStatus,
  type CampaignDeliveryStatus,
} from "./phase9-utils";

export type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Contract types (derived from the LANDED Phase 9 router)
// ---------------------------------------------------------------------------

export type FeatureFlagRow = RouterOutputs["featureFlags"]["list"][number];
export type InstantQuoteFlow = RouterOutputs["instantQuoteFlows"]["list"]["flows"][number];
export type PublicFlowList = RouterOutputs["instantQuoteFlows"]["publicList"];
export type InstantQuote = RouterOutputs["instantQuotes"]["list"]["quotes"][number];
export type InstantQuoteDetail = RouterOutputs["instantQuotes"]["get"];
export type InstantQuoteReviewResult = RouterOutputs["instantQuotes"]["review"];
export type DraftSuggestion = RouterOutputs["aiAssist"]["list"]["suggestions"][number];
export type AiAssistGenerateResult = RouterOutputs["aiAssist"]["generate"];
export type AiAssistStatus = RouterOutputs["aiAssist"]["status"];
export type Measurement = RouterOutputs["measurements"]["list"]["measurements"][number];
export type SatelliteStatus = RouterOutputs["measurements"]["satelliteStatus"];
export type AutomationRule = RouterOutputs["automations"]["rules"]["rules"][number];
export type AutomationRun = RouterOutputs["automations"]["runs"]["runs"][number];
export type Campaign = RouterOutputs["campaigns"]["list"]["campaigns"][number];
export type CampaignDelivery = RouterOutputs["campaigns"]["deliveries"][number];
export type LeadSourceReport = RouterOutputs["campaigns"]["sourceReport"];
export type FinanceStatus = RouterOutputs["finance"]["status"];

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

/** tRPC error code, if the error carries one (NOT_FOUND / FORBIDDEN / …). */
export function errorCode(error: unknown): string | null {
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code;
  return typeof code === "string" ? code : null;
}

function isRouterUnavailableError(error: unknown): boolean {
  return isNotImplementedError(
    error as { message?: string; data?: { code?: string } | null } | null,
  );
}

// ---------------------------------------------------------------------------
// Feature flags
// ---------------------------------------------------------------------------

export interface FeatureFlagsQuery {
  flags: FeatureFlagRow[];
  routerAvailable: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
  /** True when the named feature is enabled for this business (missing row = enabled). */
  isEnabled: (feature: string) => boolean;
}

export function useFeatureFlags(): FeatureFlagsQuery {
  const query = trpc.featureFlags.list.useQuery(undefined, { retry: false });
  const flags = query.data ?? [];
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    flags,
    routerAvailable,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    isEnabled: (feature: string) => {
      const row = flags.find((f) => f.feature === feature);
      return row ? row.enabled : true;
    },
  };
}

export function useUpdateFeatureFlag() {
  return trpc.featureFlags.update.useMutation();
}

// ---------------------------------------------------------------------------
// Instant-quote flows — public list (no session) + staff list/get
// ---------------------------------------------------------------------------

export interface PublicFlowsQuery {
  flows: InstantQuoteFlow[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  notFound: boolean;
}

/** Public: active flows for a business slug. No auth; never falls back to a business. */
export function usePublicInstantQuoteFlows(businessSlug: string | null): PublicFlowsQuery {
  const query = trpc.instantQuoteFlows.publicList.useQuery(
    { businessSlug: businessSlug ?? "" },
    { retry: false, enabled: businessSlug !== null && businessSlug !== "" },
  );
  const data = query.data ?? null;
  return {
    flows: data?.flows ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    notFound: errorCode(query.error) === "NOT_FOUND",
  };
}

export interface InstantQuoteFlowsQuery {
  flows: InstantQuoteFlow[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useInstantQuoteFlows(): InstantQuoteFlowsQuery {
  const query = trpc.instantQuoteFlows.list.useQuery(undefined, { retry: false });
  const data = query.data ?? null;
  return {
    flows: data?.flows ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateInstantQuoteFlow() {
  return trpc.instantQuoteFlows.create.useMutation();
}

export function useUpdateInstantQuoteFlow() {
  return trpc.instantQuoteFlows.update.useMutation();
}

export function useDeleteInstantQuoteFlow() {
  return trpc.instantQuoteFlows.delete.useMutation();
}

// ---------------------------------------------------------------------------
// Instant quotes — public submit + staff review
// ---------------------------------------------------------------------------

export function useSubmitInstantQuote() {
  return trpc.instantQuotes.submit.useMutation();
}

export interface InstantQuotesQuery {
  quotes: InstantQuote[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useInstantQuotes(status?: InstantQuote["status"]): InstantQuotesQuery {
  const query = trpc.instantQuotes.list.useQuery(
    status ? { status } : undefined,
    { retry: false },
  );
  const data = query.data ?? null;
  return {
    quotes: data?.quotes ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface InstantQuoteDetailQuery {
  detail: InstantQuoteDetail | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useInstantQuoteDetail(id: number | null): InstantQuoteDetailQuery {
  const query = trpc.instantQuotes.get.useQuery(
    { id: id ?? 0 },
    { retry: false, enabled: id !== null },
  );
  return {
    detail: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useReviewInstantQuote() {
  return trpc.instantQuotes.review.useMutation();
}

export function useConvertInstantQuote() {
  return trpc.instantQuotes.convert.useMutation();
}

// ---------------------------------------------------------------------------
// AI draft suggestions
// ---------------------------------------------------------------------------

export interface AiAssistStatusQuery {
  status: AiAssistStatus | null;
  routerAvailable: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function useAiAssistStatus(): AiAssistStatusQuery {
  const query = trpc.aiAssist.status.useQuery(undefined, { retry: false });
  const routerAvailable = !(query.error !== null && isRouterUnavailableError(query.error));
  return {
    status: query.data ?? null,
    routerAvailable,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export function useGenerateSuggestions() {
  return trpc.aiAssist.generate.useMutation();
}

export interface DraftSuggestionsQuery {
  suggestions: DraftSuggestion[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useDraftSuggestions(input?: {
  estimateId?: number;
  serviceRequestId?: number;
  status?: "pending" | "applied" | "dismissed";
}): DraftSuggestionsQuery {
  const query = trpc.aiAssist.list.useQuery(input ?? {}, { retry: false });
  const data = query.data ?? null;
  return {
    suggestions: data?.suggestions ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useApplySuggestion() {
  return trpc.aiAssist.applySuggestion.useMutation();
}

export function useDismissSuggestion() {
  return trpc.aiAssist.dismiss.useMutation();
}

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

export interface MeasurementsQuery {
  measurements: Measurement[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useMeasurements(input?: {
  estimateId?: number;
  serviceRequestId?: number;
  kind?: MeasurementKind;
}): MeasurementsQuery {
  const query = trpc.measurements.list.useQuery(input ?? {}, { retry: false });
  const data = query.data ?? null;
  return {
    measurements: data?.measurements ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateMeasurement() {
  return trpc.measurements.create.useMutation();
}

export function useApplyMeasurementToEstimate() {
  return trpc.measurements.applyToEstimate.useMutation();
}

export interface SatelliteStatusQuery {
  status: SatelliteStatus | null;
  isLoading: boolean;
}

export function useSatelliteStatus(): SatelliteStatusQuery {
  const query = trpc.measurements.satelliteStatus.useQuery(undefined, { retry: false });
  return { status: query.data ?? null, isLoading: query.isLoading };
}

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

export interface AutomationRulesQuery {
  rules: AutomationRule[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useAutomationRules(): AutomationRulesQuery {
  const query = trpc.automations.rules.useQuery(undefined, { retry: false });
  const data = query.data ?? null;
  return {
    rules: data?.rules ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useUpdateAutomationRule() {
  return trpc.automations.updateRule.useMutation();
}

export function useRunAutomationNow() {
  return trpc.automations.runNow.useMutation();
}

export interface AutomationRunsQuery {
  runs: AutomationRun[];
  featureEnabled: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function useAutomationRuns(ruleId?: number): AutomationRunsQuery {
  const query = trpc.automations.runs.useQuery(
    ruleId !== undefined ? { ruleId } : {},
    { retry: false },
  );
  const data = query.data ?? null;
  return {
    runs: data?.runs ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export interface CampaignsQuery {
  campaigns: Campaign[];
  featureEnabled: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useCampaigns(status?: "draft" | "scheduled" | "sent"): CampaignsQuery {
  const query = trpc.campaigns.list.useQuery(
    status ? { status } : undefined,
    { retry: false },
  );
  const data = query.data ?? null;
  return {
    campaigns: data?.campaigns ?? [],
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useCreateCampaign() {
  return trpc.campaigns.create.useMutation();
}

export function useUpdateCampaign() {
  return trpc.campaigns.update.useMutation();
}

export function useSendCampaign() {
  return trpc.campaigns.send.useMutation();
}

export interface CampaignDeliveriesQuery {
  deliveries: CampaignDelivery[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export function useCampaignDeliveries(campaignId: number | null): CampaignDeliveriesQuery {
  const query = trpc.campaigns.deliveries.useQuery(
    { campaignId: campaignId ?? 0 },
    { retry: false, enabled: campaignId !== null },
  );
  return {
    deliveries: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export interface LeadSourceReportQuery {
  report: LeadSourceReport | null;
  featureEnabled: boolean;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function useLeadSourceReport(): LeadSourceReportQuery {
  const query = trpc.campaigns.sourceReport.useQuery(undefined, { retry: false });
  const data = query.data ?? null;
  return {
    report: data,
    featureEnabled: data?.featureEnabled ?? true,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

// ---------------------------------------------------------------------------
// Financing affordance
// ---------------------------------------------------------------------------

export interface FinanceStatusQuery {
  status: FinanceStatus | null;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
}

export function useFinanceStatus(): FinanceStatusQuery {
  const query = trpc.finance.status.useQuery(undefined, { retry: false });
  return { status: query.data ?? null, isLoading: query.isLoading, refetch: query.refetch };
}

export function useSetFinanceEligible() {
  return trpc.finance.setEligible.useMutation();
}
