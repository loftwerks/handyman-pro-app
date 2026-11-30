import { Alert } from "react-native";
import { useRouter } from "expo-router";

import { EstimateBuilderScreen, EMPTY_ESTIMATE_FORM, validateEstimateForm, type EstimateFormValues } from "@/components/estimate-builder";
import { trpc } from "@/lib/trpc";

function toMutationInput(values: EstimateFormValues) {
  return {
    clientId: values.clientId as number,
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
  };
}

export default function NewEstimateScreen() {
  const router = useRouter();
  const utils = trpc.useUtils();

  const createMutation = trpc.estimates.create.useMutation({
    onSuccess: (id) => {
      utils.estimates.list.invalidate();
      router.replace(`/estimates/${id}` as any);
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to create estimate");
    },
  });

  const handleSubmit = (values: EstimateFormValues) => {
    const error = validateEstimateForm(values);
    if (error) {
      Alert.alert("Check the form", error);
      return;
    }
    createMutation.mutate(toMutationInput(values));
  };

  return (
    <EstimateBuilderScreen
      title="New Estimate"
      initial={EMPTY_ESTIMATE_FORM}
      submitLabel="Create Estimate"
      submitting={createMutation.isPending}
      allowTemplate
      onSubmit={handleSubmit}
      onBack={() => router.back()}
    />
  );
}
