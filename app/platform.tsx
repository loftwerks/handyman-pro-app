/**
 * Platform console (Phase 8) — route `/platform`.
 *
 * From `platform.*` (design §5; contract bridge in lib/phase8.ts until
 * the platform router lands): business list with COUNTS ONLY — no
 * customer PII (no client names/emails, no job addresses) — business
 * summary, set plan, suspend/reactivate, and the platform audit log.
 *
 * Visible ONLY to `platform_admin` users (businessId null). The More
 * menu hides this entry point from business users entirely, and the
 * backend rejects non-admin callers — this screen shows the honest
 * "admin only" state if it is ever reached by one.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  PLANS,
  businessStatusLabel,
  formatAuditDetails,
  planMeta,
  useMe,
  usePlatformAuditLog,
  usePlatformBusinessSummary,
  usePlatformBusinesses,
  usePlatformReactivateBusiness,
  usePlatformSetPlan,
  usePlatformSuspendBusiness,
  type PlanId,
  type PlatformBusinessInfo,
} from "@/lib/phase8";

function BusinessDetail({ business }: { business: PlatformBusinessInfo }) {
  const colors = useColors();
  const { business: summary, isLoading, refetch } = usePlatformBusinessSummary(business.id);
  const setPlanMutation = usePlatformSetPlan();
  const suspendMutation = usePlatformSuspendBusiness();
  const reactivateMutation = usePlatformReactivateBusiness();
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const detail = summary ?? business;
  const busy = setPlanMutation.isPending || suspendMutation.isPending || reactivateMutation.isPending;

  const handleSetPlan = (plan: PlanId) => {
    setActionError(null);
    setActionNotice(null);
    setPlanMutation.mutate(
      { businessId: business.id, plan },
      {
        onSuccess: () => {
          setActionNotice(`Plan set to ${planMeta(plan)?.name ?? plan}.`);
          void refetch();
        },
        onError: (err) => setActionError(err.message || "Could not set the plan."),
      },
    );
  };

  const handleSuspend = () => {
    Alert.alert(
      "Suspend business?",
      `${detail.name} will lose access until reactivated. This does not delete any data.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Suspend",
          style: "destructive",
          onPress: () => {
            setActionError(null);
            setActionNotice(null);
            suspendMutation.mutate(
              { businessId: business.id },
              {
                onSuccess: () => {
                  setActionNotice(`${detail.name} suspended.`);
                  void refetch();
                },
                onError: (err) => setActionError(err.message || "Could not suspend the business."),
              },
            );
          },
        },
      ],
    );
  };

  const handleReactivate = () => {
    setActionError(null);
    setActionNotice(null);
    reactivateMutation.mutate(
      { businessId: business.id },
      {
        onSuccess: () => {
          setActionNotice(`${detail.name} reactivated.`);
          void refetch();
        },
        onError: (err) => setActionError(err.message || "Could not reactivate the business."),
      },
    );
  };

  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-4">
      <Text className="text-base font-semibold text-foreground">{detail.name}</Text>
      <Text className="text-sm text-muted mt-1">
        {detail.slug} · {planMeta(detail.plan)?.name ?? detail.plan ?? "No plan"} ·{" "}
        {businessStatusLabel(detail.status)}
      </Text>
      {isLoading ? (
        <ActivityIndicator size="small" color={colors.primary} className="mt-2" />
      ) : (
        <Text className="text-sm text-muted mt-1">
          {detail.userCount ?? "?"} users · {detail.clientCount ?? "?"} clients ·{" "}
          {detail.jobCount ?? "?"} jobs
          {detail.trialEndsAt
            ? ` · trial ends ${new Date(detail.trialEndsAt).toLocaleDateString()}`
            : ""}
        </Text>
      )}
      <Text className="text-xs text-muted mt-1">
        Counts only — no customer names, emails or job addresses are shown here.
      </Text>

      {actionError ? <Text className="text-base text-error mt-2">{actionError}</Text> : null}
      {actionNotice ? <Text className="text-base mt-2" style={{ color: colors.success }}>{actionNotice}</Text> : null}

      <Text className="text-sm font-semibold text-muted uppercase tracking-wide mt-3 mb-2">
        Set plan
      </Text>
      <View className="flex-row flex-wrap">
        {PLANS.filter((p) => p.id !== "trial").map((plan) => {
          const selected = detail.plan === plan.id;
          return (
            <Pressable
              key={plan.id}
              onPress={() => handleSetPlan(plan.id)}
              disabled={busy}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                selected ? "bg-primary border-primary" : "bg-surface border-border"
              }`}
            >
              <Text className={`text-sm ${selected ? "text-white font-medium" : "text-foreground"}`}>
                {plan.name} ${plan.priceMonthly}/mo
              </Text>
            </Pressable>
          );
        })}
      </View>

      {detail.status === "suspended" ? (
        <Pressable
          onPress={handleReactivate}
          disabled={busy}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-3 rounded-xl items-center mt-2"
        >
          <Text className="text-white font-semibold">Reactivate business</Text>
        </Pressable>
      ) : (
        <Pressable
          onPress={handleSuspend}
          disabled={busy}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="py-3 rounded-xl items-center border border-error mt-2"
        >
          <Text className="font-semibold" style={{ color: colors.error }}>
            Suspend business
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export default function PlatformConsoleScreen() {
  const router = useRouter();
  const colors = useColors();
  const { isPlatformAdmin, isLoading: meLoading } = useMe();
  const { businesses, routerAvailable, forbidden, isLoading, error, refetch } = usePlatformBusinesses();
  const { entries: auditEntries, isLoading: auditLoading } = usePlatformAuditLog(50);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  if (meLoading || isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!isPlatformAdmin) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Platform admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            This console is only for HandyPro platform administrators. Business users
            never see it.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground flex-1 text-center pr-10">
          Platform Console
        </Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!routerAvailable ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground">Platform service not available yet</Text>
            <Text className="text-sm text-muted mt-1">
              The platform router has not been switched on for this server yet.
              {forbidden ? " (Your account was also refused access — check the platform_admin role.)" : ""}
            </Text>
          </View>
        ) : error ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load businesses."}
          </Text>
        ) : (
          <>
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
              Businesses ({businesses.length})
            </Text>
            {businesses.map((business) => {
              const selected = selectedId === business.id;
              return (
                <View key={business.id} className="mb-3">
                  <Pressable
                    onPress={() => setSelectedId(selected ? null : business.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="bg-surface rounded-xl p-4 border border-border"
                  >
                    <View className="flex-row items-center justify-between">
                      <View className="flex-1">
                        <Text className="text-base font-semibold text-foreground">{business.name}</Text>
                        <Text className="text-sm text-muted mt-1">
                          {planMeta(business.plan)?.name ?? business.plan ?? "No plan"} ·{" "}
                          {businessStatusLabel(business.status)}
                        </Text>
                        <Text className="text-sm text-muted">
                          {business.userCount ?? "?"} users · {business.clientCount ?? "?"} clients ·{" "}
                          {business.jobCount ?? "?"} jobs
                        </Text>
                      </View>
                      <IconSymbol
                        name={selected ? "chevron.up" : "chevron.down"}
                        size={20}
                        color={colors.muted}
                      />
                    </View>
                  </Pressable>
                  {selected ? <BusinessDetail business={business} /> : null}
                </View>
              );
            })}

            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-4">
              Platform audit log
            </Text>
            {auditLoading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : auditEntries.length === 0 ? (
              <Text className="text-sm text-muted mb-4">No platform events yet.</Text>
            ) : (
              auditEntries.map((entry) => (
                <View key={entry.id} className="bg-surface rounded-xl p-3 border border-border mb-2">
                  <Text className="text-sm font-medium text-foreground">{entry.action}</Text>
                  {formatAuditDetails(entry.details) ? (
                    <Text className="text-sm text-muted mt-1">{formatAuditDetails(entry.details)}</Text>
                  ) : null}
                  <Text className="text-xs text-muted mt-1">
                    {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}
                  </Text>
                </View>
              ))
            )}
          </>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
