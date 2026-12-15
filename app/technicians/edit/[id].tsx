import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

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

const STATUS_OPTIONS = [
  { key: "available", label: "Available", color: "#10B981" },
  { key: "on_job", label: "On Job", color: "#2563EB" },
  { key: "break", label: "On Break", color: "#F59E0B" },
  { key: "off_duty", label: "Off Duty", color: "#64748B" },
] as const;

export default function EditTechnicianScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const technicianId = parseInt(id || "0", 10);

  const { data: technician, isLoading } = trpc.technicians.get.useQuery({ id: technicianId });

  const [initialized, setInitialized] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [status, setStatus] = useState<(typeof STATUS_OPTIONS)[number]["key"]>("available");
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [certifications, setCertifications] = useState("");

  useEffect(() => {
    if (technician && !initialized) {
      setName(technician.name || "");
      setEmail(technician.email || "");
      setPhone(technician.phone || "");
      setHourlyRate(technician.hourlyRate || "");
      setStatus(technician.status);
      // Defensive: skills/certifications must be arrays. The server now
      // parses JSON columns on read, but a string value here used to crash
      // (.join is not a function on a string).
      setSelectedSkills(Array.isArray(technician.skills) ? technician.skills : []);
      setCertifications(
        (Array.isArray(technician.certifications) ? technician.certifications : []).join(", "),
      );
      setInitialized(true);
    }
  }, [technician, initialized]);

  const updateMutation = trpc.technicians.update.useMutation({
    onSuccess: () => {
      utils.technicians.list.invalidate();
      utils.technicians.get.invalidate({ id: technicianId });
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update technician");
    },
  });

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert("Error", "Technician name is required");
      return;
    }

    updateMutation.mutate({
      id: technicianId,
      name: name.trim(),
      email: email.trim() || null,
      phone: phone.trim() || null,
      hourlyRate: hourlyRate || null,
      status,
      skills: selectedSkills.length > 0 ? selectedSkills : null,
      certifications: certifications.trim()
        ? certifications.split(",").map((c) => c.trim()).filter(Boolean)
        : null,
    });
  };

  const toggleSkill = (skill: string) => {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!technician) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Technician not found</Text>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-4 bg-primary px-6 py-3 rounded-full"
        >
          <Text className="text-white font-semibold">Go Back</Text>
        </Pressable>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="xmark" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Edit Technician</Text>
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
        <FormField label="Name" value={name} onChangeText={setName} placeholder="Technician name" required />

        <FormField label="Email" value={email} onChangeText={setEmail} placeholder="email@example.com" keyboardType="email-address" />

        <FormField label="Phone" value={phone} onChangeText={setPhone} placeholder="(555) 123-4567" keyboardType="phone-pad" />

        <FormField label="Hourly Rate ($)" value={hourlyRate} onChangeText={setHourlyRate} placeholder="0.00" keyboardType="decimal-pad" />

        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Status</Text>
          <View className="flex-row flex-wrap gap-2">
            {STATUS_OPTIONS.map((s) => (
              <Pressable
                key={s.key}
                onPress={() => setStatus(s.key)}
                style={({ pressed }) => [
                  { opacity: pressed ? 0.7 : 1 },
                  { backgroundColor: status === s.key ? s.color : undefined },
                ]}
                className={`px-4 py-2 rounded-full ${status === s.key ? "" : "bg-surface border border-border"}`}
              >
                <Text className={`text-sm font-medium ${status === s.key ? "text-white" : "text-foreground"}`}>
                  {s.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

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

        <FormField
          label="Certifications (comma-separated)"
          value={certifications}
          onChangeText={setCertifications}
          placeholder="Licensed Plumber, EPA 608"
        />

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
