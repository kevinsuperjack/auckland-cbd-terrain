import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apartments as privateApartments } from 'virtual:private-data';
import destinationsData from './data/destinations.json';
import { getDirectionalProfile } from './lib/gradient';
import { isSideways, LIST_DETENTS, PEEK_PX, Sheet, useIsPhone, type ListSheet } from './components/Sheet';
import type { Detent } from './lib/sheet';
import type {
  Apartment,
  ApartmentEffortSummary,
  CachedRoutesMap,
  Destination,
  ElevationPoint,
  ListSource,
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
import { ViewingsModal, type ViewingsTab } from './components/ViewingsModal';
import type { DayTour } from './components/DayPlanner';
import { everydayPlanner, readEveryday, saveEveryday, type EverydayPlan, type EverydaySettings } from './lib/everyday';
import { findCampus, initialCampusId, readSavedCampus, saveCampus } from './lib/campuses';
import { BUILDINGS, buildingFor, isBuildingId } from './lib/buildings';
import { useBatched } from './lib/useBatched';
import { isStarted } from './lib/viewings';
import { childcareNear, type ChildcareNear } from './lib/childcare';
import { parseBikeLanes, type BikeLanes } from './lib/bikeLanes';
import { PlaceCard, VolcanoCard } from './components/MapCards';
import { VOLCANOES } from './data/volcanoes';
import { ApartmentSidebar } from './components/ApartmentSidebar';
import { ElevationProfilePanel, GRADE_PILL_CLASSES } from './components/ElevationProfilePanel';
import { CompareModal } from './components/CompareModal';
import { List, PanelLeftOpen, Play, Map as MapIcon, Route as RouteIcon } from 'lucide-react';

/** The user's own listings: empty in a normal build, see vite.config.ts */
const INITIAL_APARTMENTS: Apartment[] = privateApartments;
const INITIAL_DESTINATIONS = destinationsData as Destination[];
const SUPERMARKETS = INITIAL_DESTINATIONS.filter((d) => d.category === 'supermarket');
const CACHED_ROUTES: CachedRoutesMap = {};
const PARAMS = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);

/** Set on copied links: the person opening one gets no button that reveals private details. */
const SHARED_VIEW = PARAMS.get('shared') === '1';

type MobilePanel = 'map' | 'list' | 'route';

const INITIAL_LIST: ListSource =
  INITIAL_APARTMENTS.length === 0 || PARAMS.get('list') === 'buildings' || isBuildingId(PARAMS.get('apt') ?? '')
    ? 'buildings'
    : 'mine';
const INITIAL_CHOICES = INITIAL_LIST === 'buildings' ? BUILDINGS : INITIAL_APARTMENTS;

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

// Supermarkets don't change with the campus, so keep their distances when only the campus changes
const superCache = new WeakMap<Apartment, { net: StreetNetwork; result: { id: string; distanceM: number }[] }>();
function cachedSupermarkets(net: StreetNetwork, apt: Apartment, destinations: Destination[]) {
  const hit = superCache.get(apt);
  if (hit?.net === net) return hit.result;
  const result = supermarketDistances(net, apt, destinations);
  superCache.set(apt, { net, result });
  return result;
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

const PANEL_DETENTS: Detent[] = ['half', 'full'];

/** iPhones slide the keyboard over the page, so sheets need to know how much of it is covered */
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const covered = vv.scale > 1.01 ? 0 : window.innerHeight - vv.height - vv.offsetTop;
      document.documentElement.style.setProperty('--keyboard', `${covered > 120 ? Math.round(covered) : 0}px`);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
}

