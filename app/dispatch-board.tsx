/**
 * Dispatch board (Phase 4) — the office view of the day: who is
 * where and what is late.
 *
 * Data: schedule.dispatchBoard { date } -> { date, timezone,
 * technicians: [{ technicianId, technicianName, technicianStatus,
 * currentLatitude, currentLongitude, lastLocationUpdate,
 * jobs: [{ ...enrichedJob, late, minutesLate }] }], unassigned }.
 * Flat technician fields (no nested `technician` object); lateness
 * is `late` with `minutesLate`: status new/scheduled whose scheduled
 * start has passed in the business timezone (server/scheduling.ts
 * jobLateness). Late jobs are highlighted (red border + LATE badge
 * with minutes) and late technicians get red map pins. Jobs carry
 * clientName/clientPhone directly, so no separate clients query.
 *
 * Map: the REAL Phase 3 map (react-native-maps), platform-guarded
 * exactly like app/technicians/map.tsx — a static import crashes
 * web SSR route validation (Phase 3 commit 9c8dfe1), so the maps
 * module is required only on native; on web the screen shows the
 * lists + a note. No Google Maps API key exists; none is needed
 * inside Expo Go.
 *
 * Route: /dispatch-board, linked from the Schedule tab header
 * (admin only — technicians have their own My Day view).
 */
import { useMemo, useState, useCallback } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  Alert,
} from "react-native";
import { useRouter } from "expo-router";
import type { Region } from "react-native-maps";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  addDays,
  formatTimeLabel,
  localDateKey,
  type DispatchBoardJob,
  type DispatchBoardResult,
} from "@/lib/schedule";
import { JobIntegrationBadges } from "@/components/integration-status-badge";
import { isGoogleMapsConfigured } from "@/lib/maps";

// react-native-maps has no web implementation: its native codegen specs
// crash the web SSR route validation. Load it only on native; on web
// the screen shows the lists + a note instead of a map. The `Region`
// type import above is type-only and erased at compile time.
declare const require: (id: string) => any;
let MapView: any = null;
let Marker: any = null;
if (Platform.OS !== "web") {
  const maps = require("react-native-maps");
  MapView = maps.default;
  Marker = maps.Marker;
}

const DETROIT_REGION: Region = {
  latitude: 42.3314,
  longitude: -83.0458,
  latitudeDelta: 0.18,
  longitudeDelta: 0.18,
};

const TECH_STATUS_COLORS: Record<string, string> = {
  available: "#22C55E",
  on_job: "#1E3A5F",
  off_duty: "#6B7280",
  break: "#F59E0B",
};

const LATE_COLOR = "#DC2626";
const JOB_PIN_COLOR = "#F59E0B";

function openDirections(lat: number, lng: number) {
  const dest = `${lat},${lng}`;
  void Linking.openURL(
    `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`
  ).catch(() => Alert.alert("Cannot Open Maps", "Could not open directions on this device."));
}

