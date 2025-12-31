import { FlatList, Text, View, Pressable, RefreshControl, ActivityIndicator, ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const STATUS_FILTERS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Draft" },
  { key: "sent", label: "Sent" },
  { key: "paid", label: "Paid" },
  { key: "overdue", label: "Overdue" },
];

interface InvoiceItemProps {
  id: number;
  invoiceNumber: string;
  clientName: string;
  total: string;
  status: "draft" | "sent" | "paid" | "overdue" | "cancelled";
  dueDate: Date | null;
  onPress: () => void;
}

function InvoiceItem({ invoiceNumber, clientName, total, status, dueDate, onPress }: InvoiceItemProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    draft: colors.muted,
    sent: colors.primary,
    paid: colors.success,
    overdue: colors.error,
    cancelled: colors.muted,
  };

  const statusLabels: Record<string, string> = {
    draft: "Draft",
    sent: "Sent",
    paid: "Paid",
    overdue: "Overdue",
    cancelled: "Cancelled",
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
    >
      <View className="flex-row items-start justify-between mb-2">
        <View className="flex-1 mr-3">
          <Text className="text-base font-semibold text-foreground">{invoiceNumber}</Text>
          <Text className="text-sm text-muted mt-1">{clientName}</Text>
        </View>
        <View
          style={{ backgroundColor: statusColors[status] + "20" }}
          className="px-3 py-1 rounded-full"
        >
          <Text style={{ color: statusColors[status] }} className="text-xs font-medium">
            {statusLabels[status]}
          </Text>
        </View>
      </View>

      <View className="flex-row items-center justify-between mt-2 pt-2 border-t border-border">
        <View className="flex-row items-center">
          <IconSymbol name="calendar" size={14} color={colors.muted} />
          <Text className="text-sm text-muted ml-1">
            {dueDate ? `Due ${new Date(dueDate).toLocaleDateString()}` : "No due date"}
          </Text>
        </View>
        <Text className="text-lg font-bold text-foreground">
          ${parseFloat(total).toFixed(2)}
        </Text>
      </View>
    </Pressable>
  );
}

export default function InvoicesScreen() {
  const router = useRouter();
  const colors = useColors();
  const [statusFilter, setStatusFilter] = useState("all");
  const [refreshing, setRefreshing] = useState(false);

  const { data: invoices, isLoading, refetch } = trpc.invoices.list.useQuery(
    statusFilter === "all" ? undefined : { status: statusFilter }
  );
  const { data: clients } = trpc.clients.list.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  // Calculate totals
  const totalPending = invoices
    ?.filter((i) => i.status === "sent" || i.status === "overdue")
    .reduce((sum, i) => sum + parseFloat(i.total), 0) || 0;

  const totalPaid = invoices
    ?.filter((i) => i.status === "paid")
    .reduce((sum, i) => sum + parseFloat(i.total), 0) || 0;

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
        <Text className="text-lg font-semibold text-foreground">Invoices</Text>
        <Pressable
          onPress={() => router.push("/invoices/new" as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary w-10 h-10 rounded-full items-center justify-center"
        >
          <IconSymbol name="plus" size={24} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* Summary Cards */}
      <View className="flex-row px-4 py-4 gap-3 border-b border-border">
        <View className="flex-1 bg-warning/10 rounded-xl p-4">
          <Text className="text-sm text-warning font-medium">Pending</Text>
          <Text className="text-xl font-bold text-foreground mt-1">
            ${totalPending.toFixed(2)}
          </Text>
        </View>
        <View className="flex-1 bg-success/10 rounded-xl p-4">
          <Text className="text-sm text-success font-medium">Collected</Text>
          <Text className="text-xl font-bold text-foreground mt-1">
            ${totalPaid.toFixed(2)}
          </Text>
        </View>
      </View>

      {/* Status Filter */}
      <View className="px-4 py-3 border-b border-border">
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {STATUS_FILTERS.map((filter) => (
            <Pressable
              key={filter.key}
              onPress={() => setStatusFilter(filter.key)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-4 py-2 rounded-full mr-2 ${
                statusFilter === filter.key ? "bg-primary" : "bg-surface border border-border"
              }`}
            >
              <Text
                className={`text-sm font-medium ${
                  statusFilter === filter.key ? "text-white" : "text-foreground"
                }`}
              >
                {filter.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Invoice List */}
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={invoices || []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <InvoiceItem
              id={item.id}
              invoiceNumber={item.invoiceNumber}
              clientName={getClientName(item.clientId)}
              total={item.total}
              status={item.status}
              dueDate={item.dueDate}
              onPress={() => router.push(`/invoices/${item.id}` as any)}
            />
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="creditcard.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No invoices found</Text>
              <Pressable
                onPress={() => router.push("/invoices/new" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-4 bg-primary px-6 py-3 rounded-full"
              >
                <Text className="text-white font-semibold">Create Invoice</Text>
              </Pressable>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
