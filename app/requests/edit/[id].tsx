import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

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

const STATUS_OPTIONS = [
  { key: "new", label: "New" },
  { key: "scheduled", label: "Scheduled" },
  { key: "in_progress", label: "In Progress" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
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
  onSelect: (id: number | null) => void;
  placeholder?: string;
}

function SelectField({ label, value, options, onSelect, placeholder = "Select..." }: SelectFieldProps) {
  const colors = useColors();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">{label}</Text>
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
          <Pressable
            onPress={() => {
              onSelect(null);
              setIsOpen(false);
            }}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="px-4 py-3 border-b border-border"
          >
            <Text className="text-muted">None</Text>
          </Pressable>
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

export default function EditRequestScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const requestId = parseInt(id || "0", 10);

  const { data: request, isLoading } = trpc.requests.get.useQuery({ id: requestId });
  const { data: technicians } = trpc.technicians.list.useQuery();
  const { data: categories } = trpc.categories.list.useQuery();

  const [initialized, setInitialized] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [status, setStatus] = useState<(typeof STATUS_OPTIONS)[number]["key"]>("new");
  const [technicianId, setTechnicianId] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledStartTime, setScheduledStartTime] = useState("");
  const [scheduledEndTime, setScheduledEndTime] = useState("");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [actualCost, setActualCost] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [completionNotes, setCompletionNotes] = useState("");

  useEffect(() => {
    if (request && !initialized) {
      setTitle(request.title || "");
      setDescription(request.description || "");
      setPriority(request.priority);
      setStatus(request.status);
      setTechnicianId(request.technicianId);
      setCategoryId(request.categoryId);
      setScheduledDate(
        request.scheduledDate ? new Date(request.scheduledDate).toISOString().slice(0, 10) : "",
      );
      setScheduledStartTime(request.scheduledStartTime || "");
      setScheduledEndTime(request.scheduledEndTime || "");
      setEstimatedCost(request.estimatedCost || "");
      setActualCost(request.actualCost || "");
      setAddress(request.address || "");
      setNotes(request.notes || "");
      setCompletionNotes(request.completionNotes || "");
      setInitialized(true);
    }
  }, [request, initialized]);

  const updateMutation = trpc.requests.update.useMutation({
    onSuccess: () => {
      utils.requests.list.invalidate();
      utils.requests.get.invalidate({ id: requestId });
      utils.dashboard.stats.invalidate();
      utils.dashboard.todayJobs.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update request");
    },
  });

  const handleSave = () => {
    if (!title.trim()) {
      Alert.alert("Error", "Title is required");
      return;
    }

    updateMutation.mutate({
      id: requestId,
      title: title.trim(),
      description: description.trim() || null,
      priority,
      status,
      technicianId: technicianId || null,
      categoryId: categoryId || null,
      scheduledDate: scheduledDate || null,
      scheduledStartTime: scheduledStartTime || null,
      scheduledEndTime: scheduledEndTime || null,
      estimatedCost: estimatedCost || null,
      actualCost: actualCost || null,
      address: address.trim() || null,
      notes: notes.trim() || null,
      completionNotes: completionNotes.trim() || null,
    });
  };

  const getTechnicianName = (techId: number | null) => {
    if (!techId || !technicians) return "";
    return technicians.find((t) => t.id === techId)?.name || "";
  };

  const getCategoryName = (catId: number | null) => {
    if (!catId || !categories) return "";
    return categories.find((c) => c.id === catId)?.name || "";
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!request) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Request not found</Text>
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
        <Text className="text-lg font-semibold text-foreground">Edit Request</Text>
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
        <FormField label="Title" value={title} onChangeText={setTitle} placeholder="Brief description of the job" required />

        <FormField
          label="Description"
          value={description}
          onChangeText={setDescription}
          placeholder="Detailed description of the work needed..."
          multiline
        />

        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Priority</Text>
          <View className="flex-row gap-2">
            {PRIORITIES.map((p) => (
              <Pressable
                key={p.key}
                onPress={() => setPriority(p.key)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1, borderColor: priority === p.key ? p.color : colors.border, borderWidth: priority === p.key ? 2 : 1 }]}
                className="flex-1 py-3 rounded-xl items-center"
              >
                <View style={{ backgroundColor: p.color }} className="w-3 h-3 rounded-full mb-1" />
                <Text className={`text-sm font-medium ${priority === p.key ? "text-foreground" : "text-muted"}`}>
                  {p.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Status</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row gap-2">
              {STATUS_OPTIONS.map((s) => (
                <Pressable
                  key={s.key}
                  onPress={() => setStatus(s.key)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full ${status === s.key ? "bg-primary" : "bg-surface border border-border"}`}
                >
                  <Text className={`text-sm font-medium ${status === s.key ? "text-white" : "text-foreground"}`}>
                    {s.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>

        {categories && categories.length > 0 && (
          <SelectField
            label="Service Category"
            value={getCategoryName(categoryId)}
            options={categories.map((c) => ({ id: c.id, name: c.name }))}
            onSelect={setCategoryId}
            placeholder="Select category (optional)"
          />
        )}

        {technicians && technicians.length > 0 && (
          <SelectField
            label="Assign Technician"
            value={getTechnicianName(technicianId)}
            options={technicians.map((t) => ({ id: t.id, name: t.name }))}
            onSelect={setTechnicianId}
            placeholder="Assign technician (optional)"
          />
        )}

        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-4">
          Scheduling
        </Text>

        <FormField label="Date" value={scheduledDate} onChangeText={setScheduledDate} placeholder="YYYY-MM-DD" />

        <View className="flex-row gap-3">
          <View className="flex-1">
            <FormField label="Start Time" value={scheduledStartTime} onChangeText={setScheduledStartTime} placeholder="09:00" />
          </View>
          <View className="flex-1">
            <FormField label="End Time" value={scheduledEndTime} onChangeText={setScheduledEndTime} placeholder="11:00" />
          </View>
        </View>

        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-4">
          Details
        </Text>

        <FormField label="Estimated Cost" value={estimatedCost} onChangeText={setEstimatedCost} placeholder="0.00" keyboardType="decimal-pad" />
        <FormField label="Actual Cost" value={actualCost} onChangeText={setActualCost} placeholder="0.00" keyboardType="decimal-pad" />
        <FormField label="Service Address" value={address} onChangeText={setAddress} placeholder="Job location address" />
        <FormField label="Notes" value={notes} onChangeText={setNotes} placeholder="Internal notes..." multiline />
        <FormField label="Completion Notes" value={completionNotes} onChangeText={setCompletionNotes} placeholder="Notes on completed work..." multiline />

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
