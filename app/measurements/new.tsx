/**
 * Phase 9 — measurement entry (route `/measurements/new`).
 *
 * From a job (`?jobId=`) or an estimate (`?estimateId=`): kind
 * (fence / roof / lawn / driveway / other), dimensions, and source
 * (manual / photo). The computed area / quantity is previewed live
 * with the SAME math the server stores (see lib/phase9-utils
 * previewMeasurement, mirroring server/measurements.ts) and shown
 * again from the created row — the screen never invents numbers.
 *
 * Satellite is NOT a source here: the live satellite fetch is not
 * built, and `measurements.satelliteStatus` reports it honestly
 * (not_configured, missing GOOGLE_MAPS_API_KEY) — the screen shows
 * that state instead of a fake map. After creating, "Add to estimate"
 * appends a line item at the computed quantity, priced from an
 * optional price book item (or $0 with a note in the estimate when no
 * item is picked — never an invented price).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  formatMoney,
  measurementKindLabel,
  measurementUnitLabel,
  previewMeasurement,
  useApplyMeasurementToEstimate,
  useCreateMeasurement,
  useSatelliteStatus,
  MEASUREMENT_KINDS,
  type Measurement,
  type MeasurementKind,
  type MeasurementSource,
} from "@/lib/phase9";

function DimField({
  label,
  value,
  onChangeText,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
}) {
  const colors = useColors();
  return (
    <View className="mb-3 flex-1">
      <Text className="text-sm font-medium text-foreground mb-2">{label}</Text>
      <TextInput
        className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType="decimal-pad"
      />
    </View>
  );
}

export default function NewMeasurementScreen() {
  const router = useRouter();
  const colors = useColors();
  const { jobId, estimateId } = useLocalSearchParams<{ jobId?: string; estimateId?: string }>();
  const serviceRequestId = jobId ? parseInt(jobId, 10) : undefined;
  const estimateIdNum = estimateId ? parseInt(estimateId, 10) : undefined;

  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<MeasurementKind>("fence");
  const [lengthFt, setLengthFt] = useState("");
  const [widthFt, setWidthFt] = useState("");
  const [heightFt, setHeightFt] = useState("");
  const [perimeterFt, setPerimeterFt] = useState("");
  const [slopeFactor, setSlopeFactor] = useState("");
  const [source, setSource] = useState<MeasurementSource>("manual");
  const [photoNote, setPhotoNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Measurement | null>(null);
  const [priceBookItemId, setPriceBookItemId] = useState<number | null>(null);
  const [applied, setApplied] = useState(false);

  const { status: satelliteStatus } = useSatelliteStatus();
  const { data: priceBookItems } = trpc.priceBook.list.useQuery({ activeOnly: true });

  const parse = (text: string): number | undefined => {
    if (text.trim() === "") return undefined;
    const n = parseFloat(text);
    return Number.isNaN(n) ? undefined : n;
  };

  const preview = previewMeasurement(kind, {
    lengthFt: parse(lengthFt),
    widthFt: parse(widthFt),
    heightFt: parse(heightFt),
    perimeterFt: parse(perimeterFt),
    slopeFactor: parse(slopeFactor),
  });

  const createMutation = useCreateMeasurement();
  const applyMutation = useApplyMeasurementToEstimate();

  const handleSave = () => {
    if (!label.trim()) {
      setError("Give the measurement a label (e.g. Back fence).");
      return;
    }
    if (!preview.ok) {
      setError(preview.error);
      return;
    }
    setError(null);
    createMutation.mutate(
      {
        estimateId: estimateIdNum,
        serviceRequestId,
        kind,
        label: label.trim(),
        inputs: {
          ...(parse(lengthFt) !== undefined ? { lengthFt: parse(lengthFt) as number } : {}),
          ...(parse(widthFt) !== undefined ? { widthFt: parse(widthFt) as number } : {}),
          ...(parse(heightFt) !== undefined ? { heightFt: parse(heightFt) as number } : {}),
          ...(parse(perimeterFt) !== undefined ? { perimeterFt: parse(perimeterFt) as number } : {}),
          ...(parse(slopeFactor) !== undefined ? { slopeFactor: parse(slopeFactor) as number } : {}),
        },
        source,
        photoNote: source === "photo" && photoNote.trim() ? photoNote.trim() : null,
      },
      {
        onSuccess: (measurement) => {
          setError(null);
          setCreated(measurement);
          setApplied(false);
        },
        onError: (err) => setError(err.message || "Could not save the measurement."),
      },
    );
  };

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
        <Text className="text-lg font-semibold text-foreground">New Measurement</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          {serviceRequestId !== undefined
            ? `For job #${serviceRequestId}.`
            : estimateIdNum !== undefined
              ? `For estimate #${estimateIdNum}.`
              : "Not linked to a job or estimate yet — link it from the job or estimate screen."}
        </Text>

        <Text className="text-sm font-medium text-foreground mb-2">Label *</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
          value={label}
          onChangeText={setLabel}
          placeholder="e.g. Back fence"
          placeholderTextColor={colors.muted}
        />

        <Text className="text-sm font-medium text-foreground mb-2">Kind *</Text>
        <View className="flex-row flex-wrap mb-4">
          {MEASUREMENT_KINDS.map((k) => {
            const selected = kind === k;
            return (
              <Pressable
                key={k}
                onPress={() => setKind(k)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {measurementKindLabel(k)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View className="flex-row gap-3">
          <DimField label="Length (ft)" value={lengthFt} onChangeText={setLengthFt} placeholder="e.g. 24" />
          <DimField label="Width (ft)" value={widthFt} onChangeText={setWidthFt} placeholder="e.g. 16" />
        </View>
        <View className="flex-row gap-3">
          <DimField label="Height (ft, optional)" value={heightFt} onChangeText={setHeightFt} placeholder="—" />
          <DimField label="Perimeter (ft, optional)" value={perimeterFt} onChangeText={setPerimeterFt} placeholder="—" />
        </View>
        {kind === "roof" ? (
          <DimField
            label="Slope factor (≥ 1, e.g. 1.25)"
            value={slopeFactor}
            onChangeText={setSlopeFactor}
            placeholder="1"
          />
        ) : null}

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Computed (same math as the server)</Text>
          {preview.ok ? (
            <>
              <Text className="text-xl font-bold text-foreground mt-1">
                {preview.computed.computedQuantity} {measurementUnitLabel(preview.computed.unit)}
              </Text>
              {preview.computed.computedAreaSqFt !== null ? (
                <Text className="text-sm text-muted mt-1">
                  Area: {preview.computed.computedAreaSqFt} sq ft
                </Text>
              ) : null}
            </>
          ) : (
            <Text className="text-sm text-warning mt-1">{preview.error}</Text>
          )}
        </View>

        <Text className="text-sm font-medium text-foreground mb-2">Source *</Text>
        <View className="flex-row flex-wrap mb-4">
          {(["manual", "photo"] as MeasurementSource[]).map((s) => {
            const selected = source === s;
            return (
              <Pressable
                key={s}
                onPress={() => setSource(s)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {s === "manual" ? "Measured by hand" : "From a photo"}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {source === "photo" ? (
          <>
            <Text className="text-sm font-medium text-foreground mb-2">Photo note</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4 min-h-[80px]"
              value={photoNote}
              onChangeText={setPhotoNote}
              placeholder="What the photo shows and how it was measured"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
          </>
        ) : null}

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm font-semibold text-foreground">Satellite measurement</Text>
          <Text className="text-sm text-muted mt-1">
            {satelliteStatus
              ? satelliteStatus.configured
                ? "Satellite fetch is not built — satellite-source measurements store caller-supplied values only."
                : `Not configured — no satellite data is available (missing: ${satelliteStatus.missingVars.join(", ") || "none listed"}). Satellite fetch is not built.`
              : "Checking satellite status…"}
          </Text>
        </View>

        {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

        {created === null ? (
          <Pressable
            onPress={handleSave}
            disabled={createMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center"
          >
            {createMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Save Measurement</Text>
            )}
          </Pressable>
        ) : (
          <View className="bg-success/10 border border-success/30 rounded-xl p-4">
            <Text className="text-base font-semibold text-foreground">Saved</Text>
            <Text className="text-sm text-foreground mt-1">
              {created.label} — {created.computedQuantity}{" "}
              {measurementUnitLabel(created.unit)}
              {created.computedAreaSqFt !== null ? ` (${created.computedAreaSqFt} sq ft)` : ""}
            </Text>
            {estimateIdNum !== undefined && !applied ? (
              <>
                <Text className="text-sm font-medium text-foreground mt-4 mb-2">
                  Price book item (optional — without one the line is added at $0)
                </Text>
                <View className="flex-row flex-wrap">
                  <Pressable
                    onPress={() => setPriceBookItemId(null)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${priceBookItemId === null ? "bg-primary border-primary" : "bg-surface border-border"}`}
                  >
                    <Text className={`text-sm ${priceBookItemId === null ? "text-white" : "text-foreground"}`}>No item ($0)</Text>
                  </Pressable>
                  {(priceBookItems ?? []).map((item) => {
                    const selected = priceBookItemId === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => setPriceBookItemId(item.id)}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
                      >
                        <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                          {item.name} (${Number(item.unitPrice).toFixed(2)})
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable
                  onPress={() =>
                    applyMutation.mutate(
                      {
                        id: created.id,
                        estimateId: estimateIdNum,
                        ...(priceBookItemId !== null ? { priceBookItemId } : {}),
                      },
                      {
                        onSuccess: (result) => {
                          setApplied(true);
                          Alert.alert(
                            "Added to estimate",
                            result.priceNote ??
                              `Added ${result.measurement.label} to the estimate. New total: ${formatMoney(result.estimate?.total ?? null)}.`,
                            [
                              { text: "Stay", style: "cancel" },
                              {
                                text: "Open estimate",
                                onPress: () =>
                                  router.push(`/estimates/${result.estimate?.id ?? estimateIdNum}` as never),
                              },
                            ],
                          );
                        },
                        onError: (err) =>
                          setError(err.message || "Could not add the measurement to the estimate."),
                      },
                    )
                  }
                  disabled={applyMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-primary rounded-xl py-3 items-center mt-3"
                >
                  {applyMutation.isPending ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text className="text-white font-semibold">Add to estimate #{estimateIdNum}</Text>
                  )}
                </Pressable>
              </>
            ) : null}
            {applied ? (
              <Text className="text-sm text-muted mt-3">Added to the estimate.</Text>
            ) : null}
            <Pressable
              onPress={() => router.back()}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-3"
            >
              <Text className="text-base text-primary font-medium">Done — go back</Text>
            </Pressable>
          </View>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
