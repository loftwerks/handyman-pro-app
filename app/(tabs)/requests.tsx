import { FlatList, Text, View, Pressable, RefreshControl, ActivityIndicator, ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const STATUS_FILTERS = [
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "scheduled", label: "Scheduled" },
  { key: "in_progress", label: "In Progress" },
  { key: "completed", label: "Completed" },
];

interface RequestItemProps {
  id: number;
  title: string;
  clientName: string;
  status: "new" | "scheduled" | "in_progress" | "completed" | "cancelled";
  priority: "low" | "medium" | "high" | "urgent";
  scheduledDate: Date | null;
  scheduledStartTime: string | null;
  onPress: () => void;
}

function RequestItem({ title, clientName, status, priority, scheduledDate, scheduledStartTime, onPress }: RequestItemProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  const statusLabels: Record<string, string> = {
    new: "New",
    scheduled: "Scheduled",
    in_progress: "In Progress",
    completed: "Completed",
    cancelled: "Cancelled",
  };

  const priorityColors: Record<string, string> = {
    low: colors.muted,
    medium: colors.primary,
    high: colors.warning,
    urgent: colors.error,
  };

  const formatDate = (date: Date | null) => {
    if (!date) return "Not scheduled";
    return new Date(date).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
    >
      <View className="flex-row items-start justify-between mb-2">
        <View className="flex-1 mr-3">
          <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
            {title}
          </Text>
          <Text className="text-sm text-muted mt-1">{clientName}</Text>
        </View>
        <View
          style={{ backgroundColor: statusColors[status] + "20" }}
          className="px-3 py-1 rounded-full"
        >
          <Text style={{ color: statusColors[status] }} className="text-xs font-medium">
            {statusLabels[status]}
          </Text>
        </View>
      </View>

      <View className="flex-row items-center justify-between mt-2">
        <View className="flex-row items-center">
          <IconSymbol name="calendar" size={14} color={colors.muted} />
          <Text className="text-sm text-muted ml-1">
            {formatDate(scheduledDate)} {scheduledStartTime && `at ${scheduledStartTime}`}
          </Text>
        </View>
        <View className="flex-row items-center">
          <View
            style={{ backgroundColor: priorityColors[priority] }}
            className="w-2 h-2 rounded-full mr-1"
          />
          <Text className="text-xs text-muted capitalize">{priority}</Text>
        </View>
      </View>
    </Pressable>
  );
}

export default function RequestsScreen() {
  const router = useRouter();
  const colors = useColors();
  const [statusFilter, setStatusFilter] = useState("all");
  const [refreshing, setRefreshing] = useState(false);

  const { data: requests, isLoading, refetch } = trpc.requests.list.useQuery(
    statusFilter === "all" ? undefined : { status: statusFilter }
  );
  const { data: clients } = trpc.clients.list.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  return (
    <ScreenContainer>
      {/* Header */}
      <View className="px-4 pt-4 pb-2">
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-2xl font-bold text-foreground">Service Requests</Text>
          <Pressable
            onPress={() => router.push("/requests/new" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary w-10 h-10 rounded-full items-center justify-center"
          >
            <IconSymbol name="plus" size={24} color="#FFFFFF" />
          </Pressable>
        </View>

        {/* Status Filter */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-2">
          {STATUS_FILTERS.map((filter) => (
            <Pressable
              key={filter.key}
              onPress={() => setStatusFilter(filter.key)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-4 py-2 rounded-full mr-2 ${
                statusFilter === filter.key ? "bg-primary" : "bg-surface border border-border"
              }`}
            >
              <Text
                className={`text-sm font-medium ${
                  statusFilter === filter.key ? "text-white" : "text-foreground"
                }`}
              >
                {filter.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Request List */}
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={requests || []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <RequestItem
              id={item.id}
              title={item.title}
              clientName={getClientName(item.clientId)}
              status={item.status}
              priority={item.priority}
              scheduledDate={item.scheduledDate}
              scheduledStartTime={item.scheduledStartTime}
              onPress={() => router.push(`/requests/${item.id}` as any)}
            />
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="doc.text.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No requests found</Text>
              <Pressable
                onPress={() => router.push("/requests/new" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-4 bg-primary px-6 py-3 rounded-full"
              >
                <Text className="text-white font-semibold">Create New Request</Text>
              </Pressable>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