export function App(): React.ReactElement {
  const [mine, setMine] = useState<Apartment[]>(INITIAL_APARTMENTS);
  const [list, setList] = useState<ListSource>(INITIAL_LIST);
  const [buildingsOpened, setBuildingsOpened] = useState(INITIAL_LIST === 'buildings');
  const showingBuildings = list === 'buildings';
  const apartments = showingBuildings ? BUILDINGS : mine;
  const everything = useMemo(() => [...mine, ...BUILDINGS], [mine]);
  useEffect(() => {
    if (showingBuildings) setBuildingsOpened(true);
  }, [showingBuildings]);
  const [campusId, setCampusId] = useState<string>(() => initialCampusId(PARAMS, readSavedCampus()));
  const campusDestination = findCampus(campusId)!;
  // Only the chosen campus is shown, so the map is not covered in campus labels
  const destinations = useMemo<Destination[]>(
    () => [campusDestination, ...INITIAL_DESTINATIONS],
    [campusDestination],
  );
  const [slopes, setSlopes] = useState<StreetSlopeGeoJSON>(EMPTY_SLOPES);
  const [publicMode, setPublicMode] = useState<boolean>(readInitialPublicMode);

  const [selectedApartmentId, setSelectedApartmentId] = useState<string>(
    INITIAL_CHOICES.find((a) => a.id === PARAMS.get('apt'))?.id ??
      INITIAL_CHOICES[0]?.id ??
      '',
  );
  const [customDestination, setCustomDestination] = useState<Destination | null>(readCustomDestination);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>(
    PARAMS.get('dest') === 'custom-pin' && customDestination ? 'custom-pin' :
    INITIAL_DESTINATIONS.find((d) => d.id === PARAMS.get('dest'))?.id ??
      (['nearest-supermarket', 'everyday'].find((id) => id === PARAMS.get('dest')) ?? campusId),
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
    INITIAL_CHOICES.find((a) => a.id === PARAMS.get('vs'))?.id ?? '',
  );
  const [walking, setWalking] = useState<boolean>(false);
  const phone = useIsPhone();
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('map');
  const mobilePanelRef = useRef(mobilePanel);
  mobilePanelRef.current = mobilePanel;
  const [listDetent, setListDetent] = useState<Detent>('half');
  const [routeDetent, setRouteDetent] = useState<Detent>('peek');
  /** Bike lanes, flood maps and place results share one sheet position */
  const [browseDetent, setBrowseDetent] = useState<Detent>('half');
  const [detailsFor, setDetailsFor] = useState<{ id: string } | null>(null);
  const [network, setNetwork] = useState<StreetNetwork | null>(null);
  const [networkStatus, setNetworkStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [hoveredPoint, setHoveredPoint] = useState<ElevationPoint | null>(null);

  const [exaggeration, setExaggeration] = useState<number>(1);
  const [showBuildings, setShowBuildings] = useState<boolean>(true);
  const [showSlopeHeatmap, setShowSlopeHeatmap] = useState<boolean>(true);
  const [pinDropMode, setPinDropMode] = useState<PinDropMode>('none');
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [showPoints, setShowPoints] = useState<[number, number][] | null>(null);
  const [viewingsTab, setViewingsTab] = useState<ViewingsTab | null>(null);
  const viewingsOpen = viewingsTab !== null;
  const [dayTour, setDayTour] = useState<DayTour | null>(null);
  const [everydaySettings, setEverydaySettings] = useState<EverydaySettings>(readEveryday);
  const [everydaySorted, setEverydaySorted] = useState(false);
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

  const handleChangeCampus = useCallback((id: string) => {
    // Routes still loading belong to the previous campus
    campusControllersRef.current.forEach((ctrl) => ctrl.abort());
    campusControllersRef.current.clear();
    setCustomCampusRoutes({});
    setCampusId(id);
    setSelectedDestinationId((now) => (now === 'everyday' ? now : id));
    saveCampus(id);
  }, []);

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
  }, [mine, campusDestination, network, networkStatus]);

  // Compute Effort Summaries & campus peak grades for every apartment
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
  }, [mine, customCampusRoutes, campusDestination, destinations, slopes, network, networkStatus]);

  const buildingsNeeded = buildingsOpened || viewingsOpen;
  const scoreBuilding = useCallback(
    (b: Apartment) => {
      const route = routeOnNetwork(network!, b, campusDestination);
      if (!route) return null;
      return {
        effort: summarizeApartmentEffort(b, route, cachedSupermarkets(network!, b, destinations), slopes),
        peak: route.peakGradePct,
      };
    },
    [network, campusDestination, destinations, slopes],
  );
  const buildingScores = useBatched(BUILDINGS, buildingsNeeded && networkStatus === 'ready' ? scoreBuilding : null);
  const { effortByApartmentId, campusPeakByApartmentId } = useMemo(() => {
    const scored = Object.entries(buildingScores.values);
    return {
      effortByApartmentId: { ...mineScores.effortByApartmentId, ...Object.fromEntries(scored.map(([id, s]) => [id, s.effort])) },
      campusPeakByApartmentId: { ...mineScores.campusPeakByApartmentId, ...Object.fromEntries(scored.map(([id, s]) => [id, s.peak])) },
    };
  }, [mineScores, buildingScores.values]);

  const activeApartment = useMemo(
    () => apartments.find((a) => a.id === selectedApartmentId) ?? apartments[0] ?? null,
    [apartments, selectedApartmentId],
  );

  /** Works out a whole day from one home; null while its data is loading */
  const everydayFor = useMemo(
    () =>
      network && (childcare.data || everydaySettings.centre === 'none')
        ? everydayPlanner(network, campusDestination, childcare.data ?? [], SUPERMARKETS, slopes, everydaySettings)
        : null,
    [network, childcare.data, campusDestination, slopes, everydaySettings],
  );
  const mineEveryday = useBatched(mine, everydayFor);
  const buildingEveryday = useBatched(
    BUILDINGS,
    (everydaySorted || compareOpen) && showingBuildings && buildingScores.done === BUILDINGS.length ? everydayFor : null,
  );
  const showsEveryday = selectedDestinationId === 'everyday';
  const showsDay = selectedDestinationId === 'viewings' && dayTour !== null;
  const activeEveryday = useMemo(
    () => (everydayFor && activeApartment ? everydayFor(activeApartment) : null),
    [everydayFor, activeApartment],
  );
  const everydayById = useMemo<Record<string, EverydayPlan>>(
    () => ({
      ...mineEveryday.values,
      ...buildingEveryday.values,
      ...(activeEveryday && activeApartment ? { [activeApartment.id]: activeEveryday } : {}),
    }),
    [mineEveryday.values, buildingEveryday.values, activeEveryday, activeApartment],
  );
  const handleChangeEveryday = useCallback((s: EverydaySettings) => {
    setEverydaySettings(s);
    saveEveryday(s);
  }, []);

  // Choosing an apartment leaves the viewing day; its button stays, so it can be opened again
  useEffect(() => {
    setSelectedDestinationId((now) => (now === 'viewings' ? campusId : now));
  }, [selectedApartmentId, publicMode, campusId]);
  useEffect(() => {
    if (publicMode) setDayTour(null);
  }, [publicMode]);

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

    if (showsEveryday || showsDay) {
      setActiveRoute(showsDay ? dayTour.route : activeEveryday?.route ?? null);
      setRouteLoading(false);
      return;
    }

    const stepFree = network
      ? routeOnNetwork(network, activeApartment, resolvedDestination, preference)
      : null;
    if (stepFree) {
      setActiveRoute(stepFree);
      setRouteLoading(false);
      return;
    }

    if (
      resolvedDestination.id === campusDestination.id &&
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
  }, [activeApartment, resolvedDestination, customCampusRoutes, network, networkStatus, preference, showsEveryday, showsDay, dayTour, activeEveryday]);

  const compareApartment = useMemo(
    () => apartments.find((a) => a.id === compareId && a.id !== activeApartment?.id) ?? null,
    [apartments, compareId, activeApartment],
  );
  const compareRoute = useMemo(
    () =>
      showsDay ? null
        : showsEveryday ? (compareApartment && everydayFor?.(compareApartment)?.route) ?? null
        : network && compareApartment && resolvedDestination
        ? routeOnNetwork(network, compareApartment, resolvedDestination, preference)
        : null,
    [network, compareApartment, resolvedDestination, preference, showsDay, showsEveryday, everydayFor],
  );

  // A day is walked in one order only
  const walkDirection: WalkDirection = showsEveryday || showsDay ? 'outbound' : direction;

  // Stop the walk-through whenever the route it follows changes
  useEffect(() => {
    setWalking(false);
    setHoveredPoint(null);
  }, [activeRoute, walkDirection]);

  // Keep the current view in the address bar so it can be bookmarked or reopened
  useEffect(() => {
    const url = new URL(window.location.href);
    const put = (key: string, value: string) =>
      value ? url.searchParams.set(key, value) : url.searchParams.delete(key);
    put('apt', activeApartment && !activeApartment.isCustom ? activeApartment.id : '');
    const pin = selectedDestinationId === 'custom-pin' ? customDestination : null;
    put('dest', selectedDestinationId === 'viewings' ? campusId : selectedDestinationId);
    put('campus', campusId);
    put('list', showingBuildings ? 'buildings' : '');
    put('dlat', pin ? pin.lat.toFixed(6) : '');
    put('dlng', pin ? pin.lng.toFixed(6) : '');
    put('dname', pin && pin.shortName !== 'Custom Pin' ? pin.shortName : '');
    put('dir', direction === 'return' ? 'return' : '');
    put('pref', preference === SCORING_PREFERENCE ? '' : String(Math.round(preference * 100)));
    put('vs', compareApartment && !compareApartment.isCustom ? compareApartment.id : '');
    window.history.replaceState({}, '', url.toString());
  }, [activeApartment, selectedDestinationId, campusId, showingBuildings, customDestination, direction, preference, compareApartment]);

  const pickApartment = useCallback((id: string) => {
    setList(isBuildingId(id) ? 'buildings' : 'mine');
    setSelectedApartmentId(id);
  }, []);
  /** Phone: the route sheet comes up small, so the map stays in view */
  const showRouteSummary = useCallback(() => {
    if (!phoneRef.current) return; // on a computer the route is always in view, and an open card can stay
    if (mobilePanelRef.current !== 'route') setRouteDetent('peek');
    setMobilePanel('route');
    setBrowseDetent('peek');
    setSelectedPlaceId('');
    setSelectedVolcanoId('');
  }, []);
  const handleSelectApartment = useCallback((id: string) => {
    pickApartment(id);
    showRouteSummary();
  }, [pickApartment, showRouteSummary]);

  const handleChangePinDropMode = useCallback((mode: PinDropMode) => {
    setPinDropMode(mode);
    if (mode !== 'none') setMobilePanel('map');
  }, []);

  /** A destination tapped on the map: on a phone nothing else would show that it worked */
  const handlePickDestination = useCallback((id: string) => {
    setSelectedDestinationId(id);
    showRouteSummary();
  }, [showRouteSummary]);

  const handleStartWalk = useCallback((next: boolean) => {
    setWalking(next);
    if (next) setMobilePanel('map');
    else if (mobilePanelRef.current === 'map') showRouteSummary(); // unless another sheet was opened during the walk
  }, [showRouteSummary]);

  const handleSetDestinationAt = useCallback((lng: number, lat: number, name: string) => {
    setCustomDestination(customPin(lng, lat, name));
    setSelectedDestinationId('custom-pin');
  }, []);

  const mineChildcare = useMemo(() => {
    const out: Record<string, ChildcareNear[]> = {};
    if (network && childcare.data) for (const a of mine) out[a.id] = childcareNear(childcare.data, network, a);
    return out;
  }, [mine, network, childcare.data]);
  const childcareOfBuilding = useCallback(
    (b: Apartment) => childcareNear(childcare.data!, network!, b),
    [network, childcare.data],
  );
  const buildingChildcare = useBatched(BUILDINGS, buildingScores.done === BUILDINGS.length && network && childcare.data ? childcareOfBuilding : null);
  const childcareByApartmentId = useMemo(
    () => ({ ...mineChildcare, ...buildingChildcare.values }),
    [mineChildcare, buildingChildcare.values],
  );

  /** The user's own listings in each building */
  const listingsByBuilding = useMemo(() => {
    const out: Record<string, Apartment[]> = {};
    for (const a of mine) {
      const b = buildingFor(a);
      if (b) (out[b.id] ??= []).push(a);
    }
    return out;
  }, [mine]);
  const handleChangeList = (next: ListSource) => {
    // Stay at the same place when it is in both lists
    const match =
      activeApartment && (next === 'buildings' ? buildingFor(activeApartment) : listingsByBuilding[activeApartment.id]?.[0]);
    setList(next);
    setCompareId('');
    if (match) setSelectedApartmentId(match.id);
    else setSelectedApartmentId((next === 'buildings' ? BUILDINGS : mine)[0]?.id ?? '');
  };

  const handleChildcareRoute = useCallback(
    (apartmentId: string, c: ChildcareNear) => {
      setSelectedApartmentId(apartmentId);
      handleSetDestinationAt(c.lng, c.lat, c.name);
      const home = everythingRef.current.find((a) => a.id === apartmentId);
      setShowPoints([...(home ? [[home.lng, home.lat] as [number, number]] : []), [c.lng, c.lat]]);
      showRouteSummary();
    },
    [handleSetDestinationAt, showRouteSummary],
  );

  const handleShowEveryday = useCallback((apartmentId: string) => {
    pickApartment(apartmentId);
    setSelectedDestinationId('everyday');
    const home = everythingRef.current.find((a) => a.id === apartmentId);
    const day = home && everydayFor?.(home);
    if (day) setShowPoints(day.route.coordinates);
    showRouteSummary();
  }, [pickApartment, everydayFor, showRouteSummary]);
  const handleShowDay = useCallback((tour: DayTour) => {
    setDayTour(tour);
    setSelectedDestinationId('viewings');
    setViewingsTab(null);
    setShowPoints(tour.route.coordinates);
    showRouteSummary();
  }, [showRouteSummary]);
  const dayStops = useMemo(
    () => (showsDay ? dayTour.stops : showsEveryday ? activeEveryday?.stops ?? null : null),
    [showsDay, dayTour, showsEveryday, activeEveryday],
  );
  const dayStarts = useMemo(
    () => (customDestination ? [customDestination, ...destinations] : destinations),
    [customDestination, destinations],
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

  const everythingRef = useRef(everything);
  everythingRef.current = everything;
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const handleAddCustomApartments = useCallback((incoming: Apartment[]) => {
    const merged = mergeApartments(mineRef.current, incoming);
    // Coordinates may have changed, so work these routes out again
    setCustomCampusRoutes({});
    setMine(merged.apartments);
    setList('mine');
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
  const mineFlood = useMemo<FloodResults>(
    () => (flood.data ? Object.fromEntries(mine.map((a) => [a.id, floodAt(a, flood.data!)])) : {}),
    [flood.data, mine],
  );
  const floodOfBuilding = useCallback((b: Apartment) => floodAt(b, flood.data!), [flood.data]);
  const buildingFlood = useBatched(BUILDINGS, buildingsNeeded && flood.data ? floodOfBuilding : null);
  const floodResults = useMemo<FloodResults>(
    () => ({ ...mineFlood, ...buildingFlood.values }),
    [mineFlood, buildingFlood.values],
  );

  useKeyboardInset();

  const places = usePlaces(network, activeApartment);
  const selectedPlace = useMemo(
    () => places.all.find((p) => p.id === selectedPlaceId) ?? null,
    [places.all, selectedPlaceId],
  );
  const selectedVolcano = VOLCANOES.find((v) => v.id === selectedVolcanoId) ?? null;

  const handleSelectPlace = useCallback((id: string) => {
    if (id) setMobilePanel('map');
    setSelectedPlaceId(id);
    setSelectedVolcanoId('');
  }, []);
  const handleSelectVolcano = useCallback((id: string) => {
    if (id) setMobilePanel('map');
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
        setMine((prev) => [...prev, customApt]);
        setList('mine');
        setSelectedApartmentId(id);
        setPinDropMode('none');
        showRouteSummary();
        return;
      }

      if (pinDropMode === 'destination') {
        setCustomDestination(customPin(lng, lat, ''));
        setSelectedDestinationId('custom-pin');
        setPinDropMode('none');
        showRouteSummary();
      }
    },
    [pinDropMode, showRouteSummary],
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
    const csv = exportComparisonCsv(exportRows, publicMode, campusDestination.shortName);
    const suffix = publicMode ? 'public' : 'full';
    downloadTextFile(
      `auckland-cbd-apartments-${suffix}.csv`,
      csv,
      'text/csv;charset=utf-8;',
    );
  }, [exportRows, publicMode, campusDestination]);

  const handleExportJson = useCallback(() => {
    const json = exportComparisonJson(exportRows, publicMode);
    const suffix = publicMode ? 'public' : 'full';
    downloadTextFile(
      `auckland-cbd-apartments-${suffix}.json`,
      json,
      'application/json;charset=utf-8;',
    );
  }, [exportRows, publicMode]);

  const closePanel = () => setMobilePanel('map');
  /** `up` is false when a layer or search was just turned off: a list underneath must not spring open */
  const openBrowse = (up = true) => {
    setMobilePanel('map');
    setBrowseDetent(up ? 'half' : 'peek');
  };
  const cardOpen = selectedPlace !== null || selectedVolcano !== null;
  const browsing = showBikes || showFlood || places.active;
  const browseSheet: ListSheet = { open: mobilePanel === 'map', detent: browseDetent, onDetent: setBrowseDetent };

  /** Tapping the open tab puts its sheet away; Map puts everything away */
  const handleTab = (id: MobilePanel) => {
    handleSelectPlace('');
    if (id === 'map') {
      setMobilePanel('map');
      setBrowseDetent('peek');
      return;
    }
    const setDetent = id === 'list' ? setListDetent : setRouteDetent;
    if (mobilePanel === id && (id === 'list' || routeDetent !== 'peek')) {
      setMobilePanel('map');
      return;
    }
    setDetent('half');
    setBrowseDetent('peek');
    setMobilePanel(id);
  };

  /** The map answers a tap by putting away whatever covers it, the way a phone map does */
  const handleMapTap = () => {
    if (!phone) return false;
    if (mobilePanel === 'list') {
      setMobilePanel('map');
      return true;
    }
    if (mobilePanel === 'route') {
      if (routeDetent === 'peek') {
        setMobilePanel('map');
        return false;
      }
      setRouteDetent('peek');
      return true;
    }
    if (browsing && browseDetent !== 'peek') {
      setBrowseDetent('peek');
      return !cardOpen;
    }
    return false;
  };

  const phoneInset = (() => {
    if (!phone) return 0;
    const half = isSideways() ? 0 : (window.innerHeight - 56) * 0.52;
    if (mobilePanel !== 'map') return mobilePanel === 'route' && routeDetent === 'peek' ? PEEK_PX : half;
    if (cardOpen) return isSideways() ? 0 : 240;
    if (browsing) return browseDetent === 'peek' ? PEEK_PX : half;
    return 0;
  })();

  const routeSummary = (() => {
    if (!activeRoute) return routeLoading ? 'Finding a route…' : 'No route yet';
    const walk = getDirectionalProfile(activeRoute, walkDirection);
    if (showsDay || showsEveryday) {
      return `${showsDay ? `${dayTour.stops.length} viewings` : 'Everyday route'}: ${Math.round(walk.durationSec / 60)} min, ${(walk.distanceM / 1000).toFixed(1)} km`;
    }
    const to = resolvedDestination?.shortName ?? '';
    return `${Math.max(1, Math.round(walk.durationSec / 60))} min ${direction === 'return' ? 'home from' : 'to'} ${to}, ${Math.round(walk.distanceM)} m`;
  })();

  const activeEffort = activeApartment ? effortByApartmentId[activeApartment.id] ?? null : null;
  const shownGrade = showsDay ? null : showsEveryday ? activeEveryday?.grade : activeEffort?.grade;

  return (
    <div className="app-shell relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 md:flex-row">
      <Sheet
        label="Apartments"
        title={showingBuildings ? 'Apartment buildings' : 'My apartments'}
        sub={`Walks and slopes to ${campusDestination.shortName}`}
        closeLabel="Close apartments"
        onClose={closePanel}
        open={mobilePanel === 'list'}
        detent={listDetent}
        detents={PANEL_DETENTS}
        onDetent={setListDetent}
        z="z-[32]"
        desktopClass={`no-print overflow-hidden ${sidebarOpen ? 'flex' : 'hidden'}`}
        desktopBodyClass="contents"
      >
      <ApartmentSidebar
        apartments={apartments}
        effortByApartmentId={effortByApartmentId}
        campusPeakByApartmentId={campusPeakByApartmentId}
        list={list}
        myCount={mine.length}
        buildingCount={BUILDINGS.length}
        onChangeList={handleChangeList}
        scored={showingBuildings && networkStatus === 'ready' ? buildingScores.done : null}
        listingsByBuilding={listingsByBuilding}
        startedCount={everything.filter((a) => isStarted(viewings.viewings[a.id])).length}
        campus={campusDestination}
        onChangeCampus={handleChangeCampus}
        selectedApartmentId={activeApartment?.id ?? ''}
        publicMode={publicMode}
        pinDropMode={pinDropMode}
        onSelectApartment={handleSelectApartment}
        onPickImported={pickApartment}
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
          openBrowse();
        }}
        onOpenViewings={() => setViewingsTab(Object.values(viewings.viewings).some(isStarted) ? 'compare' : 'plan')}
        everyday={everydayById}
        onShowEveryday={handleShowEveryday}
        onNeedEveryday={setEverydaySorted}
        details={detailsFor}
      />
      </Sheet>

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
            direction={walkDirection}
            hoveredPoint={hoveredPoint}
            slopes={slopes}
            exaggeration={exaggeration}
            showBuildings={showBuildings}
            showSlopeHeatmap={showSlopeHeatmap}
            pinDropMode={pinDropMode}
            publicMode={publicMode}
            onSelectApartment={handleSelectApartment}
            onSelectDestination={handlePickDestination}
            onChangeExaggeration={setExaggeration}
            onToggleBuildings={() => setShowBuildings((b) => !b)}
            onToggleSlopeHeatmap={() => setShowSlopeHeatmap((s) => !s)}
            onChangePinDropMode={handleChangePinDropMode}
            onMapPinDrop={handleMapPinDrop}
            compareRoute={compareRoute}
            stops={dayStops}
            walking={walking}
            onWalkingChange={handleStartWalk}
            onHoverPoint={setHoveredPoint}
            onSetDestinationAt={(lng, lat, name) => {
              handleSetDestinationAt(lng, lat, name);
              showRouteSummary();
            }}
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
            phoneInset={phoneInset}
            phonePanelOpen={phone && mobilePanel !== 'map'}
            fitRoute={phone && mobilePanel === 'route' && routeDetent !== 'peek'}
            onMapTap={handleMapTap}
            onOpenMapSheet={() => {
              setMobilePanel('map');
              setBrowseDetent('peek');
              handleSelectPlace('');
            }}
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
                  setMobilePanel('map');
                  handleSelectVolcano('');
                }}
                bikesOn={showBikes}
                onToggleBikes={() => {
                  handleShowBikes(!showBikes);
                  openBrowse(!showBikes);
                  handleSelectPlace('');
                  places.clear(); // the two lists use the same space
                }}
                floodOn={showFlood}
                onToggleFlood={() => {
                  handleShowFlood(!showFlood);
                  openBrowse(!showFlood);
                  handleSelectPlace('');
                  places.clear();
                }}
                onInteract={(searching) => {
                  handleSelectPlace('');
                  openBrowse(searching);
                }}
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
                    sheet={browseSheet}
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
                    onSelect={pickApartment}
                    onClose={() => handleShowFlood(false)}
                    sheet={browseSheet}
                  />
                )}
                <PlacesResults
                  places={places}
                  fromName={activeApartment?.name ?? ''}
                  selectedId={selectedPlaceId}
                  covered={selectedVolcano !== null}
                  onSelect={handleSelectPlace}
                  onClose={() => {
                    places.clear();
                    openBrowse(false);
                  }}
                  sheet={browseSheet}
                />
                {selectedPlace && (
                  <PlaceCard
                    place={selectedPlace}
                    fromName={activeApartment?.name ?? ''}
                    onClose={() => handleSelectPlace('')}
                    onRoute={() => {
                      handleSetDestinationAt(selectedPlace.lng, selectedPlace.lat, selectedPlace.name);
                      handleSelectPlace('');
                      showRouteSummary();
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

        <Sheet
          label="Route"
          title={
            <span className="flex items-center gap-2">
              {shownGrade && (
                <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[13px] font-extrabold ${GRADE_PILL_CLASSES[shownGrade]}`}>
                  {shownGrade}
                  <span className="sr-only"> grade</span>
                </span>
              )}
              <span className="truncate">{showsDay ? 'Viewing day' : activeApartment?.name}</span>
            </span>
          }
          sub={routeSummary}
          actions={
            activeRoute && (
              <button
                type="button"
                onClick={() => handleStartWalk(true)}
                aria-label="Walk this route in 3D"
                className="flex shrink-0 items-center gap-1.5 rounded-full bg-sky-500 px-3.5 text-[15px] font-semibold text-slate-950"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden />
                Walk
              </button>
            )
          }
          closeLabel="Close route"
          onClose={closePanel}
          open={mobilePanel === 'route'}
          detent={routeDetent}
          detents={LIST_DETENTS}
          onDetent={setRouteDetent}
          z="z-[32]"
          desktopClass="max-h-[60dvh] shrink-0 overflow-y-auto"
          desktopBodyClass="contents"
        >
        <ElevationProfilePanel
          apartment={activeApartment}
          effort={activeEffort}
          campus={campusDestination}
          everyday={{
            plan: activeEveryday,
            ready: everydayFor !== null,
            failed: networkStatus !== 'loading' && everydayFor === null && (childcare.failed || networkStatus === 'failed'),
            onRetry: childcare.retry,
            settings: everydaySettings,
            onChange: handleChangeEveryday,
            centres: childcare.data ?? [],
            shops: SUPERMARKETS,
          }}
          dayTour={dayTour}
          onEditDay={() => setViewingsTab('plan')}
          destinations={destinations}
          customDestination={customDestination}
          selectedDestinationId={selectedDestinationId}
          resolvedDestination={resolvedDestination}
          route={activeRoute}
          routeLoading={routeLoading}
          direction={walkDirection}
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
          onOpenDetails={() => {
            setDetailsFor({ id: activeApartment?.id ?? '' });
            setListDetent('full');
            setMobilePanel('list');
          }}
        />
        </Sheet>
      </main>

      <nav
        aria-label="Panels"
        className="phone-nav no-print relative z-40 grid shrink-0 grid-cols-3 border-t border-slate-800 bg-slate-950 md:hidden"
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
            onClick={() => handleTab(id)}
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
        tab={publicMode ? null : viewingsTab}
        onTab={setViewingsTab}
        network={network}
        networkFailed={networkStatus === 'failed'}
        starts={dayStarts}
        onShowDay={handleShowDay}
        apartments={everything}
        effortByApartmentId={effortByApartmentId}
        childcareByApartmentId={childcareByApartmentId}
        floodResults={floodResults}
        campusName={campusDestination.shortName}
        state={viewings}
        onClose={() => setViewingsTab(null)}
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
        everyday={everydayById}
        campusName={campusDestination.shortName}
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
