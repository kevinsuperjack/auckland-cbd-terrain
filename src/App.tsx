import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apartments as privateApartments } from 'virtual:private-data';
import destinationsData from './data/destinations.json';
import { getDirectionalProfile } from './lib/gradient';
import { isSideways, LIST_DETENTS, PEEK_PX, Sheet, useIsPhone, type ListSheet } from './components/Sheet';
import type { Detent } from './lib/sheet';
import type {
  Apartment,
  CachedRoutesMap,
  Destination,
  ElevationPoint,
  ListSource,
  PinDropMode,
  WalkDirection,
} from './types';
import { isInAuckland } from './lib/geocoding';
import { mergeApartments } from './lib/importMerge';
import { routeOnNetwork, SCORING_PREFERENCE } from './lib/network';
import { exportComparisonCsv, exportComparisonJson } from './lib/csv';
import { TerrainMap3D, TOOL_BUTTON } from './components/TerrainMap3D';
import { PlacesBar, PlacesResults, usePlaces } from './components/PlacesPanel';
import { useFlood } from './lib/useFlood';
import { useChildcare } from './components/ChildcareList';
import { useViewings } from './components/ViewingChecklist';
import type { ViewingsTab } from './components/ViewingsModal';
import type { DayTour } from './components/DayPlanner';
import {
  everydayPlanner,
  readEveryday,
  saveEveryday,
  type EverydayPlan,
  type EverydaySettings,
} from './lib/everyday';
import { findCampus, initialCampusId, readSavedCampus, saveCampus } from './lib/campuses';
import { BUILDINGS, buildingFor, isBuildingId } from './lib/buildings';
import { useBatched } from './lib/useBatched';
import { isStarted } from './lib/viewings';
import type { ChildcareNear } from './lib/childcare';
import { loadBikeLanes, type BikeLanes } from './lib/bikeLanes';
import { PlaceCard, VolcanoCard } from './components/MapCards';
import { VOLCANOES } from './data/volcanoes';
import { ApartmentSidebar } from './components/ApartmentSidebar';
import { ElevationProfilePanel, GRADE_PILL_CLASSES } from './components/ElevationProfilePanel';
import { useApartmentScores, supermarketDistances } from './hooks/useApartmentScores';
import { useActiveRoute } from './hooks/useActiveRoute';
import { List, Map as MapIcon, PanelLeftOpen, Play, Route as RouteIcon } from 'lucide-react';

const CompareModal = React.lazy(() =>
  import('./components/CompareModal').then((m) => ({ default: m.CompareModal })),
);
const ViewingsModal = React.lazy(() =>
  import('./components/ViewingsModal').then((m) => ({ default: m.ViewingsModal })),
);
const BikePanel = React.lazy(() =>
  import('./components/BikePanel').then((m) => ({ default: m.BikePanel })),
);
const FloodPanel = React.lazy(() =>
  import('./components/FloodPanel').then((m) => ({ default: m.FloodPanel })),
);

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
  INITIAL_APARTMENTS.length === 0 ||
  PARAMS.get('list') === 'buildings' ||
  isBuildingId(PARAMS.get('apt') ?? '')
    ? 'buildings'
    : 'mine';
const INITIAL_CHOICES = INITIAL_LIST === 'buildings' ? BUILDINGS : INITIAL_APARTMENTS;

