/**
 * Campaign detail (Phase 9) — route `/campaigns/[id]`.
 *
 * Drafts can be edited (name, tag segment, subject, body). Sending is
 * a HUMAN ACTION with a confirm step — it contacts customers — and the
 * result is reported honestly: when no email/SMS provider is
 * configured the deliveries are recorded as `not_configured` and the
 * campaign note says nothing was actually delivered. Sent campaigns
 * cannot be edited or re-sent. Deliveries list per-client status.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  campaignDeliveryStatusLabel,
  campaignStatusLabel,
  useCampaignDeliveries,
  useSendCampaign,
  useUpdateCampaign,
} from "@/lib/phase9";

export default function CampaignDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const campaignId = parseInt(id || "0", 10);
  const { data: campaign, isLoading } = trpc.campaigns.get.useQuery({ id: campaignId });
  const { deliveries, isLoading: deliveriesLoading, refetch: refetchDeliveries } =
    useCampaignDeliveries(campaign?.status === "sent" ? campaignId : null);
  const { data: tags } = trpc.clients.tags.useQuery(undefined, { retry: false });
  const { data: clients } = trpc.clients.list.useQuery();

  const [name, setName] = useState("");
  const [tagId, setTagId] = useState<number | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sendSummary, setSendSummary] = useState<string | null>(null);

  useEffect(() => {
    if (campaign) {
      setName(campaign.name);
      setTagId(campaign.tagId ?? null);
      setSubject(campaign.subject);
      setBody(campaign.body);
    }
  }, [campaign]);

  const invalidate = () => {
    void utils.campaigns.get.invalidate({ id: campaignId });
    void utils.campaigns.list.invalidate();
    void refetchDeliveries();
  };

  const updateMutation = useUpdateCampaign();
  const sendMutation = useSendCampaign();

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!campaign) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Campaign not found.</Text>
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

  const editable = campaign.status !== "sent" && isAdmin;
  const tagName = (tags ?? []).find((t) => t.id === campaign.tagId)?.name ?? null;

  const handleSend = () => {
    Alert.alert(
      "Send campaign?",
      `This contacts ${tagName ? `clients tagged "${tagName}"` : "all clients"} by email and SMS where contact details exist. Delivery is recorded per client — if no email/SMS provider is configured, deliveries are recorded as not sent and nothing actually goes out. Send anyway?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Send", onPress: () =>
          sendMutation.mutate(
            { id: campaignId },
            {
              onSuccess: (result) => {
                setError(null);
                setSendSummary(result.campaign?.deliveryNote ?? null);
                invalidate();
                const d = result.deliveries;
                Alert.alert(
                  "Campaign sent",
                  `${d.sent} sent, ${d.notConfigured} not sent (no provider configured), ${d.failed} failed, ${d.skipped} skipped (no email or phone).`,
                );
              },
              onError: (err) => setError(err.message || "Could not send the campaign."),
            },
          ),
        },
      ],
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
        <Text className="text-lg font-semibold text-foreground">Campaign</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-xl font-bold text-foreground flex-1 mr-3">{campaign.name}</Text>
          <Text className="text-sm font-medium text-muted">{campaignStatusLabel(campaign.status)}</Text>
        </View>
        {campaign.deliveryNote || sendSummary ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-foreground">{sendSummary ?? campaign.deliveryNote}</Text>
          </View>
        ) : null}

        {editable ? (
          <>
            <Text className="text-sm font-medium text-foreground mb-2">Name</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={name}
              onChangeText={setName}
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Send to</Text>
            <View className="flex-row flex-wrap mb-3">
              <Pressable
                onPress={() => setTagId(null)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${tagId === null ? "bg-primary border-primary" : "bg-surface border-border"}`}
              >
                <Text className={`text-sm font-medium ${tagId === null ? "text-white" : "text-foreground"}`}>All clients</Text>
              </Pressable>
              {(tags ?? []).map((tag) => {
                const selected = tagId === tag.id;
                return (
                  <Pressable
                    key={tag.id}
                    onPress={() => setTagId(tag.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>{tag.name}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-2">Subject</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={subject}
              onChangeText={setSubject}
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Message</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3 min-h-[120px]"
              value={body}
              onChangeText={setBody}
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <Pressable
              onPress={() =>
                updateMutation.mutate(
                  {
                    id: campaignId,
                    name: name.trim(),
                    tagId,
                    subject: subject.trim(),
                    body: body.trim(),
                  },
                  {
                    onSuccess: () => {
                      setError(null);
                      invalidate();
                      Alert.alert("Saved", "Campaign updated.");
                    },
                    onError: (err) => setError(err.message || "Could not save the campaign."),
                  },
                )
              }
              disabled={updateMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center mb-3"
            >
              {updateMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Save changes</Text>
              )}
            </Pressable>
          </>
        ) : (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">Send to</Text>
            <Text className="text-base text-foreground mt-1">
              {tagName ? `Clients tagged "${tagName}"` : "All clients"}
            </Text>
            <Text className="text-sm text-muted mt-3">Subject</Text>
            <Text className="text-base text-foreground mt-1">{campaign.subject}</Text>
            <Text className="text-sm text-muted mt-3">Message</Text>
            <Text className="text-base text-foreground mt-1">{campaign.body}</Text>
            {campaign.status === "sent" ? (
              <Text className="text-sm text-muted mt-3">
                Sent {campaign.sentAt ? new Date(campaign.sentAt).toLocaleString() : ""} — sent
                campaigns cannot be edited or re-sent.
              </Text>
            ) : null}
          </View>
        )}

        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        {campaign.status !== "sent" && isAdmin ? (
          <Pressable
            onPress={handleSend}
            disabled={sendMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center mb-4"
          >
            {sendMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Send campaign</Text>
            )}
          </Pressable>
        ) : null}

        {campaign.status === "sent" ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">Deliveries</Text>
            <View className="bg-surface rounded-xl p-4 border border-border">
              {deliveriesLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : deliveries.length === 0 ? (
                <Text className="text-sm text-muted">No deliveries recorded.</Text>
              ) : (
                deliveries.map((delivery) => {
                  const client = (clients ?? []).find((c) => c.id === delivery.clientId);
                  return (
                    <View key={delivery.id} className="py-2 border-b border-border last:border-b-0">
                      <View className="flex-row justify-between">
                        <Text className="text-sm text-foreground flex-1 mr-2">
                          {client?.name ?? `Client #${delivery.clientId}`} · {delivery.channel}
                        </Text>
                        <Text className="text-sm font-medium text-foreground">
                          {campaignDeliveryStatusLabel(delivery.status)}
                        </Text>
                      </View>
                      {delivery.error ? (
                        <Text className="text-xs text-muted mt-1">{delivery.error}</Text>
                      ) : null}
                    </View>
                  );
                })
              )}
            </View>
          </>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
