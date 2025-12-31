import { Text, View, Pressable, ActivityIndicator, ScrollView, RefreshControl } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface TechnicianCardProps {
  id: number;
  name: string;
  status: "available" | "on_job" | "off_duty" | "break";
  latitude: string | null;
  longitude: string | null;
  lastUpdate: Date | null;
  onPress: () => void;
}

function TechnicianCard({ name, status, latitude, longitude, lastUpdate, onPress }: TechnicianCardProps) {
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

  const hasLocation = latitude && longitude;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3"
    >
      <View className="flex-row items-center">
        <View
          style={{ backgroundColor: statusColors[status] + "20" }}
          className="w-12 h-12 rounded-full items-center justify-center mr-3"
        >
          <IconSymbol name="person.fill" size={24} color={statusColors[status]} />
        </View>
        <View className="flex-1">
          <View className="flex-row items-center">
            <Text className="text-base font-semibold text-foreground">{name}</Text>
            <View
              style={{ backgroundColor: statusColors[status] }}
              className="w-2 h-2 rounded-full ml-2"
            />
          </View>
          <Text style={{ color: statusColors[status] }} className="text-sm mt-1">
            {statusLabels[status]}
          </Text>
        </View>
        <View className="items-end">
          {hasLocation ? (
            <View className="flex-row items-center">
              <IconSymbol name="location.fill" size={16} color={colors.success} />
              <Text className="text-xs text-success ml-1">GPS Active</Text>
            </View>
          ) : (
            <View className="flex-row items-center">
              <IconSymbol name="location.fill" size={16} color={colors.muted} />
              <Text className="text-xs text-muted ml-1">No GPS</Text>
            </View>
          )}
          {lastUpdate && (
            <Text className="text-xs text-muted mt-1">
              {new Date(lastUpdate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </Text>
          )}
        </View>
      </View>

      {hasLocation && (
        <View className="mt-3 pt-3 border-t border-border">
          <View className="flex-row items-center">
            <IconSymbol name="map.fill" size={14} color={colors.muted} />
            <Text className="text-xs text-muted ml-2">
              {parseFloat(latitude).toFixed(6)}, {parseFloat(longitude).toFixed(6)}
            </Text>
          </View>
        </View>
      )}
    </Pressable>
  );
}

export default function GPSTrackingScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);

  const { data: technicians, isLoading, refetch } = trpc.technicians.list.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const activeTechnicians = technicians?.filter((t) => t.status !== "off_duty") || [];
  const techsWithLocation = technicians?.filter((t) => t.currentLatitude && t.currentLongitude) || [];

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
        <Text className="text-lg font-semibold text-foreground">GPS Tracking</Text>
        <View className="w-10" />
      </View>

      {/* Map Placeholder */}
      <View className="mx-4 mt-4 bg-surface rounded-xl border border-border overflow-hidden">
        <View className="h-48 bg-primary/5 items-center justify-center">
          <IconSymbol name="map.fill" size={48} color={colors.primary} />
          <Text className="text-base font-semibold text-foreground mt-3">Map View</Text>
          <Text className="text-sm text-muted mt-1 text-center px-4">
            Real-time GPS tracking requires native map integration.
            {"\n"}Technician locations are shown below.
          </Text>
        </View>

        {/* Stats Bar */}
        <View className="flex-row border-t border-border">
          <View className="flex-1 py-3 items-center border-r border-border">
            <Text className="text-2xl font-bold text-foreground">{technicians?.length || 0}</Text>
            <Text className="text-xs text-muted">Total</Text>
          </View>
          <View className="flex-1 py-3 items-center border-r border-border">
            <Text className="text-2xl font-bold text-success">{activeTechnicians.length}</Text>
            <Text className="text-xs text-muted">Active</Text>
          </View>
          <View className="flex-1 py-3 items-center">
            <Text className="text-2xl font-bold text-primary">{techsWithLocation.length}</Text>
            <Text className="text-xs text-muted">GPS On</Text>
          </View>
        </View>
      </View>

      {/* Technician List */}
      <View className="flex-1 px-4 mt-4">
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
          Technician Locations
        </Text>

        {isLoading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
            }
          >
            {technicians && technicians.length > 0 ? (
              technicians.map((tech) => (
                <TechnicianCard
                  key={tech.id}
                  id={tech.id}
                  name={tech.name}
                  status={tech.status}
                  latitude={tech.currentLatitude}
                  longitude={tech.currentLongitude}
                  lastUpdate={tech.lastLocationUpdate}
                  onPress={() => router.push(`/technicians/${tech.id}` as any)}
                />
              ))
            ) : (
              <View className="py-12 items-center">
                <IconSymbol name="location.fill" size={48} color={colors.muted} />
                <Text className="text-base text-muted mt-3">No technicians to track</Text>
                <Pressable
                  onPress={() => router.push("/technicians/new" as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-4 bg-primary px-6 py-3 rounded-full"
                >
                  <Text className="text-white font-semibold">Add Technician</Text>
                </Pressable>
              </View>
            )}

            <View className="h-24" />
          </ScrollView>
        )}
      </View>
    </ScreenContainer>
  );
}
