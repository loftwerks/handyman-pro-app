/**
 * Document templates — list + create (Phase 10E) — route `/document-templates`.
 *
 * Per-kind body templates with {{placeholders}} (clientName,
 * jobAddress, jobTitle, businessName, businessPhone, businessEmail,
 * estimateNumber, total). Generation uses the template marked
 * default for the kind and falls back to the built-in deterministic
 * body when none is marked default. Unknown or missing placeholders
 * are left verbatim and listed in the generated document — never
 * silently dropped or invented.
 *
 * Create is admin-only; the list is staff-readable. Marking a
 * template default clears the old default for the kind (backend).
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  JOB_DOCUMENT_KINDS,
  TEMPLATE_PLACEHOLDERS,
  jobDocumentKindLabel,
  useCreateDocumentTemplate,
  useDocumentTemplates,
  validateDocumentTemplateForm,
  type JobDocumentKind,
} from "@/lib/phase10e";

type KindFilter = "all" | JobDocumentKind;

export default function DocumentTemplatesScreen() {
  const router = useRouter();
  const colors = useColors();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [kind, setKind] = useState<JobDocumentKind>("contract");
  const [name, setName] = useState("");
  const [bodyTemplate, setBodyTemplate] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const { templates, isLoading, refetch } = useDocumentTemplates();
  const createMutation = useCreateDocumentTemplate();

  const visible =
    kindFilter === "all" ? templates : templates.filter((t) => t.kind === kindFilter);

  const handleCreate = () => {
    const errors = validateDocumentTemplateForm({ kind, name, bodyTemplate });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    setError(null);
    createMutation.mutate(
      { kind, name: name.trim(), bodyTemplate: bodyTemplate.trim(), isDefault },
      {
        onSuccess: (template) => {
          setResult(
            template
              ? `Template "${template.name}" created${template.isDefault ? " and marked as the default for " + jobDocumentKindLabel(template.kind) : ""}.`
              : "Template created.",
          );
          setName("");
          setBodyTemplate("");
          setIsDefault(false);
          void refetch();
        },
        onError: (err) => setError(err.message || "Could not create the template."),
      },
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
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
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Document templates</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Body templates for generated documents. Placeholders:{" "}
          {TEMPLATE_PLACEHOLDERS.map((p) => `{{${p}}}`).join(", ")}. A placeholder with no value
          is left as-is in the generated document and flagged for review — never invented.
        </Text>

        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Kind</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
          <View className="flex-row gap-2">
            {[{ value: "all" as KindFilter, label: "All kinds" }].concat(
              JOB_DOCUMENT_KINDS.map((k) => ({ value: k as KindFilter, label: jobDocumentKindLabel(k) })),
            ).map((filter) => {
              const selected = kindFilter === filter.value;
              return (
                <Pressable
                  key={filter.value}
                  onPress={() => setKindFilter(filter.value)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full ${selected ? "bg-primary" : "bg-surface border border-border"}`}
                >
                  <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                    {filter.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        {visible.length === 0 ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">No templates for this kind yet.</Text>
            <Text className="text-sm text-muted mt-1">
              Generation falls back to the built-in deterministic body when no default template
              exists for a kind.
            </Text>
          </View>
        ) : (
          visible.map((template) => (
            <Pressable
              key={template.id}
              onPress={() => router.push(`/document-templates/${template.id}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="flex-row items-start justify-between">
                <View className="flex-1 mr-3">
                  <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                    {template.name}
                  </Text>
                  <Text className="text-sm text-muted mt-1">
                    {jobDocumentKindLabel(template.kind)}
                    {template.isDefault ? " · Default" : ""}
                  </Text>
                  <Text className="text-sm text-muted mt-1" numberOfLines={2}>
                    {template.bodyTemplate}
                  </Text>
                </View>
                <Text className="text-sm text-primary font-medium">Edit →</Text>
              </View>
            </Pressable>
          ))
        )}

        {isAdmin ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2 mt-2">New template</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-sm text-muted">Kind</Text>
              <View className="flex-row flex-wrap gap-2 mt-1 mb-3">
                {JOB_DOCUMENT_KINDS.map((k) => {
                  const selected = kind === k;
                  return (
                    <Pressable
                      key={k}
                      onPress={() => setKind(k)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className={`px-4 py-2 rounded-full ${selected ? "bg-primary" : "bg-surface border border-border"}`}
                    >
                      <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                        {jobDocumentKindLabel(k)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text className="text-sm text-muted">Name</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
                value={name}
                onChangeText={setName}
                placeholder="e.g. Standard contract"
                placeholderTextColor={colors.muted}
              />
              <Text className="text-sm text-muted">Body template</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-1 mb-3"
                value={bodyTemplate}
                onChangeText={setBodyTemplate}
                placeholder={"This agreement is between {{businessName}} and {{clientName}} for {{jobTitle}} at {{jobAddress}}."}
                placeholderTextColor={colors.muted}
                multiline
                numberOfLines={5}
                textAlignVertical="top"
              />
              <Pressable
                onPress={() => setIsDefault(!isDefault)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center mb-3"
              >
                <View
                  className={`w-5 h-5 rounded border-2 mr-2 items-center justify-center ${isDefault ? "border-primary bg-primary" : "border-border"}`}
                >
                  {isDefault ? <Text className="text-white text-xs font-bold">✓</Text> : null}
                </View>
                <Text className="text-base text-foreground">
                  Make this the default for {jobDocumentKindLabel(kind)}
                </Text>
              </Pressable>
              <Text className="text-sm text-muted mb-3">
                Marking a template default clears the previous default for that kind.
              </Text>
              {result ? <Text className="text-base text-foreground mb-3">{result}</Text> : null}
              {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}
              <Pressable
                onPress={handleCreate}
                disabled={createMutation.isPending}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary py-4 rounded-xl items-center"
              >
                {createMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-white font-semibold">Create template</Text>
                )}
              </Pressable>
            </View>
          </>
        ) : (
          <Text className="text-sm text-muted mb-4">
            Only an owner or admin can create or edit document templates.
          </Text>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