export default function DispatchBoardScreen() {
  const router = useRouter();
  const colors = useColors();
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [refreshing, setRefreshing] = useState(false);

  const dateKey = localDateKey(selectedDate);
  const boardQuery = trpc.schedule.dispatchBoard.useQuery({ date: dateKey });
  // dispatchBoard jobs are the withClient() projection, which carries
  // no coordinates — job markers join coordinates from requests.list
  // (full rows), the same pattern as the Phase 3 map screen.
  const { data: allJobs } = trpc.requests.list.useQuery();
  const jobCoords = useMemo(() => {
    const map = new Map<number, { latitude: string; longitude: string }>();
    for (const job of allJobs ?? []) {
      if (job.latitude && job.longitude) {
        map.set(job.id, { latitude: job.latitude, longitude: job.longitude });
      }
    }
    return map;
  }, [allJobs]);

  const board = (boardQuery.data ?? null) as DispatchBoardResult | null;
  const techDays = board?.technicians ?? [];
  const unassigned = board?.unassigned ?? [];

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await boardQuery.refetch();
    setRefreshing(false);
  }, [boardQuery]);

  const initialRegion = useMemo(() => {
    const firstLocated = techDays.find((t) => t.currentLatitude && t.currentLongitude);
    if (firstLocated) {
      return {
        latitude: parseFloat(firstLocated.currentLatitude as string),
        longitude: parseFloat(firstLocated.currentLongitude as string),
        latitudeDelta: 0.15,
        longitudeDelta: 0.15,
      };
    }
    const firstJob = techDays
      .flatMap((t) => t.jobs)
      .map((j) => ({ job: j, coords: jobCoords.get(j.id) }))
      .find((entry) => entry.coords !== undefined);
    if (firstJob?.coords) {
      return {
        latitude: parseFloat(firstJob.coords.latitude),
        longitude: parseFloat(firstJob.coords.longitude),
        latitudeDelta: 0.15,
        longitudeDelta: 0.15,
      };
    }
    return DETROIT_REGION;
  }, [techDays, jobCoords]);

  const totalJobs = techDays.reduce((n, t) => n + t.jobs.length, 0);
  const lateJobs = techDays.reduce((n, t) => n + t.jobs.filter((j) => j.late).length, 0);

  const openJob = (job: { id: number }) => router.push(`/requests/${job.id}` as any);

  // No Google Maps API key is configured yet (see lib/maps.ts): creating
  // a MapView without one throws IllegalStateException and kills the app,
  // so render the placeholder instead. The boards below still work.
  const mapsAvailable = MapView != null && isGoogleMapsConfigured();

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
        <Text className="text-lg font-semibold text-foreground">Dispatch Board</Text>
        <Pressable
          onPress={() => setSelectedDate(new Date())}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary/10 px-4 py-2 rounded-full"
        >
          <Text className="text-sm font-medium text-primary">Today</Text>
        </Pressable>
      </View>

      {/* Day navigation */}
      <View className="flex-row items-center justify-between px-4 py-3">
        <Pressable
          onPress={() => setSelectedDate(addDays(selectedDate, -1))}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="chevron.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-base font-semibold text-foreground">
          {selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
        </Text>
        <Pressable
          onPress={() => setSelectedDate(addDays(selectedDate, 1))}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="chevron.right" size={24} color={colors.foreground} />
        </Pressable>
      </View>

      {boardQuery.isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : boardQuery.isError ? (
        <View className="flex-1 items-center justify-center px-8">
          <IconSymbol name="exclamationmark.triangle.fill" size={48} color={colors.error} />
          <Text className="text-base text-muted mt-4 text-center">
            Could not load the dispatch board.
          </Text>
          <Text className="text-sm text-muted mt-2 text-center">
            {boardQuery.error?.message ?? "Unknown error"}
          </Text>
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          {/* Stats */}
          <View className="mx-4 bg-surface rounded-xl border border-border flex-row">
            <View className="flex-1 py-3 items-center border-r border-border">
              <Text className="text-2xl font-bold text-foreground">{techDays.length}</Text>
              <Text className="text-xs text-muted">Technicians</Text>
            </View>
            <View className="flex-1 py-3 items-center border-r border-border">
              <Text className="text-2xl font-bold text-primary">{totalJobs}</Text>
              <Text className="text-xs text-muted">Jobs today</Text>
            </View>
            <View className="flex-1 py-3 items-center border-r border-border">
              <Text className="text-2xl font-bold" style={{ color: lateJobs > 0 ? LATE_COLOR : colors.success }}>
                {lateJobs}
              </Text>
              <Text className="text-xs text-muted">Late</Text>
            </View>
            <View className="flex-1 py-3 items-center">
              <Text className="text-2xl font-bold text-warning">{unassigned.length}</Text>
              <Text className="text-xs text-muted">Unassigned</Text>
            </View>
          </View>

          {/* Real map (native only) */}
          {mapsAvailable ? (
            <View className="mx-4 mt-4 rounded-xl border border-border overflow-hidden" style={{ height: 320 }}>
              <MapView style={{ flex: 1 }} initialRegion={initialRegion} showsMyLocationButton>
                {techDays
                  .filter((t) => t.currentLatitude && t.currentLongitude)
                  .map((t) => {
                    const hasLate = t.jobs.some((j) => j.late);
                    return (
                      <Marker
                        key={`tech-${t.technicianId}`}
                        coordinate={{
                          latitude: parseFloat(t.currentLatitude as string),
                          longitude: parseFloat(t.currentLongitude as string),
                        }}
                        title={t.technicianName}
                        description={`${t.technicianStatus}${hasLate ? " · has a late job" : ""}${t.lastLocationUpdate ? ` · ${new Date(t.lastLocationUpdate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`}
                        pinColor={hasLate ? LATE_COLOR : TECH_STATUS_COLORS[t.technicianStatus] ?? "#1E3A5F"}
                        onCalloutPress={() => router.push(`/technicians/${t.technicianId}` as any)}
                      />
                    );
                  })}
                {techDays
                  .flatMap((t) => t.jobs)
                  .map((job) => ({ job, coords: jobCoords.get(job.id) }))
                  .filter((entry): entry is { job: DispatchBoardJob; coords: { latitude: string; longitude: string } } => entry.coords !== undefined)
                  .map(({ job, coords }) => (
                    <Marker
                      key={`job-${job.id}`}
                      coordinate={{
                        latitude: parseFloat(coords.latitude),
                        longitude: parseFloat(coords.longitude),
                      }}
                      title={job.title}
                      description={`${job.address ?? ""}${job.late ? " — LATE" : ""}`}
                      pinColor={job.late ? LATE_COLOR : JOB_PIN_COLOR}
                      onCalloutPress={() =>
                        openDirections(
                          parseFloat(coords.latitude),
                          parseFloat(coords.longitude)
                        )
                      }
                    />
                  ))}
              </MapView>
            </View>
          ) : (
            <View className="mx-4 mt-4 bg-surface rounded-xl p-4 border border-border">
              <Text className="text-base font-semibold text-foreground">Map View</Text>
              {Platform.OS === "web" ? (
                <Text className="text-sm text-muted mt-1">
                  The live map is available on the mobile app. Technician and job locations are
                  listed below.
                </Text>
              ) : (
                <Text className="text-sm text-muted mt-1">
                  Maps unavailable — a Google Maps API key is needed. Technician and job locations
                  are listed below.
                </Text>
              )}
            </View>
          )}

          {/* Per-technician boards */}
          <View className="px-4 mt-4">
            {techDays.length === 0 && (
              <View className="py-12 items-center">
                <IconSymbol name="calendar" size={48} color={colors.muted} />
                <Text className="text-base text-muted mt-3">No technicians scheduled today</Text>
              </View>
            )}
            {techDays.map((day) => {
              const lateCount = day.jobs.filter((j) => j.late).length;
              const hasLocation = day.currentLatitude && day.currentLongitude;
              return (
                <View
                  key={day.technicianId}
                  className="bg-surface rounded-xl border border-border mb-3 overflow-hidden"
                  style={lateCount > 0 ? { borderColor: LATE_COLOR, borderWidth: 1 } : undefined}
                >
                  <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
                    <View className="flex-row items-center flex-1">
                      <View
                        className="w-10 h-10 rounded-full items-center justify-center mr-3"
                        style={{
                          backgroundColor: `${TECH_STATUS_COLORS[day.technicianStatus] ?? colors.primary}20`,
                        }}
                      >
                        <IconSymbol
                          name="person.fill"
                          size={20}
                          color={TECH_STATUS_COLORS[day.technicianStatus] ?? colors.primary}
                        />
                      </View>
                      <View className="flex-1">
                        <Text className="text-base font-semibold text-foreground">
                          {day.technicianName}
                        </Text>
                        <Text className="text-xs text-muted capitalize">
                          {day.technicianStatus.replace("_", " ")}
                          {hasLocation
                            ? ` · GPS ${day.lastLocationUpdate ? new Date(day.lastLocationUpdate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}`
                            : " · No GPS"}
                        </Text>
                      </View>
                    </View>
                    <View className="items-end">
                      <Text className="text-sm font-semibold text-foreground">
                        {day.jobs.length} job{day.jobs.length === 1 ? "" : "s"}
                      </Text>
                      {lateCount > 0 && (
                        <Text className="text-xs font-bold" style={{ color: LATE_COLOR }}>
                          {lateCount} LATE
                        </Text>
                      )}
                      {/* Phase 7: day route view for this technician. */}
                      {day.jobs.length > 0 && (
                        <Pressable
                          onPress={() =>
                            router.push(
                              `/integrations/route?date=${dateKey}&technicianId=${day.technicianId}` as any,
                            )
                          }
                          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                          className="bg-primary/10 px-3 py-1 rounded-full mt-1"
                        >
                          <Text className="text-xs font-semibold text-primary">Route</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>

                  {day.jobs.length === 0 ? (
                    <Text className="text-sm text-muted px-4 py-3">No jobs today.</Text>
                  ) : (
                    day.jobs.map((job) => (
                      <Pressable
                        key={job.id}
                        onPress={() => openJob(job)}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className="flex-row items-center px-4 py-3 border-t border-border"
                      >
                        <View
                          className="w-1 rounded-full mr-3"
                          style={{
                            height: 36,
                            backgroundColor: job.late
                              ? LATE_COLOR
                              : TECH_STATUS_COLORS[day.technicianStatus] ?? colors.primary,
                          }}
                        />
                        <View className="flex-1">
                          <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                            {job.title}
                          </Text>
                          <Text className="text-xs text-muted mt-0.5">
                            {job.clientName ?? "Unknown Client"}
                            {job.address ? ` · ${job.address}` : ""}
                          </Text>
                          {/* Phase 7: per-job calendar sync / address
                              validation — renders only when the backend
                              attached the fields. */}
                          <JobIntegrationBadges job={job} />
                        </View>
                        <View className="items-end ml-2">
                          <Text className="text-xs text-muted">
                            {formatTimeLabel(job.scheduledStartTime)}–{formatTimeLabel(job.scheduledEndTime)}
                          </Text>
                          {job.late ? (
                            <Text className="text-xs font-bold mt-0.5" style={{ color: LATE_COLOR }}>
                              LATE{job.minutesLate > 0 ? ` ${job.minutesLate}m` : ""}
                            </Text>
                          ) : (
                            <Text className="text-xs text-muted capitalize mt-0.5">
                              {job.status.replace("_", " ")}
                            </Text>
                          )}
                        </View>
                      </Pressable>
                    ))
                  )}
                </View>
              );
            })}
          </View>

          {/* Unassigned queue */}
          {unassigned.length > 0 && (
            <View className="px-4 mt-1">
              <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                Unassigned ({unassigned.length})
              </Text>
              {unassigned.map((job) => (
                <Pressable
                  key={job.id}
                  onPress={() => openJob(job)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-surface rounded-xl p-4 border border-border mb-3"
                >
                  <Text className="text-base font-semibold text-foreground">{job.title}</Text>
                  <Text className="text-sm text-muted mt-1">
                    {job.clientName ?? "Unknown Client"}
                    {job.scheduledDate
                      ? ` · ${new Date(job.scheduledDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${formatTimeLabel(job.scheduledStartTime)}`
                      : " · No date set"}
                  </Text>
                  <Text className="text-xs text-warning font-semibold mt-2">
                    Assign from the Schedule tab →
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          <View className="h-24" />
        </ScrollView>
      )}
    </ScreenContainer>
  );
}
