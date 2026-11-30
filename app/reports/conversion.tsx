/**
 * Phase 6 — Report: quote (estimate) conversion rate.
 * `reports.quoteConversion`: estimates created in the period; conversion
 * rate = (approved + converted) / sent, null when nothing was sent. An
 * approved estimate counts as converted business even before the job is
 * created. CSV comes from `reports.quoteConversionCsv`.
 *
 * Reached from More → Reports → Quote Conversion.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";
import { toNumber, isNotImplementedError } from "@/lib/phase6";
import {
  DateRangeControls,
  ExportCsvButton,
  ReportUnavailable,
  ReportFigure,
  ReportRow,
  defaultRange,
} from "@/components/report-screen";

export default function ConversionReportScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [range, setRange] = useState(defaultRange);
  const [exporting, setExporting] = useState(false);

  const input = { startDate: range.from, endDate: range.to };
  const { data, isLoading, isError, error } = trpc.reports.quoteConversion.useQuery(input);

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const result = await utils.reports.quoteConversionCsv.fetch(input);
      const saved = await saveTextFile(result.csv, `quote-conversion-${range.from}-to-${range.to}.csv`);
      Alert.alert("Exported", `Quote conversion report saved to ${saved.location}.`);
    } catch (e) {
      Alert.alert("Export failed", e instanceof Error ? e.message : "Could not save the file.");
    } finally {
      setExporting(false);
    }
  };

  const rate = data?.conversionRate ?? null;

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
        <Text className="text-lg font-semibold text-foreground ml-2">Quote Conversion</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <DateRangeControls range={range} onChange={setRange} />
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : isError ? (
          <ReportUnavailable
            message={
              isNotImplementedError(error)
                ? "The quote conversion report is not available yet — the reports API is still being built."
                : `Could not load the report: ${error?.message ?? "unknown error"}`
            }
          />
        ) : data ? (
          <>
            <View className="flex-row flex-wrap gap-3 mb-4">
              <ReportFigure
                label="Conversion rate"
                value={rate === null ? "—" : `${toNumber(rate).toFixed(1)}%`}
                sub={`${data.approved + data.converted} of ${data.sent} sent became business`}
              />
              <ReportFigure label="Quotes created" value={String(data.created)} />
              <ReportFigure label="Sent" value={String(data.sent)} />
            </View>
            <ExportCsvButton onPress={handleExport} exporting={exporting} />
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">Funnel</Text>
              <ReportRow label="Created" value={String(data.created)} />
              <ReportRow label="Sent" value={String(data.sent)} />
              <ReportRow label="Approved" value={String(data.approved)} />
              <ReportRow label="Converted to jobs" value={String(data.converted)} />
              <ReportRow label="Declined" value={String(data.declined)} />
              <ReportRow label="Expired" value={String(data.expired)} />
            </View>
            <Text className="text-sm text-muted mb-4">
              Conversion = (approved + converted) ÷ sent. Approved quotes count as converted business even
              before the job is created.
            </Text>
          </>
        ) : null}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
