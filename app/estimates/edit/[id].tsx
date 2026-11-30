import { Alert, View, Text, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { EstimateBuilderScreen, validateEstimateForm, type EstimateFormValues } from "@/components/estimate-builder";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

export default function EditEstimateScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const utils = trpc.useUtils();

  const estimateId = parseInt(id || "0", 10);
  const { data: estimate, isLoading } = trpc.estimates.get.useQuery({ id: estimateId });

  const updateMutation = trpc.estimates.update.useMutation({
    onSuccess: () => {
      utils.estimates.list.invalidate();
      utils.estimates.get.invalidate({ id: estimateId });
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update estimate");
    },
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

  if (estimate.status !== "draft") {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg font-semibold text-foreground">Cannot edit this estimate</Text>
          <Text className="text-muted text-center mt-2">
            Only draft estimates can be edited. This estimate is {estimate.status}.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  const initial: EstimateFormValues = {
    clientId: estimate.clientId,
    categoryId: estimate.categoryId,
    title: estimate.title,
    propertyAddress: estimate.propertyAddress ?? "",
    propertyType: estimate.propertyType,
    poNumber: estimate.poNumber ?? "",
    billingContact: estimate.billingContact ?? "",
    lineItems: (estimate.lineItems ?? []).map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      optional: item.optional ?? false,
      // Phase 6: keep the price-book reference so an edit re-prices
      // from the current book on save.
      priceBookItemId: (item as { priceBookItemId?: number | null }).priceBookItemId ?? null,
      priceBookName: null,
    })),
    discountAmount: estimate.discountAmount,
    taxRate: estimate.taxRate,
    depositAmount: estimate.depositAmount,
    expiryDate: estimate.expiryDate ? new Date(estimate.expiryDate).toISOString().slice(0, 10) : "",
    terms: estimate.terms ?? "",
    internalNotes: estimate.internalNotes ?? "",
    customerNotes: estimate.customerNotes ?? "",
  };

  const handleSubmit = (values: EstimateFormValues) => {
    const error = validateEstimateForm(values);
    if (error) {
      Alert.alert("Check the form", error);
      return;
    }
    updateMutation.mutate({
      id: estimateId,
      categoryId: values.categoryId,
      title: values.title.trim(),
      propertyAddress: values.propertyAddress.trim() || null,
      propertyType: values.propertyType,
      poNumber: values.poNumber.trim() || null,
      billingContact: values.billingContact.trim() || null,
      lineItems: values.lineItems
        .filter((item) => item.description.trim() !== "")
        // Phase 6: pass priceBookItemId through — the server re-prices
        // referenced lines from the CURRENT price book on save (strict).
        .map((item) => ({ description: item.description.trim(), quantity: item.quantity, unitPrice: item.unitPrice, optional: item.optional, priceBookItemId: item.priceBookItemId ?? null })),
      discountAmount: parseFloat(values.discountAmount) || 0,
      taxRate: parseFloat(values.taxRate) || 0,
      depositAmount: parseFloat(values.depositAmount) || 0,
      expiryDate: values.expiryDate.trim() || null,
      terms: values.terms.trim() || null,
      internalNotes: values.internalNotes.trim() || null,
      customerNotes: values.customerNotes.trim() || null,
    });
  };

  return (
    <EstimateBuilderScreen
      title={`Edit ${estimate.estimateNumber}`}
      initial={initial}
      submitLabel="Save Changes"
      submitting={updateMutation.isPending}
      estimateId={estimateId}
      onSubmit={handleSubmit}
      onBack={() => router.back()}
    />
  );
}
