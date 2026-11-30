/**
 * Phase 6 — Report: technician performance (jobs, hours, revenue, ratings).
 * `reports.technicianPerformance` is an all-time snapshot (no date range
 * on the server): jobs assigned, jobs completed, billable hours from
 * Phase 3 time entries, revenue from paid invoices on their jobs, and
 * ratings from client reviews on their jobs. CSV comes from
 * `reports.technicianPerformanceCsv`.
 *
 * Reached from More → Reports → Technician Performance.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";
import { formatMoney, toNumber, isNotImplementedError } from "@/lib/phase6";
import { ExportCsvButton, ReportUnavailable } from "@/components/report-screen";

export default function TechniciansReportScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [exporting, setExporting] = useState(false);

  const { data, isLoading, isError, error } = trpc.reports.technicianPerformance.useQuery();

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const result = await utils.reports.technicianPerformanceCsv.fetch();
      const saved = await saveTextFile(result.csv, `technician-performance-${new Date().toISOString().slice(0, 10)}.csv`);
      Alert.alert("Exported", `Technician performance report saved to ${saved.location}.`);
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
        <Text className="text-lg font-semibold text-foreground ml-2">Technician Performance</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : isError ? (
          <ReportUnavailable
            message={
              isNotImplementedError(error)
                ? "The technician report is not available yet — the reports API is still being built."
                : `Could not load the report: ${error?.message ?? "unknown error"}`
            }
          />
        ) : data ? (
          <>
            <ExportCsvButton onPress={handleExport} exporting={exporting} />
            {data.length === 0 ? (
              <Text className="text-sm text-muted">No technicians yet.</Text>
            ) : (
              data.map((t) => (
                <View key={t.technicianId} className="bg-surface rounded-xl p-4 border border-border mb-3">
                  <View className="flex-row items-start justify-between mb-2">
                    <Text className="text-base font-semibold text-foreground">{t.technicianName}</Text>
                    {t.averageRating !== null && (
                      <View className="flex-row items-center">
                        <IconSymbol name="star.fill" size={16} color={colors.warning} />
                        <Text className="text-sm font-medium text-foreground ml-1">
                          {toNumber(t.averageRating).toFixed(1)} ({t.reviewCount})
                        </Text>
                      </View>
                    )}
                  </View>
                  <View className="flex-row gap-2">
                    <View className="flex-1">
                      <Text className="text-lg font-bold text-foreground">{t.jobs}</Text>
                      <Text className="text-xs text-muted">Jobs ({t.completedJobs} done)</Text>
                    </View>
                    <View className="flex-1">
                      <Text className="text-lg font-bold text-foreground">{toNumber(t.hours).toFixed(1)}</Text>
                      <Text className="text-xs text-muted">Hours</Text>
                    </View>
                    <View className="flex-1">
                      <Text className="text-lg font-bold text-foreground">{formatMoney(t.revenue)}</Text>
                      <Text className="text-xs text-muted">Revenue</Text>
                    </View>
                  </View>
                </View>
              ))
            )}
          </>
        ) : null}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
