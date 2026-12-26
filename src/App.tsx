import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import apartmentsData from './data/apartments.json';
import destinationsData from './data/destinations.json';
import type {
  Apartment,
  ApartmentEffortSummary,
  CachedRoutesMap,
  Destination,
  ElevationPoint,
  PinDropMode,
  RouteProfile,
  StreetSlopeGeoJSON,
  WalkDirection,
} from './types';
import {
  computeSupermarketDistances,
  summarizeApartmentEffort,
} from './lib/gradient';
import { buildProvisionalStraightRoute, getRouteProfile, hasElevation } from './lib/routing';
import { isInAuckland } from './lib/geocoding';
import { mergeApartments } from './lib/importMerge';
import {
  buildNetwork,
  networkToGeoJson,
  routeOnNetwork,
  SCORING_PREFERENCE,
  snapAddress,
  snapToNetwork,
  walkDistancesFrom,
  walkDistanceTo,
  type StreetNetwork,
  type StreetNetworkData,
} from './lib/network';
import { exportComparisonCsv, exportComparisonJson } from './lib/csv';
import { TerrainMap3D, TOOL_BUTTON } from './components/TerrainMap3D';
import { PlacesBar, PlacesResults, usePlaces } from './components/PlacesPanel';
import { BikePanel } from './components/BikePanel';
import { FloodPanel, useFlood, type FloodResults } from './components/FloodPanel';
import { floodAt } from './lib/flood';
import { useChildcare } from './components/ChildcareList';
import { useViewings } from './components/ViewingChecklist';
import { ViewingsModal } from './components/ViewingsModal';
import { childcareNear, type ChildcareNear } from './lib/childcare';
import { parseBikeLanes, type BikeLanes } from './lib/bikeLanes';
import { PlaceCard, VolcanoCard } from './components/MapCards';
import { VOLCANOES } from './data/volcanoes';
import { ApartmentSidebar } from './components/ApartmentSidebar';
import { ElevationProfilePanel } from './components/ElevationProfilePanel';
import { CompareModal } from './components/CompareModal';
import { List, PanelLeftOpen, Map as MapIcon, Route as RouteIcon } from 'lucide-react';

const INITIAL_APARTMENTS = apartmentsData as Apartment[];
const INITIAL_DESTINATIONS = destinationsData as Destination[];
const CACHED_ROUTES: CachedRoutesMap = {};
const PARAMS = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);

/** Set on copied links: the person opening one gets no button that reveals private details. */
const SHARED_VIEW = PARAMS.get('shared') === '1';

type MobilePanel = 'map' | 'list' | 'route';
const CAMPUS_DESTINATION_ID = 'future-skills-academy';

const EMPTY_SLOPES: StreetSlopeGeoJSON = {
  type: 'FeatureCollection',
  features: [],
};

function readInitialPublicMode(): boolean {
  if (typeof window === 'undefined') return false;
  return PARAMS.get('mode') === 'public' || SHARED_VIEW;
}

function readCustomDestination(): Destination | null {
  const lat = Number(PARAMS.get('dlat'));
  const lng = Number(PARAMS.get('dlng'));
  return isInAuckland(lat, lng) ? customPin(lng, lat, (PARAMS.get('dname') ?? '').slice(0, 80)) : null;
}

function customPin(lng: number, lat: number, name: string): Destination {
  return {
    id: 'custom-pin',
    name: name || 'Custom Map Pin',
    shortName: name || 'Custom Pin',
    address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    category: 'custom',
    lat,
    lng,
  };
}

/** Walking distance on step-free streets; straight lines only where no supermarket can be reached on the map. */
function supermarketDistances(net: StreetNetwork | null, apt: Apartment, destinations: Destination[]) {
  const from = net && snapAddress(net, apt);
  if (net && from) {
    const dist = walkDistancesFrom(net, from);
    const reachable = destinations
      .filter((d) => d.category === 'supermarket')
      .map((d) => {
        const to = snapToNetwork(net, d.lng, d.lat);
        return { id: d.id, distanceM: to ? walkDistanceTo(net, dist, from, to) : Infinity };
      })
      .filter((d) => Number.isFinite(d.distanceM));
    if (reachable.length > 0) return reachable.sort((a, b) => a.distanceM - b.distanceM);
  }
  return computeSupermarketDistances(apt, destinations);
}

