/**
 * Public invite accept (Phase 8) — route `/invite?token=<token>`.
 *
 * A team member invited from the Team screen opens the one-time link
 * (`/invite?token=…`), sets their name + password, and joins that
 * business via `tenancy.acceptInvite` — then is logged straight in.
 * The token itself is never displayed, and a bad/expired token gets
 * the same generic message whether or not it exists.
 *
 * Public: the root layout exempts the "invite" segment from the staff
 * login redirect, like `/book` and `/signup`.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { storeSessionAndFetchMe, useAcceptInvite } from "@/lib/phase8";

export default function InviteAcceptScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const inviteToken = Array.isArray(token) ? token[0] : token;

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);

  const acceptMutation = useAcceptInvite();

  const canSubmit =
    Boolean(inviteToken) && name.trim().length > 0 && password.length >= 8 && !acceptMutation.isPending && !finishing;

  const handleAccept = () => {
    if (!canSubmit || !inviteToken) return;
    setError(null);
    acceptMutation.mutate(
      { token: inviteToken, name: name.trim(), password },
      {
        onSuccess: async (result) => {
          setFinishing(true);
          try {
            await storeSessionAndFetchMe(result.token, utils);
            router.replace("/(tabs)");
          } catch {
            router.replace("/login");
          } finally {
            setFinishing(false);
          }
        },
        onError: (err) => {
          setError(err.message || "This invitation is invalid or has expired.");
        },
      },
    );
  };

  if (!inviteToken) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-2xl font-bold text-foreground text-center">Invitation link incomplete</Text>
          <Text className="text-base text-muted mt-3 text-center">
            This invitation link is missing its token. Please use the full link from
            your invitation.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View className="px-4 py-6 max-w-[560px] w-full self-center">
          <Text className="text-3xl font-bold text-foreground">Join your team</Text>
          <Text className="text-base text-muted mt-2">
            You&apos;ve been invited to join a HandyPro business. Set your name and
            password to accept.
          </Text>

          <View className="mt-6">
            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">
                Your name <Text className="text-error">*</Text>
              </Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={name}
                onChangeText={setName}
                placeholder="Full name"
                placeholderTextColor={colors.muted}
                autoCorrect={false}
              />
            </View>

            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">
                Password <Text className="text-error">*</Text>
              </Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={password}
                onChangeText={setPassword}
                placeholder="At least 8 characters"
                placeholderTextColor={colors.muted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

            <Pressable
              onPress={handleAccept}
              disabled={!canSubmit}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`py-4 rounded-xl items-center ${
                canSubmit ? "bg-primary" : "bg-surface border border-border"
              }`}
            >
              {acceptMutation.isPending || finishing ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className={`font-semibold ${canSubmit ? "text-white" : "text-muted"}`}>
                  Accept invitation
                </Text>
              )}
            </Pressable>

            <Pressable
              onPress={() => router.push("/login" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-4 items-center"
            >
              <Text className="text-sm text-primary font-medium">
                Already have an account? Sign in
              </Text>
            </Pressable>
          </View>

          <View className="h-12" />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}
