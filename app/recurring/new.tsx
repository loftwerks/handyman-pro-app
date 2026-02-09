import { ScrollView, Text, View, Pressable, TextInput, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScreenContainer } from "@/components/screen-container";
import { trpc } from "@/lib/trpc";
import { useColors } from "@/hooks/use-colors";

export default function NewRecurringServiceScreen() {
  const router = useRouter();
  const colors = useColors();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [frequency, setFrequency] = useState("monthly");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [startDate, setStartDate] = useState(new Date().toISOString().split("T")[0]);
  const [isLoading, setIsLoading] = useState(false);

  const createMutation = trpc.recurringServices.create.useMutation();

  const handleCreate = async () => {
    if (!title.trim()) {
      Alert.alert("Error", "Please enter a service title");
      return;
    }

    setIsLoading(true);
    try {
      await createMutation.mutateAsync({
        clientId: 1, // Default for demo - would be selected from UI
        title,
        description: description || null,
        frequency: frequency as any,
        estimatedCost: estimatedCost || null,
        address: address || null,
        notes: notes || null,
        startDate,
        endDate: null,
      });

      Alert.alert("Success", "Recurring service created");
      router.back();
    } catch (error) {
      Alert.alert("Error", "Failed to create recurring service");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ScreenContainer className="p-4">
      <ScrollView contentContainerStyle={{ paddingBottom: 20 }}>
        <Text className="text-2xl font-bold text-foreground mb-6">New Recurring Service</Text>

        {/* Title */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Service Title *</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            placeholder="e.g., Monthly Maintenance"
            value={title}
            onChangeText={setTitle}
            placeholderTextColor={colors.muted}
          />
        </View>

        {/* Description */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Description</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            placeholder="Service details..."
            value={description}
            onChangeText={setDescription}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={3}
          />
        </View>

        {/* Frequency */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Frequency</Text>
          <View className="flex-row flex-wrap gap-2">
            {["weekly", "biweekly", "monthly", "quarterly", "semiannually", "annually"].map((freq) => (
              <Pressable
                key={freq}
                onPress={() => setFrequency(freq)}
                style={({ pressed }) => [
                  {
                    opacity: pressed ? 0.7 : 1,
                    backgroundColor: frequency === freq ? colors.primary : colors.surface,
                    borderColor: frequency === freq ? colors.primary : colors.border,
                  },
                ]}
                className="border rounded-lg px-3 py-2"
              >
                <Text
                  className={frequency === freq ? "text-white font-semibold text-xs" : "text-foreground text-xs"}
                >
                  {freq.charAt(0).toUpperCase() + freq.slice(1)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Estimated Cost */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Estimated Cost</Text>
          <View className="flex-row items-center">
            <Text className="text-foreground mr-2">$</Text>
            <TextInput
              className="flex-1 bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
              placeholder="0.00"
              value={estimatedCost}
              onChangeText={setEstimatedCost}
              placeholderTextColor={colors.muted}
              keyboardType="decimal-pad"
            />
          </View>
        </View>

        {/* Address */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Service Address</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            placeholder="Service location..."
            value={address}
            onChangeText={setAddress}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={2}
          />
        </View>

        {/* Start Date */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Start Date</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            placeholder="YYYY-MM-DD"
            value={startDate}
            onChangeText={setStartDate}
            placeholderTextColor={colors.muted}
          />
        </View>

        {/* Notes */}
        <View className="mb-6">
          <Text className="text-sm font-semibold text-foreground mb-2">Notes</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            placeholder="Additional notes..."
            value={notes}
            onChangeText={setNotes}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={3}
          />
        </View>

        {/* Create Button */}
        <Pressable
          onPress={handleCreate}
          disabled={isLoading}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        >
          <View className="bg-primary rounded-lg py-4 items-center">
            <Text className="text-white font-semibold text-base">
              {isLoading ? "Creating..." : "Create Recurring Service"}
            </Text>
          </View>
        </Pressable>
      </ScrollView>
    </ScreenContainer>
  );
}
