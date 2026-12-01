/**
 * Bid takeoff (Phase 10B) — route `/bid-board/[id]/takeoff`.
 *
 * Takeoff list + editor: quantity/unit/label, link to a Phase 6
 * price-book item (picker from priceBook.list, snapshot price shown),
 * line totals, and "Add to estimate" (pick an existing DRAFT estimate
 * — the server refuses non-draft estimates; unpriced takeoffs add as
 * $0 lines with the reason shown, never an invented price).
 *
 * HONESTY: lineTotal null = unpriced; "0.00" = an explicit $0 line
 * (owner-supplied item). Linking re-snapshots the CURRENT book price;
 * unlinking clears price + total.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  BID_TAKEOFF_UNITS,
  takeoffUnitLabel,
  takeoffPricing,
  takeoffPricingLabel,
  formatTakeoffTotal,
  formatTakeoffUnitPrice,
  takeoffPricedTotal,
  formatMoney2,
  validateTakeoffForm,
  useBidTakeoffs,
  useCreateBidTakeoff,
  useUpdateBidTakeoff,
  useDeleteBidTakeoff,
  useLinkTakeoffToPriceBook,
  useUnlinkTakeoffFromPriceBook,
  useApplyTakeoffToEstimate,
  type BidTakeoff,
  type BidTakeoffUnit,
} from "@/lib/phase10b";

export default function BidTakeoffScreen() {
  const router = useRouter();
  const colors = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const oppId = id ? parseInt(id, 10) : null;
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { takeoffs, isLoading, refetch } = useBidTakeoffs(oppId);
  const { data: priceBookItems } = trpc.priceBook.list.useQuery({ activeOnly: true });
  const { data: draftEstimates } = trpc.estimates.list.useQuery({ status: "draft" });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [applyTakeoffId, setApplyTakeoffId] = useState<number | null>(null);
  const [applyEstimateId, setApplyEstimateId] = useState<number | null>(null);

  // New-takeoff form.
  const [newLabel, setNewLabel] = useState("");
  const [newQuantity, setNewQuantity] = useState("");
  const [newUnit, setNewUnit] = useState<BidTakeoffUnit>("ea");
  const [newUnitPrice, setNewUnitPrice] = useState("");
  const [newPriceBookItemId, setNewPriceBookItemId] = useState<number | null>(null);

  // Inline edit state (per expanded row).
  const [editQuantity, setEditQuantity] = useState("");
  const [editUnitPrice, setEditUnitPrice] = useState("");

  const createMutation = useCreateBidTakeoff();
  const updateMutation = useUpdateBidTakeoff();
  const deleteMutation = useDeleteBidTakeoff();
  const linkMutation = useLinkTakeoffToPriceBook();
  const unlinkMutation = useUnlinkTakeoffFromPriceBook();
  const applyMutation = useApplyTakeoffToEstimate();

  const invalidate = () => {
    void refetch();
    void utils.bidTakeoffs.list.invalidate();
  };

  const handleCreate = () => {
    if (oppId === null) return;
    const errors = validateTakeoffForm({
      label: newLabel,
      quantityText: newQuantity,
      unit: newUnit,
      unitPriceText: newPriceBookItemId !== null ? "" : newUnitPrice,
    });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    setError(null);
    createMutation.mutate(
      {
        opportunityId: oppId,
        label: newLabel.trim(),
        quantity: parseFloat(newQuantity),
        unit: newUnit,
        ...(newPriceBookItemId !== null
          ? { priceBookItemId: newPriceBookItemId }
          : newUnitPrice.trim()
            ? { unitPrice: parseFloat(newUnitPrice) }
            : {}),
      },
      {
        onSuccess: () => {
          setNotice("Takeoff added.");
          setNewLabel("");
          setNewQuantity("");
          setNewUnitPrice("");
          setNewPriceBookItemId(null);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the takeoff."),
      },
    );
  };

  const openRow = (row: BidTakeoff) => {
    if (expandedId === row.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(row.id);
    setEditQuantity(String(Number(row.quantity)));
    setEditUnitPrice(row.unitPrice !== null ? String(Number(row.unitPrice)) : "");
    setApplyTakeoffId(null);
  };

  const handleSaveEdit = (row: BidTakeoff) => {
    const quantity = parseFloat(editQuantity);
    if (Number.isNaN(quantity) || quantity <= 0) {
      setError("Quantity must be a number greater than 0.");
      return;
    }
    const price = editUnitPrice.trim() === "" ? null : parseFloat(editUnitPrice);
    if (price !== null && (Number.isNaN(price) || price < 0)) {
      setError("Unit price must be $0 or more.");
      return;
    }
    setError(null);
    updateMutation.mutate(
      {
        id: row.id,
        quantity,
        ...(row.priceBookItemId === null
          ? { unitPrice: price }
          : {}),
      },
      {
        onSuccess: () => {
          setNotice("Takeoff updated.");
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not update the takeoff."),
      },
    );
  };

  const handleLink = (row: BidTakeoff, priceBookItemId: number) => {
    linkMutation.mutate(
      { id: row.id, priceBookItemId },
      {
        onSuccess: (updated) => {
          if (!updated) {
            setError("Link saved but the takeoff could not be reloaded — try again.");
            invalidate();
            return;
          }
          setNotice(
            `Linked — snapshot price ${formatTakeoffUnitPrice(updated.unitPrice)} (current book price at link time).`,
          );
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not link the price-book item."),
      },
    );
  };

  const handleApply = (row: BidTakeoff) => {
    if (applyEstimateId === null) {
      setError("Pick a draft estimate first.");
      return;
    }
    setError(null);
    applyMutation.mutate(
      { id: row.id, estimateId: applyEstimateId },
      {
        onSuccess: (result) => {
          setNotice(
            result.priceNote ??
              `Added to estimate. New total: ${formatMoney2(result.estimate ? Number(result.estimate.total) : null)}.`,
          );
          setApplyTakeoffId(null);
          void utils.estimates.list.invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the takeoff to the estimate."),
      },
    );
  };

  const pricedTotal = takeoffPricedTotal(takeoffs);
  const busy = createMutation.isPending || updateMutation.isPending || linkMutation.isPending;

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
        <Text className="text-lg font-semibold text-foreground">Takeoff</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Priced total (unpriced lines excluded — never guessed)</Text>
          <Text className="text-xl font-bold text-foreground mt-1">{formatMoney2(pricedTotal)}</Text>
          <Text className="text-sm text-muted mt-1">
            {takeoffs.length} line(s) · {takeoffs.filter((t) => t.lineTotal === null).length} unpriced
          </Text>
        </View>

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : takeoffs.length === 0 ? (
          <Text className="text-sm text-muted mb-4">
            No takeoff lines yet. Confirm candidates from a document, or add a line below.
          </Text>
        ) : (
          takeoffs.map((row) => {
            const pricing = takeoffPricing(row.unitPrice, row.lineTotal);
            const expanded = expandedId === row.id;
            const linkedItem = row.priceBookItemId
              ? (priceBookItems ?? []).find((p) => p.id === row.priceBookItemId)
              : undefined;
            return (
              <View key={row.id} className="bg-surface rounded-xl p-4 border border-border mb-3">
                <Pressable onPress={() => openRow(row)} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-semibold text-foreground flex-1 mr-2">{row.label}</Text>
                    <Text className="text-base font-bold text-foreground">{formatTakeoffTotal(row.lineTotal)}</Text>
                  </View>
                  <Text className="text-sm text-muted mt-1">
                    {Number(row.quantity)} {takeoffUnitLabel(row.unit)} · unit{" "}
                    {formatTakeoffUnitPrice(row.unitPrice)}
                    {linkedItem ? ` · linked: ${linkedItem.name}` : ""}
                  </Text>
                  <Text
                    className="text-sm mt-1"
                    style={{ color: pricing === "unpriced" ? colors.warning : colors.muted }}
                  >
                    {takeoffPricingLabel(pricing)}
                  </Text>
                  {row.notes ? <Text className="text-sm text-muted mt-1">{row.notes}</Text> : null}
                </Pressable>

                {expanded ? (
                  <View className="mt-3 border-t border-border pt-3">
                    <Text className="text-sm font-medium text-foreground mb-2">Quantity</Text>
                    <TextInput
                      className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
                      value={editQuantity}
                      onChangeText={setEditQuantity}
                      keyboardType="decimal-pad"
                      placeholderTextColor={colors.muted}
                    />
                    {row.priceBookItemId === null ? (
                      <>
                        <Text className="text-sm font-medium text-foreground mb-2">
                          Unit price ($ — blank = unpriced, 0 = owner-supplied $0 line)
                        </Text>
                        <TextInput
                          className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
                          value={editUnitPrice}
                          onChangeText={setEditUnitPrice}
                          keyboardType="decimal-pad"
                          placeholder="—"
                          placeholderTextColor={colors.muted}
                        />
                      </>
                    ) : (
                      <Text className="text-sm text-muted mb-3">
                        Price is linked to the price book ({linkedItem?.name ?? `#${row.priceBookItemId}`}) — unlink
                        to set a manual price.
                      </Text>
                    )}
                    <View className="flex-row flex-wrap gap-2 mb-3">
                      <Pressable
                        onPress={() => handleSaveEdit(row)}
                        disabled={busy}
                        style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
                        className="bg-primary px-3 py-2 rounded-full"
                      >
                        <Text className="text-white text-sm font-semibold">Save</Text>
                      </Pressable>
                      {row.priceBookItemId !== null ? (
                        <Pressable
                          onPress={() =>
                            unlinkMutation.mutate(
                              { id: row.id },
                              {
                                onSuccess: () => {
                                  setNotice("Unlinked — the line is now unpriced.");
                                  invalidate();
                                },
                                onError: (err) => setError(err.message || "Could not unlink."),
                              },
                            )
                          }
                          disabled={busy}
                          style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
                          className="bg-surface px-3 py-2 rounded-full border border-border"
                        >
                          <Text className="text-foreground text-sm font-semibold">Unlink price book</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        onPress={() =>
                          deleteMutation.mutate(
                            { id: row.id },
                            {
                              onSuccess: () => {
                                setNotice("Takeoff deleted.");
                                setExpandedId(null);
                                invalidate();
                              },
                              onError: (err) => setError(err.message || "Could not delete the takeoff."),
                            },
                          )
                        }
                        disabled={busy}
                        style={({ pressed }) => [{ opacity: pressed || busy ? 0.7 : 1 }]}
                        className="bg-surface px-3 py-2 rounded-full border border-border"
                      >
                        <Text className="text-sm font-semibold text-error">Delete</Text>
                      </Pressable>
                    </View>

                    <Text className="text-sm font-medium text-foreground mb-2">Link a price-book item</Text>
                    <View className="flex-row flex-wrap">
                      {(priceBookItems ?? []).map((item) => {
                        const selected = row.priceBookItemId === item.id;
                        return (
                          <Pressable
                            key={item.id}
                            onPress={() => handleLink(row, item.id)}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-surface border-border"}`}
                          >
                            <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                              {item.name} (${Number(item.unitPrice).toFixed(2)})
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {isAdmin ? (
                      <View className="mt-3">
                        <Pressable
                          onPress={() => setApplyTakeoffId(applyTakeoffId === row.id ? null : row.id)}
                          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                          className="bg-surface px-3 py-2 rounded-full border border-border self-start"
                        >
                          <Text className="text-foreground text-sm font-semibold">Add to estimate…</Text>
                        </Pressable>
                        {applyTakeoffId === row.id ? (
                          <View className="mt-3">
                            <Text className="text-sm text-muted mb-2">
                              Draft estimates only. {pricing === "unpriced" ? "This line is unpriced — it will be added at $0 with a note, never an invented price." : ""}
                            </Text>
                            {(draftEstimates ?? []).length === 0 ? (
                              <Text className="text-sm text-muted">No draft estimates. Create one from Estimates first.</Text>
                            ) : (
                              (draftEstimates ?? []).map((est) => {
                                const selected = applyEstimateId === est.id;
                                return (
                                  <Pressable
                                    key={est.id}
                                    onPress={() => setApplyEstimateId(est.id)}
                                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                                    className={`px-3 py-2 rounded-xl border mb-2 ${selected ? "bg-primary/10 border-primary" : "bg-background border-border"}`}
                                  >
                                    <Text className="text-sm font-medium text-foreground">
                                      {est.estimateNumber} — {est.title}
                                    </Text>
                                    <Text className="text-xs text-muted">
                                      {est.status} · total {formatMoney2(Number(est.total))}
                                    </Text>
                                  </Pressable>
                                );
                              })
                            )}
                            <Pressable
                              onPress={() => handleApply(row)}
                              disabled={applyMutation.isPending || applyEstimateId === null}
                              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                              className="bg-primary py-3 rounded-xl items-center mt-1"
                            >
                              {applyMutation.isPending ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : (
                                <Text className="text-white font-semibold">Add to selected estimate</Text>
                              )}
                            </Pressable>
                          </View>
                        ) : null}
                      </View>
                    ) : (
                      <Text className="text-sm text-muted mt-3">Adding to an estimate needs an owner/admin.</Text>
                    )}
                  </View>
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

        {/* New takeoff */}
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base font-semibold text-foreground mb-3">Add a takeoff line</Text>
          <Text className="text-sm font-medium text-foreground mb-2">Label *</Text>
          <TextInput
            className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
            value={newLabel}
            onChangeText={setNewLabel}
            placeholder="e.g. Paint + primer"
            placeholderTextColor={colors.muted}
          />
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Text className="text-sm font-medium text-foreground mb-2">Quantity *</Text>
              <TextInput
                className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
                value={newQuantity}
                onChangeText={setNewQuantity}
                keyboardType="decimal-pad"
                placeholder="e.g. 1200"
                placeholderTextColor={colors.muted}
              />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-medium text-foreground mb-2">Unit *</Text>
              <View className="flex-row flex-wrap">
                {BID_TAKEOFF_UNITS.map((u) => {
                  const selected = newUnit === u;
                  return (
                    <Pressable
                      key={u}
                      onPress={() => setNewUnit(u)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className={`px-2 py-1.5 rounded-full border mr-1 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                    >
                      <Text className={`text-xs ${selected ? "text-white" : "text-foreground"}`}>{u}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
          <Text className="text-sm font-medium text-foreground mb-2">Price-book item (optional — snapshots the book price)</Text>
          <View className="flex-row flex-wrap mb-3">
            <Pressable
              onPress={() => setNewPriceBookItemId(null)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${newPriceBookItemId === null ? "bg-primary border-primary" : "bg-background border-border"}`}
            >
              <Text className={`text-sm ${newPriceBookItemId === null ? "text-white" : "text-foreground"}`}>None</Text>
            </Pressable>
            {(priceBookItems ?? []).map((item) => {
              const selected = newPriceBookItemId === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setNewPriceBookItemId(item.id)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                >
                  <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                    {item.name} (${Number(item.unitPrice).toFixed(2)})
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {newPriceBookItemId === null ? (
            <>
              <Text className="text-sm font-medium text-foreground mb-2">Manual unit price ($ — blank = unpriced)</Text>
              <TextInput
                className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
                value={newUnitPrice}
                onChangeText={setNewUnitPrice}
                keyboardType="decimal-pad"
                placeholder="e.g. 0 for an owner-supplied item"
                placeholderTextColor={colors.muted}
              />
            </>
          ) : null}
          <Pressable
            onPress={handleCreate}
            disabled={createMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-3 rounded-xl items-center"
          >
            {createMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Add takeoff line</Text>
            )}
          </Pressable>
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
