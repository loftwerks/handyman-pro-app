import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const PRIORITIES = [
  { key: "low", label: "Low", color: "#64748B" },
  { key: "medium", label: "Medium", color: "#2563EB" },
  { key: "high", label: "High", color: "#F59E0B" },
  { key: "urgent", label: "Urgent", color: "#EF4444" },
] as const;

interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "decimal-pad";
  multiline?: boolean;
  required?: boolean;
}

function FormField({ label, value, onChangeText, placeholder, keyboardType = "default", multiline = false, required = false }: FormFieldProps) {
  const colors = useColors();

  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">
        {label}
        {required && <Text className="text-error"> *</Text>}
      </Text>
      <TextInput
        className={`bg-surface border border-border rounded-xl px-4 text-base text-foreground ${
          multiline ? "py-3 min-h-[100px]" : "py-3"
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

interface SelectFieldProps {
  label: string;
  value: string;
  options: { id: number; name: string }[];
  onSelect: (id: number) => void;
  placeholder?: string;
  required?: boolean;
}

function SelectField({ label, value, options, onSelect, placeholder = "Select...", required = false }: SelectFieldProps) {
  const colors = useColors();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">
        {label}
        {required && <Text className="text-error"> *</Text>}
      </Text>
      <Pressable
        onPress={() => setIsOpen(!isOpen)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="bg-surface border border-border rounded-xl px-4 py-3 flex-row items-center justify-between"
      >
        <Text className={value ? "text-foreground" : "text-muted"}>
          {value || placeholder}
        </Text>
        <IconSymbol name={isOpen ? "chevron.up" : "chevron.down"} size={20} color={colors.muted} />
      </Pressable>
      {isOpen && (
        <View className="bg-surface border border-border rounded-xl mt-2 overflow-hidden">
          {options.map((option) => (
            <Pressable
              key={option.id}
              onPress={() => {
                onSelect(option.id);
                setIsOpen(false);
              }}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="px-4 py-3 border-b border-border"
            >
              <Text className="text-foreground">{option.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

export default function NewRequestScreen() {
  const router = useRouter();
  const { clientId: preselectedClientId } = useLocalSearchParams<{ clientId?: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const { data: clients } = trpc.clients.list.useQuery();
  const { data: technicians } = trpc.technicians.list.useQuery();
  const { data: categories } = trpc.categories.list.useQuery();

  const [clientId, setClientId] = useState<number | null>(preselectedClientId ? parseInt(preselectedClientId, 10) : null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [technicianId, setTechnicianId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledStartTime, setScheduledStartTime] = useState("");
  const [scheduledEndTime, setScheduledEndTime] = useState("");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");

  const createMutation = trpc.requests.create.useMutation({
    onSuccess: () => {
      utils.requests.list.invalidate();
      utils.dashboard.stats.invalidate();
      utils.dashboard.todayJobs.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to create request");
    },
  });

  const handleSave = () => {
    if (!clientId) {
      Alert.alert("Error", "Please select a client");
      return;
    }
    if (!title.trim()) {
      Alert.alert("Error", "Title is required");
      return;
    }

    createMutation.mutate({
      clientId,
      title: title.trim(),
      description: description.trim() || null,
      priority,
      technicianId: technicianId || null,
      categoryId: categoryId || null,
      scheduledDate: scheduledDate || null,
      scheduledStartTime: scheduledStartTime || null,
      scheduledEndTime: scheduledEndTime || null,
      estimatedCost: estimatedCost || null,
      address: address.trim() || null,
      notes: notes.trim() || null,
    });
  };

  const getClientName = (id: number | null) => {
    if (!id || !clients) return "";
    const client = clients.find((c) => c.id === id);
    return client?.name || "";
  };

  const getTechnicianName = (id: number | null) => {
    if (!id || !technicians) return "";
    const tech = technicians.find((t) => t.id === id);
    return tech?.name || "";
  };

  const getCategoryName = (id: number | null) => {
    if (!id || !categories) return "";
    const cat = categories.find((c) => c.id === id);
    return cat?.name || "";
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
        <Text className="text-lg font-semibold text-foreground">New Request</Text>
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
        {/* Client Selection */}
        <SelectField
          label="Client"
          value={getClientName(clientId)}
          options={clients?.map((c) => ({ id: c.id, name: c.name })) || []}
          onSelect={setClientId}
          placeholder="Select a client"
          required
        />

        <FormField
          label="Title"
          value={title}
          onChangeText={setTitle}
          placeholder="Brief description of the job"
          required
        />

        <FormField
          label="Description"
          value={description}
          onChangeText={setDescription}
          placeholder="Detailed description of the work needed..."
          multiline
        />

        {/* Priority Selection */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Priority</Text>
          <View className="flex-row gap-2">
            {PRIORITIES.map((p) => (
              <Pressable
                key={p.key}
                onPress={() => setPriority(p.key)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`flex-1 py-3 rounded-xl items-center ${
                  priority === p.key ? "border-2" : "border border-border"
                }`}
                // @ts-ignore
                style={{ borderColor: priority === p.key ? p.color : undefined }}
              >
                <View
                  style={{ backgroundColor: p.color }}
                  className="w-3 h-3 rounded-full mb-1"
                />
                <Text
                  className={`text-sm font-medium ${
                    priority === p.key ? "text-foreground" : "text-muted"
                  }`}
                >
                  {p.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Category Selection */}
        {categories && categories.length > 0 && (
          <SelectField
            label="Service Category"
            value={getCategoryName(categoryId)}
            options={categories.map((c) => ({ id: c.id, name: c.name }))}
            onSelect={setCategoryId}
            placeholder="Select category (optional)"
          />
        )}

        {/* Technician Assignment */}
        {technicians && technicians.length > 0 && (
          <SelectField
            label="Assign Technician"
            value={getTechnicianName(technicianId)}
            options={technicians.map((t) => ({ id: t.id, name: t.name }))}
            onSelect={setTechnicianId}
            placeholder="Assign technician (optional)"
          />
        )}

        {/* Scheduling */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-4">
          Scheduling
        </Text>

        <FormField
          label="Date"
          value={scheduledDate}
          onChangeText={setScheduledDate}
          placeholder="YYYY-MM-DD"
        />

        <View className="flex-row gap-3">
          <View className="flex-1">
            <FormField
              label="Start Time"
              value={scheduledStartTime}
              onChangeText={setScheduledStartTime}
              placeholder="09:00"
            />
          </View>
          <View className="flex-1">
            <FormField
              label="End Time"
              value={scheduledEndTime}
              onChangeText={setScheduledEndTime}
              placeholder="11:00"
            />
          </View>
        </View>

        {/* Cost & Location */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-4">
          Details
        </Text>

        <FormField
          label="Estimated Cost"
          value={estimatedCost}
          onChangeText={setEstimatedCost}
          placeholder="0.00"
          keyboardType="decimal-pad"
        />

        <FormField
          label="Service Address"
          value={address}
          onChangeText={setAddress}
          placeholder="Job location address"
        />

        <FormField
          label="Notes"
          value={notes}
          onChangeText={setNotes}
          placeholder="Internal notes..."
          multiline
        />

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
