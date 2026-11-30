/**
 * Staff instant-quote detail (Phase 9) — route `/instant-quotes/[id]`.
 *
 * Shows the customer's answers (with the flow's question labels) and
 * the indicative range, then the HUMAN REVIEW step: Approve creates a
 * real DRAFT estimate (and a client + portal account when needed) —
 * the created estimate number and the one-time portal password are
 * shown ONCE, in this screen's state only, exactly like the lead
 * convert flow (leaving the screen loses the password by design).
 * Dismiss drops the quote. Convert marks an approved quote converted
 * (only from approved, only when the draft estimate exists).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  formatMoney,
  quoteStatusLabel,
  useConvertInstantQuote,
  useInstantQuoteDetail,
  useReviewInstantQuote,
  type InstantQuoteReviewResult,
} from "@/lib/phase9";

export default function InstantQuoteDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const quoteId = parseInt(id || "0", 10);
  const { detail, isLoading, refetch } = useInstantQuoteDetail(quoteId);

  const [approveResult, setApproveResult] = useState<{
    estimateId: number;
    estimateNumber: string;
    portalPassword: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => {
    void utils.instantQuotes.list.invalidate();
    void utils.instantQuotes.get.invalidate({ id: quoteId });
    void utils.estimates.list.invalidate();
    void refetch();
  };

  const reviewOptions = {
    onSuccess: (result: InstantQuoteReviewResult) => {
      setError(null);
      if ("estimateNumber" in result) {
        setApproveResult({
          estimateId: result.estimateId,
          estimateNumber: result.estimateNumber,
          portalPassword: result.portalPassword,
        });
      }
      invalidate();
    },
    onError: (err: { message: string }) => setError(err.message || "Could not review the quote."),
  };
  const convertOptions = {
    onSuccess: () => {
      setError(null);
      invalidate();
      Alert.alert("Converted", "The instant quote is marked converted.");
    },
    onError: (err: { message: string }) => setError(err.message || "Could not convert the quote."),
  };

  const reviewMutation = useReviewInstantQuote();
  const convertMutation = useConvertInstantQuote();

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!detail) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Instant quote not found.</Text>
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

  const { quote, flow } = detail;
  const answers = (quote.answers ?? {}) as Record<string, unknown>;
  const pricingNotes = Array.isArray(answers["_pricingNotes"])
    ? (answers["_pricingNotes"] as unknown[]).map(String)
    : [];
  const questions = flow?.questions ?? [];
  const low = Number(quote.indicativeLow);
  const high = Number(quote.indicativeHigh);
  const canReview = isAdmin && quote.status === "pending_review";
  const canConvert = isAdmin && quote.status === "approved" && quote.estimateId !== null;

  const confirm = (title: string, message: string, onOk: () => void) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm", onPress: onOk },
    ]);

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
        <Text className="text-lg font-semibold text-foreground">Instant Quote #{quote.id}</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-start justify-between mb-1">
          <View className="flex-1 mr-3">
            <Text className="text-xl font-bold text-foreground">{quote.customerName}</Text>
            <Text className="text-base text-muted mt-1">{quote.customerEmail}</Text>
            {quote.customerPhone ? (
              <Text className="text-base text-muted mt-1">{quote.customerPhone}</Text>
            ) : null}
            <Text className="text-sm text-muted mt-1">
              {flow?.name ?? "Unknown flow"}
              {quote.createdAt ? ` · ${new Date(quote.createdAt).toLocaleString()}` : ""}
            </Text>
          </View>
          <View style={{ backgroundColor: colors.primary + "20" }} className="px-3 py-1 rounded-full">
            <Text style={{ color: colors.primary }} className="text-xs font-medium">
              {quoteStatusLabel(quote.status)}
            </Text>
          </View>
        </View>

        <View className="bg-surface rounded-xl p-4 border border-border mt-4">
          <Text className="text-sm text-muted">Indicative range</Text>
          <Text className="text-xl font-bold text-foreground mt-1">
            {low === high ? formatMoney(low) : `${formatMoney(low)} – ${formatMoney(high)}`}
          </Text>
          <Text className="text-sm text-muted mt-1">
            Indicative only — priced from the flow&apos;s rules at submission time. Staff confirm
            the final price before anything is sent.
          </Text>
        </View>

        <Text className="text-base font-semibold text-foreground mt-5 mb-2">Answers</Text>
        <View className="bg-surface rounded-xl p-4 border border-border">
          {questions.length === 0 ? (
            <Text className="text-sm text-muted">No questions on this flow.</Text>
          ) : (
            questions.map((question) => {
              const value = answers[question.key];
              if (value === undefined || value === null || value === "") return null;
              const label =
                question.type === "choice" && typeof value === "string"
                  ? (question.options?.find((o) => o.value === value)?.label ?? value)
                  : String(value);
              return (
                <View key={question.key} className="py-2 border-b border-border last:border-b-0">
                  <Text className="text-sm text-muted">{question.label}</Text>
                  <Text className="text-base text-foreground mt-1">{label}</Text>
                </View>
              );
            })
          )}
          {pricingNotes.length > 0 ? (
            <Text className="text-xs text-warning mt-3">
              Pricing notes: {pricingNotes.join("; ")}
            </Text>
          ) : null}
        </View>

        {quote.estimateId ? (
          <Pressable
            onPress={() => router.push(`/estimates/${quote.estimateId}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-success/10 border border-success/30 rounded-xl px-4 py-3 mt-4 flex-row items-center justify-between"
          >
            <Text className="font-medium" style={{ color: colors.success }}>
              Draft estimate #{quote.estimateId}
            </Text>
            <IconSymbol name="chevron.right" size={20} color={colors.success} />
          </Pressable>
        ) : null}

        {quote.leadId ? (
          <Pressable
            onPress={() => router.push(`/leads/${quote.leadId}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4"
          >
            <Text className="text-base text-primary font-medium">Open the lead →</Text>
          </Pressable>
        ) : null}

        {approveResult ? (
          <View className="bg-success/10 border border-success/30 rounded-xl p-4 mt-4">
            <View className="flex-row items-center mb-2">
              <IconSymbol name="checkmark.circle.fill" size={20} color={colors.success} />
              <Text className="text-base font-semibold text-foreground ml-2">Approved</Text>
            </View>
            <Text className="text-base text-foreground">
              Draft estimate {approveResult.estimateNumber} created.
            </Text>
            {approveResult.portalPassword ? (
              <View className="bg-background border border-border rounded-xl p-3 mt-3">
                <Text className="text-sm text-muted">
                  One-time portal password — share it with the customer now. It will not be shown
                  again and is not stored in the app.
                </Text>
                <Text className="text-lg font-bold text-foreground mt-2" selectable>
                  {approveResult.portalPassword}
                </Text>
              </View>
            ) : (
              <Text className="text-sm text-muted mt-3">
                No new portal password was created — the client already has a portal account, or
                has no email on file.
              </Text>
            )}
            <Pressable
              onPress={() => router.push(`/estimates/${approveResult.estimateId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-3"
            >
              <Text className="text-base text-primary font-medium">Open the draft estimate →</Text>
            </Pressable>
          </View>
        ) : null}

        {error ? <Text className="text-base text-error mt-4">{error}</Text> : null}

        {!isAdmin ? (
          <Text className="text-sm text-muted mt-4">
            Only an owner or admin can approve, dismiss or convert instant quotes.
          </Text>
        ) : null}

        {canReview ? (
          <View className="flex-row gap-2 mt-6">
            <Pressable
              onPress={() =>
                confirm(
                  "Approve quote",
                  "Create a real draft estimate from this quote for the customer? The customer is not notified yet — the draft stays internal until you send it.",
                  () => reviewMutation.mutate({ id: quoteId, action: "approve" }, reviewOptions),
                )
              }
              disabled={reviewMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-primary rounded-xl py-3 items-center"
            >
              <Text className="text-white font-semibold">Approve</Text>
            </Pressable>
            <Pressable
              onPress={() =>
                confirm("Dismiss quote", "Dismiss this instant quote? This cannot be undone.", () =>
                  reviewMutation.mutate({ id: quoteId, action: "dismiss" }, reviewOptions),
                )
              }
              disabled={reviewMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-surface border border-border rounded-xl py-3 items-center"
            >
              <Text className="text-foreground font-semibold">Dismiss</Text>
            </Pressable>
          </View>
        ) : null}

        {canConvert ? (
          <Pressable
            onPress={() =>
              confirm(
                "Convert quote",
                "Mark this approved quote converted? Only do this once the work is booked.",
                () => convertMutation.mutate({ id: quoteId }, convertOptions),
              )
            }
            disabled={convertMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary rounded-xl py-3 items-center mt-4"
          >
            <Text className="text-white font-semibold">Convert</Text>
          </Pressable>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
