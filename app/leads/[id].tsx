/**
 * Staff lead detail (Phase 5) — route `/leads/[id]`.
 *
 * Shows the lead, lets staff move it through the pipeline
 * (new → contacted → quoted → won / lost), and converts it into a
 * client + job. Conversion returns the new client, the created job,
 * and the portal initial password ONCE — the password is shown to
 * staff in this screen's state only, so it can be passed to the
 * customer. It is never stored in the app (no AsyncStorage, no query
 * cache write): leaving this screen loses it by design.
 *
 * Phase 10D: bid-opportunity link (source "bid"), the pipeline
 * note history (dated audit lines from the message field,
 * read-only), and the manual pipeline advance — wired to
 * pipeline.applyEvent only, never a local-only state change.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  formatShortDate,
  serviceCategoryName,
  type LeadConvertResult,
} from "@/lib/phase5";
import {
  formatShortDateTime,
  nextPipelineEvents,
  pipelineApplyResultLabel,
  pipelineNoteLines,
  useBidOpportunity,
  usePipelineApplyEvent,
  type PipelineAdvanceOption,
} from "@/lib/phase10d";

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View className="py-2">
      <Text className="text-sm text-muted">{label}</Text>
      <Text className="text-base text-foreground mt-1">{value}</Text>
    </View>
  );
}

export default function LeadDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const leadId = parseInt(id || "0", 10);

  const [clientSearch, setClientSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [convertResult, setConvertResult] = useState<LeadConvertResult | null>(null);

  const { data: lead, isLoading } = trpc.leads.get.useQuery({ id: leadId });
  // Lead rows carry only serviceCategoryId; resolve the name for display.
  const { data: categories } = trpc.categories.list.useQuery();
  // Phase 10D — the bid opportunity this lead came from (source "bid" only).
  const { opportunity: bidOpportunity } = useBidOpportunity(lead?.bidOpportunityId ?? null);
  const [advanceResult, setAdvanceResult] = useState<string | null>(null);
  const applyEventMutation = usePipelineApplyEvent();
  const { data: clientMatches } = trpc.clients.list.useQuery(
    { search: clientSearch || undefined },
    { enabled: clientSearch.trim().length > 0 },
  );

  const updateStatusMutation = trpc.leads.updateStatus.useMutation({
    onSuccess: () => {
      void utils.leads.get.invalidate({ id: leadId });
      void utils.leads.list.invalidate();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to update status"),
  });

  const convertMutation = trpc.leads.convert.useMutation({
    onSuccess: (result) => {
      setConvertResult(result);
      void utils.leads.get.invalidate({ id: leadId });
      void utils.leads.list.invalidate();
      void utils.clients.list.invalidate();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to convert lead"),
  });

  const handleConvert = () => {
    Alert.alert(
      "Convert lead",
      selectedClientId !== null
        ? "Attach this lead to the selected existing client and create the job?"
        : "Create a new client from this lead and create the job?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Convert",
          onPress: () =>
            convertMutation.mutate(
              selectedClientId !== null
                ? { id: leadId, clientId: selectedClientId }
                : { id: leadId },
            ),
        },
      ],
    );
  };

  // Phase 10D — manual pipeline advance, wired to pipeline.applyEvent
  // only (never a local-only state change). The backend enforces the
  // forward-only rule table and writes the dated note.
  const handleAdvance = (option: PipelineAdvanceOption) => {
    Alert.alert(
      option.label + "?",
      `This applies the pipeline event "${option.event}" to ${lead?.name ?? "this lead"}. The backend moves the lead forward (or reports no change) and adds a dated note.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: option.label,
          onPress: () =>
            applyEventMutation.mutate(
              { leadId, event: option.event, source: option.source },
              {
                onSuccess: (applied) => {
                  setAdvanceResult(pipelineApplyResultLabel(applied));
                  void utils.leads.get.invalidate({ id: leadId });
                  void utils.leads.list.invalidate();
                },
                onError: (err) => setAdvanceResult(err.message || "Could not advance the lead."),
              },
            ),
        },
      ],
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!lead) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Lead not found</Text>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-4 bg-primary px-6 py-3 rounded-full"
        >
          <Text className="text-white font-semibold">Go Back</Text>
        </Pressable>
      </ScreenContainer>
    );
  }

  const converted = lead.status === "won" || convertResult !== null;
  // Phase 10D — pipeline advance options from this lead's stage +
  // linked records, and its dated audit lines (read-only).
  const advanceOptions = nextPipelineEvents(lead);
  const noteLines = pipelineNoteLines(lead.message);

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
        <Text className="text-lg font-semibold text-foreground">Lead Details</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Lead header */}
        <View className="px-4 py-6 border-b border-border">
          <Text className="text-xl font-bold text-foreground">{lead.name}</Text>
          <Text className="text-base text-muted mt-1">
            Received {formatShortDate(lead.createdAt)}
            {lead.source ? ` · via ${lead.source}` : ""}
          </Text>
        </View>

        {/* Details */}
        <View className="px-4 py-4 border-b border-border">
          <InfoRow label="Email" value={lead.email} />
          <InfoRow label="Phone" value={lead.phone} />
          <InfoRow
            label="Service"
            value={serviceCategoryName(categories, lead.serviceCategoryId)}
          />
          <InfoRow label="Message" value={lead.message} />
          <InfoRow
            label="Preferred date"
            value={lead.preferredDate ? formatShortDate(lead.preferredDate) : null}
          />
          <InfoRow label="Preferred time" value={lead.preferredTimeWindow} />
        </View>

        {/* Status */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Pipeline status
          </Text>
          <View className="flex-row flex-wrap">
            {LEAD_STATUSES.map((status) => {
              const selected = lead.status === status;
              return (
                <Pressable
                  key={status}
                  onPress={() => updateStatusMutation.mutate({ id: leadId, status })}
                  disabled={updateStatusMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                    selected ? "bg-primary border-primary" : "bg-surface border-border"
                  }`}
                >
                  <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                    {LEAD_STATUS_LABELS[status]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Phase 10D — bid opportunity link (source "bid" only) */}
        {lead.bidOpportunityId ? (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
              Bid opportunity
            </Text>
            {bidOpportunity ? (
              <>
                <Text className="text-base font-semibold text-foreground">{bidOpportunity.title}</Text>
                <Text className="text-sm text-muted mt-1">
                  {bidOpportunity.agency} · {bidOpportunity.location} · due{" "}
                  {formatShortDateTime(bidOpportunity.bidDueAt)}
                </Text>
                <Pressable
                  onPress={() => router.push(`/bid-board/${bidOpportunity.id}` as never)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-2"
                >
                  <Text className="text-base text-primary font-medium">Open the bid board detail →</Text>
                </Pressable>
              </>
            ) : (
              <Text className="text-sm text-muted">
                Bid opportunity #{lead.bidOpportunityId} (no longer available)
              </Text>
            )}
          </View>
        ) : null}

        {/* Phase 10D — pipeline notes (dated audit lines, read-only) */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Pipeline notes
          </Text>
          {noteLines.length > 0 ? (
            noteLines.map((line, index) => (
              <Text key={index} className="text-base text-foreground mb-2">
                {line}
              </Text>
            ))
          ) : (
            <Text className="text-base text-muted">No pipeline events recorded yet.</Text>
          )}
        </View>

        {/* Phase 10D — manual pipeline advance (pipeline.applyEvent only) */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Pipeline advance
          </Text>
          {advanceOptions.length > 0 ? (
            <>
              <Text className="text-sm text-muted mb-3">
                These apply a real pipeline event — the backend moves the lead forward (or
                reports no change) and adds a dated note. Stages never move backwards.
              </Text>
              {advanceOptions.map((option) => (
                <Pressable
                  key={option.event}
                  onPress={() => handleAdvance(option)}
                  disabled={applyEventMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-primary/10 py-3 rounded-xl items-center mb-2"
                >
                  {applyEventMutation.isPending ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Text className="text-sm font-semibold text-primary">{option.label}</Text>
                  )}
                </Pressable>
              ))}
              {advanceResult ? (
                <Text className="text-sm text-foreground mt-1">{advanceResult}</Text>
              ) : null}
            </>
          ) : (
            <Text className="text-base text-muted">
              No manual advance applies to this lead right now — the pipeline moves on its own
              when the real event happens (estimate approved, job created or completed, or a
              bid board status change).
            </Text>
          )}
        </View>

        {/* Convert */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Convert to client
          </Text>
          {convertResult ? (
            <View className="bg-success/10 border border-success/30 rounded-xl p-4">
              <View className="flex-row items-center mb-2">
                <IconSymbol name="checkmark.circle.fill" size={20} color={colors.success} />
                <Text className="text-base font-semibold text-foreground ml-2">Converted</Text>
              </View>
              <Text className="text-base text-foreground">
                Client: {convertResult.client.name}
              </Text>
              {convertResult.job ? (
                <Text className="text-base text-foreground mt-1">
                  Job: {convertResult.job.title}
                </Text>
              ) : (
                <Text className="text-base text-muted mt-1">
                  Job #{convertResult.serviceRequestId} created.
                </Text>
              )}
              {convertResult.portalPassword ? (
                <View className="bg-background border border-border rounded-xl p-3 mt-3">
                  <Text className="text-sm text-muted">
                    One-time portal password — share it with the customer now. It will not be
                    shown again and is not stored in the app.
                  </Text>
                  <Text className="text-lg font-bold text-foreground mt-2" selectable>
                    {convertResult.portalPassword}
                  </Text>
                </View>
              ) : (
                <Text className="text-sm text-muted mt-3">
                  No new portal password was created — the client has no email on file, or
                  already has a portal account.
                </Text>
              )}
              <Pressable
                onPress={() => router.push(`/clients/${convertResult.client.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-3"
              >
                <Text className="text-base text-primary font-medium">Open the client record →</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push(`/requests/${convertResult.serviceRequestId}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-2"
              >
                <Text className="text-base text-primary font-medium">Open the created job →</Text>
              </Pressable>
            </View>
          ) : converted ? (
            <Text className="text-base text-muted">
              This lead was already converted. The one-time portal password was shown at
              conversion and is no longer available here.
            </Text>
          ) : (
            <>
              <Text className="text-sm text-muted mb-3">
                Attach to an existing client, or leave blank to create a new client from this
                lead. Conversion creates the job and a portal account for the customer.
              </Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-2"
                value={clientSearch}
                onChangeText={(text) => {
                  setClientSearch(text);
                  setSelectedClientId(null);
                }}
                placeholder="Search existing clients (optional)…"
                placeholderTextColor={colors.muted}
                returnKeyType="search"
              />
              {clientSearch.trim().length > 0 && clientMatches && clientMatches.length > 0 && (
                <View className="mb-2">
                  {clientMatches.slice(0, 5).map((c) => {
                    const selected = selectedClientId === c.id;
                    return (
                      <Pressable
                        key={c.id}
                        onPress={() => setSelectedClientId(selected ? null : c.id)}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className={`flex-row items-center px-3 py-2.5 rounded-xl border mb-1 ${
                          selected ? "bg-primary/10 border-primary" : "bg-surface border-border"
                        }`}
                      >
                        <Text className="text-base text-foreground flex-1">{c.name}</Text>
                        {c.email ? <Text className="text-sm text-muted">{c.email}</Text> : null}
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <Pressable
                onPress={handleConvert}
                disabled={convertMutation.isPending}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary py-4 rounded-xl items-center mt-1"
              >
                {convertMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-white font-semibold">
                    {selectedClientId !== null ? "Convert to selected client" : "Convert to new client"}
                  </Text>
                )}
              </Pressable>
            </>
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
