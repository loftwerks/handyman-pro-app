/**
 * Portal — upcoming appointments (Phase 5) — route `/portal/appointments`.
 *
 * Lists the signed-in customer's upcoming jobs via
 * `portal.myAppointments`. Requires a portal session; without one it
 * points back at the portal sign-in.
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

export default function PortalAppointmentsScreen() {
  const router = useRouter();
  const colors = useColors();

  const { data: me, isLoading: meLoading } = trpc.portal.me.useQuery(undefined, { retry: false });
  const { data: appointments, isLoading } = trpc.portal.myAppointments.useQuery(undefined, {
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
        <Text className="text-lg font-semibold text-foreground">Upcoming Appointments</Text>
        <View className="w-10" />
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          <View className="px-4 py-4">
            {appointments && appointments.length > 0 ? (
              appointments.map((request) => (
                <Pressable
                  key={request.id}
                  onPress={() => router.push(`/portal/request/${request.id}` as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-surface rounded-xl p-4 border border-border mb-3"
                >
                  <View className="flex-row items-start justify-between">
                    <View className="flex-1 mr-3">
                      <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                        {request.title}
                      </Text>
                      <Text className="text-sm text-muted mt-1">
                        {request.scheduledDate
                          ? formatShortDate(request.scheduledDate)
                          : "Date to be confirmed"}
                        {request.scheduledStartTime ? ` · ${request.scheduledStartTime}` : ""}
                        {request.scheduledEndTime ? `–${request.scheduledEndTime}` : ""}
                      </Text>
                      {request.address ? (
                        <Text className="text-sm text-muted mt-1" numberOfLines={1}>
                          {request.address}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={{
                        backgroundColor:
                          (request.status === "scheduled" ? colors.primary : colors.warning) + "20",
                      }}
                      className="px-3 py-1 rounded-full"
                    >
                      <Text
                        style={{
                          color: request.status === "scheduled" ? colors.primary : colors.warning,
                        }}
                        className="text-xs font-medium capitalize"
                      >
                        {request.status.replace("_", " ")}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              ))
            ) : (
              <View className="py-20 items-center">
                <IconSymbol name="calendar" size={48} color={colors.muted} />
                <Text className="text-base text-muted mt-3">No upcoming appointments</Text>
                <Pressable
                  onPress={() => router.push("/portal/request" as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-4 bg-primary px-6 py-3 rounded-full"
                >
                  <Text className="text-white font-semibold">Request Service</Text>
                </Pressable>
              </View>
            )}
          </View>
          <View className="h-24" />
        </ScrollView>
      )}
    </ScreenContainer>
  );
}
