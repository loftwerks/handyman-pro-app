import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useState } from "react";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { savePdf } from "@/lib/save-pdf";
import { trpc } from "@/lib/trpc";
import {
  DeliveryStatusBadge,
  IntegrationStatusLine,
} from "@/components/integration-status-badge";
import { FinanceToggleSection } from "@/components/finance-toggle";

export default function InvoiceDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const invoiceId = parseInt(id || "0", 10);

  const { data: invoice, isLoading } = trpc.invoices.get.useQuery({ id: invoiceId });
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: settings } = trpc.settings.get.useQuery();
  const { data: deliveries } = trpc.invoices.deliveries.useQuery({ invoiceId });
  const { data: receipts } = trpc.invoices.receipts.useQuery({ invoiceId });

  // Phase 3: in-app PDF save. Fetched lazily (base64 can be large) and
  // written via lib/save-pdf — Android SAF folder picker, web download,
  // iOS document directory.
  const pdfQuery = trpc.invoices.pdf.useQuery({ id: invoiceId }, { enabled: false });
  const [savingPdf, setSavingPdf] = useState(false);
  const receiptPdfQuery = trpc.invoices.receiptPdf.useQuery(
    { id: receipts?.[0]?.id ?? 0 },
    { enabled: false }
  );
  const [savingReceipt, setSavingReceipt] = useState(false);

  const handleSavePdf = async () => {
    setSavingPdf(true);
    try {
      const result = await pdfQuery.refetch();
      if (!result.data) throw new Error("Could not generate the invoice PDF.");
      const saved = await savePdf(result.data.base64, result.data.fileName);
      Alert.alert("PDF Saved", `Saved ${result.data.fileName} to ${saved.location}.`);
    } catch (error) {
      Alert.alert("Save Failed", error instanceof Error ? error.message : "Unknown error");
    } finally {
      setSavingPdf(false);
    }
  };

  const handleSaveReceiptPdf = async () => {
    const receipt = receipts?.[0];
    if (!receipt) return;
    setSavingReceipt(true);
    try {
      const result = await receiptPdfQuery.refetch();
      if (!result.data) throw new Error("Could not generate the receipt PDF.");
      const saved = await savePdf(result.data.base64, result.data.fileName);
      Alert.alert("Receipt Saved", `Saved ${result.data.fileName} to ${saved.location}.`);
    } catch (error) {
      Alert.alert("Save Failed", error instanceof Error ? error.message : "Unknown error");
    } finally {
      setSavingReceipt(false);
    }
  };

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

  // Phase 2: "Send" generates the PDF and records a QUEUED delivery —
  // no email provider is configured yet, so nothing is emailed. The
  // alert says so plainly instead of pretending the invoice went out.
  const deliverMutation = trpc.invoices.deliver.useMutation({
    onSuccess: (result) => {
      utils.invoices.list.invalidate();
      utils.invoices.get.invalidate({ id: invoiceId });
      utils.invoices.deliveries.invalidate({ invoiceId });
      Alert.alert(
        "Invoice Queued",
        `Invoice ${result.invoice.invoiceNumber} was generated as PDF and queued for email delivery. No email provider is configured yet, so it has NOT been emailed — the delivery is recorded as queued.`
      );
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to send invoice");
    },
  });

  const remindMutation = trpc.invoices.remind.useMutation({
    onSuccess: (result) => {
      utils.invoices.deliveries.invalidate({ invoiceId });
      Alert.alert(
        result.queued ? "Reminder Queued" : "Reminder Not Queued",
        result.queued
          ? "An overdue-payment reminder was queued for this invoice (no email provider is configured yet, so it has NOT been emailed)."
          : result.reason || "A reminder was already queued today."
      );
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to queue reminder");
    },
  });

  const handleSendInvoice = () => {
    Alert.alert(
      "Send Invoice",
      "This will generate the invoice PDF and queue it for email delivery. No email provider is configured yet, so the invoice will be recorded as queued — not emailed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Queue Send",
          onPress: () => deliverMutation.mutate({ id: invoiceId }),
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
          {parseFloat((invoice as any).amountPaid ?? "0") > 0 && (
            <>
              <View className="flex-row justify-between py-2">
                <Text className="text-base text-muted">Amount Paid</Text>
                <Text className="text-base text-foreground">
                  ${parseFloat((invoice as any).amountPaid).toFixed(2)}
                </Text>
              </View>
              <View className="flex-row justify-between py-2">
                <Text className="text-base font-semibold text-foreground">Balance Due</Text>
                <Text className="text-base font-bold text-foreground">
                  $
                  {Math.max(
                    0,
                    parseFloat(invoice.total) - parseFloat((invoice as any).amountPaid ?? "0")
                  ).toFixed(2)}
                </Text>
              </View>
            </>
          )}
        </View>

        {/* Delivery history (Phase 2 rows, Phase 7 surfacing): every
            send / reminder / receipt attempt with its REAL status —
            "sent" only when a provider confirms it (sentAt), "failed"
            with the provider error, "queued" explicitly not emailed.
            The email provider state comes from integrations.status. */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Delivery History
          </Text>
          <View className="mb-3">
            <IntegrationStatusLine
              integrationId="sendgrid"
              whenNotConfigured="Sends are queued, not emailed."
            />
          </View>
          {!deliveries || deliveries.length === 0 ? (
            <Text className="text-sm text-muted">
              No deliveries recorded yet. Sending this invoice queues it for email delivery.
            </Text>
          ) : (
            deliveries.map((delivery: any) => (
              <View key={delivery.id} className="py-3 border-b border-border">
                <View className="flex-row justify-between items-center">
                  <Text className="text-base font-medium text-foreground capitalize">
                    {delivery.type === "invoice"
                      ? "Invoice"
                      : delivery.type === "reminder"
                        ? "Overdue reminder"
                        : "Receipt"}
                  </Text>
                  <DeliveryStatusBadge status={delivery.status} />
                </View>
                <Text className="text-sm text-muted mt-1">
                  {delivery.recipient || "No email on file"} ·{" "}
                  {new Date(delivery.createdAt).toLocaleString()}
                </Text>
                {delivery.sentAt && (
                  <Text className="text-sm text-muted mt-1">
                    Sent {new Date(delivery.sentAt).toLocaleString()}
                  </Text>
                )}
                {delivery.error && (
                  <Text className="text-sm mt-1" style={{ color: colors.error }}>
                    Error: {delivery.error}
                  </Text>
                )}
                {delivery.note && (
                  <Text className="text-sm text-muted mt-1">{delivery.note}</Text>
                )}
              </View>
            ))
          )}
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

        {/* Financing (Phase 9): flag only — no provider is connected. */}
        <View className="px-4 py-4 border-b border-border">
          <FinanceToggleSection type="invoice" id={invoiceId} eligible={invoice.financeEligible ?? false} />
        </View>

        {/* Actions */}
        <View className="px-4 py-4">
          {/* Phase 3: save the generated PDF in-app (Android: SAF folder
              picker; web: browser download; iOS: document directory). */}
          <Pressable
            onPress={handleSavePdf}
            disabled={savingPdf}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-surface border border-border py-4 rounded-xl items-center mb-3 flex-row justify-center"
          >
            {savingPdf ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <>
                <IconSymbol name="doc.plaintext.fill" size={18} color={colors.primary} />
                <Text className="text-primary font-semibold ml-2">Save PDF</Text>
              </>
            )}
          </Pressable>

          {receipts && receipts.length > 0 && (
            <Pressable
              onPress={handleSaveReceiptPdf}
              disabled={savingReceipt}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface border border-border py-4 rounded-xl items-center mb-3 flex-row justify-center"
            >
              {savingReceipt ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <>
                  <IconSymbol name="doc.plaintext.fill" size={18} color={colors.primary} />
                  <Text className="text-primary font-semibold ml-2">
                    Save Receipt PDF ({receipts[0].receiptNumber})
                  </Text>
                </>
              )}
            </Pressable>
          )}

          {invoice.status === "draft" && (
            <Pressable
              onPress={handleSendInvoice}
              disabled={deliverMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center mb-3"
            >
              {deliverMutation.isPending ? (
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

              {invoice.status === "overdue" && (
                <Pressable
                  onPress={() => remindMutation.mutate({ id: invoiceId })}
                  disabled={remindMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-warning/10 py-4 rounded-xl items-center mb-3"
                >
                  {remindMutation.isPending ? (
                    <ActivityIndicator size="small" color={colors.warning} />
                  ) : (
                    <Text className="font-semibold" style={{ color: colors.warning }}>
                      Send Overdue Reminder
                    </Text>
                  )}
                </Pressable>
              )}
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
