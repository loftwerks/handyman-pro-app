/**
 * Job documents — list (Phase 10E) — route `/job-documents`.
 *
 * Contracts, change orders, payment applications and material orders
 * for jobs, generated deterministically (template / rules-based,
 * never labelled AI) from real job data. Filter by kind and status,
 * and by job when opened with `?jobId=` (the job detail links here).
 * Drafts first (waiting on the owner), then newest first.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  JOB_DOCUMENT_KINDS,
  JOB_DOCUMENT_STATUSES,
  changeOrderVersionLabel,
  jobDocumentKindLabel,
  jobDocumentStatusLabel,
  sortJobDocuments,
  useJobDocuments,
} from "@/lib/phase10e";

type KindFilter = "all" | "contract" | "change_order" | "pay_app" | "material_order";
type StatusFilter = "all" | "draft" | "approved" | "sent" | "signed" | "void";

const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All kinds" },
  ...JOB_DOCUMENT_KINDS.map((kind) => ({ value: kind as KindFilter, label: jobDocumentKindLabel(kind) })),
];

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  ...JOB_DOCUMENT_STATUSES.map((status) => ({
    value: status as StatusFilter,
    label: jobDocumentStatusLabel(status),
  })),
];

export default function JobDocumentsScreen() {
  const router = useRouter();
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  const colors = useColors();

  const jobIdNum = jobId ? parseInt(jobId, 10) : null;
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const { documents, isLoading, isError } = useJobDocuments({
    jobId: jobIdNum != null && !Number.isNaN(jobIdNum) ? jobIdNum : undefined,
  });

  const visible = sortJobDocuments(
    documents.filter(
      (doc) =>
        (kindFilter === "all" || doc.kind === kindFilter) &&
        (statusFilter === "all" || doc.status === statusFilter),
    ),
  );
  const draftCount = documents.filter((doc) => doc.status === "draft").length;

  if (isLoading) {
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
        <Text className="text-lg font-semibold text-foreground">Job documents</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Contracts, change orders, payment applications and material orders — generated
          deterministically from the job&apos;s real details, never labelled AI. Drafts wait for
          owner approval before anything is sent.
          {jobIdNum != null && !Number.isNaN(jobIdNum) ? ` Showing job #${jobIdNum} only.` : ""}
        </Text>

        {isError ? (
          <Text className="text-base text-error mb-4">Could not load job documents.</Text>
        ) : null}

        <Pressable
          onPress={() => router.push("/job-documents/generate" as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          <Text className="text-white font-semibold">Generate a document →</Text>
        </Pressable>

        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Kind</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3">
          <View className="flex-row gap-2">
            {KIND_FILTERS.map((filter) => {
              const selected = kindFilter === filter.value;
              return (
                <Pressable
                  key={filter.value}
                  onPress={() => setKindFilter(filter.value)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full ${selected ? "bg-primary" : "bg-surface border border-border"}`}
                >
                  <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                    {filter.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Status</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
          <View className="flex-row gap-2">
            {STATUS_FILTERS.map((filter) => {
              const selected = statusFilter === filter.value;
              return (
                <Pressable
                  key={filter.value}
                  onPress={() => setStatusFilter(filter.value)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full ${selected ? "bg-primary" : "bg-surface border border-border"}`}
                >
                  <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                    {filter.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        {draftCount > 0 ? (
          <Text className="text-base font-medium mb-3" style={{ color: colors.warning }}>
            {draftCount === 1 ? "1 draft waiting for approval" : `${draftCount} drafts waiting for approval`}
          </Text>
        ) : null}

        {visible.length === 0 ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">No job documents match these filters.</Text>
            <Text className="text-sm text-muted mt-1">
              Generate one from a job — the draft is built from the job&apos;s real estimate, invoices
              and payments.
            </Text>
          </View>
        ) : (
          visible.map((doc) => (
            <Pressable
              key={doc.id}
              onPress={() => router.push(`/job-documents/${doc.id}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="flex-row items-start justify-between">
                <View className="flex-1 mr-3">
                  <Text className="text-base font-semibold text-foreground" numberOfLines={2}>
                    {doc.title}
                  </Text>
                  <Text className="text-sm text-muted mt-1">
                    {changeOrderVersionLabel(doc.kind, doc.version)} · Job #{doc.jobId}
                    {doc.supersedesId != null ? ` · Supersedes #${doc.supersedesId}` : ""}
                  </Text>
                  {doc.content?.needsReview ? (
                    <Text className="text-sm font-medium mt-1" style={{ color: colors.warning }}>
                      Needs review — placeholders for missing details
                    </Text>
                  ) : null}
                </View>
                <View className="px-3 py-1 rounded-full bg-primary/10">
                  <Text className="text-xs font-medium text-primary">
                    {jobDocumentStatusLabel(doc.status)}
                  </Text>
                </View>
              </View>
            </Pressable>
          ))
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
