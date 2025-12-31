import { ScrollView, Text, View, Pressable, TextInput, Alert, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const PAYMENT_METHODS = [
  { key: "cash", label: "Cash", icon: "dollarsign.circle.fill" },
  { key: "credit_card", label: "Credit Card", icon: "creditcard.fill" },
  { key: "debit_card", label: "Debit Card", icon: "creditcard.fill" },
  { key: "check", label: "Check", icon: "doc.text.fill" },
  { key: "bank_transfer", label: "Bank Transfer", icon: "arrow.left.arrow.right" },
  { key: "digital_wallet", label: "Digital Wallet", icon: "phone.fill" },
] as const;

export default function NewPaymentScreen() {
  const router = useRouter();
  const { invoiceId, clientId } = useLocalSearchParams<{ invoiceId: string; clientId: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const parsedInvoiceId = parseInt(invoiceId || "0", 10);
  const parsedClientId = parseInt(clientId || "0", 10);

  const { data: invoice } = trpc.invoices.get.useQuery({ id: parsedInvoiceId });
  const { data: client } = trpc.clients.get.useQuery({ id: parsedClientId });

  const [amount, setAmount] = useState(invoice?.total || "");
  const [method, setMethod] = useState<typeof PAYMENT_METHODS[number]["key"]>("credit_card");
  const [transactionId, setTransactionId] = useState("");
  const [notes, setNotes] = useState("");

  const createMutation = trpc.payments.create.useMutation({
    onSuccess: () => {
      utils.payments.list.invalidate();
      utils.invoices.list.invalidate();
      utils.invoices.get.invalidate({ id: parsedInvoiceId });
      Alert.alert(
        "Payment Recorded",
        "The payment has been recorded and the invoice has been marked as paid.",
        [{ text: "OK", onPress: () => router.back() }]
      );
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to record payment");
    },
  });

  const handleSave = () => {
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      Alert.alert("Error", "Please enter a valid amount");
      return;
    }

    createMutation.mutate({
      invoiceId: parsedInvoiceId,
      clientId: parsedClientId,
      amount: parsedAmount.toFixed(2),
      method,
      transactionId: transactionId.trim() || null,
      notes: notes.trim() || null,
    });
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
        <Text className="text-lg font-semibold text-foreground">Record Payment</Text>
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
        {/* Invoice Info */}
        <View className="bg-surface rounded-xl p-4 border border-border mb-6">
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-sm text-muted">Invoice</Text>
            <Text className="text-base font-semibold text-foreground">{invoice?.invoiceNumber}</Text>
          </View>
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-sm text-muted">Client</Text>
            <Text className="text-base text-foreground">{client?.name}</Text>
          </View>
          <View className="flex-row items-center justify-between pt-2 border-t border-border">
            <Text className="text-sm text-muted">Amount Due</Text>
            <Text className="text-lg font-bold text-primary">
              ${invoice?.total ? parseFloat(invoice.total).toFixed(2) : "0.00"}
            </Text>
          </View>
        </View>

        {/* Amount */}
        <View className="mb-6">
          <Text className="text-sm font-medium text-foreground mb-2">Payment Amount</Text>
          <View className="flex-row items-center bg-surface border border-border rounded-xl px-4">
            <Text className="text-2xl font-bold text-foreground mr-2">$</Text>
            <TextInput
              className="flex-1 py-4 text-2xl font-bold text-foreground"
              value={amount}
              onChangeText={setAmount}
              placeholder="0.00"
              placeholderTextColor={colors.muted}
              keyboardType="decimal-pad"
            />
          </View>
        </View>

        {/* Payment Method */}
        <View className="mb-6">
          <Text className="text-sm font-medium text-foreground mb-3">Payment Method</Text>
          <View className="flex-row flex-wrap gap-2">
            {PAYMENT_METHODS.map((pm) => (
              <Pressable
                key={pm.key}
                onPress={() => setMethod(pm.key)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`flex-row items-center px-4 py-3 rounded-xl ${
                  method === pm.key ? "bg-primary" : "bg-surface border border-border"
                }`}
              >
                <IconSymbol
                  name={pm.icon as any}
                  size={18}
                  color={method === pm.key ? "#FFFFFF" : colors.primary}
                />
                <Text
                  className={`text-sm font-medium ml-2 ${
                    method === pm.key ? "text-white" : "text-foreground"
                  }`}
                >
                  {pm.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Transaction ID */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Transaction ID (Optional)
          </Text>
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
            value={transactionId}
            onChangeText={setTransactionId}
            placeholder="Reference number or transaction ID"
            placeholderTextColor={colors.muted}
          />
        </View>

        {/* Notes */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Notes (Optional)</Text>
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground min-h-[80px]"
            value={notes}
            onChangeText={setNotes}
            placeholder="Additional notes about this payment..."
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
