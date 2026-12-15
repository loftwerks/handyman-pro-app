/**
 * GPS Tracking — real map (Phase 3).
 *
 * react-native-maps MapView with markers for technicians (those with
 * lat/lng, coloured by status) and job sites (serviceRequests with
 * lat/lng). No Google Maps API key is needed inside Expo Go.
 * The maps import is platform-guarded (native only): react-native-maps
 * has no web implementation and its static import crashes the web SSR
 * route validation. On web the screen shows the lists + a note.
 *
 * Device location is FOREGROUND ONLY, while this screen is open:
 * expo-location requests foreground permission, watches position, and
 * posts the logged-in technician's own location to
 * technicians.updateLocation, throttled to ~30s or a >100m move.
 * Nothing is tracked in the background and nothing is posted for a
 * user with no linked technician record. Permission denied or no
 * coordinates anywhere → clear message + lists below the map, no crash.
 */
import { useEffect, useRef, useState, useCallback } from "react";
import {
  Text,
  View,
  Pressable,
  ActivityIndicator,
  ScrollView,
  RefreshControl,
  Linking,
  Alert,
} from "react-native";
import { useRouter } from "expo-router";
import { Platform } from "react-native";
import type { Region } from "react-native-maps";
import * as Location from "expo-location";

// react-native-maps has no web implementation: its native codegen specs
// crash the web SSR route validation (codegenNativeComponent is not a
// function in react-native-web). Load it only on native; on web the
// screen shows the lists + a note instead of a map. The `Region` type
// import above is type-only and erased at compile time, so it is safe.
declare const require: (id: string) => any;
let MapView: any = null;
let Marker: any = null;
if (Platform.OS !== "web") {
  const maps = require("react-native-maps");
  MapView = maps.default;
  Marker = maps.Marker;
}

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isGoogleMapsConfigured } from "@/lib/maps";

const DETROIT_REGION: Region = {
  latitude: 42.3314,
  longitude: -83.0458,
  latitudeDelta: 0.18,
  longitudeDelta: 0.18,
};

const STATUS_COLORS: Record<string, string> = {
  available: "#22C55E",
  on_job: "#1E3A5F",
  off_duty: "#6B7280",
  break: "#F59E0B",
};

