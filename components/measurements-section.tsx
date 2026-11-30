/**
 * Phase 9 — measurements list for a job or an estimate.
 *
 * Shows the server's computed values (area / quantity + unit) exactly
 * as stored — the screen never recomputes them. "Add measurement"
 * opens the entry screen; when `estimateId` is given, each row also
 * offers "Add to estimate" (a human action: it appends a line item at
 * the measurement's computed quantity, priced from the chosen price
 * book item — or $0 with a note in the estimate when no item is
 * picked, never an invented price).
 */
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  formatMoney,
  measurementKindLabel,
  measurementUnitLabel,
  useApplyMeasurementToEstimate,
  useMeasurements,
  type Measurement,
  type MeasurementKind,
} from "@/lib/phase9";

export function MeasurementsSection({
  estimateId,
  serviceRequestId,
}: {
  estimateId?: number;
  serviceRequestId?: number;
}) {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [error, setError] = useState<string | null>(null);

  const { measurements, featureEnabled, isLoading, refetch } = useMeasurements({
    estimateId,
    serviceRequestId,
  });

  const applyMutation = useApplyMeasurementToEstimate();

  if (!featureEnabled) {
    return (
      <View className="mt-5">
        <Text className="text-base font-semibold text-foreground mb-2">Measurements</Text>
        <View className="bg-surface rounded-xl p-4 border border-border">
          <Text className="text-sm text-muted">
            Measurements are disabled for this business. An admin can re-enable them in feature
            flags.
          </Text>
        </View>
      </View>
    );
  }

  const handleAddToEstimate = (measurement: Measurement) => {
    if (estimateId === undefined) return;
    Alert.alert(
      "Add to estimate?",
      `"${measurement.label}" will be added as a line item (${measurement.computedQuantity} ${measurementUnitLabel(measurement.unit)}) at $0 until a price is set — the estimate's internal notes will say so. Pick a price book item on the measurement screen to price it instead.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Add at $0",
          onPress: () =>
            applyMutation.mutate(
              { id: measurement.id, estimateId },
              {
                onSuccess: (result) => {
                  void utils.estimates.get.invalidate({ id: result.estimate?.id ?? 0 });
                  void utils.estimates.list.invalidate();
                  Alert.alert(
                    "Added to estimate",
                    result.priceNote ??
                      `Added ${result.measurement.label} to the estimate. New total: ${formatMoney(result.estimate?.total ?? null)}.`,
                  );
                },
                onError: (err) => setError(err.message || "Could not add the measurement to the estimate."),
              },
            ),
        },
      ],
    );
  };

  const newHref =
    estimateId !== undefined
      ? `/measurements/new?estimateId=${estimateId}`
      : serviceRequestId !== undefined
        ? `/measurements/new?jobId=${serviceRequestId}`
        : "/measurements/new";

  return (
    <View className="mt-5">
      <View className="flex-row items-center justify-between mb-2">
        <Text className="text-base font-semibold text-foreground">Measurements</Text>
        <Pressable
          onPress={() => router.push(newHref as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        >
          <Text className="text-sm text-primary font-medium">+ Add measurement</Text>
        </Pressable>
      </View>
      <View className="bg-surface rounded-xl p-4 border border-border">
        {isLoading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : measurements.length === 0 ? (
          <Text className="text-sm text-muted">
            No measurements yet. Add one to size a fence, roof, lawn or driveway from the job or
            estimate.
          </Text>
        ) : (
          measurements.map((measurement) => (
            <View
              key={measurement.id}
              className="border-t border-border pt-3 mt-3 first:border-t-0 first:mt-0 first:pt-0"
            >
              <View className="flex-row justify-between">
                <Text className="text-sm font-medium text-foreground flex-1 mr-2">
                  {measurement.label}
                </Text>
                <Text className="text-sm text-foreground font-medium">
                  {measurement.computedQuantity} {measurementUnitLabel(measurement.unit)}
                </Text>
              </View>
              <Text className="text-xs text-muted mt-1">
                {measurementKindLabel(measurement.kind as MeasurementKind)}
                {measurement.computedAreaSqFt !== null
                  ? ` · ${measurement.computedAreaSqFt} sq ft`
                  : ""}
                {` · ${measurement.source}`}
              </Text>
              {estimateId !== undefined && (
                <Pressable
                  onPress={() => handleAddToEstimate(measurement)}
                  disabled={applyMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-2 self-start"
                >
                  <Text className="text-sm text-primary font-medium">Add to estimate</Text>
                </Pressable>
              )}
            </View>
          ))
        )}
        {error ? <Text className="text-sm text-error mt-3">{error}</Text> : null}
        <Pressable
          onPress={() => void refetch()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-3 self-start"
        >
          <Text className="text-sm text-muted">Refresh</Text>
        </Pressable>
      </View>
    </View>
  );
}
