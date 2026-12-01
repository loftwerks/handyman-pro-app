/**
 * Generate a job document (Phase 10E) — route `/job-documents/generate`.
 *
 * Pick a job → pick a kind → generate. The draft is built
 * DETERMINISTICALLY (template / rules-based render of the job's real
 * estimate, invoices and payments — never labelled AI). Change orders
 * take staff-entered change lines + an optional reason; a line with
 * no price is a $0 line, never an invented price. Material orders
 * are derived from the estimate when no lines are given (labour
 * lines are excluded, never ordered as materials).
 *
 * A contract REFUSES to generate without the client name, job
 * address and scope lines — the backend error names the missing
 * fields and the screen shows it verbatim. A draft that used
 * placeholders is flagged needsReview plainly on its detail screen.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  JOB_DOCUMENT_KINDS,
  jobDocumentGenerateResultLabel,
  jobDocumentKindLabel,
  useGenerateJobDocument,
  useJobs,
  validateChangeOrderLines,
  validateGenerateDocumentForm,
  type JobDocumentKind,
} from "@/lib/phase10e";

interface DraftChangeLine {
  description: string;
  quantity: string;
  unitPrice: string;
}

const EMPTY_CHANGE_LINE: DraftChangeLine = { description: "", quantity: "1", unitPrice: "" };

export default function GenerateJobDocumentScreen() {
  const router = useRouter();
  const colors = useColors();

  const { jobs, isLoading: jobsLoading } = useJobs();
  const [jobId, setJobId] = useState<number | null>(null);
  const [kind, setKind] = useState<JobDocumentKind | null>(null);
  const [reason, setReason] = useState("");
  const [changeLines, setChangeLines] = useState<DraftChangeLine[]>([EMPTY_CHANGE_LINE]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const generateMutation = useGenerateJobDocument();

  const updateChangeLine = (index: number, patch: Partial<DraftChangeLine>) => {
    setChangeLines((lines) => lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const addChangeLine = () => setChangeLines((lines) => [...lines, EMPTY_CHANGE_LINE]);

  const removeChangeLine = (index: number) => {
    setChangeLines((lines) => (lines.length <= 1 ? lines : lines.filter((_, i) => i !== index)));
  };

  const handleGenerate = () => {
    const formErrors = validateGenerateDocumentForm({ jobId, kind });
    if (formErrors.length > 0) {
      setError(formErrors.join(" "));
      return;
    }
    let changes: { description: string; quantity: number; unitPrice: number | null }[] | undefined;
    if (kind === "change_order") {
      const filled = changeLines.filter((line) => line.description.trim() !== "");
      const parsed: { description: string; quantity: number; unitPrice: number | null }[] = filled.map((line) => ({
        description: line.description.trim(),
        quantity: Number(line.quantity),
        unitPrice: line.unitPrice.trim() === "" ? null : Number(line.unitPrice),
      }));
      const lineErrors = validateChangeOrderLines(parsed);
      if (lineErrors.length > 0) {
        setError(lineErrors.join(" "));
        return;
      }
      changes = parsed;
    }
    setError(null);
    setResult(null);
    generateMutation.mutate(
      {
        jobId: jobId as number,
        kind: kind as JobDocumentKind,
        changes,
        reason: kind === "change_order" && reason.trim() !== "" ? reason.trim() : undefined,
      },
      {
        onSuccess: (doc) => {
          if (!doc) {
            setError("The document could not be generated.");
            return;
          }
          setResult(
            jobDocumentGenerateResultLabel({
              needsReview: doc.content?.needsReview ?? false,
              kind: doc.kind,
              version: doc.version,
            }),
          );
          router.push(`/job-documents/${doc.id}` as never);
        },
        onError: (err) => {
          // A contract refusal names the missing fields — surface it verbatim.
          setError(err.message || "Could not generate the document.");
        },
      },
    );
  };

  if (jobsLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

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
        <Text className="text-lg font-semibold text-foreground">Generate a document</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          The draft is built deterministically from the job&apos;s real details — estimate lines,
          invoice and payment ledger, current price-book prices. Nothing is invented; missing
          details become named placeholders and the draft is flagged for review.
        </Text>

        <Text className="text-base font-semibold text-foreground mb-2">1. Pick a job</Text>
        {jobs.length === 0 ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">No jobs yet — create a job first.</Text>
          </View>
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {jobs.map((job) => {
              const selected = jobId === job.id;
              return (
                <Pressable
                  key={job.id}
                  onPress={() => setJobId(job.id)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`flex-row items-center px-4 py-3 border-b border-border ${selected ? "bg-primary/10" : ""}`}
                >
                  <View
                    className={`w-5 h-5 rounded-full border-2 mr-3 items-center justify-center ${selected ? "border-primary" : "border-border"}`}
                  >
                    {selected ? <View className="w-3 h-3 rounded-full bg-primary" /> : null}
                  </View>
                  <View className="flex-1">
                    <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                      {job.title}
                    </Text>
                    <Text className="text-sm text-muted">
                      Job #{job.id} · {job.status.replace("_", " ")}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}

        <Text className="text-base font-semibold text-foreground mb-2">2. Pick a kind</Text>
        <View className="flex-row flex-wrap gap-2 mb-4">
          {JOB_DOCUMENT_KINDS.map((k) => {
            const selected = kind === k;
            return (
              <Pressable
                key={k}
                onPress={() => setKind(k)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full ${selected ? "bg-primary" : "bg-surface border border-border"}`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {jobDocumentKindLabel(k)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {kind === "contract" ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              A contract needs the client name, the job address and scope lines from an estimate.
              If any are missing the generation is refused and the missing fields are named —
              nothing is invented to fill them.
            </Text>
          </View>
        ) : null}

        {kind === "pay_app" ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              A payment application is computed from the job&apos;s invoice and payment ledger
              (billed to date, previously paid, balance due). No invoices yet means zeros plus a
              named placeholder — never an invented amount.
            </Text>
          </View>
        ) : null}

        {kind === "material_order" ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              A material order is derived from the estimate: lines linked to a service price-book
              item (labour) are excluded, linked materials use the current price-book price, and
              a line with no price anywhere is a $0 line.
            </Text>
          </View>
        ) : null}

        {kind === "change_order" ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">
              3. Changed scope (optional)
            </Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-sm text-muted">Reason</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
                value={reason}
                onChangeText={setReason}
                placeholder="Why the scope changed"
                placeholderTextColor={colors.muted}
              />
              {changeLines.map((line, index) => (
                <View key={index} className="border-t border-border pt-3 mt-3">
                  <Text className="text-sm text-muted">Change line {index + 1}</Text>
                  <TextInput
                    className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-2"
                    value={line.description}
                    onChangeText={(value) => updateChangeLine(index, { description: value })}
                    placeholder="Description of the change"
                    placeholderTextColor={colors.muted}
                  />
                  <View className="flex-row gap-2">
                    <View className="flex-1">
                      <Text className="text-sm text-muted">Quantity</Text>
                      <TextInput
                        className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1"
                        value={line.quantity}
                        onChangeText={(value) => updateChangeLine(index, { quantity: value })}
                        placeholder="1"
                        keyboardType="decimal-pad"
                        placeholderTextColor={colors.muted}
                      />
                    </View>
                    <View className="flex-1">
                      <Text className="text-sm text-muted">Unit price ($, blank = $0)</Text>
                      <TextInput
                        className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1"
                        value={line.unitPrice}
                        onChangeText={(value) => updateChangeLine(index, { unitPrice: value })}
                        placeholder="Leave blank for $0"
                        keyboardType="decimal-pad"
                        placeholderTextColor={colors.muted}
                      />
                    </View>
                  </View>
                  {changeLines.length > 1 ? (
                    <Pressable
                      onPress={() => removeChangeLine(index)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="mt-2"
                    >
                      <Text className="text-sm text-error font-medium">Remove this line</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
              <Pressable
                onPress={addChangeLine}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary/10 py-3 rounded-xl items-center mt-3"
              >
                <Text className="text-sm font-semibold text-primary">Add another change line</Text>
              </Pressable>
              <Text className="text-sm text-muted mt-3">
                No change lines means a named placeholder instead of invented scope. A new change
                order supersedes the previous live one for the job; the old one stays readable.
              </Text>
            </View>
          </>
        ) : null}

        {result ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{result}</Text>
          </View>
        ) : null}
        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        <Pressable
          onPress={handleGenerate}
          disabled={generateMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {generateMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Generate draft</Text>
          )}
        </Pressable>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
