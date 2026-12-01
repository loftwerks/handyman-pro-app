/**
 * Social posts (Phase 10D) — route `/social-posts`.
 *
 * Drafts built from real jobs and real job photos. Status filter
 * (draft / scheduled / approved / posted / declined); the header
 * shows the scheduled count from `socialPosts.pendingCount`
 * (scheduled rows awaiting the owner). Scheduled posts sort first,
 * then newest first.
 *
 * Drafts are deterministic and rules-based — never labelled AI — and
 * never use the client name (no consent flag exists). Nothing is
 * ever posted from here — posting happens only from the post detail,
 * only for approved rows, and only through the backend gate.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { formatShortDateTime } from "@/lib/phase10d";
import {
  SOCIAL_POST_STATUSES,
  pendingSocialCountLabel,
  socialPostPlatformLabel,
  socialPostStatusLabel,
  sortSocialPosts,
  usePendingSocialPostCount,
  useSocialPosts,
  type SocialPost,
  type SocialPostStatus,
} from "@/lib/phase10d";

type Filter = SocialPostStatus | "all";

function PostRow({ post }: { post: SocialPost }) {
  const router = useRouter();
  const colors = useColors();
  const isScheduled = post.status === "scheduled";
  // The backend normalises the JSON columns to arrays (Phase 10D
  // notes), but the Drizzle type is nullable — default defensively.
  const platforms = post.platforms ?? [];
  const photoKeys = post.photoKeys ?? [];

  return (
    <Pressable
      onPress={() => router.push(`/social-posts/${post.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className={`rounded-xl p-4 border mb-3 ${
        isScheduled ? "bg-warning/10 border-warning/40" : "bg-surface border-border"
      }`}
    >
      <View className="flex-row items-start justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={2}>
          {post.body.split("\n")[0]}
        </Text>
        <View className="px-3 py-1 rounded-full bg-primary/10">
          <Text className="text-xs font-medium text-primary">{socialPostStatusLabel(post.status)}</Text>
        </View>
      </View>
      <Text className="text-sm text-muted mt-1">
        {platforms.map((p) => socialPostPlatformLabel(p)).join(" · ")} · Job #{post.jobId}
        {photoKeys.length > 0 ? ` · ${photoKeys.length} photo${photoKeys.length === 1 ? "" : "s"}` : " · no photos"}
      </Text>
      <View className="flex-row items-center justify-between mt-2">
        <Text
          className="text-sm font-medium"
          style={{ color: isScheduled ? colors.warning : colors.foreground }}
        >
          {post.scheduledFor ? `Scheduled for ${formatShortDateTime(post.scheduledFor)}` : socialPostStatusLabel(post.status)}
        </Text>
        <Text className="text-sm text-muted">{formatShortDateTime(post.createdAt)}</Text>
      </View>
      <Text className="text-sm text-muted mt-1" numberOfLines={2}>
        {post.body}
      </Text>
    </Pressable>
  );
}

export default function SocialPostsScreen() {
  const router = useRouter();
  const colors = useColors();
  const [filter, setFilter] = useState<Filter>("all");

  const { posts, isLoading, isError, error } = useSocialPosts();
  const { count: pendingCount } = usePendingSocialPostCount();
  const visible = sortSocialPosts(filter === "all" ? posts : posts.filter((p) => p.status === filter));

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
        <Text className="text-lg font-semibold text-foreground">Social posts</Text>
        <Pressable
          onPress={() => router.push("/social-posts/draft" as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary px-4 py-2 rounded-full"
        >
          <Text className="text-white font-semibold text-sm">Draft from a job</Text>
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-base font-semibold text-foreground">{pendingSocialCountLabel(pendingCount)}</Text>
          <Text className="text-sm text-muted">Nothing is posted without owner approval.</Text>
        </View>
        <Text className="text-sm text-muted mb-4">
          Drafts are deterministic and rules-based — built from the job&apos;s real details and
          real photos only. Client names are never used: no consent flag exists yet, so drafts
          name the service and location only.
        </Text>

        <View className="flex-row flex-wrap mb-4">
          {(["all", ...SOCIAL_POST_STATUSES] as Filter[]).map((value) => {
            const selected = filter === value;
            return (
              <Pressable
                key={value}
                onPress={() => setFilter(value)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {value === "all" ? "All" : socialPostStatusLabel(value)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load social posts."}
          </Text>
        ) : visible.length === 0 ? (
          <Text className="text-base text-muted">
            {posts.length === 0
              ? "No social posts yet. Draft one from a job with photos."
              : "No posts match this filter."}
          </Text>
        ) : (
          visible.map((post) => <PostRow key={post.id} post={post} />)
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
