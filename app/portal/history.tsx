/**
 * Portal — service history with job photos (Phase 5) — route `/portal/history`.
 *
 * `portal.myServiceHistory` returns the signed-in customer's jobs with
 * their photos. Photos load via GET /api/uploads/:key (portal session
 * scoping is the backend's job — see lib/phase5.ts `portalPhotoUrl`).
 * Completed jobs link to the request detail, where the customer can
 * leave a review.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { PortalPhotoImage } from "@/components/portal-photo";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatShortDate, portalPhotoUrl } from "@/lib/phase5";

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

export default function PortalHistoryScreen() {
  const router = useRouter();
  const colors = useColors();

  const { data: me, isLoading: meLoading } = trpc.portal.me.useQuery(undefined, { retry: false });
  const { data: history, isLoading } = trpc.portal.myServiceHistory.useQuery(undefined, {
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
        <Text className="text-lg font-semibold text-foreground">Service History</Text>
        <View className="w-10" />
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          <View className="px-4 py-4">
            {history && history.length > 0 ? (
              history.map((job) => {
                const photos = (job.photos ?? [])
                  .map((photo) => portalPhotoUrl(photo))
                  .filter((url): url is string => url !== null);
                return (
                  <Pressable
                    key={job.id}
                    onPress={() => router.push(`/portal/request/${job.id}` as any)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="bg-surface rounded-xl p-4 border border-border mb-3"
                  >
                    <View className="flex-row items-start justify-between">
                      <View className="flex-1 mr-3">
                        <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                          {job.title}
                        </Text>
                        <Text className="text-sm text-muted mt-1">
                          {job.scheduledDate
                            ? formatShortDate(job.scheduledDate)
                            : formatShortDate(job.createdAt)}
                        </Text>
                      </View>
                      <View
                        style={{
                          backgroundColor:
                            (job.status === "completed" ? colors.success : colors.muted) + "20",
                        }}
                        className="px-3 py-1 rounded-full"
                      >
                        <Text
                          style={{
                            color: job.status === "completed" ? colors.success : colors.muted,
                          }}
                          className="text-xs font-medium capitalize"
                        >
                          {job.status.replace("_", " ")}
                        </Text>
                      </View>
                    </View>

                    {photos.length > 0 ? (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-3">
                        {job.photos.map((photo, i) => {
                          const url = portalPhotoUrl(photo);
                          if (!url) return null;
                          return (
                            <PortalPhotoImage
                              key={`${job.id}-${photo.id ?? i}`}
                              url={url}
                              storageKey={photo.storageKey}
                            />
                          );
                        })}
                      </ScrollView>
                    ) : (
                      <Text className="text-sm text-muted mt-3">No photos for this job yet</Text>
                    )}

                    {job.status === "completed" ? (
                      <Text className="text-sm text-primary font-medium mt-3">
                        Leave a review →
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })
            ) : (
              <View className="py-20 items-center">
                <IconSymbol name="doc.text.fill" size={48} color={colors.muted} />
                <Text className="text-base text-muted mt-3">No service history yet</Text>
              </View>
            )}
          </View>
          <View className="h-24" />
        </ScrollView>
      )}
    </ScreenContainer>
  );
}
