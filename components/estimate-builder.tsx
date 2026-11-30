import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useState, useMemo } from "react";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { PriceBookPicker } from "@/components/price-book-picker";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { toNumber } from "@/lib/phase6";

export interface LineItemDraft {
  description: string;
  quantity: number;
  unitPrice: number;
  optional: boolean;
  /** Price-book provenance (Phase 6): the item this line was added from.
      The estimate screens pass priceBookItemId through to the server,
      which re-prices referenced lines from the CURRENT price book on
      save (strict) — that is the DoD. priceBookName is display-only and
      never sent. */
  priceBookItemId?: number | null;
  priceBookName?: string | null;
}

export interface EstimateFormValues {
  clientId: number | null;
  categoryId: number | null;
  title: string;
  propertyAddress: string;
  propertyType: "residential" | "commercial";
  poNumber: string;
  billingContact: string;
  lineItems: LineItemDraft[];
  discountAmount: string;
  taxRate: string;
  depositAmount: string;
  expiryDate: string;
  terms: string;
  internalNotes: string;
  customerNotes: string;
}

export const EMPTY_ESTIMATE_FORM: EstimateFormValues = {
  clientId: null,
  categoryId: null,
  title: "",
  propertyAddress: "",
  propertyType: "residential",
  poNumber: "",
  billingContact: "",
  lineItems: [{ description: "", quantity: 1, unitPrice: 0, optional: false }],
  discountAmount: "0",
  taxRate: "6",
  depositAmount: "0",
  expiryDate: "",
  terms: "",
  internalNotes: "",
  customerNotes: "",
};

function Field({ label, children, required }: { label: string; children: React.ReactNode; required?: boolean }) {
  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">
        {label}
        {required && <Text className="text-error"> *</Text>}
      </Text>
      {children}
    </View>
  );
}

function TextField({
  value,
  onChangeText,
  placeholder,
  multiline,
  keyboardType,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  keyboardType?: "default" | "numeric" | "decimal-pad";
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#9CA3AF"
      multiline={multiline}
      keyboardType={keyboardType}
      className="bg-surface border border-border rounded-xl px-4 py-3 text-foreground"
    />
  );
}

