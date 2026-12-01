/**
 * Follow-up — message detail (Phase 10C) — route `/follow-up/[id]`.
 *
 * Full subject + body, kind / channel / recipient, linked record
 * (client / lead / estimate / invoice / job where present), and the
 * status history (approved by/at, sent at, failure reason).
 *
 * Approve / Decline (owner/admin) and Send follow the hard gate in
 * server/followUp.ts: approve only from draft or pending_approval,
 * decline from draft / pending_approval / approved, send ONLY when
 * approved. When the provider is unconfigured the backend refuses
 * honestly ({sent:false, reason:'not_configured'}) — the screen shows
 * that refusal plainly and the row stays approved; it never shows a
 * fake "sent".
 *
 * Editing (owner/admin, `followUp.update`): the subject and body can
 * be edited while the message is 'draft' or 'pending_approval' — edit
 * mode with Save / Cancel; Save calls update and shows the result.
 * On any other status the fields stay read-only with a plain note
 * (approved: decline and re-draft to change the wording).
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
import {
  canApproveFollowUp,
  canDeclineFollowUp,
  canEditFollowUp,
  canSendFollowUp,
  followUpChannelLabel,
  followUpEditBlockedNote,
  followUpKindLabel,
  followUpSendResultLabel,
  followUpStatusLabel,
  formatCallDate,
  useApproveFollowUp,
  useDeclineFollowUp,
  useFollowUpMessageDetail,
  useSendFollowUp,
  useUpdateFollowUp,
} from "@/lib/phase10c";

export default function FollowUpDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const messageId = parseInt(id || "0", 10);
  const { message, isLoading, notFound, refetch } = useFollowUpMessageDetail(
    Number.isNaN(messageId) ? null : messageId,
  );
  const [sendResult, setSendResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");
  const [saveResult, setSaveResult] = useState<string | null>(null);

  const approveMutation = useApproveFollowUp();
  const declineMutation = useDeclineFollowUp();
  const sendMutation = useSendFollowUp();
  const updateMutation = useUpdateFollowUp();

  const invalidate = () => {
    void utils.followUp.get.invalidate({ id: messageId });
    void utils.followUp.list.invalidate();
    void utils.followUp.pendingCount.invalidate();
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

  if (!message || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Message not found.</Text>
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

  const canApprove = isAdmin && canApproveFollowUp(message.status);
  const canDecline = isAdmin && canDeclineFollowUp(message.status);
  const canSend = isAdmin && canSendFollowUp(message.status);
  const canEdit = isAdmin && canEditFollowUp(message.status);
  const editBlockedNote = followUpEditBlockedNote(message.status);
  const busy =
    approveMutation.isPending || declineMutation.isPending || sendMutation.isPending || updateMutation.isPending;

  const startEditing = () => {
    setEditSubject(message.subject ?? "");
    setEditBody(message.body);
    setSaveResult(null);
    setError(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setEditSubject(message.subject ?? "");
    setEditBody(message.body);
    setEditing(false);
  };

  const handleSaveEdit = () => {
    const body = editBody.trim();
    if (body === "") {
      setError("The message body cannot be empty.");
      return;
    }
    const subject = editSubject.trim();
    updateMutation.mutate(
      { id: messageId, body, subject: subject === "" ? null : subject },
      {
        onSuccess: () => {
          setError(null);
          setSaveResult("Message updated.");
          setEditing(false);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not update the message."),
      },
    );
  };

  const handleApprove = () => {
    confirmAction(
      "Approve this message?",
      "Approving moves it to the approved state. It still is not sent until you tap Send.",
      () =>
        approveMutation.mutate(
          { id: messageId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not approve the message."),
          },
        ),
    );
  };

  const handleDecline = () => {
    confirmAction(
      "Decline this message?",
      "Declined messages are never sent.",
      () =>
        declineMutation.mutate(
          { id: messageId },
          {
            onSuccess: () => {
              setError(null);
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not decline the message."),
          },
        ),
    );
  };

  const handleSend = () => {
    confirmAction(
      "Send this message?",
      `This contacts ${message.recipientAddress} by ${followUpChannelLabel(message.channel)}. If the provider is not configured, nothing goes out and the message stays approved.`,
      () =>
        sendMutation.mutate(
          { id: messageId },
          {
            onSuccess: (result) => {
              setError(null);
              setSendResult(followUpSendResultLabel(result));
              invalidate();
            },
            onError: (err) => setError(err.message || "Could not send the message."),
          },
        ),
    );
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
        <Text className="text-lg font-semibold text-foreground">Follow-up</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-start justify-between mb-1">
          <Text className="text-xl font-bold text-foreground flex-1 mr-3">
            {message.subject ?? followUpKindLabel(message.kind)}
          </Text>
          <View className="px-3 py-1 rounded-full bg-primary/10">
            <Text className="text-xs font-medium text-primary">{followUpKindLabel(message.kind)}</Text>
          </View>
        </View>
        <Text className="text-base font-medium mb-4" style={{ color: colors.warning }}>
          {followUpStatusLabel(message.status)}
        </Text>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Channel</Text>
          <Text className="text-base text-foreground mt-1">{followUpChannelLabel(message.channel)}</Text>
          <Text className="text-sm text-muted mt-3">Recipient</Text>
          <Text className="text-base text-foreground mt-1">{message.recipientAddress}</Text>
          <Text className="text-sm text-muted mt-3">Created</Text>
          <Text className="text-base text-foreground mt-1">{formatCallDate(message.createdAt)}</Text>
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Message</Text>
        {editing ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">Subject</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
              value={editSubject}
              onChangeText={setEditSubject}
              placeholder="Subject (optional)"
              placeholderTextColor={colors.muted}
              maxLength={255}
            />
            <Text className="text-sm text-muted">Body</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 min-h-[120px]"
              value={editBody}
              onChangeText={setEditBody}
              placeholder="Message body"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <View className="flex-row gap-2 mt-3">
              <Pressable
                onPress={handleSaveEdit}
                disabled={busy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-primary py-3 rounded-xl items-center"
              >
                {updateMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-white font-semibold">Save</Text>
                )}
              </Pressable>
              <Pressable
                onPress={cancelEditing}
                disabled={busy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-surface py-3 rounded-xl items-center border border-border"
              >
                <Text className="text-foreground font-semibold">Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{message.body}</Text>
            {canEdit ? (
              <Pressable
                onPress={startEditing}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-3 bg-surface border border-border rounded-xl py-3 items-center"
              >
                <Text className="text-foreground font-semibold">Edit wording</Text>
              </Pressable>
            ) : null}
            {editBlockedNote ? (
              <Text className="text-xs text-muted mt-3">{editBlockedNote}</Text>
            ) : null}
          </View>
        )}

        <Text className="text-base font-semibold text-foreground mb-2">Linked record</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          {message.clientId ? (
            <Pressable
              onPress={() => router.push(`/clients/${message.clientId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <Text className="text-base font-medium text-primary">Client #{message.clientId} →</Text>
            </Pressable>
          ) : null}
          {message.leadId ? (
            <Pressable
              onPress={() => router.push(`/leads/${message.leadId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-2"
            >
              <Text className="text-base font-medium text-primary">Lead #{message.leadId} →</Text>
            </Pressable>
          ) : null}
          {message.estimateId ? (
            <Pressable
              onPress={() => router.push(`/estimates/${message.estimateId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-2"
            >
              <Text className="text-base font-medium text-primary">Estimate #{message.estimateId} →</Text>
            </Pressable>
          ) : null}
          {message.invoiceId ? (
            <Pressable
              onPress={() => router.push(`/invoices/${message.invoiceId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-2"
            >
              <Text className="text-base font-medium text-primary">Invoice #{message.invoiceId} →</Text>
            </Pressable>
          ) : null}
          {message.serviceRequestId ? (
            <Pressable
              onPress={() => router.push(`/requests/${message.serviceRequestId}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-2"
            >
              <Text className="text-base font-medium text-primary">Job #{message.serviceRequestId} →</Text>
            </Pressable>
          ) : null}
          {!message.clientId &&
          !message.leadId &&
          !message.estimateId &&
          !message.invoiceId &&
          !message.serviceRequestId ? (
            <Text className="text-sm text-muted">No linked record.</Text>
          ) : null}
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Status history</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Status</Text>
          <Text className="text-base text-foreground mt-1">{followUpStatusLabel(message.status)}</Text>
          {message.approvedAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Approved</Text>
              <Text className="text-base text-foreground mt-1">
                {formatCallDate(message.approvedAt)}
                {message.approvedByUserId ? ` · by user #${message.approvedByUserId}` : ""}
              </Text>
            </>
          ) : null}
          {message.sentAt ? (
            <>
              <Text className="text-sm text-muted mt-3">Sent</Text>
              <Text className="text-base text-foreground mt-1">
                {formatCallDate(message.sentAt)}
                {message.providerMessageId ? ` · ${message.providerMessageId}` : ""}
              </Text>
            </>
          ) : null}
          {message.failureReason ? (
            <>
              <Text className="text-sm text-muted mt-3">Failure reason</Text>
              <Text className="text-base text-error mt-1">{message.failureReason}</Text>
            </>
          ) : null}
          {!message.approvedAt && !message.sentAt && !message.failureReason ? (
            <Text className="text-sm text-muted mt-1">No approval or send has happened yet.</Text>
          ) : null}
        </View>

        {saveResult ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{saveResult}</Text>
          </View>
        ) : null}
        {sendResult ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{sendResult}</Text>
          </View>
        ) : null}
        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        {!isAdmin ? (
          <Text className="text-sm text-muted mb-4">
            Only an owner or admin can approve, decline or send follow-ups.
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
              {message.status === "approved" ? "Send now" : "Send (needs approval first)"}
            </Text>
          )}
        </Pressable>
        {message.status !== "approved" && message.status !== "sent" ? (
          <Text className="text-sm text-muted mb-4">
            Send is only available once the message is approved. The provider must also be configured —
            otherwise the send is refused and nothing goes out.
          </Text>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
