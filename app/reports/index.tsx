/**
 * Phase 6 — Reports index: one entry per core report, plus the accountant
 * export. The six report screens read `reports.*` (backend Phase 6, see
 * lib/phase6.ts); the accountant export uses the server's
 * `reports.accountantExport` (admin), which dumps the underlying data —
 * clients, invoices, payments and jobs — as four CSVs.
 *
 * Reached from More → Reports.
 */
import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";

const REPORTS = [
  { route: "/reports/revenue", title: "Revenue by Period", subtitle: "Revenue with prior-period comparison" },
  { route: "/reports/jobs", title: "Jobs by Status & Source", subtitle: "Where jobs come from and where they stand" },
  { route: "/reports/conversion", title: "Quote Conversion", subtitle: "Quotes issued, approved, converted to jobs" },
  { route: "/reports/technicians", title: "Technician Performance", subtitle: "Jobs, hours, revenue and ratings per technician" },
  { route: "/reports/balances", title: "Outstanding Balances", subtitle: "What is owed, and what is overdue" },
  { route: "/reports/recurring", title: "Recurring Revenue", subtitle: "Recurring-service plans and revenue" },
] as const;

export default function ReportsScreen() {
  const router = useRouter();
  const colors = useColors();
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const utils = trpc.useUtils();

  const handleAccountantExport = async () => {
    setExporting(true);
    setExportNote(null);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      // Server-built CSVs (admin-only procedure): one file per entity.
      const result = await utils.reports.accountantExport.fetch();
      const saved: string[] = [];
      const files = [
        { csv: result.clientsCsv, name: `accountant-clients-${stamp}.csv`, label: "clients" },
        { csv: result.invoicesCsv, name: `accountant-invoices-${stamp}.csv`, label: "invoices" },
        { csv: result.paymentsCsv, name: `accountant-payments-${stamp}.csv`, label: "payments" },
        { csv: result.jobsCsv, name: `accountant-jobs-${stamp}.csv`, label: "jobs" },
      ] as const;
      for (const file of files) {
        const r = await saveTextFile(file.csv, file.name);
        saved.push(`${file.label} (${r.via})`);
      }
      setExportNote(`Accountant export saved: ${saved.join(", ")}.`);
    } catch (e) {
      Alert.alert("Export failed", e instanceof Error ? e.message : "Could not save the files.");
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
        <Text className="text-lg font-semibold text-foreground ml-2">Reports</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {REPORTS.map((report) => (
          <Pressable
            key={report.route}
            onPress={() => router.push(report.route as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
          >
            <View className="w-12 h-12 rounded-full bg-primary/10 items-center justify-center mr-4">
              <IconSymbol name="chart.bar.fill" size={24} color={colors.primary} />
            </View>
            <View className="flex-1">
              <Text className="text-base font-semibold text-foreground">{report.title}</Text>
              <Text className="text-sm text-muted mt-1">{report.subtitle}</Text>
            </View>
            <IconSymbol name="chevron.right" size={20} color={colors.muted} />
          </Pressable>
        ))}

        <View className="bg-surface rounded-xl p-4 border border-border mb-4 mt-2">
          <Text className="text-base font-semibold text-foreground mb-2">Accountant Export</Text>
          <Text className="text-sm text-muted mb-3">
            Exports the underlying data — clients, invoices, payments and jobs — as four CSV files for the
            business&apos;s accountant.
          </Text>
          <Pressable
            onPress={handleAccountantExport}
            disabled={exporting}
            style={({ pressed }) => [{ opacity: pressed || exporting ? 0.7 : 1 }]}
            className="bg-primary rounded-xl py-3 items-center flex-row justify-center"
          >
            {exporting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <IconSymbol name="doc.text.fill" size={18} color="#FFFFFF" />
                <Text className="text-white font-semibold ml-2">Export for Accountant (CSV)</Text>
              </>
            )}
          </Pressable>
          {exportNote ? <Text className="text-sm mt-3" style={{ color: colors.success }}>{exportNote}</Text> : null}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
