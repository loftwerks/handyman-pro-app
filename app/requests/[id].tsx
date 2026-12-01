import { ScrollView, Text, View, Pressable, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { JobFieldOps } from "@/components/job-field-ops";
import { JobCosts } from "@/components/job-costs";
import { MeasurementsSection } from "@/components/measurements-section";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

const STATUS_OPTIONS = [
  { key: "new", label: "New" },
  { key: "scheduled", label: "Scheduled" },
  { key: "in_progress", label: "In Progress" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
] as const;

interface InfoRowProps {
  label: string;
  value: string | null;
}

function InfoRow({ label, value }: InfoRowProps) {
  if (!value) return null;

  return (
    <View className="py-3 border-b border-border">
      <Text className="text-sm text-muted">{label}</Text>
      <Text className="text-base text-foreground mt-1">{value}</Text>
    </View>
  );
}

export default function RequestDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  const requestId = parseInt(id || "0", 10);

  const { data: request, isLoading } = trpc.requests.get.useQuery({ id: requestId });
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: technicians } = trpc.technicians.list.useQuery();

  const updateMutation = trpc.requests.update.useMutation({
    onSuccess: () => {
      utils.requests.list.invalidate();
      utils.requests.get.invalidate({ id: requestId });
      utils.dashboard.stats.invalidate();
      utils.dashboard.todayJobs.invalidate();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to update request");
    },
  });

  const deleteMutation = trpc.requests.delete.useMutation({
    onSuccess: () => {
      utils.requests.list.invalidate();
      utils.dashboard.stats.invalidate();
      router.back();
    },
    onError: (error) => {
      Alert.alert("Error", error.message || "Failed to delete request");
    },
  });

  const handleStatusChange = (newStatus: typeof STATUS_OPTIONS[number]["key"]) => {
    updateMutation.mutate({
      id: requestId,
      status: newStatus,
    });
  };

  const handleDelete = () => {
    Alert.alert(
      "Delete Request",
      "Are you sure you want to delete this service request?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => deleteMutation.mutate({ id: requestId }),
        },
      ]
    );
  };

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  const getTechnicianName = (techId: number | null) => {
    if (!techId) return null;
    const tech = technicians?.find((t) => t.id === techId);
    return tech?.name || null;
  };

  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  const priorityColors: Record<string, string> = {
    low: colors.muted,
    medium: colors.primary,
    high: colors.warning,
    urgent: colors.error,
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!request) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <Text className="text-lg text-muted">Request not found</Text>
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
        <Text className="text-lg font-semibold text-foreground">Request Details</Text>
        <Pressable
          onPress={() => router.push(`/requests/edit/${requestId}` as any)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="pencil" size={20} color={colors.primary} />
        </Pressable>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Request Header */}
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row items-start justify-between mb-2">
            <View className="flex-1 mr-3">
              <Text className="text-xl font-bold text-foreground">{request.title}</Text>
              <Pressable
                onPress={() => router.push(`/clients/${request.clientId}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Text className="text-base text-primary mt-1">{getClientName(request.clientId)}</Text>
              </Pressable>
            </View>
            <View
              style={{ backgroundColor: statusColors[request.status] + "20" }}
              className="px-4 py-2 rounded-full"
            >
              <Text style={{ color: statusColors[request.status] }} className="text-sm font-semibold capitalize">
                {request.status.replace("_", " ")}
              </Text>
            </View>
          </View>

          {/* Priority Badge */}
          <View className="flex-row items-center mt-2">
            <View
              style={{ backgroundColor: priorityColors[request.priority] }}
              className="w-3 h-3 rounded-full mr-2"
            />
            <Text className="text-sm text-muted capitalize">{request.priority} Priority</Text>
          </View>
        </View>

        {/* Status Actions */}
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
                  className={`px-4 py-2 rounded-full ${
                    request.status === status.key
                      ? "bg-primary"
                      : "bg-surface border border-border"
                  }`}
                >
                  <Text
                    className={`text-sm font-medium ${
                      request.status === status.key ? "text-white" : "text-foreground"
                    }`}
                  >
                    {status.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>

        {/* Details */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
            Details
          </Text>

          {request.description && (
            <View className="py-3 border-b border-border">
              <Text className="text-sm text-muted">Description</Text>
              <Text className="text-base text-foreground mt-1">{request.description}</Text>
            </View>
          )}

          <InfoRow
            label="Assigned Technician"
            value={getTechnicianName(request.technicianId)}
          />

          <InfoRow
            label="Scheduled Date"
            value={request.scheduledDate ? new Date(request.scheduledDate).toLocaleDateString() : null}
          />

          {(request.scheduledStartTime || request.scheduledEndTime) && (
            <InfoRow
              label="Time"
              value={`${request.scheduledStartTime || "TBD"} - ${request.scheduledEndTime || "TBD"}`}
            />
          )}

          <InfoRow label="Address" value={request.address} />

          {request.estimatedCost && (
            <InfoRow
              label="Estimated Cost"
              value={`$${parseFloat(request.estimatedCost).toFixed(2)}`}
            />
          )}

          {request.actualCost && (
            <InfoRow
              label="Actual Cost"
              value={`$${parseFloat(request.actualCost).toFixed(2)}`}
            />
          )}

          <InfoRow label="Notes" value={request.notes} />
          <InfoRow label="Completion Notes" value={request.completionNotes} />
        </View>

        {/* Timeline */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Timeline
          </Text>

          <View className="flex-row items-center py-2">
            <View className="w-3 h-3 rounded-full bg-primary mr-3" />
            <View className="flex-1">
              <Text className="text-sm text-foreground">Created</Text>
              <Text className="text-xs text-muted">
                {new Date(request.createdAt).toLocaleString()}
              </Text>
            </View>
          </View>

          {request.actualStartTime && (
            <View className="flex-row items-center py-2">
              <View className="w-3 h-3 rounded-full bg-primary mr-3" />
              <View className="flex-1">
                <Text className="text-sm text-foreground">Started</Text>
                <Text className="text-xs text-muted">
                  {new Date(request.actualStartTime).toLocaleString()}
                </Text>
              </View>
            </View>
          )}

          {request.actualEndTime && (
            <View className="flex-row items-center py-2">
              <View className="w-3 h-3 rounded-full bg-success mr-3" />
              <View className="flex-1">
                <Text className="text-sm text-foreground">Completed</Text>
                <Text className="text-xs text-muted">
                  {new Date(request.actualEndTime).toLocaleString()}
                </Text>
              </View>
            </View>
          )}
        </View>

        {/* Field Operations (Phase 3): time tracking, photos, checklists,
            signature, gated completion */}
        <JobFieldOps jobId={requestId} jobStatus={request.status} onCompleted={() => {}} />

        {/* Job costing (Phase 6): labour from time entries, materials/other
            costs, and the gross-margin summary against the invoiced total. */}
        <JobCosts jobId={requestId} />

        {/* Measurements (Phase 9): fence / roof / lawn / driveway sizing
            for this job, with add-to-estimate from the entry screen. */}
        <View className="px-4">
          <MeasurementsSection serviceRequestId={requestId} />
        </View>

        {/* Actions */}
        <View className="px-4 py-4">
          <Pressable
            onPress={() => router.push(`/job-folders/${requestId}` as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-surface py-4 rounded-xl items-center border border-border mb-3"
          >
            <Text className="text-foreground font-semibold">Job folder →</Text>
          </Pressable>

          <Pressable
            onPress={() => router.push(`/job-documents?jobId=${requestId}` as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-surface py-4 rounded-xl items-center border border-border mb-3"
          >
            <Text className="text-foreground font-semibold">Paperwork →</Text>
          </Pressable>

          {request.status === "completed" && (
            <Pressable
              onPress={() => router.push(`/invoices/new?requestId=${requestId}&clientId=${request.clientId}` as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center mb-3"
            >
              <Text className="text-white font-semibold">Create Invoice</Text>
            </Pressable>
          )}

          <Pressable
            onPress={handleDelete}
            disabled={deleteMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-error/10 py-4 rounded-xl items-center"
          >
            {deleteMutation.isPending ? (
              <ActivityIndicator size="small" color={colors.error} />
            ) : (
              <Text className="text-error font-semibold">Delete Request</Text>
            )}
          </Pressable>
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
