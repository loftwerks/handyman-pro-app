/**
 * Bid forms (Phase 10B) — route `/bid-board/[id]/forms`.
 *
 * List of forms with status, "Fill from profile" per form key (shows
 * the filled values + the unfilled fields named plainly, never
 * invented), edit field values, mark ready / submitted.
 *
 * HONESTY: fill is deterministic (business profile, bid profile,
 * company documents, priced takeoff total) — never labelled AI, never
 * invented. A submitted form is terminal: the server refuses
 * fill/update on it, and the screen disables editing.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  BID_FORM_KEYS,
  bidFormKeyLabel,
  bidFormStatusLabel,
  bidFormFieldLabel,
  unfilledFieldsSummary,
  formFieldDisplayValue,
  isFormEditable,
  useBidForms,
  useFillBidForm,
  useUpdateBidForm,
  type BidForm,
  type BidFormKey,
} from "@/lib/phase10b";

/** Fields per form key (mirrors server/bidForms.ts BID_FORM_FIELDS). */
const FORM_FIELDS: Record<BidFormKey, string[]> = {
  bid_form: [
    "bidderName",
    "bidderAddress",
    "bidderPhone",
    "bidderEmail",
    "projectTitle",
    "agency",
    "bidAmount",
    "licenseNumbers",
    "bidDate",
  ],
  non_collusion: ["bidderName", "date", "projectTitle", "agency"],
  bid_bond: ["bidderName", "bondPercentage", "bondAmount", "projectTitle", "agency", "suretyName"],
  w9: ["businessName", "ein", "address", "phone", "email"],
};

function fieldValuesOf(form: BidForm): Record<string, unknown> {
  const values = form.fieldValues;
  if (values && typeof values === "object" && !Array.isArray(values)) {
    return values as Record<string, unknown>;
  }
  return {};
}

