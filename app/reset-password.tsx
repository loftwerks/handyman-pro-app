import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

/** Staff password reset from an emailed link (`/reset-password?token=...`). */
export default function ResetPasswordScreen() {
  const router = useRouter();
  const { token } = useLocalSearchParams<{ token: string }>();
  const colors = useColors();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const resetMutation = trpc.auth.resetPassword.useMutation({
    onSuccess: () => setDone(true),
    onError: (err) => setError(err.message || "This reset link is invalid or has expired."),
  });

  const handleSubmit = () => {
    if (!token) {
      setError("This reset link is missing its token. Please use the full link from your email.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Your new password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setError(null);
    resetMutation.mutate({ token, newPassword });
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
        <Text className="text-lg font-semibold text-foreground">Set New Password</Text>
        <View className="w-10" />
      </View>

      <View className="flex-1 px-4 justify-center">
        {done ? (
          <View className="items-center">
            <View className="w-20 h-20 rounded-full bg-success/10 items-center justify-center mb-4">
              <IconSymbol name="checkmark.circle.fill" size={40} color={colors.success} />
            </View>
            <Text className="text-xl font-bold text-foreground text-center">Password updated</Text>
            <Text className="text-base text-muted mt-2 text-center">
              You can now sign in with your new password. For security, other signed-in sessions
              have been signed out.
            </Text>
            <Pressable
              onPress={() => router.replace("/login" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary px-6 py-3 rounded-full mt-8"
            >
              <Text className="text-white font-semibold">Go to Sign In</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text className="text-2xl font-bold text-foreground mb-2">Choose a new password</Text>
            <Text className="text-base text-muted mb-8">
              Your reset link works once and expires 1 hour after it was requested.
            </Text>

            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">New Password</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="At least 8 characters"
                placeholderTextColor={colors.muted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                returnKeyType="next"
              />
            </View>

            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">Confirm New Password</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="Repeat your new password"
                placeholderTextColor={colors.muted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </View>

            {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

            <Pressable
              onPress={handleSubmit}
              disabled={resetMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center"
            >
              {resetMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Set New Password</Text>
              )}
            </Pressable>
          </>
        )}
      </View>
    </ScreenContainer>
  );
}
