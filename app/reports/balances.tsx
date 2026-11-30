/**
 * Phase 6 — Report: outstanding and overdue balances.
 * `reports.outstandingBalances` is an all-time snapshot (no date range):
 * open invoices (sent + overdue), balance due = total − amountPaid.
 * "Overdue" reuses the Phase 2 rule — status "overdue" only; a sent
 * invoice past its due date is listed with daysOverdue set but does not
 * count in overdueCount until the scheduler flips it. CSV comes from
 * `reports.outstandingBalancesCsv`.
 *
 * Reached from More → Reports → Outstanding Balances.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";
import { formatShortDate } from "@/lib/phase5";
import { formatMoney, isNotImplementedError } from "@/lib/phase6";
import { ExportCsvButton, ReportUnavailable, ReportFigure } from "@/components/report-screen";

export default function BalancesReportScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [exporting, setExporting] = useState(false);

  const { data, isLoading, isError, error } = trpc.reports.outstandingBalances.useQuery();

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const result = await utils.reports.outstandingBalancesCsv.fetch();
      const saved = await saveTextFile(result.csv, `outstanding-balances-${new Date().toISOString().slice(0, 10)}.csv`);
      Alert.alert("Exported", `Outstanding balances saved to ${saved.location}.`);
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
        <Text className="text-lg font-semibold text-foreground ml-2">Outstanding Balances</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : isError ? (
          <ReportUnavailable
            message={
              isNotImplementedError(error)
                ? "The balances report is not available yet — the reports API is still being built."
                : `Could not load the report: ${error?.message ?? "unknown error"}`
            }
          />
        ) : data ? (
          <>
            <View className="flex-row flex-wrap gap-3 mb-4">
              <ReportFigure label="Outstanding" value={formatMoney(data.totalBalance)} sub={`${data.count} open invoices`} />
              <ReportFigure label="Overdue" value={formatMoney(data.overdueBalance)} sub={`${data.overdueCount} overdue invoices`} />
            </View>
            <ExportCsvButton onPress={handleExport} exporting={exporting} />
            {data.rows.length === 0 ? (
              <Text className="text-sm text-muted">No outstanding balances. Nothing is owed.</Text>
            ) : (
              data.rows.map((r) => (
                <Pressable
                  key={r.invoiceId}
                  onPress={() => router.push(`/invoices/${r.invoiceId}` as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-surface rounded-xl p-4 border border-border mb-3"
                >
                  <View className="flex-row items-start justify-between">
                    <View className="flex-1 mr-3">
                      <Text className="text-base font-semibold text-foreground">{r.invoiceNumber}</Text>
                      <Text className="text-sm text-muted mt-1">{r.clientName ?? "Unknown client"}</Text>
                      <Text
                        className="text-sm mt-1"
                        style={{ color: r.status === "overdue" ? colors.error : colors.muted }}
                      >
                        {r.status === "overdue" ? "Overdue" : r.status} · Due{" "}
                        {r.dueDate ? formatShortDate(r.dueDate) : "date not set"}
                        {r.daysOverdue !== null ? ` · ${r.daysOverdue}d overdue` : ""}
                      </Text>
                    </View>
                    <View className="items-end">
                      <Text className="text-base font-bold text-foreground">{formatMoney(r.balanceDue)}</Text>
                      <Text className="text-xs text-muted mt-1">of {formatMoney(r.total)}</Text>
                    </View>
                  </View>
                </Pressable>
              ))
            )}
          </>
        ) : null}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