const STATUS_LABELS: Record<string, string> = {
  available: "Available",
  on_job: "On Job",
  off_duty: "Off Duty",
  break: "On Break",
};

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function openDirections(lat: number, lng: number, label?: string) {
  const dest = `${lat},${lng}`;
  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${label ? `&destination_place_id=${encodeURIComponent(label)}` : ""}`;
  void Linking.openURL(url).catch(() =>
    Alert.alert("Cannot Open Maps", "Could not open directions on this device.")
  );
}

export default function GPSTrackingScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);
  const [locationStatus, setLocationStatus] = useState<
    "unknown" | "granted" | "denied" | "unavailable"
  >("unknown");
  const [deviceLocation, setDeviceLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [region, setRegion] = useState<Region | null>(null);

  const { data: technicians, isLoading, refetch } = trpc.technicians.list.useQuery();
  const { data: jobs } = trpc.requests.list.useQuery();
  const me = trpc.auth.me.useQuery();
  const updateLocation = trpc.technicians.updateLocation.useMutation();

  const lastPosted = useRef<{ latitude: number; longitude: number; at: number } | null>(null);
  const ownTechId = me.data
    ? technicians?.find((t) => t.userId === me.data?.id)?.id ?? null
    : null;

  // Foreground-only location: request permission + watch while this
  // screen is mounted; the subscription is removed on unmount.
  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let cancelled = false;

    const start = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (cancelled) return;
        if (status !== "granted") {
          setLocationStatus("denied");
          return;
        }
        setLocationStatus("granted");
        const current = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (cancelled) return;
        const coords = {
          latitude: current.coords.latitude,
          longitude: current.coords.longitude,
        };
        setDeviceLocation(coords);
        setRegion({ ...coords, latitudeDelta: 0.12, longitudeDelta: 0.12 });

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 30000,
            distanceInterval: 50,
          },
          (loc) => {
            const next = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
            setDeviceLocation(next);
            // Throttled post of the OWN technician record only:
            // first fix, then ~30s elapsed or a >100m move.
            if (ownTechId == null) return;
            const last = lastPosted.current;
            const now = Date.now();
            const moved =
              !last || distanceMeters(last.latitude, last.longitude, next.latitude, next.longitude) > 100;
            const stale = !last || now - last.at > 30000;
            if (moved || stale) {
              lastPosted.current = { ...next, at: now };
              updateLocation.mutate({
                id: ownTechId,
                latitude: String(next.latitude),
                longitude: String(next.longitude),
              });
            }
          }
        );
      } catch {
        if (!cancelled) setLocationStatus("unavailable");
      }
    };

    void start();
    return () => {
      cancelled = true;
      subscription?.remove();
    };
    // ownTechId is intentionally read inside the watcher callback via
    // closure refresh: re-subscribe when it resolves so posting starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownTechId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const techsWithLocation =
    technicians?.filter((t) => t.currentLatitude && t.currentLongitude) ?? [];
  const jobsWithLocation =
    jobs?.filter((j) => j.latitude && j.longitude && j.status !== "cancelled") ?? [];
  const jobsWithoutLocation =
    jobs?.filter((j) => (!j.latitude || !j.longitude) && j.status !== "cancelled") ?? [];
  const techsWithoutLocation =
    technicians?.filter((t) => !t.currentLatitude || !t.currentLongitude) ?? [];
  const activeTechnicians = technicians?.filter((t) => t.status !== "off_duty") ?? [];

  const initialRegion =
    region ??
    (techsWithLocation[0]
      ? {
          latitude: parseFloat(techsWithLocation[0].currentLatitude as string),
          longitude: parseFloat(techsWithLocation[0].currentLongitude as string),
          latitudeDelta: 0.15,
          longitudeDelta: 0.15,
        }
      : jobsWithLocation[0]
        ? {
            latitude: parseFloat(jobsWithLocation[0].latitude as string),
            longitude: parseFloat(jobsWithLocation[0].longitude as string),
            latitudeDelta: 0.15,
            longitudeDelta: 0.15,
          }
        : DETROIT_REGION);

  // No Google Maps API key is configured yet (see lib/maps.ts): creating
  // a MapView without one throws IllegalStateException and kills the app,
  // so render the placeholder instead. The lists below still work.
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
        <Text className="text-lg font-semibold text-foreground">GPS Tracking</Text>
        <View className="w-10" />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {/* Real map (native only — react-native-maps has no web build) */}
        {mapsAvailable ? (
          <View className="mx-4 mt-4 rounded-xl border border-border overflow-hidden" style={{ height: 320 }}>
            <MapView
              style={{ flex: 1 }}
              initialRegion={initialRegion}
              showsUserLocation={locationStatus === "granted"}
              showsMyLocationButton
            >
              {techsWithLocation.map((tech) => (
                <Marker
                  key={`tech-${tech.id}`}
                  coordinate={{
                    latitude: parseFloat(tech.currentLatitude as string),
                    longitude: parseFloat(tech.currentLongitude as string),
                  }}
                  title={tech.name}
                  description={`${STATUS_LABELS[tech.status] ?? tech.status}${tech.lastLocationUpdate ? ` · ${new Date(tech.lastLocationUpdate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`}
                  pinColor={STATUS_COLORS[tech.status] ?? "#1E3A5F"}
                  onCalloutPress={() => router.push(`/technicians/${tech.id}` as any)}
                />
              ))}
              {jobsWithLocation.map((job) => (
                <Marker
                  key={`job-${job.id}`}
                  coordinate={{
                    latitude: parseFloat(job.latitude as string),
                    longitude: parseFloat(job.longitude as string),
                  }}
                  title={job.title}
                  description={`${job.address ?? ""} — tap for directions`}
                  pinColor="#F59E0B"
                  onCalloutPress={() =>
                    openDirections(
                      parseFloat(job.latitude as string),
                      parseFloat(job.longitude as string),
                      job.title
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
                The live map is available on the mobile app. Technician and job
                locations are listed below.
              </Text>
            ) : (
              <Text className="text-sm text-muted mt-1">
                Maps unavailable — a Google Maps API key is needed. Technician
                and job locations are listed below.
              </Text>
            )}
          </View>
        )}

        {locationStatus === "denied" && (
          <View className="mx-4 mt-3 bg-warning/10 rounded-xl p-4 border border-warning/30">
            <Text className="text-sm font-semibold" style={{ color: colors.warning }}>
              Location permission denied
            </Text>
            <Text className="text-sm text-foreground mt-1">
              Your device location is not shown and will not be shared. Technician and job
              markers below still work. Enable location permission in system settings to
              see yourself on the map.
            </Text>
          </View>
        )}
        {locationStatus === "unavailable" && (
          <View className="mx-4 mt-3 bg-warning/10 rounded-xl p-4 border border-warning/30">
            <Text className="text-sm text-muted">
              Device location is unavailable right now. Saved technician and job locations
              are still shown below.
            </Text>
          </View>
        )}
        {ownTechId == null && locationStatus === "granted" && (
          <Text className="text-xs text-muted mx-4 mt-2">
            No technician record is linked to your login, so your location is shown on
            this map only and is not posted to any technician.
          </Text>
        )}
        {deviceLocation && ownTechId != null && (
          <Text className="text-xs text-muted mx-4 mt-2">
            Sharing your location as technician #{ownTechId} while this screen is open
            (throttled to ~30s / 100m). Closes when you leave the map.
          </Text>
        )}

        {/* Stats Bar */}
        <View className="mx-4 mt-3 bg-surface rounded-xl border border-border flex-row">
          <View className="flex-1 py-3 items-center border-r border-border">
            <Text className="text-2xl font-bold text-foreground">{technicians?.length || 0}</Text>
            <Text className="text-xs text-muted">Total</Text>
          </View>
          <View className="flex-1 py-3 items-center border-r border-border">
            <Text className="text-2xl font-bold text-success">{activeTechnicians.length}</Text>
            <Text className="text-xs text-muted">Active</Text>
          </View>
          <View className="flex-1 py-3 items-center border-r border-border">
            <Text className="text-2xl font-bold text-primary">{techsWithLocation.length}</Text>
            <Text className="text-xs text-muted">GPS On</Text>
          </View>
          <View className="flex-1 py-3 items-center">
            <Text className="text-2xl font-bold text-primary">{jobsWithLocation.length}</Text>
            <Text className="text-xs text-muted">Job Sites</Text>
          </View>
        </View>

        {/* Technician list */}
        <View className="px-4 mt-4">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Technician Locations
          </Text>
          {isLoading ? (
            <View className="py-10 items-center">
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : technicians && technicians.length > 0 ? (
            technicians.map((tech) => {
              const hasLocation = tech.currentLatitude && tech.currentLongitude;
              return (
                <Pressable
                  key={tech.id}
                  onPress={() => router.push(`/technicians/${tech.id}` as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-surface rounded-xl p-4 border border-border mb-3"
                >
                  <View className="flex-row items-center">
                    <View
                      style={{ backgroundColor: (STATUS_COLORS[tech.status] ?? colors.primary) + "20" }}
                      className="w-12 h-12 rounded-full items-center justify-center mr-3"
                    >
                      <IconSymbol
                        name="person.fill"
                        size={24}
                        color={STATUS_COLORS[tech.status] ?? colors.primary}
                      />
                    </View>
                    <View className="flex-1">
                      <Text className="text-base font-semibold text-foreground">{tech.name}</Text>
                      <Text
                        style={{ color: STATUS_COLORS[tech.status] ?? colors.primary }}
                        className="text-sm mt-1"
                      >
                        {STATUS_LABELS[tech.status] ?? tech.status}
                      </Text>
                    </View>
                    <View className="items-end">
                      {hasLocation ? (
                        <Text className="text-xs text-success">GPS Active</Text>
                      ) : (
                        <Text className="text-xs text-muted">No GPS</Text>
                      )}
                      {tech.lastLocationUpdate && (
                        <Text className="text-xs text-muted mt-1">
                          {new Date(tech.lastLocationUpdate).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </Text>
                      )}
                    </View>
                  </View>
                  {hasLocation && (
                    <View className="mt-3 pt-3 border-t border-border flex-row items-center justify-between">
                      <Text className="text-xs text-muted">
                        {parseFloat(tech.currentLatitude as string).toFixed(6)},{" "}
                        {parseFloat(tech.currentLongitude as string).toFixed(6)}
                      </Text>
                      <Pressable
                        onPress={() =>
                          openDirections(
                            parseFloat(tech.currentLatitude as string),
                            parseFloat(tech.currentLongitude as string),
                            tech.name
                          )
                        }
                      >
                        <Text className="text-sm text-primary font-semibold">Navigate</Text>
                      </Pressable>
                    </View>
                  )}
                </Pressable>
              );
            })
          ) : (
            <View className="py-12 items-center">
              <IconSymbol name="location.fill" size={48} color={colors.muted} />
              <Text className="text-base text-muted mt-3">No technicians to track</Text>
            </View>
          )}
        </View>

        {/* Jobs on the map + unmapped jobs */}
        <View className="px-4 mt-2">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Job Sites ({jobsWithLocation.length})
          </Text>
          {jobsWithLocation.map((job) => (
            <Pressable
              key={job.id}
              onPress={() => router.push(`/requests/${job.id}` as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface rounded-xl p-4 border border-border mb-3 flex-row items-center"
            >
              <View className="flex-1">
                <Text className="text-base font-semibold text-foreground">{job.title}</Text>
                {job.address && <Text className="text-sm text-muted mt-1">{job.address}</Text>}
              </View>
              <Pressable
                onPress={() =>
                  openDirections(
                    parseFloat(job.latitude as string),
                    parseFloat(job.longitude as string),
                    job.title
                  )
                }
                className="bg-primary/10 px-3 py-2 rounded-full ml-2"
              >
                <Text className="text-sm text-primary font-semibold">Navigate</Text>
              </Pressable>
            </Pressable>
          ))}

          {jobsWithoutLocation.length > 0 && (
            <>
              <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-2">
                Jobs Without Map Coordinates ({jobsWithoutLocation.length})
              </Text>
              <Text className="text-xs text-muted mb-3">
                These jobs have no latitude/longitude saved, so they cannot be shown on
                the map. Add coordinates on the job to map them.
              </Text>
              {jobsWithoutLocation.map((job) => (
                <Pressable
                  key={job.id}
                  onPress={() => router.push(`/requests/${job.id}` as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-surface rounded-xl p-4 border border-border mb-3"
                >
                  <Text className="text-base font-semibold text-foreground">{job.title}</Text>
                  {job.address && <Text className="text-sm text-muted mt-1">{job.address}</Text>}
                </Pressable>
              ))}
            </>
          )}

          {techsWithoutLocation.length > 0 && (
            <Text className="text-xs text-muted mb-3">
              {techsWithoutLocation.length} technician
              {techsWithoutLocation.length === 1 ? "" : "s"} without GPS:{" "}
              {techsWithoutLocation.map((t) => t.name).join(", ")}
            </Text>
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
