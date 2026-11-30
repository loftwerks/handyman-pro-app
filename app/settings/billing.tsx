/**
 * Billing & plan (Phase 8) — route `/settings/billing`.
 *
 * From `billing.*` (design §4; contract bridge in lib/phase8.ts until
 * the billing router lands): plans with limits + current plan,
 * subscribe via a Stripe Checkout session (opens in the browser —
 * Stripe Checkout is a web flow), subscription status including trial
 * end / past-due banner + grace deadline, and cancel at period end.
 *
 * Owner/admin only on the backend. Until the billing router lands,
 * the screen honestly says billing is unavailable instead of showing
 * a fake plan or status.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert, Linking } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  businessStatusLabel,
  daysUntil,
  formatLimit,
  isWithinGrace,
  planMeta,
  useBillingPlans,
  useCancelSubscription,
  useCreateCheckoutSession,
  useSubscriptionStatus,
  type PlanId,
} from "@/lib/phase8";

export default function BillingScreen() {
  const router = useRouter();
  const colors = useColors();
  const { checkout } = useLocalSearchParams<{ checkout?: string }>();
  const [notice, setNotice] = useState<string | null>(null);

  const {
    status,
    routerAvailable: statusAvailable,
    forbidden,
    isLoading: statusLoading,
    refetch: refetchStatus,
  } = useSubscriptionStatus();
  const {
    plans,
    routerAvailable: plansAvailable,
    isLoading: plansLoading,
    refetch: refetchPlans,
  } = useBillingPlans();
  const checkoutMutation = useCreateCheckoutSession();
  const cancelMutation = useCancelSubscription();

  const routerAvailable = statusAvailable && plansAvailable;

  useEffect(() => {
    if (checkout === "success") {
      setNotice("Checkout complete — your subscription is being activated. It can take a moment for the payment to confirm.");
      void refetchStatus();
      void refetchPlans();
    } else if (checkout === "cancelled") {
      setNotice("Checkout was cancelled — nothing was charged and your plan did not change.");
    }
  }, [checkout, refetchStatus, refetchPlans]);

  const handleChoosePlan = (planId: PlanId) => {
    if (planId === "trial") return;
    setNotice(null);
    checkoutMutation.mutate(
      { plan: planId },
      {
        onSuccess: async (result) => {
          if (result.url) {
            await Linking.openURL(result.url);
          } else {
            setNotice("Stripe did not return a checkout link. Please try again.");
          }
        },
        onError: (err) => {
          setNotice(err.message || "Could not start checkout. Please try again.");
        },
      },
    );
  };

  const handleCancel = () => {
    Alert.alert(
      "Cancel subscription?",
      "Your plan stays active until the end of the current billing period, then it stops renewing. You can resubscribe any time.",
      [
        { text: "Keep plan", style: "cancel" },
        {
          text: "Cancel at period end",
          style: "destructive",
          onPress: () => {
            cancelMutation.mutate(undefined, {
              onSuccess: () => {
                setNotice("Subscription will end at the current period end.");
                void refetchStatus();
              },
              onError: (err) => setNotice(err.message || "Could not cancel the subscription."),
            });
          },
        },
      ],
    );
  };

  if (statusLoading || plansLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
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
          Billing &amp; Plan
        </Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {notice ? (
          <View className="bg-primary/10 border border-primary/30 rounded-xl p-4 mb-4">
            <Text className="text-base text-foreground">{notice}</Text>
          </View>
        ) : null}

        {!routerAvailable ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground">Billing is not available yet</Text>
            <Text className="text-sm text-muted mt-1">
              The billing service has not been switched on for this server yet. Your
              current plan and trial are unaffected — check back after the next
              update.
            </Text>
          </View>
        ) : forbidden ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground">Admin only</Text>
            <Text className="text-sm text-muted mt-1">
              Only the business owner or an admin can manage billing.
            </Text>
          </View>
        ) : (
          <>
            {/* Current status */}
            {status ? (
              <View className="bg-surface rounded-xl p-4 border border-border mb-4">
                <Text className="text-base font-semibold text-foreground">
                  {planMeta(status.plan)?.name ?? status.plan ?? "No plan"} ·{" "}
                  {businessStatusLabel(status.status)}
                </Text>
                {status.status === "trialing" && status.trialEndsAt ? (
                  <Text className="text-sm text-muted mt-1">
                    {(() => {
                      const days = daysUntil(status.trialEndsAt);
                      return days !== null && days >= 0
                        ? `${days} day${days === 1 ? "" : "s"} left on your trial`
                        : "Trial ended — choose a plan below";
                    })()}
                  </Text>
                ) : null}
                {status.status === "past_due" ? (
                  <Text className="text-base font-medium mt-2" style={{ color: colors.error }}>
                    Payment failed — access continues until{" "}
                    {status.graceEndsAt
                      ? new Date(status.graceEndsAt).toLocaleDateString()
                      : "the end of your grace period"}
                    {status.graceEndsAt && isWithinGrace(status.graceEndsAt)
                      ? " (grace period active)"
                      : ""}
                    . Update your payment method in Stripe Checkout to restore your plan.
                  </Text>
                ) : null}
                {status.cancelAtPeriodEnd ? (
                  <Text className="text-sm text-muted mt-1">
                    Cancels at the end of the current period
                    {status.currentPeriodEnd
                      ? ` (${new Date(status.currentPeriodEnd).toLocaleDateString()})`
                      : ""}
                    .
                  </Text>
                ) : status.currentPeriodEnd ? (
                  <Text className="text-sm text-muted mt-1">
                    Current period ends {new Date(status.currentPeriodEnd).toLocaleDateString()}.
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* Plans */}
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
              Plans
            </Text>
            {plans.length === 0 ? (
              <Text className="text-sm text-muted mb-4">No plans returned by the server.</Text>
            ) : (
              plans.map((plan) => {
                const meta = planMeta(plan.id);
                return (
                  <View key={plan.id} className="bg-surface rounded-xl p-4 border border-border mb-3">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-base font-semibold text-foreground">{plan.name}</Text>
                      <Text className="text-base font-semibold text-foreground">
                        {plan.priceMonthly === null ? "Free trial" : `$${plan.priceMonthly}/mo`}
                      </Text>
                    </View>
                    <Text className="text-sm text-muted mt-1">
                      {formatLimit(plan.technicianLimit)} technicians · {formatLimit(plan.clientLimit)}{" "}
                      clients
                    </Text>
                    {plan.current ? (
                      <View className="mt-3">
                        <Text className="text-sm font-semibold" style={{ color: colors.success }}>
                          Current plan
                        </Text>
                      </View>
                    ) : plan.id === "trial" ? null : (
                      <Pressable
                        onPress={() => handleChoosePlan(plan.id)}
                        disabled={checkoutMutation.isPending}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className="bg-primary py-3 rounded-xl items-center mt-3"
                      >
                        {checkoutMutation.isPending ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text className="text-white font-semibold">
                            Choose {plan.name} — opens Stripe Checkout
                          </Text>
                        )}
                      </Pressable>
                    )}
                  </View>
                );
              })
            )}

            {/* Cancel */}
            {status?.stripeSubscriptionId && !status.cancelAtPeriodEnd ? (
              <Pressable
                onPress={handleCancel}
                disabled={cancelMutation.isPending}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="py-3 rounded-xl items-center border border-error mb-3"
              >
                {cancelMutation.isPending ? (
                  <ActivityIndicator size="small" color={colors.error} />
                ) : (
                  <Text className="font-semibold" style={{ color: colors.error }}>
                    Cancel subscription at period end
                  </Text>
                )}
              </Pressable>
            ) : null}

            <Text className="text-sm text-muted mb-4">
              Payments are processed by Stripe (test mode while HandyPro is in
              development). Card numbers never touch this app.
            </Text>
          </>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
