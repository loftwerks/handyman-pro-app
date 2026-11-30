/**
 * Technician day view (Phase 3): the logged-in user's jobs scheduled
 * today, ordered by time, with address, customer tap-to-call,
 * navigation, and quick clock in/out.
 *
 * The rule is the same for everyone: the view shows the jobs of the
 * technician record linked to the calling user. Admins see their own
 * day view only if they have a linked technician record; otherwise —
 * and for any user with no linked record — a clear message is shown,
 * never a crash.
 */
import { useMemo, useState, useCallback } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  Alert,
} from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  TIME_STATE_LABELS,
  formatMinutes,
  useClockMutations,
  useTimeSummary,
} from "@/lib/field-ops";
import { JobIntegrationBadges } from "@/components/integration-status-badge";

function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function JobClockButton({ jobId }: { jobId: number }) {
  const colors = useColors();
  const { summary, refetch } = useTimeSummary(jobId);
  const state = summary?.currentState ?? "not_started";
  const totalMinutes = summary?.totalMinutes ?? 0;
  const clock = useClockMutations();
  const busy =
    clock.clockIn.isPending || clock.pause.isPending || clock.resume.isPending || clock.clockOut.isPending;

  const act = (action: "clockIn" | "clockOut") => {
    clock[action].mutate(
      { jobId },
      {
        onSuccess: () => void refetch(),
        onError: (error) => Alert.alert("Time Tracking Error", error.message),
      }
    );
  };

  return (
    <View className="flex-row items-center gap-2">
      <Text className="text-xs text-muted">
        {TIME_STATE_LABELS[state]} · {formatMinutes(totalMinutes)}
      </Text>
      {(state === "not_started" || state === "clocked_out") && (
        <Pressable
          onPress={() => act("clockIn")}
          disabled={busy}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary px-3 py-2 rounded-full"
        >
          <Text className="text-xs text-white font-semibold">Clock In</Text>
        </Pressable>
      )}
      {(state === "clocked_in" || state === "paused") && (
        <Pressable
          onPress={() => act("clockOut")}
          disabled={busy}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-success px-3 py-2 rounded-full"
        >
          <Text className="text-xs text-white font-semibold">Clock Out</Text>
        </Pressable>
      )}
    </View>
  );
}

