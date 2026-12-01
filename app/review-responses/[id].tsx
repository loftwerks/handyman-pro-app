/**
 * Review reply — detail (Phase 10D) — route `/review-responses/[id]`.
 *
 * The underlying review (rating + text, resolved through the client
 * record) above the draft body, so the owner can judge the draft.
 * The body is read-only — there is no edit endpoint for a reply
 * draft; decline and re-draft to change the wording.
 *
 * Approve / Decline (admin) and Send follow the hard gate in
 * server/reviewResponses.ts: approve only from draft, decline from
 * draft or approved, send ONLY when approved. Drafting is idempotent
 * per review (a second draft returns the existing open row). When
 * Google Business is unconfigured the backend refuses the send
 * honestly ({sent:false, reason:'not_configured'}) — the screen shows
 * that refusal plainly and the row stays approved; it never shows a
 * fake "sent".
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import { formatShortDate } from "@/lib/phase5";
import {
  canApproveReviewResponse,
  canDeclineReviewResponse,
  canSendReviewResponse,
  formatShortDateTime,
  reviewResponseSendResultLabel,
  reviewResponseStatusLabel,
  reviewStarsText,
  useApproveReviewResponse,
  useDeclineReviewResponse,
  useReviewForResponse,
  useReviewResponseDetail,
  useSendReviewResponse,
} from "@/lib/phase10d";

export default function ReviewResponseDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const responseId = parseInt(id || "0", 10);
  const { response, isLoading, notFound, refetch } = useReviewResponseDetail(
    Number.isNaN(responseId) ? null : responseId,
  );
  const { review } = useReviewForResponse(response?.clientId ?? null, response?.reviewId ?? null);
  const [sendResult, setSendResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const approveMutation = useApproveReviewResponse();
  const declineMutation = useDeclineReviewResponse();
  const sendMutation = useSendReviewResponse();

  const invalidate = () => {
    void utils.reviewResponses.get.invalidate({ id: responseId });
    void utils.reviewResponses.list.invalidate();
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

  if (!response || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Review reply not found.</Text>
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

  const canApprove = isAdmin && canApproveReviewResponse(response.status);
  const canDecline = isAdmin && canDeclineReviewResponse(response.status);
  const canSend = isAdmin && canSendReviewResponse(response.status);
  const busy =
    approveMutation.isPending || declineMutation.isPending || sendMutation.isPending;

  const handleApprove = () => {
    confirmAction(
      "Approve this reply?",
      "Approving moves it to the approved state. It still is not sent until you tap Send.",
      () =>
        approveMutation.mutate(
          { id: responseId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not approve the reply."),
          },
        ),
    );
  };

  const handleDecline = () => {
    confirmAction(
      "Decline this reply?",
      "Declined replies are never sent.",
      () =>
        declineMutation.mutate(
          { id: responseId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not decline the reply."),
          },
        ),
    );
  };

  const handleSend = () => {
    confirmAction(
      "Send this reply?",
      "This sends the reply to the Google review. If Google Business is not connected, nothing goes out and the reply stays approved.",
      () =>
        sendMutation.mutate(
          { id: responseId },
          {
            onSuccess: (result) => {
              setError(null);
              setSendResult(reviewResponseSendResultLabel(result));
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not send the reply."),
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
        <Text className="text-lg font-semibold text-foreground">Review reply</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-start justify-between mb-1">
          <Text className="text-xl font-bold text-foreground flex-1 mr-3">
            Reply to review #{response.reviewId}
          </Text>
          <View className="px-3 py-1 rounded-full bg-primary/10">
            <Text className="text-xs font-medium text-primary">
              {reviewResponseStatusLabel(response.status)}
            </Text>
          </View>
        </View>
        <Text className="text-base font-medium mb-4" style={{ color: colors.warning }}>
          {reviewResponseStatusLabel(response.status)}
        </Text>

        <Text className="text-base font-semibold text-foreground mb-2">The review</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          {review ? (
            <>
              <View className="flex-row items-center">
                {[1, 2, 3, 4, 5].map((star) => (
                  <IconSymbol
                    key={star}
                    name="star.fill"
                    size={16}
                    color={star <= review.rating ? colors.warning : colors.muted}
                  />
                ))}
                <Text className="text-sm text-muted ml-2">
                  {reviewStarsText(review.rating)} · {formatShortDate(review.createdAt)}
                </Text>
              </View>
              {review.feedback ? (
                <Text className="text-base text-foreground mt-2">{review.feedback}</Text>
              ) : (
                <Text className="text-sm text-muted mt-2">No written feedback.</Text>
              )}
            </>
          ) : (
            <Text className="text-sm text-muted">
              The review could not be loaded here — open the client record to read it.
            </Text>
          )}
          <Pressable
            onPress={() => router.push(`/clients/${response.clientId}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-3"
          >
            <Text className="text-base text-primary font-medium">Open the client record →</Text>
          </Pressable>
          {response.serviceRequestId ? (
            <Pressable
              onPress={() => router.push(`/requests/${response.serviceRequestId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-2"
            >
              <Text className="text-base text-primary font-medium">Open the job →</Text>
            </Pressable>
          ) : null}
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Reply draft</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base text-foreground">{response.body}</Text>
          <Text className="text-xs text-muted mt-3">
            Drafts are deterministic and rules-based — never labelled AI. The draft is read-only
            here; decline and re-draft to change the wording.
          </Text>
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Status history</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Status</Text>
          <Text className="text-base text-foreground mt-1">
            {reviewResponseStatusLabel(response.status)}
          </Text>
          {response.approvedAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Approved</Text>
              <Text className="text-base text-foreground mt-1">
                {formatShortDateTime(response.approvedAt)}
                {response.approvedByUserId ? ` · by user #${response.approvedByUserId}` : ""}
              </Text>
            </>
          ) : null}
          {response.sentAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Sent</Text>
              <Text className="text-base text-foreground mt-1">
                {formatShortDateTime(response.sentAt)}
                {response.providerMessageId ? ` · ${response.providerMessageId}` : ""}
              </Text>
            </>
          ) : null}
          {!response.approvedAt && !response.sentAt ? (
            <Text className="text-sm text-muted mt-1">No approval or send has happened yet.</Text>
          ) : null}
        </View>

        {sendResult ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{sendResult}</Text>
          </View>
        ) : null}
        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        {!isAdmin ? (
          <Text className="text-sm text-muted mb-4">
            Only an owner or admin can approve, decline or send review replies.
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
          onPress={handleSend}
          disabled={!canSend || busy}
          style={({ pressed }) => [{ opacity: pressed || !canSend ? 0.5 : 0.7 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {sendMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">
              {response.status === "approved" ? "Send now" : "Send (needs approval first)"}
            </Text>
          )}
        </Pressable>
        {response.status !== "approved" && response.status !== "sent" ? (
          <Text className="text-sm text-muted mb-4">
            Send is only available once the reply is approved. Google Business must also be
            connected — otherwise the send is refused and nothing goes out.
          </Text>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
