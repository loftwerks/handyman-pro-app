/**
 * Job document — detail (Phase 10E) — route `/job-documents/[id]`.
 *
 * Full document content read-only (heading, paragraphs, lines with
 * real totals from the job, placeholders + needsReview flagged
 * plainly, excluded lines with the reason), the change-order version
 * + supersedes chain, and the status history (approved by/at, sent
 * at, signed by/at).
 *
 * Approve / Decline / Void / Send / Sign follow the hard gate in
 * server/jobDocuments.ts (approve/decline from draft; void from
 * draft/approved; send ONLY when approved; sign ONLY when sent) and
 * are admin-only. Each sits behind a confirm dialog. Send refuses
 * honestly while email is unconfigured ({sent:false,
 * reason:'not_configured'} — the row stays approved; nothing goes
 * out). "Signed" is STAFF-RECORDED only — no e-signature provider
 * exists, so the screen says so plainly and never presents it as a
 * cryptographic or third-party-verified signature.
 *
 * Export PDF calls jobDocuments.exportPdf and saves via the Phase 2
 * in-app PDF save (lib/save-pdf): web downloads the file, Android
 * asks for a folder, iOS writes to the app's document directory.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import { savePdf } from "@/lib/save-pdf";
import {
  EXPORT_PDF_LABEL,
  STAFF_RECORDED_SIGNATURE_COPY,
  canApproveJobDocument,
  canDeclineJobDocument,
  canSendJobDocument,
  canSignJobDocument,
  canVoidJobDocument,
  changeOrderVersionLabel,
  formatShortDateTime,
  jobDocumentKindLabel,
  jobDocumentSendResultLabel,
  jobDocumentStatusLabel,
  supersedesLabel,
  useApproveJobDocument,
  useDeclineJobDocument,
  useJobDocumentDetail,
  useJobDocuments,
  useSendJobDocument,
  useSignJobDocument,
  useVoidJobDocument,
} from "@/lib/phase10e";

export default function JobDocumentDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const docId = parseInt(id || "0", 10);
  const { document: doc, isLoading, notFound, refetch } = useJobDocumentDetail(
    Number.isNaN(docId) ? null : docId,
  );
  // Same-job documents resolve the supersedes chain both ways (the
  // row this one supersedes, and the row that supersedes this one).
  const { documents: siblingDocs } = useJobDocuments({ jobId: doc?.jobId });
  const [sendResult, setSendResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signerName, setSignerName] = useState("");
  const [savingPdf, setSavingPdf] = useState(false);

  const approveMutation = useApproveJobDocument();
  const declineMutation = useDeclineJobDocument();
  const voidMutation = useVoidJobDocument();
  const sendMutation = useSendJobDocument();
  const signMutation = useSignJobDocument();
  const pdfQuery = trpc.jobDocuments.exportPdf.useQuery({ id: docId }, { enabled: false });

  const invalidate = () => {
    void utils.jobDocuments.get.invalidate({ id: docId });
    void utils.jobDocuments.list.invalidate();
    void refetch();
  };

  const confirmAction = (title: string, body: string, onConfirm: () => void) => {
    Alert.alert(title, body, [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm", onPress: onConfirm },
    ]);
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!doc || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Job document not found.</Text>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 bg-primary px-6 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Go Back</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  const content = doc.content;
  const canApprove = isAdmin && canApproveJobDocument(doc.status);
  const canDecline = isAdmin && canDeclineJobDocument(doc.status);
  const canVoid = isAdmin && canVoidJobDocument(doc.status);
  const canSend = isAdmin && canSendJobDocument(doc.status);
  const canSign = isAdmin && canSignJobDocument(doc.status);
  const busy =
    approveMutation.isPending ||
    declineMutation.isPending ||
    voidMutation.isPending ||
    sendMutation.isPending ||
    signMutation.isPending ||
    savingPdf;
  const superseded = doc.supersedesId != null
    ? siblingDocs.find((d) => d.id === doc.supersedesId) ?? null
    : null;
  const supersededBy = siblingDocs.find((d) => d.supersedesId === doc.id) ?? null;

  const handleApprove = () => {
    confirmAction(
      "Approve this document?",
      "Approving moves it to the approved state. It still is not sent until you tap Send.",
      () =>
        approveMutation.mutate(
          { id: docId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not approve the document."),
          },
        ),
    );
  };

  const handleDecline = () => {
    confirmAction(
      "Decline this document?",
      "Declined documents are void and can never be sent. Generate a new draft to replace it.",
      () =>
        declineMutation.mutate(
          { id: docId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not decline the document."),
          },
        ),
    );
  };

  const handleVoid = () => {
    confirmAction(
      "Void this document?",
      "Void documents can never be sent or signed. Generate a new draft to replace it.",
      () =>
        voidMutation.mutate(
          { id: docId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not void the document."),
          },
        ),
    );
  };

  const handleSend = () => {
    confirmAction(
      "Send this document?",
      "This sends the document by email to the client, with the PDF attached. If email is not configured, nothing goes out and the document stays approved.",
      () =>
        sendMutation.mutate(
          { id: docId },
          {
            onSuccess: (result) => {
              setError(null);
              setSendResult(jobDocumentSendResultLabel(result));
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not send the document."),
          },
        ),
    );
  };

  const handleSign = () => {
    if (!signerName.trim()) {
      setError("Enter the name of the person who signed before recording the signature.");
      return;
    }
    confirmAction(
      "Record this signature?",
      `This records that ${signerName.trim()} signed the document. ${STAFF_RECORDED_SIGNATURE_COPY}`,
      () =>
        signMutation.mutate(
          { id: docId, signerName: signerName.trim() },
          {
            onSuccess: () => {
              setError(null);
              setSignerName("");
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not record the signature."),
          },
        ),
    );
  };

  const handleExportPdf = async () => {
    setSavingPdf(true);
    try {
      const result = await pdfQuery.refetch();
      if (!result.data) throw new Error("Could not generate the document PDF.");
      const saved = await savePdf(result.data.base64, result.data.fileName);
      Alert.alert("PDF Saved", `Saved ${result.data.fileName} to ${saved.location}.`);
    } catch (err) {
      Alert.alert("Save Failed", err instanceof Error ? err.message : "Unknown error");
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
        <Text className="text-lg font-semibold text-foreground">Job document</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-start justify-between mb-1">
          <Text className="text-xl font-bold text-foreground flex-1 mr-3">{doc.title}</Text>
          <View className="px-3 py-1 rounded-full bg-primary/10">
            <Text className="text-xs font-medium text-primary">{jobDocumentStatusLabel(doc.status)}</Text>
          </View>
        </View>
        <Text className="text-base text-muted mb-1">
          {changeOrderVersionLabel(doc.kind, doc.version)} · Job #{doc.jobId} · v{doc.version}
        </Text>
        <Pressable
          onPress={() => router.push(`/requests/${doc.jobId}` as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mb-4"
        >
          <Text className="text-base text-primary font-medium">Open the job →</Text>
        </Pressable>

        {content?.needsReview ? (
          <View className="bg-warning/10 rounded-xl p-4 border border-warning/40 mb-4">
            <Text className="text-base font-semibold text-foreground">Needs review</Text>
            <Text className="text-sm text-muted mt-1">
              This draft uses placeholders for missing job details. Review every placeholder below
              before approving — nothing was invented to fill them.
            </Text>
          </View>
        ) : null}

        {doc.kind === "change_order" ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground mb-2">Version chain</Text>
            <Text className="text-sm text-muted">
              {supersedesLabel(doc.supersedesId, superseded?.version ?? null) ??
                "First change order for this job — it supersedes nothing."}
            </Text>
            {superseded ? (
              <Pressable
                onPress={() => router.push(`/job-documents/${superseded.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-2"
              >
                <Text className="text-base text-primary font-medium">
                  Open {changeOrderVersionLabel(superseded.kind, superseded.version)} →
                </Text>
              </Pressable>
            ) : null}
            {supersededBy ? (
              <>
                <Text className="text-sm text-muted mt-2">
                  Superseded by {changeOrderVersionLabel(supersededBy.kind, supersededBy.version)} (#
                  {supersededBy.id}) — this row stays readable.
                </Text>
                <Pressable
                  onPress={() => router.push(`/job-documents/${supersededBy.id}` as never)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-2"
                >
                  <Text className="text-base text-primary font-medium">
                    Open {changeOrderVersionLabel(supersededBy.kind, supersededBy.version)} →
                  </Text>
                </Pressable>
              </>
            ) : null}
          </View>
        ) : null}

        {!content ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">
              No content stored for this document.
            </Text>
          </View>
        ) : (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">
              {content.heading || jobDocumentKindLabel(doc.kind)}
            </Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              {content.paragraphs.map((paragraph, index) => (
                <Text key={index} className="text-base text-foreground mb-3">
                  {paragraph}
                </Text>
              ))}
              {content.paragraphs.length === 0 ? (
                <Text className="text-sm text-muted">No body text stored for this document.</Text>
              ) : null}
            </View>

            {content.lines.length > 0 ? (
              <>
                <Text className="text-base font-semibold text-foreground mb-2">Lines</Text>
                <View className="bg-surface rounded-xl p-4 border border-border mb-4">
                  {content.lines.map((line, index) => (
                    <View key={index} className="py-2 border-b border-border">
                      <Text className="text-base text-foreground">{line.description}</Text>
                      <Text className="text-sm text-muted mt-1">
                        Qty {line.quantity} × ${line.unitPrice.toFixed(2)} = ${line.total.toFixed(2)}
                      </Text>
                      {line.note ? (
                        <Text className="text-sm text-muted mt-1">{line.note}</Text>
                      ) : null}
                    </View>
                  ))}
                </View>
              </>
            ) : null}

            {content.totals.length > 0 ? (
              <>
                <Text className="text-base font-semibold text-foreground mb-2">Totals</Text>
                <View className="bg-surface rounded-xl p-4 border border-border mb-4">
                  {content.totals.map((total, index) => (
                    <View key={index} className="flex-row items-center justify-between py-2 border-b border-border">
                      <Text className="text-base text-foreground">{total.label}</Text>
                      <Text className="text-base font-semibold text-foreground">{total.value}</Text>
                    </View>
                  ))}
                </View>
              </>
            ) : null}

            {content.placeholders.length > 0 ? (
              <>
                <Text className="text-base font-semibold text-foreground mb-2">
                  Needs review — missing information
                </Text>
                <View className="bg-surface rounded-xl p-4 border border-border mb-4">
                  {content.placeholders.map((placeholder, index) => (
                    <Text key={index} className="text-base text-foreground mb-2">
                      • {placeholder}
                    </Text>
                  ))}
                </View>
              </>
            ) : null}

            {content.excludedLines && content.excludedLines.length > 0 ? (
              <>
                <Text className="text-base font-semibold text-foreground mb-2">Not included</Text>
                <View className="bg-surface rounded-xl p-4 border border-border mb-4">
                  {content.excludedLines.map((excluded, index) => (
                    <Text key={index} className="text-base text-foreground mb-2">
                      • {excluded.description} — {excluded.reason}
                    </Text>
                  ))}
                </View>
              </>
            ) : null}
          </>
        )}

        <Text className="text-base font-semibold text-foreground mb-2">Status history</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Status</Text>
          <Text className="text-base text-foreground mt-1">{jobDocumentStatusLabel(doc.status)}</Text>
          <Text className="text-sm text-muted mt-3">Created</Text>
          <Text className="text-base text-foreground mt-1">{formatShortDateTime(doc.createdAt)}</Text>
          {doc.approvedAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Approved</Text>
              <Text className="text-base text-foreground mt-1">
                {formatShortDateTime(doc.approvedAt)}
                {doc.approvedByUserId ? ` · by user #${doc.approvedByUserId}` : ""}
              </Text>
            </>
          ) : null}
          {doc.sentAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Sent</Text>
              <Text className="text-base text-foreground mt-1">{formatShortDateTime(doc.sentAt)}</Text>
            </>
          ) : null}
          {doc.signedAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Signed</Text>
              <Text className="text-base text-foreground mt-1">
                {formatShortDateTime(doc.signedAt)}
                {doc.signedByName ? ` · by ${doc.signedByName}` : ""}
              </Text>
              <Text className="text-sm text-muted mt-2">{STAFF_RECORDED_SIGNATURE_COPY}</Text>
            </>
          ) : null}
          {!doc.approvedAt && !doc.sentAt && !doc.signedAt ? (
            <Text className="text-sm text-muted mt-1">No approval, send or signature has happened yet.</Text>
          ) : null}
        </View>

        <Pressable
          onPress={handleExportPdf}
          disabled={busy}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-surface py-4 rounded-xl items-center border border-border mb-4"
        >
          {savingPdf ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text className="text-foreground font-semibold">{EXPORT_PDF_LABEL}</Text>
          )}
        </Pressable>
        <Text className="text-sm text-muted mb-4">
          The PDF is rendered from the stored document. On the web it downloads; on Android it
          asks you to pick a folder; on iOS it saves to the app&apos;s document directory.
        </Text>

        {canSign ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">Record a signature</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-sm text-muted">Signer name</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1"
                value={signerName}
                onChangeText={setSignerName}
                placeholder="Name of the person who signed"
                placeholderTextColor={colors.muted}
              />
              <Text className="text-sm text-muted mt-3">{STAFF_RECORDED_SIGNATURE_COPY}</Text>
            </View>
          </>
        ) : null}

        {sendResult ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{sendResult}</Text>
          </View>
        ) : null}
        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        {!isAdmin ? (
          <Text className="text-sm text-muted mb-4">
            Only an owner or admin can approve, decline, void, send or sign job documents.
          </Text>
        ) : null}

        <View className="flex-row gap-2 mb-4">
          <Pressable
            onPress={handleApprove}
            disabled={!canApprove || busy}
            style={({ pressed }) => [{ opacity: pressed || !canApprove ? 0.5 : 0.7 }]}
            className="flex-1 bg-primary py-4 rounded-xl items-center"
          >
            <Text className="text-white font-semibold">Approve</Text>
          </Pressable>
          <Pressable
            onPress={handleDecline}
            disabled={!canDecline || busy}
            style={({ pressed }) => [{ opacity: pressed || !canDecline ? 0.5 : 0.7 }]}
            className="flex-1 bg-surface py-4 rounded-xl items-center border border-border"
          >
            <Text className="text-foreground font-semibold">Decline</Text>
          </Pressable>
          <Pressable
            onPress={handleVoid}
            disabled={!canVoid || busy}
            style={({ pressed }) => [{ opacity: pressed || !canVoid ? 0.5 : 0.7 }]}
            className="flex-1 bg-surface py-4 rounded-xl items-center border border-border"
          >
            <Text className="text-foreground font-semibold">Void</Text>
          </Pressable>
        </View>
        <Pressable
          onPress={handleSend}
          disabled={!canSend || busy}
          style={({ pressed }) => [{ opacity: pressed || !canSend ? 0.5 : 0.7 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {sendMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">
              {doc.status === "approved" ? "Send by email" : "Send (needs approval first)"}
            </Text>
          )}
        </Pressable>
        <Pressable
          onPress={handleSign}
          disabled={!canSign || busy}
          style={({ pressed }) => [{ opacity: pressed || !canSign ? 0.5 : 0.7 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {signMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">
              {doc.status === "sent" ? "Record signature" : "Record signature (needs sent first)"}
            </Text>
          )}
        </Pressable>
        {doc.status !== "approved" && doc.status !== "sent" ? (
          <Text className="text-sm text-muted mb-4">
            Send is only available once the document is approved, and recording a signature only
            once it is sent. No email provider is configured yet — otherwise the send is refused
            and nothing goes out.
          </Text>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
