/**
 * Pipeline board (Phase 10D) — route `/pipeline`.
 *
 * Leads grouped by pipeline stage, forward order first
 * (new → contacted → quoted → bid → contract → won → completed)
 * with "lost" last. Each row shows the lead's stage, source
 * (including 'bid'), and the most recent dated pipeline note line
 * from the lead's message field (the audit trail — read-only). A
 * lead linked to a bid opportunity shows the opportunity (title +
 * due date) and links to the bid board detail.
 *
 * Manual advance: when exactly one pipeline event applies to a lead
 * (from its stage + linked records — see nextPipelineEvents in
 * lib/phase10d-utils.ts), the row offers a "Mark …" button wired to
 * pipeline.applyEvent — the backend enforces the forward-only rule
 * table and writes the dated note (or reports no change). When more
 * than one event applies, the row links to the lead detail, where
 * every applicable advance is listed. The pipeline never moves by
 * local state.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/phase5";
import {
  PIPELINE_STAGES,
  formatShortDateTime,
  lastPipelineNoteLine,
  leadSourceLabel,
  nextPipelineEvents,
  pipelineApplyResultLabel,
  pipelineStageLabel,
  useBidOpportunity,
  usePipelineApplyEvent,
  usePipelineLeads,
  type PipelineAdvanceOption,
  type PipelineLead,
} from "@/lib/phase10d";

function StagePill({ status }: { status: LeadStatus }) {
  const colors = useColors();
  const statusColors: Record<LeadStatus, string> = {
    new: colors.warning,
    contacted: colors.primary,
    quoted: colors.primary,
    bid: colors.primary,
    contract: colors.primary,
    won: colors.success,
    completed: colors.success,
    lost: colors.error,
  };
  const color = statusColors[status] || colors.muted;
  return (
    <View style={{ backgroundColor: color + "20" }} className="px-3 py-1 rounded-full">
      <Text style={{ color }} className="text-xs font-medium">
        {LEAD_STATUS_LABELS[status] ?? status}
      </Text>
    </View>
  );
}

function BidOpportunityLine({ opportunityId }: { opportunityId: number }) {
  const router = useRouter();
  const { opportunity, isLoading } = useBidOpportunity(opportunityId);
  if (isLoading) {
    return <Text className="text-sm text-muted mt-1">Loading bid opportunity…</Text>;
  }
  if (!opportunity) {
    return <Text className="text-sm text-muted mt-1">Bid opportunity #{opportunityId} (no longer available)</Text>;
  }
  return (
    <Pressable
      onPress={() => router.push(`/bid-board/${opportunity.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="mt-1"
    >
      <Text className="text-sm text-primary font-medium" numberOfLines={2}>
        Bid: {opportunity.title} →{" "}
      </Text>
      <Text className="text-sm text-muted">
        {opportunity.agency} · due {formatShortDateTime(opportunity.bidDueAt)}
      </Text>
    </Pressable>
  );
}

function LeadRow({ lead }: { lead: PipelineLead }) {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [result, setResult] = useState<string | null>(null);
  const applyMutation = usePipelineApplyEvent();
  const options = nextPipelineEvents(lead);
  const lastNote = lastPipelineNoteLine(lead.message);

  const handleAdvance = (option: PipelineAdvanceOption) => {
    Alert.alert(
      option.label + "?",
      `This applies the pipeline event "${option.event}" to ${lead.name}. The backend moves the lead forward (or reports no change) and adds a dated note.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: option.label,
          onPress: () =>
            applyMutation.mutate(
              { leadId: lead.id, event: option.event, source: option.source },
              {
                onSuccess: (applied) => {
                  setResult(pipelineApplyResultLabel(applied));
                  void utils.leads.list.invalidate();
                  void utils.leads.get.invalidate({ id: lead.id });
                },
                onError: (err) => setResult(err.message || "Could not advance the lead."),
              },
            ),
        },
      ],
    );
  };

  return (
    <Pressable
      onPress={() => router.push(`/leads/${lead.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3"
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-3" numberOfLines={1}>
          {lead.name}
        </Text>
        <StagePill status={lead.status} />
      </View>
      <Text className="text-sm text-muted mt-1">Source: {leadSourceLabel(lead.source)}</Text>
      {lead.bidOpportunityId ? <BidOpportunityLine opportunityId={lead.bidOpportunityId} /> : null}
      {lastNote ? (
        <Text className="text-sm text-muted mt-2" numberOfLines={2}>
          {lastNote}
        </Text>
      ) : (
        <Text className="text-sm text-muted mt-2">No pipeline events recorded yet.</Text>
      )}
      {result ? <Text className="text-sm text-foreground mt-2">{result}</Text> : null}
      {options.length === 1 ? (
        <Pressable
          onPress={() => handleAdvance(options[0])}
          disabled={applyMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary/10 py-2.5 rounded-xl items-center mt-3"
        >
          {applyMutation.isPending ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text className="text-sm font-semibold text-primary">{options[0].label}</Text>
          )}
        </Pressable>
      ) : options.length > 1 ? (
        <Pressable
          onPress={() => router.push(`/leads/${lead.id}` as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-3"
        >
          <Text className="text-sm text-primary font-medium">
            {options.length} advances available — open the lead to choose →
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

export default function PipelineScreen() {
  const router = useRouter();
  const colors = useColors();
  const { leads, isLoading, isError, error } = usePipelineLeads();

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Pipeline board</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Leads grouped by stage. Stages move forward only — the pipeline advances when the real
          event happens (bid tracked or won, estimate approved, job created or completed), or by
          the manual advance below, which is recorded as a dated note on the lead.
        </Text>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load the pipeline."}
          </Text>
        ) : leads.length === 0 ? (
          <Text className="text-base text-muted">No leads yet.</Text>
        ) : (
          PIPELINE_STAGES.map((stage) => {
            const stageLeads = leads.filter((l) => l.status === stage);
            if (stageLeads.length === 0) return null;
            return (
              <View key={stage} className="mb-5">
                <View className="flex-row items-center justify-between mb-2 px-1">
                  <Text className="text-base font-semibold text-foreground">
                    {pipelineStageLabel(stage)}
                  </Text>
                  <Text className="text-sm text-muted">
                    {stageLeads.length} {stageLeads.length === 1 ? "lead" : "leads"}
                  </Text>
                </View>
                {stageLeads.map((lead) => (
                  <LeadRow key={lead.id} lead={lead} />
                ))}
              </View>
            );
          })
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
