import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert, Linking } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const STATUS_OPTIONS = [
  { key: "available", label: "Available", color: "#10B981" },
  { key: "on_job", label: "On Job", color: "#2563EB" },
  { key: "break", label: "On Break", color: "#F59E0B" },
  { key: "off_duty", label: "Off Duty", color: "#64748B" },
] as const;

interface InfoRowProps {
  icon: "phone.fill" | "envelope.fill" | "dollarsign.circle.fill" | "star.fill" | "checkmark.circle.fill" | "location.fill";
  label: string;
  value: string | null;
  onPress?: () => void;
}

function InfoRow({ icon, label, value, onPress }: InfoRowProps) {
  const colors = useColors();

  if (!value) return null;

  const content = (
    <View className="flex-row items-center py-3">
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

export default function TechnicianDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const technicianId = parseInt(id || "0", 10);

  const { data: technician, isLoading } = trpc.technicians.get.useQuery({ id: technicianId });
  const { data: requests } = trpc.requests.list.useQuery({ technicianId });

  const updateMutation = trpc.technicians.update.useMutation({
    onSuccess: () => {
      utils.technicians.list.invalidate();
      utils.technicians.get.invalidate({ id: technicianId });
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update technician");
    },
  });

  const deleteMutation = trpc.technicians.delete.useMutation({
    onSuccess: () => {
      utils.technicians.list.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to delete technician");
    },
  });

  const handleStatusChange = (newStatus: typeof STATUS_OPTIONS[number]["key"]) => {
    updateMutation.mutate({
      id: technicianId,
      status: newStatus,
    });
  };

  const handleCall = () => {
    if (technician?.phone) {
      Linking.openURL(`tel:${technician.phone}`);
    }
  };

  const handleEmail = () => {
    if (technician?.email) {
      Linking.openURL(`mailto:${technician.email}`);
    }
  };

  const handleDelete = () => {
    Alert.alert(
      "Delete Technician",
      "Are you sure you want to delete this technician?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => deleteMutation.mutate({ id: technicianId }),
        },
      ]
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!technician) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Technician not found</Text>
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

  const statusOption = STATUS_OPTIONS.find((s) => s.key === technician.status);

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
        <Text className="text-lg font-semibold text-foreground">Technician Details</Text>
        <Pressable
          onPress={() => router.push(`/technicians/edit/${technicianId}` as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="pencil" size={20} color={colors.primary} />
        </Pressable>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Technician Header */}
        <View className="items-center py-6 border-b border-border">
          <View
            style={{ backgroundColor: statusOption?.color + "20" }}
            className="w-20 h-20 rounded-full items-center justify-center mb-3"
          >
            <IconSymbol name="person.fill" size={40} color={statusOption?.color || colors.primary} />
          </View>
          <Text className="text-xl font-bold text-foreground">{technician.name}</Text>
          <View
            style={{ backgroundColor: statusOption?.color + "20" }}
            className="px-4 py-1 rounded-full mt-2"
          >
            <Text style={{ color: statusOption?.color }} className="text-sm font-medium">
              {statusOption?.label}
            </Text>
          </View>

          {/* Stats */}
          <View className="flex-row mt-4">
            <View className="items-center px-6">
              <Text className="text-2xl font-bold text-foreground">{technician.completedJobs}</Text>
              <Text className="text-xs text-muted">Jobs</Text>
            </View>
            {technician.rating && (
              <View className="items-center px-6 border-l border-border">
                <View className="flex-row items-center">
                  <Text className="text-2xl font-bold text-foreground">
                    {parseFloat(technician.rating).toFixed(1)}
                  </Text>
                  <IconSymbol name="star.fill" size={16} color={colors.warning} style={{ marginLeft: 4 }} />
                </View>
                <Text className="text-xs text-muted">Rating</Text>
              </View>
            )}
          </View>

          {/* Quick Actions */}
          <View className="flex-row mt-4 gap-3">
            {technician.phone && (
              <Pressable
                onPress={handleCall}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary/10 px-6 py-3 rounded-full flex-row items-center"
              >
                <IconSymbol name="phone.fill" size={18} color={colors.primary} />
                <Text className="text-primary font-semibold ml-2">Call</Text>
              </Pressable>
            )}
            {technician.email && (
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

        {/* Status Update */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Update Status
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row gap-2">
              {STATUS_OPTIONS.map((status) => (
                <Pressable
                  key={status.key}
                  onPress={() => handleStatusChange(status.key)}
                  disabled={updateMutation.isPending}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className={`px-4 py-2 rounded-full flex-row items-center ${
                    technician.status === status.key
                      ? ""
                      : "bg-surface border border-border"
                  }`}
                  // @ts-ignore
                  style={{
                    backgroundColor:
                      technician.status === status.key ? status.color : undefined,
                  }}
                >
                  <View
                    style={{ backgroundColor: technician.status === status.key ? "#FFFFFF" : status.color }}
                    className="w-2 h-2 rounded-full mr-2"
                  />
                  <Text
                    className={`text-sm font-medium ${
                      technician.status === status.key ? "text-white" : "text-foreground"
                    }`}
                  >
                    {status.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>

        {/* Contact Info */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
            Contact Information
          </Text>
          <InfoRow
            icon="phone.fill"
            label="Phone"
            value={technician.phone}
            onPress={technician.phone ? handleCall : undefined}
          />
          <InfoRow
            icon="envelope.fill"
            label="Email"
            value={technician.email}
            onPress={technician.email ? handleEmail : undefined}
          />
          {technician.hourlyRate && (
            <InfoRow
              icon="dollarsign.circle.fill"
              label="Hourly Rate"
              value={`$${parseFloat(technician.hourlyRate).toFixed(2)}/hr`}
            />
          )}
          {technician.currentLatitude && technician.currentLongitude && (
            <InfoRow
              icon="location.fill"
              label="Last Known Location"
              value={`${parseFloat(technician.currentLatitude).toFixed(6)}, ${parseFloat(technician.currentLongitude).toFixed(6)}`}
            />
          )}
        </View>

        {/* Skills */}
        {(() => {
          // Defensive: skills must be an array for .map below. The server
          // now parses JSON columns on read, but a string value here used
          // to crash this screen (TypeError: undefined is not a function).
          const skills = Array.isArray(technician.skills) ? technician.skills : [];
          return skills.length > 0 ? (
            <View className="px-4 py-4 border-b border-border">
              <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                Skills
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {skills.map((skill) => (
                  <View key={skill} className="bg-primary/10 px-4 py-2 rounded-full">
                    <Text className="text-sm text-primary font-medium">{skill}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null;
        })()}

        {/* Assigned Jobs */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Assigned Jobs ({requests?.length || 0})
          </Text>
          {requests && requests.length > 0 ? (
            requests.slice(0, 5).map((request) => (
              <Pressable
                key={request.id}
                onPress={() => router.push(`/requests/${request.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center py-3 border-b border-border"
              >
                <View className="flex-1">
                  <Text className="text-base text-foreground">{request.title}</Text>
                  <Text className="text-sm text-muted mt-1">
                    {request.scheduledDate
                      ? new Date(request.scheduledDate).toLocaleDateString()
                      : "Not scheduled"}
                  </Text>
                </View>
                <IconSymbol name="chevron.right" size={20} color={colors.muted} />
              </Pressable>
            ))
          ) : (
            <Text className="text-sm text-muted py-4">No jobs assigned</Text>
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
              <Text className="text-error font-semibold">Delete Technician</Text>
            )}
          </Pressable>
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
