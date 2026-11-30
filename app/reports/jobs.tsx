/**
 * Phase 6 — Report: jobs by status and source.
 * `reports.jobsByStatus` / `reports.jobsBySource` are all-time snapshots
 * (no date range on the server); the CSV is built client-side from both
 * calls so one file covers status and source.
 *
 * Reached from More → Reports → Jobs by Status & Source.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";
import { toCsv, isNotImplementedError } from "@/lib/phase6";
import {
  ExportCsvButton,
  ReportUnavailable,
  ReportFigure,
  ReportRow,
} from "@/components/report-screen";

export default function JobsReportScreen() {
  const router = useRouter();
  const colors = useColors();
  const [exporting, setExporting] = useState(false);

  const byStatus = trpc.reports.jobsByStatus.useQuery();
  const bySource = trpc.reports.jobsBySource.useQuery();
  const data = { byStatus: byStatus.data, bySource: bySource.data };
  const isLoading = byStatus.isLoading || bySource.isLoading;
  const isError = byStatus.isError || bySource.isError;
  const error = byStatus.error ?? bySource.error;

  const handleExport = async () => {
    if (!data.byStatus || !data.bySource) return;
    setExporting(true);
    try {
      const rows = [
        ...data.byStatus.map((r) => ({ group: "status", name: r.status, count: r.count })),
        ...data.bySource.map((r) => ({ group: "source", name: r.source, count: r.count })),
      ];
      const csv = toCsv(rows, [
        { key: "group", header: "Group" },
        { key: "name", header: "Name" },
        { key: "count", header: "Jobs" },
      ]);
      const result = await saveTextFile(csv, `jobs-report-${new Date().toISOString().slice(0, 10)}.csv`);
      Alert.alert("Exported", `Jobs report saved to ${result.location}.`);
    } catch (e) {
      Alert.alert("Export failed", e instanceof Error ? e.message : "Could not save the file.");
    } finally {
      setExporting(false);
    }
  };

  const total = (data.byStatus ?? []).reduce((sum, r) => sum + r.count, 0);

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
        <Text className="text-lg font-semibold text-foreground ml-2">Jobs by Status &amp; Source</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : isError ? (
          <ReportUnavailable
            message={
              isNotImplementedError(error)
                ? "The jobs report is not available yet — the reports API is still being built."
                : `Could not load the report: ${error?.message ?? "unknown error"}`
            }
          />
        ) : data.byStatus && data.bySource ? (
          <>
            <View className="flex-row flex-wrap gap-3 mb-4">
              <ReportFigure label="All jobs" value={String(total)} sub="All-time snapshot" />
            </View>
            <ExportCsvButton onPress={handleExport} exporting={exporting} />
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">By Status</Text>
              {data.byStatus.length === 0 ? (
                <Text className="text-sm text-muted">No jobs yet.</Text>
              ) : (
                data.byStatus.map((r) => (
                  <ReportRow key={r.status} label={r.status.replace("_", " ")} value={String(r.count)} />
                ))
              )}
            </View>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">By Source</Text>
              {data.bySource.length === 0 ? (
                <Text className="text-sm text-muted">No source data yet.</Text>
              ) : (
                data.bySource.map((r) => <ReportRow key={r.source} label={r.source} value={String(r.count)} />)
              )}
            </View>
          </>
        ) : null}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
