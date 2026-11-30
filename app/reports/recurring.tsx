/**
 * Phase 6 — Report: recurring-service revenue.
 * `reports.recurringRevenue`: revenue actually collected in the period
 * from jobs that originated as recurring-service instances (paid
 * invoices on those jobs), plus the active recurring book and its
 * monthly equivalent. A recurring job with no invoice yet contributes
 * nothing to `revenue` — the figure is collected money, not expected
 * money. CSV comes from `reports.recurringRevenueCsv`.
 *
 * Reached from More → Reports → Recurring Revenue.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";
import { formatMoney, isNotImplementedError } from "@/lib/phase6";
import {
  DateRangeControls,
  ExportCsvButton,
  ReportUnavailable,
  ReportFigure,
  ReportRow,
  defaultRange,
} from "@/components/report-screen";

export default function RecurringReportScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [range, setRange] = useState(defaultRange);
  const [exporting, setExporting] = useState(false);

  const input = { startDate: range.from, endDate: range.to };
  const { data, isLoading, isError, error } = trpc.reports.recurringRevenue.useQuery(input);

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const result = await utils.reports.recurringRevenueCsv.fetch(input);
      const saved = await saveTextFile(result.csv, `recurring-revenue-${range.from}-to-${range.to}.csv`);
      Alert.alert("Exported", `Recurring revenue report saved to ${saved.location}.`);
    } catch (e) {
      Alert.alert("Export failed", e instanceof Error ? e.message : "Could not save the file.");
    } finally {
      setExporting(false);
    }
  };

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
        <Text className="text-lg font-semibold text-foreground ml-2">Recurring Revenue</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <DateRangeControls range={range} onChange={setRange} />
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : isError ? (
          <ReportUnavailable
            message={
              isNotImplementedError(error)
                ? "The recurring revenue report is not available yet — the reports API is still being built."
                : `Could not load the report: ${error?.message ?? "unknown error"}`
            }
          />
        ) : data ? (
          <>
            <View className="flex-row flex-wrap gap-3 mb-4">
              <ReportFigure
                label="Monthly recurring revenue"
                value={formatMoney(data.estimatedMonthlyRecurringRevenue)}
                sub={`${data.activeServices.length} active plans`}
              />
              <ReportFigure
                label="Collected in period"
                value={formatMoney(data.revenue)}
                sub={`${data.invoiceCount} paid invoices from recurring jobs`}
              />
            </View>
            <ExportCsvButton onPress={handleExport} exporting={exporting} />
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">Active Recurring Services</Text>
              {data.activeServices.length === 0 ? (
                <Text className="text-sm text-muted">No active recurring services.</Text>
              ) : (
                data.activeServices.map((s) => (
                  <ReportRow
                    key={s.id}
                    label={`${s.title} (${s.frequency})`}
                    value={formatMoney(s.estimatedCost)}
                  />
                ))
              )}
            </View>
          </>
        ) : null}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
