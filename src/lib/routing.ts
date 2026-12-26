import type {
  Apartment,
  CachedRoutesMap,
  Destination,
  RouteProfile,
} from '../types/index.ts';
import { buildRoutePoints, haversineDistanceM } from './gradient.ts';
import { sampleElevations } from './terrarium.ts';

const OSRM_FOOT_URL = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';
const WALKING_SPEED_MPS = 1.35;

const routeMemoCache = new Map<string, RouteProfile>();

export function clearRoutingCache(): void {
  routeMemoCache.clear();
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted'))
  );
}

function coordMemoKey(
  apt: Pick<Apartment, 'lng' | 'lat'>,
  dest: Pick<Destination, 'lng' | 'lat'>,
): string {
  return `${apt.lng.toFixed(5)},${apt.lat.toFixed(5)}->${dest.lng.toFixed(5)},${dest.lat.toFixed(5)}`;
}

/**
 * Resamples a polyline: skips intermediate vertices closer than minStepM to the previous kept vertex,
 * preserves exact start and end coordinates, and subdivides segments longer than stepM evenly.
 */
export function resampleLineString(
  coords: [number, number][],
  stepM = 22,
  minStepM = 3,
): [number, number][] {
  if (coords.length <= 1) {
    return coords.map(([lng, lat]) => [lng, lat]);
  }

  const filtered: [number, number][] = [[coords[0][0], coords[0][1]]];
  for (let i = 1; i < coords.length - 1; i++) {
    const prev = filtered[filtered.length - 1];
    const curr = coords[i];
    if (haversineDistanceM(prev[0], prev[1], curr[0], curr[1]) >= minStepM) {
      filtered.push([curr[0], curr[1]]);
    }
  }

  const endCoord: [number, number] = [
    coords[coords.length - 1][0],
    coords[coords.length - 1][1],
  ];
  filtered.push(endCoord);

  if (filtered.length >= 3) {
    const penult = filtered[filtered.length - 2];
    if (haversineDistanceM(penult[0], penult[1], endCoord[0], endCoord[1]) < minStepM) {
      filtered.splice(filtered.length - 2, 1);
    }
  }

  const resampled: [number, number][] = [filtered[0]];
  for (let i = 0; i < filtered.length - 1; i++) {
    const [lng1, lat1] = filtered[i];
    const [lng2, lat2] = filtered[i + 1];
    const segLen = haversineDistanceM(lng1, lat1, lng2, lat2);

    if (segLen > stepM && stepM > 0) {
      const steps = Math.ceil(segLen / stepM);
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        resampled.push([lng1 + (lng2 - lng1) * t, lat1 + (lat2 - lat1) * t]);
      }
    } else {
      resampled.push([lng2, lat2]);
    }
  }

  return resampled;
}

/**
 * Builds a synchronous straight-line RouteProfile with flat 0m elevation
 * for immediate provisional rendering while asynchronous routing/elevation loads.
 */
export function buildProvisionalStraightRoute(
  apartment: Apartment,
  destination: Destination,
): RouteProfile {
  const coords = resampleLineString(
    [
      [apartment.lng, apartment.lat],
      [destination.lng, destination.lat],
    ],
    22,
    3,
  );
  const samples = coords.map(([lng, lat]) => ({ lng, lat, elevationM: 0 }));
  const built = buildRoutePoints(samples);
  const durationSec = Math.round(built.distanceM / WALKING_SPEED_MPS);

  return {
    apartmentId: apartment.id,
    destinationId: destination.id,
    distanceM: built.distanceM,
    durationSec,
    coordinates: coords,
    points: built.points,
    outboundAscentM: built.outboundAscentM,
    outboundDescentM: built.outboundDescentM,
    returnAscentM: built.returnAscentM,
    returnDescentM: built.returnDescentM,
    peakGradePct: built.peakGradePct,
    steepDistance6PctM: built.steepDistance6PctM,
    steepDistance10PctM: built.steepDistance10PctM,
    source: 'fallback-straight',
  };
}

/** False when every height is exactly 0 m, which means the elevation service did not answer. */
export function hasElevation(route: RouteProfile): boolean {
  return route.points.some((p) => p.elevationM !== 0);
}

