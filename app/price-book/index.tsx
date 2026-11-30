/**
 * Phase 6 — Price book (admin): structured list of services and materials
 * with standard prices, labour rates and mark-ups. The estimate builder
 * pulls live prices from here (see components/price-book-picker.tsx), so
 * a price change here is reflected in new quotes without editing
 * templates one by one.
 *
 * Reached from More → Financial → Price Book.
 */
import { useState } from "react";
import { ScrollView, Text, View, TextInput, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  formatMoney,
  toNumber,
  isNotImplementedError,
  type PriceBookItem,
  type PriceBookItemType,
  type PriceBookInput,
} from "@/lib/phase6";

const EMPTY_FORM: PriceBookInput = {
  name: "",
  description: "",
  unit: "",
  unitPrice: 0,
  labourRate: null,
  markupPercent: null,
  category: "",
  type: "service",
  active: true,
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="mb-3">
      <Text className="text-sm font-medium text-foreground mb-2">{label}</Text>
      {children}
    </View>
  );
}

function TextField({
  value,
  onChangeText,
  placeholder,
  keyboardType,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "numeric" | "decimal-pad";
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#9CA3AF"
      keyboardType={keyboardType}
      className="bg-background border border-border rounded-xl px-4 py-3 text-foreground"
    />
  );
}

