import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Apartment,
  ApartmentEffortSummary,
  CachedRoutesMap,
  Destination,
  RouteProfile,
  StreetSlopeGeoJSON,
} from '../types';
import { BUILDINGS } from '../lib/buildings';
import { childcareNear, type Childcare, type ChildcareNear } from '../lib/childcare';
import { floodAt, type FloodData } from '../lib/flood';
import { computeSupermarketDistances, summarizeApartmentEffort } from '../lib/gradient';
import { computeNoiseProfile, type NoiseProfile } from '../lib/noise';
import { loadLocalPlaces, type Place } from '../lib/places';
import {
  buildNetwork,
  cachedDistancesFrom,
  networkToGeoJson,
  routeOnNetwork,
  snapAddress,
  snapToNetwork,
  walkDistanceTo,
  type Snap,
  type StreetNetwork,
  type StreetNetworkData,
} from '../lib/network';
import { getRouteProfile, hasElevation } from '../lib/routing';
import { useBatched } from '../lib/useBatched';
import type { FloodResults } from '../lib/useFlood';

const EMPTY_SLOPES: StreetSlopeGeoJSON = {
  type: 'FeatureCollection',
  features: [],
};

let streetNetworkPromise: Promise<{ network: StreetNetwork; slopes: StreetSlopeGeoJSON }> | null =
  null;

/** Deduplicated module-level loader so React.StrictMode never fetches 2.9 MB street-network.json twice */
export function loadStreetNetwork(): Promise<{
  network: StreetNetwork;
  slopes: StreetSlopeGeoJSON;
}> {
  streetNetworkPromise ??= fetch('./data/street-network.json')
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<StreetNetworkData>;
    })
    .then((data) => {
      const network = buildNetwork(data);
      return { network, slopes: networkToGeoJson(network) };
    })
    .catch((err) => {
      streetNetworkPromise = null;
      throw err;
    });
  return streetNetworkPromise;
}

const marketSnapCache = new WeakMap<StreetNetwork, Map<string, Snap | null>>();

function getMarketSnap(net: StreetNetwork, dest: Destination): Snap | null {
  let byId = marketSnapCache.get(net);
  if (!byId) {
    byId = new Map();
    marketSnapCache.set(net, byId);
  }
  if (byId.has(dest.id)) return byId.get(dest.id) ?? null;
  const snap = snapToNetwork(net, dest.lng, dest.lat);
  byId.set(dest.id, snap);
  return snap;
}

/** O(1) reverse-Dijkstra walking distance from an apartment to each supermarket */
export function supermarketDistances(
  net: StreetNetwork | null,
  apt: Apartment,
  destinations: Destination[],
): { id: string; distanceM: number }[] {
  const from = net && snapAddress(net, apt);
  if (net && from) {
    const reachable = destinations
      .filter((d) => d.category === 'supermarket')
      .map((d) => {
        const to = getMarketSnap(net, d);
        if (!to) return { id: d.id, distanceM: Infinity };
        const distFromMarket = cachedDistancesFrom(net, to);
        return { id: d.id, distanceM: walkDistanceTo(net, distFromMarket, to, from) };
      })
      .filter((d) => Number.isFinite(d.distanceM));
    if (reachable.length > 0) return reachable.sort((a, b) => a.distanceM - b.distanceM);
  }
  return computeSupermarketDistances(apt, destinations);
}

const superCache = new WeakMap<
  Apartment,
  { net: StreetNetwork; result: { id: string; distanceM: number }[] }
>();

function cachedSupermarkets(
  net: StreetNetwork,
  apt: Apartment,
  destinations: Destination[],
): { id: string; distanceM: number }[] {
  const hit = superCache.get(apt);
  if (hit?.net === net) return hit.result;
  const result = supermarketDistances(net, apt, destinations);
  superCache.set(apt, { net, result });
  return result;
}

interface UseApartmentScoresOptions {
  mine: Apartment[];
  campusDestination: Destination;
  destinations: Destination[];
  buildingsNeeded: boolean;
  childcareData: Childcare[] | null;
  floodData: FloodData | null;
  cachedRoutes: CachedRoutesMap;
}