/**
 * Resolves a walking RouteProfile for an apartment -> destination pair:
 * 1. Pre-computed static cache (for preset apartment & preset destination pairs)
 * 2. In-memory coordinate memoization cache
 * 3. Live OSRM Foot router + Z15 Terrarium / Open-Meteo elevation sampling
 * 4. Straight-line resampled fallback (with elevation sampling or flat offline fallback)
 */
export async function getRouteProfile(
  apartment: Apartment,
  destination: Destination,
  cachedRoutes: CachedRoutesMap,
  signal?: AbortSignal,
): Promise<RouteProfile> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const staticKey = `${apartment.id}::${destination.id}`;
  if (!apartment.isCustom && destination.category !== 'custom') {
    const precomputed = cachedRoutes[staticKey];
    if (precomputed) {
      return precomputed;
    }
  }

  const memoKey = coordMemoKey(apartment, destination);
  const memoized = routeMemoCache.get(memoKey);
  if (memoized) {
    return {
      ...memoized,
      apartmentId: apartment.id,
      destinationId: destination.id,
    };
  }

  try {
    if (typeof fetch === 'undefined') {
      throw new Error('fetch is unavailable');
    }

    const url = `${OSRM_FOOT_URL}/${apartment.lng},${apartment.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new Error(`OSRM routing failed with HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      routes?: Array<{
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: [number, number][] };
      }>;
    };

    const route = payload.routes?.[0];
    const rawCoords = route?.geometry?.coordinates;
    if (!rawCoords || rawCoords.length < 2) {
      throw new Error('OSRM returned empty route geometry');
    }

    const resampled = resampleLineString(rawCoords, 22, 3);
    const elevations = await sampleElevations(resampled);
    if (signal?.aborted) {
      throw createAbortError();
    }

    const samples = resampled.map(([lng, lat], idx) => ({
      lng,
      lat,
      elevationM: elevations[idx] ?? 0,
    }));
    const built = buildRoutePoints(samples);
    const distanceM =
      built.distanceM > 0
        ? built.distanceM
        : typeof route?.distance === 'number'
          ? route.distance
          : 0;
    const durationSec =
      typeof route?.duration === 'number' && route.duration > 0
        ? Math.round(route.duration)
        : Math.round(distanceM / WALKING_SPEED_MPS);

    const profile: RouteProfile = {
      apartmentId: apartment.id,
      destinationId: destination.id,
      distanceM,
      durationSec,
      coordinates: resampled,
      points: built.points,
      outboundAscentM: built.outboundAscentM,
      outboundDescentM: built.outboundDescentM,
      returnAscentM: built.returnAscentM,
      returnDescentM: built.returnDescentM,
      peakGradePct: built.peakGradePct,
      steepDistance6PctM: built.steepDistance6PctM,
      steepDistance10PctM: built.steepDistance10PctM,
      source: 'osrm-live',
    };

    if (hasElevation(profile)) routeMemoCache.set(memoKey, profile);
    return profile;
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      throw err instanceof Error ? err : createAbortError();
    }

    const straightCoords = resampleLineString(
      [
        [apartment.lng, apartment.lat],
        [destination.lng, destination.lat],
      ],
      22,
      3,
    );

    let elevations: number[];
    try {
      elevations = await sampleElevations(straightCoords);
    } catch {
      elevations = new Array<number>(straightCoords.length).fill(0);
    }

    if (signal?.aborted) {
      throw createAbortError();
    }

    const samples = straightCoords.map(([lng, lat], idx) => ({
      lng,
      lat,
      elevationM: elevations[idx] ?? 0,
    }));
    const built = buildRoutePoints(samples);

    return {
      apartmentId: apartment.id,
      destinationId: destination.id,
      distanceM: built.distanceM,
      durationSec: Math.round(built.distanceM / WALKING_SPEED_MPS),
      coordinates: straightCoords,
      points: built.points,
      outboundAscentM: built.outboundAscentM,
      outboundDescentM: built.outboundDescentM,
      returnAscentM: built.returnAscentM,
      returnDescentM: built.returnDescentM,
      peakGradePct: built.peakGradePct,
      steepDistance6PctM: built.steepDistance6PctM,
      steepDistance10PctM: built.steepDistance10PctM,
      source: 'fallback-straight',
    };
  }
}
