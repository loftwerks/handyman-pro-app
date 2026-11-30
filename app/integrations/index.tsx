/**
 * Integrations settings (Phase 7) — admin only.
 *
 * One card per integration with its REAL status from
 * integrations.status (never a fake connected badge — see
 * lib/phase7.ts for the "configured is not connected" rule), what it
 * does, what is needed to connect it (secrets live in server env,
 * never entered here), sync state where applicable (last QuickBooks
 * sync, last error, last successful probe), and a Test Connection
 * button wired to the backend probe.
 *
 * While the integrations router has not landed on the running server
 * the cards show "status unavailable" — the screen never claims a
 * status it cannot check.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useState } from "react";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  INTEGRATIONS,
  integrationEntry,
  useIntegrationStatus,
  useTestConnection,
  type IntegrationId,
  type TestConnectionResult,
} from "@/lib/phase7";
import { IntegrationStatusBadge } from "@/components/integration-status-badge";

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export default function IntegrationsScreen() {
  const router = useRouter();
  const colors = useColors();
  const me = trpc.auth.me.useQuery();
  const { entries, routerAvailable, isLoading, refetch } = useIntegrationStatus();
  const testMutation = useTestConnection();
  const [testResults, setTestResults] = useState<Record<string, TestConnectionResult>>({});

  const isAdmin = me.data?.role === "admin";

  const handleTest = (integration: IntegrationId) => {
    testMutation.mutate(
      { integration },
      {
        onSuccess: (result) => {
          setTestResults((prev) => ({ ...prev, [integration]: result }));
          void refetch();
        },
        onError: (error) => {
          Alert.alert("Test Failed", error.message || "Could not run the connection test.");
        },
      },
    );
  };

  if (me.isLoading || isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!isAdmin) {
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
          <Text className="text-lg font-semibold text-foreground">Integrations</Text>
          <View className="w-10" />
        </View>
        <View className="flex-1 items-center justify-center px-8">
          <IconSymbol name="lock.fill" size={48} color={colors.muted} />
          <Text className="text-lg font-semibold text-foreground mt-4 text-center">
            Admin only
          </Text>
          <Text className="text-sm text-muted mt-2 text-center">
            Integration settings are managed by an admin. Ask an admin to connect
            QuickBooks, Google Calendar, SMS, email or Maps.
          </Text>
        </View>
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
        <Text className="text-lg font-semibold text-foreground">Integrations</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 py-4">
          {!routerAvailable && (
            <View className="bg-warning/10 border border-warning/30 rounded-xl p-4 mb-4">
              <Text className="text-base font-semibold" style={{ color: colors.warning }}>
                Integrations API not available yet
              </Text>
              <Text className="text-sm text-foreground mt-1">
                The integrations router has not landed on the running server, so no
                status can be checked right now. Nothing below is connected — the
                statuses will appear once the backend is deployed. Connection
                details are still listed so you know what each integration needs.
              </Text>
            </View>
          )}

          {INTEGRATIONS.map((meta) => {
            const entry = integrationEntry(entries, meta.id);
            const testResult = testResults[meta.id] ?? null;
            const testing =
              testMutation.isPending && testMutation.variables?.integration === meta.id;
            return (
              <View
                key={meta.id}
                className="bg-surface rounded-xl border border-border p-4 mb-3"
              >
                <View className="flex-row items-start justify-between">
                  <View className="flex-1 mr-3">
                    <Text className="text-base font-semibold text-foreground">{meta.name}</Text>
                    <Text className="text-sm text-muted mt-1">{meta.description}</Text>
                  </View>
                  {entry ? (
                    <IntegrationStatusBadge entry={entry} />
                  ) : (
                    <View
                      style={{ backgroundColor: colors.muted + "20" }}
                      className="px-3 py-1 rounded-full"
                    >
                      <Text style={{ color: colors.muted }} className="text-xs font-medium">
                        {routerAvailable ? "Unknown" : "Unavailable"}
                      </Text>
                    </View>
                  )}
                </View>

                {entry?.detail ? (
                  <Text className="text-sm text-foreground mt-3">{entry.detail}</Text>
                ) : null}
                {entry?.syncTarget ? (
                  <Text className="text-sm text-muted mt-1">
                    Sync target: {entry.syncTarget}
                  </Text>
                ) : null}
                {entry?.lastSyncAt ? (
                  <Text className="text-sm text-muted mt-1">
                    Last sync: {formatDateTime(entry.lastSyncAt)}
                  </Text>
                ) : null}
                {entry?.liveVerifiedAt ? (
                  <Text className="text-sm text-muted mt-1">
                    Last successful probe: {formatDateTime(entry.liveVerifiedAt)}
                  </Text>
                ) : null}
                {entry?.lastError ? (
                  <Text className="text-sm mt-1" style={{ color: colors.error }}>
                    Last error: {entry.lastError}
                  </Text>
                ) : null}

                <Text className="text-sm text-muted mt-3">
                  <Text className="font-semibold text-foreground">To connect: </Text>
                  {meta.neededToConnect}
                </Text>

                {testResult ? (
                  <View
                    className="rounded-xl p-3 mt-3 border"
                    style={{
                      backgroundColor:
                        (testResult.ok ? colors.success : colors.error) + "10",
                      borderColor: (testResult.ok ? colors.success : colors.error) + "30",
                    }}
                  >
                    <Text
                      className="text-sm font-semibold"
                      style={{ color: testResult.ok ? colors.success : colors.error }}
                    >
                      {testResult.ok ? "Connection test passed" : "Connection test failed"}
                      {testResult.checkedAt
                        ? ` — ${formatDateTime(testResult.checkedAt)}`
                        : ""}
                    </Text>
                    {testResult.message ? (
                      <Text className="text-sm text-foreground mt-1">{testResult.message}</Text>
                    ) : null}
                  </View>
                ) : null}

                <Pressable
                  onPress={() => handleTest(meta.id)}
                  disabled={!routerAvailable || testing}
                  style={({ pressed }) => [{ opacity: pressed || !routerAvailable ? 0.5 : 0.7 }]}
                  className="bg-primary/10 py-3 rounded-xl items-center mt-3"
                >
                  {testing ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Text className="text-sm font-semibold text-primary">
                      {routerAvailable ? "Test Connection" : "Test Unavailable"}
                    </Text>
                  )}
                </Pressable>
              </View>
            );
          })}

          <Text className="text-xs text-muted mt-2 px-1">
            API keys, OAuth secrets and tokens live in server environment variables or
            the server database — they are never entered in this app and never shown
            here. Connecting QuickBooks or Google Calendar happens through the
            provider&apos;s own authorisation page once the server is configured.
          </Text>
        </View>
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