function readInitialPublicMode(): boolean {
  if (typeof window === 'undefined') return false;
  return PARAMS.get('mode') === 'public' || SHARED_VIEW;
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

function readCustomDestination(): Destination | null {
  const lat = Number(PARAMS.get('dlat'));
  const lng = Number(PARAMS.get('dlng'));
  return isInAuckland(lat, lng)
    ? customPin(lng, lat, (PARAMS.get('dname') ?? '').slice(0, 80))
    : null;
}

const SIDEBAR_KEY = 'terrain-sidebar-open';
function readSidebarOpen(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== 'no';
  } catch {
    return true;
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
      document.documentElement.style.setProperty(
        '--keyboard',
        `${covered > 120 ? Math.round(covered) : 0}px`,
      );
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
  const destinations = useMemo<Destination[]>(
    () => [campusDestination, ...INITIAL_DESTINATIONS],
    [campusDestination],
  );
  const [publicMode, setPublicMode] = useState<boolean>(readInitialPublicMode);

  const [selectedApartmentId, setSelectedApartmentId] = useState<string>(
    INITIAL_CHOICES.find((a) => a.id === PARAMS.get('apt'))?.id ?? INITIAL_CHOICES[0]?.id ?? '',
  );
  const [customDestination, setCustomDestination] = useState<Destination | null>(
    readCustomDestination,
  );
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>(
    PARAMS.get('dest') === 'custom-pin' && customDestination
      ? 'custom-pin'
      : INITIAL_DESTINATIONS.find((d) => d.id === PARAMS.get('dest'))?.id ??
          (['nearest-supermarket', 'everyday'].find((id) => id === PARAMS.get('dest')) ??
            campusId),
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
  const [browseDetent, setBrowseDetent] = useState<Detent>('half');
  const [detailsFor, setDetailsFor] = useState<{ id: string } | null>(null);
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

  const [showFlood, setShowFlood] = useState(false);
  const [floodRequested, setFloodRequested] = useState(false);
  const floodEnabled = showFlood || floodRequested || compareOpen || viewingsOpen;

  const viewings = useViewings();
  const childcare = useChildcare();
  const flood = useFlood(floodEnabled);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(readSidebarOpen);
  const [selectedPlaceId, setSelectedPlaceId] = useState('');
  const [showVolcanoes, setShowVolcanoes] = useState(false);
  const [selectedVolcanoId, setSelectedVolcanoId] = useState('');
  const [showBikes, setShowBikes] = useState(false);
  const [bikeLanes, setBikeLanes] = useState<BikeLanes | null>(null);
  const [bikesFailed, setBikesFailed] = useState(false);
  const [selectedBikeLane, setSelectedBikeLane] = useState('');

  const buildingsNeeded = buildingsOpened || viewingsOpen;

  const {
    network,
    networkStatus,
    slopes,
    customCampusRoutes,
    resetCustomCampusRoutes,
    effortByApartmentId,
    campusPeakByApartmentId,
    buildingScoresDone,
    childcareByApartmentId,
    floodResults,
    noiseByApartmentId,
  } = useApartmentScores({
    mine,
    campusDestination,
    destinations,
    buildingsNeeded,
    childcareData: childcare.data,
    floodData: flood.data,
    cachedRoutes: CACHED_ROUTES,
  });

  const handleChangeCampus = useCallback(
    (id: string) => {
      resetCustomCampusRoutes();
      setCampusId(id);
      setSelectedDestinationId((now) => (now === 'everyday' ? now : id));
      saveCampus(id);
    },
    [resetCustomCampusRoutes],
  );

  const activeApartment = useMemo(
    () => apartments.find((a) => a.id === selectedApartmentId) ?? apartments[0] ?? null,
    [apartments, selectedApartmentId],
  );

  const everydayFor = useMemo(
    () =>
      network && (childcare.data || everydaySettings.centre === 'none')
        ? everydayPlanner(
            network,
            campusDestination,
            childcare.data ?? [],
            SUPERMARKETS,
            slopes,
            everydaySettings,
          )
        : null,
    [network, childcare.data, campusDestination, slopes, everydaySettings],
  );
  const mineEveryday = useBatched(mine, everydayFor);
  const buildingEveryday = useBatched(
    BUILDINGS,
    (everydaySorted || compareOpen) && showingBuildings && buildingScoresDone === BUILDINGS.length
      ? everydayFor
      : null,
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

  useEffect(() => {
    setSelectedDestinationId((now) => (now === 'viewings' ? campusId : now));
  }, [selectedApartmentId, publicMode, campusId]);
  useEffect(() => {
    if (publicMode) setDayTour(null);
  }, [publicMode]);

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

  const resetHoverPoint = useCallback(() => setHoveredPoint(null), []);

  const { activeRoute, routeLoading } = useActiveRoute({
    activeApartment,
    resolvedDestination,
    campusDestinationId: campusDestination.id,
    customCampusRoutes,
    network,
    networkStatus,
    preference,
    showsEveryday,
    showsDay,
    dayTourRoute: dayTour?.route ?? null,
    activeEverydayRoute: activeEveryday?.route ?? null,
    cachedRoutes: CACHED_ROUTES,
    onResetHoverPoint: resetHoverPoint,
  });

  const compareApartment = useMemo(
    () => apartments.find((a) => a.id === compareId && a.id !== activeApartment?.id) ?? null,
    [apartments, compareId, activeApartment],
  );
  const compareRoute = useMemo(
    () =>
      showsDay
        ? null
        : showsEveryday
          ? (compareApartment && everydayFor?.(compareApartment)?.route) ?? null
          : network && compareApartment && resolvedDestination
            ? routeOnNetwork(network, compareApartment, resolvedDestination, preference)
            : null,
    [network, compareApartment, resolvedDestination, preference, showsDay, showsEveryday, everydayFor],
  );

  const walkDirection: WalkDirection = showsEveryday || showsDay ? 'outbound' : direction;

  useEffect(() => {
    setWalking(false);
    setHoveredPoint(null);
  }, [activeRoute, walkDirection]);

  // Unified URL sync (including publicMode)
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
    put('mode', publicMode ? 'public' : '');
    window.history.replaceState({}, '', url.toString());
  }, [
    activeApartment,
    selectedDestinationId,
    campusId,
    showingBuildings,
    customDestination,
    direction,
    preference,
    compareApartment,
    publicMode,
  ]);

  const pickApartment = useCallback((id: string) => {
    setList(isBuildingId(id) ? 'buildings' : 'mine');
    setSelectedApartmentId(id);
  }, []);

  const showRouteSummary = useCallback(() => {
    if (!phoneRef.current) return;
    if (mobilePanelRef.current !== 'route') setRouteDetent('peek');
    setMobilePanel('route');
    setBrowseDetent('peek');
    setSelectedPlaceId('');
    setSelectedVolcanoId('');
  }, []);

  const handleSelectApartment = useCallback(
    (id: string) => {
      pickApartment(id);
      showRouteSummary();
    },
    [pickApartment, showRouteSummary],
  );

  const handleChangePinDropMode = useCallback((mode: PinDropMode) => {
    setPinDropMode(mode);
    if (mode !== 'none') setMobilePanel('map');
  }, []);

  const handlePickDestination = useCallback(
    (id: string) => {
      setSelectedDestinationId(id);
      showRouteSummary();
    },
    [showRouteSummary],
  );

  const handleStartWalk = useCallback(
    (next: boolean) => {
      setWalking(next);
      if (next) setMobilePanel('map');
      else if (mobilePanelRef.current === 'map') showRouteSummary();
    },
    [showRouteSummary],
  );

  const handleSetDestinationAt = useCallback((lng: number, lat: number, name: string) => {
    setCustomDestination(customPin(lng, lat, name));
    setSelectedDestinationId('custom-pin');
  }, []);

  const listingsByBuilding = useMemo(() => {
    const out: Record<string, Apartment[]> = {};
    for (const a of mine) {
      const b = buildingFor(a);
      if (b) (out[b.id] ??= []).push(a);
    }
    return out;
  }, [mine]);

  const handleChangeList = useCallback(
    (next: ListSource) => {
      const match =
        activeApartment &&
        (next === 'buildings'
          ? buildingFor(activeApartment)
          : listingsByBuilding[activeApartment.id]?.[0]);
      setList(next);
      setCompareId('');
      if (match) setSelectedApartmentId(match.id);
      else setSelectedApartmentId((next === 'buildings' ? BUILDINGS : mine)[0]?.id ?? '');
    },
    [activeApartment, listingsByBuilding, mine],
  );

  const everythingRef = useRef(everything);
  everythingRef.current = everything;
  const mineRef = useRef(mine);
  mineRef.current = mine;

  const handleChildcareRoute = useCallback(
    (apartmentId: string, c: ChildcareNear) => {
      setSelectedApartmentId(apartmentId);
      handleSetDestinationAt(c.lng, c.lat, c.name);
      const home = everythingRef.current.find((a) => a.id === apartmentId);
      setShowPoints([
        ...(home ? [[home.lng, home.lat] as [number, number]] : []),
        [c.lng, c.lat],
      ]);
      showRouteSummary();
    },
    [handleSetDestinationAt, showRouteSummary],
  );

  const handleShowEveryday = useCallback(
    (apartmentId: string) => {
      pickApartment(apartmentId);
      setSelectedDestinationId('everyday');
      const home = everythingRef.current.find((a) => a.id === apartmentId);
      const day = home && everydayFor?.(home);
      if (day) setShowPoints(day.route.coordinates);
      showRouteSummary();
    },
    [pickApartment, everydayFor, showRouteSummary],
  );

  const handleShowDay = useCallback(
    (tour: DayTour) => {
      setDayTour(tour);
      setSelectedDestinationId('viewings');
      setViewingsTab(null);
      setShowPoints(tour.route.coordinates);
      showRouteSummary();
    },
    [showRouteSummary],
  );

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
    setPublicMode((prev) => !prev);
  }, []);

  const handleAddCustomApartments = useCallback(
    (incoming: Apartment[]) => {
      const merged = mergeApartments(mineRef.current, incoming);
      resetCustomCampusRoutes();
      setMine(merged.apartments);
      setList('mine');
      return merged;
    },
    [resetCustomCampusRoutes],
  );

  const handleToggleSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open);
    try {
      localStorage.setItem(SIDEBAR_KEY, open ? 'yes' : 'no');
    } catch {
      // Storage blocked: the choice lasts until reload
    }
    requestAnimationFrame(() =>
      document.getElementById(open ? 'hide-apartments' : 'show-apartments')?.focus(),
    );
  }, []);

  const loadBikes = useCallback(() => {
    setBikesFailed(false);
    loadBikeLanes()
      .then(setBikeLanes)
      .catch(() => setBikesFailed(true));
  }, []);

  const handleShowBikes = useCallback(
    (on: boolean) => {
      setShowBikes(on);
      setSelectedBikeLane('');
      if (on) setShowFlood(false);
      if (on && !bikeLanes) loadBikes();
    },
    [bikeLanes, loadBikes],
  );

  const handleShowFlood = useCallback(
    (on: boolean) => {
      if (on) setFloodRequested(true);
      setShowFlood(on);
      if (on) handleShowBikes(false);
    },
    [handleShowBikes],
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
    downloadTextFile(`auckland-cbd-apartments-${suffix}.csv`, csv, 'text/csv;charset=utf-8;');
  }, [exportRows, publicMode, campusDestination]);

  const handleExportJson = useCallback(() => {
    const json = exportComparisonJson(exportRows, publicMode);
    const suffix = publicMode ? 'public' : 'full';
    downloadTextFile(`auckland-cbd-apartments-${suffix}.json`, json, 'application/json;charset=utf-8;');
  }, [exportRows, publicMode]);

  const closePanel = useCallback(() => setMobilePanel('map'), []);
  const openBrowse = useCallback((up = true) => {
    setMobilePanel('map');
    setBrowseDetent(up ? 'half' : 'peek');
  }, []);

  const cardOpen = selectedPlace !== null || selectedVolcano !== null;
  const browsing = showBikes || showFlood || places.active;
  const browseSheet: ListSheet = useMemo(
    () => ({ open: mobilePanel === 'map', detent: browseDetent, onDetent: setBrowseDetent }),
    [mobilePanel, browseDetent],
  );

  const handleTab = (id: MobilePanel) => {
    handleSelectPlace('');
    handleSelectVolcano('');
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

  const handleMapTap = useCallback(() => {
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
  }, [phone, mobilePanel, routeDetent, browsing, browseDetent, cardOpen]);

  const phoneInset = (() => {
    if (!phone) return 0;
    const half = isSideways() ? 0 : (window.innerHeight - 56) * 0.62;
    if (mobilePanel !== 'map') {
      return mobilePanel === 'route' && routeDetent === 'peek' ? PEEK_PX : half;
    }
    if (cardOpen) return isSideways() ? 0 : 240;
    if (browsing) return browseDetent === 'peek' ? PEEK_PX : half;
    return 0;
  })();

  const routeSummary = useMemo(() => {
    if (!activeRoute) return routeLoading ? 'Finding a route…' : 'No route yet';
    const walk = getDirectionalProfile(activeRoute, walkDirection);
    if (showsDay || showsEveryday) {
      return `${showsDay ? `${dayTour.stops.length} viewings` : 'Everyday route'}: ${Math.round(
        walk.durationSec / 60,
      )} min, ${(walk.distanceM / 1000).toFixed(1)} km`;
    }
    const to = resolvedDestination?.shortName ?? '';
    return `${Math.max(1, Math.round(walk.durationSec / 60))} min ${
      direction === 'return' ? 'home from' : 'to'
    } ${to}, ${Math.round(walk.distanceM)} m`;
  }, [
    activeRoute,
    routeLoading,
    walkDirection,
    showsDay,
    showsEveryday,
    dayTour,
    resolvedDestination,
    direction,
  ]);

  const startedCount = useMemo(
    () => everything.filter((a) => isStarted(viewings.viewings[a.id])).length,
    [everything, viewings.viewings],
  );

  const childcareProp = useMemo(
    () => ({
      byApartment: childcareByApartmentId,
      failed: childcare.failed || networkStatus === 'failed',
      retry: childcare.retry,
    }),
    [childcareByApartmentId, childcare.failed, networkStatus, childcare.retry],
  );

  const floodProp = useMemo(
    () => ({ results: floodResults, failed: flood.failed, loading: flood.loading }),
    [floodResults, flood.failed, flood.loading],
  );

  const handleOpenCompare = useCallback(() => setCompareOpen(true), []);
  const handleHideSidebar = useCallback(() => handleToggleSidebar(false), [handleToggleSidebar]);
  const handleShowFloodForApartment = useCallback(
    (id: string) => {
      setSelectedApartmentId(id);
      handleShowFlood(true);
      handleSelectPlace('');
      handleSelectVolcano('');
      places.clear();
      openBrowse();
    },
    [handleShowFlood, handleSelectPlace, handleSelectVolcano, places, openBrowse],
  );
  const handleOpenViewings = useCallback(
    () => setViewingsTab(Object.values(viewings.viewings).some(isStarted) ? 'compare' : 'plan'),
    [viewings.viewings],
  );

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
          scored={showingBuildings && networkStatus === 'ready' ? buildingScoresDone : null}
          listingsByBuilding={listingsByBuilding}
          startedCount={startedCount}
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
          onOpenCompare={handleOpenCompare}
          onExportCsv={handleExportCsv}
          onExportJson={handleExportJson}
          sharedView={SHARED_VIEW}
          onHide={handleHideSidebar}
          childcare={childcareProp}
          onChildcareRoute={handleChildcareRoute}
          viewings={viewings}
          flood={floodProp}
          noiseByApartmentId={noiseByApartmentId}
          onShowFlood={handleShowFloodForApartment}
          onOpenViewings={handleOpenViewings}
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
            resolvedDestinationId={showsDay ? '' : resolvedDestination?.id ?? ''}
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
            sidePanelOpen={browsing && !cardOpen}
            phoneInset={phoneInset}
            phonePanelOpen={phone && mobilePanel !== 'map'}
            fitRoute={phone && mobilePanel === 'route' && routeDetent !== 'peek'}
            onMapTap={handleMapTap}
            onOpenMapSheet={() => {
              setMobilePanel('map');
              setBrowseDetent('peek');
              handleSelectPlace('');
              handleSelectVolcano('');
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
                  places.clear();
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
                <Suspense fallback={null}>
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
                </Suspense>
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
                      handleSetDestinationAt(
                        selectedPlace.lng,
                        selectedPlace.lat,
                        selectedPlace.name,
                      );
                      handleSelectPlace('');
                      showRouteSummary();
                    }}
                  />
                )}
                {selectedVolcano && (
                  <VolcanoCard
                    volcano={selectedVolcano}
                    onClose={() => handleSelectVolcano('')}
                  />
                )}
              </>
            }
          />
          {networkStatus === 'loading' && (
            <div
              role="status"
              className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/70 text-sm"
            >
              Loading streets and slopes…
            </div>
          )}
          {networkStatus === 'failed' && (
            <div
              role="alert"
              className="absolute inset-x-3 bottom-16 z-20 rounded-lg border border-amber-500/50 bg-slate-950 px-3 py-2 text-sm text-amber-200 md:left-auto md:w-96"
            >
              Street data did not load, so routes may include steps and grades are not reliable.
              Reload the page to try again.
            </div>
          )}
        </div>

        <Sheet
          label="Route"
          title={
            <span className="flex items-center gap-2">
              {shownGrade && (
                <span
                  className={`shrink-0 rounded-md px-1.5 py-0.5 text-[13px] font-extrabold ${GRADE_PILL_CLASSES[shownGrade]}`}
                >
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
                aria-label="Walk — preview this route in 3D"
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
              failed:
                networkStatus !== 'loading' &&
                everydayFor === null &&
                (childcare.failed || networkStatus === 'failed'),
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

      <Suspense fallback={null}>
        {viewingsOpen && !publicMode && (
          <ViewingsModal
            tab={publicMode ? null : viewingsTab}
            onTab={setViewingsTab}
            network={network}
            networkFailed={networkStatus === 'failed'}
            starts={dayStarts}
            onShowDay={handleShowDay}
            apartments={everything}
            effortByApartmentId={effortByApartmentId}
            everydayById={everydayById}
            childcareByApartmentId={childcareByApartmentId}
            floodResults={floodResults}
            noiseByApartmentId={noiseByApartmentId}
            campusName={campusDestination.shortName}
            state={viewings}
            onClose={() => setViewingsTab(null)}
            onSelectApartment={handleSelectApartment}
            onDownload={downloadTextFile}
          />
        )}

        {compareOpen && (
          <CompareModal
            open={compareOpen}
            apartments={apartments}
            effortByApartmentId={effortByApartmentId}
            campusPeakByApartmentId={campusPeakByApartmentId}
            childcareByApartmentId={childcareByApartmentId}
            floodResults={floodResults}
            noiseByApartmentId={noiseByApartmentId}
            everyday={everydayById}
            campusName={campusDestination.shortName}
            destinations={destinations}
            selectedApartmentId={activeApartment?.id ?? ''}
            publicMode={publicMode}
            onClose={() => setCompareOpen(false)}
            onSelectApartment={handleSelectApartment}
            onOpenFinalists={() => {
              setCompareOpen(false);
              setViewingsTab('finalists');
            }}
            onExportCsv={handleExportCsv}
            onExportJson={handleExportJson}
          />
        )}
      </Suspense>
    </div>
  );
}

export default App;
