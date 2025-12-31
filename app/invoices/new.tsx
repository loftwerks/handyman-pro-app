import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState, useMemo } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface LineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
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
        <View className="bg-surface border border-border rounded-xl mt-2 overflow-hidden max-h-48">
          <ScrollView nestedScrollEnabled>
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
          </ScrollView>
        </View>
      )}
    </View>
  );
}

export default function NewInvoiceScreen() {
  const router = useRouter();
  const { requestId, clientId: preselectedClientId } = useLocalSearchParams<{ requestId?: string; clientId?: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const { data: clients } = trpc.clients.list.useQuery();
  const { data: settings } = trpc.settings.get.useQuery();

  const [clientId, setClientId] = useState<number | null>(
    preselectedClientId ? parseInt(preselectedClientId, 10) : null
  );
  const [lineItems, setLineItems] = useState<LineItem[]>([
    { description: "", quantity: 1, unitPrice: 0, total: 0 },
  ]);
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

  const taxRate = parseFloat(settings?.taxRate || "0");

  const subtotal = useMemo(() => {
    return lineItems.reduce((sum, item) => sum + item.total, 0);
  }, [lineItems]);

  const taxAmount = useMemo(() => {
    return subtotal * (taxRate / 100);
  }, [subtotal, taxRate]);

  const total = useMemo(() => {
    return subtotal + taxAmount;
  }, [subtotal, taxAmount]);

  const createMutation = trpc.invoices.create.useMutation({
    onSuccess: () => {
      utils.invoices.list.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to create invoice");
    },
  });

  const updateLineItem = (index: number, field: keyof LineItem, value: string | number) => {
    const newItems = [...lineItems];
    const item = { ...newItems[index] };

    if (field === "description") {
      item.description = value as string;
    } else if (field === "quantity") {
      item.quantity = parseFloat(value as string) || 0;
      item.total = item.quantity * item.unitPrice;
    } else if (field === "unitPrice") {
      item.unitPrice = parseFloat(value as string) || 0;
      item.total = item.quantity * item.unitPrice;
    }

    newItems[index] = item;
    setLineItems(newItems);
  };

  const addLineItem = () => {
    setLineItems([...lineItems, { description: "", quantity: 1, unitPrice: 0, total: 0 }]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length > 1) {
      setLineItems(lineItems.filter((_, i) => i !== index));
    }
  };

  const handleSave = () => {
    if (!clientId) {
      Alert.alert("Error", "Please select a client");
      return;
    }

    const validItems = lineItems.filter((item) => item.description.trim() && item.total > 0);
    if (validItems.length === 0) {
      Alert.alert("Error", "Please add at least one line item");
      return;
    }

    createMutation.mutate({
      clientId,
      serviceRequestId: requestId ? parseInt(requestId, 10) : null,
      items: validItems,
      subtotal: subtotal.toFixed(2),
      taxRate: taxRate.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      total: total.toFixed(2),
      dueDate: dueDate || null,
      notes: notes.trim() || null,
    });
  };

  const getClientName = (id: number | null) => {
    if (!id || !clients) return "";
    const client = clients.find((c) => c.id === id);
    return client?.name || "";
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
        <Text className="text-lg font-semibold text-foreground">New Invoice</Text>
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

        {/* Due Date */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Due Date</Text>
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
            value={dueDate}
            onChangeText={setDueDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.muted}
          />
        </View>

        {/* Line Items */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-2">
          Line Items
        </Text>

        {lineItems.map((item, index) => (
          <View key={index} className="bg-surface rounded-xl p-4 border border-border mb-3">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-sm font-medium text-muted">Item {index + 1}</Text>
              {lineItems.length > 1 && (
                <Pressable
                  onPress={() => removeLineItem(index)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                >
                  <IconSymbol name="trash.fill" size={18} color={colors.error} />
                </Pressable>
              )}
            </View>

            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={item.description}
              onChangeText={(text) => updateLineItem(index, "description", text)}
              placeholder="Description"
              placeholderTextColor={colors.muted}
            />

            <View className="flex-row gap-3">
              <View className="flex-1">
                <Text className="text-xs text-muted mb-1">Qty</Text>
                <TextInput
                  className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground"
                  value={item.quantity.toString()}
                  onChangeText={(text) => updateLineItem(index, "quantity", text)}
                  keyboardType="decimal-pad"
                  placeholder="1"
                  placeholderTextColor={colors.muted}
                />
              </View>
              <View className="flex-1">
                <Text className="text-xs text-muted mb-1">Unit Price</Text>
                <TextInput
                  className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground"
                  value={item.unitPrice.toString()}
                  onChangeText={(text) => updateLineItem(index, "unitPrice", text)}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={colors.muted}
                />
              </View>
              <View className="flex-1">
                <Text className="text-xs text-muted mb-1">Total</Text>
                <View className="bg-background/50 border border-border rounded-xl px-4 py-3">
                  <Text className="text-base text-foreground">${item.total.toFixed(2)}</Text>
                </View>
              </View>
            </View>
          </View>
        ))}

        <Pressable
          onPress={addLineItem}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="flex-row items-center justify-center py-3 border border-dashed border-border rounded-xl mb-4"
        >
          <IconSymbol name="plus" size={20} color={colors.primary} />
          <Text className="text-primary font-medium ml-2">Add Line Item</Text>
        </Pressable>

        {/* Totals */}
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <View className="flex-row justify-between py-2">
            <Text className="text-base text-muted">Subtotal</Text>
            <Text className="text-base text-foreground">${subtotal.toFixed(2)}</Text>
          </View>
          <View className="flex-row justify-between py-2 border-t border-border">
            <Text className="text-base text-muted">Tax ({taxRate}%)</Text>
            <Text className="text-base text-foreground">${taxAmount.toFixed(2)}</Text>
          </View>
          <View className="flex-row justify-between py-2 border-t border-border">
            <Text className="text-lg font-bold text-foreground">Total</Text>
            <Text className="text-lg font-bold text-primary">${total.toFixed(2)}</Text>
          </View>
        </View>

        {/* Notes */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Notes</Text>
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground min-h-[80px]"
            value={notes}
            onChangeText={setNotes}
            placeholder="Additional notes for the invoice..."
            placeholderTextColor={colors.muted}
            multiline
            textAlignVertical="top"
          />
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