export default function PriceBookScreen() {
  const router = useRouter();
  const colors = useColors();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | PriceBookItemType>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<PriceBookInput>(EMPTY_FORM);

  const { data: items, isLoading, isError, error, refetch } = trpc.priceBook.list.useQuery({
    search: search.trim() || undefined,
    type: typeFilter === "all" ? undefined : typeFilter,
    category: categoryFilter === "all" ? undefined : categoryFilter,
  });

  const createMutation = trpc.priceBook.create.useMutation({
    onSuccess: () => {
      setShowForm(false);
      setForm(EMPTY_FORM);
      void refetch();
    },
    onError: (err) => Alert.alert("Error", err.message || "Failed to save item"),
  });

  const updateMutation = trpc.priceBook.update.useMutation({
    onSuccess: () => {
      setShowForm(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      void refetch();
    },
    onError: (err) => Alert.alert("Error", err.message || "Failed to save item"),
  });

  const deleteMutation = trpc.priceBook.delete.useMutation({
    onSuccess: (result) => {
      // The backend refuses to delete an item referenced by estimates
      // ({ deleted: false, referenced: true }) — deactivate it instead.
      if (result && result.deleted === false) {
        Alert.alert(
          "Item is in use",
          "This item is referenced by one or more estimates, so it cannot be deleted. Deactivate it instead and it will stop appearing in the estimate builder.",
        );
      }
      void refetch();
    },
    onError: (err) => Alert.alert("Error", err.message || "Failed to delete item"),
  });

  const categories = Array.from(
    new Set((items ?? []).map((i) => i.category).filter((c): c is string => !!c)),
  ).sort();

  const filtered = (items ?? []).filter((item) => {
    if (typeFilter !== "all" && item.type !== typeFilter) return false;
    if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
    return true;
  });

  const set = <K extends keyof PriceBookInput>(key: K, value: PriceBookInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const startAdd = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setShowForm(true);
  };

  const startEdit = (item: PriceBookItem) => {
    setForm({
      name: item.name,
      description: item.description ?? "",
      unit: item.unit ?? "",
      unitPrice: toNumber(item.unitPrice),
      labourRate: item.labourRate === null || item.labourRate === undefined ? null : toNumber(item.labourRate),
      markupPercent:
        item.markupPercent === null || item.markupPercent === undefined
          ? null
          : toNumber(item.markupPercent),
      category: item.category ?? "",
      type: item.type,
      active: item.active !== false,
    });
    setEditingId(item.id);
    setShowForm(true);
  };

  const handleSave = () => {
    if (!form.name.trim()) {
      Alert.alert("Check the form", "Enter a name for the item.");
      return;
    }
    if (form.unitPrice < 0) {
      Alert.alert("Check the form", "Unit price cannot be negative.");
      return;
    }
    const input: PriceBookInput = {
      ...form,
      name: form.name.trim(),
      description: form.description?.trim() || null,
      // Landed zod takes unit as string-only; omit for the "each" default.
      unit: form.unit?.trim() || undefined,
      category: form.category?.trim() || null,
    };
    if (editingId !== null) updateMutation.mutate({ ...input, id: editingId });
    else createMutation.mutate(input);
  };

  const handleDelete = (item: PriceBookItem) => {
    Alert.alert("Delete Item", `Delete "${item.name}" from the price book?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteMutation.mutate({ id: item.id }) },
    ]);
  };

  const saving = createMutation.isPending || updateMutation.isPending;
  const notAvailable = isError && isNotImplementedError(error);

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
        <Text className="text-lg font-semibold text-foreground">Price Book</Text>
        <Pressable
          onPress={startAdd}
          disabled={notAvailable}
          style={({ pressed }) => [{ opacity: pressed || notAvailable ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="plus.circle.fill" size={24} color={colors.primary} />
        </Pressable>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search by name…"
          placeholderTextColor="#9CA3AF"
          className="bg-surface border border-border rounded-xl px-4 py-3 text-foreground mb-3"
        />

        <View className="flex-row gap-2 mb-3">
          {(["all", "service", "material"] as const).map((t) => (
            <Pressable
              key={t}
              onPress={() => setTypeFilter(t)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-4 py-2 rounded-full border capitalize ${
                typeFilter === t ? "bg-primary border-primary" : "bg-surface border-border"
              }`}
            >
              <Text className={`text-sm font-medium capitalize ${typeFilter === t ? "text-white" : "text-foreground"}`}>
                {t === "all" ? "All types" : t}
              </Text>
            </Pressable>
          ))}
        </View>

        {categories.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
            <View className="flex-row gap-2">
              {["all", ...categories].map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setCategoryFilter(c)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full border ${
                    categoryFilter === c ? "bg-primary border-primary" : "bg-surface border-border"
                  }`}
                >
                  <Text className={`text-sm font-medium ${categoryFilter === c ? "text-white" : "text-foreground"}`}>
                    {c === "all" ? "All categories" : c}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        )}

        {showForm && (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground mb-3">
              {editingId !== null ? "Edit Item" : "New Price Book Item"}
            </Text>
            <Field label="Name *">
              <TextField value={form.name} onChangeText={(v) => set("name", v)} placeholder="e.g. Faucet replacement" />
            </Field>
            <Field label="Description">
              <TextField value={form.description ?? ""} onChangeText={(v) => set("description", v)} placeholder="What this covers" />
            </Field>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Field label="Type">
                  <View className="flex-row gap-2">
                    {(["service", "material"] as const).map((t) => (
                      <Pressable
                        key={t}
                        onPress={() => set("type", t)}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className={`flex-1 px-3 py-3 rounded-xl border items-center capitalize ${
                          form.type === t ? "bg-primary border-primary" : "bg-background border-border"
                        }`}
                      >
                        <Text className={`text-sm font-medium capitalize ${form.type === t ? "text-white" : "text-foreground"}`}>
                          {t}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </Field>
              </View>
              <View className="flex-1">
                <Field label="Unit">
                  <TextField value={form.unit ?? ""} onChangeText={(v) => set("unit", v)} placeholder="e.g. each, hour, ft" />
                </Field>
              </View>
            </View>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Field label="Unit price ($) *">
                  <TextField
                    value={String(form.unitPrice)}
                    onChangeText={(v) => set("unitPrice", parseFloat(v) || 0)}
                    keyboardType="decimal-pad"
                  />
                </Field>
              </View>
              <View className="flex-1">
                <Field label="Labour rate ($/hr)">
                  <TextField
                    value={form.labourRate === null || form.labourRate === undefined ? "" : String(form.labourRate)}
                    onChangeText={(v) => set("labourRate", v.trim() === "" ? null : parseFloat(v) || 0)}
                    keyboardType="decimal-pad"
                    placeholder="—"
                  />
                </Field>
              </View>
              <View className="flex-1">
                <Field label="Mark-up (%)">
                  <TextField
                    value={form.markupPercent === null || form.markupPercent === undefined ? "" : String(form.markupPercent)}
                    onChangeText={(v) => set("markupPercent", v.trim() === "" ? null : parseFloat(v) || 0)}
                    keyboardType="decimal-pad"
                    placeholder="—"
                  />
                </Field>
              </View>
            </View>
            <Field label="Category">
              <TextField value={form.category ?? ""} onChangeText={(v) => set("category", v)} placeholder="e.g. Plumbing" />
            </Field>
            <Pressable
              onPress={() => set("active", !form.active)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center mb-4"
            >
              <View
                className={`w-6 h-6 rounded-md border items-center justify-center mr-2 ${
                  form.active ? "bg-primary border-primary" : "bg-background border-border"
                }`}
              >
                {form.active && <IconSymbol name="checkmark" size={16} color="#FFFFFF" />}
              </View>
              <Text className="text-foreground">Active (available in the estimate builder)</Text>
            </Pressable>
            <View className="flex-row gap-2">
              <Pressable
                onPress={handleSave}
                disabled={saving}
                style={({ pressed }) => [{ opacity: pressed || saving ? 0.7 : 1 }]}
                className="flex-1 bg-primary rounded-xl py-3 items-center"
              >
                {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text className="text-white font-semibold">Save</Text>}
              </Pressable>
              <Pressable
                onPress={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-surface border border-border rounded-xl py-3 items-center"
              >
                <Text className="text-foreground font-semibold">Cancel</Text>
              </Pressable>
            </View>
          </View>
        )}

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : notAvailable ? (
          <View className="bg-surface rounded-xl p-6 border border-border items-center">
            <IconSymbol name="doc.text.fill" size={48} color={colors.muted} />
            <Text className="text-base text-muted mt-3 text-center">
              The price book is not available yet — the price-book API is still being built by the backend worker.
            </Text>
          </View>
        ) : isError ? (
          <Text className="text-sm text-muted">Could not load the price book: {error?.message ?? "unknown error"}</Text>
        ) : filtered.length === 0 ? (
          <View className="bg-surface rounded-xl p-6 border border-border items-center">
            <Text className="text-base text-muted">No price-book items yet. Tap + to add the first one.</Text>
          </View>
        ) : (
          filtered.map((item) => (
            <View key={item.id} className="bg-surface rounded-xl p-4 border border-border mb-3">
              <View className="flex-row items-start justify-between">
                <View className="flex-1 mr-3">
                  <View className="flex-row items-center">
                    <Text className="text-base font-semibold text-foreground">{item.name}</Text>
                    {item.active === false && (
                      <View className="ml-2 px-2 py-1 rounded-full bg-warning/10">
                        <Text className="text-xs font-medium text-warning">Inactive</Text>
                      </View>
                    )}
                  </View>
                  {item.description ? (
                    <Text className="text-sm text-muted mt-1">{item.description}</Text>
                  ) : null}
                  <Text className="text-sm text-muted mt-1">
                    {item.type === "service" ? "Service" : "Material"}
                    {item.category ? ` · ${item.category}` : ""}
                    {item.unit ? ` · per ${item.unit}` : ""}
                    {item.labourRate !== null && item.labourRate !== undefined
                      ? ` · labour ${formatMoney(item.labourRate)}/hr`
                      : ""}
                    {item.markupPercent !== null && item.markupPercent !== undefined
                      ? ` · mark-up ${toNumber(item.markupPercent)}%`
                      : ""}
                  </Text>
                </View>
                <Text className="text-base font-bold text-foreground">{formatMoney(item.unitPrice)}</Text>
              </View>
              <View className="flex-row gap-2 mt-3">
                <Pressable
                  onPress={() => startEdit(item)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-background border border-border rounded-xl py-2 items-center"
                >
                  <Text className="text-primary font-medium">Edit</Text>
                </Pressable>
                <Pressable
                  onPress={() => handleDelete(item)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-error/10 rounded-xl py-2 items-center"
                >
                  <Text className="text-error font-medium">Delete</Text>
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
