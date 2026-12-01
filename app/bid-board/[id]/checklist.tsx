/**
 * Solicitation checklist (Phase 10B) — route `/bid-board/[id]/checklist`.
 *
 * Items grouped by category (form / certification / bond / insurance /
 * deadline / other), status toggle (pending/done/na/blocked) with the
 * evidence snippet shown where present, due dates highlighted when
 * within 7 days, and "Generate from solicitation" (pick a solicitation
 * document, show deterministic candidates, confirm each).
 *
 * HONESTY: candidates are deterministic rules from the document text,
 * never labelled AI; a deadline line with no parseable date produces no
 * candidate, and requirements stated only in an attached form are not
 * detected — those items must be added by hand.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatDueDate } from "@/lib/phase10a";
import {
  BID_CHECKLIST_CATEGORIES,
  BID_CHECKLIST_STATUSES,
  checklistCategoryLabel,
  checklistStatusLabel,
  checklistDueUrgency,
  useBidDocuments,
  useBidChecklist,
  useCreateBidChecklistItem,
  useUpdateBidChecklistItem,
  useDeleteBidChecklistItem,
  useGenerateChecklistFromSolicitation,
  useConfirmChecklistCandidates,
  type BidChecklistCategory,
  type BidChecklistItem,
  type BidChecklistStatus,
  type ChecklistCandidate,
} from "@/lib/phase10b";

export default function BidChecklistScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const utils = trpc.useUtils();

  const { items, isLoading, refetch } = useBidChecklist(oppId);
  const { documents } = useBidDocuments(oppId);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [generateDocId, setGenerateDocId] = useState<number | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState<BidChecklistCategory>("other");
  const [newDetail, setNewDetail] = useState("");
  const [newDueAt, setNewDueAt] = useState("");

  const createMutation = useCreateBidChecklistItem();
  const updateMutation = useUpdateBidChecklistItem();
  const deleteMutation = useDeleteBidChecklistItem();
  const confirmMutation = useConfirmChecklistCandidates();

  const generated = useGenerateChecklistFromSolicitation(generateDocId);

  const invalidate = () => {
    void refetch();
    void utils.bidChecklist.list.invalidate();
  };

  const setStatus = (item: BidChecklistItem, status: BidChecklistStatus) => {
    setError(null);
    updateMutation.mutate(
      { id: item.id, status },
      {
        onSuccess: () => {
          setNotice(`"${item.title}" → ${checklistStatusLabel(status)}.`);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not update the checklist item."),
      },
    );
  };

  const handleAdd = () => {
    if (oppId === null) return;
    if (newTitle.trim().length === 0) {
      setError("Title is required.");
      return;
    }
    const dueAt = newDueAt.trim() ? new Date(newDueAt.trim()) : null;
    if (dueAt !== null && Number.isNaN(dueAt.getTime())) {
      setError("Due date is not a valid date.");
      return;
    }
    setError(null);
    createMutation.mutate(
      {
        opportunityId: oppId,
        category: newCategory,
        title: newTitle.trim(),
        detail: newDetail.trim() || null,
        dueAt,
      },
      {
        onSuccess: () => {
          setNotice("Checklist item added.");
          setNewTitle("");
          setNewDetail("");
          setNewDueAt("");
          setShowAdd(false);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the checklist item."),
      },
    );
  };

  const confirmCandidate = (candidate: ChecklistCandidate) => {
    if (oppId === null || generateDocId === null) return;
    confirmMutation.mutate(
      {
        opportunityId: oppId,
        items: [
          {
            category: candidate.category,
            title: candidate.title,
            detail: candidate.detail,
            dueAt: candidate.dueAt,
            sourceDocumentId: generateDocId,
          },
        ],
      },
      {
        onSuccess: () => {
          setNotice(`Checklist item added: ${candidate.title}.`);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the checklist item."),
      },
    );
  };

  const confirmAll = () => {
    if (oppId === null || generateDocId === null) return;
    confirmMutation.mutate(
      {
        opportunityId: oppId,
        items: generated.candidates.map((c) => ({
          category: c.category,
          title: c.title,
          detail: c.detail,
          dueAt: c.dueAt,
          sourceDocumentId: generateDocId,
        })),
      },
      {
        onSuccess: (rows) => {
          setNotice(`${rows.length} checklist item(s) added.`);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the checklist items."),
      },
    );
  };

  const grouped = BID_CHECKLIST_CATEGORIES.map((category) => ({
    category,
    items: items.filter((i) => i.category === category),
  })).filter((g) => g.items.length > 0);
  const doneCount = items.filter((i) => i.status === "done" || i.status === "na").length;
  const solicitationDocs = documents.filter((d) => d.kind === "solicitation");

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
        <Text className="text-lg font-semibold text-foreground">Checklist</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          {items.length === 0
            ? "No checklist items yet."
            : `${doneCount} of ${items.length} done or not applicable.`}{" "}
          Blocked items count against packet completeness.
        </Text>

        {/* Generate from solicitation */}
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base font-semibold text-foreground mb-2">Generate from solicitation</Text>
          {solicitationDocs.length === 0 ? (
            <Text className="text-sm text-muted">
              No solicitation document yet — upload one from the Documents screen first.
            </Text>
          ) : (
            <>
              <View className="flex-row flex-wrap">
                {solicitationDocs.map((doc) => {
                  const selected = generateDocId === doc.id;
                  return (
                    <Pressable
                      key={doc.id}
                      onPress={() => setGenerateDocId(selected ? null : doc.id)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                    >
                      <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>{doc.fileName}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {generateDocId !== null ? (
                <View className="mt-2">
                  {generated.isLoading ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : generated.isError ? (
                    <Text className="text-sm text-error">
                      {generated.error instanceof Error ? generated.error.message : "Could not generate candidates."}
                    </Text>
                  ) : generated.candidates.length === 0 ? (
                    <Text className="text-sm text-muted">
                      No requirements found in this document. Add items by hand below.
                    </Text>
                  ) : (
                    <>
                      <Pressable
                        onPress={confirmAll}
                        disabled={confirmMutation.isPending}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className="bg-primary px-3 py-2 rounded-full self-start mb-2"
                      >
                        <Text className="text-white text-sm font-semibold">
                          Confirm all ({generated.candidates.length})
                        </Text>
                      </Pressable>
                      {generated.candidates.map((c, i) => (
                        <View key={`${c.title}-${i}`} className="flex-row items-center justify-between py-2 border-b border-border">
                          <View className="flex-1 mr-2">
                            <Text className="text-sm text-foreground">
                              {c.title} ({checklistCategoryLabel(c.category)})
                            </Text>
                            <Text className="text-xs text-muted" numberOfLines={2}>
                              Evidence: {c.evidence}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => confirmCandidate(c)}
                            disabled={confirmMutation.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-primary px-3 py-2 rounded-full"
                          >
                            <Text className="text-white text-sm font-semibold">Confirm</Text>
                          </Pressable>
                        </View>
                      ))}
                    </>
                  )}
                </View>
              ) : null}
            </>
          )}
        </View>

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : (
          grouped.map((group) => (
            <View key={group.category} className="mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">
                {checklistCategoryLabel(group.category)}
              </Text>
              {group.items.map((item) => {
                const urgency = checklistDueUrgency(item.dueAt, item.status);
                const expanded = expandedId === item.id;
                return (
                  <View key={item.id} className="bg-surface rounded-xl p-4 border border-border mb-2">
                    <Pressable onPress={() => setExpandedId(expanded ? null : item.id)} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
                      <View className="flex-row items-center justify-between">
                        <Text className="text-base font-medium text-foreground flex-1 mr-2">{item.title}</Text>
                        <View
                          className="px-2 py-1 rounded-full"
                          style={{
                            backgroundColor:
                              item.status === "done"
                                ? `${colors.success}22`
                                : item.status === "blocked"
                                  ? `${colors.error}22`
                                  : item.status === "na"
                                    ? `${colors.muted}22`
                                    : `${colors.warning}22`,
                          }}
                        >
                          <Text
                            className="text-xs font-medium"
                            style={{
                              color:
                                item.status === "done"
                                  ? colors.success
                                  : item.status === "blocked"
                                    ? colors.error
                                    : colors.foreground,
                            }}
                          >
                            {checklistStatusLabel(item.status)}
                          </Text>
                        </View>
                      </View>
                      {item.dueAt ? (
                        <Text
                          className="text-sm mt-1"
                          style={{
                            color:
                              urgency === "overdue"
                                ? colors.error
                                : urgency === "due_soon"
                                  ? colors.warning
                                  : colors.muted,
                            fontWeight: urgency === "upcoming" || urgency === null ? "normal" : "600",
                          }}
                        >
                          Due {formatDueDate(item.dueAt)}
                          {urgency === "overdue" ? " — overdue" : urgency === "due_soon" ? " — due within 7 days" : ""}
                        </Text>
                      ) : null}
                      {item.detail ? (
                        <Text className="text-sm text-muted mt-1" numberOfLines={expanded ? undefined : 2}>
                          {item.detail}
                        </Text>
                      ) : null}
                    </Pressable>
                    {expanded ? (
                      <View className="mt-3 border-t border-border pt-3">
                        <Text className="text-sm font-medium text-foreground mb-2">Status</Text>
                        <View className="flex-row flex-wrap gap-2 mb-3">
                          {BID_CHECKLIST_STATUSES.map((status) => {
                            const selected = item.status === status;
                            return (
                              <Pressable
                                key={status}
                                onPress={() => setStatus(item, status)}
                                disabled={updateMutation.isPending}
                                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                                className={`px-3 py-1.5 rounded-full border ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                              >
                                <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                                  {checklistStatusLabel(status)}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                        <Pressable
                          onPress={() =>
                            deleteMutation.mutate(
                              { id: item.id },
                              {
                                onSuccess: () => {
                                  setNotice("Checklist item deleted.");
                                  setExpandedId(null);
                                  invalidate();
                                },
                                onError: (err) => setError(err.message || "Could not delete the item."),
                              },
                            )
                          }
                          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        >
                          <Text className="text-sm font-semibold text-error">Delete item</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ))
        )}

        {notice ? (
          <Text className="text-sm mb-3" style={{ color: colors.success }}>
            {notice}
          </Text>
        ) : null}
        {error ? <Text className="text-sm text-error mb-3">{error}</Text> : null}

        <Pressable
          onPress={() => setShowAdd(!showAdd)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-3 rounded-xl items-center mb-3"
        >
          <Text className="text-white font-semibold">{showAdd ? "Hide add form" : "Add checklist item"}</Text>
        </Pressable>
        {showAdd ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm font-medium text-foreground mb-2">Title *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder="e.g. Bid bond (5%)"
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Category</Text>
            <View className="flex-row flex-wrap mb-3">
              {BID_CHECKLIST_CATEGORIES.map((c) => {
                const selected = newCategory === c;
                return (
                  <Pressable
                    key={c}
                    onPress={() => setNewCategory(c)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                  >
                    <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                      {checklistCategoryLabel(c)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-2">Detail / evidence</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3 min-h-[64px]"
              value={newDetail}
              onChangeText={setNewDetail}
              placeholder="What is required, and where it came from"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <Text className="text-sm font-medium text-foreground mb-2">Due date (optional)</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={newDueAt}
              onChangeText={setNewDueAt}
              placeholder="e.g. 2026-12-18 17:00"
              placeholderTextColor={colors.muted}
            />
            <Pressable
              onPress={handleAdd}
              disabled={createMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center"
            >
              {createMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Add item</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
