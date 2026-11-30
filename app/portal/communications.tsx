/**
 * Portal — communications history (Phase 5) — route `/portal/communications`.
 *
 * Read-only history of what the business has sent the customer
 * (quotes/invoices delivered, reminders, emails) via
 * `portal.myCommunications`. This is the customer-facing side of the
 * per-client communication log on the staff client record.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatShortDate } from "@/lib/phase5";

function PortalSignInPrompt() {
  const router = useRouter();
  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center px-6">
      <Text className="text-lg text-muted text-center">Please sign in to the customer portal first.</Text>
      <Pressable
        onPress={() => router.push("/portal" as any)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="mt-4 bg-primary px-6 py-3 rounded-full"
      >
        <Text className="text-white font-semibold">Go to Sign In</Text>
      </Pressable>
    </ScreenContainer>
  );
}

export default function PortalCommunicationsScreen() {
  const router = useRouter();
  const colors = useColors();

  const { data: me, isLoading: meLoading } = trpc.portal.me.useQuery(undefined, { retry: false });
  const { data: communications, isLoading } = trpc.portal.myCommunications.useQuery(undefined, {
    enabled: !!me,
  });

  if (meLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }
  if (!me) return <PortalSignInPrompt />;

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
        <Text className="text-lg font-semibold text-foreground">Communications</Text>
        <View className="w-10" />
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          <View className="px-4 py-4">
            {communications && communications.length > 0 ? (
              communications.map((comm) => (
                <View key={comm.id} className="py-3 border-b border-border">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-medium text-foreground capitalize">
                      {comm.channel}
                    </Text>
                    <Text className="text-sm text-muted">{formatShortDate(comm.createdAt)}</Text>
                  </View>
                  {comm.subject ? (
                    <Text className="text-sm text-foreground mt-1" numberOfLines={1}>
                      {comm.subject}
                    </Text>
                  ) : null}
                  {comm.body ? (
                    <Text className="text-sm text-muted mt-1" numberOfLines={3}>
                      {comm.body}
                    </Text>
                  ) : null}
                </View>
              ))
            ) : (
              <View className="py-20 items-center">
                <IconSymbol name="envelope.fill" size={48} color={colors.muted} />
                <Text className="text-base text-muted mt-3">No communications yet</Text>
                <Text className="text-sm text-muted mt-1 text-center px-8">
                  Quotes, invoices and reminders from the business will appear here.
                </Text>
              </View>
            )}
          </View>
          <View className="h-24" />
        </ScrollView>
      )}
    </ScreenContainer>
  );
}
