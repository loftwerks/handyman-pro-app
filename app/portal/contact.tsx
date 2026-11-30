/**
 * Portal — edit contact details (Phase 5) — route `/portal/contact`.
 *
 * The signed-in customer edits their own contact details via
 * `portal.updateContact`. Prefilled from `portal.me`. Changing the
 * email also syncs the portal account's login email (server-side).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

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

function FormField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad";
}) {
  const colors = useColors();
  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">{label}</Text>
      <TextInput
        className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

export default function PortalContactScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const { data: me, isLoading } = trpc.portal.me.useQuery(undefined, { retry: false });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zipCode, setZipCode] = useState("");
  const [prefilled, setPrefilled] = useState(false);

  useEffect(() => {
    if (me && !prefilled) {
      setName(me.name ?? "");
      setEmail(me.email ?? "");
      setPhone(me.phone ?? "");
      setAddress(me.address ?? "");
      setCity(me.city ?? "");
      setState(me.state ?? "");
      setZipCode(me.zipCode ?? "");
      setPrefilled(true);
    }
  }, [me, prefilled]);

  const updateMutation = trpc.portal.updateContact.useMutation({
    onSuccess: () => {
      void utils.portal.me.invalidate();
      Alert.alert("Saved", "Your contact details have been updated.");
      router.back();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to update contact details"),
  });

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert("Missing name", "Please enter your name.");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      Alert.alert("Invalid email", "Please enter a valid email address.");
      return;
    }
    updateMutation.mutate({
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim() || undefined,
      address: address.trim() || undefined,
      city: city.trim() || undefined,
      state: state.trim() || undefined,
      zipCode: zipCode.trim() || undefined,
    });
  };

  if (isLoading) {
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
        <Text className="text-lg font-semibold text-foreground">My Contact Details</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 py-6">
          <FormField label="Name" value={name} onChangeText={setName} placeholder="Full name" />
          <FormField
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
          />
          <FormField
            label="Phone"
            value={phone}
            onChangeText={setPhone}
            placeholder="(555) 123-4567"
            keyboardType="phone-pad"
          />
          <FormField label="Street address" value={address} onChangeText={setAddress} placeholder="Street address" />
          <FormField label="City" value={city} onChangeText={setCity} placeholder="City" />
          <FormField label="State" value={state} onChangeText={setState} placeholder="State" />
          <FormField label="ZIP code" value={zipCode} onChangeText={setZipCode} placeholder="ZIP code" />

          <Pressable
            onPress={handleSave}
            disabled={updateMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center mt-2"
          >
            {updateMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Save Changes</Text>
            )}
          </Pressable>
        </View>
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
