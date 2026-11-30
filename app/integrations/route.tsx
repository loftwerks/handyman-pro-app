/**
 * Day route view (Phase 7) — the technician's day as a driving route.
 *
 * Data: the day's jobs come from the landed schedule.range; ordering +
 * travel legs come from integrations.dayRoute when Maps is configured.
 * When Maps is not connected the stops are shown in scheduled order
 * with an honest "route ordering unavailable" banner — travel times
 * are absent, never invented. When the integrations router has not
 * landed on the running server, the same scheduled-order fallback is
 * used and the banner says the route API is not deployed yet.
 *
 * Route: /integrations/route?date=YYYY-MM-DD&technicianId=<id>
 * (technicianId optional — without it, all of the day's jobs).
 * Linked from the dispatch board (per technician) and My Day.
 */
import {
  ScrollView,
  Text,
  View,
  Pressable,
  ActivityIndicator,
  Linking,
  Alert,
} from "react-native";
import { useMemo } from "react";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { localDateKey } from "@/lib/schedule";
import {
  formatRouteDistanceMeters,
  formatTravelSeconds,
  useDayRoute,
  type DayRouteStop,
  type ScheduleJobWithIntegrations,
} from "@/lib/phase7";
import { AddressValidationBadge } from "@/components/integration-status-badge";

function openDirections(address: string | null): void {
  if (!address) {
    Alert.alert("No Address", "This stop has no address to navigate to.");
    return;
  }
  void Linking.openURL(
    `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`,
  ).catch(() => Alert.alert("Cannot Open Maps", "Could not open directions on this device."));
}

