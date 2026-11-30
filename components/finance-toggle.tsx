/**
 * Phase 9 — financing affordance on an estimate or invoice.
 *
 * Financing is a FLAG ONLY: no finance provider is connected
 * (`finance.status` always reports configured:false, provider:'none').
 * The toggle (admin only — `finance.setEligible` is an admin
 * procedure) marks the record finance-eligible; the note underneath
 * always says plainly that no provider is connected, so no offer,
 * terms or numbers are ever shown.
 */
import { useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, View } from "react-native";

import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import { useFinanceStatus, useSetFinanceEligible } from "@/lib/phase9";

export function FinanceToggleSection({
  type,
  id,
  eligible,
}: {
  type: "estimate" | "invoice";
  id: number;
  eligible: boolean;
}) {
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);
  const { status } = useFinanceStatus();
  const [error, setError] = useState<string | null>(null);

  const setEligibleMutation = useSetFinanceEligible();

  const featureEnabled = status?.featureEnabled ?? true;

  return (
    <View className="mt-5">
      <Text className="text-base font-semibold text-foreground mb-2">Financing</Text>
      <View className="bg-surface rounded-xl p-4 border border-border">
        {!featureEnabled ? (
          <Text className="text-sm text-muted">
            Financing is disabled for this business. An admin can re-enable it in feature flags.
          </Text>
        ) : (
          <>
            <View className="flex-row items-center justify-between">
              <Text className="text-sm text-foreground flex-1 mr-3">Finance-eligible</Text>
              {isAdmin ? (
                <Switch
                  value={eligible}
                  onValueChange={(value) =>
                    setEligibleMutation.mutate(
                      { type, id, eligible: value },
                      {
                        onSuccess: () => {
                          setError(null);
                          if (type === "estimate") {
                            void utils.estimates.get.invalidate({ id });
                            void utils.estimates.list.invalidate();
                          } else {
                            void utils.invoices.get.invalidate({ id });
                            void utils.invoices.list.invalidate();
                          }
                        },
                        onError: (err) => setError(err.message || "Could not update the financing flag."),
                      },
                    )
                  }
                  disabled={setEligibleMutation.isPending}
                  trackColor={{ false: colors.muted, true: colors.primary }}
                />
              ) : (
                <Text className="text-sm font-medium text-foreground">
                  {eligible ? "Yes" : "No"}
                </Text>
              )}
            </View>
            {setEligibleMutation.isPending ? (
              <ActivityIndicator size="small" color={colors.primary} className="mt-2" />
            ) : null}
            <Text className="text-sm text-muted mt-2">
              No finance provider is connected — this only marks the {type} as eligible for
              financing. There is no offer, no terms and no monthly figure to show.
            </Text>
            {status && status.missingVars.length > 0 ? (
              <Text className="text-xs text-muted mt-1">
                Missing: {status.missingVars.join(", ")}
              </Text>
            ) : null}
            {!isAdmin ? (
              <Text className="text-xs text-muted mt-2">Only an owner or admin can change this.</Text>
            ) : null}
            {error ? <Text className="text-sm text-error mt-2">{error}</Text> : null}
          </>
        )}
      </View>
    </View>
  );
}