export function useApartmentScores({
  mine,
  campusDestination,
  destinations,
  buildingsNeeded,
  childcareData,
  floodData,
  cachedRoutes,
}: UseApartmentScoresOptions) {
  const [network, setNetwork] = useState<StreetNetwork | null>(null);
  const [networkStatus, setNetworkStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [slopes, setSlopes] = useState<StreetSlopeGeoJSON>(EMPTY_SLOPES);
  const [bars, setBars] = useState<Place[] | null>(null);
  const [customCampusRoutes, setCustomCampusRoutes] = useState<Record<string, RouteProfile>>({});

  const campusControllersRef = useRef<Map<string, AbortController>>(new Map());
  const customCampusRoutesRef = useRef<Record<string, RouteProfile>>({});
  customCampusRoutesRef.current = customCampusRoutes;

  useEffect(() => {
    let cancelled = false;
    loadStreetNetwork()
      .then(({ network: built, slopes: geojson }) => {
        if (cancelled) return;
        setNetwork(built);
        setSlopes(geojson);
        setNetworkStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setNetworkStatus('failed');
      });
    loadLocalPlaces()
      .then((allPlaces) => {
        if (!cancelled) setBars(allPlaces.filter((p) => p.category === 'bar'));
      })
      .catch(() => {
        if (!cancelled) setBars([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const controllers = campusControllersRef.current;
    return () => {
      controllers.forEach((ctrl) => ctrl.abort());
      controllers.clear();
    };
  }, []);

  const resetCustomCampusRoutes = useCallback(() => {
    campusControllersRef.current.forEach((ctrl) => ctrl.abort());
    campusControllersRef.current.clear();
    setCustomCampusRoutes({});
  }, []);

  // Resolve campus routes asynchronously for any off-network custom apartments
  useEffect(() => {
    if (!campusDestination || networkStatus === 'loading') return;

    const currentIds = new Set(mine.map((a) => a.id));
    campusControllersRef.current.forEach((ctrl, aptId) => {
      if (!currentIds.has(aptId)) {
        ctrl.abort();
        campusControllersRef.current.delete(aptId);
      }
    });

    const pendingCustom = mine.filter(
      (apt) =>
        !(network && routeOnNetwork(network, apt, campusDestination)) &&
        !customCampusRoutesRef.current[apt.id] &&
        !campusControllersRef.current.has(apt.id),
    );
    if (pendingCustom.length === 0) return;

    for (const apt of pendingCustom) {
      const controller = new AbortController();
      campusControllersRef.current.set(apt.id, controller);

      getRouteProfile(apt, campusDestination, cachedRoutes, controller.signal)
        .then((profile) => {
          if (!controller.signal.aborted) {
            setCustomCampusRoutes((prev) => ({ ...prev, [apt.id]: profile }));
          }
        })
        .catch(() => {
          // Aborted or failed; provisional fallback remains intact
        })
        .finally(() => {
          if (campusControllersRef.current.get(apt.id) === controller) {
            campusControllersRef.current.delete(apt.id);
          }
        });
    }
  }, [mine, campusDestination, network, networkStatus, cachedRoutes]);

  const mineScores = useMemo(() => {
    const effortMap: Record<string, ApartmentEffortSummary> = {};
    const peakMap: Record<string, number> = {};
    if (networkStatus === 'loading') {
      return { effortByApartmentId: effortMap, campusPeakByApartmentId: peakMap };
    }

    for (const apt of mine) {
      const networkRoute =
        network && campusDestination ? routeOnNetwork(network, apt, campusDestination) : null;
      const resolvedCampusRoute = networkRoute ?? customCampusRoutes[apt.id];
      if (!resolvedCampusRoute || (!networkRoute && !hasElevation(resolvedCampusRoute))) continue;

      const superDistances = supermarketDistances(network, apt, destinations);
      effortMap[apt.id] = summarizeApartmentEffort(apt, resolvedCampusRoute, superDistances, slopes);
      peakMap[apt.id] = resolvedCampusRoute.peakGradePct;
    }

    return {
      effortByApartmentId: effortMap,
      campusPeakByApartmentId: peakMap,
    };
  }, [mine, customCampusRoutes, campusDestination, destinations, slopes, network, networkStatus]);

  const scoreBuilding = useCallback(
    (b: Apartment) => {
      const route = routeOnNetwork(network!, b, campusDestination);
      if (!route) return null;
      return {
        effort: summarizeApartmentEffort(
          b,
          route,
          cachedSupermarkets(network!, b, destinations),
          slopes,
        ),
        peak: route.peakGradePct,
      };
    },
    [network, campusDestination, destinations, slopes],
  );

  const buildingScores = useBatched(
    BUILDINGS,
    buildingsNeeded && networkStatus === 'ready' ? scoreBuilding : null,
  );

  const { effortByApartmentId, campusPeakByApartmentId } = useMemo(() => {
    const scored = Object.entries(buildingScores.values);
    return {
      effortByApartmentId: {
        ...mineScores.effortByApartmentId,
        ...Object.fromEntries(scored.map(([id, s]) => [id, s.effort])),
      },
      campusPeakByApartmentId: {
        ...mineScores.campusPeakByApartmentId,
        ...Object.fromEntries(scored.map(([id, s]) => [id, s.peak])),
      },
    };
  }, [mineScores, buildingScores.values]);

  const mineChildcare = useMemo(() => {
    const out: Record<string, ChildcareNear[]> = {};
    if (network && childcareData) {
      for (const a of mine) out[a.id] = childcareNear(childcareData, network, a);
    }
    return out;
  }, [mine, network, childcareData]);

  const childcareOfBuilding = useCallback(
    (b: Apartment) => childcareNear(childcareData!, network!, b),
    [network, childcareData],
  );

  const buildingChildcare = useBatched(
    BUILDINGS,
    buildingScores.done === BUILDINGS.length && network && childcareData
      ? childcareOfBuilding
      : null,
  );

  const childcareByApartmentId = useMemo(
    () => ({ ...mineChildcare, ...buildingChildcare.values }),
    [mineChildcare, buildingChildcare.values],
  );

  const mineFlood = useMemo<FloodResults>(
    () => (floodData ? Object.fromEntries(mine.map((a) => [a.id, floodAt(a, floodData)])) : {}),
    [floodData, mine],
  );
  const floodOfBuilding = useCallback((b: Apartment) => floodAt(b, floodData!), [floodData]);
  const buildingFlood = useBatched(
    BUILDINGS,
    buildingsNeeded && floodData ? floodOfBuilding : null,
  );
  const floodResults = useMemo<FloodResults>(
    () => ({ ...mineFlood, ...buildingFlood.values }),
    [mineFlood, buildingFlood.values],
  );

  const mineNoise = useMemo<Record<string, NoiseProfile>>(() => {
    if (!network || bars === null) return {};
    return Object.fromEntries(mine.map((a) => [a.id, computeNoiseProfile(a, network, bars)]));
  }, [mine, network, bars]);
  const noiseOfBuilding = useCallback(
    (b: Apartment) => computeNoiseProfile(b, network!, bars!),
    [network, bars],
  );
  const buildingNoise = useBatched(
    BUILDINGS,
    buildingsNeeded && network && bars !== null ? noiseOfBuilding : null,
  );
  const noiseByApartmentId = useMemo<Record<string, NoiseProfile>>(
    () => ({ ...mineNoise, ...buildingNoise.values }),
    [mineNoise, buildingNoise.values],
  );

  return {
    network,
    networkStatus,
    slopes,
    customCampusRoutes,
    resetCustomCampusRoutes,
    effortByApartmentId,
    campusPeakByApartmentId,
    buildingScoresDone: buildingScores.done,
    childcareByApartmentId,
    floodResults,
    noiseByApartmentId,
  };
}
