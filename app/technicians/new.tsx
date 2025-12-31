import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad" | "decimal-pad";
  required?: boolean;
}

function FormField({ label, value, onChangeText, placeholder, keyboardType = "default", required = false }: FormFieldProps) {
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
        returnKeyType="done"
      />
    </View>
  );
}

const SKILL_OPTIONS = [
  "Plumbing",
  "Electrical",
  "HVAC",
  "Carpentry",
  "Painting",
  "Roofing",
  "Appliance Repair",
  "General Maintenance",
];

export default function NewTechnicianScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);

  const createMutation = trpc.technicians.create.useMutation({
    onSuccess: () => {
      utils.technicians.list.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to create technician");
    },
  });

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert("Error", "Technician name is required");
      return;
    }

    createMutation.mutate({
      name: name.trim(),
      email: email.trim() || null,
      phone: phone.trim() || null,
      hourlyRate: hourlyRate || null,
      skills: selectedSkills.length > 0 ? selectedSkills : null,
    });
  };

  const toggleSkill = (skill: string) => {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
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
        <Text className="text-lg font-semibold text-foreground">New Technician</Text>
        <Pressable
          onPress={handleSave}
          disabled={createMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary px-4 py-2 rounded-full"
        >
          {createMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Save</Text>
          )}
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <FormField
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder="Technician name"
          required
        />

        <FormField
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="email@example.com"
          keyboardType="email-address"
        />

        <FormField
          label="Phone"
          value={phone}
          onChangeText={setPhone}
          placeholder="(555) 123-4567"
          keyboardType="phone-pad"
        />

        <FormField
          label="Hourly Rate ($)"
          value={hourlyRate}
          onChangeText={setHourlyRate}
          placeholder="0.00"
          keyboardType="decimal-pad"
        />

        {/* Skills Selection */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Skills</Text>
          <View className="flex-row flex-wrap gap-2">
            {SKILL_OPTIONS.map((skill) => (
              <Pressable
                key={skill}
                onPress={() => toggleSkill(skill)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full ${
                  selectedSkills.includes(skill)
                    ? "bg-primary"
                    : "bg-surface border border-border"
                }`}
              >
                <Text
                  className={`text-sm font-medium ${
                    selectedSkills.includes(skill) ? "text-white" : "text-foreground"
                  }`}
                >
                  {skill}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
