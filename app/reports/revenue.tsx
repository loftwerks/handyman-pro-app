/**
 * Phase 6 — Report: revenue by period with prior-period comparison.
 * `reports.revenueByPeriod` compares against the equal-length period
 * immediately before the selected range (see previousPeriod in
 * lib/phase6-utils.ts). CSV comes from the sibling server procedure
 * `reports.revenueByPeriodCsv`.
 *
 * Reached from More → Reports → Revenue.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";
import { formatMoney, toNumber, previousPeriod, isNotImplementedError } from "@/lib/phase6";
import {
  DateRangeControls,
  ExportCsvButton,
  ReportUnavailable,
  ReportFigure,
  ReportRow,
  defaultRange,
} from "@/components/report-screen";

export default function RevenueReportScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [range, setRange] = useState(defaultRange);
  const [exporting, setExporting] = useState(false);

  const compare = previousPeriod(range.from, range.to);
  const input = {
    startDate: range.from,
    endDate: range.to,
    compareStartDate: compare.startDate,
    compareEndDate: compare.endDate,
  };

  const { data, isLoading, isError, error } = trpc.reports.revenueByPeriod.useQuery(input);

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const result = await utils.reports.revenueByPeriodCsv.fetch(input);
      const saved = await saveTextFile(result.csv, `revenue-report-${range.from}-to-${range.to}.csv`);
      Alert.alert("Exported", `Revenue report saved to ${saved.location}.`);
    } catch (e) {
      Alert.alert("Export failed", e instanceof Error ? e.message : "Could not save the file.");
    } finally {
      setExporting(false);
    }
  };

  const comparison = data?.comparison ?? null;
  const change = comparison ? comparison.deltaPercent : null;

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
        <Text className="text-lg font-semibold text-foreground ml-2">Revenue by Period</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <DateRangeControls range={range} onChange={setRange} />

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : isError ? (
          <ReportUnavailable
            message={
              isNotImplementedError(error)
                ? "The revenue report is not available yet — the reports API is still being built."
                : `Could not load the report: ${error?.message ?? "unknown error"}`
            }
          />
        ) : data ? (
          <>
            <View className="flex-row flex-wrap gap-3 mb-4">
              <ReportFigure
                label={`Revenue ${data.startDate} → ${data.endDate}`}
                value={formatMoney(data.revenue)}
                sub={`${data.invoiceCount} paid invoices`}
              />
              <ReportFigure
                label="Prior period"
                value={comparison ? formatMoney(comparison.revenue) : "—"}
                sub={comparison ? `${comparison.invoiceCount} paid invoices` : "No comparison"}
              />
              <ReportFigure
                label="Change vs prior"
                value={change === null ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`}
                sub={comparison ? `${toNumber(comparison.delta) >= 0 ? "+" : ""}${formatMoney(comparison.delta)}` : "Nothing to compare against"}
              />
            </View>

            <ExportCsvButton onPress={handleExport} exporting={exporting} />

            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">Period</Text>
              <ReportRow label="Period" value={`${data.startDate} → ${data.endDate}`} />
              <ReportRow label="Revenue (paid invoices)" value={formatMoney(data.revenue)} />
              <ReportRow label="Paid invoices" value={String(data.invoiceCount)} />
              {comparison && (
                <>
                  <ReportRow label="Prior period" value={`${comparison.startDate} → ${comparison.endDate}`} />
                  <ReportRow label="Prior revenue" value={formatMoney(comparison.revenue)} />
                  <ReportRow label="Change" value={formatMoney(comparison.delta)} />
                </>
              )}
            </View>
            <Text className="text-sm text-muted mb-4">
              Only paid invoices count, dated by effective payment date (paidAt, falling back to createdAt).
            </Text>
          </>
        ) : null}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
