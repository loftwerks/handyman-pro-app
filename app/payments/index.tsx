import { FlatList, Text, View, Pressable, RefreshControl, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface PaymentItemProps {
  id: number;
  invoiceId: number;
  clientName: string;
  amount: string;
  method: string;
  status: "pending" | "completed" | "failed" | "refunded";
  processedAt: Date | null;
  onPress: () => void;
}

function PaymentItem({ invoiceId, clientName, amount, method, status, processedAt, onPress }: PaymentItemProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    pending: colors.warning,
    completed: colors.success,
    failed: colors.error,
    refunded: colors.muted,
  };

  const methodLabels: Record<string, string> = {
    cash: "Cash",
    credit_card: "Credit Card",
    debit_card: "Debit Card",
    check: "Check",
    bank_transfer: "Bank Transfer",
    digital_wallet: "Digital Wallet",
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
    >
      <View className="flex-row items-start justify-between mb-2">
        <View className="flex-1 mr-3">
          <Text className="text-base font-semibold text-foreground">{clientName}</Text>
          <Text className="text-sm text-muted mt-1">Invoice #{invoiceId}</Text>
        </View>
        <Text className="text-lg font-bold text-success">${parseFloat(amount).toFixed(2)}</Text>
      </View>

      <View className="flex-row items-center justify-between mt-2 pt-2 border-t border-border">
        <View className="flex-row items-center">
          <IconSymbol name="creditcard.fill" size={14} color={colors.muted} />
          <Text className="text-sm text-muted ml-1">{methodLabels[method] || method}</Text>
        </View>
        <View className="flex-row items-center">
          <View
            style={{ backgroundColor: statusColors[status] }}
            className="w-2 h-2 rounded-full mr-2"
          />
          <Text className="text-sm text-muted capitalize">{status}</Text>
        </View>
      </View>

      {processedAt && (
        <Text className="text-xs text-muted mt-2">
          {new Date(processedAt).toLocaleDateString()} at{" "}
          {new Date(processedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </Text>
      )}
    </Pressable>
  );
}

export default function PaymentsScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);

  const { data: payments, isLoading, refetch } = trpc.payments.list.useQuery();
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: invoices } = trpc.invoices.list.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const getClientName = (invoiceId: number) => {
    const invoice = invoices?.find((i) => i.id === invoiceId);
    if (!invoice) return "Unknown Client";
    const client = clients?.find((c) => c.id === invoice.clientId);
    return client?.name || "Unknown Client";
  };

  // Calculate totals
  const totalCollected = payments
    ?.filter((p) => p.status === "completed")
    .reduce((sum, p) => sum + parseFloat(p.amount), 0) || 0;

  const totalPending = payments
    ?.filter((p) => p.status === "pending")
    .reduce((sum, p) => sum + parseFloat(p.amount), 0) || 0;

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
        <Text className="text-lg font-semibold text-foreground">Payments</Text>
        <View className="w-10" />
      </View>

      {/* Summary Cards */}
      <View className="flex-row px-4 py-4 gap-3 border-b border-border">
        <View className="flex-1 bg-success/10 rounded-xl p-4">
          <Text className="text-sm text-success font-medium">Collected</Text>
          <Text className="text-xl font-bold text-foreground mt-1">
            ${totalCollected.toFixed(2)}
          </Text>
        </View>
        <View className="flex-1 bg-warning/10 rounded-xl p-4">
          <Text className="text-sm text-warning font-medium">Pending</Text>
          <Text className="text-xl font-bold text-foreground mt-1">
            ${totalPending.toFixed(2)}
          </Text>
        </View>
      </View>

      {/* Payment List */}
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={payments || []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <PaymentItem
              id={item.id}
              invoiceId={item.invoiceId}
              clientName={getClientName(item.invoiceId)}
              amount={item.amount}
              method={item.method}
              status={item.status}
              processedAt={item.processedAt}
              onPress={() => router.push(`/invoices/${item.invoiceId}` as any)}
            />
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="creditcard.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No payments recorded</Text>
              <Text className="text-sm text-muted mt-2 text-center px-8">
                Payments will appear here when you record them against invoices.
              </Text>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
