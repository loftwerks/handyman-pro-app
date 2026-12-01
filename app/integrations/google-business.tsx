/**
 * Google Business (Phase 10D) — route `/integrations/google-business`.
 *
 * Admin only (the integrations router is admin-only on the backend).
 *
 * Shows the google_business status honestly — not_configured with the
 * exact missing env vars (GOOGLE_BUSINESS_CLIENT_ID,
 * GOOGLE_BUSINESS_CLIENT_SECRET, GOOGLE_BUSINESS_LOCATION_ID),
 * liveVerified false until a real probe succeeds — plus the
 * deterministic listing-check dry run (integrations.googleBusinessListing)
 * rendered as ready/missing items with counts.
 *
 * Nothing here is checked against or posted to a live listing while
 * unconfigured: the dry-run only reports what HandyPro would publish
 * from its own data. There is NO OAuth connect flow in the app — none
 * exists on the backend either; testConnection reports
 * oauth_not_completed until one is built. Secrets live in server env
 * and are never entered or shown here.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useState } from "react";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isNotImplementedError } from "@/lib/phase6-utils";
import {
  integrationEntry,
  toTestConnectionResult,
  useIntegrationStatus,
  useTestConnection,
  type TestConnectionResult,
} from "@/lib/phase7";
import { IntegrationStatusBadge } from "@/components/integration-status-badge";
import {
  googleBusinessStatusLabel,
  listingCheckSummary,
  useGoogleBusinessListing,
} from "@/lib/phase10d";

export default function GoogleBusinessScreen() {
  const router = useRouter();
  const colors = useColors();
  const me = trpc.auth.me.useQuery();
  const { entries, routerAvailable, isLoading, refetch } = useIntegrationStatus();
  const { check, isLoading: checkLoading, isError: checkError, error: checkErr } = useGoogleBusinessListing();
  const testMutation = useTestConnection();
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);

  const isAdmin = me.data?.role === "admin";
  const entry = integrationEntry(entries, "google_business");

  const handleTest = () => {
    testMutation.mutate(
      { integration: "google_business" },
      {
        onSuccess: (result) => {
          setTestResult(toTestConnectionResult(result));
          void refetch();
        },
        onError: (error) => {
          Alert.alert(
            "Test Failed",
            isNotImplementedError(error as { message?: string; data?: { code?: string } | null })
              ? "Integrations API is not available on the running server yet — the backend router has not landed."
              : error.message || "Could not run the connection test.",
          );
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
          <Text className="text-lg font-semibold text-foreground">Google Business</Text>
          <View className="w-10" />
        </View>
        <View className="flex-1 items-center justify-center px-8">
          <IconSymbol name="lock.fill" size={48} color={colors.muted} />
          <Text className="text-lg font-semibold text-foreground mt-4 text-center">Admin only</Text>
          <Text className="text-sm text-muted mt-2 text-center">
            Google Business settings are managed by an admin.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  const statusLabel = entry
    ? googleBusinessStatusLabel({
        configured: entry.configured,
        status: entry.status,
        missingVars: entry.missingEnvVars,
        liveVerifiedAt: entry.liveVerifiedAt,
      })
    : "Status unavailable";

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
        <Text className="text-lg font-semibold text-foreground">Google Business</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Keeps the Google Business listing current and replies to Google reviews. Nothing on this
          screen is checked against or posted to a live listing while Google Business is
          unconfigured — the listing check below is a dry run from HandyPro&apos;s own data.
        </Text>

        {/* Status */}
        <View className="bg-surface rounded-xl border border-border p-4 mb-4">
          <View className="flex-row items-start justify-between">
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-foreground">Connection status</Text>
              <Text className="text-sm text-muted mt-1">
                Replies to Google reviews and listing updates go through this connection.
              </Text>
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
          <Text className="text-base text-foreground mt-3">{statusLabel}</Text>
          {entry?.missingEnvVars && entry.missingEnvVars.length > 0 ? (
            <Text className="text-sm text-muted mt-1">
              Missing in server env: {entry.missingEnvVars.join(", ")}
            </Text>
          ) : null}
          <Text className="text-sm text-muted mt-1">
            Live verified: {entry?.liveVerifiedAt ? `yes — ${new Date(entry.liveVerifiedAt).toLocaleString()}` : "no — no live probe has succeeded"}
          </Text>
          <Text className="text-sm text-muted mt-3">
            To connect: a Google Business Profile connected via OAuth. The client id/secret and
            location id live in server env — never entered here. No OAuth connect flow exists in
            the app yet: until one is built, the connection test reports oauth_not_completed.
          </Text>

          {testResult ? (
            <View
              className="rounded-xl p-3 mt-3 border"
              style={{
                backgroundColor: (testResult.ok ? colors.success : colors.error) + "10",
                borderColor: (testResult.ok ? colors.success : colors.error) + "30",
              }}
            >
              <Text
                className="text-sm font-semibold"
                style={{ color: testResult.ok ? colors.success : colors.error }}
              >
                {testResult.ok ? "Connection test passed" : "Connection test failed"}
              </Text>
              {testResult.message ? (
                <Text className="text-sm text-foreground mt-1">{testResult.message}</Text>
              ) : null}
            </View>
          ) : null}

          <Pressable
            onPress={handleTest}
            disabled={!routerAvailable || testMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed || !routerAvailable ? 0.5 : 0.7 }]}
            className="bg-primary/10 py-3 rounded-xl items-center mt-3"
          >
            {testMutation.isPending ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text className="text-sm font-semibold text-primary">
                {routerAvailable ? "Test Connection" : "Test Unavailable"}
              </Text>
            )}
          </Pressable>
        </View>

        {/* Listing dry-run */}
        <Text className="text-base font-semibold text-foreground mb-2">Listing check (dry run)</Text>
        {checkLoading ? (
          <View className="items-center py-6">
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : checkError ? (
          <Text className="text-base text-error mb-4">
            {checkErr instanceof Error ? checkErr.message : "Could not run the listing check."}
          </Text>
        ) : check ? (
          <View className="bg-surface rounded-xl border border-border p-4 mb-4">
            <Text className="text-base font-semibold text-foreground">
              {listingCheckSummary(check)}
            </Text>
            <Text className="text-sm text-muted mt-1">{check.note}</Text>
            {check.reason === "not_configured" && check.missingVars ? (
              <Text className="text-sm text-muted mt-2">
                Missing in server env: {check.missingVars.join(", ")}
              </Text>
            ) : null}
            {check.items.length > 0 ? (
              <View className="mt-3">
                {check.items.map((item) => (
                  <View key={item.field} className="py-2 border-b border-border">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-base font-medium text-foreground">{item.label}</Text>
                      <View
                        className="px-3 py-1 rounded-full"
                        style={{
                          backgroundColor:
                            (item.status === "ready" ? colors.success : colors.warning) + "20",
                        }}
                      >
                        <Text
                          className="text-xs font-medium"
                          style={{
                            color: item.status === "ready" ? colors.success : colors.warning,
                          }}
                        >
                          {item.status === "ready" ? "Ready" : "Missing"}
                        </Text>
                      </View>
                    </View>
                    {item.value ? (
                      <Text className="text-sm text-foreground mt-1" numberOfLines={2}>
                        {item.value}
                      </Text>
                    ) : null}
                    {item.note ? <Text className="text-sm text-muted mt-1">{item.note}</Text> : null}
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        <Text className="text-xs text-muted px-1 mb-4">
          The listing check is a deterministic dry run: it reports what HandyPro would publish
          (name, address, phone, hours, services, photos) from business settings, service
          categories and real job photos. It does not read the live listing and posts nothing.
        </Text>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
