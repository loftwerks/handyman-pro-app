/**
 * Follow-up — approval queue (Phase 10C) — route `/follow-up`.
 *
 * The owner's inbox for outbound messages: pending approvals first,
 * then newest first, with kind filter chips. Each row shows the kind
 * badge, channel, recipient and status badge. The header count comes
 * from `followUp.pendingCount` — rows in 'pending_approval'.
 *
 * Nothing is sent from here — sending happens only from the message
 * detail, only for approved rows, and only through the backend gate.
 * Drafts here are deterministic templates, never labelled AI.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route;
 * no public exemption).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  FOLLOW_UP_KINDS,
  followUpChannelLabel,
  followUpKindLabel,
  followUpStatusLabel,
  formatCallDate,
  pendingCountLabel,
  sortFollowUpMessages,
  useFollowUpMessages,
  usePendingFollowUpCount,
  type FollowUpKind,
  type OutboundMessage,
} from "@/lib/phase10c";

type Filter = FollowUpKind | "all";

function MessageRow({ message }: { message: OutboundMessage }) {
  const router = useRouter();
  const colors = useColors();
  const isPending = message.status === "pending_approval";

  return (
    <Pressable
      onPress={() => router.push(`/follow-up/${message.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className={`rounded-xl p-4 border mb-3 ${
        isPending ? "bg-warning/10 border-warning/40" : "bg-surface border-border"
      }`}
    >
      <View className="flex-row items-start justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={2}>
          {message.subject ?? followUpKindLabel(message.kind)}
        </Text>
        <View className="px-3 py-1 rounded-full bg-primary/10">
          <Text className="text-xs font-medium text-primary">{followUpKindLabel(message.kind)}</Text>
        </View>
      </View>
      <Text className="text-sm text-muted mt-1">
        {followUpChannelLabel(message.channel)} → {message.recipientAddress}
      </Text>
      <View className="flex-row items-center justify-between mt-2">
        <Text
          className="text-sm font-medium"
          style={{ color: isPending ? colors.warning : colors.foreground }}
        >
          {followUpStatusLabel(message.status)}
        </Text>
        <Text className="text-sm text-muted">{formatCallDate(message.createdAt)}</Text>
      </View>
      <Text className="text-sm text-muted mt-1" numberOfLines={2}>
        {message.body}
      </Text>
    </Pressable>
  );
}

export default function FollowUpScreen() {
  const router = useRouter();
  const colors = useColors();
  const [filter, setFilter] = useState<Filter>("all");

  const { messages, isLoading, isError, error } = useFollowUpMessages();
  const { count: pendingCount } = usePendingFollowUpCount();
  const visible = sortFollowUpMessages(
    filter === "all" ? messages : messages.filter((m) => m.kind === filter),
  );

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
        <Text className="text-lg font-semibold text-foreground">Follow-up approvals</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-base font-semibold text-foreground">{pendingCountLabel(pendingCount)}</Text>
          <Text className="text-sm text-muted">Nothing goes out without owner approval.</Text>
        </View>

        <View className="flex-row flex-wrap mb-4">
          {(["all", ...FOLLOW_UP_KINDS] as Filter[]).map((value) => {
            const selected = filter === value;
            return (
              <Pressable
                key={value}
                onPress={() => setFilter(value)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {value === "all" ? "All" : followUpKindLabel(value)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load the approval queue."}
          </Text>
        ) : visible.length === 0 ? (
          <Text className="text-base text-muted">
            {messages.length === 0
              ? "No follow-up messages yet. Automated follow-ups land here for approval when the owner-approval gate is on."
              : "No messages match this filter."}
          </Text>
        ) : (
          visible.map((message) => <MessageRow key={message.id} message={message} />)
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
