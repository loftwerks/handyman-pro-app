/**
 * Bid opportunity detail (Phase 10A) — route `/bid-board/[id]`.
 *
 * Full fields, screening verdict + reasons, source, URL (opens in the
 * browser when present), and status actions. Status transitions call
 * `bidBoard.update`; re-screen calls `bidBoard.screen` (screening
 * stages only — the server refuses pipeline opps with BAD_REQUEST).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert, Linking } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  dueRelativeLabel,
  dueUrgency,
  errorCode,
  formatDueDate,
  formatWholeDollars,
  isScreeningStage,
  oppStatusLabel,
  primeOrSubLabel,
  screeningReasons,
  useBidOpportunityDetail,
  useBidSources,
  useScreenOpportunity,
  useUpdateOpportunity,
  type DueUrgency,
} from "@/lib/phase10a";
import {
  completenessSummary,
  useBidChecklist,
  useBidDocuments,
  useBidForms,
  useBidPacket,
  useBidTakeoffs,
  useOutreachDrafts,
} from "@/lib/phase10b";

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View className="mb-3">
      <Text className="text-xs font-semibold text-muted uppercase tracking-wide">{label}</Text>
      <Text className="text-base text-foreground mt-1">{value}</Text>
    </View>
  );
}

function urgencyColor(urgency: DueUrgency | null, colors: ReturnType<typeof useColors>): string {
  if (urgency === "overdue") return colors.error;
  if (urgency === "due_soon") return colors.warning;
  return colors.foreground;
}

export default function BidOpportunityDetailScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const { opportunity, isLoading, isError, error: loadError, notFound } = useBidOpportunityDetail(
    oppId !== null && !Number.isNaN(oppId) ? oppId : null,
  );
  const { sources } = useBidSources();
  const updateMutation = useUpdateOpportunity();
  const screenMutation = useScreenOpportunity();
  // Phase 10B — bidding summary (documents / takeoff / checklist / forms / packet / outreach).
  const oppIdForBidding = oppId !== null && !Number.isNaN(oppId) ? oppId : null;
  const { documents: bidDocuments } = useBidDocuments(oppIdForBidding);
  const { takeoffs: bidTakeoffs } = useBidTakeoffs(oppIdForBidding);
  const { items: bidChecklist } = useBidChecklist(oppIdForBidding);
  const { forms: bidForms } = useBidForms(oppIdForBidding);
  const { packet: bidPacket } = useBidPacket(oppIdForBidding);
  const { drafts: outreachDrafts } = useOutreachDrafts(oppIdForBidding);

  const invalidate = () => {
    void utils.bidBoard.list.invalidate();
    void utils.bidBoard.get.invalidate();
    void utils.bidBoard.deadlines.invalidate();
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (notFound || (!isLoading && !opportunity)) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-4">
          <Text className="text-base text-muted text-center">
            This opportunity was not found. It may belong to another business or have been deleted.
          </Text>
          <Pressable
            onPress={() => router.push("/bid-board" as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 bg-primary px-6 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Back to Bid Board</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  if (isError || !opportunity) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-4">
          <Text className="text-base text-error text-center">
            {loadError instanceof Error ? loadError.message : "Could not load this opportunity."}
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  const opp = opportunity;
  const urgency = dueUrgency(opp.bidDueAt);
  const reasons = screeningReasons(opp.screeningNotes);
  const source = opp.sourceId ? sources.find((s) => s.id === opp.sourceId) : undefined;
  const busy = updateMutation.isPending || screenMutation.isPending;

  const setStatus = (status: "bid" | "won" | "lost") => {
    setError(null);
    setNotice(null);
    updateMutation.mutate(
      { id: opp.id, status },
      {
        onSuccess: (updated) => {
          setNotice(`Status updated to ${oppStatusLabel(updated.status)}.`);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not update the status."),
      },
    );
  };

  const rescreen = () => {
    setError(null);
    setNotice(null);
    screenMutation.mutate(
      { id: opp.id },
      {
        onSuccess: (updated) => {
          if (updated) {
            setNotice(
              `Re-screened: ${oppStatusLabel(updated.status)}${updated.screeningNotes ? ` — ${updated.screeningNotes}` : ""}.`,
            );
          } else {
            setNotice("Re-screened.");
          }
          invalidate();
        },
        onError: (err) =>
          setError(
            errorCode(err) === "BAD_REQUEST"
              ? "This opportunity is already in the pipeline and cannot be re-screened."
              : err.message || "Could not re-screen this opportunity.",
          ),
      },
    );
  };

  const openUrl = () => {
    if (!opp.url) return;
    void Linking.openURL(opp.url).catch(() => {
      Alert.alert("Could not open link", "The opportunity URL could not be opened.");
    });
  };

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
        <Text className="text-lg font-semibold text-foreground">Opportunity</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-xl font-bold text-foreground">{opp.title}</Text>
        <View className="flex-row items-center mt-2">
          <View className="px-3 py-1 rounded-full bg-primary/10 mr-2">
            <Text className="text-xs font-medium text-primary">{primeOrSubLabel(opp.primeOrSub)}</Text>
          </View>
          <Text className="text-sm text-muted">{oppStatusLabel(opp.status)}</Text>
        </View>

        <View className="bg-surface rounded-xl p-4 border border-border mt-4 mb-4">
          <Text className="text-base font-semibold" style={{ color: urgencyColor(urgency, colors) }}>
            {dueRelativeLabel(opp.bidDueAt)} — {formatDueDate(opp.bidDueAt)}
          </Text>
          {opp.postedAt ? (
            <Text className="text-sm text-muted mt-1">
              Posted {new Date(opp.postedAt).toLocaleDateString()}
            </Text>
          ) : null}
        </View>

        {/* Screening verdict */}
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base font-semibold text-foreground mb-2">Screening</Text>
          {opp.status === "screened_in" ? (
            <Text className="text-sm text-foreground">Screened in — passed all checks.</Text>
          ) : opp.status === "screened_out" ? (
            <>
              <Text className="text-sm font-medium mb-1" style={{ color: colors.error }}>
                Screened out
              </Text>
              {reasons.length > 0 ? (
                reasons.map((reason) => (
                  <Text key={reason} className="text-sm text-foreground mt-1">
                    • {reason}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-muted">No reason recorded.</Text>
              )}
            </>
          ) : (
            <Text className="text-sm text-muted">
              {oppStatusLabel(opp.status)}
              {reasons.length > 0 ? ` — ${reasons.join("; ")}` : ""}
            </Text>
          )}
        </View>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Field label="Agency" value={opp.agency} />
          <Field label="Location" value={`${opp.location}${opp.state ? `, ${opp.state}` : ""}`} />
          {opp.serviceArea && opp.serviceArea.length > 0 ? (
            <Field label="Service area" value={opp.serviceArea.join(", ")} />
          ) : null}
          {opp.estimatedValue !== null && opp.estimatedValue !== undefined ? (
            <Field label="Estimated value" value={formatWholeDollars(opp.estimatedValue)} />
          ) : null}
          <Field label="Bonding required" value={opp.bondingRequired ? "Yes" : "No"} />
          {opp.licenseRequired ? <Field label="License required" value={opp.licenseRequired} /> : null}
          {opp.naicsCode ? <Field label="NAICS" value={opp.naicsCode} /> : null}
          {opp.setAside ? <Field label="Set-aside" value={opp.setAside} /> : null}
          {opp.gcName ? <Field label="General contractor" value={opp.gcName} /> : null}
          <Field label="Source" value={source ? source.name : opp.sourceId ? `Source #${opp.sourceId}` : "Manual entry"} />
          {opp.description ? <Field label="Description" value={opp.description} /> : null}
          {opp.url ? (
            <Pressable onPress={openUrl} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
              <Text className="text-base font-medium text-primary">Open source posting →</Text>
              <Text className="text-xs text-muted mt-1" numberOfLines={2}>
                {opp.url}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {notice ? (
          <Text className="text-sm mb-3" style={{ color: colors.success }}>
            {notice}
          </Text>
        ) : null}
        {error ? <Text className="text-sm text-error mb-3">{error}</Text> : null}

        {/* Phase 10B — Bid documents / takeoff / packet */}
        <Text className="text-base font-semibold text-foreground mb-2">Bid documents / takeoff / packet</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-foreground">
            {bidDocuments.length} document(s) · {bidTakeoffs.length} takeoff line(s) ·{" "}
            {bidChecklist.filter((i) => i.status === "done" || i.status === "na").length} of{" "}
            {bidChecklist.length} checklist items done · {bidForms.length} form(s)
          </Text>
          <Text className="text-sm text-muted mt-1">
            Packet: {bidPacket ? `${bidPacket.status} — ${completenessSummary(bidPacket.completeness as { total: number; done: number; blocked: number; missing: string[] } | null)}` : "no packet yet — assemble from the Packet screen"}
          </Text>
          <Text className="text-sm text-muted mt-1">{outreachDrafts.length} outreach draft(s)</Text>
          <View className="flex-row flex-wrap gap-2 mt-3">
            {(
              [
                ["Documents", "documents"],
                ["Takeoff", "takeoff"],
                ["Checklist", "checklist"],
                ["Forms", "forms"],
                ["Bid packet", "packet"],
                ["Outreach", "outreach"],
              ] as const
            ).map(([label, segment]) => (
              <Pressable
                key={segment}
                onPress={() => router.push(`/bid-board/${opp.id}/${segment}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface px-3 py-2 rounded-full border border-border"
              >
                <Text className="text-foreground text-sm font-semibold">{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Status actions */}
        <Text className="text-base font-semibold text-foreground mb-2">Actions</Text>
        <View className="flex-row flex-wrap gap-2 mb-4">
          <Pressable
            onPress={() => setStatus("bid")}
            disabled={busy || opp.status === "bid"}
            style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
            className="bg-primary px-4 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Mark as bidding</Text>
          </Pressable>
          <Pressable
            onPress={() => setStatus("won")}
            disabled={busy || opp.status === "won"}
            style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
            className="bg-primary px-4 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Won</Text>
          </Pressable>
          <Pressable
            onPress={() => setStatus("lost")}
            disabled={busy || opp.status === "lost"}
            style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
            className="bg-surface px-4 py-3 rounded-full border border-border"
          >
            <Text className="text-foreground font-semibold">Lost</Text>
          </Pressable>
          {isScreeningStage(opp.status) ? (
            <Pressable
              onPress={rescreen}
              disabled={busy}
              style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
              className="bg-surface px-4 py-3 rounded-full border border-border"
            >
              <Text className="text-foreground font-semibold">Re-screen</Text>
            </Pressable>
          ) : null}
        </View>
        {isScreeningStage(opp.status) ? null : (
          <Text className="text-sm text-muted mb-4">
            This opportunity is in the pipeline, so re-screening is not available.
          </Text>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
