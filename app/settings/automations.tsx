/**
 * Automations settings (Phase 9) — route `/settings/automations`.
 *
 * Admin only (updateRule / runNow are admin procedures). Lists the
 * five rule types with enabled toggles and delay config, a Run Now
 * button per rule (runs it immediately — the per-day dedupe still
 * applies, so a rule that already acted today reports zero new
 * actions), and the recent runs log with honest statuses: `queued`
 * means logged with no provider send, `sent` only after a real send,
 * `skipped` when a rule deliberately took no action (e.g. win-back
 * with no messaging provider configured).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert, Switch } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  automationRuleDescription,
  automationRuleLabel,
  automationRunStatusLabel,
  useAutomationRules,
  useAutomationRuns,
  useRunAutomationNow,
  useUpdateAutomationRule,
  type AutomationRule,
} from "@/lib/phase9";

function RuleCard({ rule }: { rule: AutomationRule }) {
  const colors = useColors();
  const utils = trpc.useUtils();
  const [delayDraft, setDelayDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const config = (rule.config ?? {}) as { delayDays?: number; windowDays?: number; maxSends?: number };
  const delayDays = config.delayDays ?? 0;

  const invalidate = () => {
    void utils.automations.rules.invalidate();
    void utils.automations.runs.invalidate();
  };

  const updateMutation = useUpdateAutomationRule();
  const runNowMutation = useRunAutomationNow();

  const delayText = delayDraft ?? String(delayDays);

  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-3">
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-3">
          {automationRuleLabel(rule.type)}
        </Text>
        <Switch
          value={rule.enabled}
          onValueChange={(value) =>
            updateMutation.mutate(
              { id: rule.id, enabled: value },
              {
                onSuccess: () => {
                  setError(null);
                  invalidate();
                },
                onError: (err) => setError(err.message || "Could not update the rule."),
              },
            )
          }
          disabled={updateMutation.isPending}
          trackColor={{ false: colors.muted, true: colors.primary }}
        />
      </View>
      <Text className="text-sm text-muted mt-1">{automationRuleDescription(rule.type)}</Text>
      {config.windowDays !== undefined ? (
        <Text className="text-sm text-muted mt-1">Lookback window: {config.windowDays} days.</Text>
      ) : null}
      {rule.lastRunAt ? (
        <Text className="text-xs text-muted mt-1">
          Last run: {new Date(rule.lastRunAt).toLocaleString()}
        </Text>
      ) : null}

      <View className="flex-row items-center mt-3">
        <Text className="text-sm text-foreground mr-2">Delay (days)</Text>
        <TextInput
          className="bg-background border border-border rounded-xl px-3 py-2 text-base text-foreground w-20"
          value={delayText}
          onChangeText={setDelayDraft}
          keyboardType="decimal-pad"
        />
        {delayDraft !== null && delayDraft !== String(delayDays) ? (
          <Pressable
            onPress={() => {
              const n = parseInt(delayDraft, 10);
              if (Number.isNaN(n) || n < 0 || n > 365) {
                setError("Delay must be a whole number of days, 0–365.");
                return;
              }
              updateMutation.mutate(
                { id: rule.id, config: { delayDays: n } },
                {
                  onSuccess: () => {
                    setError(null);
                    setDelayDraft(null);
                    invalidate();
                  },
                  onError: (err) => setError(err.message || "Could not update the rule."),
                },
              );
            }}
            disabled={updateMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary px-4 py-2 rounded-full ml-2"
          >
            <Text className="text-white font-semibold text-sm">Save</Text>
          </Pressable>
        ) : null}
      </View>

      <Pressable
        onPress={() =>
          runNowMutation.mutate(
            { ruleId: rule.id },
            {
              onSuccess: (result) => {
                setError(null);
                invalidate();
                const actions = result.actions;
                Alert.alert(
                  "Rule ran",
                  result.error
                    ? `Rule finished with an error: ${result.error}`
                    : `${actions.sent} sent, ${actions.queued} queued, ${actions.skipped} skipped, ${actions.failed} failed.`,
                );
              },
              onError: (err) => setError(err.message || "Could not run the rule."),
            },
          )
        }
        disabled={runNowMutation.isPending || !rule.enabled}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="bg-background border border-border rounded-xl py-2.5 items-center mt-3"
      >
        {runNowMutation.isPending ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Text className="text-foreground font-semibold text-sm">
            {rule.enabled ? "Run now" : "Disabled — enable to run"}
          </Text>
        )}
      </Pressable>
      {error ? <Text className="text-sm text-error mt-2">{error}</Text> : null}
    </View>
  );
}

export default function AutomationsScreen() {
  const router = useRouter();
  const colors = useColors();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { rules, featureEnabled, isLoading, isError, error } = useAutomationRules();
  const { runs, isLoading: runsLoading } = useAutomationRuns();

  if (!isAdmin) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            Only the business owner or an admin can change automation rules.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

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
        <Text className="text-lg font-semibold text-foreground">Automations</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!featureEnabled ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              Automations are disabled for this business. An admin can re-enable them in feature
              flags.
            </Text>
          </View>
        ) : null}
        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load automation rules."}
          </Text>
        ) : null}

        <Text className="text-sm text-muted mb-3">
          Rules run in the daily scheduler tick. A rule never acts on the same target twice in one
          day.
        </Text>

        {rules.map((rule) => (
          <RuleCard key={rule.id} rule={rule} />
        ))}

        <Text className="text-base font-semibold text-foreground mt-5 mb-2">Recent runs</Text>
        <View className="bg-surface rounded-xl p-4 border border-border">
          {runsLoading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : runs.length === 0 ? (
            <Text className="text-sm text-muted">
              No automation runs yet. Rules log a row every time they act (or deliberately skip).
            </Text>
          ) : (
            runs.slice(0, 20).map((run) => (
              <View key={run.id} className="py-2 border-b border-border last:border-b-0">
                <View className="flex-row justify-between">
                  <Text className="text-sm text-foreground flex-1 mr-2">
                    {run.action} · {run.targetType} #{run.targetId}
                  </Text>
                  <Text className="text-sm font-medium text-foreground">
                    {automationRunStatusLabel(run.status)}
                  </Text>
                </View>
                <Text className="text-xs text-muted mt-1">
                  {run.createdAt ? new Date(run.createdAt).toLocaleString() : ""}
                  {run.detail ? ` — ${run.detail}` : ""}
                </Text>
              </View>
            ))
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
