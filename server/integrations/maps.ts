/**
 * Phase 7 — Google Maps adapter (geocoding + Distance Matrix + route ordering).
 *
 * Real fetch-based client (Phase 2 proxy lesson). When unconfigured it
 * returns an honest `not_configured` error — it NEVER invents
 * coordinates. No API key exists yet (see
 * hidden_files/phase7-credentials-needed.md).
 *
 * Route ordering is pure math over a Distance Matrix result
 * (nearest-neighbour from the start point), so it is unit-testable
 * without a key or network. Stops that could not be geocoded keep their
 * input order at the end of the route with travelSeconds null — the
 * response says so instead of silently dropping them.
 */

import { GOOGLE_MAPS_API_BASE } from "./config";
import type { FetchFn } from "./quickbooks";

export interface GeocodeResult {
  formattedAddress: string;
  latitude: number;
  longitude: number;
  placeId?: string;
}

export interface GeocodeOptions {
  apiKey: string;
  address: string;
  fetchImpl?: FetchFn;
}

/** Geocode one address. Returns null when Google finds no match (not an error — the address is just unknown). */
export async function geocodeAddress(opts: GeocodeOptions): Promise<GeocodeResult | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = new URL(`${GOOGLE_MAPS_API_BASE}/geocode/json`);
  url.searchParams.set("address", opts.address);
  url.searchParams.set("key", opts.apiKey);
  const res = await fetchImpl(url.toString(), { method: "GET" });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Maps geocode failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const json = (await res.json()) as {
    status: string;
    error_message?: string;
    results?: { formatted_address: string; place_id?: string; geometry: { location: { lat: number; lng: number } } }[];
  };
  if (json.status === "ZERO_RESULTS") return null;
  if (json.status !== "OK") {
    throw new Error(`Google Maps geocode failed: ${json.status}${json.error_message ? ` — ${json.error_message}` : ""}`);
  }
  const first = json.results?.[0];
  if (!first) return null;
  return {
    formattedAddress: first.formatted_address,
    latitude: first.geometry.location.lat,
    longitude: first.geometry.location.lng,
    placeId: first.place_id,
  };
}

export interface DistanceMatrixOptions {
  apiKey: string;
  origins: { lat: number; lng: number }[];
  destinations: { lat: number; lng: number }[];
  fetchImpl?: FetchFn;
}

/**
 * Distance Matrix: durations (seconds) + distances (metres) between every
 * origin and destination. Returns the raw matrix; route ordering is the
 * pure function below.
 */
export async function distanceMatrix(opts: DistanceMatrixOptions): Promise<{
  durationsSeconds: (number | null)[][];
  distancesMeters: (number | null)[][];
}> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = new URL(`${GOOGLE_MAPS_API_BASE}/distancematrix/json`);
  const latLng = (p: { lat: number; lng: number }) => `${p.lat},${p.lng}`;
  url.searchParams.set("origins", opts.origins.map(latLng).join("|"));
  url.searchParams.set("destinations", opts.destinations.map(latLng).join("|"));
  url.searchParams.set("key", opts.apiKey);
  const res = await fetchImpl(url.toString(), { method: "GET" });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google Maps distance matrix failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const json = (await res.json()) as {
    status: string;
    error_message?: string;
    rows?: { elements: { status: string; duration?: { value: number }; distance?: { value: number } }[] }[];
  };
  if (json.status !== "OK") {
    throw new Error(`Google Maps distance matrix failed: ${json.status}${json.error_message ? ` — ${json.error_message}` : ""}`);
  }
  const durationsSeconds = (json.rows ?? []).map((row) =>
    row.elements.map((el) => (el.status === "OK" && el.duration ? el.duration.value : null)),
  );
  const distancesMeters = (json.rows ?? []).map((row) =>
    row.elements.map((el) => (el.status === "OK" && el.distance ? el.distance.value : null)),
  );
  return { durationsSeconds, distancesMeters };
}

export interface RouteStopInput {
  /** Caller-side id (job id) so the ordered result maps back. */
  id: number;
  label: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
}

export interface OrderedRouteStop extends RouteStopInput {
  /** Seconds of travel from the previous stop (null for the first stop, or when the leg is unknown). */
  travelSecondsFromPrevious: number | null;
  /** Distance in metres from the previous stop (null when unknown). */
  distanceMetersFromPrevious: number | null;
}

/**
 * Pure nearest-neighbour ordering over a duration matrix.
 * `durations[i][j]` = seconds from stop i to stop j (index 0 is the start
 * point — the depot / business address — not a stop). Stops with no
 * matrix row (ungeocoded) are appended last in input order with null
 * travel times. Returns the ordered stops with per-leg travel times.
 */
export function orderStopsByMatrix(
  stops: RouteStopInput[],
  durationsSeconds: (number | null)[][],
  distancesMeters?: (number | null)[][],
): OrderedRouteStop[] {
  const geocoded = stops.filter((s) => s.latitude !== null && s.longitude !== null);
  const ungeocoded = stops.filter((s) => s.latitude === null || s.longitude === null);
  const ordered: OrderedRouteStop[] = [];
  // Matrix rows: row 0 = start point, rows 1..n = geocoded stops in
  // input order; columns likewise (col 0 = start, cols 1..n = stops).
  const remaining = new Set(geocoded.map((_, i) => i));
  let current = 0; // start point
  let first = true;
  while (remaining.size > 0) {
    let best: number | null = null;
    let bestDuration: number | null = null;
    for (const idx of remaining) {
      const d = durationsSeconds[current]?.[idx + 1] ?? null;
      if (d === null) continue;
      if (bestDuration === null || d < bestDuration) {
        best = idx;
        bestDuration = d;
      }
    }
    if (best === null) {
      // No reachable leg from here (matrix gaps) — take the first
      // remaining stop in input order with an unknown leg.
      best = [...remaining].sort((a, b) => a - b)[0];
      bestDuration = null;
    }
    const stop = geocoded[best];
    ordered.push({
      ...stop,
      travelSecondsFromPrevious: first ? null : bestDuration,
      distanceMetersFromPrevious:
        first || bestDuration === null ? null : (distancesMeters?.[current]?.[best + 1] ?? null),
    });
    remaining.delete(best);
    current = best + 1;
    first = false;
  }
  for (const stop of ungeocoded) {
    ordered.push({ ...stop, travelSecondsFromPrevious: null, distanceMetersFromPrevious: null });
  }
  return ordered;
}

/** Total travel seconds of an ordered route (legs with unknown time are skipped, not zeroed). */
export function totalRouteSeconds(ordered: OrderedRouteStop[]): { totalSeconds: number; unknownLegs: number } {
  let totalSeconds = 0;
  let unknownLegs = 0;
  for (const stop of ordered) {
    if (stop.travelSecondsFromPrevious === null) {
      if (ordered.indexOf(stop) !== 0) unknownLegs += 1;
    } else {
      totalSeconds += stop.travelSecondsFromPrevious;
    }
  }
  return { totalSeconds, unknownLegs };
}
