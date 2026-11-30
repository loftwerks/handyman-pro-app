/**
 * Business profile / branding (Phase 8) — route `/settings/business-profile`.
 *
 * Reads and updates `businesses.profile` (name, logo URL, timezone,
 * phone, email, address). Also shows the plan/status and the public
 * booking link. Owner/admin only on the backend — non-admins see the
 * honest "admin only" state.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState, useEffect } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  TIMEZONE_OPTIONS,
  bookingUrlForSlug,
  businessStatusLabel,
  daysUntil,
  isValidTimezone,
  planMeta,
  useBusinessProfile,
} from "@/lib/phase8";
import { quoteUrlForSlug } from "@/lib/phase9";

function FormField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad";
  multiline?: boolean;
}) {
  const colors = useColors();
  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">{label}</Text>
      <TextInput
        className={`bg-surface border border-border rounded-xl px-4 text-base text-foreground ${
          multiline ? "py-3 min-h-[80px]" : "py-3"
        }`}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        autoCapitalize={keyboardType === "email-address" ? "none" : "sentences"}
        autoCorrect={false}
      />
    </View>
  );
}

export default function BusinessProfileScreen() {
  const router = useRouter();
  const colors = useColors();
  const { profile, isLoading, forbidden, error, refresh, update } = useBusinessProfile();

  const [name, setName] = useState("");
  const [logo, setLogo] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");

  useEffect(() => {
    if (profile) {
      setName(profile.name ?? "");
      setLogo(profile.logo ?? "");
      setTimezone(profile.timezone ?? "America/New_York");
      setPhone(profile.phone ?? "");
      setEmail(profile.email ?? "");
      setAddress(profile.address ?? "");
    }
  }, [profile]);

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert("Missing name", "Please enter a business name.");
      return;
    }
    if (!isValidTimezone(timezone)) {
      Alert.alert("Invalid timezone", `"${timezone}" is not a valid timezone.`);
      return;
    }
    update.mutate(
      {
        name: name.trim(),
        logo: logo.trim() || null,
        timezone,
        phone: phone.trim() || null,
        email: email.trim() || null,
        address: address.trim() || null,
      },
      {
        onSuccess: () => {
          void refresh();
          Alert.alert("Saved", "Business profile updated.");
        },
        onError: (err) => {
          Alert.alert("Error", err instanceof Error ? err.message : "Could not save the profile.");
        },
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

  if (forbidden) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            Only the business owner or an admin can edit the business profile.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  if (!profile) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-base text-error text-center">
            {error instanceof Error ? error.message : "Could not load the business profile."}
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  const trialDays = profile.status === "trialing" ? daysUntil(profile.trialEndsAt) : null;
  const meta = planMeta(profile.plan);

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
        <Text className="text-lg font-semibold text-foreground">Business Profile</Text>
        <Pressable
          onPress={handleSave}
          disabled={update.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary px-4 py-2 rounded-full"
        >
          {update.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Save</Text>
          )}
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base font-semibold text-foreground">
            {meta?.name ?? profile.plan} · {businessStatusLabel(profile.status)}
          </Text>
          <Text className="text-sm text-muted mt-1">
            {trialDays !== null
              ? trialDays >= 0
                ? `${trialDays} day${trialDays === 1 ? "" : "s"} left on your trial`
                : "Trial ended — choose a plan in Billing"
              : `Plan: ${meta?.name ?? profile.plan}`}
          </Text>
          <Text className="text-sm text-muted mt-1">Booking link: {bookingUrlForSlug(profile.slug)}</Text>
          <Text className="text-sm text-muted mt-1">Instant-quote link: {quoteUrlForSlug(profile.slug)}</Text>
          <Pressable
            onPress={() => router.push(quoteUrlForSlug(profile.slug) as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-2"
          >
            <Text className="text-sm text-primary font-medium">Preview the public quote page →</Text>
          </Pressable>
        </View>

        <FormField label="Business name" value={name} onChangeText={setName} placeholder="Your Company Name" />
        <FormField
          label="Logo URL"
          value={logo}
          onChangeText={setLogo}
          placeholder="https://example.com/logo.png (optional)"
        />
        <Text className="text-sm text-muted -mt-2 mb-4">
          A hosted image URL for now — file upload is not available yet.
        </Text>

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
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {zone.replace("America/", "").replace("_", " ")}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <FormField label="Phone" value={phone} onChangeText={setPhone} placeholder="(555) 123-4567" keyboardType="phone-pad" />
        <FormField label="Email" value={email} onChangeText={setEmail} placeholder="contact@company.com" keyboardType="email-address" />
        <FormField label="Address" value={address} onChangeText={setAddress} placeholder="123 Main St, City, State 12345" multiline />

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
