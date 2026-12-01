/**
 * Review replies (Phase 10D) — route `/review-responses`.
 *
 * Deterministic reply drafts for client reviews. Status filter
 * (draft / approved / sent / declined); drafts sort first, then
 * newest first. Each row shows the underlying review's rating and
 * text (resolved through the client record — there is no staff
 * reviews list endpoint; see useReviewForResponse in lib/phase10d.ts)
 * so the owner can judge the draft before approving it.
 *
 * Drafts are deterministic and rules-based — never labelled AI.
 * Nothing is ever sent from here — sending happens only from the
 * reply detail, only for approved rows, and only through the backend
 * gate. To draft a reply, open a review on the client record.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  REVIEW_RESPONSE_STATUSES,
  formatShortDateTime,
  reviewResponseStatusLabel,
  reviewStarsText,
  sortReviewResponses,
  useReviewForResponse,
  useReviewResponses,
  type ReviewResponse,
  type ReviewResponseStatus,
} from "@/lib/phase10d";

type Filter = ReviewResponseStatus | "all";

function ReviewLine({ clientId, reviewId }: { clientId: number; reviewId: number }) {
  const { review, isLoading } = useReviewForResponse(clientId, reviewId);
  if (isLoading) {
    return <Text className="text-sm text-muted mt-1">Loading the review…</Text>;
  }
  if (!review) {
    return (
      <Text className="text-sm text-muted mt-1">
        Review #{reviewId} — open the client record to read it.
      </Text>
    );
  }
  return (
    <Text className="text-sm text-muted mt-1" numberOfLines={2}>
      {reviewStarsText(review.rating)}
      {review.feedback ? ` — “${review.feedback}”` : ""}
    </Text>
  );
}

function ResponseRow({ response }: { response: ReviewResponse }) {
  const router = useRouter();
  const colors = useColors();
  const isDraft = response.status === "draft";

  return (
    <Pressable
      onPress={() => router.push(`/review-responses/${response.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className={`rounded-xl p-4 border mb-3 ${
        isDraft ? "bg-warning/10 border-warning/40" : "bg-surface border-border"
      }`}
    >
      <View className="flex-row items-start justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={2}>
          Reply to review #{response.reviewId}
        </Text>
        <View className="px-3 py-1 rounded-full bg-primary/10">
          <Text className="text-xs font-medium text-primary">
            {reviewResponseStatusLabel(response.status)}
          </Text>
        </View>
      </View>
      <ReviewLine clientId={response.clientId} reviewId={response.reviewId} />
      <View className="flex-row items-center justify-between mt-2">
        <Text
          className="text-sm font-medium"
          style={{ color: isDraft ? colors.warning : colors.foreground }}
        >
          {reviewResponseStatusLabel(response.status)}
        </Text>
        <Text className="text-sm text-muted">{formatShortDateTime(response.createdAt)}</Text>
      </View>
      <Text className="text-sm text-muted mt-1" numberOfLines={2}>
        {response.body}
      </Text>
    </Pressable>
  );
}

export default function ReviewResponsesScreen() {
  const router = useRouter();
  const colors = useColors();
  const [filter, setFilter] = useState<Filter>("all");

  const { responses, isLoading, isError, error } = useReviewResponses();
  const visible = sortReviewResponses(
    filter === "all" ? responses : responses.filter((r) => r.status === filter),
  );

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
        <Text className="text-lg font-semibold text-foreground">Review replies</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Replies are deterministic and rules-based — thank-you drafts for 4–5 stars, a courteous
          contact-us draft for 1–3 stars. Nothing is sent without owner approval. To draft a
          reply, open a review on the client record.
        </Text>

        <View className="flex-row flex-wrap mb-4">
          {(["all", ...REVIEW_RESPONSE_STATUSES] as Filter[]).map((value) => {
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
                  {value === "all" ? "All" : reviewResponseStatusLabel(value)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load review replies."}
          </Text>
        ) : visible.length === 0 ? (
          <Text className="text-base text-muted">
            {responses.length === 0
              ? "No review replies yet. Draft one from a review on the client record."
              : "No replies match this filter."}
          </Text>
        ) : (
          visible.map((response) => <ResponseRow key={response.id} response={response} />)
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
