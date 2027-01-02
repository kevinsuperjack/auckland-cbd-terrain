import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { Stop } from '../lib/everyday';
import {
  ChevronDown,
  Compass,
  Layers,
  LocateFixed,
  MapPin,
  Mountain,
  Pause,
  Play,
  Ruler,
  X,
} from 'lucide-react';
import type {
  Apartment,
  ApartmentEffortSummary,
  Destination,
  ElevationPoint,
  PinDropMode,
  RouteProfile,
  SlopeBand,
  StreetSlopeGeoJSON,
  WalkDirection,
} from '../types';
import { getSlopeColor, haversineDistanceM, SLOPE_BANDS } from '../lib/gradient';
import { isInAuckland } from '../lib/geocoding';
import { registerTerrainProtocol } from '../lib/terrainProtocol';
import type { PlaceResult } from '../lib/places';
import type { BikeLanes } from '../lib/bikeLanes';
import type { FloodData } from '../lib/flood';
import { MapCard } from './MapCards';
import { isPhone, isSideways, PEEK_PX, Sheet, SIDE_SHEET_PX, useIsPhone } from './Sheet';
import {
  applyBuildingVisibility,
  BIKE_COLOR,
  BIKE_LAYERS,
  buildHoverPointGeoJson,
  buildRouteSegmentsGeoJson,
  DEFAULT_BEARING,
  DEFAULT_CENTER,
  DEFAULT_PITCH,
  DEFAULT_ZOOM,
  FLOOD_LAYERS,
  lineFeature,
  motionMs,
  readStreet,
  setupTerrainLayers,
  STREET_LAYERS,
  type StreetInfo,
} from './map/mapLayers';
import { useMapMarkers } from './map/useMapMarkers';
import { useUserLocation } from './map/useUserLocation';
import { useWalkAnimation } from './map/useWalkAnimation';

export interface TerrainMap3DProps {
  apartments: Apartment[];
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  destinations: Destination[];
  customDestination: Destination | null;
  selectedApartmentId: string;
  resolvedDestinationId: string;
  activeRoute: RouteProfile | null;
  direction: WalkDirection;
  hoveredPoint: ElevationPoint | null;
  slopes: StreetSlopeGeoJSON;
  exaggeration: number;
  showBuildings: boolean;
  showSlopeHeatmap: boolean;
  pinDropMode: PinDropMode;
  publicMode: boolean;
  onSelectApartment: (apartmentId: string) => void;
  onSelectDestination: (destinationId: string) => void;
  onChangeExaggeration: (value: number) => void;
  onToggleBuildings: () => void;
  onToggleSlopeHeatmap: () => void;
  onChangePinDropMode: (mode: PinDropMode) => void;
  onMapPinDrop: (lng: number, lat: number) => void;
  compareRoute: RouteProfile | null;
  stops: Stop[] | null;
  walking: boolean;
  onWalkingChange: (walking: boolean) => void;
  onHoverPoint: (point: ElevationPoint | null) => void;
  onSetDestinationAt: (lng: number, lat: number, name: string) => void;
  measureRoute: (a: [number, number], b: [number, number]) => RouteProfile | null;
  toolbarStart: React.ReactNode;
  searchBar: React.ReactNode;
  panels: React.ReactNode;
  places: PlaceResult[];
  placesKey: string;
  showPoints: [number, number][] | null;
  selectedPlace: PlaceResult | null;
  onSelectPlace: (id: string) => void;
  showVolcanoes: boolean;
  selectedVolcanoId: string;
  onSelectVolcano: (id: string) => void;
  bikeLanes: BikeLanes | null;
  flood: FloodData | null;
  selectedBikeLane: string;
  /** Desktop: whether a left browse side panel (bike/flood/places) is currently open */
  sidePanelOpen?: boolean;
  phoneInset: number;
  phonePanelOpen: boolean;
  fitRoute: boolean;
  onMapTap: () => boolean;
  onOpenMapSheet: () => void;
}

export const TOOL_BUTTON =
  'flex shrink-0 whitespace-nowrap min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-slate-800 disabled:opacity-40';

