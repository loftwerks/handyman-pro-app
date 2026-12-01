/**
 * Bid packet (Phase 10B) — route `/bid-board/[id]/packet`.
 *
 * Packet assembly view: completeness meter (done/total), the missing
 * list exactly as the backend returns it, included documents / forms /
 * company docs, "Assemble" (only succeeds when complete — the backend
 * refuses otherwise and leaves the packet a draft; the missing list is
 * shown when refused), and "Export PDF" (backend-generated PDF, saved
 * via the Phase 3 in-app PDF save, lib/save-pdf).
 *
 * HONESTY: completeness is computed by the backend from the live rows
 * (required forms, required company-doc kinds, checklist items with
 * `na` excluded, blocked items counted). Packet `submitted` has no API
 * path — a later phase owns submission.
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { savePdf } from "@/lib/save-pdf";
import {
  completenessPercent,
  completenessSummary,
  isPacketComplete,
  bidDocumentKindLabel,
  bidFormKeyLabel,
  bidFormStatusLabel,
  checklistStatusLabel,
  companyDocKindLabel,
  companyDocFileLabel,
  useBidDocuments,
  useBidTakeoffs,
  useBidChecklist,
  useBidForms,
  useCompanyDocuments,
  useBidPacket,
  useAssembleBidPacket,
  useBidPacketPdf,
  type PacketCompletenessInput,
} from "@/lib/phase10b";

export default function BidPacketScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const utils = trpc.useUtils();

  const { packet, isLoading, refetch } = useBidPacket(oppId);
  const { documents } = useBidDocuments(oppId);
  const { takeoffs } = useBidTakeoffs(oppId);
  const { items: checklist } = useBidChecklist(oppId);
  const { forms } = useBidForms(oppId);
  const { documents: companyDocs } = useCompanyDocuments();

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exportRequested, setExportRequested] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);

  const assembleMutation = useAssembleBidPacket();
  const pdfQuery = useBidPacketPdf(oppId, exportRequested);

  const completeness = (packet?.completeness ?? null) as PacketCompletenessInput | null;
  const percent = completenessPercent(completeness);
  const complete = isPacketComplete(completeness);

  const handleAssemble = () => {
    if (oppId === null) return;
    setError(null);
    assembleMutation.mutate(
      { opportunityId: oppId },
      {
        onSuccess: (result) => {
          if (result.packet.status === "assembled") {
            setNotice("Packet assembled — nothing is missing.");
          } else {
            setNotice(
              `Packet is still a draft — ${result.missing.length} item(s) missing. Fix the list below, then assemble again.`,
            );
          }
          void refetch();
          void utils.bidPackets.get.invalidate();
        },
        onError: (err) => setError(err.message || "Could not assemble the packet."),
      },
    );
  };

  const handleExportPdf = async () => {
    if (oppId === null) return;
    setError(null);
    setExportRequested(true);
    // The query refetches when enabled; wait for it via refetch().
    const result = await pdfQuery.refetch();
    if (result.error) {
      setError(result.error instanceof Error ? result.error.message : "Could not export the PDF.");
      return;
    }
    const pdf = result.data;
    if (!pdf) {
      setError("Could not export the PDF.");
      return;
    }
    setSavingPdf(true);
    try {
      const saved = await savePdf(pdf.base64, pdf.fileName);
      setNotice(`Packet PDF saved to ${saved.location} (${saved.via}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the PDF.");
    } finally {
      setSavingPdf(false);
    }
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
        <Text className="text-lg font-semibold text-foreground">Bid Packet</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : (
          <>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-semibold text-foreground">Completeness</Text>
                <Text className="text-base font-bold text-foreground">{percent}%</Text>
              </View>
              <View className="h-3 bg-background rounded-full mt-3 overflow-hidden border border-border">
                <View
                  className="h-full rounded-full"
                  style={{
                    width: `${percent}%`,
                    backgroundColor: complete ? colors.success : colors.primary,
                  }}
                />
              </View>
              <Text className="text-sm text-muted mt-2">
                {completenessSummary(completeness)} · status: {packet?.status ?? "no packet yet"}
              </Text>
              {completeness && completeness.missing.length > 0 ? (
                <View className="mt-3">
                  <Text className="text-sm font-semibold text-foreground mb-1">Missing</Text>
                  {completeness.missing.map((m) => (
                    <Text key={m} className="text-sm mt-1" style={{ color: colors.error }}>
                      • {m}
                    </Text>
                  ))}
                </View>
              ) : complete ? (
                <Text className="text-sm mt-3" style={{ color: colors.success }}>
                  Nothing missing — the packet can be assembled.
                </Text>
              ) : null}
            </View>

            <View className="flex-row gap-2 mb-4">
              <Pressable
                onPress={handleAssemble}
                disabled={assembleMutation.isPending}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary px-4 py-3 rounded-full flex-1 items-center"
              >
                {assembleMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-white font-semibold">Assemble</Text>
                )}
              </Pressable>
              <Pressable
                onPress={() => void handleExportPdf()}
                disabled={savingPdf || pdfQuery.isLoading}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface px-4 py-3 rounded-full border border-border flex-1 items-center"
              >
                {savingPdf || pdfQuery.isLoading ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text className="text-foreground font-semibold">Export PDF</Text>
                )}
              </Pressable>
            </View>
            <Text className="text-sm text-muted mb-4">
              Assemble only succeeds when nothing is missing — otherwise the packet stays a draft
              and the missing list above is what to fix. Export generates the PDF from the live
              rows and saves it on the device (in-app PDF save).
            </Text>

            {notice ? (
              <Text className="text-sm mb-3" style={{ color: colors.success }}>
                {notice}
              </Text>
            ) : null}
            {error ? <Text className="text-sm text-error mb-3">{error}</Text> : null}

            <Text className="text-base font-semibold text-foreground mb-2">Included in the packet</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-3">
              <Text className="text-sm font-semibold text-foreground mb-2">
                Documents ({documents.length})
              </Text>
              {documents.length === 0 ? (
                <Text className="text-sm text-muted">No bid documents yet.</Text>
              ) : (
                documents.map((d) => (
                  <Text key={d.id} className="text-sm text-foreground mt-1">
                    • {d.fileName} ({bidDocumentKindLabel(d.kind)})
                  </Text>
                ))
              )}
              <Text className="text-sm font-semibold text-foreground mt-4 mb-2">
                Takeoff ({takeoffs.length} line(s))
              </Text>
              {takeoffs.length === 0 ? (
                <Text className="text-sm text-muted">No takeoff lines yet.</Text>
              ) : (
                takeoffs.map((t) => (
                  <Text key={t.id} className="text-sm text-foreground mt-1">
                    • {t.label} — {Number(t.quantity)} {t.unit}
                    {t.lineTotal !== null ? ` — $${Number(t.lineTotal).toFixed(2)}` : " — unpriced"}
                  </Text>
                ))
              )}
              <Text className="text-sm font-semibold text-foreground mt-4 mb-2">
                Checklist ({checklist.length} item(s))
              </Text>
              {checklist.length === 0 ? (
                <Text className="text-sm text-muted">No checklist items yet.</Text>
              ) : (
                checklist.map((c) => (
                  <Text key={c.id} className="text-sm text-foreground mt-1">
                    • {c.title} — {checklistStatusLabel(c.status)}
                  </Text>
                ))
              )}
              <Text className="text-sm font-semibold text-foreground mt-4 mb-2">
                Forms ({forms.length})
              </Text>
              {forms.length === 0 ? (
                <Text className="text-sm text-muted">No forms yet — fill them from the Forms screen.</Text>
              ) : (
                forms.map((f) => (
                  <Text key={f.id} className="text-sm text-foreground mt-1">
                    • {bidFormKeyLabel(f.formKey)} — {bidFormStatusLabel(f.status)}
                  </Text>
                ))
              )}
              <Text className="text-sm font-semibold text-foreground mt-4 mb-2">
                Company documents ({companyDocs.length})
              </Text>
              {companyDocs.length === 0 ? (
                <Text className="text-sm text-muted">No company documents on file.</Text>
              ) : (
                companyDocs.map((d) => (
                  <Text key={d.id} className="text-sm text-foreground mt-1">
                    • {d.title} ({companyDocKindLabel(d.kind)}) — {companyDocFileLabel(d.storageKey, d.fileName)}
                  </Text>
                ))
              )}
            </View>
          </>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
