import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const SERVICE_TYPES = [
  { key: "plumbing", label: "Plumbing", icon: "wrench.fill" },
  { key: "electrical", label: "Electrical", icon: "wrench.fill" },
  { key: "hvac", label: "HVAC", icon: "wrench.fill" },
  { key: "carpentry", label: "Carpentry", icon: "hammer.fill" },
  { key: "painting", label: "Painting", icon: "wrench.fill" },
  { key: "general", label: "General Repair", icon: "wrench.fill" },
] as const;

interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  required?: boolean;
}

function FormField({ label, value, onChangeText, placeholder, multiline = false, required = false }: FormFieldProps) {
  const colors = useColors();

  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">
        {label}
        {required && <Text className="text-error"> *</Text>}
      </Text>
      <TextInput
        className={`bg-surface border border-border rounded-xl px-4 text-base text-foreground ${
          multiline ? "py-3 min-h-[120px]" : "py-3"
        }`}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        returnKeyType={multiline ? "default" : "done"}
      />
    </View>
  );
}

export default function CustomerRequestScreen() {
  const router = useRouter();
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const parsedClientId = parseInt(clientId || "0", 10);

  const { data: client } = trpc.clients.get.useQuery({ id: parsedClientId });

  const [serviceType, setServiceType] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [preferredDate, setPreferredDate] = useState("");
  const [preferredTime, setPreferredTime] = useState("");
  const [address, setAddress] = useState(client?.address || "");
  const [notes, setNotes] = useState("");

  const createMutation = trpc.requests.create.useMutation({
    onSuccess: () => {
      utils.requests.list.invalidate();
      Alert.alert(
        "Request Submitted",
        "Your service request has been submitted. We'll contact you shortly to confirm your appointment.",
        [{ text: "OK", onPress: () => router.back() }]
      );
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to submit request");
    },
  });

  const handleSubmit = () => {
    if (!serviceType) {
      Alert.alert("Error", "Please select a service type");
      return;
    }
    if (!description.trim()) {
      Alert.alert("Error", "Please describe the issue");
      return;
    }

    createMutation.mutate({
      clientId: parsedClientId,
      title: `${SERVICE_TYPES.find((s) => s.key === serviceType)?.label} Service`,
      description: description.trim(),
      priority: "medium",
      scheduledDate: preferredDate || null,
      scheduledStartTime: preferredTime || null,
      address: address.trim() || client?.address || null,
      notes: notes.trim() || null,
    });
  };

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="xmark" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Request Service</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {/* Service Type Selection */}
        <View className="mb-6">
          <Text className="text-sm font-medium text-foreground mb-3">
            What type of service do you need? <Text className="text-error">*</Text>
          </Text>
          <View className="flex-row flex-wrap gap-3">
            {SERVICE_TYPES.map((type) => (
              <Pressable
                key={type.key}
                onPress={() => setServiceType(type.key)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`flex-row items-center px-4 py-3 rounded-xl ${
                  serviceType === type.key
                    ? "bg-primary"
                    : "bg-surface border border-border"
                }`}
              >
                <IconSymbol
                  name={type.icon as any}
                  size={18}
                  color={serviceType === type.key ? "#FFFFFF" : colors.primary}
                />
                <Text
                  className={`text-sm font-medium ml-2 ${
                    serviceType === type.key ? "text-white" : "text-foreground"
                  }`}
                >
                  {type.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Issue Description */}
        <FormField
          label="Describe the issue"
          value={description}
          onChangeText={setDescription}
          placeholder="Please describe what needs to be fixed or serviced..."
          multiline
          required
        />

        {/* Preferred Schedule */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-2">
          Preferred Schedule (Optional)
        </Text>

        <FormField
          label="Preferred Date"
          value={preferredDate}
          onChangeText={setPreferredDate}
          placeholder="YYYY-MM-DD"
        />

        <FormField
          label="Preferred Time"
          value={preferredTime}
          onChangeText={setPreferredTime}
          placeholder="e.g., Morning, Afternoon, or specific time"
        />

        {/* Service Address */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-2">
          Service Location
        </Text>

        <FormField
          label="Address"
          value={address}
          onChangeText={setAddress}
          placeholder="Where should we come?"
        />

        {/* Additional Notes */}
        <FormField
          label="Additional Notes"
          value={notes}
          onChangeText={setNotes}
          placeholder="Any special instructions or access details..."
          multiline
        />

        {/* Submit Button */}
        <Pressable
          onPress={handleSubmit}
          disabled={createMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-4 rounded-xl items-center mt-4"
        >
          {createMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold text-base">Submit Request</Text>
          )}
        </Pressable>

        <Text className="text-sm text-muted text-center mt-4">
          We'll contact you within 24 hours to confirm your appointment.
        </Text>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
