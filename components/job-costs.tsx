/**
 * Phase 6 — Job costing section for the job/request detail screen.
 *
 * Labour is DERIVED, never stored: `jobCosts.margin` prices the Phase 3
 * time entries per technician (technician hourlyRate, else the business
 * defaultLabourRate; minutes with no rate anywhere are reported as
 * unratedMinutes at $0). Materials and other costs are `jobCosts` entries
 * added here (`add` rejects kind "labour" for the same reason). The
 * margin summary compares the invoiced total (non-cancelled invoices
 * linked to the job) against total cost.
 */
import { useState } from "react";
import { View, Text, TextInput, Pressable, ActivityIndicator, Alert } from "react-native";

import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatMoney, toNumber, entryTotal } from "@/lib/phase6";

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function JobCosts({ jobId }: { jobId: number }) {
  const colors = useColors();
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitCost, setUnitCost] = useState("");
  const [kind, setKind] = useState<"material" | "other">("material");

  const {
    data: margin,
    isLoading: marginLoading,
    isError: marginError,
    error: marginErrorObj,
    refetch: refetchMargin,
  } = trpc.jobCosts.margin.useQuery({ jobId });

  const {
    data: entries,
    isLoading: entriesLoading,
    refetch: refetchEntries,
  } = trpc.jobCosts.list.useQuery({ jobId });

  const refetchAll = () => {
    void refetchMargin();
    void refetchEntries();
  };

  const addMutation = trpc.jobCosts.add.useMutation({
    onSuccess: () => {
      setDescription("");
      setQuantity("1");
      setUnitCost("");
      refetchAll();
    },
    onError: (err) => Alert.alert("Error", err.message || "Failed to add cost"),
  });

  const removeMutation = trpc.jobCosts.remove.useMutation({
    onSuccess: () => refetchAll(),
    onError: (err) => Alert.alert("Error", err.message || "Failed to delete cost"),
  });

  const isLoading = marginLoading || entriesLoading;
  const allEntries = entries ?? [];
  const materialEntries = allEntries.filter((e) => e.kind === "material");
  const otherEntries = allEntries.filter((e) => e.kind === "other");

  const handleAdd = () => {
    if (!description.trim()) {
      Alert.alert("Check the form", "Enter a description for the cost.");
      return;
    }
    const qty = parseFloat(quantity) || 0;
    const cost = parseFloat(unitCost);
    if (qty <= 0) {
      Alert.alert("Check the form", "Quantity must be greater than 0.");
      return;
    }
    if (Number.isNaN(cost) || cost < 0) {
      Alert.alert("Check the form", "Enter a unit cost of 0 or more.");
      return;
    }
    addMutation.mutate({ jobId, description: description.trim(), quantity: qty, unitCost: cost, kind });
  };

  const marginPercent = margin?.grossMarginPercent ?? null;

  return (
    <View className="px-4 py-4 border-b border-border">
      <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Costs &amp; Margin</Text>

      {isLoading ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : marginError ? (
        <Text className="text-sm text-muted mb-3">
          Could not load job costs: {marginErrorObj?.message ?? "unknown error"}
        </Text>
      ) : margin ? (
        <>
          {/* Labour — minutes and cost derived from Phase 3 time entries. */}
          <View className="bg-surface rounded-xl p-4 border border-border mb-3">
            <View className="flex-row justify-between py-1">
              <Text className="text-muted">Labour time</Text>
              <Text className="text-foreground font-medium">{formatMinutes(margin.labourMinutes)}</Text>
            </View>
            <View className="flex-row justify-between py-1">
              <Text className="text-muted">Labour cost</Text>
              <Text className="text-foreground font-medium">{formatMoney(margin.labourCost)}</Text>
            </View>
            {margin.labourByTechnician.map((row) => (
              <View key={String(row.technicianId)} className="flex-row justify-between py-1 pl-3">
                <Text className="text-muted">
                  {row.technicianName ?? "Unassigned"} · {formatMinutes(row.minutes)} @{" "}
                  {formatMoney(row.rate)}/hr
                </Text>
                <Text className="text-foreground">{formatMoney(row.cost)}</Text>
              </View>
            ))}
            {margin.unratedMinutes > 0 && (
              <Text className="text-xs mt-1" style={{ color: colors.warning }}>
                {formatMinutes(margin.unratedMinutes)} worked with no labour rate set (technician rate and
                business default both missing) — costed at $0. Set a rate in Settings to price them.
              </Text>
            )}
            <View className="flex-row justify-between py-1">
              <Text className="text-muted">Materials</Text>
              <Text className="text-foreground font-medium">{formatMoney(margin.materialsCost)}</Text>
            </View>
            <View className="flex-row justify-between py-1">
              <Text className="text-muted">Other costs</Text>
              <Text className="text-foreground font-medium">{formatMoney(margin.otherCost)}</Text>
            </View>
          </View>

          {/* Margin summary */}
          <View className="bg-surface rounded-xl p-4 border border-border mb-3">
            <View className="flex-row justify-between py-1">
              <Text className="text-muted">Invoiced total ({margin.invoiceCount} invoice{margin.invoiceCount === 1 ? "" : "s"})</Text>
              <Text className="text-foreground font-medium">{formatMoney(margin.invoicedTotal)}</Text>
            </View>
            <View className="flex-row justify-between py-1">
              <Text className="text-muted">Total cost</Text>
              <Text className="text-foreground font-medium">{formatMoney(margin.totalCost)}</Text>
            </View>
            <View className="flex-row justify-between py-1 border-t border-border mt-1 pt-2">
              <Text className="text-foreground font-semibold">Gross margin</Text>
              <Text
                className="font-bold text-lg"
                style={{ color: toNumber(margin.grossMargin) >= 0 ? colors.success : colors.error }}
              >
                {formatMoney(margin.grossMargin)}
                {marginPercent !== null ? ` (${marginPercent.toFixed(1)}%)` : ""}
              </Text>
            </View>
            <Text className="text-xs text-muted mt-2">
              Gross margin = invoiced total − total cost. No invoice yet means margin is shown against $0 invoiced.
            </Text>
          </View>
        </>
      ) : null}

      {/* Cost entries */}
      {allEntries.length > 0 ? (
        <View className="mb-3">
          {[...materialEntries, ...otherEntries].map((entry) => (
            <View
              key={entry.id}
              className="flex-row items-center justify-between bg-surface rounded-xl p-3 border border-border mb-2"
            >
              <View className="flex-1 mr-3">
                <Text className="text-base font-medium text-foreground">{entry.description}</Text>
                <Text className="text-sm text-muted mt-1">
                  {entry.kind === "material" ? "Material" : "Other"} · {toNumber(entry.quantity)} ×{" "}
                  {formatMoney(entry.unitCost)}
                </Text>
              </View>
              <Text className="text-base font-semibold text-foreground mr-2">
                {formatMoney(entryTotal(entry))}
              </Text>
              <Pressable
                onPress={() => removeMutation.mutate({ id: entry.id })}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-8 h-8 items-center justify-center"
              >
                <IconSymbol name="trash.fill" size={18} color={colors.error} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : (
        !isLoading && (
          <Text className="text-sm text-muted mb-3">No material or other costs recorded for this job yet.</Text>
        )
      )}

      {/* Add cost form */}
      <View className="bg-surface rounded-xl p-4 border border-border">
        <Text className="text-base font-semibold text-foreground mb-3">Add a Cost</Text>
        <View className="flex-row gap-2 mb-3">
          {(["material", "other"] as const).map((k) => (
            <Pressable
              key={k}
              onPress={() => setKind(k)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`flex-1 px-4 py-3 rounded-xl border items-center capitalize ${
                kind === k ? "bg-primary border-primary" : "bg-background border-border"
              }`}
            >
              <Text className={`font-medium capitalize ${kind === k ? "text-white" : "text-foreground"}`}>
                {k}
              </Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={description}
          onChangeText={setDescription}
          placeholder="Description (e.g. Copper pipe, 10 ft)"
          placeholderTextColor="#9CA3AF"
          className="bg-background border border-border rounded-xl px-4 py-3 text-foreground mb-2"
        />
        <View className="flex-row gap-2 mb-3">
          <View className="flex-1">
            <Text className="text-xs text-muted mb-1">Qty</Text>
            <TextInput
              value={quantity}
              onChangeText={setQuantity}
              keyboardType="decimal-pad"
              placeholderTextColor="#9CA3AF"
              className="bg-background border border-border rounded-xl px-4 py-3 text-foreground"
            />
          </View>
          <View className="flex-1">
            <Text className="text-xs text-muted mb-1">Unit cost ($)</Text>
            <TextInput
              value={unitCost}
              onChangeText={setUnitCost}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor="#9CA3AF"
              className="bg-background border border-border rounded-xl px-4 py-3 text-foreground"
            />
          </View>
        </View>
        <Pressable
          onPress={handleAdd}
          disabled={addMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed || addMutation.isPending ? 0.7 : 1 }]}
          className="bg-primary rounded-xl py-3 items-center"
        >
          {addMutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Add Cost</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
