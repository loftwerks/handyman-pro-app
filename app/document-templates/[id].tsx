/**
 * Document template — edit (Phase 10E) — route `/document-templates/[id]`.
 *
 * Name, body template ({{placeholders}}) and the default flag, wired
 * to documentTemplates.update (admin-only). The kind cannot change —
 * a template belongs to one kind. Marking a template default clears
 * the previous default for that kind (backend).
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route);
 * editing is admin-only.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState, useEffect } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  TEMPLATE_PLACEHOLDERS,
  jobDocumentKindLabel,
  useDocumentTemplateDetail,
  useUpdateDocumentTemplate,
  validateDocumentTemplateForm,
} from "@/lib/phase10e";

export default function DocumentTemplateDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const templateId = parseInt(id || "0", 10);
  const { template, isLoading, notFound, refetch } = useDocumentTemplateDetail(
    Number.isNaN(templateId) ? null : templateId,
  );
  const [name, setName] = useState("");
  const [bodyTemplate, setBodyTemplate] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [seeded, setSeeded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const updateMutation = useUpdateDocumentTemplate();

  useEffect(() => {
    if (template && !seeded) {
      setName(template.name);
      setBodyTemplate(template.bodyTemplate);
      setIsDefault(template.isDefault);
      setSeeded(true);
    }
  }, [template, seeded]);

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!template || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Document template not found.</Text>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 bg-primary px-6 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Go Back</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  const handleSave = () => {
    const errors = validateDocumentTemplateForm({ kind: template.kind, name, bodyTemplate });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    setError(null);
    updateMutation.mutate(
      { id: templateId, name: name.trim(), bodyTemplate: bodyTemplate.trim(), isDefault },
      {
        onSuccess: () => {
          setResult("Template saved.");
          void utils.documentTemplates.get.invalidate({ id: templateId });
          void utils.documentTemplates.list.invalidate();
          void refetch();
        },
        onError: (err) => setError(err.message || "Could not save the template."),
      },
    );
  };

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
        <Text className="text-lg font-semibold text-foreground">Edit template</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-xl font-bold text-foreground mb-1">{template.name}</Text>
        <Text className="text-base text-muted mb-4">
          {jobDocumentKindLabel(template.kind)}
          {template.isDefault ? " · Default for this kind" : ""}
        </Text>
        <Text className="text-sm text-muted mb-4">
          Placeholders: {TEMPLATE_PLACEHOLDERS.map((p) => `{{${p}}}`).join(", ")}. The kind cannot
          change — create a new template for a different kind.
        </Text>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Name</Text>
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
            value={name}
            onChangeText={setName}
            placeholder="Template name"
            placeholderTextColor={colors.muted}
            editable={isAdmin}
          />
          <Text className="text-sm text-muted">Body template</Text>
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
            value={bodyTemplate}
            onChangeText={setBodyTemplate}
            placeholder="Template body with {{placeholders}}"
            placeholderTextColor={colors.muted}
            multiline
            numberOfLines={8}
            textAlignVertical="top"
            editable={isAdmin}
          />
          <Pressable
            onPress={() => isAdmin && setIsDefault(!isDefault)}
            disabled={!isAdmin}
            style={({ pressed }) => [{ opacity: pressed || !isAdmin ? 0.5 : 0.7 }]}
            className="flex-row items-center mb-3"
          >
            <View
              className={`w-5 h-5 rounded border-2 mr-2 items-center justify-center ${isDefault ? "border-primary bg-primary" : "border-border"}`}
            >
              {isDefault ? <Text className="text-white text-xs font-bold">✓</Text> : null}
            </View>
            <Text className="text-base text-foreground">
              Default for {jobDocumentKindLabel(template.kind)}
            </Text>
          </Pressable>
          <Text className="text-sm text-muted mb-3">
            Marking a template default clears the previous default for that kind.
          </Text>
          {result ? <Text className="text-base text-foreground mb-3">{result}</Text> : null}
          {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}
          {!isAdmin ? (
            <Text className="text-sm text-muted mb-3">
              Only an owner or admin can edit document templates.
            </Text>
          ) : null}
          <Pressable
            onPress={handleSave}
            disabled={!isAdmin || updateMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed || !isAdmin ? 0.5 : 0.7 }]}
            className="bg-primary py-4 rounded-xl items-center"
          >
            {updateMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Save template</Text>
            )}
          </Pressable>
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
