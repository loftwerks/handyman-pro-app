/**
 * Social post — detail (Phase 10D) — route `/social-posts/[id]`.
 *
 * Full body read-only, the real photo references by upload key and
 * stage (thumbnails from the job's Phase 3 photos), platforms, job
 * link, scheduledFor, and the status history (approved by/at,
 * posted at, provider post id).
 *
 * The body CANNOT be edited in the app: the backend has no
 * socialPosts.update endpoint (see phase10d-app-notes.md) — decline
 * and re-draft to change the wording. Scheduling (admin, draft
 * only), Approve / Decline (admin) and Post follow the hard gate in
 * server/socialPosts.ts: approve only from draft or scheduled,
 * decline from draft / scheduled / approved, post ONLY when
 * approved. When no posting provider is configured the backend
 * refuses honestly ({posted:false, reason:'not_configured'}) — the
 * screen shows that refusal plainly and the row stays approved; it
 * never shows a fake "posted".
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert, Image } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import { photoUrl } from "@/lib/field-ops";
import {
  canApproveSocialPost,
  canDeclineSocialPost,
  canPostSocialPost,
  canScheduleSocialPost,
  formatShortDateTime,
  parseScheduleDateTime,
  photoStageLabel,
  socialPostPlatformLabel,
  socialPostResultLabel,
  socialPostStatusLabel,
  useApproveSocialPost,
  useDeclineSocialPost,
  useJobPhotos,
  usePostSocialPost,
  useScheduleSocialPost,
  useSocialPostDetail,
  validateScheduleForm,
} from "@/lib/phase10d";

export default function SocialPostDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const postId = parseInt(id || "0", 10);
  const { post, isLoading, notFound, refetch } = useSocialPostDetail(
    Number.isNaN(postId) ? null : postId,
  );
  const { photos } = useJobPhotos(post?.jobId ?? null);
  const [postResult, setPostResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("");
  const [scheduleResult, setScheduleResult] = useState<string | null>(null);

  const approveMutation = useApproveSocialPost();
  const declineMutation = useDeclineSocialPost();
  const postMutation = usePostSocialPost();
  const scheduleMutation = useScheduleSocialPost();

  const invalidate = () => {
    void utils.socialPosts.get.invalidate({ id: postId });
    void utils.socialPosts.list.invalidate();
    void utils.socialPosts.pendingCount.invalidate();
    void refetch();
  };

  const confirmAction = (title: string, body: string, onConfirm: () => void) => {
    Alert.alert(title, body, [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm", onPress: onConfirm },
    ]);
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!post || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Social post not found.</Text>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 bg-primary px-6 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Go Back</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  const canApprove = isAdmin && canApproveSocialPost(post.status);
  const canDecline = isAdmin && canDeclineSocialPost(post.status);
  const canPost = isAdmin && canPostSocialPost(post.status);
  const canSchedule = isAdmin && canScheduleSocialPost(post.status);
  // The backend normalises the JSON columns to arrays (Phase 10D
  // notes), but the Drizzle type is nullable — default defensively.
  const platforms = post.platforms ?? [];
  const photoKeys = post.photoKeys ?? [];
  const busy =
    approveMutation.isPending ||
    declineMutation.isPending ||
    postMutation.isPending ||
    scheduleMutation.isPending;

  const handleSchedule = () => {
    const errors = validateScheduleForm({ date: scheduleDate, time: scheduleTime });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    const scheduledFor = parseScheduleDateTime({ date: scheduleDate, time: scheduleTime });
    if (!scheduledFor) {
      setError("That date and time could not be parsed.");
      return;
    }
    scheduleMutation.mutate(
      { id: postId, scheduledFor },
      {
        onSuccess: () => {
          setError(null);
          setScheduleResult(`Scheduled for ${formatShortDateTime(scheduledFor)}.`);
          setScheduleDate("");
          setScheduleTime("");
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not schedule the post."),
      },
    );
  };

  const handleApprove = () => {
    confirmAction(
      "Approve this post?",
      "Approving moves it to the approved state. It still is not posted until you tap Post.",
      () =>
        approveMutation.mutate(
          { id: postId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not approve the post."),
          },
        ),
    );
  };

  const handleDecline = () => {
    confirmAction(
      "Decline this post?",
      "Declined posts are never posted.",
      () =>
        declineMutation.mutate(
          { id: postId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not decline the post."),
          },
        ),
    );
  };

  const handlePost = () => {
    confirmAction(
      "Post this now?",
      `This posts to ${platforms.map((p) => socialPostPlatformLabel(p)).join(" and ")}. If no posting provider is configured, nothing goes out and the post stays approved.`,
      () =>
        postMutation.mutate(
          { id: postId },
          {
            onSuccess: (result) => {
              setError(null);
              setPostResult(socialPostResultLabel(result));
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not post."),
          },
        ),
    );
  };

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
        <Text className="text-lg font-semibold text-foreground">Social post</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-start justify-between mb-1">
          <Text className="text-xl font-bold text-foreground flex-1 mr-3">
            Post #{post.id} — Job #{post.jobId}
          </Text>
          <View className="px-3 py-1 rounded-full bg-primary/10">
            <Text className="text-xs font-medium text-primary">{socialPostStatusLabel(post.status)}</Text>
          </View>
        </View>
        <Text className="text-base font-medium mb-4" style={{ color: colors.warning }}>
          {post.scheduledFor
            ? `Scheduled for ${formatShortDateTime(post.scheduledFor)}`
            : socialPostStatusLabel(post.status)}
        </Text>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Platforms</Text>
          <Text className="text-base text-foreground mt-1">
            {platforms.map((p) => socialPostPlatformLabel(p)).join(" · ")}
          </Text>
          <Text className="text-sm text-muted mt-3">Created</Text>
          <Text className="text-base text-foreground mt-1">{formatShortDateTime(post.createdAt)}</Text>
          <Pressable
            onPress={() => router.push(`/requests/${post.jobId}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-3"
          >
            <Text className="text-base text-primary font-medium">Open the job →</Text>
          </Pressable>
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Post body</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base text-foreground">{post.body}</Text>
          <Text className="text-xs text-muted mt-3">
            Drafts are deterministic and rules-based — built from the job&apos;s real details and
            real photos only, never labelled AI. Client names are never used: no consent flag
            exists yet. The body can&apos;t be edited in the app — decline and re-draft to change
            the wording.
          </Text>
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Photos</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          {photoKeys.length === 0 ? (
            <Text className="text-sm text-muted">No photos referenced — this draft has no before/after photos yet.</Text>
          ) : (
            photoKeys.map((key) => {
              const photo = photos.find((p) => p.storageKey === key);
              const url = photo ? photoUrl(photo) : null;
              return (
                <View key={key} className="flex-row items-center py-2 border-b border-border">
                  {url ? (
                    <Image source={{ uri: url }} className="w-16 h-16 rounded-lg mr-3" resizeMode="cover" />
                  ) : (
                    <View className="w-16 h-16 rounded-lg mr-3 bg-surface-muted items-center justify-center">
                      <Text className="text-xs text-muted">No image</Text>
                    </View>
                  )}
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-foreground">
                      {photo ? photoStageLabel(photo.stage) : "Photo"}
                      {photo?.caption ? ` — ${photo.caption}` : ""}
                    </Text>
                    <Text className="text-xs text-muted mt-1" numberOfLines={2}>
                      {key}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Status history</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Status</Text>
          <Text className="text-base text-foreground mt-1">{socialPostStatusLabel(post.status)}</Text>
          {post.approvedAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Approved</Text>
              <Text className="text-base text-foreground mt-1">
                {formatShortDateTime(post.approvedAt)}
                {post.approvedByUserId ? ` · by user #${post.approvedByUserId}` : ""}
              </Text>
            </>
          ) : null}
          {post.postedAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Posted</Text>
              <Text className="text-base text-foreground mt-1">
                {formatShortDateTime(post.postedAt)}
                {post.providerPostId ? ` · ${post.providerPostId}` : ""}
              </Text>
            </>
          ) : null}
          {!post.approvedAt && !post.postedAt ? (
            <Text className="text-sm text-muted mt-1">No approval or post has happened yet.</Text>
          ) : null}
        </View>

        {canSchedule ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">Schedule</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-sm text-muted">Date</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
                value={scheduleDate}
                onChangeText={setScheduleDate}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={colors.muted}
              />
              <Text className="text-sm text-muted">Time</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1"
                value={scheduleTime}
                onChangeText={setScheduleTime}
                placeholder="HH:MM (24-hour, e.g. 09:30)"
                placeholderTextColor={colors.muted}
              />
              <Pressable
                onPress={handleSchedule}
                disabled={busy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary/10 py-3 rounded-xl items-center mt-3"
              >
                {scheduleMutation.isPending ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text className="text-sm font-semibold text-primary">Schedule this post</Text>
                )}
              </Pressable>
              {scheduleResult ? (
                <Text className="text-sm text-foreground mt-3">{scheduleResult}</Text>
              ) : null}
            </View>
          </>
        ) : null}

        {scheduleResult && !canSchedule ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{scheduleResult}</Text>
          </View>
        ) : null}
        {postResult ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{postResult}</Text>
          </View>
        ) : null}
        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        {!isAdmin ? (
          <Text className="text-sm text-muted mb-4">
            Only an owner or admin can approve, decline, schedule or post social posts.
          </Text>
        ) : null}

        <View className="flex-row gap-2 mb-4">
          <Pressable
            onPress={handleApprove}
            disabled={!canApprove || busy}
            style={({ pressed }) => [{ opacity: pressed || !canApprove ? 0.5 : 0.7 }]}
            className="flex-1 bg-primary py-4 rounded-xl items-center"
          >
            <Text className="text-white font-semibold">Approve</Text>
          </Pressable>
          <Pressable
            onPress={handleDecline}
            disabled={!canDecline || busy}
            style={({ pressed }) => [{ opacity: pressed || !canDecline ? 0.5 : 0.7 }]}
            className="flex-1 bg-surface py-4 rounded-xl items-center border border-border"
          >
            <Text className="text-foreground font-semibold">Decline</Text>
          </Pressable>
        </View>
        <Pressable
          onPress={handlePost}
          disabled={!canPost || busy}
          style={({ pressed }) => [{ opacity: pressed || !canPost ? 0.5 : 0.7 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {postMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">
              {post.status === "approved" ? "Post now" : "Post (needs approval first)"}
            </Text>
          )}
        </Pressable>
        {post.status !== "approved" && post.status !== "posted" ? (
          <Text className="text-sm text-muted mb-4">
            Post is only available once the post is approved. No posting provider is configured
            yet — otherwise the post is refused and nothing goes out.
          </Text>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
