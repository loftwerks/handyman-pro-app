/**
 * Staff lead pipeline (Phase 5) — route `/leads`.
 *
 * Leads arrive from the public booking page and the portal request
 * form; staff work them here. List filters by status
 * (new / contacted / quoted / won / lost); tap a lead for its detail
 * screen, where it can be converted into a client + job.
 */
import { FlatList, Text, View, Pressable, TextInput, RefreshControl, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  BOOKING_TIME_WINDOWS,
  DATE_INPUT_RE,
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  formatShortDate,
  serviceCategoryName,
  type LeadStatus,
} from "@/lib/phase5";

function StatusPill({ status }: { status: LeadStatus }) {
  const colors = useColors();
  const statusColors: Record<LeadStatus, string> = {
    new: colors.warning,
    contacted: colors.primary,
    quoted: colors.primary,
    bid: colors.primary,
    contract: colors.primary,
    won: colors.success,
    completed: colors.success,
    lost: colors.error,
  };
  const color = statusColors[status] || colors.muted;
  return (
    <View style={{ backgroundColor: color + "20" }} className="px-3 py-1 rounded-full">
      <Text style={{ color }} className="text-xs font-medium capitalize">
        {LEAD_STATUS_LABELS[status] ?? status}
      </Text>
    </View>
  );
}

