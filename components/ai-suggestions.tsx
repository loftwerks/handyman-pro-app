/**
 * Phase 9 — "Draft suggestions" section for an estimate.
 *
 * Human review is the point: Generate drafts suggestions from the
 * estimate's title/notes/line items, staff review the pending list,
 * and Apply is always an explicit staff action (it appends the items
 * and the server recomputes totals). Nothing is applied automatically.
 *
 * HONEST LABELLING: suggestions carry `generatedBy` — the deterministic
 * generator returns 'deterministic-rules' and the section labels that
 * "Rule-based suggestions (not AI)", never "AI". Only a real LLM
 * provider (aiAssist.status configured) produces the "AI-generated"
 * label, and the section says so when the provider is not configured.
 */
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";

import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  formatMoney,
  generatedByLabel,
  suggestionStatusLabel,
  useAiAssistStatus,
  useApplySuggestion,
  useDismissSuggestion,
  useDraftSuggestions,
  useGenerateSuggestions,
  type DraftSuggestion,
} from "@/lib/phase9";

export function AiSuggestionsSection({ estimateId }: { estimateId: number }) {
  const colors = useColors();
  const utils = trpc.useUtils();
  const [filter, setFilter] = useState<"pending" | "applied" | "dismissed">("pending");
  const [error, setError] = useState<string | null>(null);

  const { status: aiStatus } = useAiAssistStatus();
  const { suggestions, featureEnabled, isLoading, refetch } = useDraftSuggestions({
    estimateId,
    status: filter,
  });

  const invalidate = () => {
    void utils.aiAssist.list.invalidate();
    void utils.estimates.get.invalidate({ id: estimateId });
    void utils.estimates.list.invalidate();
  };

  const generateMutation = useGenerateSuggestions();
  const applyMutation = useApplySuggestion();
  const dismissMutation = useDismissSuggestion();

  if (!featureEnabled) {
    return (
      <View className="bg-surface rounded-xl p-4 border border-border mt-5">
        <Text className="text-base font-semibold text-foreground">Draft suggestions</Text>
        <Text className="text-sm text-muted mt-1">
          Draft suggestions are disabled for this business. An admin can re-enable them in
          feature flags.
        </Text>
      </View>
    );
  }

  const handleApply = (suggestion: DraftSuggestion) => {
    Alert.alert(
      "Apply suggestion?",
      "This appends the suggested line items to the estimate and recomputes the totals. Review the items first — they were drafted from the estimate notes, not priced by a person.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Apply",
          onPress: () =>
            applyMutation.mutate(
              { id: suggestion.id },
              {
                onSuccess: (result) => {
                  invalidate();
                  Alert.alert(
                    "Applied",
                    `Added ${result.suggestion?.suggestedItems?.length ?? 0} line item(s). New total: ${formatMoney(result.estimate?.total ?? null)}.`,
                  );
                },
                onError: (err) => setError(err.message || "Could not apply the suggestion."),
              },
            ),
        },
      ],
    );
  };

  return (
    <View className="mt-5">
      <Text className="text-base font-semibold text-foreground mb-2">Draft suggestions</Text>
      <View className="bg-surface rounded-xl p-4 border border-border">
        <Text className="text-sm text-muted">
          {aiStatus && !aiStatus.configured
            ? "Suggestions are rule-based (matched against the price book) — no AI provider is configured, so nothing here is AI-generated."
            : "Suggestions are drafted from the estimate's notes and matched against the price book. A person reviews every one before it is applied."}
        </Text>

        <View className="flex-row flex-wrap mt-3">
          {(["pending", "applied", "dismissed"] as const).map((s) => {
            const selected = filter === s;
            return (
              <Pressable
                key={s}
                onPress={() => setFilter(s)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-background border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {suggestionStatusLabel(s)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isLoading ? (
          <ActivityIndicator size="small" color={colors.primary} className="my-3" />
        ) : suggestions.length === 0 ? (
          <Text className="text-sm text-muted my-2">
            No {filter === "pending" ? "pending" : filter} suggestions for this estimate.
          </Text>
        ) : (
          suggestions.map((suggestion) => (
            <View key={suggestion.id} className="border-t border-border pt-3 mt-3 first:border-t-0 first:mt-0 first:pt-0">
              <View className="flex-row items-center justify-between">
                <Text className="text-sm font-medium text-foreground">
                  Suggestion #{suggestion.id}
                </Text>
                <Text className="text-xs text-muted">{generatedByLabel(suggestion.provider)}</Text>
              </View>
              <Text className="text-xs text-muted mt-1">
                {suggestionStatusLabel(suggestion.status)}
                {suggestion.source ? ` · from ${suggestion.source}` : ""}
                {suggestion.createdAt ? ` · ${new Date(suggestion.createdAt).toLocaleDateString()}` : ""}
              </Text>
              {(suggestion.suggestedItems ?? []).map((item, i) => (
                <View key={i} className="flex-row justify-between mt-2">
                  <Text className="text-sm text-foreground flex-1 mr-2">
                    {item.description} × {item.quantity}
                  </Text>
                  <Text className="text-sm text-foreground font-medium">
                    {formatMoney(item.quantity * item.unitPrice)}
                  </Text>
                </View>
              ))}
              {suggestion.status === "pending" && (
                <View className="flex-row gap-2 mt-3">
                  <Pressable
                    onPress={() => handleApply(suggestion)}
                    disabled={applyMutation.isPending}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="flex-1 bg-primary rounded-xl py-2.5 items-center"
                  >
                    <Text className="text-white font-semibold text-sm">Apply to estimate</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      dismissMutation.mutate(
                        { id: suggestion.id },
                        {
                          onSuccess: () => {
                            void refetch();
                          },
                          onError: (err) => setError(err.message || "Could not dismiss the suggestion."),
                        },
                      )
                    }
                    disabled={dismissMutation.isPending}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="flex-1 bg-background border border-border rounded-xl py-2.5 items-center"
                  >
                    <Text className="text-foreground font-semibold text-sm">Dismiss</Text>
                  </Pressable>
                </View>
              )}
            </View>
          ))
        )}

        {error ? <Text className="text-sm text-error mt-3">{error}</Text> : null}

        <Pressable
          onPress={() =>
            generateMutation.mutate(
              { estimateId, source: "notes" },
              {
                onSuccess: (result) => {
                  setError(null);
                  void refetch();
                  if (result.items.length === 0) {
                    Alert.alert("No suggestions", "Nothing in the price book matched this estimate's notes.");
                  }
                },
                onError: (err) => setError(err.message || "Could not generate suggestions."),
              },
            )
          }
          disabled={generateMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary rounded-xl py-3 items-center mt-4"
        >
          {generateMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Draft suggestions from this estimate</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
