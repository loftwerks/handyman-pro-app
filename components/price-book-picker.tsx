/**
 * Phase 6 — Price-book picker for the estimate builder.
 *
 * LIVE PRICES: the list is fetched from `priceBook.list` when the picker
 * opens and refetched on every open, so a price-book change is reflected
 * in the next quote added — the picker never caches prices locally and
 * never reads templates. Tapping an item adds a line at its CURRENT
 * unit price; the line keeps the price-book item id, and the server
 * re-prices referenced lines from the current price book on save
 * (strict), so the quote is priced from the book even if the price
 * changed between picking and saving.
 */
import { useState } from "react";
import { View, Text, TextInput, Pressable, ActivityIndicator } from "react-native";

import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { formatMoney, isNotImplementedError, type PriceBookItem } from "@/lib/phase6";

export function PriceBookPicker({ onAdd }: { onAdd: (item: PriceBookItem) => void }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "service" | "material">("all");

  // Live fetch on open: `enabled: open` + refetch() on toggle means the
  // picker always shows the price book as it is right now.
  const { data: items, isLoading, isError, error, refetch } = trpc.priceBook.list.useQuery(
    {
      search: search.trim() || undefined,
      type: typeFilter === "all" ? undefined : typeFilter,
      activeOnly: true,
    },
    { enabled: open },
  );

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void refetch();
  };

  const activeItems = (items ?? []).filter((item) => item.active !== false);

  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-4">
      <Pressable
        onPress={toggle}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="flex-row items-center justify-between"
      >
        <View>
          <Text className="text-base font-semibold text-foreground">Add from Price Book</Text>
          <Text className="text-sm text-muted mt-1">Live prices — changes in the price book apply to new quotes</Text>
        </View>
        <IconSymbol name={open ? "chevron.up" : "chevron.down"} size={20} color={colors.muted} />
      </Pressable>

      {open && (
        <View className="mt-4">
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search price book…"
            placeholderTextColor="#9CA3AF"
            className="bg-background border border-border rounded-xl px-4 py-3 text-foreground mb-3"
          />
          <View className="flex-row gap-2 mb-3">
            {(["all", "service", "material"] as const).map((t) => (
              <Pressable
                key={t}
                onPress={() => setTypeFilter(t)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border capitalize ${
                  typeFilter === t ? "bg-primary border-primary" : "bg-background border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${typeFilter === t ? "text-white" : "text-foreground"}`}>
                  {t === "all" ? "All" : t}
                </Text>
              </Pressable>
            ))}
          </View>

          {isLoading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : isError ? (
            <Text className="text-sm text-muted">
              {isNotImplementedError(error)
                ? "Price book is not available yet — the price-book API is still being built."
                : `Could not load the price book: ${error?.message ?? "unknown error"}`}
            </Text>
          ) : activeItems.length === 0 ? (
            <Text className="text-sm text-muted">
              No price-book items match. Add items under More → Price Book.
            </Text>
          ) : (
            activeItems.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => onAdd(item)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center justify-between py-3 border-b border-border"
              >
                <View className="flex-1 mr-3">
                  <Text className="text-base font-medium text-foreground">{item.name}</Text>
                  <Text className="text-sm text-muted mt-1">
                    {item.type === "service" ? "Service" : "Material"}
                    {item.category ? ` · ${item.category}` : ""}
                    {item.unit ? ` · per ${item.unit}` : ""}
                  </Text>
                </View>
                <Text className="text-base font-semibold text-foreground">{formatMoney(item.unitPrice)}</Text>
              </Pressable>
            ))
          )}
        </View>
      )}
    </View>
  );
}
