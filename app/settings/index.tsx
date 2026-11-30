import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useEffect } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";

interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad" | "decimal-pad";
  multiline?: boolean;
}

function FormField({ label, value, onChangeText, placeholder, keyboardType = "default", multiline = false }: FormFieldProps) {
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
        returnKeyType={multiline ? "default" : "done"}
      />
    </View>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const showAdminLinks = isBusinessAdmin(role);

  const { data: settings, isLoading } = trpc.settings.get.useQuery();

  const [businessName, setBusinessName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [workingHoursStart, setWorkingHoursStart] = useState("");
  const [workingHoursEnd, setWorkingHoursEnd] = useState("");

  useEffect(() => {
    if (settings) {
      setBusinessName(settings.businessName || "");
      setPhone(settings.phone || "");
      setEmail(settings.email || "");
      setAddress(settings.address || "");
      setTaxRate(settings.taxRate || "0");
      setWorkingHoursStart(settings.workingHoursStart || "08:00");
      setWorkingHoursEnd(settings.workingHoursEnd || "18:00");
    }
  }, [settings]);

  const updateMutation = trpc.settings.update.useMutation({
    onSuccess: () => {
      utils.settings.get.invalidate();
      Alert.alert("Success", "Settings saved successfully");
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to save settings");
    },
  });

  const handleSave = () => {
    updateMutation.mutate({
      businessName: businessName.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      address: address.trim() || null,
      taxRate: taxRate || "0",
      workingHoursStart: workingHoursStart || "08:00",
      workingHoursEnd: workingHoursEnd || "18:00",
    });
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
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Business Settings</Text>
        <Pressable
          onPress={handleSave}
          disabled={updateMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary px-4 py-2 rounded-full"
        >
          {updateMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Save</Text>
          )}
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {/* Company Information */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
          Company Information
        </Text>

        <FormField
          label="Business Name"
          value={businessName}
          onChangeText={setBusinessName}
          placeholder="Your Company Name"
        />

        <FormField
          label="Phone"
          value={phone}
          onChangeText={setPhone}
          placeholder="(555) 123-4567"
          keyboardType="phone-pad"
        />

        <FormField
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="contact@company.com"
          keyboardType="email-address"
        />

        <FormField
          label="Address"
          value={address}
          onChangeText={setAddress}
          placeholder="123 Main St, City, State 12345"
          multiline
        />

        {/* Financial Settings */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-6">
          Financial Settings
        </Text>

        <FormField
          label="Tax Rate (%)"
          value={taxRate}
          onChangeText={setTaxRate}
          placeholder="0"
          keyboardType="decimal-pad"
        />

        {/* Working Hours */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-6">
          Working Hours
        </Text>

        <View className="flex-row gap-3">
          <View className="flex-1">
            <FormField
              label="Start Time"
              value={workingHoursStart}
              onChangeText={setWorkingHoursStart}
              placeholder="08:00"
            />
          </View>
          <View className="flex-1">
            <FormField
              label="End Time"
              value={workingHoursEnd}
              onChangeText={setWorkingHoursEnd}
              placeholder="18:00"
            />
          </View>
        </View>

        {/* Quick Links */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-6">
          Quick Links
        </Text>

        <Pressable
          onPress={() => router.push("/settings/categories" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
        >
          <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
            <IconSymbol name="wrench.fill" size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <Text className="text-base font-medium text-foreground">Service Categories</Text>
            <Text className="text-sm text-muted">Manage service types</Text>
          </View>
          <IconSymbol name="chevron.right" size={20} color={colors.muted} />
        </Pressable>

        {/* Phase 8 — business, team, onboarding, billing (admin only) */}
        {showAdminLinks ? (
          <>
            <Pressable
              onPress={() => router.push("/settings/business-profile" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
                <IconSymbol name="person.fill" size={20} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-base font-medium text-foreground">Business Profile</Text>
                <Text className="text-sm text-muted">Name, branding, timezone, contact</Text>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </Pressable>

            <Pressable
              onPress={() => router.push("/settings/team" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
                <IconSymbol name="person.2.fill" size={20} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-base font-medium text-foreground">Team</Text>
                <Text className="text-sm text-muted">Invite members, roles, audit log</Text>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </Pressable>

            <Pressable
              onPress={() => router.push("/onboarding" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
                <IconSymbol name="checkmark.circle.fill" size={20} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-base font-medium text-foreground">Onboarding Checklist</Text>
                <Text className="text-sm text-muted">Finish setting up your business</Text>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </Pressable>

            <Pressable
              onPress={() => router.push("/settings/billing" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
                <IconSymbol name="creditcard.fill" size={20} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-base font-medium text-foreground">Billing &amp; Plan</Text>
                <Text className="text-sm text-muted">Trial, plans, subscription</Text>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </Pressable>

            <Pressable
              onPress={() => router.push("/settings/feature-flags" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
                <IconSymbol name="gear" size={20} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-base font-medium text-foreground">Feature Flags</Text>
                <Text className="text-sm text-muted">Instant quotes, AI suggestions, automations and more</Text>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </Pressable>
          </>
        ) : null}

        <Pressable
          onPress={() => router.push("/legal/privacy" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
        >
          <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
            <IconSymbol name="doc.text.fill" size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <Text className="text-base font-medium text-foreground">Privacy Policy</Text>
            <Text className="text-sm text-muted">How your data is handled</Text>
          </View>
          <IconSymbol name="chevron.right" size={20} color={colors.muted} />
        </Pressable>

        <Pressable
          onPress={() => router.push("/legal/terms" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
        >
          <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
            <IconSymbol name="doc.text.fill" size={20} color={colors.primary} />
          </View>
          <View className="flex-1">
            <Text className="text-base font-medium text-foreground">Terms of Service</Text>
            <Text className="text-sm text-muted">Trial, billing and fair use</Text>
          </View>
          <IconSymbol name="chevron.right" size={20} color={colors.muted} />
        </Pressable>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
