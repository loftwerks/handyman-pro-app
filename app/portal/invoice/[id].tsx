import { useState } from "react";
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

/**
 * Portal invoice detail (Phase 0, Pay Now wired in Phase 2). Loads only
 * via portal.myInvoice, so a client can never open another client's
 * invoice. Pay Now opens Stripe Checkout (hosted payment page — no card
 * details are ever handled in-app); the invoice only shows paid once the
 * Stripe webhook confirms the payment, so the screen refetches after the
 * browser closes.
 */
export default function PortalInvoiceScreen() {
  const router = useRouter();
  const { id, payment } = useLocalSearchParams<{ id: string; payment?: string }>();
  const colors = useColors();

  const invoiceId = parseInt(id || "0", 10);
  const { data: invoice, isLoading, error, refetch } = trpc.portal.myInvoice.useQuery({ id: invoiceId });
  const [payError, setPayError] = useState<string | null>(null);

  const payNow = trpc.portal.createCheckoutSession.useMutation({
    onSuccess: async (session) => {
      setPayError(null);
      // Hosted Stripe Checkout in an in-app browser. When it closes,
      // refetch: paid status comes from the webhook-updated record, and
      // may take a moment to land — the refetch shows the latest state.
      await openBrowserAsync(session.url);
      await refetch();
    },
    onError: (err) => setPayError(err.message),
  });

  const statusColors: Record<string, string> = {
    draft: colors.muted,
    sent: colors.warning,
    paid: colors.success,
    overdue: colors.error,
    cancelled: colors.error,
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!invoice || error) {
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

  const isPayable = invoice.status === "sent" || invoice.status === "overdue";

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
        <Text className="text-lg font-semibold text-foreground">Invoice</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 py-6 border-b border-border">
          <View className="flex-row items-start justify-between mb-2">
            <View className="flex-1 mr-3">
              <Text className="text-xl font-bold text-foreground">Invoice #{invoice.invoiceNumber}</Text>
              <Text className="text-base text-muted mt-1">
                {new Date(invoice.createdAt).toLocaleDateString()}
              </Text>
            </View>
            <View
              style={{ backgroundColor: (statusColors[invoice.status] || colors.muted) + "20" }}
              className="px-4 py-2 rounded-full"
            >
              <Text
                style={{ color: statusColors[invoice.status] || colors.muted }}
                className="text-sm font-semibold capitalize"
              >
                {invoice.status}
              </Text>
            </View>
          </View>
          <Text className="text-3xl font-bold text-foreground mt-4">
            ${parseFloat(invoice.total).toFixed(2)}
          </Text>
          {invoice.dueDate && (
            <Text className="text-base text-muted mt-1">
              Due {new Date(invoice.dueDate).toLocaleDateString()}
            </Text>
          )}
          {invoice.paidAt && (
            <Text className="text-base text-success mt-1">
              Paid {new Date(invoice.paidAt).toLocaleDateString()}
            </Text>
          )}
        </View>

        {/* Line items */}
        {invoice.items && invoice.items.length > 0 && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
              Items
            </Text>
            {invoice.items.map((item, index) => (
              <View key={index} className="flex-row items-start justify-between py-3 border-b border-border">
                <View className="flex-1 mr-3">
                  <Text className="text-base text-foreground">{item.description}</Text>
                  <Text className="text-sm text-muted mt-1">
                    {item.quantity} × ${Number(item.unitPrice).toFixed(2)}
                  </Text>
                </View>
                <Text className="text-base font-semibold text-foreground">
                  ${Number(item.total).toFixed(2)}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* Totals */}
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row justify-between py-2">
            <Text className="text-base text-muted">Subtotal</Text>
            <Text className="text-base text-foreground">${parseFloat(invoice.subtotal).toFixed(2)}</Text>
          </View>
          {parseFloat(invoice.taxAmount) > 0 && (
            <View className="flex-row justify-between py-2">
              <Text className="text-base text-muted">
                Tax ({parseFloat(invoice.taxRate).toFixed(2)}%)
              </Text>
              <Text className="text-base text-foreground">${parseFloat(invoice.taxAmount).toFixed(2)}</Text>
            </View>
          )}
          <View className="flex-row justify-between py-2 border-t border-border mt-2 pt-3">
            <Text className="text-base font-semibold text-foreground">Total</Text>
            <Text className="text-base font-bold text-foreground">${parseFloat(invoice.total).toFixed(2)}</Text>
          </View>
          {parseFloat(invoice.amountPaid ?? "0") > 0 && (
            <>
              <View className="flex-row justify-between py-2">
                <Text className="text-base text-muted">Amount paid</Text>
                <Text className="text-base text-success">
                  −${parseFloat(invoice.amountPaid).toFixed(2)}
                </Text>
              </View>
              <View className="flex-row justify-between py-2 border-t border-border mt-2 pt-3">
                <Text className="text-base font-semibold text-foreground">Balance due</Text>
                <Text className="text-base font-bold text-foreground">
                  ${Math.max(0, parseFloat(invoice.total) - parseFloat(invoice.amountPaid)).toFixed(2)}
                </Text>
              </View>
            </>
          )}
        </View>

        {invoice.notes && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Notes</Text>
            <Text className="text-base text-foreground">{invoice.notes}</Text>
          </View>
        )}

        {/* Payment — Stripe Checkout (Phase 2). Paid status comes from the
            webhook-updated record, never from the redirect alone. */}
        {isPayable && (
          <View className="px-4 py-4">
            {payment === "success" && invoice.status !== "paid" && (
              <Text className="text-sm text-muted text-center mb-3">
                Payment submitted — confirming with our payment provider. This
                page updates once it is confirmed.
              </Text>
            )}
            <Pressable
              disabled={payNow.isPending}
              onPress={() => payNow.mutate({ id: invoiceId })}
              style={({ pressed }) => [{ opacity: pressed || payNow.isPending ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center"
            >
              <Text className="text-white font-semibold">
                {payNow.isPending
                  ? "Opening secure checkout…"
                  : `Pay $${Math.max(0, parseFloat(invoice.total) - parseFloat(invoice.amountPaid ?? "0")).toFixed(2)} Now`}
              </Text>
            </Pressable>
            {payError && (
              <Text className="text-sm text-error text-center mt-3">{payError}</Text>
            )}
            <Text className="text-sm text-muted text-center mt-3">
              Secure checkout by Stripe. Your card details are entered on
              Stripe&apos;s page, never in this app.
            </Text>
          </View>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