export default function BidFormsScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const utils = trpc.useUtils();

  const { forms, isLoading, refetch } = useBidForms(oppId);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [unfilledByForm, setUnfilledByForm] = useState<Record<number, string[]>>({});
  const [editValues, setEditValues] = useState<Record<string, string>>({});

  const fillMutation = useFillBidForm();
  const updateMutation = useUpdateBidForm();

  const invalidate = () => {
    void refetch();
    void utils.bidForms.list.invalidate();
  };

  const formByKey = (key: BidFormKey): BidForm | undefined => forms.find((f) => f.formKey === key);

  const handleFill = (formKey: BidFormKey) => {
    if (oppId === null) return;
    setError(null);
    fillMutation.mutate(
      { opportunityId: oppId, formKey },
      {
        onSuccess: (result) => {
          setUnfilledByForm((prev) => ({ ...prev, [result.form.id]: result.unfilled }));
          setNotice(
            result.unfilled.length > 0
              ? `Filled ${bidFormKeyLabel(formKey)} — ${unfilledFieldsSummary(result.unfilled)}.`
              : `Filled ${bidFormKeyLabel(formKey)} — all fields filled.`,
          );
          setExpandedId(result.form.id);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not fill the form."),
      },
    );
  };

  const openForm = (form: BidForm) => {
    if (expandedId === form.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(form.id);
    const values = fieldValuesOf(form);
    const next: Record<string, string> = {};
    for (const field of FORM_FIELDS[form.formKey as BidFormKey] ?? []) {
      const v = values[field];
      next[field] = v === null || v === undefined ? "" : String(v);
    }
    setEditValues(next);
  };

  const handleSave = (form: BidForm) => {
    const fields = FORM_FIELDS[form.formKey as BidFormKey] ?? [];
    const fieldValues: Record<string, unknown> = {};
    for (const field of fields) {
      const text = (editValues[field] ?? "").trim();
      fieldValues[field] = text.length === 0 ? null : text;
    }
    setError(null);
    updateMutation.mutate(
      { id: form.id, fieldValues },
      {
        onSuccess: () => {
          setNotice("Form values saved.");
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not save the form."),
      },
    );
  };

  const handleMarkStatus = (form: BidForm, status: "ready" | "submitted") => {
    setError(null);
    updateMutation.mutate(
      { id: form.id, status },
      {
        onSuccess: () => {
          setNotice(`Form marked ${bidFormStatusLabel(status)}.`);
          invalidate();
        },
        onError: (err) => setError(err.message || `Could not mark the form ${status}.`),
      },
    );
  };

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
        <Text className="text-lg font-semibold text-foreground">Bid Forms</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Fill from profile uses the business profile, bid profile, company documents and the
          priced takeoff total. Fields with no source stay empty and are named — never invented.
        </Text>

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : (
          BID_FORM_KEYS.map((formKey) => {
            const form = formByKey(formKey);
            const expanded = form !== undefined && expandedId === form.id;
            const editable = form !== undefined && isFormEditable(form.status);
            const values = form ? fieldValuesOf(form) : {};
            const unfilled = form ? unfilledByForm[form.id] : undefined;
            return (
              <View key={formKey} className="bg-surface rounded-xl p-4 border border-border mb-3">
                <View className="flex-row items-center justify-between">
                  <Text className="text-base font-semibold text-foreground flex-1 mr-2">
                    {bidFormKeyLabel(formKey)}
                  </Text>
                  {form ? (
                    <View
                      className="px-2 py-1 rounded-full"
                      style={{
                        backgroundColor:
                          form.status === "ready"
                            ? `${colors.success}22`
                            : form.status === "submitted"
                              ? `${colors.primary}22`
                              : `${colors.warning}22`,
                      }}
                    >
                      <Text className="text-xs font-medium text-foreground">{bidFormStatusLabel(form.status)}</Text>
                    </View>
                  ) : (
                    <Text className="text-sm text-muted">Not started</Text>
                  )}
                </View>

                {form && unfilled !== undefined ? (
                  <Text className="text-sm mt-2" style={{ color: unfilled.length > 0 ? colors.warning : colors.success }}>
                    {unfilledFieldsSummary(unfilled)}
                  </Text>
                ) : null}

                {form && expanded ? (
                  <View className="mt-3 border-t border-border pt-3">
                    {(FORM_FIELDS[formKey] ?? []).map((field) => (
                      <View key={field} className="mb-3">
                        <Text className="text-sm font-medium text-foreground mb-1">{bidFormFieldLabel(field)}</Text>
                        {editable ? (
                          <TextInput
                            className="bg-background border border-border rounded-xl px-4 py-2 text-base text-foreground"
                            value={editValues[field] ?? ""}
                            onChangeText={(text) => setEditValues((prev) => ({ ...prev, [field]: text }))}
                            placeholder="Not filled"
                            placeholderTextColor={colors.muted}
                          />
                        ) : (
                          <Text className="text-sm text-foreground">{formFieldDisplayValue(values[field])}</Text>
                        )}
                      </View>
                    ))}
                    {editable ? (
                      <View className="flex-row flex-wrap gap-2">
                        <Pressable
                          onPress={() => handleSave(form)}
                          disabled={updateMutation.isPending}
                          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                          className="bg-primary px-3 py-2 rounded-full"
                        >
                          <Text className="text-white text-sm font-semibold">Save values</Text>
                        </Pressable>
                        {form.status === "draft" ? (
                          <Pressable
                            onPress={() => handleMarkStatus(form, "ready")}
                            disabled={updateMutation.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-surface px-3 py-2 rounded-full border border-border"
                          >
                            <Text className="text-foreground text-sm font-semibold">Mark ready</Text>
                          </Pressable>
                        ) : null}
                        {form.status !== "submitted" ? (
                          <Pressable
                            onPress={() => handleMarkStatus(form, "submitted")}
                            disabled={updateMutation.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-surface px-3 py-2 rounded-full border border-border"
                          >
                            <Text className="text-foreground text-sm font-semibold">Mark submitted</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : (
                      <Text className="text-sm text-muted">
                        Submitted — terminal. The form can no longer be edited or re-filled.
                      </Text>
                    )}
                  </View>
                ) : form ? (
                  <View className="mt-2">
                    {(FORM_FIELDS[formKey] ?? []).slice(0, 3).map((field) => (
                      <Text key={field} className="text-sm text-muted">
                        {bidFormFieldLabel(field)}: {formFieldDisplayValue(values[field])}
                      </Text>
                    ))}
                  </View>
                ) : null}

                <View className="flex-row flex-wrap gap-2 mt-3">
                  <Pressable
                    onPress={() => handleFill(formKey)}
                    disabled={fillMutation.isPending || (form !== undefined && !isFormEditable(form.status))}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="bg-primary px-3 py-2 rounded-full"
                  >
                    <Text className="text-white text-sm font-semibold">Fill from profile</Text>
                  </Pressable>
                  {form ? (
                    <Pressable
                      onPress={() => openForm(form)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="bg-surface px-3 py-2 rounded-full border border-border"
                    >
                      <Text className="text-foreground text-sm font-semibold">
                        {expanded ? "Hide fields" : "View / edit fields"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {form && !isFormEditable(form.status) ? (
                  <Text className="text-sm text-muted mt-2">Submitted forms cannot be filled or edited.</Text>
                ) : null}
              </View>
            );
          })
        )}

        {notice ? (
          <Text className="text-sm mb-3" style={{ color: colors.success }}>
            {notice}
          </Text>
        ) : null}
        {error ? <Text className="text-sm text-error mb-3">{error}</Text> : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