const SIDEBAR_KEY = 'terrain-sidebar-open';
function readSidebarOpen(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== 'no';
  } catch {
    return true; // storage blocked
  }
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function App(): React.ReactElement {
  const [apartments, setApartments] = useState<Apartment[]>(INITIAL_APARTMENTS);
  const [destinations] = useState<Destination[]>(INITIAL_DESTINATIONS);
  const [slopes, setSlopes] = useState<StreetSlopeGeoJSON>(EMPTY_SLOPES);
  const [publicMode, setPublicMode] = useState<boolean>(readInitialPublicMode);

  const [selectedApartmentId, setSelectedApartmentId] = useState<string>(
    INITIAL_APARTMENTS.find((a) => a.id === PARAMS.get('apt'))?.id ??
      INITIAL_APARTMENTS[0]?.id ??
      '',
  );
  const [customDestination, setCustomDestination] = useState<Destination | null>(readCustomDestination);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>(
    PARAMS.get('dest') === 'custom-pin' && customDestination ? 'custom-pin' :
    INITIAL_DESTINATIONS.find((d) => d.id === PARAMS.get('dest'))?.id ??
      (PARAMS.get('dest') === 'nearest-supermarket' ? 'nearest-supermarket' : CAMPUS_DESTINATION_ID),
  );
  const [direction, setDirection] = useState<WalkDirection>(
    PARAMS.get('dir') === 'return' ? 'return' : 'outbound',
  );
  const [preference, setPreference] = useState<number>(() => {
    const raw = PARAMS.get('pref');
    const value = raw === null ? NaN : Number(raw) / 100;
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : SCORING_PREFERENCE;
  });
  const [compareId, setCompareId] = useState<string>(
    INITIAL_APARTMENTS.find((a) => a.id === PARAMS.get('vs'))?.id ?? '',
  );
  const [walking, setWalking] = useState<boolean>(false);
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('map');
  const [network, setNetwork] = useState<StreetNetwork | null>(null);
  const [networkStatus, setNetworkStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [hoveredPoint, setHoveredPoint] = useState<ElevationPoint | null>(null);

  const [exaggeration, setExaggeration] = useState<number>(1);
  const [showBuildings, setShowBuildings] = useState<boolean>(true);
  const [showSlopeHeatmap, setShowSlopeHeatmap] = useState<boolean>(true);
  const [pinDropMode, setPinDropMode] = useState<PinDropMode>('none');
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [showPoints, setShowPoints] = useState<[number, number][] | null>(null);
  const [viewingsOpen, setViewingsOpen] = useState(false);
  const viewings = useViewings();
  const childcare = useChildcare();
  const flood = useFlood();
  const [showFlood, setShowFlood] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(readSidebarOpen);
  const [selectedPlaceId, setSelectedPlaceId] = useState('');
  const [showVolcanoes, setShowVolcanoes] = useState(false);
  const [selectedVolcanoId, setSelectedVolcanoId] = useState('');
  const [showBikes, setShowBikes] = useState(false);
  const [bikeLanes, setBikeLanes] = useState<BikeLanes | null>(null);
  const [bikesFailed, setBikesFailed] = useState(false);
  const [selectedBikeLane, setSelectedBikeLane] = useState('');

  const [customCampusRoutes, setCustomCampusRoutes] = useState<Record<string, RouteProfile>>({});
  const [activeRoute, setActiveRoute] = useState<RouteProfile | null>(null);
  const [routeLoading, setRouteLoading] = useState<boolean>(false);

  const campusControllersRef = useRef<Map<string, AbortController>>(new Map());
  const customCampusRoutesRef = useRef<Record<string, RouteProfile>>({});
  customCampusRoutesRef.current = customCampusRoutes;

  const campusDestination = useMemo(
    () =>
      destinations.find((d) => d.id === CAMPUS_DESTINATION_ID) ??
      destinations[0],
    [destinations],
  );

  // Load the LiDAR street network: it drives slopes, routes and grades
  useEffect(() => {
    const controller = new AbortController();
    fetch('./data/street-network.json', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<StreetNetworkData>;
      })
      .then((data) => {
        const built = buildNetwork(data);
        setNetwork(built);
        setSlopes(networkToGeoJson(built));
        setNetworkStatus('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setNetworkStatus('failed');
      });

    return () => controller.abort();
  }, []);

  // Abort any in-flight custom campus route requests on unmount
  useEffect(() => {
    const controllers = campusControllersRef.current;
    return () => {
      controllers.forEach((ctrl) => ctrl.abort());
      controllers.clear();
    };
  }, []);

  // Resolve campus routes asynchronously for any newly added custom apartments
  useEffect(() => {
    if (!campusDestination || networkStatus === 'loading') return;

    const currentIds = new Set(apartments.map((a) => a.id));
    campusControllersRef.current.forEach((ctrl, aptId) => {
      if (!currentIds.has(aptId)) {
        ctrl.abort();
        campusControllersRef.current.delete(aptId);
      }
    });

    const pendingCustom = apartments.filter(
      (apt) =>
        !(network && routeOnNetwork(network, apt, campusDestination)) &&
        !customCampusRoutesRef.current[apt.id] &&
        !campusControllersRef.current.has(apt.id),
    );
    if (pendingCustom.length === 0) return;

    for (const apt of pendingCustom) {
      const controller = new AbortController();
      campusControllersRef.current.set(apt.id, controller);

      getRouteProfile(apt, campusDestination, CACHED_ROUTES, controller.signal)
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
  }, [apartments, campusDestination, network, networkStatus]);

  // Compute Effort Summaries & campus peak grades for every apartment
  const { effortByApartmentId, campusPeakByApartmentId } = useMemo(() => {
    const effortMap: Record<string, ApartmentEffortSummary> = {};
    const peakMap: Record<string, number> = {};
    if (networkStatus === 'loading') {
      return { effortByApartmentId: effortMap, campusPeakByApartmentId: peakMap };
    }

    for (const apt of apartments) {
      const networkRoute =
        network && campusDestination ? routeOnNetwork(network, apt, campusDestination) : null;
      const resolvedCampusRoute = networkRoute ?? customCampusRoutes[apt.id];

      // No grade until real heights arrive: a flat placeholder would score a perfect A
      if (!resolvedCampusRoute || (!networkRoute && !hasElevation(resolvedCampusRoute))) continue;

      const superDistances = supermarketDistances(network, apt, destinations);
      effortMap[apt.id] = summarizeApartmentEffort(
        apt,
        resolvedCampusRoute,
        superDistances,
        slopes,
      );
      peakMap[apt.id] = resolvedCampusRoute.peakGradePct;
    }

    return {
      effortByApartmentId: effortMap,
      campusPeakByApartmentId: peakMap,
    };
  }, [apartments, customCampusRoutes, campusDestination, destinations, slopes, network, networkStatus]);

  const activeApartment = useMemo(
    () => apartments.find((a) => a.id === selectedApartmentId) ?? apartments[0] ?? null,
    [apartments, selectedApartmentId],
  );

  // Resolve target Destination (handles 'nearest-supermarket' and 'custom-pin')
  const resolvedDestination = useMemo(() => {
    if (selectedDestinationId === 'nearest-supermarket' && activeApartment) {
      const effort = effortByApartmentId[activeApartment.id];
      const nearestId =
        effort?.nearestSupermarketId ||
        supermarketDistances(network, activeApartment, destinations)[0]?.id;
      return destinations.find((d) => d.id === nearestId) ?? campusDestination ?? null;
    }
    if (selectedDestinationId === 'custom-pin' && customDestination) {
      return customDestination;
    }
    return destinations.find((d) => d.id === selectedDestinationId) ?? campusDestination ?? null;
  }, [
    selectedDestinationId,
    activeApartment,
    effortByApartmentId,
    destinations,
    campusDestination,
    customDestination,
    network,
  ]);

  // Resolve active RouteProfile whenever (activeApartment, resolvedDestination) changes
  useEffect(() => {
    if (!activeApartment || !resolvedDestination) {
      setActiveRoute(null);
      setRouteLoading(false);
      return;
    }

    setHoveredPoint(null);

    if (networkStatus === 'loading') return;

    const stepFree = network
      ? routeOnNetwork(network, activeApartment, resolvedDestination, preference)
      : null;
    if (stepFree) {
      setActiveRoute(stepFree);
      setRouteLoading(false);
      return;
    }

    if (
      resolvedDestination.id === CAMPUS_DESTINATION_ID &&
      customCampusRoutes[activeApartment.id]
    ) {
      setActiveRoute(customCampusRoutes[activeApartment.id]);
      setRouteLoading(false);
      return;
    }

    // Show provisional straight route immediately while OSRM + Terrarium loads
    setActiveRoute(buildProvisionalStraightRoute(activeApartment, resolvedDestination));
    setRouteLoading(true);

    const controller = new AbortController();
    getRouteProfile(activeApartment, resolvedDestination, CACHED_ROUTES, controller.signal)
      .then((profile) => {
        if (!controller.signal.aborted) {
          setActiveRoute(profile);
          setRouteLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRouteLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [activeApartment, resolvedDestination, customCampusRoutes, network, networkStatus, preference]);

  const compareApartment = useMemo(
    () => apartments.find((a) => a.id === compareId && a.id !== activeApartment?.id) ?? null,
    [apartments, compareId, activeApartment],
  );
  const compareRoute = useMemo(
    () =>
      network && compareApartment && resolvedDestination
        ? routeOnNetwork(network, compareApartment, resolvedDestination, preference)
        : null,
    [network, compareApartment, resolvedDestination, preference],
  );

  // Stop the walk-through whenever the route it follows changes
  useEffect(() => {
    setWalking(false);
    setHoveredPoint(null);
  }, [activeRoute, direction]);

  // Keep the current view in the address bar so it can be bookmarked or reopened
  useEffect(() => {
    const url = new URL(window.location.href);
    const put = (key: string, value: string) =>
      value ? url.searchParams.set(key, value) : url.searchParams.delete(key);
    put('apt', activeApartment && !activeApartment.isCustom ? activeApartment.id : '');
    const pin = selectedDestinationId === 'custom-pin' ? customDestination : null;
    put('dest', selectedDestinationId);
    put('dlat', pin ? pin.lat.toFixed(6) : '');
    put('dlng', pin ? pin.lng.toFixed(6) : '');
    put('dname', pin && pin.shortName !== 'Custom Pin' ? pin.shortName : '');
    put('dir', direction === 'return' ? 'return' : '');
    put('pref', preference === SCORING_PREFERENCE ? '' : String(Math.round(preference * 100)));
    put('vs', compareApartment && !compareApartment.isCustom ? compareApartment.id : '');
    window.history.replaceState({}, '', url.toString());
  }, [activeApartment, selectedDestinationId, customDestination, direction, preference, compareApartment]);

  const handleSelectApartment = useCallback((id: string) => {
    setSelectedApartmentId(id);
    setMobilePanel((p) => (p === 'list' ? 'route' : p));
  }, []);

  const handleChangePinDropMode = useCallback((mode: PinDropMode) => {
    setPinDropMode(mode);
    if (mode !== 'none') setMobilePanel('map');
  }, []);

  const handleStartWalk = useCallback((next: boolean) => {
    setWalking(next);
    if (next) setMobilePanel('map');
  }, []);

  const handleSetDestinationAt = useCallback((lng: number, lat: number, name: string) => {
    setCustomDestination(customPin(lng, lat, name));
    setSelectedDestinationId('custom-pin');
  }, []);

  const childcareByApartmentId = useMemo(() => {
    const out: Record<string, ChildcareNear[]> = {};
    if (network && childcare.data) for (const a of apartments) out[a.id] = childcareNear(childcare.data, network, a);
    return out;
  }, [apartments, network, childcare.data]);

  const handleChildcareRoute = useCallback(
    (apartmentId: string, c: ChildcareNear) => {
      setSelectedApartmentId(apartmentId);
      handleSetDestinationAt(c.lng, c.lat, c.name);
      const home = apartmentsRef.current.find((a) => a.id === apartmentId);
      setShowPoints([...(home ? [[home.lng, home.lat] as [number, number]] : []), [c.lng, c.lat]]);
      setMobilePanel('route');
    },
    [handleSetDestinationAt],
  );

  const measureRoute = useCallback(
    (a: [number, number], b: [number, number]) =>
      network
        ? routeOnNetwork(
            network,
            { id: 'measure-a', lng: a[0], lat: a[1] },
            { id: 'measure-b', lng: b[0], lat: b[1] },
            preference,
          )
        : null,
    [network, preference],
  );

  const handleTogglePublicMode = useCallback(() => {
    setPublicMode((prev) => {
      const next = !prev;
      const url = new URL(window.location.href);
      if (next) {
        url.searchParams.set('mode', 'public');
      } else {
        url.searchParams.delete('mode');
      }
      window.history.replaceState({}, '', url.toString());
      return next;
    });
  }, []);

  const apartmentsRef = useRef(apartments);
  apartmentsRef.current = apartments;
  const handleAddCustomApartments = useCallback((incoming: Apartment[]) => {
    const merged = mergeApartments(apartmentsRef.current, incoming);
    // Coordinates may have changed, so work these routes out again
    setCustomCampusRoutes({});
    setApartments(merged.apartments);
    return merged;
  }, []);

  const handleToggleSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open);
    try {
      localStorage.setItem(SIDEBAR_KEY, open ? 'yes' : 'no');
    } catch {
      // Storage blocked: the choice lasts until reload
    }
    // Keep keyboard focus on the button that undoes this
    requestAnimationFrame(() => document.getElementById(open ? 'hide-apartments' : 'show-apartments')?.focus());
  }, []);

  const loadBikes = useCallback(() => {
    setBikesFailed(false);
    fetch('./data/bike-lanes.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => setBikeLanes(parseBikeLanes(data)))
      .catch(() => setBikesFailed(true));
  }, []);
  const handleShowBikes = (on: boolean) => {
    setShowBikes(on);
    setSelectedBikeLane('');
    if (on) setShowFlood(false); // the two lists use the same space
    if (on && !bikeLanes) loadBikes();
  };
  const handleShowFlood = (on: boolean) => {
    setShowFlood(on);
    if (on) handleShowBikes(false);
  };
  const floodResults = useMemo<FloodResults>(
    () => (flood.data ? Object.fromEntries(apartments.map((a) => [a.id, floodAt(a, flood.data!)])) : {}),
    [flood.data, apartments],
  );

  const places = usePlaces(network, activeApartment);
  const selectedPlace = useMemo(
    () => places.all.find((p) => p.id === selectedPlaceId) ?? null,
    [places.all, selectedPlaceId],
  );
  const selectedVolcano = VOLCANOES.find((v) => v.id === selectedVolcanoId) ?? null;

  const handleSelectPlace = useCallback((id: string) => {
    setSelectedPlaceId(id);
    setSelectedVolcanoId('');
  }, []);
  const handleSelectVolcano = useCallback((id: string) => {
    setSelectedVolcanoId(id);
    setSelectedPlaceId('');
  }, []);

  const handleMapPinDrop = useCallback(
    (lng: number, lat: number) => {
      if (pinDropMode === 'apartment') {
        const id = `custom-pin-apt-${Date.now()}`;
        const customApt: Apartment = {
          id,
          name: `Dropped Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
          address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
          layout: 'Custom Pin',
          weeklyRentNzd: 0,
          weeklyRangeNzd: 'Unlisted',
          monthlyRentNzd: 0,
          monthlyRentPhp: 0,
          moveInCashNzd: 0,
          guardrailStatus: 'UNKNOWN',
          applicationStatus: 'Custom Pin',
          featuresNotes: 'Dropped directly on 3D Auckland CBD terrain map',
          activeUnitRef: '',
          privateNotes: '',
          portalLabel: 'Map Pin',
          isCustom: true,
        };
        setApartments((prev) => [...prev, customApt]);
        setSelectedApartmentId(id);
        setPinDropMode('none');
        return;
      }

      if (pinDropMode === 'destination') {
        setCustomDestination(customPin(lng, lat, ''));
        setSelectedDestinationId('custom-pin');
        setPinDropMode('none');
      }
    },
    [pinDropMode],
  );

  const exportRows = useMemo(
    () =>
      apartments
        .filter((apt) => Boolean(effortByApartmentId[apt.id]))
        .map((apt) => ({
          apartment: apt,
          effort: effortByApartmentId[apt.id],
        })),
    [apartments, effortByApartmentId],
  );

  const handleExportCsv = useCallback(() => {
    const csv = exportComparisonCsv(exportRows, publicMode);
    const suffix = publicMode ? 'public' : 'full';
    downloadTextFile(
      `auckland-cbd-apartments-${suffix}.csv`,
      csv,
      'text/csv;charset=utf-8;',
    );
  }, [exportRows, publicMode]);

  const handleExportJson = useCallback(() => {
    const json = exportComparisonJson(exportRows, publicMode);
    const suffix = publicMode ? 'public' : 'full';
    downloadTextFile(
      `auckland-cbd-apartments-${suffix}.json`,
      json,
      'application/json;charset=utf-8;',
    );
  }, [exportRows, publicMode]);

  const activeEffort = activeApartment ? effortByApartmentId[activeApartment.id] ?? null : null;

  return (
    <div className="app-shell relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 md:flex-row">
      <div
        className={`${mobilePanel === 'list' ? 'flex' : 'hidden'} no-print absolute inset-x-0 bottom-14 top-[22dvh] z-30 overflow-hidden rounded-t-2xl shadow-2xl ${sidebarOpen ? 'md:flex' : 'md:hidden'} md:static md:rounded-none md:shadow-none`}
      >
      <ApartmentSidebar
        apartments={apartments}
        effortByApartmentId={effortByApartmentId}
        campusPeakByApartmentId={campusPeakByApartmentId}
        selectedApartmentId={activeApartment?.id ?? ''}
        publicMode={publicMode}
        pinDropMode={pinDropMode}
        onSelectApartment={handleSelectApartment}
        onAddCustomApartments={handleAddCustomApartments}
        onChangePinDropMode={handleChangePinDropMode}
        onTogglePublicMode={handleTogglePublicMode}
        onOpenCompare={() => setCompareOpen(true)}
        onExportCsv={handleExportCsv}
        onExportJson={handleExportJson}
        sharedView={SHARED_VIEW}
        onHide={() => handleToggleSidebar(false)}
        childcare={{ byApartment: childcareByApartmentId, failed: childcare.failed || networkStatus === 'failed', retry: childcare.retry }}
        onChildcareRoute={handleChildcareRoute}
        viewings={viewings}
        flood={{ results: floodResults, failed: flood.failed }}
        onShowFlood={(id) => {
          setSelectedApartmentId(id);
          handleShowFlood(true);
          handleSelectPlace('');
          handleSelectVolcano('');
          places.clear();
          setMobilePanel('map');
        }}
        onOpenViewings={() => setViewingsOpen(true)}
      />
      </div>

      <main className="no-print relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="relative min-h-0 flex-1 md:min-h-[38dvh]">
          <TerrainMap3D
            apartments={apartments}
            effortByApartmentId={effortByApartmentId}
            destinations={destinations}
            customDestination={customDestination}
            selectedApartmentId={activeApartment?.id ?? ''}
            resolvedDestinationId={resolvedDestination?.id ?? ''}
            activeRoute={activeRoute}
            direction={direction}
            hoveredPoint={hoveredPoint}
            slopes={slopes}
            exaggeration={exaggeration}
            showBuildings={showBuildings}
            showSlopeHeatmap={showSlopeHeatmap}
            pinDropMode={pinDropMode}
            publicMode={publicMode}
            onSelectApartment={handleSelectApartment}
            onSelectDestination={setSelectedDestinationId}
            onChangeExaggeration={setExaggeration}
            onToggleBuildings={() => setShowBuildings((b) => !b)}
            onToggleSlopeHeatmap={() => setShowSlopeHeatmap((s) => !s)}
            onChangePinDropMode={handleChangePinDropMode}
            onMapPinDrop={handleMapPinDrop}
            compareRoute={compareRoute}
            walking={walking}
            onWalkingChange={handleStartWalk}
            onHoverPoint={setHoveredPoint}
            onSetDestinationAt={handleSetDestinationAt}
            measureRoute={measureRoute}
            places={places.results}
            placesKey={places.viewKey}
            showPoints={showPoints}
            selectedPlace={selectedPlace}
            onSelectPlace={handleSelectPlace}
            showVolcanoes={showVolcanoes}
            selectedVolcanoId={selectedVolcanoId}
            onSelectVolcano={handleSelectVolcano}
            bikeLanes={showBikes ? bikeLanes : null}
            flood={showFlood ? flood.data : null}
            selectedBikeLane={selectedBikeLane}
            toolbarStart={
              !sidebarOpen && (
                <button
                  id="show-apartments"
                  type="button"
                  onClick={() => handleToggleSidebar(true)}
                  className={`${TOOL_BUTTON} hidden border-slate-700 bg-slate-950/90 hover:bg-slate-800 md:flex`}
                >
                  <PanelLeftOpen className="h-4 w-4" aria-hidden />
                  Show apartments
                </button>
              )
            }
            searchBar={
              <PlacesBar
                places={places}
                volcanoesOn={showVolcanoes}
                onToggleVolcanoes={() => {
                  setShowVolcanoes((v) => !v);
                  handleSelectVolcano('');
                }}
                bikesOn={showBikes}
                onToggleBikes={() => {
                  handleShowBikes(!showBikes);
                  handleSelectPlace('');
                  places.clear(); // the two lists use the same space
                }}
                floodOn={showFlood}
                onToggleFlood={() => {
                  handleShowFlood(!showFlood);
                  handleSelectPlace('');
                  places.clear();
                }}
                onInteract={() => handleSelectPlace('')}
              />
            }
            panels={
              <>
                {showBikes && !places.active && !selectedPlace && !selectedVolcano && (
                  <BikePanel
                    data={bikeLanes}
                    failed={bikesFailed}
                    onRetry={loadBikes}
                    from={activeApartment}
                    selected={selectedBikeLane}
                    onSelect={setSelectedBikeLane}
                    onClose={() => handleShowBikes(false)}
                  />
                )}
                {showFlood && !places.active && !selectedPlace && !selectedVolcano && (
                  <FloodPanel
                    apartments={apartments}
                    results={floodResults}
                    ready={flood.data !== null}
                    failed={flood.failed}
                    onRetry={flood.retry}
                    selectedId={activeApartment?.id ?? ''}
                    onSelect={handleSelectApartment}
                    onClose={() => handleShowFlood(false)}
                  />
                )}
                <PlacesResults
                  places={places}
                  fromName={activeApartment?.name ?? ''}
                  selectedId={selectedPlaceId}
                  covered={selectedVolcano !== null}
                  onSelect={handleSelectPlace}
                />
                {selectedPlace && (
                  <PlaceCard
                    place={selectedPlace}
                    fromName={activeApartment?.name ?? ''}
                    onClose={() => handleSelectPlace('')}
                    onRoute={() => {
                      handleSetDestinationAt(selectedPlace.lng, selectedPlace.lat, selectedPlace.name);
                      handleSelectPlace('');
                      setMobilePanel('route');
                    }}
                  />
                )}
                {selectedVolcano && <VolcanoCard volcano={selectedVolcano} onClose={() => handleSelectVolcano('')} />}
              </>
            }
          />
          {networkStatus === 'loading' && (
            <div role="status" className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/70 text-sm">
              Loading streets and slopes…
            </div>
          )}
          {networkStatus === 'failed' && (
            <div role="alert" className="absolute inset-x-3 bottom-16 z-20 rounded-lg border border-amber-500/50 bg-slate-950 px-3 py-2 text-sm text-amber-200 md:left-auto md:w-96">
              Street data did not load, so routes may include steps and grades are not reliable. Reload the page to try again.
            </div>
          )}
        </div>

        <div
          className={`${mobilePanel === 'route' ? 'block' : 'hidden'} absolute inset-x-0 bottom-0 z-30 max-h-[62dvh] overflow-y-auto rounded-t-2xl md:static md:block md:max-h-[60dvh] md:shrink-0 md:rounded-none`}
        >
        <ElevationProfilePanel
          apartment={activeApartment}
          effort={activeEffort}
          destinations={destinations}
          customDestination={customDestination}
          selectedDestinationId={selectedDestinationId}
          resolvedDestination={resolvedDestination}
          route={activeRoute}
          routeLoading={routeLoading}
          direction={direction}
          hoveredPoint={hoveredPoint}
          pinDropMode={pinDropMode}
          onSelectDestination={setSelectedDestinationId}
          onChangeDirection={setDirection}
          onHoverPoint={setHoveredPoint}
          onChangePinDropMode={handleChangePinDropMode}
          apartments={apartments}
          preference={preference}
          onChangePreference={setPreference}
          compareApartment={compareApartment}
          compareRoute={compareRoute}
          onChangeCompare={setCompareId}
        />
        </div>
      </main>

      <nav
        aria-label="Panels"
        className="no-print relative z-40 grid h-14 shrink-0 grid-cols-3 border-t border-slate-800 bg-slate-950 md:hidden"
      >
        {(
          [
            ['map', 'Map', MapIcon],
            ['list', 'Apartments', List],
            ['route', 'Route', RouteIcon],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mobilePanel === id}
            onClick={() => setMobilePanel(id)}
            className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium ${
              mobilePanel === id ? 'text-sky-300' : 'text-slate-400'
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      <ViewingsModal
        open={viewingsOpen && !publicMode}
        apartments={apartments}
        effortByApartmentId={effortByApartmentId}
        childcareByApartmentId={childcareByApartmentId}
        floodResults={floodResults}
        state={viewings}
        onClose={() => setViewingsOpen(false)}
        onSelectApartment={handleSelectApartment}
        onDownload={downloadTextFile}
      />

      <CompareModal
        open={compareOpen}
        apartments={apartments}
        effortByApartmentId={effortByApartmentId}
        campusPeakByApartmentId={campusPeakByApartmentId}
        childcareByApartmentId={childcareByApartmentId}
        floodResults={floodResults}
        destinations={destinations}
        selectedApartmentId={activeApartment?.id ?? ''}
        publicMode={publicMode}
        onClose={() => setCompareOpen(false)}
        onSelectApartment={handleSelectApartment}
        onExportCsv={handleExportCsv}
        onExportJson={handleExportJson}
      />
    </div>
  );
}

export default App;
