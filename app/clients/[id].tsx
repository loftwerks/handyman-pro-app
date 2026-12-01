/**
 * Staff client record — 360 view (Phase 5 rebuild).
 *
 * One `clients.detail` call returns everything: client + properties +
 * tags + notes + jobs + estimates + invoices + payments + communications
 * + reviews. No other client read is needed on this screen.
 *
 * Editing on this screen: segment, tags (add/remove/create), properties
 * (add/edit/mark primary/delete), notes (add). Contact details themselves
 * still edit via the existing client edit flow; delete stays here.
 *
 * Single-row results are null, never undefined (Phase 3 lesson): a
 * missing client renders "Client not found", never a TanStack crash.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert, Linking } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  CLIENT_SEGMENTS,
  formatMoney,
  formatShortDate,
  segmentLabel,
  type ClientProperty,
} from "@/lib/phase5";
import { CommunicationStatusPill } from "@/components/integration-status-badge";
import {
  callClassificationLabel,
  formatCallDate,
  formatCallDuration,
  useCallsForClient,
} from "@/lib/phase10c";
import { useDraftReviewResponse } from "@/lib/phase10d";

function Section({ title, actionLabel, onAction, children }: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View className="px-4 py-4 border-b border-border">
      <View className="flex-row items-center justify-between mb-3">
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide">{title}</Text>
        {actionLabel && onAction && (
          <Pressable onPress={onAction} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
            <Text className="text-sm text-primary font-medium">{actionLabel}</Text>
          </Pressable>
        )}
      </View>
      {children}
    </View>
  );
}

function EmptyRow({ text }: { text: string }) {
  const colors = useColors();
  return (
    <View className="py-6 items-center">
      <Text className="text-base text-muted">{text}</Text>
    </View>
  );
}

function StatusPill({ status }: { status: string }) {
  const colors = useColors();
  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
    draft: colors.muted,
    sent: colors.primary,
    viewed: colors.primary,
    approved: colors.success,
    declined: colors.error,
    expired: colors.muted,
    paid: colors.success,
    overdue: colors.error,
    pending: colors.warning,
    failed: colors.error,
    refunded: colors.muted,
  };
  const color = statusColors[status] || colors.muted;
  return (
    <View style={{ backgroundColor: color + "20" }} className="px-3 py-1 rounded-full">
      <Text style={{ color }} className="text-xs font-medium capitalize">
        {status.replace(/_/g, " ")}
      </Text>
    </View>
  );
}

function RowLink({ title, subtitle, status, onPress }: {
  title: string;
  subtitle?: string;
  status?: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="flex-row items-center py-3 border-b border-border"
    >
      <View className="flex-1">
        <Text className="text-base text-foreground" numberOfLines={1}>{title}</Text>
        {subtitle ? <Text className="text-sm text-muted mt-1">{subtitle}</Text> : null}
      </View>
      {status ? <StatusPill status={status} /> : null}
      <IconSymbol name="chevron.right" size={20} color={colors.muted} />
    </Pressable>
  );
}

interface PropertyFormState {
  label: string;
  address: string;
  city: string;
  state: string;
  zipCode: string;
  propertyType: string;
  isPrimary: boolean;
}

const EMPTY_PROPERTY_FORM: PropertyFormState = {
  label: "",
  address: "",
  city: "",
  state: "",
  zipCode: "",
  propertyType: "",
  isPrimary: false,
};

function propertyToForm(p: ClientProperty): PropertyFormState {
  return {
    label: p.label ?? "",
    address: p.address ?? "",
    city: p.city ?? "",
    state: p.state ?? "",
    zipCode: p.zipCode ?? "",
    propertyType: p.propertyType ?? "",
    isPrimary: p.isPrimary ?? false,
  };
}

export default function ClientDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const clientId = parseInt(id || "0", 10);

  const { data: detail, isLoading } = trpc.clients.detail.useQuery({ id: clientId });
  const { data: allTags } = trpc.clients.tags.useQuery();
  // Phase 10C: the client's phone calls via the dedicated query —
  // clients.detail keeps its 10 sections; this is a small link-only
  // addition, not a restructure.
  const { calls: clientCalls } = useCallsForClient(Number.isNaN(clientId) ? null : clientId);
  // Phase 10D: draft a review reply from a review on this record.
  // reviewResponses.draft is idempotent per review — a second draft
  // returns the existing open row (created:false) instead of a
  // duplicate, and the screen opens that row.
  const [draftReviewResult, setDraftReviewResult] = useState<string | null>(null);
  const draftReviewMutation = useDraftReviewResponse();

  const handleDraftReviewReply = (reviewId: number) => {
    draftReviewMutation.mutate(
      { reviewId },
      {
        onSuccess: (result) => {
          setDraftReviewResult(
            result.created
              ? "Reply draft created."
              : "An open draft already exists for this review — opening it.",
          );
          void utils.reviewResponses.list.invalidate();
          router.push(`/review-responses/${result.response.id}` as never);
        },
        onError: (err) => setDraftReviewResult(err.message || "Could not draft the reply."),
      },
    );
  };

  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [editingPropertyId, setEditingPropertyId] = useState<number | null>(null);
  const [propertyForm, setPropertyForm] = useState<PropertyFormState>(EMPTY_PROPERTY_FORM);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [noteBody, setNoteBody] = useState("");

  const invalidateDetail = () => {
    void utils.clients.detail.invalidate({ id: clientId });
    void utils.clients.list.invalidate();
  };

  const setSegmentMutation = trpc.clients.setSegment.useMutation({
    onSuccess: invalidateDetail,
    onError: (error) => Alert.alert("Error", error.message || "Failed to update segment"),
  });
  const addTagMutation = trpc.clients.addTag.useMutation({
    onSuccess: invalidateDetail,
    onError: (error) => Alert.alert("Error", error.message || "Failed to add tag"),
  });
  const removeTagMutation = trpc.clients.removeTag.useMutation({
    onSuccess: invalidateDetail,
    onError: (error) => Alert.alert("Error", error.message || "Failed to remove tag"),
  });
  const createTagMutation = trpc.clients.createTag.useMutation({
    onSuccess: async (tag) => {
      setNewTagName("");
      // createTag returns the tag row (or null); attach the brand-new
      // tag to this client right away.
      if (tag) await addTagMutation.mutateAsync({ clientId, tagId: tag.id });
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to create tag"),
  });
  const createPropertyMutation = trpc.clients.createProperty.useMutation({
    onSuccess: () => {
      setShowPropertyForm(false);
      setPropertyForm(EMPTY_PROPERTY_FORM);
      invalidateDetail();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to add property"),
  });
  const updatePropertyMutation = trpc.clients.updateProperty.useMutation({
    onSuccess: () => {
      setShowPropertyForm(false);
      setEditingPropertyId(null);
      setPropertyForm(EMPTY_PROPERTY_FORM);
      invalidateDetail();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to update property"),
  });
  const deletePropertyMutation = trpc.clients.deleteProperty.useMutation({
    onSuccess: invalidateDetail,
    onError: (error) => Alert.alert("Error", error.message || "Failed to delete property"),
  });
  const addNoteMutation = trpc.clients.addNote.useMutation({
    onSuccess: () => {
      setNoteBody("");
      invalidateDetail();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to add note"),
  });
  const deleteMutation = trpc.clients.delete.useMutation({
    onSuccess: () => {
      void utils.clients.list.invalidate();
      router.back();
    },
    onError: (error) => Alert.alert("Error", error.message || "Failed to delete client"),
  });

  const client = detail?.client ?? null;

  const handleCall = () => {
    if (client?.phone) void Linking.openURL(`tel:${client.phone}`);
  };
  const handleEmail = () => {
    if (client?.email) void Linking.openURL(`mailto:${client.email}`);
  };

  const handleDelete = () => {
    Alert.alert(
      "Delete Client",
      "Are you sure you want to delete this client? This action cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => deleteMutation.mutate({ id: clientId }) },
      ],
    );
  };

  const openAddProperty = () => {
    setEditingPropertyId(null);
    setPropertyForm(EMPTY_PROPERTY_FORM);
    setShowPropertyForm(true);
  };
  const openEditProperty = (p: ClientProperty) => {
    setEditingPropertyId(p.id);
    setPropertyForm(propertyToForm(p));
    setShowPropertyForm(true);
  };

  const handleSaveProperty = () => {
    // Address is required server-side; the label is optional (the
    // server defaults it to the address when omitted).
    if (!propertyForm.address.trim()) {
      Alert.alert("Missing address", "A property needs at least a street address.");
      return;
    }
    const input = {
      label: propertyForm.label.trim() || undefined,
      address: propertyForm.address.trim(),
      city: propertyForm.city.trim() || undefined,
      state: propertyForm.state.trim() || undefined,
      zipCode: propertyForm.zipCode.trim() || undefined,
      propertyType: propertyForm.propertyType.trim() || undefined,
      isPrimary: propertyForm.isPrimary,
    };
    if (editingPropertyId !== null) {
      updatePropertyMutation.mutate({ id: editingPropertyId, ...input });
    } else {
      createPropertyMutation.mutate({ clientId, ...input });
    }
  };

  const handleDeleteProperty = (p: ClientProperty) => {
    Alert.alert("Delete Property", `Remove ${p.address}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => deletePropertyMutation.mutate({ id: p.id }),
      },
    ]);
  };

  const handleAddNote = () => {
    if (!noteBody.trim()) return;
    addNoteMutation.mutate({ clientId, body: noteBody.trim() });
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!detail || !client) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Client not found</Text>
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

  const fullAddress = [client.address, client.city, client.state, client.zipCode]
    .filter(Boolean)
    .join(", ");
  const assignedTagIds = new Set(detail.tags.map((t) => t.id));
  const unassignedTags = (allTags ?? []).filter((t) => !assignedTagIds.has(t.id));
  const sortedNotes = [...detail.notes].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Client Details</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Client Header */}
        <View className="items-center py-6 border-b border-border px-4">
          <View className="w-20 h-20 rounded-full bg-primary/10 items-center justify-center mb-3">
            <Text className="text-3xl font-bold text-primary">
              {client.name.charAt(0).toUpperCase()}
            </Text>
          </View>
          <Text className="text-xl font-bold text-foreground text-center">{client.name}</Text>
          <View className="flex-row items-center mt-2">
            <Text className="text-sm text-muted">{client.totalJobs} jobs</Text>
            <Text className="text-sm text-muted mx-2">•</Text>
            <Text className="text-sm text-muted">
              {formatMoney(client.totalSpent)} spent
            </Text>
          </View>

          {/* Segment editor */}
          <View className="flex-row flex-wrap justify-center mt-4">
            {CLIENT_SEGMENTS.map((segment) => {
              const selected = client.segment === segment;
              return (
                <Pressable
                  key={segment}
                  onPress={() => setSegmentMutation.mutate({ id: clientId, segment })}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                    selected ? "bg-primary border-primary" : "bg-surface border-border"
                  }`}
                >
                  <Text className={`text-xs font-medium ${selected ? "text-white" : "text-foreground"}`}>
                    {segmentLabel(segment)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Tags */}
          <View className="flex-row flex-wrap justify-center mt-1">
            {detail.tags.map((tag) => (
              <View
                key={tag.id}
                style={{ backgroundColor: (tag.color ?? colors.primary) + "20" }}
                className="flex-row items-center px-3 py-1.5 rounded-full mr-2 mb-2"
              >
                <Text
                  style={{ color: tag.color ?? colors.primary }}
                  className="text-xs font-medium"
                >
                  {tag.name}
                </Text>
                <Pressable
                  onPress={() => removeTagMutation.mutate({ clientId, tagId: tag.id })}
                  hitSlop={8}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="ml-1.5"
                >
                  <IconSymbol name="xmark" size={12} color={tag.color ?? colors.primary} />
                </Pressable>
              </View>
            ))}
            <Pressable
              onPress={() => setShowTagPicker((v) => !v)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="px-3 py-1.5 rounded-full border border-dashed border-border mr-2 mb-2"
            >
              <Text className="text-xs font-medium text-muted">+ Add tag</Text>
            </Pressable>
          </View>

          {/* Tag picker */}
          {showTagPicker && (
            <View className="w-full bg-surface border border-border rounded-xl p-3 mt-2">
              {unassignedTags.length > 0 ? (
                <View className="flex-row flex-wrap">
                  {unassignedTags.map((tag) => (
                    <Pressable
                      key={tag.id}
                      onPress={() => addTagMutation.mutate({ clientId, tagId: tag.id })}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="px-3 py-1.5 rounded-full bg-primary/10 mr-2 mb-2"
                    >
                      <Text className="text-xs font-medium text-primary">{tag.name}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text className="text-sm text-muted mb-2">No other tags yet — create one below.</Text>
              )}
              <View className="flex-row items-center mt-1">
                <TextInput
                  className="flex-1 bg-background border border-border rounded-xl px-3 py-2 text-base text-foreground"
                  value={newTagName}
                  onChangeText={setNewTagName}
                  placeholder="New tag name"
                  placeholderTextColor={colors.muted}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (newTagName.trim()) createTagMutation.mutate({ name: newTagName.trim() });
                  }}
                />
                <Pressable
                  onPress={() => {
                    if (newTagName.trim()) createTagMutation.mutate({ name: newTagName.trim() });
                  }}
                  disabled={createTagMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-primary px-4 py-2.5 rounded-xl ml-2"
                >
                  <Text className="text-white font-semibold text-sm">Create</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Quick Actions */}
          <View className="flex-row mt-4 gap-3">
            {client.phone && (
              <Pressable
                onPress={handleCall}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary/10 px-6 py-3 rounded-full flex-row items-center"
              >
                <IconSymbol name="phone.fill" size={18} color={colors.primary} />
                <Text className="text-primary font-semibold ml-2">Call</Text>
              </Pressable>
            )}
            {client.email && (
              <Pressable
                onPress={handleEmail}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary/10 px-6 py-3 rounded-full flex-row items-center"
              >
                <IconSymbol name="envelope.fill" size={18} color={colors.primary} />
                <Text className="text-primary font-semibold ml-2">Email</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Contact Info */}
        <Section title="Contact Information">
          {client.phone ? (
            <Pressable onPress={handleCall} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
              <View className="py-2">
                <Text className="text-sm text-muted">Phone</Text>
                <Text className="text-base text-foreground mt-1">{client.phone}</Text>
              </View>
            </Pressable>
          ) : null}
          {client.email ? (
            <Pressable onPress={handleEmail} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
              <View className="py-2">
                <Text className="text-sm text-muted">Email</Text>
                <Text className="text-base text-foreground mt-1">{client.email}</Text>
              </View>
            </Pressable>
          ) : null}
          {fullAddress ? (
            <View className="py-2">
              <Text className="text-sm text-muted">Address</Text>
              <Text className="text-base text-foreground mt-1">{fullAddress}</Text>
            </View>
          ) : null}
          {client.notes ? (
            <View className="py-2">
              <Text className="text-sm text-muted">Notes</Text>
              <Text className="text-base text-foreground mt-1">{client.notes}</Text>
            </View>
          ) : null}
          {!client.phone && !client.email && !fullAddress && !client.notes ? (
            <EmptyRow text="No contact details on file" />
          ) : null}
        </Section>

        {/* Properties */}
        <Section title="Properties" actionLabel="+ Add property" onAction={openAddProperty}>
          {detail.properties.length > 0 ? (
            detail.properties.map((property) => (
              <View key={property.id} className="py-3 border-b border-border">
                <View className="flex-row items-start justify-between">
                  <View className="flex-1 mr-2">
                    <View className="flex-row items-center flex-wrap">
                      <Text className="text-base font-semibold text-foreground">
                        {property.label || property.address}
                      </Text>
                      {property.isPrimary ? (
                        <View className="bg-primary/10 px-2 py-0.5 rounded-full ml-2">
                          <Text className="text-xs font-medium text-primary">Primary</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text className="text-sm text-muted mt-1">
                      {[property.address, property.city, property.state, property.zipCode]
                        .filter(Boolean)
                        .join(", ")}
                    </Text>
                    {property.propertyType ? (
                      <Text className="text-sm text-muted capitalize">{property.propertyType}</Text>
                    ) : null}
                  </View>
                  <View className="flex-row">
                    <Pressable
                      onPress={() => openEditProperty(property)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="w-9 h-9 items-center justify-center"
                    >
                      <IconSymbol name="pencil" size={18} color={colors.primary} />
                    </Pressable>
                    <Pressable
                      onPress={() => handleDeleteProperty(property)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="w-9 h-9 items-center justify-center"
                    >
                      <IconSymbol name="trash.fill" size={18} color={colors.error} />
                    </Pressable>
                  </View>
                </View>
                {!property.isPrimary ? (
                  <Pressable
                    onPress={() =>
                      updatePropertyMutation.mutate({ id: property.id, isPrimary: true })
                    }
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="mt-2 self-start"
                  >
                    <Text className="text-sm text-primary font-medium">Mark as primary</Text>
                  </Pressable>
                ) : null}
              </View>
            ))
          ) : (
            <EmptyRow text="No properties yet" />
          )}

          {showPropertyForm && (
            <View className="bg-surface border border-border rounded-xl p-4 mt-3">
              <Text className="text-base font-semibold text-foreground mb-3">
                {editingPropertyId !== null ? "Edit property" : "Add property"}
              </Text>
              {(
                [
                  ["label", "Label (e.g. Rental — Main St)", propertyForm.label, (v: string) => setPropertyForm((f) => ({ ...f, label: v }))],
                  ["address", "Street address *", propertyForm.address, (v: string) => setPropertyForm((f) => ({ ...f, address: v }))],
                  ["city", "City", propertyForm.city, (v: string) => setPropertyForm((f) => ({ ...f, city: v }))],
                  ["state", "State", propertyForm.state, (v: string) => setPropertyForm((f) => ({ ...f, state: v }))],
                  ["zipCode", "ZIP code", propertyForm.zipCode, (v: string) => setPropertyForm((f) => ({ ...f, zipCode: v }))],
                  ["propertyType", "Property type (e.g. house, duplex)", propertyForm.propertyType, (v: string) => setPropertyForm((f) => ({ ...f, propertyType: v }))],
                ] as const
              ).map(([key, label, value, onChange]) => (
                <View key={key} className="mb-3">
                  <Text className="text-sm font-medium text-foreground mb-1.5">{label}</Text>
                  <TextInput
                    className="bg-background border border-border rounded-xl px-3 py-2.5 text-base text-foreground"
                    value={value}
                    onChangeText={onChange}
                    placeholder={label}
                    placeholderTextColor={colors.muted}
                  />
                </View>
              ))}
              <Pressable
                onPress={() => setPropertyForm((f) => ({ ...f, isPrimary: !f.isPrimary }))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center mb-4"
              >
                <View
                  className={`w-6 h-6 rounded-md border items-center justify-center mr-2 ${
                    propertyForm.isPrimary ? "bg-primary border-primary" : "border-border"
                  }`}
                >
                  {propertyForm.isPrimary ? (
                    <IconSymbol name="checkmark" size={16} color="#FFFFFF" />
                  ) : null}
                </View>
                <Text className="text-base text-foreground">Primary property</Text>
              </Pressable>
              <View className="flex-row gap-3">
                <Pressable
                  onPress={handleSaveProperty}
                  disabled={createPropertyMutation.isPending || updatePropertyMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-primary py-3 rounded-xl items-center"
                >
                  <Text className="text-white font-semibold">
                    {editingPropertyId !== null ? "Save changes" : "Add property"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setShowPropertyForm(false);
                    setEditingPropertyId(null);
                    setPropertyForm(EMPTY_PROPERTY_FORM);
                  }}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 bg-surface border border-border py-3 rounded-xl items-center"
                >
                  <Text className="text-foreground font-semibold">Cancel</Text>
                </Pressable>
              </View>
            </View>
          )}
        </Section>

        {/* Notes timeline */}
        <Section title="Notes">
          <View className="flex-row items-start mb-3">
            <TextInput
              className="flex-1 bg-surface border border-border rounded-xl px-3 py-2.5 text-base text-foreground min-h-[44px]"
              value={noteBody}
              onChangeText={setNoteBody}
              placeholder="Add a note about this client…"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <Pressable
              onPress={handleAddNote}
              disabled={!noteBody.trim() || addNoteMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary px-4 py-3 rounded-xl ml-2"
            >
              <Text className="text-white font-semibold">Add</Text>
            </Pressable>
          </View>
          {sortedNotes.length > 0 ? (
            sortedNotes.map((note) => (
              <View key={note.id} className="py-3 border-b border-border">
                <Text className="text-base text-foreground">{note.body}</Text>
                <Text className="text-sm text-muted mt-1">{formatShortDate(note.createdAt)}</Text>
              </View>
            ))
          ) : (
            <EmptyRow text="No notes yet" />
          )}
        </Section>

        {/* Jobs */}
        <Section
          title="Jobs"
          actionLabel="+ New Request"
          onAction={() => router.push(`/requests/new?clientId=${clientId}` as any)}
        >
          {detail.jobs.length > 0 ? (
            detail.jobs.map((job) => (
              <RowLink
                key={job.id}
                title={job.title}
                subtitle={
                  job.scheduledDate
                    ? formatShortDate(job.scheduledDate)
                    : "Not scheduled"
                }
                status={job.status}
                onPress={() => router.push(`/requests/${job.id}` as any)}
              />
            ))
          ) : (
            <EmptyRow text="No jobs yet" />
          )}
        </Section>

        {/* Quotes */}
        <Section title="Quotes">
          {detail.estimates.length > 0 ? (
            detail.estimates.map((estimate) => (
              <RowLink
                key={estimate.id}
                title={estimate.title || `Estimate ${estimate.estimateNumber || `#${estimate.id}`}`}
                subtitle={`${formatMoney(estimate.total)} · ${formatShortDate(estimate.createdAt)}`}
                status={estimate.status}
                onPress={() => router.push(`/estimates/${estimate.id}` as any)}
              />
            ))
          ) : (
            <EmptyRow text="No quotes yet" />
          )}
        </Section>

        {/* Invoices */}
        <Section title="Invoices">
          {detail.invoices.length > 0 ? (
            detail.invoices.map((invoice) => (
              <RowLink
                key={invoice.id}
                title={`Invoice #${invoice.invoiceNumber}`}
                subtitle={`${formatMoney(invoice.total)} · due ${formatShortDate(invoice.dueDate)}`}
                status={invoice.status}
                onPress={() => router.push(`/invoices/${invoice.id}` as any)}
              />
            ))
          ) : (
            <EmptyRow text="No invoices yet" />
          )}
        </Section>

        {/* Payments */}
        <Section title="Payments">
          {detail.payments.length > 0 ? (
            detail.payments.map((payment) => (
              <View key={payment.id} className="flex-row items-center py-3 border-b border-border">
                <View className="flex-1">
                  <Text className="text-base text-foreground">{formatMoney(payment.amount)}</Text>
                  <Text className="text-sm text-muted mt-1">
                    {payment.method.replace(/_/g, " ")} ·{" "}
                    {formatShortDate(payment.processedAt ?? payment.createdAt)}
                  </Text>
                </View>
                <StatusPill status={payment.status} />
              </View>
            ))
          ) : (
            <EmptyRow text="No payments yet" />
          )}
        </Section>

        {/* Communications (Phase 7): SMS/email attempts now show their
            REAL status — queued means not sent, sent/delivered only
            when the provider confirms it. Rows come from the landed
            clients.detail communications (clientCommunications.status). */}
        <Section title="Communications">
          {detail.communications.length > 0 ? (
            detail.communications.map((comm) => (
              <View key={comm.id} className="py-3 border-b border-border">
                <View className="flex-row items-center justify-between">
                  <Text className="text-base font-medium text-foreground capitalize">
                    {comm.channel}
                    {comm.direction ? ` · ${comm.direction}` : ""}
                  </Text>
                  <View className="flex-row items-center gap-2">
                    <Text className="text-sm text-muted">{formatShortDate(comm.createdAt)}</Text>
                    <CommunicationStatusPill status={comm.status} />
                  </View>
                </View>
                {comm.subject ? (
                  <Text className="text-sm text-foreground mt-1" numberOfLines={1}>
                    {comm.subject}
                  </Text>
                ) : null}
                {comm.body ? (
                  <Text className="text-sm text-muted mt-1" numberOfLines={2}>
                    {comm.body}
                  </Text>
                ) : null}
              </View>
            ))
          ) : (
            <EmptyRow text="No communications logged yet" />
          )}
        </Section>

        {/* Phone calls (Phase 10C): the client's calls via
            receptionist.callsForClient — a small link-only addition;
            clients.detail itself is untouched (still 10 sections). */}
        <Section title="Phone calls">
          {clientCalls.length > 0 ? (
            clientCalls.map((call) => (
              <Pressable
                key={call.id}
                onPress={() => router.push(`/receptionist/${call.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="py-3 border-b border-border"
              >
                <View className="flex-row items-center justify-between">
                  <Text className="text-base font-medium text-foreground">
                    {callClassificationLabel(call.classification)}
                    {call.urgent ? " · URGENT" : ""}
                  </Text>
                  <Text className="text-sm text-muted">{formatCallDate(call.startedAt)}</Text>
                </View>
                <Text className="text-sm text-muted mt-1">
                  {call.callerNumber} · {formatCallDuration(call.durationSeconds)}
                </Text>
              </Pressable>
            ))
          ) : (
            <EmptyRow text="No phone calls logged for this client" />
          )}
        </Section>

        {/* Reviews */}
        <Section title="Reviews">
          {draftReviewResult ? (
            <Text className="text-sm text-foreground mb-2">{draftReviewResult}</Text>
          ) : null}
          {detail.reviews.length > 0 ? (
            detail.reviews.map((review) => (
              <View key={review.id} className="py-3 border-b border-border">
                <View className="flex-row items-center">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <IconSymbol
                      key={star}
                      name="star.fill"
                      size={16}
                      color={star <= review.rating ? colors.warning : colors.muted}
                    />
                  ))}
                  <Text className="text-sm text-muted ml-2">{formatShortDate(review.createdAt)}</Text>
                </View>
                {review.feedback ? (
                  <Text className="text-base text-foreground mt-2">{review.feedback}</Text>
                ) : null}
                {/* Phase 10D — draft a deterministic reply for this review. */}
                <Pressable
                  onPress={() => handleDraftReviewReply(review.id)}
                  disabled={draftReviewMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-2"
                >
                  <Text className="text-base text-primary font-medium">
                    {draftReviewMutation.isPending ? "Drafting…" : "Draft reply →"}
                  </Text>
                </Pressable>
              </View>
            ))
          ) : (
            <EmptyRow text="No reviews yet" />
          )}
        </Section>

        {/* Delete Button */}
        <View className="px-4 py-4">
          <Pressable
            onPress={handleDelete}
            disabled={deleteMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-error/10 py-4 rounded-xl items-center"
          >
            {deleteMutation.isPending ? (
              <ActivityIndicator size="small" color={colors.error} />
            ) : (
              <Text className="text-error font-semibold">Delete Client</Text>
            )}
          </Pressable>
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
