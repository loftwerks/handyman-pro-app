import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useState, useEffect } from "react";
import { ScreenContainer } from "@/components/screen-container";
import { trpc } from "@/lib/trpc";
import { useColors } from "@/hooks/use-colors";

export default function RecurringServiceDetailScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams();
  const serviceId = typeof id === "string" ? parseInt(id) : 0;

  const { data: service, isLoading } = trpc.recurringServices.get.useQuery({ id: serviceId });
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const updateMutation = trpc.recurringServices.update.useMutation();
  const deleteMutation = trpc.recurringServices.delete.useMutation();
  const pauseMutation = trpc.recurringServices.pause.useMutation();
  const resumeMutation = trpc.recurringServices.resume.useMutation();

  // Initialize form when service loads
  useEffect(() => {
    if (service) {
      setTitle(service.title);
      setDescription(service.description || "");
      setEstimatedCost(service.estimatedCost?.toString() || "");
      setAddress(service.address || "");
      setNotes(service.notes || "");
    }
  }, [service]);

  const handleUpdate = async () => {
    setIsSaving(true);
    try {
      await updateMutation.mutateAsync({
        id: serviceId,
        title,
        description: description || null,
        estimatedCost: estimatedCost || null,
        address: address || null,
        notes: notes || null,
      });
      Alert.alert("Success", "Recurring service updated");
      router.back();
    } catch (error) {
      Alert.alert("Error", "Failed to update recurring service");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = () => {
    Alert.alert("Delete", "Are you sure you want to delete this recurring service?", [
      { text: "Cancel", onPress: () => {} },
      {
        text: "Delete",
        onPress: async () => {
          try {
            await deleteMutation.mutateAsync({ id: serviceId });
            Alert.alert("Success", "Recurring service deleted");
            router.back();
          } catch (error) {
            Alert.alert("Error", "Failed to delete recurring service");
          }
        },
        style: "destructive",
      },
    ]);
  };

  const handlePause = async () => {
    try {
      await pauseMutation.mutateAsync({ id: serviceId });
      Alert.alert("Success", "Recurring service paused");
      router.back();
    } catch (error) {
      Alert.alert("Error", "Failed to pause recurring service");
    }
  };

  const handleResume = async () => {
    try {
      await resumeMutation.mutateAsync({ id: serviceId });
      Alert.alert("Success", "Recurring service resumed");
      router.back();
    } catch (error) {
      Alert.alert("Error", "Failed to resume recurring service");
    }
  };

  if (isLoading) {
    return (
      <ScreenContainer className="justify-center items-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!service) {
    return (
      <ScreenContainer className="justify-center items-center">
        <Text className="text-foreground">Service not found</Text>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer className="p-4">
      <ScrollView contentContainerStyle={{ paddingBottom: 20 }}>
        <View className="flex-row justify-between items-center mb-6">
          <Text className="text-2xl font-bold text-foreground">Service Details</Text>
          <View
            className={`px-3 py-1 rounded ${
              service.status === "active" ? "bg-success/20" : "bg-warning/20"
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                service.status === "active" ? "text-success" : "text-warning"
              }`}
            >
              {service.status.charAt(0).toUpperCase() + service.status.slice(1)}
            </Text>
          </View>
        </View>

        {/* Title */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Service Title</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            value={title}
            onChangeText={setTitle}
            placeholderTextColor={colors.muted}
          />
        </View>

        {/* Frequency Info */}
        <View className="mb-4 bg-surface border border-border rounded-lg p-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Frequency</Text>
          <Text className="text-base text-foreground capitalize">{service.frequency}</Text>
          {service.nextServiceDate && (
            <Text className="text-sm text-muted mt-2">
              Next: {new Date(service.nextServiceDate).toLocaleDateString()}
            </Text>
          )}
        </View>

        {/* Description */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Description</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            value={description}
            onChangeText={setDescription}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={3}
          />
        </View>

        {/* Estimated Cost */}
        <View className="mb-4">
          <Text className="text-sm font-semibold text-foreground mb-2">Estimated Cost</Text>
          <View className="flex-row items-center">
            <Text className="text-foreground mr-2">$</Text>
            <TextInput
              className="flex-1 bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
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
            value={address}
            onChangeText={setAddress}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={2}
          />
        </View>

        {/* Notes */}
        <View className="mb-6">
          <Text className="text-sm font-semibold text-foreground mb-2">Notes</Text>
          <TextInput
            className="bg-surface border border-border rounded-lg px-4 py-3 text-foreground"
            value={notes}
            onChangeText={setNotes}
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={3}
          />
        </View>

        {/* Action Buttons */}
        <View className="gap-3 mb-6">
          <Pressable
            onPress={handleUpdate}
            disabled={isSaving}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <View className="bg-primary rounded-lg py-3 items-center">
              <Text className="text-white font-semibold">{isSaving ? "Saving..." : "Save Changes"}</Text>
            </View>
          </Pressable>

          {service.status === "active" ? (
            <Pressable
              onPress={handlePause}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <View className="bg-warning rounded-lg py-3 items-center">
                <Text className="text-white font-semibold">Pause Service</Text>
              </View>
            </Pressable>
          ) : (
            <Pressable
              onPress={handleResume}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <View className="bg-success rounded-lg py-3 items-center">
                <Text className="text-white font-semibold">Resume Service</Text>
              </View>
            </Pressable>
          )}

          <Pressable
            onPress={handleDelete}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <View className="bg-error rounded-lg py-3 items-center">
              <Text className="text-white font-semibold">Delete Service</Text>
            </View>
          </Pressable>
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}
