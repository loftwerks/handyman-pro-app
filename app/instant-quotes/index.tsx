/**
 * Staff instant-quote review (Phase 9) — route `/instant-quotes`.
 *
 * Lists quotes with their indicative range and review status
 * (pending first). Tapping one opens the detail screen, where an
 * admin approves (creates a real draft estimate) or dismisses it.
 * Flow management lives at `/instant-quotes/flows` (admin only).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  formatMoney,
  quoteStatusLabel,
  useInstantQuotes,
  type InstantQuoteStatus,
} from "@/lib/phase9";

const FILTERS: ("all" | InstantQuoteStatus)[] = [
  "all",
  "pending_review",
  "approved",
  "converted",
  "dismissed",
];

export default function InstantQuotesScreen() {
  const router = useRouter();
  const colors = useColors();
  const { role } = useMe();
  const [filter, setFilter] = useState<"all" | InstantQuoteStatus>("pending_review");

  const { quotes, featureEnabled, isLoading, isError, error } = useInstantQuotes(
    filter === "all" ? undefined : filter,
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
        <Text className="text-lg font-semibold text-foreground">Instant Quotes</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!featureEnabled ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              Instant quotes are disabled for this business. An admin can re-enable them in
              feature flags.
            </Text>
          </View>
        ) : null}

        {isBusinessAdmin(role) ? (
          <Pressable
            onPress={() => router.push("/instant-quotes/flows" as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-4"
          >
            <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
              <IconSymbol name="doc.text.fill" size={20} color={colors.primary} />
            </View>
            <View className="flex-1">
              <Text className="text-base font-medium text-foreground">Quote flows</Text>
              <Text className="text-sm text-muted">Manage the questionnaires customers answer</Text>
            </View>
            <IconSymbol name="chevron.right" size={20} color={colors.muted} />
          </Pressable>
        ) : null}

        <View className="flex-row flex-wrap mb-4">
          {FILTERS.map((status) => {
            const selected = filter === status;
            return (
              <Pressable
                key={status}
                onPress={() => setFilter(status)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {status === "all" ? "All" : quoteStatusLabel(status)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load instant quotes."}
          </Text>
        ) : quotes.length === 0 ? (
          <Text className="text-base text-muted">
            No {filter === "all" ? "" : quoteStatusLabel(filter).toLowerCase() + " "}instant quotes.
            New public submissions appear here for review.
          </Text>
        ) : (
          quotes.map((quote) => {
            const low = Number(quote.indicativeLow);
            const high = Number(quote.indicativeHigh);
            return (
              <Pressable
                key={quote.id}
                onPress={() => router.push(`/instant-quotes/${quote.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface rounded-xl p-4 border border-border mb-3"
              >
                <View className="flex-row justify-between">
                  <Text className="text-base font-semibold text-foreground flex-1 mr-2">
                    {quote.customerName}
                  </Text>
                  <Text className="text-base font-medium text-foreground">
                    {low === high ? formatMoney(low) : `${formatMoney(low)} – ${formatMoney(high)}`}
                  </Text>
                </View>
                <Text className="text-sm text-muted mt-1">
                  {quote.customerEmail}
                  {quote.customerPhone ? ` · ${quote.customerPhone}` : ""}
                </Text>
                <View className="flex-row items-center justify-between mt-2">
                  <Text className="text-sm text-muted">
                    {quoteStatusLabel(quote.status)}
                    {quote.estimateId ? ` · estimate #${quote.estimateId}` : ""}
                  </Text>
                  <Text className="text-xs text-muted">
                    {quote.createdAt ? new Date(quote.createdAt).toLocaleDateString() : ""}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
