/**
 * Public signup (Phase 8) — route `/signup`.
 *
 * Creates a business + owner account via `tenancy.signup` (14-day
 * trial, 6 default service categories) and logs the owner straight
 * in — no separate sign-in step. Public: the root layout exempts the
 * "signup" segment from the staff login redirect, like `/book`.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  TIMEZONE_OPTIONS,
  isValidTimezone,
  storeSessionAndFetchMe,
  useSignup,
} from "@/lib/phase8";

function FormField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
  secureTextEntry = false,
  autoCapitalize = "sentences",
  required = false,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address";
  secureTextEntry?: boolean;
  autoCapitalize?: "none" | "sentences";
  required?: boolean;
}) {
  const colors = useColors();
  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">
        {label}
        {required && <Text className="text-error"> *</Text>}
      </Text>
      <TextInput
        className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        secureTextEntry={secureTextEntry}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
      />
    </View>
  );
}

export default function SignupScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const [businessName, setBusinessName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [password, setPassword] = useState("");
  const [timezone, setTimezone] = useState<string>("America/New_York");
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);

  const signupMutation = useSignup();

  const canSubmit =
    businessName.trim().length > 0 &&
    ownerName.trim().length > 0 &&
    ownerEmail.trim().length > 0 &&
    password.length >= 8 &&
    isValidTimezone(timezone) &&
    !signupMutation.isPending &&
    !finishing;

  const handleSignup = () => {
    if (!canSubmit) return;
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setError(null);
    signupMutation.mutate(
      {
        businessName: businessName.trim(),
        ownerName: ownerName.trim(),
        ownerEmail: ownerEmail.trim(),
        password,
        timezone,
      },
      {
        onSuccess: async (result) => {
          // Auto-login: persist the session, load the owner, then enter.
          setFinishing(true);
          try {
            await storeSessionAndFetchMe(result.token, utils);
            router.replace("/(tabs)");
          } catch {
            // Session exists on the server even if the local handoff
            // failed — send them to sign in rather than stranding them.
            router.replace("/login");
          } finally {
            setFinishing(false);
          }
        },
        onError: (err) => {
          setError(err.message || "Something went wrong. Please try again.");
        },
      },
    );
  };

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View className="px-4 py-6 max-w-[560px] w-full self-center">
          <Text className="text-3xl font-bold text-foreground">Create your business</Text>
          <Text className="text-base text-muted mt-2">
            Start your 14-day free trial. No card required — your business, team and
            price book are set up for you.
          </Text>

          <View className="mt-6">
            <FormField
              label="Business name"
              value={businessName}
              onChangeText={setBusinessName}
              placeholder="e.g. Harbor City Handyman"
              required
            />
            <FormField
              label="Your name"
              value={ownerName}
              onChangeText={setOwnerName}
              placeholder="Full name"
              required
            />
            <FormField
              label="Work email"
              value={ownerEmail}
              onChangeText={setOwnerEmail}
              placeholder="you@company.com"
              keyboardType="email-address"
              autoCapitalize="none"
              required
            />
            <FormField
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="At least 8 characters"
              secureTextEntry
              autoCapitalize="none"
              required
            />

            <Text className="text-sm font-medium text-foreground mb-2">Timezone</Text>
            <View className="flex-row flex-wrap mb-4">
              {TIMEZONE_OPTIONS.map((zone) => {
                const selected = timezone === zone;
                return (
                  <Pressable
                    key={zone}
                    onPress={() => setTimezone(zone)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-surface border-border"
                    }`}
                  >
                    <Text
                      className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}
                    >
                      {zone.replace("America/", "").replace("_", " ")}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

            <Pressable
              onPress={handleSignup}
              disabled={!canSubmit}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`py-4 rounded-xl items-center ${
                canSubmit ? "bg-primary" : "bg-surface border border-border"
              }`}
            >
              {signupMutation.isPending || finishing ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className={`font-semibold ${canSubmit ? "text-white" : "text-muted"}`}>
                  Create business &amp; start trial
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

            <View className="flex-row justify-center mt-6">
              <Pressable onPress={() => router.push("/legal/privacy" as any)}>
                <Text className="text-sm text-muted">Privacy Policy</Text>
              </Pressable>
              <Text className="text-sm text-muted mx-2">·</Text>
              <Pressable onPress={() => router.push("/legal/terms" as any)}>
                <Text className="text-sm text-muted">Terms of Service</Text>
              </Pressable>
            </View>
            <View className="flex-row items-center justify-center mt-4">
              <IconSymbol name="checkmark.circle.fill" size={16} color={colors.success} />
              <Text className="text-xs text-muted ml-2">
                14-day trial · Starter limits (3 technicians, 100 clients)
              </Text>
            </View>
          </View>

          <View className="h-12" />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}
