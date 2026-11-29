import { ScrollView, Text, View, Pressable, ActivityIndicator, TextInput, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { estimateStatusColor } from "@/app/portal/estimates";

function formatMoney(value: string | null): string {
  return `$${parseFloat(value ?? "0").toFixed(2)}`;
}

function formatDate(value: Date | string | null): string | null {
  if (!value) return null;
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Portal estimate detail (Phase 1). Loads only via portal.estimateById, so
 * a client can never open another client's estimate — and opening it
 * records the viewed event server-side. Approve / decline / request-changes
 * are the only actions; conversion to a job happens on the staff side.
 */
export default function PortalEstimateScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const [declineReason, setDeclineReason] = useState("");
  const [changeMessage, setChangeMessage] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  // The schema stores no decline reason / change message on the estimate
  // row (they are recorded for the office as admin notifications), so the
  // just-submitted text is shown from local state after a successful action.
  const [submittedDeclineReason, setSubmittedDeclineReason] = useState<string | null>(null);
  const [submittedChange, setSubmittedChange] = useState<{ message: string; at: Date } | null>(
    null,
  );

  const estimateId = parseInt(id || "0", 10);
  const { data: estimate, isLoading, error } = trpc.portal.estimateById.useQuery({ id: estimateId });

  const approveMutation = trpc.portal.approveEstimate.useMutation({
    onSuccess: async () => {
      setActionError(null);
      await utils.portal.estimateById.invalidate({ id: estimateId });
      await utils.portal.myEstimates.invalidate();
    },
    onError: (err) => setActionError(err.message),
  });
  const declineMutation = trpc.portal.declineEstimate.useMutation({
    onSuccess: async () => {
      setActionError(null);
      setSubmittedDeclineReason(declineReason.trim());
      await utils.portal.estimateById.invalidate({ id: estimateId });
      await utils.portal.myEstimates.invalidate();
    },
    onError: (err) => setActionError(err.message),
  });
  const changesMutation = trpc.portal.requestChanges.useMutation({
    onSuccess: async () => {
      setActionError(null);
      setSubmittedChange({ message: changeMessage.trim(), at: new Date() });
      setChangeMessage("");
      // The estimate row itself is unchanged by a change request (status
      // stays sent/viewed), so no refetch is needed.
    },
    onError: (err) => setActionError(err.message),
  });

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!estimate || error) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Estimate not found</Text>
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

  const actionable = estimate.status === "sent" || estimate.status === "viewed";
  const isExpired =
    !!estimate.expiresAt && new Date(estimate.expiresAt).getTime() < Date.now() && actionable;

  const handleApprove = () => {
    Alert.alert(
      "Approve estimate",
      `Approve this estimate for ${formatMoney(estimate.total)}? Our team will schedule the work.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Approve",
          onPress: () => approveMutation.mutate({ id: estimateId }),
        },
      ],
    );
  };

  const handleDecline = () => {
    if (!declineReason.trim()) {
      setActionError("Please tell us why you're declining so we can help.");
      return;
    }
    Alert.alert("Decline estimate", "Decline this estimate? You can request a new one any time.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Decline",
        style: "destructive",
        onPress: () => declineMutation.mutate({ id: estimateId, reason: declineReason.trim() }),
      },
    ]);
  };

  const handleRequestChanges = () => {
    if (!changeMessage.trim()) {
      setActionError("Please describe the changes you'd like.");
      return;
    }
    changesMutation.mutate({ id: estimateId, message: changeMessage.trim() });
  };

  const busy = approveMutation.isPending || declineMutation.isPending || changesMutation.isPending;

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
        <Text className="text-lg font-semibold text-foreground">Estimate</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View className="px-4 py-6 border-b border-border">
          <View className="flex-row items-start justify-between mb-2">
            <View className="flex-1 mr-3">
              <Text className="text-xl font-bold text-foreground">
                {estimate.title || `Estimate ${estimate.estimateNumber || `#${estimate.id}`}`}
              </Text>
              <Text className="text-base text-muted mt-1">
                {estimate.estimateNumber || `#${estimate.id}`}
                {estimate.createdAt ? `  ·  ${formatDate(estimate.createdAt)}` : ""}
              </Text>
            </View>
            <View
              style={{ backgroundColor: estimateStatusColor(estimate.status, colors) + "20" }}
              className="px-4 py-2 rounded-full"
            >
              <Text
                style={{ color: estimateStatusColor(estimate.status, colors) }}
                className="text-sm font-semibold capitalize"
              >
                {estimate.status}
              </Text>
            </View>
          </View>
          <Text className="text-3xl font-bold text-foreground mt-4">{formatMoney(estimate.total)}</Text>
          {estimate.expiresAt && (
            <Text className="text-base text-muted mt-1">Valid until {formatDate(estimate.expiresAt)}</Text>
          )}
          {estimate.propertyAddress && (
            <Text className="text-base text-muted mt-1">{estimate.propertyAddress}</Text>
          )}
          {estimate.depositAmount && parseFloat(estimate.depositAmount) > 0 && (
            <Text className="text-base text-muted mt-1">
              Deposit required: {formatMoney(estimate.depositAmount)}
            </Text>
          )}
        </View>

        {/* Status banners */}
        {estimate.status === "approved" && (
          <View className="px-4 py-4 border-b border-border bg-success/10">
            <Text className="text-base font-semibold text-success">
              Approved{estimate.respondedAt ? ` on ${formatDate(estimate.respondedAt)}` : ""}
            </Text>
            <Text className="text-sm text-muted mt-1">
              Thank you — our team will be in touch to schedule the work.
            </Text>
          </View>
        )}
        {estimate.status === "converted" && (
          <View className="px-4 py-4 border-b border-border bg-success/10">
            <Text className="text-base font-semibold text-success">Scheduled — work is underway</Text>
            <Text className="text-sm text-muted mt-1">This estimate has been turned into a job.</Text>
          </View>
        )}
        {estimate.status === "declined" && (
          <View className="px-4 py-4 border-b border-border bg-error/10">
            <Text className="text-base font-semibold text-error">Declined</Text>
            {(estimate.declineReason || submittedDeclineReason) && (
              <Text className="text-sm text-muted mt-1">
                Reason: {estimate.declineReason || submittedDeclineReason}
              </Text>
            )}
          </View>
        )}
        {(estimate.status === "approved" || estimate.status === "converted") &&
          estimate.serviceRequestId && (
            <View className="px-4 py-4 border-b border-border">
              <Pressable
                onPress={() => router.push(`/portal/request/${estimate.serviceRequestId}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center bg-primary/10 rounded-xl p-4"
              >
                <IconSymbol name="calendar" size={24} color={colors.primary} />
                <View className="flex-1 ml-3">
                  <Text className="text-base font-semibold text-foreground">View your job</Text>
                  <Text className="text-sm text-muted">See the scheduled work for this estimate</Text>
                </View>
                <IconSymbol name="chevron.right" size={20} color={colors.primary} />
              </Pressable>
            </View>
          )}
        {(estimate.changeRequestMessage || submittedChange) && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Your change request
            </Text>
            <Text className="text-base text-foreground">
              {estimate.changeRequestMessage || submittedChange?.message}
            </Text>
            {(estimate.changeRequestedAt || submittedChange) && (
              <Text className="text-sm text-muted mt-1">
                Sent{" "}
                {formatDate(estimate.changeRequestedAt ?? submittedChange?.at ?? null)} — our
                office will follow up.
              </Text>
            )}
          </View>
        )}

        {/* Line items */}
        {estimate.lineItems && estimate.lineItems.length > 0 && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Items</Text>
            {estimate.lineItems.map((item, index) => (
              <View
                key={index}
                className="flex-row items-start justify-between py-3 border-b border-border"
              >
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

        {/* Optional items */}
        {estimate.optionalItems && estimate.optionalItems.length > 0 && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
              Optional extras (not included in the total)
            </Text>
            {estimate.optionalItems.map((item, index) => (
              <View
                key={index}
                className="flex-row items-start justify-between py-3 border-b border-border"
              >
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
            <Text className="text-base text-foreground">{formatMoney(estimate.subtotal)}</Text>
          </View>
          {estimate.discountAmount && parseFloat(estimate.discountAmount) > 0 && (
            <View className="flex-row justify-between py-2">
              <Text className="text-base text-muted">Discount</Text>
              <Text className="text-base text-foreground">
                −{formatMoney(estimate.discountAmount)}
              </Text>
            </View>
          )}
          {estimate.taxAmount && parseFloat(estimate.taxAmount) > 0 && (
            <View className="flex-row justify-between py-2">
              <Text className="text-base text-muted">
                Tax
                {estimate.taxRate && parseFloat(estimate.taxRate) > 0
                  ? ` (${parseFloat(estimate.taxRate).toFixed(2)}%)`
                  : ""}
              </Text>
              <Text className="text-base text-foreground">{formatMoney(estimate.taxAmount)}</Text>
            </View>
          )}
          <View className="flex-row justify-between py-2 border-t border-border mt-2 pt-3">
            <Text className="text-base font-semibold text-foreground">Total</Text>
            <Text className="text-base font-bold text-foreground">{formatMoney(estimate.total)}</Text>
          </View>
        </View>

        {estimate.terms && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Terms</Text>
            <Text className="text-base text-foreground">{estimate.terms}</Text>
          </View>
        )}
        {estimate.customerNotes && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Notes</Text>
            <Text className="text-base text-foreground">{estimate.customerNotes}</Text>
          </View>
        )}

        {/* Status timeline */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Timeline</Text>
          {estimate.sentAt && <Text className="text-base text-foreground py-1">Sent — {formatDate(estimate.sentAt)}</Text>}
          {estimate.viewedAt && <Text className="text-base text-foreground py-1">Viewed — {formatDate(estimate.viewedAt)}</Text>}
          {estimate.respondedAt && (
            <Text className="text-base text-foreground py-1">
              Responded ({estimate.status}) — {formatDate(estimate.respondedAt)}
            </Text>
          )}
          {!estimate.sentAt && !estimate.viewedAt && !estimate.respondedAt && (
            <Text className="text-base text-muted py-1">Created {formatDate(estimate.createdAt)}</Text>
          )}
        </View>

        {/* Actions */}
        {actionable && (
          <View className="px-4 py-4">
            {isExpired && (
              <Text className="text-base text-error mb-3">
                This estimate has passed its valid-until date. Contact us if you&apos;d still like
                to proceed.
              </Text>
            )}
            {actionError && <Text className="text-base text-error mb-3">{actionError}</Text>}

            <Pressable
              onPress={handleApprove}
              disabled={busy}
              style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center"
            >
              <Text className="text-white font-semibold">
                {approveMutation.isPending ? "Approving…" : "Approve Estimate"}
              </Text>
            </Pressable>

            <View className="mt-6">
              <Text className="text-sm font-medium text-foreground mb-2">Request changes</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={changeMessage}
                onChangeText={setChangeMessage}
                placeholder="What would you like changed?"
                placeholderTextColor={colors.muted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />
              <Pressable
                onPress={handleRequestChanges}
                disabled={busy || !changeMessage.trim()}
                style={({ pressed }) => [{ opacity: pressed || busy || !changeMessage.trim() ? 0.7 : 1 }]}
                className="bg-surface border border-border py-3 rounded-xl items-center mt-2"
              >
                <Text className="text-foreground font-semibold">
                  {changesMutation.isPending ? "Sending…" : "Send Change Request"}
                </Text>
              </Pressable>
            </View>

            <View className="mt-6">
              <Text className="text-sm font-medium text-foreground mb-2">Decline this estimate</Text>
              <TextInput
                className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                value={declineReason}
                onChangeText={setDeclineReason}
                placeholder="Reason for declining (required)"
                placeholderTextColor={colors.muted}
                multiline
                numberOfLines={2}
                textAlignVertical="top"
              />
              <Pressable
                onPress={handleDecline}
                disabled={busy || !declineReason.trim()}
                style={({ pressed }) => [{ opacity: pressed || busy || !declineReason.trim() ? 0.7 : 1 }]}
                className="py-3 rounded-xl items-center mt-2"
              >
                <Text className="text-error font-semibold">
                  {declineMutation.isPending ? "Declining…" : "Decline Estimate"}
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