export default function TechnicianDayScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);

  const me = trpc.auth.me.useQuery();
  const technicians = trpc.technicians.list.useQuery(undefined, { enabled: !!me.data });
  const clients = trpc.clients.list.useQuery();

  const todayKey = localDateKey(new Date());
  const { data: jobs, isLoading, refetch } = trpc.requests.byDate.useQuery(
    { date: todayKey },
    { enabled: !!me.data }
  );

  const ownTechId = useMemo(() => {
    if (!me.data || !technicians.data) return undefined;
    const myUserId = me.data.id;
    return technicians.data.find((t) => t.userId === myUserId)?.id ?? null;
  }, [me.data, technicians.data]);

  // Server already scopes technicians to their own jobs; admins get all
  // jobs from byDate, so filter client-side to the linked record either way.
  const myJobs = useMemo(() => {
    if (!jobs || ownTechId == null) return [];
    return [...jobs]
      .filter((j) => j.technicianId === ownTechId)
      .sort((a, b) => (a.scheduledStartTime ?? "").localeCompare(b.scheduledStartTime ?? ""));
  }, [jobs, ownTechId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const getClient = (clientId: number) => clients.data?.find((c) => c.id === clientId);

  const openDirections = (job: { latitude: string | null; longitude: string | null; address: string | null }) => {
    const dest =
      job.latitude && job.longitude
        ? `${job.latitude},${job.longitude}`
        : job.address ?? "";
    if (!dest) {
      Alert.alert("No Address", "This job has no address or coordinates to navigate to.");
      return;
    }
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`
    ).catch(() => Alert.alert("Cannot Open Maps", "Could not open directions on this device."));
  };

  const loading = me.isLoading || technicians.isLoading || isLoading;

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
        <Text className="text-lg font-semibold text-foreground">My Day</Text>
        <View className="w-10" />
      </View>

      <Text className="text-sm text-muted px-4 pt-3">
        {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
      </Text>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : ownTechId == null ? (
        <View className="flex-1 items-center justify-center px-8">
          <IconSymbol name="person.fill" size={48} color={colors.muted} />
          <Text className="text-lg font-semibold text-foreground mt-4 text-center">
            No technician record linked
          </Text>
          <Text className="text-sm text-muted mt-2 text-center">
            Your login is not linked to a technician record, so there is no personal
            day schedule to show. An admin can link your user account to a
            technician in the Technicians screen.
          </Text>
        </View>
      ) : myJobs.length === 0 ? (
        <View className="flex-1 items-center justify-center px-8">
          <IconSymbol name="calendar" size={48} color={colors.muted} />
          <Text className="text-lg text-muted mt-4">No jobs scheduled for today</Text>
          <Text className="text-sm text-muted mt-2 text-center">
            Jobs assigned to you for today will appear here.
          </Text>
        </View>
      ) : (
        <ScrollView
          className="flex-1 px-4 mt-3"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          <Text className="text-sm text-muted mb-3">
            {myJobs.length} job{myJobs.length === 1 ? "" : "s"} today
          </Text>
          {/* Phase 7: day route view (ordered stops + travel times when
              Maps is connected; honest fallback otherwise). */}
          <Pressable
            onPress={() =>
              router.push(
                `/integrations/route?date=${todayKey}&technicianId=${ownTechId}` as any,
              )
            }
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary/10 py-3 rounded-xl items-center mb-3 flex-row justify-center"
          >
            <IconSymbol name="map.fill" size={18} color={colors.primary} />
            <Text className="text-sm font-semibold text-primary ml-2">View Route</Text>
          </Pressable>
          {myJobs.map((job) => {
            const client = getClient(job.clientId);
            return (
              <View key={job.id} className="bg-surface rounded-xl border border-border p-4 mb-3">
                <Pressable onPress={() => router.push(`/requests/${job.id}` as any)}>
                  <View className="flex-row items-start justify-between">
                    <Text className="text-base font-semibold text-foreground flex-1 mr-2">
                      {job.title}
                    </Text>
                    <Text className="text-sm text-muted">
                      {job.scheduledStartTime || "TBD"}
                      {job.scheduledEndTime ? `–${job.scheduledEndTime}` : ""}
                    </Text>
                  </View>
                  <Text className="text-sm text-muted mt-1">{client?.name ?? "Unknown Client"}</Text>
                  {job.address && (
                    <Text className="text-sm text-foreground mt-2">{job.address}</Text>
                  )}
                  {/* Phase 7: per-job calendar sync / address validation
                      — renders only when the backend attached the fields. */}
                  <JobIntegrationBadges job={job} />
                  <Text className="text-xs text-muted mt-1 capitalize">
                    {job.status.replace("_", " ")} · {job.priority} priority
                  </Text>
                </Pressable>

                <View className="flex-row gap-2 mt-3">
                  {client?.phone && (
                    <Pressable
                      onPress={() => void Linking.openURL(`tel:${client.phone}`)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="flex-1 bg-primary/10 py-2 rounded-full items-center flex-row justify-center"
                    >
                      <IconSymbol name="phone.fill" size={16} color={colors.primary} />
                      <Text className="text-sm text-primary font-semibold ml-1">Call</Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => openDirections(job)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="flex-1 bg-primary/10 py-2 rounded-full items-center flex-row justify-center"
                  >
                    <IconSymbol name="location.fill" size={16} color={colors.primary} />
                    <Text className="text-sm text-primary font-semibold ml-1">Navigate</Text>
                  </Pressable>
                </View>

                <View className="mt-3 pt-3 border-t border-border">
                  <JobClockButton jobId={job.id} />
                </View>
              </View>
            );
          })}
          <View className="h-24" />
        </ScrollView>
      )}
    </ScreenContainer>
  );
}
