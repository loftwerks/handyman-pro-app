/**
 * Onboarding checklist (Phase 8) — route `/onboarding`.
 *
 * Reads `businesses.onboarding` (derived from real data: profile,
 * categories, price book, team invited, first client, first booking)
 * and links each step into its setup screen. Owner/admin only on the
 * backend — non-admins see the honest "admin only" state.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  ONBOARDING_STEPS,
  bookingUrlForSlug,
  onboardingStepRoute,
  useBusinessProfile,
  useOnboarding,
  type OnboardingKey,
} from "@/lib/phase8";

export default function OnboardingScreen() {
  const router = useRouter();
  const colors = useColors();
  const { checklist, isLoading, forbidden, error } = useOnboarding();
  const { profile } = useBusinessProfile();

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (forbidden) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            Only the business owner or an admin can see the onboarding checklist.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  if (!checklist) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-base text-error text-center">
            {error instanceof Error ? error.message : "Could not load the checklist."}
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  const doneCount = ONBOARDING_STEPS.filter((step) => checklist[step.key as OnboardingKey]).length;

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground flex-1 text-center pr-10">
          Get set up
        </Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-base text-muted">
          {checklist.allDone
            ? "All done — your business is set up. You can revisit any step below."
            : `${doneCount} of ${ONBOARDING_STEPS.length} steps done. Finish the rest to get the most out of HandyPro.`}
        </Text>

        <View className="mt-4">
          {ONBOARDING_STEPS.map((step) => {
            const done = Boolean(checklist[step.key as OnboardingKey]);
            return (
              <Pressable
                key={step.key}
                onPress={() => router.push(onboardingStepRoute(step.key, profile?.slug) as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
              >
                <View
                  className="w-10 h-10 rounded-full items-center justify-center mr-3"
                  style={{ backgroundColor: done ? colors.success + "20" : colors.primary + "10" }}
                >
                  <IconSymbol
                    name={done ? "checkmark.circle.fill" : "ellipsis.circle.fill"}
                    size={22}
                    color={done ? colors.success : colors.primary}
                  />
                </View>
                <View className="flex-1">
                  <Text className="text-base font-medium text-foreground">{step.title}</Text>
                  <Text className="text-sm text-muted">{step.subtitle}</Text>
                </View>
                <IconSymbol name="chevron.right" size={20} color={colors.muted} />
              </Pressable>
            );
          })}
        </View>

        {profile?.slug ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-3">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-1">
              Your public booking link
            </Text>
            <Text className="text-base text-foreground">{bookingUrlForSlug(profile.slug)}</Text>
            <Text className="text-sm text-muted mt-1">
              Share this link with customers — bookings land in your business only.
            </Text>
          </View>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
