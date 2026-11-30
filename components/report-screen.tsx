/**
 * Phase 6 — shared report-screen pieces: date-range controls, CSV export
 * button, and the honest "report API not available yet" state.
 */
import { useState } from "react";
import { View, Text, TextInput, Pressable, ActivityIndicator } from "react-native";

import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { toDateInput, startOfMonth, startOfLastMonth, endOfLastMonth } from "@/lib/phase6";

export interface DateRange {
  from: string;
  to: string;
}

export function defaultRange(): DateRange {
  const now = new Date();
  return { from: toDateInput(startOfMonth(now)), to: toDateInput(now) };
}

export function lastMonthRange(): DateRange {
  const now = new Date();
  return { from: toDateInput(startOfLastMonth(now)), to: toDateInput(endOfLastMonth(now)) };
}

export function last90DaysRange(): DateRange {
  const now = new Date();
  const from = new Date(now);
  from.setDate(from.getDate() - 90);
  return { from: toDateInput(from), to: toDateInput(now) };
}

export function yearToDateRange(): DateRange {
  const now = new Date();
  return { from: toDateInput(new Date(now.getFullYear(), 0, 1)), to: toDateInput(now) };
}

const PRESETS: { label: string; range: () => DateRange }[] = [
  { label: "This month", range: defaultRange },
  { label: "Last month", range: lastMonthRange },
  { label: "Last 90 days", range: last90DaysRange },
  { label: "This year", range: yearToDateRange },
];

export function DateRangeControls({
  range,
  onChange,
}: {
  range: DateRange;
  onChange: (range: DateRange) => void;
}) {
  const [preset, setPreset] = useState("This month");
  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-4">
      <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Date Range</Text>
      <View className="flex-row flex-wrap gap-2 mb-3">
        {PRESETS.map((p) => (
          <Pressable
            key={p.label}
            onPress={() => {
              setPreset(p.label);
              onChange(p.range());
            }}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className={`px-3 py-2 rounded-full border ${
              preset === p.label ? "bg-primary border-primary" : "bg-background border-border"
            }`}
          >
            <Text className={`text-sm font-medium ${preset === p.label ? "text-white" : "text-foreground"}`}>
              {p.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Text className="text-xs text-muted mb-1">From (YYYY-MM-DD)</Text>
          <TextInput
            value={range.from}
            onChangeText={(v) => {
              setPreset("");
              onChange({ ...range, from: v });
            }}
            placeholder="YYYY-MM-DD"
            placeholderTextColor="#9CA3AF"
            className="bg-background border border-border rounded-xl px-4 py-3 text-foreground"
          />
        </View>
        <View className="flex-1">
          <Text className="text-xs text-muted mb-1">To (YYYY-MM-DD)</Text>
          <TextInput
            value={range.to}
            onChangeText={(v) => {
              setPreset("");
              onChange({ ...range, to: v });
            }}
            placeholder="YYYY-MM-DD"
            placeholderTextColor="#9CA3AF"
            className="bg-background border border-border rounded-xl px-4 py-3 text-foreground"
          />
        </View>
      </View>
    </View>
  );
}

export function ExportCsvButton({
  onPress,
  disabled,
  exporting,
  label = "Export CSV",
}: {
  onPress: () => void;
  disabled?: boolean;
  exporting?: boolean;
  label?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || exporting}
      style={({ pressed }) => [{ opacity: pressed || disabled || exporting ? 0.7 : 1 }]}
      className="bg-primary rounded-xl py-3 items-center mb-4 flex-row justify-center"
    >
      {exporting ? (
        <ActivityIndicator color="#FFFFFF" />
      ) : (
        <>
          <IconSymbol name="doc.text.fill" size={18} color="#FFFFFF" />
          <Text className="text-white font-semibold ml-2">{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function ReportUnavailable({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View className="bg-surface rounded-xl p-6 border border-border items-center">
      <IconSymbol name="chart.bar.fill" size={48} color={colors.muted} />
      <Text className="text-base text-muted mt-3 text-center">{message}</Text>
    </View>
  );
}

export function ReportFigure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View className="flex-1 bg-surface rounded-xl p-4 border border-border min-w-[140px]">
      <Text className="text-2xl font-bold text-foreground">{value}</Text>
      <Text className="text-sm text-muted mt-1">{label}</Text>
      {sub ? <Text className="text-xs text-muted mt-1">{sub}</Text> : null}
    </View>
  );
}

export function ReportRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between py-3 border-b border-border">
      <Text className="text-base text-foreground">{label}</Text>
      <Text className="text-base font-semibold text-foreground">{value}</Text>
    </View>
  );
}
