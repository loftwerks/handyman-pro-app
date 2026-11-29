import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

function InfoRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <View className="py-3 border-b border-border">
      <Text className="text-sm text-muted">{label}</Text>
      <Text className="text-base text-foreground mt-1">{value}</Text>
    </View>
  );
}

/** Portal service-request detail (Phase 0). Ownership-checked via portal.myRequest. */
export default function PortalRequestDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();

  const requestId = parseInt(id || "0", 10);
  const { data: request, isLoading, error } = trpc.portal.myRequest.useQuery({ id: requestId });

  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!request || error) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Request not found</Text>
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
        <Text className="text-lg font-semibold text-foreground">Request Details</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row items-start justify-between mb-2">
            <View className="flex-1 mr-3">
              <Text className="text-xl font-bold text-foreground">{request.title}</Text>
            </View>
            <View
              style={{ backgroundColor: (statusColors[request.status] || colors.muted) + "20" }}
              className="px-4 py-2 rounded-full"
            >
              <Text
                style={{ color: statusColors[request.status] || colors.muted }}
                className="text-sm font-semibold capitalize"
              >
                {request.status.replace("_", " ")}
              </Text>
            </View>
          </View>
          <Text className="text-sm text-muted capitalize">{request.priority} priority</Text>
        </View>

        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
            Details
          </Text>
          {request.description && (
            <View className="py-3 border-b border-border">
              <Text className="text-sm text-muted">Description</Text>
              <Text className="text-base text-foreground mt-1">{request.description}</Text>
            </View>
          )}
          <InfoRow
            label="Scheduled Date"
            value={request.scheduledDate ? new Date(request.scheduledDate).toLocaleDateString() : null}
          />
          {(request.scheduledStartTime || request.scheduledEndTime) && (
            <InfoRow
              label="Time"
              value={`${request.scheduledStartTime || "TBD"} - ${request.scheduledEndTime || "TBD"}`}
            />
          )}
          <InfoRow label="Service Address" value={request.address} />
          {request.estimatedCost && (
            <InfoRow label="Estimated Cost" value={`$${parseFloat(request.estimatedCost).toFixed(2)}`} />
          )}
          {request.actualCost && (
            <InfoRow label="Actual Cost" value={`$${parseFloat(request.actualCost).toFixed(2)}`} />
          )}
          <InfoRow label="Your Notes" value={request.customerNotes} />
          <InfoRow label="Completion Notes" value={request.completionNotes} />
        </View>

        <View className="px-4 py-4">
          <Text className="text-sm text-muted">
            Created {new Date(request.createdAt).toLocaleString()}
          </Text>
          {request.actualStartTime && (
            <Text className="text-sm text-muted mt-1">
              Started {new Date(request.actualStartTime).toLocaleString()}
            </Text>
          )}
          {request.actualEndTime && (
            <Text className="text-sm text-muted mt-1">
              Completed {new Date(request.actualEndTime).toLocaleString()}
            </Text>
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