export default function LeadsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "all">("all");
  const [refreshing, setRefreshing] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [serviceCategoryId, setServiceCategoryId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [preferredDate, setPreferredDate] = useState("");
  const [preferredTimeWindow, setPreferredTimeWindow] = useState<string>("Any time");

  const { data: leads, isLoading, refetch } = trpc.leads.list.useQuery({
    status: statusFilter === "all" ? undefined : statusFilter,
  });
  // Lead rows carry only serviceCategoryId; resolve names for display.
  const { data: categories } = trpc.categories.list.useQuery();

  const createMutation = trpc.leads.create.useMutation({
    onSuccess: () => {
      setShowAddForm(false);
      setName("");
      setEmail("");
      setPhone("");
      setServiceCategoryId(null);
      setMessage("");
      setPreferredDate("");
      setPreferredTimeWindow("Any time");
      void utils.leads.list.invalidate();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to add lead"),
  });

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const handleAddLead = () => {
    if (!name.trim()) {
      Alert.alert("Missing name", "A lead needs at least a name.");
      return;
    }
    if (email.trim() && !email.includes("@")) {
      Alert.alert("Invalid email", "Please enter a valid email address.");
      return;
    }
    if (preferredDate.trim() && !DATE_INPUT_RE.test(preferredDate.trim())) {
      Alert.alert("Invalid date", "Preferred date must be YYYY-MM-DD, e.g. 2026-12-05.");
      return;
    }
    createMutation.mutate({
      name: name.trim(),
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
      serviceCategoryId: serviceCategoryId ?? undefined,
      message: message.trim() || undefined,
      preferredDate: preferredDate.trim() || undefined,
      preferredTimeWindow,
    });
  };

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      {/* Header */}
      <View className="px-4 pt-4 pb-2">
        <View className="flex-row items-center justify-between mb-4">
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="w-10 h-10 items-center justify-center"
          >
            <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
          </Pressable>
          <Text className="text-xl font-bold text-foreground">Lead Pipeline</Text>
          <Pressable
            onPress={() => setShowAddForm((v) => !v)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary w-10 h-10 rounded-full items-center justify-center"
          >
            <IconSymbol name="plus" size={24} color="#FFFFFF" />
          </Pressable>
        </View>

        {/* Status filter */}
        <View className="flex-row flex-wrap">
          {(["all", ...LEAD_STATUSES] as const).map((status) => {
            const selected = statusFilter === status;
            const label = status === "all" ? "All" : LEAD_STATUS_LABELS[status];
            return (
              <Pressable
                key={status}
                onPress={() => setStatusFilter(status)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Phase 9: instant-quote submissions arrive as leads (source
            instant_quote) — review them in the Instant Quotes screen. */}
        <Pressable
          onPress={() => router.push("/instant-quotes" as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-2 mb-1"
        >
          <Text className="text-sm text-primary font-medium">
            Review instant quotes → (public submissions awaiting staff review)
          </Text>
        </Pressable>

        {/* Manual add-lead form */}
        {showAddForm && (
          <View className="bg-surface border border-border rounded-xl p-4 mt-2">
            <Text className="text-base font-semibold text-foreground mb-3">Add a lead</Text>
            {(
              [
                ["Name *", name, setName, "Full name", "default"],
                ["Email", email, setEmail, "you@example.com", "email-address"],
                ["Phone", phone, setPhone, "(555) 123-4567", "phone-pad"],
              ] as const
            ).map(([label, value, onChange, placeholder, keyboardType]) => (
              <View key={label} className="mb-3">
                <Text className="text-sm font-medium text-foreground mb-1.5">{label}</Text>
                <TextInput
                  className="bg-background border border-border rounded-xl px-3 py-2.5 text-base text-foreground"
                  value={value}
                  onChangeText={onChange}
                  placeholder={placeholder}
                  placeholderTextColor={colors.muted}
                  keyboardType={keyboardType as "default" | "email-address" | "phone-pad"}
                />
              </View>
            ))}
            <Text className="text-sm font-medium text-foreground mb-1.5">Service</Text>
            <View className="flex-row flex-wrap mb-3">
              {(categories ?? []).filter((c) => c.isActive !== false).map((category) => {
                const selected = serviceCategoryId === category.id;
                return (
                  <Pressable
                    key={category.id}
                    onPress={() => setServiceCategoryId(selected ? null : category.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-background border-border"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {category.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View className="mb-3">
              <Text className="text-sm font-medium text-foreground mb-1.5">Preferred date</Text>
              <TextInput
                className="bg-background border border-border rounded-xl px-3 py-2.5 text-base text-foreground"
                value={preferredDate}
                onChangeText={setPreferredDate}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={colors.muted}
              />
            </View>
            <Text className="text-sm font-medium text-foreground mb-1.5">Preferred time</Text>
            <View className="flex-row flex-wrap mb-3">
              {BOOKING_TIME_WINDOWS.map((window) => {
                const selected = preferredTimeWindow === window;
                return (
                  <Pressable
                    key={window}
                    onPress={() => setPreferredTimeWindow(window)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-background border-border"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {window}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View className="mb-3">
              <Text className="text-sm font-medium text-foreground mb-1.5">Message</Text>
              <TextInput
                className="bg-background border border-border rounded-xl px-3 py-2.5 text-base text-foreground min-h-[80px]"
                value={message}
                onChangeText={setMessage}
                placeholder="What does the lead need?"
                placeholderTextColor={colors.muted}
                multiline
                textAlignVertical="top"
              />
            </View>
            <Pressable
              onPress={handleAddLead}
              disabled={createMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center"
            >
              {createMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Add Lead</Text>
              )}
            </Pressable>
          </View>
        )}
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={leads ?? []}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push(`/leads/${item.id}` as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
            >
              <View className="flex-row items-center justify-between">
                <View className="flex-1 mr-3">
                  <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text className="text-sm text-muted mt-1" numberOfLines={1}>
                    {[serviceCategoryName(categories, item.serviceCategoryId), item.email, item.phone]
                      .filter(Boolean)
                      .join(" · ") || "No details"}
                  </Text>
                  <Text className="text-sm text-muted mt-1">
                    {formatShortDate(item.createdAt)}
                    {item.preferredDate ? ` · prefers ${formatShortDate(item.preferredDate)}` : ""}
                  </Text>
                </View>
                <StatusPill status={item.status} />
              </View>
            </Pressable>
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="person.badge.plus" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">
                {statusFilter === "all" ? "No leads yet" : `No ${LEAD_STATUS_LABELS[statusFilter]} leads`}
              </Text>
              <Text className="text-sm text-muted mt-2 px-8 text-center">
                Leads arrive from the public booking page and portal requests.
              </Text>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
