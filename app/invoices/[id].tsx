import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

export default function InvoiceDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const invoiceId = parseInt(id || "0", 10);

  const { data: invoice, isLoading } = trpc.invoices.get.useQuery({ id: invoiceId });
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: settings } = trpc.settings.get.useQuery();

  const updateMutation = trpc.invoices.update.useMutation({
    onSuccess: () => {
      utils.invoices.list.invalidate();
      utils.invoices.get.invalidate({ id: invoiceId });
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update invoice");
    },
  });

  const deleteMutation = trpc.invoices.delete.useMutation({
    onSuccess: () => {
      utils.invoices.list.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to delete invoice");
    },
  });

  const handleSendInvoice = () => {
    Alert.alert(
      "Send Invoice",
      "This will mark the invoice as sent. In a production app, this would email the invoice to the client.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send",
          onPress: () => updateMutation.mutate({ id: invoiceId, status: "sent" }),
        },
      ]
    );
  };

  const handleMarkPaid = () => {
    Alert.alert(
      "Mark as Paid",
      "Are you sure you want to mark this invoice as paid?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Mark Paid",
          onPress: () => updateMutation.mutate({ id: invoiceId, status: "paid" }),
        },
      ]
    );
  };

  const handleRecordPayment = () => {
    router.push(`/payments/new?invoiceId=${invoiceId}&clientId=${invoice?.clientId}` as any);
  };

  const handleDelete = () => {
    Alert.alert(
      "Delete Invoice",
      "Are you sure you want to delete this invoice?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => deleteMutation.mutate({ id: invoiceId }),
        },
      ]
    );
  };

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  const getClientEmail = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.email || null;
  };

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

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!invoice) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Invoice not found</Text>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-4 bg-primary px-6 py-3 rounded-full"
        >
          <Text className="text-white font-semibold">Go Back</Text>
        </Pressable>
      </ScreenContainer>
    );
  }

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
        <Text className="text-lg font-semibold text-foreground">Invoice Details</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Invoice Header */}
        <View className="px-4 py-6 border-b border-border">
          <View className="flex-row items-start justify-between mb-4">
            <View>
              <Text className="text-2xl font-bold text-foreground">{invoice.invoiceNumber}</Text>
              <Pressable
                onPress={() => router.push(`/clients/${invoice.clientId}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Text className="text-base text-primary mt-1">{getClientName(invoice.clientId)}</Text>
              </Pressable>
              {getClientEmail(invoice.clientId) && (
                <Text className="text-sm text-muted mt-1">{getClientEmail(invoice.clientId)}</Text>
              )}
            </View>
            <View
              style={{ backgroundColor: statusColors[invoice.status] + "20" }}
              className="px-4 py-2 rounded-full"
            >
              <Text style={{ color: statusColors[invoice.status] }} className="text-sm font-semibold">
                {statusLabels[invoice.status]}
              </Text>
            </View>
          </View>

          {/* Company Info */}
          {settings?.businessName && (
            <View className="bg-surface rounded-xl p-4 border border-border">
              <Text className="text-sm font-semibold text-foreground">{settings.businessName}</Text>
              {settings.address && (
                <Text className="text-sm text-muted mt-1">{settings.address}</Text>
              )}
              {settings.phone && (
                <Text className="text-sm text-muted mt-1">{settings.phone}</Text>
              )}
            </View>
          )}
        </View>

        {/* Dates */}
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row justify-between">
            <View>
              <Text className="text-sm text-muted">Invoice Date</Text>
              <Text className="text-base text-foreground mt-1">
                {new Date(invoice.createdAt).toLocaleDateString()}
              </Text>
            </View>
            <View className="items-end">
              <Text className="text-sm text-muted">Due Date</Text>
              <Text className="text-base text-foreground mt-1">
                {invoice.dueDate
                  ? new Date(invoice.dueDate).toLocaleDateString()
                  : "Not set"}
              </Text>
            </View>
          </View>
        </View>

        {/* Line Items */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Items
          </Text>

          {invoice.items && invoice.items.map((item: any, index: number) => (
            <View key={index} className="flex-row justify-between py-3 border-b border-border">
              <View className="flex-1 mr-4">
                <Text className="text-base text-foreground">{item.description}</Text>
                <Text className="text-sm text-muted mt-1">
                  {item.quantity} × ${parseFloat(item.unitPrice).toFixed(2)}
                </Text>
              </View>
              <Text className="text-base font-medium text-foreground">
                ${parseFloat(item.total).toFixed(2)}
              </Text>
            </View>
          ))}
        </View>

        {/* Totals */}
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row justify-between py-2">
            <Text className="text-base text-muted">Subtotal</Text>
            <Text className="text-base text-foreground">${parseFloat(invoice.subtotal).toFixed(2)}</Text>
          </View>
          {parseFloat(invoice.taxAmount) > 0 && (
            <View className="flex-row justify-between py-2">
              <Text className="text-base text-muted">Tax ({invoice.taxRate}%)</Text>
              <Text className="text-base text-foreground">${parseFloat(invoice.taxAmount).toFixed(2)}</Text>
            </View>
          )}
          <View className="flex-row justify-between py-3 border-t border-border mt-2">
            <Text className="text-xl font-bold text-foreground">Total</Text>
            <Text className="text-xl font-bold text-primary">${parseFloat(invoice.total).toFixed(2)}</Text>
          </View>
        </View>

        {/* Notes */}
        {invoice.notes && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Notes
            </Text>
            <Text className="text-base text-foreground">{invoice.notes}</Text>
          </View>
        )}

        {/* Actions */}
        <View className="px-4 py-4">
          {invoice.status === "draft" && (
            <Pressable
              onPress={handleSendInvoice}
              disabled={updateMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center mb-3"
            >
              {updateMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <View className="flex-row items-center">
                  <IconSymbol name="paperplane.fill" size={18} color="#FFFFFF" />
                  <Text className="text-white font-semibold ml-2">Send Invoice</Text>
                </View>
              )}
            </Pressable>
          )}

          {(invoice.status === "sent" || invoice.status === "overdue") && (
            <>
              <Pressable
                onPress={handleRecordPayment}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary py-4 rounded-xl items-center mb-3"
              >
                <View className="flex-row items-center">
                  <IconSymbol name="creditcard.fill" size={18} color="#FFFFFF" />
                  <Text className="text-white font-semibold ml-2">Record Payment</Text>
                </View>
              </Pressable>

              <Pressable
                onPress={handleMarkPaid}
                disabled={updateMutation.isPending}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-success/10 py-4 rounded-xl items-center mb-3"
              >
                <Text className="text-success font-semibold">Mark as Paid</Text>
              </Pressable>
            </>
          )}

          {invoice.status !== "paid" && (
            <Pressable
              onPress={handleDelete}
              disabled={deleteMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-error/10 py-4 rounded-xl items-center"
            >
              {deleteMutation.isPending ? (
                <ActivityIndicator size="small" color={colors.error} />
              ) : (
                <Text className="text-error font-semibold">Delete Invoice</Text>
              )}
            </Pressable>
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