export default function DayRouteScreen() {
  const router = useRouter();
  const { date, technicianId } = useLocalSearchParams<{
    date?: string;
    technicianId?: string;
  }>();
  const colors = useColors();

  const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDateKey(new Date());
  const techId = technicianId ? parseInt(technicianId, 10) : null;

  const rangeQuery = trpc.schedule.range.useQuery({
    startDate: dateKey,
    endDate: dateKey,
    technicianId: techId ?? undefined,
  });
  const techniciansQuery = trpc.technicians.list.useQuery();
  const { route, routerAvailable, isLoading: routeLoading } = useDayRoute(
    dateKey,
    techId,
  );

  const jobs = useMemo(() => rangeQuery.data?.jobs ?? [], [rangeQuery.data]);
  const jobsById = useMemo(() => {
    const map = new Map<number, ScheduleJobWithIntegrations>();
    for (const job of jobs) map.set(job.id, job);
    return map;
  }, [jobs]);

  const techName = useMemo(() => {
    if (techId === null) return null;
    return techniciansQuery.data?.find((t) => t.id === techId)?.name ?? null;
  }, [techniciansQuery.data, techId]);

  // Stops: the backend route when it exists, else the day's jobs in
  // scheduled order (the honest fallback — never an invented order).
  // Route stops carry a combined "title — client" label; merge the
  // real title / client / times from schedule.range when available.
  const stops: DayRouteStop[] = useMemo(() => {
    if (route && route.stops.length > 0) {
      return route.stops.map((stop) => {
        const job = jobsById.get(stop.jobId);
        return {
          ...stop,
          title: job?.title ?? stop.title,
          clientName: job?.clientName ?? stop.clientName,
          scheduledStartTime: job?.scheduledStartTime ?? stop.scheduledStartTime,
          scheduledEndTime: job?.scheduledEndTime ?? stop.scheduledEndTime,
        };
      });
    }
    return [...jobs]
      .sort((a, b) =>
        (a.scheduledStartTime ?? "").localeCompare(b.scheduledStartTime ?? ""),
      )
      .map((job, i) => ({
        jobId: job.id,
        order: i + 1,
        title: job.title,
        address: job.address,
        clientName: job.clientName,
        scheduledStartTime: job.scheduledStartTime,
        scheduledEndTime: job.scheduledEndTime,
        travelSecondsFromPrevious: null,
        distanceMetersFromPrevious: null,
      }));
  }, [route, jobs, jobsById]);

  const mapsConfigured = route?.mapsConfigured ?? false;
  const orderedByRoute = route !== null && route.orderedBy === "route" && mapsConfigured;
  const loading = rangeQuery.isLoading || routeLoading;

  const totalTravel = route?.totalTravelSeconds
    ? formatTravelSeconds(route.totalTravelSeconds)
    : null;
  const totalDistance = route?.totalDistanceMeters
    ? formatRouteDistanceMeters(route.totalDistanceMeters)
    : null;

  const dayLabel = new Date(`${dateKey}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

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
        <Text className="text-lg font-semibold text-foreground">Day Route</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 py-4">
          <Text className="text-base font-semibold text-foreground">{dayLabel}</Text>
          {techName && <Text className="text-sm text-muted mt-1">{techName}</Text>}
          <Text className="text-sm text-muted mt-1">
            {stops.length} stop{stops.length === 1 ? "" : "s"}
            {totalTravel ? ` · ${totalTravel} driving` : ""}
            {totalDistance ? ` · ${totalDistance}` : ""}
          </Text>

          {techId === null ? (
            <View className="bg-warning/10 border border-warning/30 rounded-xl p-4 mt-4">
              <Text className="text-sm font-semibold" style={{ color: colors.warning }}>
                No technician selected
              </Text>
              <Text className="text-sm text-foreground mt-1">
                Route ordering is per technician. Stops below are in scheduled
                order — open the route from the dispatch board or My Day for
                driving order and travel times.
              </Text>
            </View>
          ) : !routerAvailable ? (
            <View className="bg-warning/10 border border-warning/30 rounded-xl p-4 mt-4">
              <Text className="text-sm font-semibold" style={{ color: colors.warning }}>
                Route API not deployed yet
              </Text>
              <Text className="text-sm text-foreground mt-1">
                The integrations router has not landed on the running server, so no
                route ordering or travel times can be fetched. Stops below are in
                scheduled order.
              </Text>
            </View>
          ) : !mapsConfigured ? (
            <View className="bg-warning/10 border border-warning/30 rounded-xl p-4 mt-4">
              <Text className="text-sm font-semibold" style={{ color: colors.warning }}>
                Maps not connected — route ordering unavailable
              </Text>
              <Text className="text-sm text-foreground mt-1">
                Stops below are in scheduled order. Driving order and travel times
                need a Google Maps API key in server env (see Integrations).
              </Text>
            </View>
          ) : (
            <View className="bg-success/10 border border-success/30 rounded-xl p-4 mt-4">
              <Text className="text-sm font-semibold" style={{ color: colors.success }}>
                Route ordered by Maps
              </Text>
              <Text className="text-sm text-foreground mt-1">
                Stops are ordered for driving, with travel times from Google Maps.
                {route?.note ? ` ${route.note}` : ""}
              </Text>
            </View>
          )}

          {loading ? (
            <View className="py-12 items-center">
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : stops.length === 0 ? (
            <View className="py-12 items-center px-8">
              <IconSymbol name="calendar" size={48} color={colors.muted} />
              <Text className="text-base text-muted mt-3 text-center">
                No jobs scheduled for this day
              </Text>
            </View>
          ) : (
            <View className="mt-4">
              {stops.map((stop) => {
                const job = jobsById.get(stop.jobId);
                const travel = formatTravelSeconds(stop.travelSecondsFromPrevious);
                const distance = formatRouteDistanceMeters(
                  stop.distanceMetersFromPrevious,
                );
                return (
                  <View key={stop.jobId}>
                    {stop.order > 1 && orderedByRoute && (travel || distance) && (
                      <View className="flex-row items-center pl-5 py-1">
                        <Text className="text-xs text-muted">
                          ↓ {travel ?? ""}
                          {travel && distance ? " · " : ""}
                          {distance ?? ""}
                          {travel || distance ? " drive" : ""}
                        </Text>
                      </View>
                    )}
                    <Pressable
                      onPress={() => router.push(`/requests/${stop.jobId}` as any)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className="bg-surface rounded-xl border border-border p-4 mb-3"
                    >
                      <View className="flex-row items-start">
                        <View className="w-8 h-8 rounded-full bg-primary items-center justify-center mr-3">
                          <Text className="text-white text-sm font-bold">{stop.order}</Text>
                        </View>
                        <View className="flex-1">
                          <Text className="text-base font-semibold text-foreground">
                            {stop.title ?? `Job #${stop.jobId}`}
                          </Text>
                          <Text className="text-sm text-muted mt-0.5">
                            {stop.clientName ?? "Unknown Client"}
                            {stop.scheduledStartTime
                              ? ` · ${stop.scheduledStartTime}${stop.scheduledEndTime ? `–${stop.scheduledEndTime}` : ""}`
                              : ""}
                          </Text>
                          {stop.address ? (
                            <Text className="text-sm text-foreground mt-1">{stop.address}</Text>
                          ) : null}
                          {job?.addressValidation ? (
                            <View className="mt-1">
                              <AddressValidationBadge
                                validation={job.addressValidation}
                              />
                            </View>
                          ) : null}
                        </View>
                      </View>
                      <Pressable
                        onPress={() => openDirections(stop.address)}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className="bg-primary/10 py-2 rounded-full items-center mt-3"
                      >
                        <Text className="text-sm font-semibold text-primary">
                          Directions
                        </Text>
                      </Pressable>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