export const TerrainMap3D: React.FC<TerrainMap3DProps> = ({
  apartments,
  effortByApartmentId,
  destinations,
  customDestination,
  selectedApartmentId,
  resolvedDestinationId,
  activeRoute,
  direction,
  hoveredPoint,
  slopes,
  exaggeration,
  showBuildings,
  showSlopeHeatmap,
  pinDropMode,
  publicMode,
  onSelectApartment,
  onSelectDestination,
  onChangeExaggeration,
  onToggleBuildings,
  onToggleSlopeHeatmap,
  onChangePinDropMode,
  onMapPinDrop,
  compareRoute,
  stops,
  walking,
  onWalkingChange,
  onHoverPoint,
  onSetDestinationAt,
  measureRoute,
  toolbarStart,
  searchBar,
  panels,
  places,
  placesKey,
  showPoints,
  selectedPlace,
  onSelectPlace,
  showVolcanoes,
  selectedVolcanoId,
  onSelectVolcano,
  bikeLanes,
  flood,
  selectedBikeLane,
  sidePanelOpen,
  phoneInset,
  phonePanelOpen,
  fitRoute,
  onMapTap,
  onOpenMapSheet,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const basemapIconsRef = useRef<string[]>([]);
  const lastFlownAptRef = useRef<string>('');
  const walkButtonRef = useRef<HTMLButtonElement | null>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);
  onSelectPlaceRef.current = onSelectPlace;

  const [webglError, setWebglError] = useState<string | null>(null);
  const [mapWarning, setMapWarning] = useState<string | null>(null);

  const phone = useIsPhone();
  const tapWord = phone ? 'Tap' : 'Click';
  const [layersOpen, setLayersOpen] = useState(false);
  const layersOpenRef = useRef(layersOpen);
  layersOpenRef.current = layersOpen;
  const onMapTapRef = useRef(onMapTap);
  onMapTapRef.current = onMapTap;
  const [showRelief, setShowRelief] = useState(true);
  const [focusRoute, setFocusRoute] = useState(true);
  const [hoverStreet, setHoverStreet] = useState<StreetInfo | null>(null);
  const [pinnedStreet, setPinnedStreet] = useState<StreetInfo | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measurePts, setMeasurePts] = useState<[number, number][]>([]);
  const [styleReady, setStyleReady] = useState(false);
  const measuringRef = useRef(measuring);
  measuringRef.current = measuring;

  const measured = useMemo(
    () => (measurePts.length === 2 ? measureRoute(measurePts[0], measurePts[1]) : null),
    [measurePts, measureRoute],
  );

  const exaggerationRef = useRef(exaggeration);
  const showBuildingsRef = useRef(showBuildings);
  const showSlopeHeatmapRef = useRef(showSlopeHeatmap);
  const slopesRef = useRef(slopes);
  const activeRouteRef = useRef(activeRoute);
  const directionRef = useRef(direction);
  const hoveredPointRef = useRef(hoveredPoint);
  const pinDropModeRef = useRef(pinDropMode);
  const onMapPinDropRef = useRef(onMapPinDrop);

  exaggerationRef.current = exaggeration;
  showBuildingsRef.current = showBuildings;
  showSlopeHeatmapRef.current = showSlopeHeatmap;
  slopesRef.current = slopes;
  activeRouteRef.current = activeRoute;
  directionRef.current = direction;
  hoveredPointRef.current = hoveredPoint;
  pinDropModeRef.current = pinDropMode;
  onMapPinDropRef.current = onMapPinDrop;

  const routeGeoJson = useMemo(
    () => buildRouteSegmentsGeoJson(activeRoute, direction),
    [activeRoute, direction],
  );
  const hoverGeoJson = useMemo(() => buildHoverPointGeoJson(hoveredPoint), [hoveredPoint]);

  const usePointForTool = useCallback((lng: number, lat: number): boolean => {
    if (pinDropModeRef.current !== 'none') {
      onMapPinDropRef.current(lng, lat);
      return true;
    }
    if (measuringRef.current) {
      setMeasurePts((prev) => (prev.length === 1 ? [prev[0], [lng, lat]] : [[lng, lat]]));
      return true;
    }
    return false;
  }, []);

  const viewPadding = useCallback(
    () =>
      isPhone()
        ? isSideways()
          ? { top: 110, bottom: 40, left: SIDE_SHEET_PX + 30, right: 70 }
          : { top: 130, bottom: Math.max(60, phoneInset + 30), left: 30, right: 56 }
        : { top: 130, bottom: 100, left: 60, right: 80 },
    [phoneInset],
  );

  const clearCentre = useCallback((): [number, number] => {
    const pad = viewPadding();
    return [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2];
  }, [viewPadding]);

  const fitTo = useCallback(
    (points: [number, number][], maxZoom: number, pitch = 45) => {
      const map = mapRef.current;
      if (!map || points.length === 0) return;
      const bounds = points.reduce(
        (b, p) => b.extend(p),
        new maplibregl.LngLatBounds(points[0], points[0]),
      );
      map.fitBounds(bounds, {
        padding: viewPadding(),
        pitch,
        bearing: pitch === 0 ? 0 : map.getBearing(),
        maxZoom,
        duration: motionMs(700),
      });
    },
    [viewPadding],
  );

  const fitVolcanoes = useCallback(
    (points: [number, number][]) => fitTo(points, 15, 0),
    [fitTo],
  );

  const { spreadMarkers, clearAllMarkers } = useMapMarkers({
    mapRef,
    styleReady,
    apartments,
    effortByApartmentId,
    selectedApartmentId,
    destinations,
    customDestination,
    resolvedDestinationId,
    stops,
    showVolcanoes,
    onSelectApartment,
    onSelectDestination,
    onSelectVolcano,
    usePointForTool,
    fitVolcanoes,
  });

  const spreadMarkersRef = useRef(spreadMarkers);
  spreadMarkersRef.current = spreadMarkers;
  const clearAllMarkersRef = useRef(clearAllMarkers);
  clearAllMarkersRef.current = clearAllMarkers;
  const usePointForToolRef = useRef(usePointForTool);
  usePointForToolRef.current = usePointForTool;

  useWalkAnimation({
    mapRef,
    basemapIconsRef,
    stopButtonRef: walkButtonRef,
    walking,
    styleReady,
    activeRoute,
    direction,
    onHoverPoint,
    onWalkingChange,
  });

  const userGps = useUserLocation(mapRef);
  const selectedApartment = useMemo(
    () => apartments.find((a) => a.id === selectedApartmentId) ?? null,
    [apartments, selectedApartmentId],
  );
  const gpsLiveSummary = useMemo(() => {
    if (!userGps.position || !selectedApartment) return null;
    const { lng, lat } = userGps.position;
    if (isInAuckland(lat, lng)) {
      const walk = measureRoute([lng, lat], [selectedApartment.lng, selectedApartment.lat]);
      if (walk) {
        const mins = Math.max(1, Math.round(walk.durationSec / 60));
        return `You → ${selectedApartment.name}: ${mins} min walk (${Math.round(walk.distanceM)} m, +${Math.round(walk.outboundAscentM)} m climb)`;
      }
    }
    const straightM = haversineDistanceM(lng, lat, selectedApartment.lng, selectedApartment.lat);
    const distText =
      straightM < 1000 ? `${Math.round(straightM)} m` : `${(straightM / 1000).toFixed(1)} km`;
    return `You are ${distText} from ${selectedApartment.name}`;
  }, [userGps.position, selectedApartment, measureRoute]);

  useEffect(() => {
    if (pinDropMode !== 'none') {
      setMeasuring(false);
      setMeasurePts([]);
      setPinnedStreet(null);
    }
  }, [pinDropMode]);

  useEffect(() => {
    if (selectedPlace || selectedVolcanoId) setPinnedStreet(null);
  }, [selectedPlace, selectedVolcanoId]);

  const shownExaggeration = walking ? 1 : exaggeration;

  // Initialize MapLibre GL JS
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    registerTerrainProtocol();
    styleReadyRef.current = false;
    let map: maplibregl.Map;

    try {
      map = new maplibregl.Map({
        container,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        pitch: DEFAULT_PITCH,
        bearing: DEFAULT_BEARING,
        maxPitch: 75,
        minZoom: 12.5,
        maxBounds: [174.7, -36.9, 174.84, -36.8],
        antialias: true,
        attributionControl: { compact: true },
      });
    } catch (err) {
      setWebglError(
        err instanceof Error
          ? err.message
          : 'WebGL 3D rendering is unavailable in this browser environment.',
      );
      return;
    }

    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

    const handleError = (ev: { error?: { message?: string } }) => {
      const msg = ev?.error?.message || '';
      if (msg.toLowerCase().includes('webgl')) {
        setWebglError(msg);
      } else if (msg) {
        setMapWarning('Some map or terrain tiles failed to load; routes and slope grades still work.');
      }
    };

    const handleStyleImageMissing = (ev: { id: string }) => {
      if (ev.id && !map.hasImage(ev.id)) {
        map.addImage(ev.id, { width: 1, height: 1, data: new Uint8Array(4) });
      }
    };

    const handleStyleLoad = () => {
      styleReadyRef.current = true;
      basemapIconsRef.current = setupTerrainLayers(map, {
        exaggeration: exaggerationRef.current,
        showBuildings: showBuildingsRef.current,
        showSlopeHeatmap: showSlopeHeatmapRef.current,
        slopes: slopesRef.current,
        activeRoute: activeRouteRef.current,
        direction: directionRef.current,
        hoveredPoint: hoveredPointRef.current,
        onTerrainWarning: setMapWarning,
      });
      setStyleReady(true);
    };

    const pickStreet = (e: maplibregl.MapMouseEvent): StreetInfo | null => {
      if (!map.getLayer('street-hit')) return null;
      const hit = map.queryRenderedFeatures(e.point, { layers: ['street-hit'] })[0];
      return hit ? readStreet(hit, e.lngLat) : null;
    };

    const pickPlace = (e: maplibregl.MapMouseEvent): string | null => {
      if (!map.getLayer('places-dot')) return null;
      const { x, y } = e.point;
      const box: [[number, number], [number, number]] = [
        [x - 8, y - 8],
        [x + 8, y + 8],
      ];
      return map.queryRenderedFeatures(box, { layers: ['places-dot'] })[0]?.properties.id ?? null;
    };

    const handleMapClick = (e: maplibregl.MapMouseEvent) => {
      if (usePointForToolRef.current(e.lngLat.lng, e.lngLat.lat)) return;
      if (layersOpenRef.current) {
        setLayersOpen(false);
        return;
      }
      const place = pickPlace(e);
      if (!place && onMapTapRef.current()) return;
      onSelectPlaceRef.current(place ?? '');
      setPinnedStreet(place ? null : pickStreet(e));
    };

    let hoverFrame = 0;
    const canHover = window.matchMedia('(hover: hover)').matches;
    const handleMouseMove = (e: maplibregl.MapMouseEvent) => {
      if (hoverFrame || !canHover) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        const picking = pinDropModeRef.current !== 'none' || measuringRef.current;
        const overPlace = !picking && !map.isMoving() && pickPlace(e) !== null;
        const street = picking || overPlace || map.isMoving() ? null : pickStreet(e);
        setHoverStreet((prev) => (prev?.id === street?.id ? prev : street));
        if (!picking) map.getCanvas().style.cursor = street || overPlace ? 'pointer' : '';
      });
    };
    const handleMouseOut = () => setHoverStreet(null);
    const handleSpread = () => spreadMarkersRef.current();

    map.on('error', handleError);
    map.on('styleimagemissing', handleStyleImageMissing);
    map.on('style.load', handleStyleLoad);
    map.on('click', handleMapClick);
    map.on('mousemove', handleMouseMove);
    map.on('mouseout', handleMouseOut);
    map.on('moveend', handleSpread);
    map.on('idle', handleSpread);

    if (isPhone()) {
      map.once('idle', () =>
        map
          .getContainer()
          .querySelector('.maplibregl-ctrl-attrib')
          ?.classList.remove('maplibregl-compact-show'),
      );
    }

    return () => {
      styleReadyRef.current = false;
      setStyleReady(false);
      cancelAnimationFrame(hoverFrame);
      clearAllMarkersRef.current();
      map.off('error', handleError);
      map.off('styleimagemissing', handleStyleImageMissing);
      map.off('style.load', handleStyleLoad);
      map.off('click', handleMapClick);
      map.off('mousemove', handleMouseMove);
      map.off('mouseout', handleMouseOut);
      map.off('moveend', handleSpread);
      map.off('idle', handleSpread);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    if (map.getSource('terrarium-dem')) {
      try {
        map.setTerrain({ source: 'terrarium-dem', exaggeration: shownExaggeration });
      } catch {
        // Ignore if terrain is unavailable
      }
    }
  }, [shownExaggeration]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current) return;
    if (bikeLanes) {
      (map.getSource('bike-lanes') as maplibregl.GeoJSONSource | undefined)?.setData(
        bikeLanes.geojson,
      );
    }
    for (const id of BIKE_LAYERS) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', bikeLanes ? 'visible' : 'none');
      }
    }
  }, [bikeLanes, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current) return;
    if (flood) {
      (map.getSource('flood') as maplibregl.GeoJSONSource | undefined)?.setData(flood);
    }
    for (const id of FLOOD_LAYERS) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', flood ? 'visible' : 'none');
    }
  }, [flood, styleReady]);

  useEffect(() => {
    const lane = bikeLanes?.lanes.find((l) => l.name === selectedBikeLane);
    if (lane) fitTo(lane.lines.flat(), 16.5);
  }, [selectedBikeLane, bikeLanes, fitTo]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    applyBuildingVisibility(map, showBuildings);
  }, [showBuildings]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    (map.getSource('cbd-street-slopes') as maplibregl.GeoJSONSource | undefined)?.setData(slopes);
    for (const id of STREET_LAYERS) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', showSlopeHeatmap ? 'visible' : 'none');
      }
    }
  }, [slopes, showSlopeHeatmap, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current) return;
    const opacity = bikeLanes || flood ? 0.2 : focusRoute && activeRoute ? 0.38 : 0.9;
    for (const id of ['street-slopes', 'street-steep', 'street-steps']) {
      if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', opacity);
    }
  }, [focusRoute, activeRoute, bikeLanes, flood, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current || !map.getLayer('relief')) return;
    map.setLayoutProperty('relief', 'visibility', showRelief ? 'visible' : 'none');
  }, [showRelief, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current) return;
    (map.getSource('compare-route') as maplibregl.GeoJSONSource | undefined)?.setData(
      lineFeature(compareRoute?.coordinates ?? []),
    );
  }, [compareRoute, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current) return;
    if (!map.getLayer('measure-route')) {
      map.addLayer({
        id: 'measure-route',
        type: 'line',
        source: 'measure-route',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#0F172A', 'line-width': 5 },
      });
      map.addLayer({
        id: 'measure-dots',
        type: 'circle',
        source: 'measure-route',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 6,
          'circle-color': '#0F172A',
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2,
        },
      });
    }
    const data = lineFeature(measured?.coordinates ?? []);
    for (const pt of measurePts) {
      data.features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: pt },
      });
    }
    (map.getSource('measure-route') as maplibregl.GeoJSONSource | undefined)?.setData(data);
  }, [measurePts, measured, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !styleReadyRef.current) return;
    (map.getSource('places') as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: places.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        properties: {
          id: p.id,
          name: p.name,
          category: p.category,
          selected: p.id === selectedPlace?.id,
        },
      })),
    });
  }, [places, selectedPlace, styleReady]);

  const fittedKeyRef = useRef('');
  useEffect(() => {
    if (placesKey === fittedKeyRef.current || (placesKey && places.length === 0)) return;
    if (!styleReady) return;
    fittedKeyRef.current = placesKey;
    if (!placesKey) return;
    const home = apartments.find((a) => a.id === selectedApartmentId);
    fitTo(
      [...places.slice(0, 12), ...(home ? [home] : [])].map((p) => [p.lng, p.lat]),
      16.5,
    );
  }, [placesKey, places, styleReady, apartments, selectedApartmentId, fitTo]);

  useEffect(() => {
    if (!selectedPlace) return;
    const map = mapRef.current;
    if (!map) return;
    const at = map.project([selectedPlace.lng, selectedPlace.lat]);
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const pad = viewPadding();
    if (at.x > pad.left && at.x < w - pad.right && at.y > pad.top && at.y < h - pad.bottom) return;
    map.easeTo({
      center: [selectedPlace.lng, selectedPlace.lat],
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
      offset: clearCentre(),
      duration: motionMs(500),
    });
  }, [selectedPlace, viewPadding, clearCentre]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    (map.getSource('active-route') as maplibregl.GeoJSONSource | undefined)?.setData(routeGeoJson);
  }, [routeGeoJson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    (map.getSource('hover-sync-point') as maplibregl.GeoJSONSource | undefined)?.setData(
      hoverGeoJson,
    );
  }, [hoverGeoJson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pinDropMode !== 'none' || measuring ? 'crosshair' : '';
  }, [pinDropMode, measuring]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedApartmentId) return;
    if (lastFlownAptRef.current === selectedApartmentId) return;

    const selected = apartments.find((a) => a.id === selectedApartmentId);
    if (!selected || !Number.isFinite(selected.lat) || !Number.isFinite(selected.lng)) return;
    if (selected.lat === 0 && selected.lng === 0) return;

    if (lastFlownAptRef.current !== '') {
      map.flyTo({
        center: [selected.lng, selected.lat],
        zoom: Math.max(map.getZoom(), 15.4),
        pitch: DEFAULT_PITCH,
        offset: isPhone() ? clearCentre() : [0, 0],
        duration: motionMs(750),
      });
    }
    lastFlownAptRef.current = selectedApartmentId;
  }, [apartments, selectedApartmentId, clearCentre]);

  useEffect(() => {
    if (showPoints && styleReady) fitTo(showPoints, 16.5);
  }, [showPoints, styleReady, fitTo]);

  useEffect(() => {
    const map = mapRef.current;
    const apt = apartments.find((x) => x.id === selectedApartmentId);
    if (!map || !styleReady || !flood || !apt) return;
    const pad = viewPadding();
    map.flyTo({
      center: [apt.lng, apt.lat],
      zoom: Math.max(map.getZoom(), 16),
      offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
      duration: motionMs(750),
    });
  }, [selectedApartmentId, flood, styleReady, apartments, viewPadding]);

  useEffect(() => {
    if (!fitRoute || !styleReady || !activeRoute || activeRoute.points.length < 2) return;
    fitTo(
      activeRoute.points.map((p) => [p.lng, p.lat]),
      16.5,
    );
  }, [fitRoute, activeRoute, styleReady, fitTo]);

  useEffect(() => {
    if (!phonePanelOpen) return;
    setLayersOpen(false);
    setPinnedStreet(null);
  }, [phonePanelOpen, selectedApartmentId]);

  useEffect(() => {
    if (phone) setLayersOpen(false);
  }, [placesKey, bikeLanes, flood, showVolcanoes, phone]);

  const handleResetView = () => {
    mapRef.current?.flyTo({
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      pitch: DEFAULT_PITCH,
      bearing: DEFAULT_BEARING,
      duration: motionMs(700),
    });
  };

  const toggleMeasure = () => {
    setMeasuring((m) => !m);
    setMeasurePts([]);
    setPinnedStreet(null);
    setLayersOpen(false);
    onSelectPlace('');
    onSelectVolcano('');
    onChangePinDropMode('none');
  };

  const hasSidePanel = sidePanelOpen ?? Boolean(bikeLanes || flood || places.length > 0);

  const layerControls = (
    <div className="space-y-1">
      {(
        [
          ['Slope colours', showSlopeHeatmap, onToggleSlopeHeatmap],
          ['Highlight my route', focusRoute, () => setFocusRoute((f) => !f)],
          ['Relief shading', showRelief, () => setShowRelief((r) => !r)],
          ['3D buildings', showBuildings, onToggleBuildings],
        ] as [string, boolean, () => void][]
      ).map(([label, on, toggle]) => (
        <label
          key={label}
          className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] md:min-h-8 md:gap-2 md:text-sm"
        >
          <input
            type="checkbox"
            checked={on}
            onChange={toggle}
            className="h-5 w-5 accent-sky-400 md:h-4 md:w-4"
          />
          {label}
        </label>
      ))}
      <label className="block pt-1">
        <span className="flex justify-between text-[15px] md:text-sm">
          <span>Hill height</span>
          <span>{exaggeration === 1 ? 'True (1×)' : `${exaggeration.toFixed(1)}×`}</span>
        </span>
        <input
          type="range"
          min={1}
          max={4}
          step={0.5}
          value={exaggeration}
          onChange={(e) => onChangeExaggeration(Number(e.target.value))}
          className="mt-1 h-8 w-full cursor-pointer accent-sky-400 md:h-6"
        />
      </label>
    </div>
  );

  const legendItems = (
    <>
      {(['flat', 'gentle', 'moderate', 'steep'] as SlopeBand[]).map((band) => (
        <span key={band} className="flex items-center gap-1.5">
          <span className="h-1.5 w-4 rounded" style={{ backgroundColor: getSlopeColor(band) }} />
          {SLOPE_BANDS[band].label} {SLOPE_BANDS[band].rangeLabel}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="w-4 border-t-4 border-dotted border-slate-300" />
        Steps or unverified
      </span>
      {bikeLanes && (
        <>
          <span className="flex items-center gap-1.5">
            <span
              className="h-1.5 w-5 rounded"
              style={{ backgroundColor: BIKE_COLOR, boxShadow: '0 0 0 1px #fff' }}
            />
            Bike lane
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-5 border-t-4 border-dashed border-teal-400" />
            Bikes and walkers
          </span>
        </>
      )}
      {showVolcanoes && (
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border-2 border-red-800 bg-red-600/40" />
          Volcano outline (approximate)
        </span>
      )}
    </>
  );

  return (
    <div
      style={{ '--map-inset': phoneInset <= PEEK_PX ? `${phoneInset}px` : '0px' } as React.CSSProperties}
      className={`relative h-full w-full overflow-hidden bg-slate-900 ${walking ? 'walking' : ''} ${
        stops ? 'has-stops' : ''
      }`}
    >
      {webglError ? (
        <div className="flex h-full w-full flex-col items-center justify-center bg-slate-900 p-6 text-center text-slate-200">
          <div className="max-w-md rounded-xl border border-slate-700 bg-slate-800/90 p-6 shadow-xl">
            <Mountain className="mx-auto mb-3 h-10 w-10 text-amber-400" aria-hidden />
            <h2 className="text-base font-semibold text-white">3D Terrain Map Unavailable</h2>
            <p className="mt-2 text-xs text-slate-300">
              WebGL could not be initialized in this browser context ({webglError}). You can still
              browse all apartments, street slope scores, elevation profiles, and comparison tables.
            </p>
          </div>
        </div>
      ) : (
        <div
          ref={containerRef}
          role="region"
          aria-label="Auckland CBD 3D Terrain Map"
          className="h-full w-full"
        />
      )}

      {/* Map controls */}
      <div
        className="pointer-events-none absolute inset-x-3 z-20 flex flex-col items-start gap-2 text-xs text-slate-100"
        style={{ top: 'max(0.75rem, env(safe-area-inset-top, 0px))' }}
      >
        {!walking && searchBar}
        {phone && !walking && (
          <div className="pointer-events-auto flex flex-col divide-y divide-slate-700/80 self-end overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950/90 shadow-xl">
            <button
              type="button"
              aria-expanded={layersOpen}
              aria-label="Map options"
              onClick={() => {
                if (!layersOpen) {
                  setPinnedStreet(null);
                  onOpenMapSheet();
                }
                setLayersOpen((o) => !o);
              }}
              className={`flex h-11 w-11 items-center justify-center ${
                layersOpen ? 'bg-sky-300 text-slate-950' : 'text-sky-300'
              }`}
            >
              <Layers className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              aria-pressed={measuring}
              aria-label="Measure a walk"
              onClick={() => {
                onOpenMapSheet();
                toggleMeasure();
              }}
              className={`flex h-11 w-11 items-center justify-center ${
                measuring ? 'bg-sky-300 text-slate-950' : 'text-sky-300'
              }`}
            >
              <Ruler className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              aria-pressed={userGps.active}
              aria-label={userGps.active ? 'Center on my location' : 'Locate me on map'}
              onClick={() => {
                onOpenMapSheet();
                userGps.toggle();
              }}
              className={`flex h-11 w-11 items-center justify-center ${
                userGps.active ? 'bg-sky-300 text-slate-950' : 'text-sky-300'
              }`}
            >
              <LocateFixed
                className={`h-5 w-5 ${userGps.locating ? 'animate-pulse' : ''}`}
                aria-hidden
              />
            </button>
          </div>
        )}
        {(!phone || walking) && (
          <div
            className={`pointer-events-auto relative ${
              walking
                ? ''
                : 'md:absolute md:left-[18.75rem] md:top-0 md:max-w-[calc(100%-18.75rem)]'
            }`}
          >
            <div className="chip-row flex max-w-full gap-1 overflow-x-auto rounded-xl border border-slate-700/80 bg-slate-950/90 p-1.5 shadow-xl">
              {!phone && (
                <>
                  {toolbarStart}
                  <button
                    type="button"
                    aria-expanded={layersOpen}
                    onClick={() => {
                      setPinnedStreet(null);
                      setLayersOpen((o) => !o);
                    }}
                    className={TOOL_BUTTON}
                  >
                    <Layers className="h-4 w-4 text-sky-300" aria-hidden />
                    Layers
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition ${layersOpen ? 'rotate-180' : ''}`}
                      aria-hidden
                    />
                  </button>
                  <button
                    type="button"
                    aria-pressed={measuring}
                    onClick={toggleMeasure}
                    className={`${TOOL_BUTTON} ${measuring ? 'bg-sky-500/25 text-sky-200' : ''}`}
                  >
                    <Ruler className="h-4 w-4 text-sky-300" aria-hidden />
                    Measure
                  </button>
                </>
              )}
              <button
                ref={walkButtonRef}
                type="button"
                aria-pressed={walking}
                disabled={!activeRoute}
                onClick={() => onWalkingChange(!walking)}
                className={`${TOOL_BUTTON} ${walking ? 'bg-sky-500/25 text-sky-200' : ''}`}
              >
                {walking ? (
                  <Pause className="h-4 w-4 text-sky-300" aria-hidden />
                ) : (
                  <Play className="h-4 w-4 text-sky-300" aria-hidden />
                )}
                {walking ? 'Stop' : 'Walk route'}
              </button>
              {!phone && (
                <>
                  <button
                    type="button"
                    aria-pressed={userGps.active}
                    onClick={userGps.toggle}
                    className={`${TOOL_BUTTON} ${userGps.active ? 'bg-sky-500/25 text-sky-200' : ''}`}
                  >
                    <LocateFixed
                      className={`h-4 w-4 text-sky-300 ${userGps.locating ? 'animate-pulse' : ''}`}
                      aria-hidden
                    />
                    Locate me
                  </button>
                  <button type="button" onClick={handleResetView} className={TOOL_BUTTON}>
                    <Compass className="h-4 w-4 text-sky-300" aria-hidden />
                    Reset
                  </button>
                </>
              )}
            </div>

            {layersOpen && !phone && (
              <div className="absolute left-0 top-full z-30 mt-2 w-64 rounded-xl border border-slate-700/80 bg-slate-950/95 p-3 shadow-2xl">
                {layerControls}
              </div>
            )}
          </div>
        )}

        {shownExaggeration > 1 && (
          <div className="rounded-lg bg-amber-300 px-2.5 py-1 font-semibold text-slate-950 shadow">
            Hills drawn {shownExaggeration.toFixed(1)}× taller than real. Slope figures are true.
          </div>
        )}

        {(pinDropMode !== 'none' || measuring) && (
          <div className="pointer-events-auto flex max-w-xs items-center gap-2 rounded-xl border border-amber-400/60 bg-amber-950 px-3 py-1.5 text-sm text-amber-100 shadow-lg">
            <MapPin className="h-4 w-4 shrink-0 text-amber-300" aria-hidden />
            <span aria-live="polite">
              {measuring
                ? measurePts.length === 2
                  ? measured
                    ? `${Math.round(measured.distanceM)} m walk, up ${Math.round(
                        measured.outboundAscentM,
                      )} m, down ${Math.round(
                        measured.outboundDescentM,
                      )} m, steepest ${measured.peakGradePct.toFixed(1)}%. ${tapWord} to start again.`
                    : `No step-free route between those points. ${tapWord} to start again.`
                  : measurePts.length === 1
                    ? `Now ${tapWord.toLowerCase()} the end point.`
                    : `${tapWord} a start point on the map.`
                : pinDropMode === 'apartment'
                  ? `${tapWord} the map to check an apartment location.`
                  : `${tapWord} the map to set a destination.`}
            </span>
            <button
              type="button"
              onClick={() => {
                setMeasuring(false);
                setMeasurePts([]);
                onChangePinDropMode('none');
              }}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-amber-800"
              aria-label="Cancel"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}
        {(userGps.active || userGps.error) && (
          <div
            role="status"
            className="pointer-events-auto flex max-w-sm items-center gap-2 rounded-xl border border-sky-400/50 bg-slate-950/95 px-3 py-1.5 text-xs text-sky-100 shadow-lg"
          >
            <LocateFixed className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden />
            <span className="min-w-0 flex-1">
              {userGps.error
                ? userGps.error
                : userGps.locating
                  ? 'Finding your GPS location…'
                  : gpsLiveSummary ?? 'GPS active on map.'}
            </span>
            <button
              type="button"
              onClick={userGps.active ? userGps.stop : userGps.clearError}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-slate-800"
              aria-label="Stop location tracking"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        )}
        {mapWarning && (
          <div className="max-w-xs rounded-lg border border-amber-500/40 bg-slate-950/90 px-2.5 py-1.5 text-amber-200 shadow-lg">
            {mapWarning}
          </div>
        )}
      </div>

      {!walking && panels}

      {(pinnedStreet ?? hoverStreet) && !walking && !selectedPlace && !selectedVolcanoId && (
        <StreetCard
          street={(pinnedStreet ?? hoverStreet) as StreetInfo}
          pinned={pinnedStreet !== null}
          onClose={() => setPinnedStreet(null)}
          onWalkHere={(st) => {
            onSetDestinationAt(st.lng, st.lat, st.name);
            setPinnedStreet(null);
          }}
        />
      )}

      {/* Legend: one line on a phone; shifts right on desktop when a browse side panel is open */}
      {phone ? (
        !walking && (
          <button
            type="button"
            onClick={() => {
              setPinnedStreet(null);
              onOpenMapSheet();
              setLayersOpen(true);
            }}
            style={{ bottom: 'calc(var(--map-inset) + 0.25rem)' }}
            className="phone-legend absolute left-1 z-[5] flex items-center p-1.5"
          >
            <span className="sr-only">Slope colours key, open map options: </span>
            <span className="flex items-center gap-2.5 rounded-full bg-slate-950/85 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
              {(['flat', 'gentle', 'moderate', 'steep'] as SlopeBand[]).map((band) => (
                <span key={band} className="flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: getSlopeColor(band) }}
                  />
                  {SLOPE_BANDS[band].rangeLabel}
                </span>
              ))}
            </span>
          </button>
        )
      ) : (
        <div
          className={`pointer-events-none absolute bottom-10 z-[5] flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-slate-950/90 px-2.5 py-1.5 text-xs text-slate-200 shadow-lg transition-[left] [@media(max-height:500px)]:hidden ${
            hasSidePanel
              ? 'left-[20.75rem] max-w-[calc(100%-24.5rem)]'
              : 'left-2 max-w-[calc(100%-4rem)]'
          }`}
        >
          {legendItems}
          {publicMode && <span className="font-semibold text-sky-300">Agency view</span>}
        </div>
      )}

      {phone && layersOpen && !walking && (
        <Sheet
          label="Map options"
          title="Map options"
          closeLabel="Close map options"
          onClose={() => setLayersOpen(false)}
          z="z-[33]"
          desktopClass=""
        >
          <div className="px-4 pb-4">
            {layerControls}
            <h3 className="mt-4 text-[13px] font-semibold text-slate-300">
              What the colours mean
            </h3>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] text-slate-200">
              {legendItems}
            </div>
            <button
              type="button"
              onClick={() => {
                handleResetView();
                setLayersOpen(false);
              }}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 text-[15px] font-semibold"
            >
              <Compass className="h-4 w-4 text-sky-300" aria-hidden />
              Reset the view
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
};

const StreetCard: React.FC<{
  street: StreetInfo;
  pinned: boolean;
  onClose: () => void;
  onWalkHere: (street: StreetInfo) => void;
}> = ({ street, pinned, onClose, onWalkHere }) => (
  <MapCard
    label="Street details"
    title={street.name || 'Unnamed path'}
    sub={
      <span className="block capitalize">
        {street.highway.replace('_', ' ')}
        {street.bridge ? ', bridge or tunnel' : ''}
      </span>
    }
    onClose={onClose}
    preview={!pinned}
  >
    {street.steps ? (
      <p className="font-semibold">Steps. Not used in any route.</p>
    ) : street.suspect ? (
      <p>
        Reads {street.slopePct.toFixed(0)}%, probably a wall beside the path. Check in person.
      </p>
    ) : (
      <p className="flex items-center gap-2">
        <span
          className="h-3 w-3 rounded-full"
          style={{ backgroundColor: getSlopeColor(street.band) }}
        />
        <span>
          <strong>{street.slopePct.toFixed(1)}%</strong>{' '}
          {SLOPE_BANDS[street.band].label.toLowerCase()}
          {street.slopePct >= 1 ? `, uphill to the ${street.uphill}` : ''}
        </span>
      </p>
    )}
    <p className="mt-1 text-xs text-slate-400">
      {street.lowM.toFixed(1)} to {street.highM.toFixed(1)} m above sea level
    </p>
    {pinned ? (
      <div className="mt-2 flex flex-wrap gap-2">
        {!street.steps && (
          <button
            type="button"
            onClick={() => onWalkHere(street)}
            className="min-h-9 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-500"
          >
            Route to here
          </button>
        )}
        <a
          href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${street.lat},${street.lng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-9 items-center rounded-lg border border-slate-700 px-3 text-xs font-semibold hover:bg-slate-800"
        >
          Street View
        </a>
      </div>
    ) : (
      <p className="mt-1 text-xs text-slate-400">Click for options</p>
    )}
  </MapCard>
);
