/**
 * Social posts — draft from a job (Phase 10D) — route `/social-posts/draft`.
 *
 * Pick a job with photos → draft via `socialPosts.draft`. The draft is
 * built deterministically (rules-based, never labelled AI) from the
 * job's real details and its real Phase 3 photos — service, location,
 * and Before/After/During photo references by upload key. The client
 * name is never used (no consent flag exists). Missing details become
 * named placeholders and the draft is flagged for review
 * (`needsReview` in the result — shown plainly here).
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatShortDate } from "@/lib/phase5";
import {
  SOCIAL_POST_PLATFORMS,
  photoStageLabel,
  socialDraftResultLabel,
  socialPostPlatformLabel,
  useDraftSocialPost,
  useJobPhotos,
  useJobs,
  validateDraftFromJobForm,
  type SocialPostPlatform,
} from "@/lib/phase10d";

export default function DraftSocialPostScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [platforms, setPlatforms] = useState<SocialPostPlatform[]>(["facebook"]);
  const [error, setError] = useState<string | null>(null);
  const [draftResult, setDraftResult] = useState<{ postId: number; message: string } | null>(null);

  const { jobs, isLoading } = useJobs();
  const { photos } = useJobPhotos(selectedJobId);
  const draftMutation = useDraftSocialPost();

  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;

  const togglePlatform = (platform: SocialPostPlatform) => {
    setPlatforms((prev) =>
      prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform],
    );
  };

  const handleDraft = () => {
    const errors = validateDraftFromJobForm({ jobId: selectedJobId, platforms });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    draftMutation.mutate(
      { jobId: selectedJobId as number, platforms },
      {
        onSuccess: (result) => {
          setError(null);
          setDraftResult({ postId: result.post.id, message: socialDraftResultLabel(result) });
          void utils.socialPosts.list.invalidate();
          void utils.socialPosts.pendingCount.invalidate();
        },
        onError: (err) => setError(err.message || "Could not draft the post."),
      },
    );
  };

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
        <Text className="text-lg font-semibold text-foreground">Draft from a job</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Pick a job — the draft uses the job&apos;s real details and its real photos only.
          Drafts are deterministic and rules-based, never labelled AI, and never name the client.
        </Text>

        <Text className="text-base font-semibold text-foreground mb-2">Job</Text>
        {jobs.length === 0 ? (
          <Text className="text-base text-muted mb-4">No jobs yet.</Text>
        ) : (
          jobs.map((job) => {
            const selected = selectedJobId === job.id;
            return (
              <Pressable
                key={job.id}
                onPress={() => {
                  setSelectedJobId(selected ? null : job.id);
                  setDraftResult(null);
                  setError(null);
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`rounded-xl p-4 border mb-2 ${
                  selected ? "bg-primary/10 border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                  {job.title}
                </Text>
                <Text className="text-sm text-muted mt-1">
                  Job #{job.id} · {job.status} · {formatShortDate(job.createdAt)}
                </Text>
              </Pressable>
            );
          })
        )}

        {selectedJob ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground mb-2">
              Photos on this job ({photos.length})
            </Text>
            {photos.length === 0 ? (
              <Text className="text-sm text-muted">
                No photos on this job yet — the draft will use named placeholders for the
                missing before/after photos and be flagged for review.
              </Text>
            ) : (
              photos.map((photo) => (
                <Text key={photo.id} className="text-sm text-foreground mb-1">
                  {photoStageLabel(photo.stage)}
                  {photo.caption ? ` — ${photo.caption}` : ""}
                  {"\n"}
                  <Text className="text-xs text-muted">{photo.storageKey}</Text>
                </Text>
              ))
            )}
          </View>
        ) : null}

        <Text className="text-base font-semibold text-foreground mb-2">Platforms</Text>
        <View className="flex-row flex-wrap mb-4">
          {SOCIAL_POST_PLATFORMS.map((platform) => {
            const selected = platforms.includes(platform);
            return (
              <Pressable
                key={platform}
                onPress={() => togglePlatform(platform)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {socialPostPlatformLabel(platform)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}
        {draftResult ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{draftResult.message}</Text>
            <Pressable
              onPress={() => router.push(`/social-posts/${draftResult.postId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-3"
            >
              <Text className="text-base text-primary font-medium">Open the draft →</Text>
            </Pressable>
          </View>
        ) : null}

        <Pressable
          onPress={handleDraft}
          disabled={draftMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {draftMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Draft this post</Text>
          )}
        </Pressable>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
