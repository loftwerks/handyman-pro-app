/**
 * Bid board (Phase 10A) — route `/bid-board`.
 *
 * All opportunities for the business, sorted by bidDueAt ascending,
 * with status filter chips. Prime-vs-sub badge, agency + location,
 * due-date display with urgency (overdue red, due within 7 days
 * amber), and the screening-out reason on screened_out rows. Tap a
 * row to open the detail screen.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route;
 * no public exemption). Admin links to Sources / Bid profile.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  BID_BOARD_FILTERS,
  dueRelativeLabel,
  dueUrgency,
  filterOpportunities,
  formatDueDate,
  formatWholeDollars,
  oppStatusLabel,
  primeOrSubLabel,
  screeningReasons,
  sortOpportunitiesByDue,
  useBidOpportunities,
  type BidBoardFilter,
  type BidOpportunity,
  type DueUrgency,
} from "@/lib/phase10a";

function urgencyColor(urgency: DueUrgency | null, colors: ReturnType<typeof useColors>): string {
  if (urgency === "overdue") return colors.error;
  if (urgency === "due_soon") return colors.warning;
  return colors.muted;
}

function OpportunityRow({ opp }: { opp: BidOpportunity }) {
  const router = useRouter();
  const colors = useColors();
  const urgency = dueUrgency(opp.bidDueAt);
  const reasons = opp.status === "screened_out" ? screeningReasons(opp.screeningNotes) : [];

  return (
    <Pressable
      onPress={() => router.push(`/bid-board/${opp.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3"
    >
      <View className="flex-row items-start justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={2}>
          {opp.title}
        </Text>
        <View className="px-3 py-1 rounded-full bg-primary/10">
          <Text className="text-xs font-medium text-primary">{primeOrSubLabel(opp.primeOrSub)}</Text>
        </View>
      </View>
      <Text className="text-sm text-muted mt-1">
        {opp.agency} · {opp.location}
        {opp.state ? `, ${opp.state}` : ""}
      </Text>
      <View className="flex-row items-center justify-between mt-2">
        <Text className="text-sm text-muted">{oppStatusLabel(opp.status)}</Text>
        <Text className="text-sm font-medium" style={{ color: urgencyColor(urgency, colors) }}>
          {dueRelativeLabel(opp.bidDueAt)}
        </Text>
      </View>
      <Text className="text-xs text-muted mt-1">
        Due {formatDueDate(opp.bidDueAt)}
        {opp.estimatedValue !== null && opp.estimatedValue !== undefined
          ? ` · ${formatWholeDollars(opp.estimatedValue)}`
          : ""}
        {opp.gcName ? ` · GC: ${opp.gcName}` : ""}
      </Text>
      {reasons.length > 0 ? (
        <View className="mt-2 bg-error/10 rounded-lg p-3">
          <Text className="text-sm font-medium" style={{ color: colors.error }}>
            Screened out
          </Text>
          {reasons.map((reason) => (
            <Text key={reason} className="text-sm text-foreground mt-1">
              • {reason}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

export default function BidBoardScreen() {
  const router = useRouter();
  const colors = useColors();
  const { role } = useMe();
  const [filter, setFilter] = useState<BidBoardFilter>("all");

  const { opportunities, isLoading, isError, error } = useBidOpportunities();
  const visible = sortOpportunitiesByDue(filterOpportunities(opportunities, filter));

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
        <Text className="text-lg font-semibold text-foreground">Bid Board</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row gap-2 mb-4">
          <Pressable
            onPress={() => router.push("/bid-board/new" as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-primary px-4 py-3 rounded-full items-center"
          >
            <Text className="text-white font-semibold">New opportunity</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/bid-board/sources" as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-surface px-4 py-3 rounded-full items-center border border-border"
          >
            <Text className="text-foreground font-semibold">Sources</Text>
          </Pressable>
          {isBusinessAdmin(role) ? (
            <Pressable
              onPress={() => router.push("/settings/bid-profile" as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-surface px-4 py-3 rounded-full items-center border border-border"
            >
              <Text className="text-foreground font-semibold">Bid profile</Text>
            </Pressable>
          ) : null}
        </View>

        <View className="flex-row flex-wrap mb-4">
          {BID_BOARD_FILTERS.map((status) => {
            const selected = filter === status;
            return (
              <Pressable
                key={status}
                onPress={() => setFilter(status)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {status === "all" ? "All" : oppStatusLabel(status)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load the bid board."}
          </Text>
        ) : visible.length === 0 ? (
          <Text className="text-base text-muted">
            {opportunities.length === 0
              ? "No bid opportunities yet. Add one manually, or pull from a connected source."
              : `No ${filter === "all" ? "" : oppStatusLabel(filter).toLowerCase() + " "}opportunities.`}
          </Text>
        ) : (
          visible.map((opp) => <OpportunityRow key={opp.id} opp={opp} />)
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
