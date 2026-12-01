/**
 * Bid documents (Phase 10B) — route `/bid-board/[id]/documents`.
 *
 * Lists the opportunity's documents with kind + extraction status,
 * "Extract text" per doc, "View text" (the stored extractedText),
 * and the deterministic candidate generators: "Takeoff candidates"
 * and "Checklist candidates" show candidates with per-candidate
 * Confirm buttons — nothing auto-creates rows.
 *
 * UPLOAD: the backend upload is tRPC base64 (bidDocs.upload, the
 * jobPhotos.add pattern — PDF or plain text/markdown, 25 MB max).
 * The app has no document picker installed (expo-document-picker is
 * not a dependency), so PDF files cannot be picked from the device.
 * Upload here is pasted/typed text saved as a .txt document; the
 * screen says so plainly. PDFs already on the server (e.g. the seeded
 * solicitation) work fully.
 *
 * HONESTY: extractedText null = never extracted; empty text =
 * extraction ran and found nothing ("no extractable text — scanned
 * document?"). Candidates are deterministic rules, never labelled AI.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  BID_DOCUMENT_KINDS,
  bidDocumentKindLabel,
  extractionStatus,
  extractionStatusLabel,
  encodeTextToBase64,
  useBidDocuments,
  useUploadBidDocument,
  useExtractBidDocumentText,
  useDeleteBidDocument,
  useTakeoffCandidates,
  useGenerateChecklistFromSolicitation,
  useCreateBidTakeoff,
  useConfirmChecklistCandidates,
  type BidDocument,
  type BidDocumentKind,
  type TakeoffCandidate,
  type ChecklistCandidate,
} from "@/lib/phase10b";

export default function BidDocumentsScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const utils = trpc.useUtils();

  const { documents, isLoading, refetch } = useBidDocuments(oppId);
  const [viewTextId, setViewTextId] = useState<number | null>(null);
  const [candidateDocId, setCandidateDocId] = useState<number | null>(null);
  const [candidateMode, setCandidateMode] = useState<"takeoff" | "checklist" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Upload form (pasted text → .txt document).
  const [showUpload, setShowUpload] = useState(false);
  const [uploadKind, setUploadKind] = useState<BidDocumentKind>("solicitation");
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadText, setUploadText] = useState("");

  const uploadMutation = useUploadBidDocument();
  const extractMutation = useExtractBidDocumentText();
  const deleteMutation = useDeleteBidDocument();
  const createTakeoff = useCreateBidTakeoff();
  const confirmChecklist = useConfirmChecklistCandidates();

  const takeoffCandidates = useTakeoffCandidates(
    candidateMode === "takeoff" ? candidateDocId : null,
  );
  const checklistCandidates = useGenerateChecklistFromSolicitation(
    candidateMode === "checklist" ? candidateDocId : null,
  );

  const invalidate = () => {
    void refetch();
    void utils.bidDocs.list.invalidate();
  };

  const handleUpload = () => {
    if (oppId === null) return;
    if (uploadText.trim().length === 0) {
      setError("Paste the document text first — an empty document is never uploaded.");
      return;
    }
    const fileName = uploadFileName.trim() || `${uploadKind}-${Date.now()}.txt`;
    setError(null);
    uploadMutation.mutate(
      {
        opportunityId: oppId,
        kind: uploadKind,
        fileName: fileName.endsWith(".txt") ? fileName : `${fileName}.txt`,
        base64: encodeTextToBase64(uploadText),
        contentType: "text/plain",
      },
      {
        onSuccess: (doc) => {
          setNotice(`Uploaded ${doc.fileName}. Extraction has not run yet — use "Extract text".`);
          setUploadText("");
          setUploadFileName("");
          setShowUpload(false);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not upload the document."),
      },
    );
  };

  const handleExtract = (doc: BidDocument) => {
    setError(null);
    extractMutation.mutate(
      { id: doc.id },
      {
        onSuccess: (result) => {
          setNotice(
            result.text.trim().length === 0
              ? "Extraction ran and found no text — scanned document? Enter quantities and checklist items by hand."
              : `Extracted ${result.text.length} characters${result.pageCount ? ` across ${result.pageCount} page(s)` : ""}.`,
          );
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not extract text."),
      },
    );
  };

  const handleDelete = (doc: BidDocument) => {
    Alert.alert("Delete document", `Delete ${doc.fileName}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          deleteMutation.mutate(
            { id: doc.id },
            {
              onSuccess: () => {
                setNotice("Document deleted.");
                invalidate();
              },
              onError: (err) =>
                setError(
                  err.message ||
                    "Could not delete the document. It may be referenced by takeoff or checklist rows — remove those first.",
                ),
            },
          ),
      },
    ]);
  };

  const confirmTakeoffCandidate = (candidate: TakeoffCandidate) => {
    if (oppId === null || candidateDocId === null) return;
    createTakeoff.mutate(
      {
        opportunityId: oppId,
        documentId: candidateDocId,
        label: candidate.label,
        quantity: candidate.quantity,
        unit: candidate.unit,
      },
      {
        onSuccess: () => {
          setNotice(`Takeoff added: ${candidate.label} — ${candidate.quantity} ${candidate.unit}. Price it from the Takeoff screen.`);
          void utils.bidTakeoffs.list.invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the takeoff."),
      },
    );
  };

  const confirmChecklistCandidate = (candidate: ChecklistCandidate) => {
    if (oppId === null || candidateDocId === null) return;
    confirmChecklist.mutate(
      {
        opportunityId: oppId,
        items: [
          {
            category: candidate.category,
            title: candidate.title,
            detail: candidate.detail,
            dueAt: candidate.dueAt,
            sourceDocumentId: candidateDocId,
          },
        ],
      },
      {
        onSuccess: () => {
          setNotice(`Checklist item added: ${candidate.title}.`);
          void utils.bidChecklist.list.invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the checklist item."),
      },
    );
  };

  const busy = uploadMutation.isPending || extractMutation.isPending || deleteMutation.isPending;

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
        <Text className="text-lg font-semibold text-foreground">Bid Documents</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Documents for opportunity #{oppId}. Text extraction only reads embedded text — a scanned
          PDF returns no text, and its quantities must be entered by hand.
        </Text>

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : documents.length === 0 ? (
          <Text className="text-sm text-muted mb-4">No documents yet. Upload the solicitation or plans below.</Text>
        ) : (
          documents.map((doc) => {
            const status = extractionStatus(doc.extractedText);
            const showingText = viewTextId === doc.id;
            const showingCandidates = candidateDocId === doc.id && candidateMode !== null;
            return (
              <View key={doc.id} className="bg-surface rounded-xl p-4 border border-border mb-3">
                <View className="flex-row items-center justify-between">
                  <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={2}>
                    {doc.fileName}
                  </Text>
                  <View className="px-2 py-1 rounded-full bg-primary/10">
                    <Text className="text-xs font-medium text-primary">{bidDocumentKindLabel(doc.kind)}</Text>
                  </View>
                </View>
                <Text className="text-sm mt-1" style={{ color: status === "no_text" ? colors.warning : colors.muted }}>
                  {extractionStatusLabel(status)}
                  {doc.pageCount ? ` · ${doc.pageCount} page(s)` : ""}
                  {doc.sizeBytes ? ` · ${(doc.sizeBytes / 1024).toFixed(1)} KB` : ""}
                </Text>

                {showingText ? (
                  <View className="bg-background rounded-lg p-3 mt-3 border border-border">
                    <Text className="text-sm text-foreground">
                      {doc.extractedText && doc.extractedText.trim().length > 0
                        ? doc.extractedText
                        : "No extracted text on this document."}
                    </Text>
                  </View>
                ) : null}

                <View className="flex-row flex-wrap gap-2 mt-3">
                  <Pressable
                    onPress={() => handleExtract(doc)}
                    disabled={busy}
                    style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
                    className="bg-primary px-3 py-2 rounded-full"
                  >
                    <Text className="text-white text-sm font-semibold">Extract text</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setViewTextId(showingText ? null : doc.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="bg-surface px-3 py-2 rounded-full border border-border"
                  >
                    <Text className="text-foreground text-sm font-semibold">{showingText ? "Hide text" : "View text"}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setCandidateDocId(doc.id);
                      setCandidateMode(candidateMode === "takeoff" && candidateDocId === doc.id ? null : "takeoff");
                    }}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="bg-surface px-3 py-2 rounded-full border border-border"
                  >
                    <Text className="text-foreground text-sm font-semibold">Takeoff candidates</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setCandidateDocId(doc.id);
                      setCandidateMode(candidateMode === "checklist" && candidateDocId === doc.id ? null : "checklist");
                    }}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="bg-surface px-3 py-2 rounded-full border border-border"
                  >
                    <Text className="text-foreground text-sm font-semibold">Checklist candidates</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => handleDelete(doc)}
                    disabled={busy}
                    style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
                    className="bg-surface px-3 py-2 rounded-full border border-border"
                  >
                    <Text className="text-sm font-semibold text-error">Delete</Text>
                  </Pressable>
                </View>

                {showingCandidates && candidateMode === "takeoff" ? (
                  <View className="mt-3 border-t border-border pt-3">
                    <Text className="text-sm font-semibold text-foreground mb-2">
                      Takeoff candidates (deterministic — review each one)
                    </Text>
                    {takeoffCandidates.isLoading ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : takeoffCandidates.isError ? (
                      <Text className="text-sm text-error">
                        {takeoffCandidates.error instanceof Error
                          ? takeoffCandidates.error.message
                          : "Could not load candidates."}
                      </Text>
                    ) : takeoffCandidates.candidates.length === 0 ? (
                      <Text className="text-sm text-muted">
                        No quantities found in this document. Quantities written as words, in tables, or in
                        units outside the list (TON, GAL, ROLL) are not detected.
                      </Text>
                    ) : (
                      takeoffCandidates.candidates.map((c, i) => (
                        <View key={`${c.label}-${i}`} className="flex-row items-center justify-between py-2 border-b border-border">
                          <View className="flex-1 mr-2">
                            <Text className="text-sm text-foreground">
                              {c.label} — {c.quantity} {c.unit} ({c.confidence} confidence)
                            </Text>
                            <Text className="text-xs text-muted" numberOfLines={2}>
                              From: {c.sourceLine}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => confirmTakeoffCandidate(c)}
                            disabled={createTakeoff.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-primary px-3 py-2 rounded-full"
                          >
                            <Text className="text-white text-sm font-semibold">Confirm</Text>
                          </Pressable>
                        </View>
                      ))
                    )}
                  </View>
                ) : null}

                {showingCandidates && candidateMode === "checklist" ? (
                  <View className="mt-3 border-t border-border pt-3">
                    <Text className="text-sm font-semibold text-foreground mb-2">
                      Checklist candidates (deterministic — review each one)
                    </Text>
                    {checklistCandidates.isLoading ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : checklistCandidates.isError ? (
                      <Text className="text-sm text-error">
                        {checklistCandidates.error instanceof Error
                          ? checklistCandidates.error.message
                          : "Could not load candidates."}
                      </Text>
                    ) : checklistCandidates.candidates.length === 0 ? (
                      <Text className="text-sm text-muted">
                        No requirements found in this document. Dates split across lines or requirements
                        stated only in an attached form are not detected.
                      </Text>
                    ) : (
                      checklistCandidates.candidates.map((c, i) => (
                        <View key={`${c.title}-${i}`} className="flex-row items-center justify-between py-2 border-b border-border">
                          <View className="flex-1 mr-2">
                            <Text className="text-sm text-foreground">
                              {c.title} ({c.category})
                            </Text>
                            <Text className="text-xs text-muted" numberOfLines={2}>
                              Evidence: {c.evidence}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => confirmChecklistCandidate(c)}
                            disabled={confirmChecklist.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-primary px-3 py-2 rounded-full"
                          >
                            <Text className="text-white text-sm font-semibold">Confirm</Text>
                          </Pressable>
                        </View>
                      ))
                    )}
                  </View>
                ) : null}
              </View>
            );
          })
        )}

        {notice ? (
          <Text className="text-sm mb-3" style={{ color: colors.success }}>
            {notice}
          </Text>
        ) : null}
        {error ? <Text className="text-sm text-error mb-3">{error}</Text> : null}

        {/* Upload (pasted text) */}
        <Pressable
          onPress={() => setShowUpload(!showUpload)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-3 rounded-xl items-center mb-3"
        >
          <Text className="text-white font-semibold">{showUpload ? "Hide upload" : "Upload document (paste text)"}</Text>
        </Pressable>
        {showUpload ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted mb-3">
              No file picker is available in this app, so documents are uploaded as pasted text
              (.txt). PDF files cannot be picked from the device — add them from a computer or use
              the text of the solicitation here.
            </Text>
            <Text className="text-sm font-medium text-foreground mb-2">Kind</Text>
            <View className="flex-row flex-wrap mb-3">
              {BID_DOCUMENT_KINDS.map((k) => {
                const selected = uploadKind === k;
                return (
                  <Pressable
                    key={k}
                    onPress={() => setUploadKind(k)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
                  >
                    <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                      {bidDocumentKindLabel(k)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-2">File name (optional)</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={uploadFileName}
              onChangeText={setUploadFileName}
              placeholder="e.g. solicitation.txt"
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Document text *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3 min-h-[160px]"
              value={uploadText}
              onChangeText={setUploadText}
              placeholder="Paste the solicitation or plan text here"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <Pressable
              onPress={handleUpload}
              disabled={uploadMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center"
            >
              {uploadMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Upload as .txt</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
