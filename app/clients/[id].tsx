import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert, Linking } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface InfoRowProps {
  icon: "phone.fill" | "envelope.fill" | "location.fill" | "doc.plaintext.fill";
  label: string;
  value: string | null;
  onPress?: () => void;
}

function InfoRow({ icon, label, value, onPress }: InfoRowProps) {
  const colors = useColors();

  if (!value) return null;

  const content = (
    <View className="flex-row items-start py-3">
      <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center mr-3">
        <IconSymbol name={icon} size={18} color={colors.primary} />
      </View>
      <View className="flex-1">
        <Text className="text-sm text-muted">{label}</Text>
        <Text className="text-base text-foreground mt-1">{value}</Text>
      </View>
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

interface ServiceHistoryItemProps {
  title: string;
  date: Date | null;
  status: string;
  onPress: () => void;
}

function ServiceHistoryItem({ title, date, status, onPress }: ServiceHistoryItemProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="flex-row items-center py-3 border-b border-border"
    >
      <View className="flex-1">
        <Text className="text-base text-foreground" numberOfLines={1}>{title}</Text>
        <Text className="text-sm text-muted mt-1">
          {date ? new Date(date).toLocaleDateString() : "Not scheduled"}
        </Text>
      </View>
      <View
        style={{ backgroundColor: statusColors[status] + "20" }}
        className="px-3 py-1 rounded-full mr-2"
      >
        <Text style={{ color: statusColors[status] }} className="text-xs font-medium capitalize">
          {status.replace("_", " ")}
        </Text>
      </View>
      <IconSymbol name="chevron.right" size={20} color={colors.muted} />
    </Pressable>
  );
}

export default function ClientDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const clientId = parseInt(id || "0", 10);

  const { data: client, isLoading } = trpc.clients.get.useQuery({ id: clientId });
  const { data: requests } = trpc.requests.list.useQuery({ clientId });

  const deleteMutation = trpc.clients.delete.useMutation({
    onSuccess: () => {
      utils.clients.list.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to delete client");
    },
  });

  const handleCall = () => {
    if (client?.phone) {
      Linking.openURL(`tel:${client.phone}`);
    }
  };

  const handleEmail = () => {
    if (client?.email) {
      Linking.openURL(`mailto:${client.email}`);
    }
  };

  const handleDelete = () => {
    Alert.alert(
      "Delete Client",
      "Are you sure you want to delete this client? This action cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => deleteMutation.mutate({ id: clientId }),
        },
      ]
    );
  };

  const getFullAddress = () => {
    if (!client) return null;
    const parts = [client.address, client.city, client.state, client.zipCode].filter(Boolean);
    return parts.length > 0 ? parts.join(", ") : null;
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!client) {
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
        <Pressable
          onPress={() => router.push(`/clients/edit/${clientId}` as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="pencil" size={20} color={colors.primary} />
        </Pressable>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Client Header */}
        <View className="items-center py-6 border-b border-border">
          <View className="w-20 h-20 rounded-full bg-primary/10 items-center justify-center mb-3">
            <Text className="text-3xl font-bold text-primary">
              {client.name.charAt(0).toUpperCase()}
            </Text>
          </View>
          <Text className="text-xl font-bold text-foreground">{client.name}</Text>
          <View className="flex-row items-center mt-2">
            <Text className="text-sm text-muted">{client.totalJobs} jobs</Text>
            <Text className="text-sm text-muted mx-2">•</Text>
            <Text className="text-sm text-muted">
              ${parseFloat(client.totalSpent).toLocaleString()} spent
            </Text>
          </View>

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
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
            Contact Information
          </Text>
          <InfoRow
            icon="phone.fill"
            label="Phone"
            value={client.phone}
            onPress={client.phone ? handleCall : undefined}
          />
          <InfoRow
            icon="envelope.fill"
            label="Email"
            value={client.email}
            onPress={client.email ? handleEmail : undefined}
          />
          <InfoRow
            icon="location.fill"
            label="Address"
            value={getFullAddress()}
          />
          {client.notes && (
            <InfoRow
              icon="doc.plaintext.fill"
              label="Notes"
              value={client.notes}
            />
          )}
        </View>

        {/* Service History */}
        <View className="px-4 py-4">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide">
              Service History
            </Text>
            <Pressable
              onPress={() => router.push(`/requests/new?clientId=${clientId}` as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <Text className="text-sm text-primary font-medium">+ New Request</Text>
            </Pressable>
          </View>

          {requests && requests.length > 0 ? (
            requests.map((request) => (
              <ServiceHistoryItem
                key={request.id}
                title={request.title}
                date={request.scheduledDate}
                status={request.status}
                onPress={() => router.push(`/requests/${request.id}` as any)}
              />
            ))
          ) : (
            <View className="py-8 items-center">
              <IconSymbol name="doc.text.fill" size={48} color={colors.muted} />
              <Text className="text-base text-muted mt-3">No service history</Text>
            </View>
          )}
        </View>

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
