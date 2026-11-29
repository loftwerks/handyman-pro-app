import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import type { PortalEstimate } from "@/server/portalRouter";

function formatMoney(value: string | null): string {
  return `$${parseFloat(value ?? "0").toFixed(2)}`;
}

export function estimateStatusColor(status: PortalEstimate["status"], colors: ReturnType<typeof useColors>): string {
  const map: Record<string, string> = {
    draft: colors.muted,
    sent: colors.warning,
    viewed: colors.primary,
    approved: colors.success,
    declined: colors.error,
    expired: colors.error,
    converted: colors.success,
  };
  return map[status] || colors.muted;
}

/** Portal estimates list (Phase 1). Only the signed-in client's own estimates. */
export default function PortalEstimatesScreen() {
  const router = useRouter();
  const colors = useColors();

  const { data: estimates, isLoading, error } = trpc.portal.myEstimates.useQuery(undefined, {
    retry: false,
  });

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!estimates || error) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Couldn&apos;t load your estimates</Text>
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
        <Text className="text-lg font-semibold text-foreground">My Estimates</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 py-4">
          {estimates.length === 0 ? (
            <View className="py-12 items-center">
              <IconSymbol name="doc.text.fill" size={48} color={colors.muted} />
              <Text className="text-base text-muted mt-3">No estimates yet</Text>
              <Text className="text-sm text-muted mt-1 text-center">
                When we send you a quote, it will appear here for review.
              </Text>
            </View>
          ) : (
            estimates.map((estimate) => (
              <Pressable
                key={estimate.id}
                onPress={() => router.push(`/portal/estimate/${estimate.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface rounded-xl p-4 border border-border mb-3"
              >
                <View className="flex-row items-start justify-between">
                  <View className="flex-1 mr-3">
                    <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                      {estimate.title || `Estimate ${estimate.estimateNumber || `#${estimate.id}`}`}
                    </Text>
                    <Text className="text-sm text-muted mt-1">
                      {estimate.estimateNumber || `#${estimate.id}`}
                      {estimate.expiresAt
                        ? `  ·  Valid until ${new Date(estimate.expiresAt).toLocaleDateString()}`
                        : ""}
                    </Text>
                    <Text className="text-base font-bold text-foreground mt-2">
                      {formatMoney(estimate.total)}
                    </Text>
                  </View>
                  <View
                    style={{
                      backgroundColor: estimateStatusColor(estimate.status, colors) + "20",
                    }}
                    className="px-3 py-1 rounded-full"
                  >
                    <Text
                      style={{ color: estimateStatusColor(estimate.status, colors) }}
                      className="text-xs font-medium capitalize"
                    >
                      {estimate.status}
                    </Text>
                  </View>
                </View>
                {(estimate.status === "sent" || estimate.status === "viewed") && (
                  <Text className="text-sm font-semibold text-primary mt-2">
                    Review and respond →
                  </Text>
                )}
              </Pressable>
            ))
          )}
        </View>
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
