import { FlatList, Text, View, Pressable, RefreshControl, ActivityIndicator, ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const STATUS_FILTERS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Draft" },
  { key: "sent", label: "Sent" },
  { key: "viewed", label: "Viewed" },
  { key: "approved", label: "Approved" },
  { key: "declined", label: "Declined" },
  { key: "expired", label: "Expired" },
  { key: "converted", label: "Converted" },
] as const;

type EstimateStatus = (typeof STATUS_FILTERS)[number]["key"];

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  approved: "Approved",
  declined: "Declined",
  expired: "Expired",
  converted: "Converted",
};

function ageInDays(from: Date | string | null): number | null {
  if (!from) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(from).getTime()) / (24 * 60 * 60 * 1000)));
}

export default function EstimatesScreen() {
  const router = useRouter();
  const colors = useColors();
  const [statusFilter, setStatusFilter] = useState<EstimateStatus>("all");
  const [refreshing, setRefreshing] = useState(false);

  const { data: estimates, isLoading, refetch } = trpc.estimates.list.useQuery(
    statusFilter === "all" ? undefined : { status: statusFilter },
  );
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: unanswered } = trpc.estimates.unanswered.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const getClientName = (clientId: number) => clients?.find((c) => c.id === clientId)?.name || "Unknown Client";
  const unansweredAge = (id: number) => unanswered?.find((u) => u.id === id)?.ageDays ?? null;

  const statusColor = (status: string): string =>
    (
      {
        draft: colors.muted,
        sent: colors.primary,
        viewed: colors.primary,
        approved: colors.success,
        declined: colors.error,
        expired: colors.warning,
        converted: colors.success,
      } as Record<string, string>
    )[status] ?? colors.muted;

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
        <Text className="text-lg font-semibold text-foreground">Estimates</Text>
        <Pressable
          onPress={() => router.push("/estimates/new" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary w-10 h-10 rounded-full items-center justify-center"
        >
          <IconSymbol name="plus" size={24} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* Unanswered follow-up banner */}
      {(unanswered?.length ?? 0) > 0 && (
        <Pressable
          onPress={() => setStatusFilter("sent")}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mx-4 mt-3 bg-warning/10 border border-warning/30 rounded-xl px-4 py-3 flex-row items-center justify-between"
        >
          <Text className="text-sm font-medium text-foreground">
            {unanswered!.length} unanswered estimate{unanswered!.length === 1 ? "" : "s"}
            {unanswered![0] ? ` — oldest ${unanswered![0].ageDays}d waiting` : ""}
          </Text>
          <Text className="text-sm font-semibold" style={{ color: colors.warning }}>
            Follow up
          </Text>
        </Pressable>
      )}

      <View className="px-4 py-3 border-b border-border">
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {STATUS_FILTERS.map((filter) => (
            <Pressable
              key={filter.key}
              onPress={() => setStatusFilter(filter.key)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-4 py-2 rounded-full mr-2 ${
                statusFilter === filter.key ? "bg-primary" : "bg-surface border border-border"
              }`}
            >
              <Text className={`text-sm font-medium ${statusFilter === filter.key ? "text-white" : "text-foreground"}`}>
                {filter.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={estimates || []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => {
            const age = unansweredAge(item.id);
            return (
              <Pressable
                onPress={() => router.push(`/estimates/${item.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
              >
                <View className="flex-row items-start justify-between mb-2">
                  <View className="flex-1 mr-3">
                    <Text className="text-base font-semibold text-foreground">{item.estimateNumber}</Text>
                    <Text className="text-sm text-muted mt-1" numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text className="text-sm text-muted mt-1">{getClientName(item.clientId)}</Text>
                  </View>
                  <View style={{ backgroundColor: statusColor(item.status) + "20" }} className="px-3 py-1 rounded-full">
                    <Text style={{ color: statusColor(item.status) }} className="text-xs font-medium">
                      {STATUS_LABELS[item.status] ?? item.status}
                    </Text>
                  </View>
                </View>
                <View className="flex-row items-center justify-between mt-2 pt-2 border-t border-border">
                  <Text className="text-sm text-muted">
                    {item.propertyType === "commercial" ? "Commercial" : "Residential"}
                    {age !== null ? ` · Sent ${age}d ago — no response` : ""}
                    {item.status === "draft" ? ` · Created ${new Date(item.createdAt).toLocaleDateString()}` : ""}
                  </Text>
                  <Text className="text-lg font-bold text-foreground">${parseFloat(item.total).toFixed(2)}</Text>
                </View>
              </Pressable>
            );
          }}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="doc.text.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No estimates found</Text>
              <Pressable
                onPress={() => router.push("/estimates/new" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-4 bg-primary px-6 py-3 rounded-full"
              >
                <Text className="text-white font-semibold">Create Estimate</Text>
              </Pressable>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
