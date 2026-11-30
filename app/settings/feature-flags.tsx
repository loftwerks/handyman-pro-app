/**
 * Feature flags (Phase 9) — route `/settings/feature-flags`.
 *
 * Admin only (`featureFlags.update` is an admin procedure). One toggle
 * per Phase 9 feature; a missing row means ENABLED (default-on), so
 * the list always shows all six. When a feature is off, its screens
 * show the disabled state instead of crashing — and its public submit
 * and staff mutations refuse on the server.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Switch } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  FEATURE_FLAG_META,
  useFeatureFlags,
  useUpdateFeatureFlag,
} from "@/lib/phase9";

export default function FeatureFlagsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { flags, routerAvailable, isLoading, isError, error } = useFeatureFlags();
  const [updateError, setUpdateError] = useState<string | null>(null);

  const updateMutation = useUpdateFeatureFlag();

  if (!isAdmin) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            Only the business owner or an admin can change feature flags.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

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
        <Text className="text-lg font-semibold text-foreground">Feature Flags</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Turn Phase 9 features on or off for this business. Everything is on by default. Turning
          a feature off disables its public form and its staff actions — its screens show the
          disabled state instead of failing.
        </Text>

        {!routerAvailable || isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Feature flags are unavailable on this server."}
          </Text>
        ) : null}
        {updateError ? <Text className="text-base text-error mb-4">{updateError}</Text> : null}

        {FEATURE_FLAG_META.map((meta) => {
          const row = flags.find((f) => f.feature === meta.feature);
          const enabled = row ? row.enabled : true;
          return (
            <View key={meta.feature} className="bg-surface rounded-xl p-4 border border-border mb-3">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-semibold text-foreground flex-1 mr-3">
                  {meta.label}
                </Text>
                <Switch
                  value={enabled}
                  onValueChange={(value) =>
                    updateMutation.mutate(
                      { feature: meta.feature, enabled: value },
                      {
                        onSuccess: () => {
                          setUpdateError(null);
                          void utils.featureFlags.list.invalidate();
                        },
                        onError: (err) =>
                          setUpdateError(err.message || "Could not update the feature flag."),
                      },
                    )
                  }
                  disabled={updateMutation.isPending}
                  trackColor={{ false: colors.muted, true: colors.primary }}
                />
              </View>
              <Text className="text-sm text-muted mt-1">{meta.description}</Text>
              <Text className="text-xs text-muted mt-1">
                {enabled ? "Enabled" : "Disabled"}
              </Text>
            </View>
          );
        })}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
