import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { IntegrationStatusLine } from "@/components/integration-status-badge";
import { AiSuggestionsSection } from "@/components/ai-suggestions";
import { FinanceToggleSection } from "@/components/finance-toggle";
import { MeasurementsSection } from "@/components/measurements-section";

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  approved: "Approved",
  declined: "Declined",
  expired: "Expired",
  converted: "Converted",
};

function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString();
}

function fmtDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleString();
}

export default function EstimateDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const estimateId = parseInt(id || "0", 10);
  const { data: estimate, isLoading } = trpc.estimates.get.useQuery({ id: estimateId });
  const { data: clients } = trpc.clients.list.useQuery();

  const invalidate = () => {
    utils.estimates.list.invalidate();
    utils.estimates.get.invalidate({ id: estimateId });
    utils.estimates.unanswered.invalidate();
  };

  const sendMutation = trpc.estimates.send.useMutation({
    onSuccess: () => { invalidate(); Alert.alert("Sent", "Estimate marked as sent (queued — email provider pending Phase 2/7)."); },
    onError: (error) => Alert.alert("Error", error.message || "Failed to send estimate"),
  });
  const convertMutation = trpc.estimates.convert.useMutation({
    onSuccess: (result) => {
      invalidate();
      Alert.alert("Converted", "Estimate converted into a job.", [
        { text: "View Job", onPress: () => router.push(`/requests/${result.serviceRequestId}` as any) },
        { text: "Stay", style: "cancel" },
      ]);
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to convert estimate"),
  });
  const expireMutation = trpc.estimates.expire.useMutation({
    onSuccess: invalidate,
    onError: (error) => Alert.alert("Error", error.message || "Failed to expire estimate"),
  });
  const remindMutation = trpc.estimates.remind.useMutation({
    onSuccess: (result) =>
      Alert.alert("Reminder", result.sent ? "Follow-up reminder queued." : "A reminder was already queued today."),
    onError: (error) => Alert.alert("Error", error.message || "Failed to queue reminder"),
  });
  const deleteMutation = trpc.estimates.delete.useMutation({
    onSuccess: () => {
      utils.estimates.list.invalidate();
      router.back();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to delete estimate"),
  });

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </ScreenContainer>
    );
  }

  if (!estimate) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Estimate not found.</Text>
        </View>
      </ScreenContainer>
    );
  }

  const client = clients?.find((c) => c.id === estimate.clientId);
  const statusColor =
    (
      {
        draft: colors.muted,
        sent: colors.primary,
        viewed: colors.primary,
        approved: colors.success,
        declined: colors.error,
        expired: colors.warning,
        converted: colors.success,
      } as Record<string, string>
    )[estimate.status] ?? colors.muted;

  const timeline: { label: string; at: Date | string | null | undefined }[] = [
    { label: "Created", at: estimate.createdAt },
    { label: "Sent", at: estimate.sentAt },
    { label: "Viewed by customer", at: estimate.viewedAt },
    { label: "Customer responded", at: estimate.respondedAt },
  ];

  const confirm = (title: string, message: string, onOk: () => void) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      { text: "Confirm", onPress: onOk },
    ]);

  const actionBtn = "flex-1 bg-primary rounded-xl py-3 items-center";
  const secondaryBtn = "flex-1 bg-surface border border-border rounded-xl py-3 items-center";
  const dangerBtn = "flex-1 bg-surface border border-error rounded-xl py-3 items-center";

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
        <Text className="text-lg font-semibold text-foreground">{estimate.estimateNumber}</Text>
        {estimate.status === "draft" ? (
          <Pressable
            onPress={() => router.push(`/estimates/edit/${estimate.id}` as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="w-10 h-10 items-center justify-center"
          >
            <IconSymbol name="pencil" size={22} color={colors.foreground} />
          </Pressable>
        ) : (
          <View className="w-10" />
        )}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* Header */}
        <View className="flex-row items-start justify-between mb-1">
          <View className="flex-1 mr-3">
            <Text className="text-xl font-bold text-foreground">{estimate.title}</Text>
            <Text className="text-base text-muted mt-1">{client?.name ?? "Unknown Client"}</Text>
            <Text className="text-sm text-muted mt-1">
              {estimate.propertyType === "commercial" ? "Commercial" : "Residential"}
              {estimate.propertyAddress ? ` · ${estimate.propertyAddress}` : ""}
            </Text>
          </View>
          <View style={{ backgroundColor: statusColor + "20" }} className="px-3 py-1 rounded-full">
            <Text style={{ color: statusColor }} className="text-xs font-medium">
              {STATUS_LABELS[estimate.status] ?? estimate.status}
            </Text>
          </View>
        </View>

        {(estimate.poNumber || estimate.billingContact) && (
          <View className="bg-surface rounded-xl p-4 border border-border mt-3">
            {estimate.poNumber && (
              <Text className="text-sm text-foreground">PO number: <Text className="font-semibold">{estimate.poNumber}</Text></Text>
            )}
            {estimate.billingContact && (
              <Text className="text-sm text-foreground mt-1">Billing contact: {estimate.billingContact}</Text>
            )}
          </View>
        )}

        {/* Line items */}
        <Text className="text-base font-semibold text-foreground mt-5 mb-2">Line Items</Text>
        <View className="bg-surface rounded-xl border border-border overflow-hidden">
          {(estimate.lineItems ?? []).map((item, index) => (
            <View key={index} className="px-4 py-3 border-b border-border last:border-b-0">
              <View className="flex-row justify-between">
                <Text className="text-foreground flex-1 mr-2">
                  {item.description}
                  {item.optional ? <Text className="text-warning"> (optional)</Text> : ""}
                </Text>
                <Text className="text-foreground font-medium">${(item.quantity * item.unitPrice).toFixed(2)}</Text>
              </View>
              <Text className="text-sm text-muted mt-1">
                {item.quantity} × ${item.unitPrice.toFixed(2)}
                {item.optional ? " — not included in totals" : ""}
              </Text>
            </View>
          ))}
        </View>

        {/* Totals */}
        <View className="bg-surface rounded-xl p-4 border border-border mt-4">
          <View className="flex-row justify-between py-1">
            <Text className="text-muted">Subtotal</Text>
            <Text className="text-foreground">${parseFloat(estimate.subtotal).toFixed(2)}</Text>
          </View>
          <View className="flex-row justify-between py-1">
            <Text className="text-muted">Discount</Text>
            <Text className="text-foreground">−${parseFloat(estimate.discountAmount).toFixed(2)}</Text>
          </View>
          <View className="flex-row justify-between py-1">
            <Text className="text-muted">Tax ({parseFloat(estimate.taxRate).toFixed(2)}%)</Text>
            <Text className="text-foreground">${parseFloat(estimate.taxAmount).toFixed(2)}</Text>
          </View>
          <View className="flex-row justify-between py-1 border-t border-border mt-1 pt-2">
            <Text className="text-foreground font-semibold">Total</Text>
            <Text className="text-foreground font-bold text-lg">${parseFloat(estimate.total).toFixed(2)}</Text>
          </View>
          <View className="flex-row justify-between py-1">
            <Text className="text-muted">Deposit required</Text>
            <Text className="text-foreground">${parseFloat(estimate.depositAmount).toFixed(2)}</Text>
          </View>
        </View>

        {/* Notes / terms */}
        {estimate.customerNotes && (
          <View className="mt-4">
            <Text className="text-sm font-semibold text-muted mb-1">Customer notes</Text>
            <Text className="text-foreground">{estimate.customerNotes}</Text>
          </View>
        )}
        {estimate.terms && (
          <View className="mt-4">
            <Text className="text-sm font-semibold text-muted mb-1">Terms</Text>
            <Text className="text-foreground">{estimate.terms}</Text>
          </View>
        )}
        {estimate.internalNotes && (
          <View className="mt-4 bg-warning/10 rounded-xl p-4 border border-warning/30">
            <Text className="text-sm font-semibold mb-1" style={{ color: colors.warning }}>
              Internal notes (staff only)
            </Text>
            <Text className="text-foreground">{estimate.internalNotes}</Text>
          </View>
        )}
        {estimate.declineReason && (
          <View className="mt-4 bg-error/10 rounded-xl p-4 border border-error/30">
            <Text className="text-sm font-semibold mb-1" style={{ color: colors.error }}>
              Decline reason
            </Text>
            <Text className="text-foreground">{estimate.declineReason}</Text>
          </View>
        )}
        {estimate.changeRequestMessage && (
          <View className="mt-4 bg-surface rounded-xl p-4 border border-border">
            <Text className="text-sm font-semibold text-muted mb-1">
              Change requested{estimate.changeRequestedAt ? ` — ${fmtDateTime(estimate.changeRequestedAt)}` : ""}
            </Text>
            <Text className="text-foreground">{estimate.changeRequestMessage}</Text>
          </View>
        )}
        {estimate.deliveryNote && (
          <Text className="text-xs text-muted mt-4">Delivery: {estimate.deliveryNote}</Text>
        )}

        {/* Delivery (Phase 7): the estimate's sent state plus the REAL
            email provider state. "Marked sent" is a HandyPro status —
            the customer has only been emailed when the provider is
            connected; otherwise the send is queued, not emailed. */}
        <Text className="text-base font-semibold text-foreground mt-5 mb-2">Delivery</Text>
        <View className="bg-surface rounded-xl p-4 border border-border">
          {estimate.status === "draft" ? (
            <Text className="text-sm text-muted">Not sent yet.</Text>
          ) : (
            <Text className="text-sm text-foreground">
              Marked sent{estimate.sentAt ? ` ${fmtDateTime(estimate.sentAt)}` : ""}.
            </Text>
          )}
          <View className="mt-2">
            <IntegrationStatusLine
              integrationId="sendgrid"
              whenNotConfigured="The customer has not been emailed — delivery is queued until an email provider is connected."
            />
          </View>
        </View>

        {/* Phase 9 — draft suggestions (human review: apply is always an
            explicit staff action), measurements, financing affordance. */}
        <AiSuggestionsSection estimateId={estimateId} />
        <MeasurementsSection estimateId={estimateId} />
        <FinanceToggleSection type="estimate" id={estimateId} eligible={estimate.financeEligible ?? false} />

        {/* Status timeline */}
        <Text className="text-base font-semibold text-foreground mt-5 mb-2">Timeline</Text>
        <View className="bg-surface rounded-xl p-4 border border-border">
          {timeline.map((event) => (
            <View key={event.label} className="flex-row justify-between py-1">
              <Text className="text-muted">{event.label}</Text>
              <Text className="text-foreground">{fmtDateTime(event.at)}</Text>
            </View>
          ))}
          <View className="flex-row justify-between py-1">
            <Text className="text-muted">Expires</Text>
            <Text className="text-foreground">{fmtDate(estimate.expiryDate)}</Text>
          </View>
        </View>

        {/* Converted job link */}
        {estimate.convertedServiceRequestId && (
          <Pressable
            onPress={() => router.push(`/requests/${estimate.convertedServiceRequestId}` as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-success/10 border border-success/30 rounded-xl px-4 py-3 mt-4 flex-row items-center justify-between"
          >
            <Text className="font-medium" style={{ color: colors.success }}>
              Converted into job #{estimate.convertedServiceRequestId}
            </Text>
            <IconSymbol name="chevron.right" size={20} color={colors.success} />
          </Pressable>
        )}

        {/* Actions */}
        <View className="flex-row gap-2 mt-6">
          {estimate.status === "draft" && (
            <Pressable
              onPress={() =>
                confirm("Send Estimate", "Mark this estimate as sent? Delivery is queued — no email provider exists yet (Phase 2/7).", () =>
                  sendMutation.mutate({ id: estimateId }),
                )
              }
              disabled={sendMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={actionBtn}
            >
              <Text className="text-white font-semibold">Send</Text>
            </Pressable>
          )}
          {estimate.status === "approved" && (
            <Pressable
              onPress={() =>
                confirm("Convert to Job", "Create a job from this approved estimate with identical line items and totals?", () =>
                  convertMutation.mutate({ id: estimateId }),
                )
              }
              disabled={convertMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={actionBtn}
            >
              <Text className="text-white font-semibold">Convert to Job</Text>
            </Pressable>
          )}
          {(estimate.status === "sent" || estimate.status === "viewed") && (
            <Pressable
              onPress={() => remindMutation.mutate({ id: estimateId })}
              disabled={remindMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={secondaryBtn}
            >
              <Text className="text-foreground font-semibold">Remind</Text>
            </Pressable>
          )}
          {(estimate.status === "draft" || estimate.status === "sent" || estimate.status === "viewed") && (
            <Pressable
              onPress={() =>
                confirm("Expire Estimate", "Mark this estimate as expired? The customer will no longer be able to approve it.", () =>
                  expireMutation.mutate({ id: estimateId }),
                )
              }
              disabled={expireMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={secondaryBtn}
            >
              <Text className="text-foreground font-semibold">Expire</Text>
            </Pressable>
          )}
        </View>
        {estimate.status === "draft" && (
          <Pressable
            onPress={() =>
              confirm("Delete Estimate", "Delete this draft estimate? This cannot be undone.", () =>
                deleteMutation.mutate({ id: estimateId }),
              )
            }
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className={`${dangerBtn} mt-2`}
          >
            <Text className="font-semibold" style={{ color: colors.error }}>
              Delete Draft
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}
