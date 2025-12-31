import { FlatList, Text, View, Pressable, RefreshControl, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface TechnicianItemProps {
  id: number;
  name: string;
  phone: string | null;
  status: "available" | "on_job" | "off_duty" | "break";
  completedJobs: number;
  rating: string | null;
  onPress: () => void;
}

function TechnicianItem({ name, phone, status, completedJobs, rating, onPress }: TechnicianItemProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    available: colors.success,
    on_job: colors.primary,
    off_duty: colors.muted,
    break: colors.warning,
  };

  const statusLabels: Record<string, string> = {
    available: "Available",
    on_job: "On Job",
    off_duty: "Off Duty",
    break: "On Break",
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
    >
      <View className="flex-row items-center">
        <View className="w-14 h-14 rounded-full bg-primary/10 items-center justify-center mr-3">
          <IconSymbol name="person.fill" size={28} color={colors.primary} />
        </View>
        <View className="flex-1">
          <View className="flex-row items-center">
            <Text className="text-base font-semibold text-foreground">{name}</Text>
            <View
              style={{ backgroundColor: statusColors[status] }}
              className="w-2 h-2 rounded-full ml-2"
            />
          </View>
          {phone && (
            <Text className="text-sm text-muted mt-1">{phone}</Text>
          )}
          <View className="flex-row items-center mt-2">
            <Text className="text-xs text-muted">{completedJobs} jobs completed</Text>
            {rating && (
              <>
                <Text className="text-xs text-muted mx-2">•</Text>
                <View className="flex-row items-center">
                  <IconSymbol name="star.fill" size={12} color={colors.warning} />
                  <Text className="text-xs text-muted ml-1">{parseFloat(rating).toFixed(1)}</Text>
                </View>
              </>
            )}
          </View>
        </View>
        <View className="items-end">
          <View
            style={{ backgroundColor: statusColors[status] + "20" }}
            className="px-3 py-1 rounded-full"
          >
            <Text style={{ color: statusColors[status] }} className="text-xs font-medium">
              {statusLabels[status]}
            </Text>
          </View>
          <IconSymbol name="chevron.right" size={20} color={colors.muted} style={{ marginTop: 8 }} />
        </View>
      </View>
    </Pressable>
  );
}

export default function TechniciansScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);

  const { data: technicians, isLoading, refetch } = trpc.technicians.list.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Technicians</Text>
        <Pressable
          onPress={() => router.push("/technicians/new" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary w-10 h-10 rounded-full items-center justify-center"
        >
          <IconSymbol name="plus" size={24} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* Quick Actions */}
      <View className="px-4 py-3 border-b border-border">
        <Pressable
          onPress={() => router.push("/technicians/map" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-row items-center bg-primary/10 rounded-xl p-4"
        >
          <View className="w-10 h-10 rounded-full bg-primary/20 items-center justify-center mr-3">
            <IconSymbol name="location.fill" size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <Text className="text-base font-semibold text-foreground">GPS Tracking</Text>
            <Text className="text-sm text-muted">View all technicians on map</Text>
          </View>
          <IconSymbol name="chevron.right" size={20} color={colors.primary} />
        </Pressable>
      </View>

      {/* Technician List */}
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={technicians || []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <TechnicianItem
              id={item.id}
              name={item.name}
              phone={item.phone}
              status={item.status}
              completedJobs={item.completedJobs}
              rating={item.rating}
              onPress={() => router.push(`/technicians/${item.id}` as any)}
            />
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="person.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No technicians yet</Text>
              <Pressable
                onPress={() => router.push("/technicians/new" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-4 bg-primary px-6 py-3 rounded-full"
              >
                <Text className="text-white font-semibold">Add Technician</Text>
              </Pressable>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
