import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { useColors } from "@/hooks/use-colors";
import * as Auth from "@/lib/_core/auth";
import { trpc } from "@/lib/trpc";

export default function LoginScreen() {
  const router = useRouter();
  const colors = useColors();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loginMutation = trpc.auth.login.useMutation({
    onSuccess: async (result) => {
      // Native: persist the token (no-op on web, where the session cookie
      // set by the server is the session). Cache the user so useAuth can
      // pick the session up immediately on native.
      await Auth.setSessionToken(result.token);
      await Auth.setUserInfo({
        id: result.user.id,
        openId: result.user.openId,
        name: result.user.name,
        email: result.user.email,
        loginMethod: "email",
        lastSignedIn: new Date(),
      });
      setError(null);
      router.replace("/(tabs)");
    },
    onError: () => {
      // Generic message: the server never says whether the email exists.
      setError("Invalid email or password");
    },
  });

  const canSubmit = email.trim().length > 0 && password.length > 0 && !loginMutation.isPending;

  const handleLogin = () => {
    if (!canSubmit) return;
    setError(null);
    loginMutation.mutate({ email: email.trim(), password });
  };

  return (
    <ScreenContainer className="p-5 justify-center">
      <View className="mb-8">
        <Text className="text-3xl font-bold text-foreground">HandyPro</Text>
        <Text className="mt-2 text-base text-muted">Sign in with your staff account.</Text>
      </View>

      <View className="mb-4">
        <Text className="text-sm font-medium text-foreground mb-2">Email</Text>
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
          returnKeyType="next"
        />
      </View>

      <View className="mb-6">
        <Text className="text-sm font-medium text-foreground mb-2">Password</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
          value={password}
          onChangeText={setPassword}
          placeholder="Password"
          placeholderTextColor={colors.muted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={handleLogin}
        />
      </View>

      {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

      <Pressable
        className={`rounded-xl px-4 py-3 items-center ${canSubmit ? "bg-primary" : "bg-surface border border-border"}`}
        onPress={handleLogin}
        disabled={!canSubmit}
      >
        {loginMutation.isPending ? (
          <ActivityIndicator />
        ) : (
          <Text className={`text-base font-semibold ${canSubmit ? "text-white" : "text-muted"}`}>Sign in</Text>
        )}
      </Pressable>

      <Pressable
        onPress={() => router.push("/forgot-password" as any)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="mt-4 items-center"
      >
        <Text className="text-base text-primary font-medium">Forgot password?</Text>
      </Pressable>

      <Pressable
        onPress={() => router.push("/signup" as any)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="mt-4 items-center"
      >
        <Text className="text-base text-primary font-medium">Create a business account</Text>
      </Pressable>
      <Text className="text-sm text-muted text-center mt-2">
        Start a 14-day free trial — no card required.
      </Text>
    </ScreenContainer>
  );
}
