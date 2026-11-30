/**
 * Portal — messages (Phase 5) — route `/portal/messages`.
 *
 * Two-way messaging with the business: `portal.myMessages` lists the
 * thread, `portal.sendMessage` sends a message to the business.
 * Direction is presented from the CUSTOMER's perspective (the portal
 * is the customer's view): "outbound" messages are the customer's own
 * (right-aligned); "inbound" are from the business (left-aligned).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatShortDate } from "@/lib/phase5";

function PortalSignInPrompt() {
  const router = useRouter();
  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center px-6">
      <Text className="text-lg text-muted text-center">Please sign in to the customer portal first.</Text>
      <Pressable
        onPress={() => router.push("/portal" as any)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="mt-4 bg-primary px-6 py-3 rounded-full"
      >
        <Text className="text-white font-semibold">Go to Sign In</Text>
      </Pressable>
    </ScreenContainer>
  );
}

export default function PortalMessagesScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [body, setBody] = useState("");

  const { data: me, isLoading: meLoading } = trpc.portal.me.useQuery(undefined, { retry: false });
  const { data: messages, isLoading } = trpc.portal.myMessages.useQuery(undefined, {
    enabled: !!me,
  });

  const sendMutation = trpc.portal.sendMessage.useMutation({
    onSuccess: () => {
      setBody("");
      void utils.portal.myMessages.invalidate();
    },
  });

  const handleSend = () => {
    if (!body.trim()) return;
    sendMutation.mutate({ body: body.trim() });
  };

  if (meLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }
  if (!me) return <PortalSignInPrompt />;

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
        <Text className="text-lg font-semibold text-foreground">Messages</Text>
        <View className="w-10" />
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        {isLoading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <ScrollView className="flex-1 px-4 py-4" showsVerticalScrollIndicator={false}>
            {messages && messages.length > 0 ? (
              messages.map((message) => {
                const mine = message.direction === "outbound";
                return (
                  <View key={message.id} className={`mb-3 ${mine ? "items-end" : "items-start"}`}>
                    <View
                      className={`max-w-[80%] px-4 py-3 rounded-2xl ${
                        mine ? "bg-primary rounded-br-sm" : "bg-surface border border-border rounded-bl-sm"
                      }`}
                    >
                      <Text className={`text-base ${mine ? "text-white" : "text-foreground"}`}>
                        {message.body}
                      </Text>
                      <Text
                        className={`text-xs mt-1 ${mine ? "text-white/70" : "text-muted"}`}
                      >
                        {formatShortDate(message.createdAt)}
                      </Text>
                    </View>
                  </View>
                );
              })
            ) : (
              <View className="py-20 items-center">
                <IconSymbol name="message.fill" size={48} color={colors.muted} />
                <Text className="text-base text-muted mt-3">No messages yet</Text>
                <Text className="text-sm text-muted mt-1 text-center px-8">
                  Send a message to the business below — for example to ask about an appointment
                  or a quote.
                </Text>
              </View>
            )}
            <View className="h-4" />
          </ScrollView>
        )}

        <View className="flex-row items-center px-4 py-3 border-t border-border">
          <TextInput
            className="flex-1 bg-surface border border-border rounded-full px-4 py-3 text-base text-foreground"
            value={body}
            onChangeText={setBody}
            placeholder="Message the business…"
            placeholderTextColor={colors.muted}
            multiline
            returnKeyType="send"
            onSubmitEditing={handleSend}
          />
          <Pressable
            onPress={handleSend}
            disabled={!body.trim() || sendMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary w-11 h-11 rounded-full items-center justify-center ml-2"
          >
            {sendMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <IconSymbol name="paperplane.fill" size={20} color="#FFFFFF" />
            )}
          </Pressable>
        </View>
        {sendMutation.isError ? (
          <Text className="px-4 pb-2 text-sm text-error">
            {sendMutation.error?.message || "Failed to send message"}
          </Text>
        ) : null}
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}
