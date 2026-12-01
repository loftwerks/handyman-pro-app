/**
 * Outreach drafts (Phase 10B) — route `/bid-board/[id]/outreach`.
 *
 * Drafts by kind (sub/supplier); a draft composer (recipient, subject
 * and body are prefilled with the deterministic template from the
 * backend — createDraft builds it); Approve (owner/admin), Decline
 * (owner/admin), Send (owner/admin, only enabled when approved AND the
 * provider is configured — the backend refuses unconfigured sends
 * honestly and the draft stays approved; that state is shown plainly,
 * never a fake "sent").
 *
 * HONESTY: drafts are deterministic templates, never labelled AI.
 * Channel follows the contact: "@" → email (SendGrid), otherwise SMS
 * (Twilio). No SendGrid/Twilio credentials exist in this environment,
 * so sends are expected to refuse with not_configured until Lord
 * provides them.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  outreachKindLabel,
  outreachStatusLabel,
  outreachSendGate,
  outreachSendResultLabel,
  outreachChannelForContact,
  validateOutreachDraftForm,
  useOutreachDrafts,
  useCreateOutreachDraft,
  useApproveOutreachDraft,
  useDeclineOutreachDraft,
  useSendOutreachDraft,
  type OutreachDraftKind,
} from "@/lib/phase10b";

export default function BidOutreachScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { drafts, isLoading, refetch } = useOutreachDrafts(oppId);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [sendResultByDraft, setSendResultByDraft] = useState<Record<number, string>>({});

  // Composer.
  const [showComposer, setShowComposer] = useState(false);
  const [kind, setKind] = useState<OutreachDraftKind>("sub");
  const [recipientName, setRecipientName] = useState("");
  const [recipientContact, setRecipientContact] = useState("");

  const createMutation = useCreateOutreachDraft();
  const approveMutation = useApproveOutreachDraft();
  const declineMutation = useDeclineOutreachDraft();
  const sendMutation = useSendOutreachDraft();

  const invalidate = () => {
    void refetch();
    void utils.bidOutreach.list.invalidate();
  };

  const handleCreate = () => {
    if (oppId === null) return;
    const errors = validateOutreachDraftForm({ kind, recipientName, recipientContact });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    setError(null);
    createMutation.mutate(
      {
        opportunityId: oppId,
        kind,
        recipientName: recipientName.trim() || null,
        recipientContact: recipientContact.trim() || null,
      },
      {
        onSuccess: (draft) => {
          if (!draft) {
            setError("Draft was created but could not be loaded — try again.");
            invalidate();
            return;
          }
          setNotice(`Draft created — subject and body were filled from the standard template. Review it before approving.`);
          setRecipientName("");
          setRecipientContact("");
          setShowComposer(false);
          setExpandedId(draft.id);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not create the draft."),
      },
    );
  };

  const handleSend = (draftId: number) => {
    setError(null);
    sendMutation.mutate(
      { id: draftId },
      {
        onSuccess: (result) => {
          const label = outreachSendResultLabel(result.result);
          setSendResultByDraft((prev) => ({ ...prev, [draftId]: label }));
          setNotice(
            result.result.sent
              ? `Sent. ${label}`
              : `Not sent. ${label} The draft stays approved — fix the provider setup and try again.`,
          );
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not send the draft."),
      },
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
        <Text className="text-lg font-semibold text-foreground">Outreach Drafts</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Drafts are built from a standard template (subject + body). Nothing is sent without
          owner/admin approval, and sending needs the provider configured — email goes via
          SendGrid, SMS via Twilio. Neither is configured in this environment, so sends will
          honestly report "not sent" until credentials exist.
        </Text>

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : drafts.length === 0 ? (
          <Text className="text-sm text-muted mb-4">No outreach drafts yet.</Text>
        ) : (
          drafts.map((draft) => {
            const gate = outreachSendGate(draft.status);
            const expanded = expandedId === draft.id;
            const channel = outreachChannelForContact(draft.recipientContact);
            const sendResult = sendResultByDraft[draft.id];
            return (
              <View key={draft.id} className="bg-surface rounded-xl p-4 border border-border mb-3">
                <Pressable onPress={() => setExpandedId(expanded ? null : draft.id)} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={2}>
                      {draft.subject}
                    </Text>
                    <View className="px-2 py-1 rounded-full bg-primary/10">
                      <Text className="text-xs font-medium text-primary">{outreachKindLabel(draft.kind)}</Text>
                    </View>
                  </View>
                  <Text className="text-sm text-muted mt-1">
                    To: {draft.recipientName ?? "—"}
                    {draft.recipientContact ? ` · ${draft.recipientContact}` : ""}
                    {channel ? ` (${channel === "email" ? "email" : "SMS"})` : " · no recipient contact"}
                  </Text>
                  <Text
                    className="text-sm mt-1"
                    style={{ color: draft.status === "sent" ? colors.success : colors.foreground }}
                  >
                    {outreachStatusLabel(draft.status)}
                  </Text>
                  {sendResult ? <Text className="text-sm text-warning mt-1">{sendResult}</Text> : null}
                </Pressable>

                {expanded ? (
                  <View className="mt-3 border-t border-border pt-3">
                    <Text className="text-sm text-foreground">{draft.body}</Text>
                    {isAdmin ? (
                      <View className="flex-row flex-wrap gap-2 mt-3">
                        {draft.status === "draft" ? (
                          <Pressable
                            onPress={() =>
                              approveMutation.mutate(
                                { id: draft.id },
                                {
                                  onSuccess: () => {
                                    setNotice("Draft approved — ready to send.");
                                    invalidate();
                                  },
                                  onError: (err) => setError(err.message || "Could not approve the draft."),
                                },
                              )
                            }
                            disabled={approveMutation.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-primary px-3 py-2 rounded-full"
                          >
                            <Text className="text-white text-sm font-semibold">Approve</Text>
                          </Pressable>
                        ) : null}
                        {draft.status === "draft" || draft.status === "approved" ? (
                          <Pressable
                            onPress={() =>
                              declineMutation.mutate(
                                { id: draft.id },
                                {
                                  onSuccess: () => {
                                    setNotice("Draft declined.");
                                    invalidate();
                                  },
                                  onError: (err) => setError(err.message || "Could not decline the draft."),
                                },
                              )
                            }
                            disabled={declineMutation.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-surface px-3 py-2 rounded-full border border-border"
                          >
                            <Text className="text-foreground text-sm font-semibold">Decline</Text>
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => handleSend(draft.id)}
                          disabled={!gate.canSend || sendMutation.isPending}
                          style={({ pressed }) => [{ opacity: pressed || !gate.canSend ? 0.7 : 1 }]}
                          className="bg-primary px-3 py-2 rounded-full"
                        >
                          {sendMutation.isPending ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text className="text-white text-sm font-semibold">Send</Text>
                          )}
                        </Pressable>
                      </View>
                    ) : (
                      <Text className="text-sm text-muted mt-3">Approve / decline / send need an owner/admin.</Text>
                    )}
                    {!gate.canSend && draft.status !== "sent" ? (
                      <Text className="text-sm text-muted mt-2">{gate.reason}.</Text>
                    ) : null}
                    {draft.status === "approved" ? (
                      <Text className="text-sm text-warning mt-2">
                        Approved, but the provider is not configured in this environment — sending
                        will report "not sent" with the missing setup named.
                      </Text>
                    ) : null}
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

        <Pressable
          onPress={() => setShowComposer(!showComposer)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-3 rounded-xl items-center mb-3"
        >
          <Text className="text-white font-semibold">{showComposer ? "Hide composer" : "New outreach draft"}</Text>
        </Pressable>
        {showComposer ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted mb-3">
              Subject and body are prefilled by the backend from the standard template (opportunity
              + takeoff lines + reply-by date). Fill in the recipient to create the draft.
            </Text>
            <Text className="text-sm font-medium text-foreground mb-2">Kind *</Text>
            <View className="flex-row flex-wrap mb-3">
              {(["sub", "supplier"] as OutreachDraftKind[]).map((k) => {
                const selected = kind === k;
                return (
                  <Pressable
                    key={k}
                    onPress={() => setKind(k)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                  >
                    <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                      {outreachKindLabel(k)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-2">Recipient name</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={recipientName}
              onChangeText={setRecipientName}
              placeholder="e.g. Great Lakes Builders"
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">
              Recipient contact (email for SendGrid, phone for Twilio SMS)
            </Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={recipientContact}
              onChangeText={setRecipientContact}
              placeholder="e.g. bids@example.com or +13135550100"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
            />
            <Pressable
              onPress={handleCreate}
              disabled={createMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center"
            >
              {createMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Create draft</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
