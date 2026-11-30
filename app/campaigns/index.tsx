/**
 * Marketing campaigns (Phase 9) — route `/campaigns`.
 *
 * Staff can read the list; creating is admin-only (`campaigns.create`
 * is an admin procedure). New campaign: name, tag segment (a Phase 5
 * client tag — or all clients when no tag is picked), subject, body.
 * Sending happens from the campaign detail screen, with a confirm
 * step — it contacts customers. The source report at the bottom shows
 * leads by source (reuses existing leads data; no new tracking).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  campaignStatusLabel,
  leadSourceLabel,
  useCampaigns,
  useCreateCampaign,
  useLeadSourceReport,
} from "@/lib/phase9";

export default function CampaignsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { campaigns, featureEnabled, isLoading, isError, error } = useCampaigns();
  const { report, isLoading: reportLoading } = useLeadSourceReport();
  const { data: tags } = trpc.clients.tags.useQuery(undefined, { retry: false });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [tagId, setTagId] = useState<number | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useCreateCampaign();

  const handleCreate = () => {
    if (!name.trim()) {
      setFormError("Give the campaign a name.");
      return;
    }
    if (!subject.trim()) {
      setFormError("Add a subject.");
      return;
    }
    if (!body.trim()) {
      setFormError("Write the message body.");
      return;
    }
    setFormError(null);
    createMutation.mutate(
      {
        name: name.trim(),
        tagId,
        subject: subject.trim(),
        body: body.trim(),
      },
      {
        onSuccess: (campaign) => {
          setFormError(null);
          setShowForm(false);
          setName("");
          setTagId(null);
          setSubject("");
          setBody("");
          void utils.campaigns.list.invalidate();
          Alert.alert("Campaign created", `"${campaign?.name ?? "Campaign"}" is a draft. Open it to send.`, [
            { text: "Stay", style: "cancel" },
            { text: "Open", onPress: () => campaign && router.push(`/campaigns/${campaign.id}` as never) },
          ]);
        },
        onError: (err) => setFormError(err.message || "Could not create the campaign."),
      },
    );
  };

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
        <Text className="text-lg font-semibold text-foreground">Campaigns</Text>
        {isAdmin ? (
          <Pressable
            onPress={() => setShowForm((v) => !v)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary w-10 h-10 rounded-full items-center justify-center"
          >
            <IconSymbol name="plus" size={24} color="#FFFFFF" />
          </Pressable>
        ) : (
          <View className="w-10" />
        )}
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!featureEnabled ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              Campaigns are disabled for this business. An admin can re-enable them in feature
              flags.
            </Text>
          </View>
        ) : null}
        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load campaigns."}
          </Text>
        ) : null}

        {showForm && isAdmin ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground mb-3">New campaign</Text>
            <Text className="text-sm font-medium text-foreground mb-2">Name *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={name}
              onChangeText={setName}
              placeholder="e.g. Spring maintenance check-in"
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Send to</Text>
            <View className="flex-row flex-wrap mb-3">
              <Pressable
                onPress={() => setTagId(null)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${tagId === null ? "bg-primary border-primary" : "bg-background border-border"}`}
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
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {tag.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-2">Subject *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={subject}
              onChangeText={setSubject}
              placeholder="Subject line"
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Message *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3 min-h-[120px]"
              value={body}
              onChangeText={setBody}
              placeholder="Write the message…"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            {formError ? <Text className="text-sm text-error mb-3">{formError}</Text> : null}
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

        {campaigns.length === 0 ? (
          <Text className="text-base text-muted">
            No campaigns yet. Create one to reach clients by email or SMS — sending is a deliberate
            step from the campaign itself.
          </Text>
        ) : (
          campaigns.map((campaign) => (
            <Pressable
              key={campaign.id}
              onPress={() => router.push(`/campaigns/${campaign.id}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="flex-row justify-between">
                <Text className="text-base font-semibold text-foreground flex-1 mr-2">
                  {campaign.name}
                </Text>
                <Text className="text-sm font-medium text-muted">
                  {campaignStatusLabel(campaign.status)}
                </Text>
              </View>
              <Text className="text-sm text-muted mt-1">{campaign.subject}</Text>
              <Text className="text-xs text-muted mt-1">
                {campaign.sentAt
                  ? `Sent ${new Date(campaign.sentAt).toLocaleString()}`
                  : `Created ${campaign.createdAt ? new Date(campaign.createdAt).toLocaleDateString() : ""}`}
              </Text>
              {campaign.deliveryNote ? (
                <Text className="text-xs text-muted mt-1">{campaign.deliveryNote}</Text>
              ) : null}
            </Pressable>
          ))
        )}

        <Text className="text-base font-semibold text-foreground mt-5 mb-2">Leads by source</Text>
        <View className="bg-surface rounded-xl p-4 border border-border">
          {reportLoading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : !report || report.counts.length === 0 ? (
            <Text className="text-sm text-muted">No leads yet.</Text>
          ) : (
            <>
              {report.counts.map((row) => (
                <View key={row.source} className="flex-row justify-between py-1">
                  <Text className="text-sm text-foreground">{leadSourceLabel(row.source)}</Text>
                  <Text className="text-sm font-medium text-foreground">{row.count}</Text>
                </View>
              ))}
              <View className="flex-row justify-between py-1 border-t border-border mt-1 pt-2">
                <Text className="text-sm font-semibold text-foreground">Total</Text>
                <Text className="text-sm font-semibold text-foreground">{report.total}</Text>
              </View>
            </>
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
