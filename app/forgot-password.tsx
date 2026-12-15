import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

/**
 * Staff/owner password-reset request. The server response is
 * enumeration-safe (identical whether or not the email has an account),
 * so this screen never reveals account existence. The reset link is
 * emailed via SendGrid when configured; it expires in 1 hour.
 */
export default function ForgotPasswordScreen() {
  const router = useRouter();
  const colors = useColors();
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const resetMutation = trpc.auth.requestPasswordReset.useMutation({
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
              If an account exists for that email, a password reset link has been sent to it. The
              link works once and expires in 1 hour.
            </Text>
            <Pressable
              onPress={() => router.replace("/login" as any)}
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
              Enter the email on your staff account and we will email you a password reset link.
            </Text>

            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">Email Address</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={email}
                onChangeText={setEmail}
                placeholder="you@company.com"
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
                <Text className="text-white font-semibold">Email Reset Link</Text>
              )}
            </Pressable>
          </>
        )}
      </View>
    </ScreenContainer>
  );
}
