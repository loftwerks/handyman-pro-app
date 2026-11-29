import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

/**
 * Portal password-reset request (Phase 0).
 * No email provider exists yet, so the reset link is logged on the server
 * and listed for the business owner (portal.listResetRequests) — the owner
 * hands the link to the client. The screen therefore never promises an
 * email is on its way, and never reveals whether the address has an account.
 */
export default function PortalForgotPasswordScreen() {
  const router = useRouter();
  const colors = useColors();
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const resetMutation = trpc.portal.requestReset.useMutation({
    onSuccess: () => setSubmitted(true),
    onError: () => setSubmitted(true),
  });

  const handleSubmit = () => {
    if (!email.trim()) return;
    resetMutation.mutate({ email: email.trim() });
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
        <Text className="text-lg font-semibold text-foreground">Reset Password</Text>
        <View className="w-10" />
      </View>

      <View className="flex-1 px-4 justify-center">
        {submitted ? (
          <View className="items-center">
            <View className="w-20 h-20 rounded-full bg-success/10 items-center justify-center mb-4">
              <IconSymbol name="checkmark.circle.fill" size={40} color={colors.success} />
            </View>
            <Text className="text-xl font-bold text-foreground text-center">Request received</Text>
            <Text className="text-base text-muted mt-2 text-center">
              If an account exists for that email, a reset link has been prepared. Please contact
              us and we will share your reset link — it expires in 1 hour.
            </Text>
            <Pressable
              onPress={() => router.replace("/portal" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary px-6 py-3 rounded-full mt-8"
            >
              <Text className="text-white font-semibold">Back to Sign In</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text className="text-2xl font-bold text-foreground mb-2">Forgot your password?</Text>
            <Text className="text-base text-muted mb-8">
              Enter the email on your portal account and we will prepare a password reset link for
              you.
            </Text>

            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">Email Address</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={email}
                onChangeText={setEmail}
                placeholder="your@email.com"
                placeholderTextColor={colors.muted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="emailAddress"
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </View>

            <Pressable
              onPress={handleSubmit}
              disabled={resetMutation.isPending || !email.trim()}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center"
            >
              {resetMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Request Reset Link</Text>
              )}
            </Pressable>
          </>
        )}
      </View>
    </ScreenContainer>
  );
}
