/**
 * Instant-quote flow manager (Phase 9) — route `/instant-quotes/flows`.
 *
 * Admin only (create/update/delete are admin procedures on the
 * backend). Lists the business's flows, activates/deactivates them,
 * and edits the questionnaire: each question has a key (lowercase,
 * unique), a label, a type (choice / number / text) and a required
 * flag; choice questions carry options with an optional price
 * contribution — either a flat priceDelta or a price book item (whose
 * CURRENT unit price is used when active). Deleting a flow that
 * already has quotes is refused by the server — deactivate it instead.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  isValidQuestionKey,
  useCreateInstantQuoteFlow,
  useDeleteInstantQuoteFlow,
  useInstantQuoteFlows,
  useUpdateInstantQuoteFlow,
  type InstantQuoteFlow,
  type InstantQuoteQuestionInput,
  type InstantQuoteQuestionType,
} from "@/lib/phase9";

function newQuestion(): InstantQuoteQuestionInput {
  return { key: "", label: "", type: "choice", required: true, options: [{ value: "", label: "" }] };
}

export default function InstantQuoteFlowsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { flows, featureEnabled, isLoading, refetch } = useInstantQuoteFlows();
  const { data: categories } = trpc.categories.list.useQuery();
  const { data: priceBookItems } = trpc.priceBook.list.useQuery({ activeOnly: true });

  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [serviceCategoryId, setServiceCategoryId] = useState<number | null>(null);
  const [active, setActive] = useState(true);
  const [questions, setQuestions] = useState<InstantQuoteQuestionInput[]>([newQuestion()]);
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => {
    void utils.instantQuoteFlows.list.invalidate();
    void refetch();
  };

  const createMutation = useCreateInstantQuoteFlow();
  const updateMutation = useUpdateInstantQuoteFlow();
  const deleteMutation = useDeleteInstantQuoteFlow();

  const createOptions = {
    onSuccess: () => {
      setError(null);
      setShowForm(false);
      invalidate();
    },
    onError: (err: { message: string }) => setError(err.message || "Could not create the flow."),
  };
  const updateOptions = {
    onSuccess: () => {
      setError(null);
      setShowForm(false);
      setEditingId(null);
      invalidate();
    },
    onError: (err: { message: string }) => setError(err.message || "Could not save the flow."),
  };
  const deleteOptions = {
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: (err: { message: string }) => setError(err.message || "Could not delete the flow."),
  };
  // List-row toggle: only refresh, never close the edit form.
  const toggleOptions = {
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: (err: { message: string }) => setError(err.message || "Could not save the flow."),
  };

  if (!isAdmin) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            Only the business owner or an admin can manage instant-quote flows.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  const startCreate = () => {
    setEditingId(null);
    setName("");
    setServiceCategoryId(null);
    setActive(true);
    setQuestions([newQuestion()]);
    setError(null);
    setShowForm(true);
  };

  const startEdit = (flow: InstantQuoteFlow) => {
    setEditingId(flow.id);
    setName(flow.name);
    setServiceCategoryId(flow.serviceCategoryId ?? null);
    setActive(flow.active);
    setQuestions(
      (flow.questions ?? []).map((q) => ({
        key: q.key,
        label: q.label,
        type: q.type,
        required: q.required,
        options: (q.options ?? []).map((o) => ({
          value: o.value,
          label: o.label,
          priceDelta: o.priceDelta,
          priceBookItemId: o.priceBookItemId,
        })),
      })),
    );
    setError(null);
    setShowForm(true);
  };

  const updateQuestion = (index: number, patch: Partial<InstantQuoteQuestionInput>) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  const validate = (): string | null => {
    if (!name.trim()) return "Give the flow a name.";
    if (questions.length === 0) return "Add at least one question.";
    const keys = new Set<string>();
    for (const q of questions) {
      if (!isValidQuestionKey(q.key)) return `Question key "${q.key}" must be lowercase letters, digits and underscores.`;
      if (keys.has(q.key)) return `Question key "${q.key}" is used twice — keys must be unique.`;
      keys.add(q.key);
      if (!q.label.trim()) return "Every question needs a label.";
      if (q.type === "choice") {
        if (!q.options || q.options.length === 0) return `"${q.label}" is a choice question but has no options.`;
        for (const o of q.options) {
          if (!o.value.trim() || !o.label.trim()) return `Every option of "${q.label}" needs a value and a label.`;
        }
      }
    }
    return null;
  };

  const handleSave = () => {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    const input = {
      name: name.trim(),
      serviceCategoryId,
      active,
      questions: questions.map((q) => ({
        key: q.key,
        label: q.label.trim(),
        type: q.type,
        required: q.required,
        ...(q.type === "choice"
          ? {
              options: (q.options ?? []).map((o) => ({
                value: o.value.trim(),
                label: o.label.trim(),
                ...(o.priceDelta !== undefined ? { priceDelta: o.priceDelta } : {}),
                ...(o.priceBookItemId !== undefined ? { priceBookItemId: o.priceBookItemId } : {}),
              })),
            }
          : {}),
      })),
    };
    setError(null);
    if (editingId === null) {
      createMutation.mutate(input, createOptions);
    } else {
      updateMutation.mutate({ id: editingId, ...input }, updateOptions);
    }
  };

  const handleDelete = (flow: InstantQuoteFlow) => {
    Alert.alert(
      "Delete flow?",
      `Delete "${flow.name}"? This only works when no quotes used it — otherwise deactivate it instead.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => deleteMutation.mutate({ id: flow.id }, deleteOptions) },
      ],
    );
  };

  const saving = createMutation.isPending || updateMutation.isPending;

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
        <Text className="text-lg font-semibold text-foreground">Quote Flows</Text>
        <Pressable
          onPress={startCreate}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary w-10 h-10 rounded-full items-center justify-center"
        >
          <IconSymbol name="plus" size={24} color="#FFFFFF" />
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!featureEnabled ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              Instant quotes are disabled for this business — flows can&apos;t be used until an
              admin re-enables the feature in feature flags.
            </Text>
          </View>
        ) : null}

        {error ? <Text className="text-base text-error mb-4">{error}</Text> : null}

        {showForm ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground mb-3">
              {editingId === null ? "New flow" : `Edit flow #${editingId}`}
            </Text>

            <Text className="text-sm font-medium text-foreground mb-2">Name *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
              value={name}
              onChangeText={setName}
              placeholder="e.g. Faucet replacement"
              placeholderTextColor={colors.muted}
            />

            <Text className="text-sm font-medium text-foreground mb-2">Service category</Text>
            <View className="flex-row flex-wrap mb-4">
              <Pressable
                onPress={() => setServiceCategoryId(null)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${serviceCategoryId === null ? "bg-primary border-primary" : "bg-background border-border"}`}
              >
                <Text className={`text-sm font-medium ${serviceCategoryId === null ? "text-white" : "text-foreground"}`}>None</Text>
              </Pressable>
              {(categories ?? []).map((category) => {
                const selected = serviceCategoryId === category.id;
                return (
                  <Pressable
                    key={category.id}
                    onPress={() => setServiceCategoryId(category.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>{category.name}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              onPress={() => setActive((v) => !v)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center mb-4"
            >
              <View className={`w-6 h-6 rounded-md border items-center justify-center mr-2 ${active ? "bg-primary border-primary" : "bg-background border-border"}`}>
                {active ? <IconSymbol name="checkmark" size={16} color="#FFFFFF" /> : null}
              </View>
              <Text className="text-sm text-foreground">Active (customers can use it)</Text>
            </Pressable>

            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Questions</Text>
            {questions.map((question, qi) => (
              <View key={qi} className="bg-background rounded-xl p-3 border border-border mb-3">
                <View className="flex-row items-center justify-between mb-2">
                  <Text className="text-sm font-semibold text-foreground">Question {qi + 1}</Text>
                  <Pressable
                    onPress={() => setQuestions((prev) => prev.filter((_, i) => i !== qi))}
                    disabled={questions.length <= 1}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  >
                    <Text className="text-sm text-error font-medium">Remove</Text>
                  </Pressable>
                </View>
                <TextInput
                  className="bg-surface border border-border rounded-xl px-3 py-2.5 text-base text-foreground mb-2"
                  value={question.key}
                  onChangeText={(text) => updateQuestion(qi, { key: text.replace(/\s+/g, "_") })}
                  placeholder="key — e.g. faucet_type"
                  placeholderTextColor={colors.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TextInput
                  className="bg-surface border border-border rounded-xl px-3 py-2.5 text-base text-foreground mb-2"
                  value={question.label}
                  onChangeText={(text) => updateQuestion(qi, { label: text })}
                  placeholder="Label — e.g. What kind of faucet?"
                  placeholderTextColor={colors.muted}
                />
                <View className="flex-row flex-wrap mb-2">
                  {(["choice", "number", "text"] as InstantQuoteQuestionType[]).map((type) => {
                    const selected = question.type === type;
                    return (
                      <Pressable
                        key={type}
                        onPress={() =>
                          updateQuestion(qi, {
                            type,
                            options: type === "choice" ? (question.options ?? [{ value: "", label: "" }]) : undefined,
                          })
                        }
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
                      >
                        <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>{type}</Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    onPress={() => updateQuestion(qi, { required: !question.required })}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="flex-row items-center ml-1"
                  >
                    <View className={`w-5 h-5 rounded border items-center justify-center mr-1 ${question.required ? "bg-primary border-primary" : "bg-surface border-border"}`}>
                      {question.required ? <IconSymbol name="checkmark" size={14} color="#FFFFFF" /> : null}
                    </View>
                    <Text className="text-sm text-foreground">Required</Text>
                  </Pressable>
                </View>
                {question.type === "choice" ? (
                  <View>
                    {(question.options ?? []).map((option, oi) => (
                      <View key={oi} className="border-t border-border pt-2 mt-2">
                        <View className="flex-row items-center justify-between">
                          <Text className="text-sm font-medium text-muted">Option {oi + 1}</Text>
                          <Pressable
                            onPress={() =>
                              updateQuestion(qi, {
                                options: (question.options ?? []).filter((_, i) => i !== oi),
                              })
                            }
                            disabled={(question.options ?? []).length <= 1}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                          >
                            <Text className="text-sm text-error">Remove</Text>
                          </Pressable>
                        </View>
                        <TextInput
                          className="bg-surface border border-border rounded-xl px-3 py-2 text-base text-foreground mt-2"
                          value={option.value}
                          onChangeText={(text) => {
                            const options = [...(question.options ?? [])];
                            options[oi] = { ...options[oi], value: text.replace(/\s+/g, "_") };
                            updateQuestion(qi, { options });
                          }}
                          placeholder="value — e.g. standard"
                          placeholderTextColor={colors.muted}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        <TextInput
                          className="bg-surface border border-border rounded-xl px-3 py-2 text-base text-foreground mt-2"
                          value={option.label}
                          onChangeText={(text) => {
                            const options = [...(question.options ?? [])];
                            options[oi] = { ...options[oi], label: text };
                            updateQuestion(qi, { options });
                          }}
                          placeholder="label — e.g. Standard faucet"
                          placeholderTextColor={colors.muted}
                        />
                        <TextInput
                          className="bg-surface border border-border rounded-xl px-3 py-2 text-base text-foreground mt-2"
                          value={option.priceDelta !== undefined ? String(option.priceDelta) : ""}
                          onChangeText={(text) => {
                            const options = [...(question.options ?? [])];
                            const n = parseFloat(text);
                            const next = { ...options[oi] };
                            if (text.trim() === "" || Number.isNaN(n)) delete next.priceDelta;
                            else next.priceDelta = n;
                            options[oi] = next;
                            updateQuestion(qi, { options });
                          }}
                          placeholder="Flat price contribution $ (optional)"
                          placeholderTextColor={colors.muted}
                          keyboardType="decimal-pad"
                        />
                        <Text className="text-xs text-muted mt-2 mb-1">
                          Price book item (uses its current price when active — leave empty for the flat amount above)
                        </Text>
                        <View className="flex-row flex-wrap">
                          <Pressable
                            onPress={() => {
                              const options = [...(question.options ?? [])];
                              const next = { ...options[oi] };
                              delete next.priceBookItemId;
                              options[oi] = next;
                              updateQuestion(qi, { options });
                            }}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${option.priceBookItemId === undefined ? "bg-primary border-primary" : "bg-surface border-border"}`}
                          >
                            <Text className={`text-sm ${option.priceBookItemId === undefined ? "text-white" : "text-foreground"}`}>None</Text>
                          </Pressable>
                          {(priceBookItems ?? []).map((item) => {
                            const selected = option.priceBookItemId === item.id;
                            return (
                              <Pressable
                                key={item.id}
                                onPress={() => {
                                  const options = [...(question.options ?? [])];
                                  options[oi] = { ...options[oi], priceBookItemId: item.id };
                                  updateQuestion(qi, { options });
                                }}
                                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                                className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
                              >
                                <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                                  {item.name} (${Number(item.unitPrice).toFixed(2)})
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    ))}
                    <Pressable
                      onPress={() =>
                        updateQuestion(qi, {
                          options: [...(question.options ?? []), { value: "", label: "" }],
                        })
                      }
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="mt-2"
                    >
                      <Text className="text-sm text-primary font-medium">+ Add option</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ))}
            <Pressable
              onPress={() => setQuestions((prev) => [...prev, newQuestion()])}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mb-3"
            >
              <Text className="text-sm text-primary font-medium">+ Add question</Text>
            </Pressable>

            <View className="flex-row gap-2">
              <Pressable
                onPress={handleSave}
                disabled={saving}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-primary rounded-xl py-3 items-center"
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text className="text-white font-semibold">{editingId === null ? "Create flow" : "Save flow"}</Text>
                )}
              </Pressable>
              <Pressable
                onPress={() => {
                  setShowForm(false);
                  setEditingId(null);
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-background border border-border rounded-xl py-3 items-center"
              >
                <Text className="text-foreground font-semibold">Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {flows.length === 0 ? (
          <Text className="text-base text-muted">
            No quote flows yet. Create one so customers can get an instant quote from your public
            link.
          </Text>
        ) : (
          flows.map((flow) => (
            <View key={flow.id} className="bg-surface rounded-xl p-4 border border-border mb-3">
              <View className="flex-row justify-between">
                <Text className="text-base font-semibold text-foreground flex-1 mr-2">{flow.name}</Text>
                <Text className={`text-sm font-medium ${flow.active ? "text-success" : "text-muted"}`}>
                  {flow.active ? "Active" : "Inactive"}
                </Text>
              </View>
              <Text className="text-sm text-muted mt-1">
                {(flow.questions ?? []).length} question{(flow.questions ?? []).length === 1 ? "" : "s"}
                {flow.serviceCategoryId ? ` · category #${flow.serviceCategoryId}` : ""}
              </Text>
              <View className="flex-row gap-2 mt-3">
                <Pressable
                  onPress={() => startEdit(flow)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-background border border-border rounded-xl py-2.5 items-center"
                >
                  <Text className="text-foreground font-semibold text-sm">Edit</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    updateMutation.mutate({ id: flow.id, active: !flow.active }, toggleOptions)
                  }
                  disabled={updateMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-background border border-border rounded-xl py-2.5 items-center"
                >
                  <Text className="text-foreground font-semibold text-sm">
                    {flow.active ? "Deactivate" : "Activate"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleDelete(flow)}
                  disabled={deleteMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-background border border-error rounded-xl py-2.5 items-center"
                >
                  <Text className="font-semibold text-sm" style={{ color: colors.error }}>
                    Delete
                  </Text>
                </Pressable>
              </View>
            </View>
          ))
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
