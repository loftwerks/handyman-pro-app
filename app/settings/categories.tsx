import { FlatList, Text, View, Pressable, TextInput, Alert, ActivityIndicator, Modal } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface CategoryItemProps {
  id: number;
  name: string;
  description: string | null;
  onEdit: () => void;
}

function CategoryItem({ name, description, onEdit }: CategoryItemProps) {
  const colors = useColors();

  return (
    <Pressable
      onPress={onEdit}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
    >
      <View className="flex-row items-center justify-between">
        <View className="flex-1 mr-3">
          <Text className="text-base font-semibold text-foreground">{name}</Text>
          {description && (
            <Text className="text-sm text-muted mt-1" numberOfLines={2}>
              {description}
            </Text>
          )}
        </View>
        <View className="items-end">
          <IconSymbol name="pencil" size={16} color={colors.muted} />
        </View>
      </View>
    </Pressable>
  );
}

export default function CategoriesScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const { data: categories, isLoading, refetch } = trpc.categories.list.useQuery();

  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");


  const createMutation = trpc.categories.create.useMutation({
    onSuccess: () => {
      utils.categories.list.invalidate();
      closeModal();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to create category");
    },
  });

  const updateMutation = trpc.categories.update.useMutation({
    onSuccess: () => {
      utils.categories.list.invalidate();
      closeModal();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update category");
    },
  });

  const openModal = (category?: { id: number; name: string; description: string | null }) => {
    if (category) {
      setEditingId(category.id);
      setName(category.name);
      setDescription(category.description || "");

    } else {
      setEditingId(null);
      setName("");
      setDescription("");

    }
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setEditingId(null);
    setName("");
    setDescription("");
  };

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert("Error", "Category name is required");
      return;
    }

    if (editingId) {
      updateMutation.mutate({
        id: editingId,
        name: name.trim(),
        description: description.trim() || null,
      });
    } else {
      createMutation.mutate({
        name: name.trim(),
        description: description.trim() || null,
      });
    }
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
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Service Categories</Text>
        <Pressable
          onPress={() => openModal()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary w-10 h-10 rounded-full items-center justify-center"
        >
          <IconSymbol name="plus" size={24} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* Category List */}
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={categories || []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <CategoryItem
              id={item.id}
              name={item.name}
              description={item.description}
              onEdit={() => openModal({ id: item.id, name: item.name, description: item.description })}
            />
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="wrench.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No categories yet</Text>
              <Pressable
                onPress={() => openModal()}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-4 bg-primary px-6 py-3 rounded-full"
              >
                <Text className="text-white font-semibold">Add Category</Text>
              </Pressable>
            </View>
          }
        />
      )}

      {/* Add/Edit Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeModal}
      >
        <View className="flex-1 bg-background">
          {/* Modal Header */}
          <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
            <Pressable
              onPress={closeModal}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="w-10 h-10 items-center justify-center"
            >
              <IconSymbol name="xmark" size={24} color={colors.foreground} />
            </Pressable>
            <Text className="text-lg font-semibold text-foreground">
              {editingId ? "Edit Category" : "New Category"}
            </Text>
            <Pressable
              onPress={handleSave}
              disabled={createMutation.isPending || updateMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary px-4 py-2 rounded-full"
            >
              {createMutation.isPending || updateMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Save</Text>
              )}
            </Pressable>
          </View>

          {/* Form */}
          <View className="flex-1 px-4 pt-4">
            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">
                Name <Text className="text-error">*</Text>
              </Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={name}
                onChangeText={setName}
                placeholder="Category name"
                placeholderTextColor={colors.muted}
              />
            </View>

            <View className="mb-4">
              <Text className="text-sm font-medium text-foreground mb-2">Description</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground min-h-[80px]"
                value={description}
                onChangeText={setDescription}
                placeholder="Brief description of this service category"
                placeholderTextColor={colors.muted}
                multiline
                textAlignVertical="top"
              />
            </View>


          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}