function SelectField({
  label,
  value,
  options,
  onSelect,
  placeholder = "Select...",
  required = false,
}: {
  label: string;
  value: string;
  options: { id: number; name: string }[];
  onSelect: (id: number) => void;
  placeholder?: string;
  required?: boolean;
}) {
  const colors = useColors();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Field label={label} required={required}>
      <Pressable
        onPress={() => setIsOpen(!isOpen)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="bg-surface border border-border rounded-xl px-4 py-3 flex-row items-center justify-between"
      >
        <Text className={value ? "text-foreground" : "text-muted"}>{value || placeholder}</Text>
        <IconSymbol name={isOpen ? "chevron.up" : "chevron.down"} size={20} color={colors.muted} />
      </Pressable>
      {isOpen && (
        <View className="bg-surface border border-border rounded-xl mt-2 overflow-hidden max-h-48">
          <ScrollView nestedScrollEnabled>
            {options.map((option) => (
              <Pressable
                key={option.id}
                onPress={() => {
                  onSelect(option.id);
                  setIsOpen(false);
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-foreground">{option.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
    </Field>
  );
}

export function EstimateBuilder({
  initial,
  submitLabel,
  submitting,
  allowTemplate = false,
  onSubmit,
}: {
  initial: EstimateFormValues;
  submitLabel: string;
  submitting: boolean;
  allowTemplate?: boolean;
  onSubmit: (values: EstimateFormValues) => void;
}) {
  const colors = useColors();
  const [form, setForm] = useState<EstimateFormValues>(initial);
  const [templateId, setTemplateId] = useState<number | null>(null);

  const { data: clients } = trpc.clients.list.useQuery();
  const { data: categories } = trpc.categories.list.useQuery();
  const { data: settings } = trpc.settings.get.useQuery();
  const { data: templates } = trpc.estimates.templates.list.useQuery(undefined, { enabled: allowTemplate });

  const set = <K extends keyof EstimateFormValues>(key: K, value: EstimateFormValues[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  // Live totals (display only — the server recomputes authoritatively).
  const totals = useMemo(() => {
    const included = form.lineItems.filter((item) => !item.optional);
    const subtotal = included.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    const discount = Math.min(Math.max(parseFloat(form.discountAmount) || 0, 0), subtotal);
    const taxable = subtotal - discount;
    const tax = (taxable * (parseFloat(form.taxRate) || 0)) / 100;
    const total = taxable + tax;
    const deposit = Math.min(Math.max(parseFloat(form.depositAmount) || 0, 0), total);
    return { subtotal, discount, tax, total, deposit, balance: total - deposit };
  }, [form.lineItems, form.discountAmount, form.taxRate, form.depositAmount]);

  const updateLineItem = (index: number, field: keyof LineItemDraft, value: string | number | boolean) => {
    const items = [...form.lineItems];
    const item = { ...items[index] };
    if (field === "description") item.description = value as string;
    else if (field === "quantity") item.quantity = parseFloat(value as string) || 0;
    else if (field === "unitPrice") item.unitPrice = parseFloat(value as string) || 0;
    else if (field === "optional") item.optional = value as boolean;
    items[index] = item;
    set("lineItems", items);
  };

  const applyTemplate = (id: number) => {
    const template = templates?.find((t) => t.id === id);
    if (!template) return;
    setTemplateId(id);
    set("lineItems", (template.lineItems ?? []).map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      optional: item.optional ?? false,
    })));
    set("taxRate", template.taxRate);
    if (template.terms) set("terms", template.terms);
    if (template.customerNotes) set("customerNotes", template.customerNotes);
    if (template.categoryId) set("categoryId", template.categoryId);
  };

  const clientName = clients?.find((c) => c.id === form.clientId)?.name ?? "";
  const categoryName = categories?.find((c) => c.id === form.categoryId)?.name ?? "";
  const templateName = templates?.find((t) => t.id === templateId)?.name ?? "";
  const defaultTax = settings?.taxRate ?? "6";

  return (
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
      {allowTemplate && (
        <SelectField
          label="Start from template"
          value={templateName}
          options={(templates ?? []).map((t) => ({ id: t.id, name: t.name }))}
          onSelect={applyTemplate}
          placeholder="Blank estimate (or pick a template)"
        />
      )}

      <SelectField
        label="Client"
        value={clientName}
        options={(clients ?? []).map((c) => ({ id: c.id, name: c.name }))}
        onSelect={(id) => {
          set("clientId", id);
          const client = clients?.find((c) => c.id === id);
          if (client?.address && !form.propertyAddress) set("propertyAddress", client.address);
        }}
        placeholder="Select a client"
        required
      />

      <Field label="Title" required>
        <TextField value={form.title} onChangeText={(v) => set("title", v)} placeholder="e.g. Replace kitchen faucet" />
      </Field>

      <SelectField
        label="Category"
        value={categoryName}
        options={(categories ?? []).map((c) => ({ id: c.id, name: c.name }))}
        onSelect={(id) => set("categoryId", id)}
        placeholder="Select a category"
      />

      <Field label="Property address">
        <TextField
          value={form.propertyAddress}
          onChangeText={(v) => set("propertyAddress", v)}
          placeholder="Job site address (defaults to client address)"
        />
      </Field>

      {/* Property type — residential and commercial both supported, no gating. */}
      <Field label="Property type">
        <View className="flex-row gap-2">
          {(["residential", "commercial"] as const).map((type) => (
            <Pressable
              key={type}
              onPress={() => set("propertyType", type)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`flex-1 px-4 py-3 rounded-xl border items-center ${
                form.propertyType === type ? "bg-primary border-primary" : "bg-surface border-border"
              }`}
            >
              <Text className={`font-medium capitalize ${form.propertyType === type ? "text-white" : "text-foreground"}`}>
                {type}
              </Text>
            </Pressable>
          ))}
        </View>
      </Field>

      <Field label="PO number (commercial)">
        <TextField value={form.poNumber} onChangeText={(v) => set("poNumber", v)} placeholder="e.g. PO-2026-1147" />
      </Field>
      <Field label="Billing contact (commercial)">
        <TextField value={form.billingContact} onChangeText={(v) => set("billingContact", v)} placeholder="Name / billing email" />
      </Field>

      {/* Line items */}
      <Text className="text-base font-semibold text-foreground mb-3 mt-2">Line Items</Text>

      {/* Phase 6: price-book picker — adds lines at the CURRENT price-book
          price, so a price change is reflected in new quotes without
          editing templates one by one. */}
      <PriceBookPicker
        onAdd={(item) =>
          set("lineItems", [
            ...form.lineItems,
            {
              description: item.name,
              quantity: 1,
              unitPrice: toNumber(item.unitPrice),
              optional: false,
              priceBookItemId: item.id,
              priceBookName: item.name,
            },
          ])
        }
      />
      {form.lineItems.map((item, index) => (
        <View key={index} className="bg-surface rounded-xl p-4 border border-border mb-3">
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-sm font-medium text-muted">Item {index + 1}</Text>
            <View className="flex-row items-center gap-2">
              <Pressable
                onPress={() => updateLineItem(index, "optional", !item.optional)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-1 rounded-full border ${item.optional ? "bg-warning/10 border-warning" : "border-border"}`}
              >
                <Text className={`text-xs font-medium ${item.optional ? "text-warning" : "text-muted"}`}>
                  {item.optional ? "Optional add-on" : "Included"}
                </Text>
              </Pressable>
              {form.lineItems.length > 1 && (
                <Pressable
                  onPress={() => set("lineItems", form.lineItems.filter((_, i) => i !== index))}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="w-8 h-8 items-center justify-center"
                >
                  <IconSymbol name="trash" size={18} color={colors.error} />
                </Pressable>
              )}
            </View>
          </View>
          <TextField
            value={item.description}
            onChangeText={(v) => updateLineItem(index, "description", v)}
            placeholder="Description"
          />
          {item.priceBookName ? (
            <Text className="text-xs text-muted mt-1">
              Price book: {item.priceBookName} · added at the current price-book price
            </Text>
          ) : null}
          <View className="flex-row gap-2 mt-2">
            <View className="flex-1">
              <Text className="text-xs text-muted mb-1">Qty</Text>
              <TextField
                value={String(item.quantity)}
                onChangeText={(v) => updateLineItem(index, "quantity", v)}
                keyboardType="decimal-pad"
              />
            </View>
            <View className="flex-1">
              <Text className="text-xs text-muted mb-1">Unit price ($)</Text>
              <TextField
                value={String(item.unitPrice)}
                onChangeText={(v) => updateLineItem(index, "unitPrice", v)}
                keyboardType="decimal-pad"
              />
            </View>
            <View className="flex-1">
              <Text className="text-xs text-muted mb-1">Total</Text>
              <View className="bg-surface border border-border rounded-xl px-4 py-3">
                <Text className="text-foreground">${(item.quantity * item.unitPrice).toFixed(2)}</Text>
              </View>
            </View>
          </View>
        </View>
      ))}
      <Pressable
        onPress={() => set("lineItems", [...form.lineItems, { description: "", quantity: 1, unitPrice: 0, optional: false }])}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="bg-surface border border-border rounded-xl px-4 py-3 items-center mb-4"
      >
        <Text className="text-primary font-medium">+ Add Line Item</Text>
      </Pressable>

      {/* Pricing */}
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Field label="Discount ($)">
            <TextField value={form.discountAmount} onChangeText={(v) => set("discountAmount", v)} keyboardType="decimal-pad" />
          </Field>
        </View>
        <View className="flex-1">
          <Field label={`Tax rate (%)`}>
            <TextField
              value={form.taxRate}
              onChangeText={(v) => set("taxRate", v)}
              keyboardType="decimal-pad"
              placeholder={defaultTax}
            />
          </Field>
        </View>
        <View className="flex-1">
          <Field label="Deposit ($)">
            <TextField value={form.depositAmount} onChangeText={(v) => set("depositAmount", v)} keyboardType="decimal-pad" />
          </Field>
        </View>
      </View>

      {/* Live totals */}
      <View className="bg-surface rounded-xl p-4 border border-border mb-4">
        <Text className="text-base font-semibold text-foreground mb-2">Totals (live)</Text>
        <View className="flex-row justify-between py-1">
          <Text className="text-muted">Subtotal (included items)</Text>
          <Text className="text-foreground">${totals.subtotal.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-1">
          <Text className="text-muted">Discount</Text>
          <Text className="text-foreground">−${totals.discount.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-1">
          <Text className="text-muted">Tax</Text>
          <Text className="text-foreground">${totals.tax.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-1 border-t border-border mt-1 pt-2">
          <Text className="text-foreground font-semibold">Total</Text>
          <Text className="text-foreground font-bold text-lg">${totals.total.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-1">
          <Text className="text-muted">Deposit required</Text>
          <Text className="text-foreground">${totals.deposit.toFixed(2)}</Text>
        </View>
        <View className="flex-row justify-between py-1">
          <Text className="text-muted">Balance due</Text>
          <Text className="text-foreground">${totals.balance.toFixed(2)}</Text>
        </View>
        <Text className="text-xs text-muted mt-2">Optional add-on items are excluded from these totals.</Text>
      </View>

      <Field label="Expiry date (YYYY-MM-DD)">
        <TextField value={form.expiryDate} onChangeText={(v) => set("expiryDate", v)} placeholder="e.g. 2026-12-29" />
      </Field>
      <Field label="Terms">
        <TextField value={form.terms} onChangeText={(v) => set("terms", v)} placeholder="e.g. Valid 30 days. Payment due on completion." multiline />
      </Field>
      <Field label="Customer-facing notes">
        <TextField value={form.customerNotes} onChangeText={(v) => set("customerNotes", v)} placeholder="Shown to the customer with the quote" multiline />
      </Field>
      <Field label="Internal notes (staff only)">
        <TextField value={form.internalNotes} onChangeText={(v) => set("internalNotes", v)} placeholder="Never shown to the customer" multiline />
      </Field>

      <Pressable
        onPress={() => onSubmit(form)}
        disabled={submitting}
        style={({ pressed }) => [{ opacity: pressed || submitting ? 0.7 : 1 }]}
        className="bg-primary rounded-xl py-4 items-center mt-2"
      >
        {submitting ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text className="text-white font-semibold text-base">{submitLabel}</Text>
        )}
      </Pressable>
    </ScrollView>
  );
}

export function validateEstimateForm(values: EstimateFormValues): string | null {
  if (!values.clientId) return "Select a client.";
  if (!values.title.trim()) return "Enter a title.";
  const items = values.lineItems.filter((item) => item.description.trim() !== "");
  if (items.length === 0) return "Add at least one line item with a description.";
  if (items.some((item) => item.quantity <= 0)) return "Line item quantities must be greater than 0.";
  if (items.some((item) => item.unitPrice < 0)) return "Line item prices cannot be negative.";
  if (values.expiryDate.trim() && Number.isNaN(Date.parse(values.expiryDate.trim()))) {
    return "Expiry date must be a valid date (YYYY-MM-DD).";
  }
  return null;
}

export function EstimateBuilderScreen({
  title,
  initial,
  submitLabel,
  submitting,
  allowTemplate,
  estimateId,
  onSubmit,
  onBack,
}: {
  title: string;
  initial: EstimateFormValues;
  submitLabel: string;
  submitting: boolean;
  allowTemplate?: boolean;
  /**
   * Phase 9: when editing an existing draft, link out to the draft
   * suggestions + measurements on the estimate detail screen and to
   * the measurement entry screen. New estimates have no id yet, so
   * the row is omitted there.
   */
  estimateId?: number;
  onSubmit: (values: EstimateFormValues) => void;
  onBack: () => void;
}) {
  const colors = useColors();
  const router = useRouter();
  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={onBack}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">{title}</Text>
        <View className="w-10" />
      </View>
      {estimateId !== undefined ? (
        <View className="flex-row gap-4 px-4 pt-3">
          <Pressable
            onPress={() => router.push(`/estimates/${estimateId}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <Text className="text-sm text-primary font-medium">Draft suggestions &amp; measurements →</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push(`/measurements/new?estimateId=${estimateId}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <Text className="text-sm text-primary font-medium">+ Add measurement</Text>
          </Pressable>
        </View>
      ) : null}
      <View className="flex-1 px-4 pt-4">
        <EstimateBuilder
          initial={initial}
          submitLabel={submitLabel}
          submitting={submitting}
          allowTemplate={allowTemplate}
          onSubmit={onSubmit}
        />
      </View>
    </ScreenContainer>
  );
}
