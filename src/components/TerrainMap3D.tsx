import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { Stop } from '../lib/everyday';
import {
  Compass,
  Layers,
  MapPin,
  Mountain,
  X,
  ChevronDown,
  Pause,
  Play,
  Ruler,
} from 'lucide-react';
import type {
  Apartment,
  ApartmentEffortSummary,
  Destination,
  EffortGrade,
  ElevationPoint,
  PinDropMode,
  RouteProfile,
  SlopeBand,
  StreetSlopeGeoJSON,
  WalkDirection,
} from '../types';
import { getDirectionalProfile, getSlopeColor, SLOPE_BANDS, SLOPE_COLORS } from '../lib/gradient';
import { registerTerrainProtocol } from '../lib/terrainProtocol';

import { VOLCANOES } from '../data/volcanoes';
import { PLACE_CATEGORIES, type PlaceResult } from '../lib/places';
import type { BikeLanes } from '../lib/bikeLanes';
import { FLOOD_STYLE, type FloodData, type FloodKind } from '../lib/flood';
import { MapCard } from './MapCards';
import { isPhone, isSideways, PEEK_PX, Sheet, SIDE_SHEET_PX, useIsPhone } from './Sheet';

registerTerrainProtocol();

/** Bike lanes: unlike any slope colour, so the two can be read together */
export const BIKE_COLOR = '#0F766E';
const FLOOD_LAYERS = ['flood-sea', 'flood-area', 'flood-edge', 'flood-flow'];
const BIKE_LAYERS = ['bike-casing', 'bike-lane', 'bike-shared', 'bike-name'];

const PLACE_COLOR = [
  'match',
  ['get', 'category'],
  ...PLACE_CATEGORIES.flatMap((c) => [c.id, c.color]),
  '#475569',
] as unknown as maplibregl.ExpressionSpecification;

function circlePolygon(lng: number, lat: number, radiusM: number): [number, number][] {
  const ky = radiusM / 111_195;
  const kx = ky / Math.cos((lat * Math.PI) / 180);
  return Array.from({ length: 65 }, (_, i) => {
    const a = (i / 64) * 2 * Math.PI;
    return [lng + kx * Math.cos(a), lat + ky * Math.sin(a)];
  });
}

/** These two sit side by side, so their labels point away from each other */
const VOLCANO_ANCHOR: Record<string, maplibregl.PositionAnchor> = { grafton: 'right', pukekawa: 'left' };

const VOLCANO_RINGS: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: VOLCANOES.flatMap((v) =>
    v.rings.map((r) => ({
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'Polygon' as const, coordinates: [circlePolygon(v.lng, v.lat, r.diameterM / 2)] },
    })),
  ),
};

interface StreetInfo {
  id: number;
  lng: number;
  lat: number;
  name: string;
  highway: string;
  slopePct: number;
  band: SlopeBand;
  lengthM: number;
  lowM: number;
  highM: number;
  uphill: string;
  steps: boolean;
  bridge: boolean;
  suspect: boolean;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

const BAND_COLOR: maplibregl.ExpressionSpecification = [
  'match',
  ['get', 'band'],
  'flat',
  SLOPE_COLORS.flat,
  'gentle',
  SLOPE_COLORS.gentle,
  'moderate',
  SLOPE_COLORS.moderate,
  'steep',
  SLOPE_COLORS.steep,
  '#94A3B8',
];

const STREET_LAYERS = ['street-slopes', 'street-steep', 'street-steps', 'street-hit'];

function readStreet(f: maplibregl.MapGeoJSONFeature, lngLat: maplibregl.LngLat): StreetInfo {
  const p = f.properties;
  const [a, b] = (f.geometry as GeoJSON.LineString).coordinates;
  const up = p.elevEndM >= p.elevStartM ? 1 : -1;
  const east = (b[0] - a[0]) * up * Math.cos((a[1] * Math.PI) / 180);
  const bearing = (Math.atan2(east, (b[1] - a[1]) * up) * 180) / Math.PI;
  return {
    id: Number(f.id),
    lng: lngLat.lng,
    lat: lngLat.lat,
    name: p.name,
    highway: p.highway,
    slopePct: p.slopePct,
    band: p.band,
    lengthM: p.lengthM,
    lowM: Math.min(p.elevStartM, p.elevEndM),
    highM: Math.max(p.elevStartM, p.elevEndM),
    uphill: COMPASS[Math.round(((bearing + 360) % 360) / 45) % 8],
    steps: Boolean(p.steps),
    bridge: Boolean(p.bridge),
    suspect: Boolean(p.suspect),
  };
}

function lineFeature(coords: [number, number][]): GeoJSON.FeatureCollection {
  return coords.length < 2
    ? { type: 'FeatureCollection', features: [] }
    : {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }],
      };
}

interface TerrainMap3DProps {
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
  /** Numbered along the route, for a day with several stops */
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
  /** Changes when a new kind of place is chosen, so the map moves only then */
  placesKey: string;
  /** A new array moves the map to show both ends of a route */
  showPoints: [number, number][] | null;
  selectedPlace: PlaceResult | null;
  onSelectPlace: (id: string) => void;
  showVolcanoes: boolean;
  selectedVolcanoId: string;
  onSelectVolcano: (id: string) => void;
  bikeLanes: BikeLanes | null;
  flood: FloodData | null;
  /** Lane picked in the list; the map moves to it */
  selectedBikeLane: string;
  /** Phone: how much of the map's lower edge a sheet covers, in px */
  phoneInset: number;
  /** Phone: the apartments or route sheet is up */
  phonePanelOpen: boolean;
  /** Phone: the route sheet is open far enough to hide part of the route */
  fitRoute: boolean;
  /** A tap on the map. Returns true when it was used to put a sheet away. */
  onMapTap: () => boolean;
  /** Phone: a sheet or tool of the map is about to open, so other sheets make room */
  onOpenMapSheet: () => void;
}

const DEFAULT_CENTER: [number, number] = [174.7645, -36.8515];
const DEFAULT_ZOOM = 15.1;
const DEFAULT_PITCH = 58;
const DEFAULT_BEARING = -25;

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

const GRADE_COLORS: Record<EffortGrade, { bg: string; border: string; text: string }> = {
  A: { bg: '#10B981', border: '#A7F3D0', text: '#022C22' },
  B: { bg: '#34D399', border: '#D1FAE5', text: '#022C22' },
  C: { bg: '#F59E0B', border: '#FDE68A', text: '#451A03' },
  D: { bg: '#F97316', border: '#FED7AA', text: '#431407' },
  F: { bg: '#EF4444', border: '#FECACA', text: '#450A0A' },
};

const NO_GRADE_COLORS = { bg: '#475569', border: '#CBD5E1', text: '#F8FAFC' };

const motionMs = (ms: number) => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms);

function buildRouteSegmentsGeoJson(
  route: RouteProfile | null,
  direction: WalkDirection,
): GeoJSON.FeatureCollection<GeoJSON.LineString, { band: SlopeBand; gradePct: number }> {
  if (!route || route.points.length < 2) {
    return { type: 'FeatureCollection', features: [] };
  }

  const directional = getDirectionalProfile(route, direction);
  const pts = directional.points;
  const features: GeoJSON.Feature<GeoJSON.LineString, { band: SlopeBand; gradePct: number }>[] = [];

  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [prev.lng, prev.lat],
          [curr.lng, curr.lat],
        ],
      },
      properties: {
        band: curr.band,
        gradePct: curr.gradePct,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

function buildHoverPointGeoJson(
  point: ElevationPoint | null,
): GeoJSON.FeatureCollection<GeoJSON.Point, { band: SlopeBand }> {
  if (!point) {
    return { type: 'FeatureCollection', features: [] };
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [point.lng, point.lat],
        },
        properties: {
          band: point.band,
        },
      },
    ],
  };
}

function getDestinationBadgeColor(category: Destination['category']): string {
  switch (category) {
    case 'campus':
      return '#38BDF8';
    case 'supermarket':
      return '#A855F7';
    case 'park':
      return '#22C55E';
    case 'transit':
      return '#0EA5E9';
    case 'custom':
      return '#F43F5E';
    default:
      return '#94A3B8';
  }
}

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
  phoneInset,
  phonePanelOpen,
  fitRoute,
  onMapTap,
  onOpenMapSheet,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const aptMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const destMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const basemapIconsRef = useRef<string[]>([]);
  const volcanoMarkersRef = useRef<maplibregl.Marker[]>([]);
  const lastFlownAptRef = useRef<string>('');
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

  // Refs for latest values inside MapLibre event callbacks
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

  const applyBuildingVisibility = (map: maplibregl.Map, visible: boolean) => {
    const style = map.getStyle();
    const layers = style?.layers ?? [];
    const extrusionIds = layers
      .filter((layer) => layer.type === 'fill-extrusion')
      .map((layer) => layer.id);

    if (extrusionIds.length === 0 && map.getSource('openmaptiles')) {
      try {
        map.addLayer({
          id: 'building-3d',
          type: 'fill-extrusion',
          source: 'openmaptiles',
          'source-layer': 'building',
          minzoom: 14,
          paint: {
            'fill-extrusion-color': '#cbd5e1',
            'fill-extrusion-height': [
              'interpolate',
              ['linear'],
              ['zoom'],
              14,
              0,
              14.5,
              ['coalesce', ['get', 'render_height'], 12],
            ],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.78,
          },
        });
        extrusionIds.push('building-3d');
      } catch {
        // Ignore if openmaptiles schema lacks building layer
      }
    }

    for (const id of extrusionIds) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
      }
    }
  };

  // Keep every apartment badge visible: a small nudge at most, and a name only where it fits.
  // The selected apartment always stays exactly on its location.
  const spreadMarkers = () => {
    const map = mapRef.current;
    if (!map) return;
    const badges: { x: number; y: number }[] = [];
    const names: { x: number; y: number }[] = [];
    const markers = [...aptMarkersRef.current.values()].sort(
      (a, b) =>
        Number(b.getElement().dataset.selected === 'true') -
        Number(a.getElement().dataset.selected === 'true'),
    );
    for (const marker of markers) {
      const at = map.project(marker.getLngLat());
      const size = Number(marker.getElement().dataset.size);
      const clash = (dx: number, dy: number) =>
        badges.some((p) => Math.hypot(p.x - at.x - dx, p.y - at.y - dy) < size);
      const [dx, dy] = [[0, 0], [-size, 0], [size, 0], [0, -size - 2], [0, size + 2]].find(([x, y]) => !clash(x, y)) ?? [0, 0];
      const pos = { x: at.x + dx, y: at.y + dy };
      const crowded =
        names.some((p) => Math.abs(p.x - pos.x) < 120 && Math.abs(p.y - pos.y) < 24) ||
        badges.some((p) => Math.abs(p.x - pos.x) < 76 && Math.abs(p.y - pos.y) < 48);
      badges.push(pos);
      if (!crowded) names.push(pos);
      marker.setOffset([dx, dy]);
      const label = marker.getElement().querySelector<HTMLElement>('[data-label]');
      if (label) label.style.visibility = crowded ? 'hidden' : 'visible';
    }
  };

  // While a pin is being placed or a walk measured, every click on the map is a point for that tool,
  // including clicks that land on a badge. Returns false when no tool is active.
  const usePointForTool = (lng: number, lat: number): boolean => {
    if (pinDropModeRef.current !== 'none') {
      onMapPinDropRef.current(lng, lat);
      return true;
    }
    if (measuringRef.current) {
      setMeasurePts((prev) => (prev.length === 1 ? [prev[0], [lng, lat]] : [[lng, lat]]));
      return true;
    }
    return false;
  };

  // Only one map tool at a time
  useEffect(() => {
    if (pinDropMode !== 'none') {
      setMeasuring(false);
      setMeasurePts([]);
      setPinnedStreet(null);
    }
  }, [pinDropMode]);

  // One details card at a time
  useEffect(() => {
    if (selectedPlace || selectedVolcanoId) setPinnedStreet(null);
  }, [selectedPlace, selectedVolcanoId]);

  // At walking height exaggerated hills hide parts of the route, so a walk always uses true heights
  const shownExaggeration = walking ? 1 : exaggeration;

  // Initialize MapLibre GL JS
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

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

    const handleStyleLoad = () => {
      styleReadyRef.current = true;

      try {
        if (!map.getSource('terrarium-dem')) {
          map.addSource('terrarium-dem', {
            type: 'raster-dem',
            tiles: ['lidar://{z}/{x}/{y}'],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 16,
            attribution:
              'Elevation and addresses: <a href="https://www.linz.govt.nz/products-services/data/licensing-and-using-data/attributing-elevation-or-aerial-imagery-data">Sourced from LINZ. CC BY 4.0</a> | Streets © OpenStreetMap contributors, Overture Maps',
          });
          map.addSource('relief-dem', {
            type: 'raster-dem',
            tiles: ['lidar://{z}/{x}/{y}'],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 16,
          });
        }
        map.setTerrain({
          source: 'terrarium-dem',
          exaggeration: exaggerationRef.current,
        });
      } catch {
        setMapWarning('3D terrain extrusion could not initialize on this device.');
      }

      applyBuildingVisibility(map, showBuildingsRef.current);

      // Lines go under the first label so street names stay readable, and under 3D buildings
      const styleLayers = map.getStyle().layers ?? [];
      // Icons and point labels stand upright on the terrain, so at walking height they float in front of the
      // view. Text drawn along a street lies flat and stays.
      basemapIconsRef.current = styleLayers
        .filter(
          (l) =>
            l.type === 'symbol' &&
            l.layout?.visibility !== 'none' &&
            !(l.layout?.['symbol-placement'] === 'line' && l.layout?.['text-field'] && !l.layout?.['icon-image']),
        )
        .map((l) => l.id);
      const beforeLayerId = styleLayers.find(
        (l) => l.type === 'fill-extrusion' || l.type === 'symbol',
      )?.id;
      if (!map.getLayer('relief')) {
        const firstLine = styleLayers.find((l) => l.type === 'line')?.id;
        map.addLayer(
          {
            id: 'relief',
            type: 'hillshade',
            source: 'relief-dem',
            paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#334155' },
          },
          firstLine ?? beforeLayerId,
        );
      }

      if (!map.getSource('cbd-street-slopes')) {
        map.addSource('cbd-street-slopes', {
          type: 'geojson',
          data: slopesRef.current || EMPTY_FC,
        });
      }

      if (!map.getLayer('street-slopes')) {
        const visibility = showSlopeHeatmapRef.current ? 'visible' : 'none';
        const width: maplibregl.ExpressionSpecification = [
          'interpolate', ['linear'], ['zoom'], 13, 1.5, 15, 3, 17, 6,
        ];
        const plain: maplibregl.FilterSpecification = [
          'all', ['!', ['get', 'steps']], ['!', ['get', 'suspect']],
        ];
        map.addLayer(
          {
            id: 'street-slopes',
            type: 'line',
            source: 'cbd-street-slopes',
            filter: plain,
            layout: { 'line-cap': 'round', 'line-join': 'round', visibility },
            paint: { 'line-width': width, 'line-color': BAND_COLOR },
          },
          beforeLayerId,
        );
        // Pattern as well as colour: steep streets get a white dash, steps a dotted ladder
        map.addLayer(
          {
            id: 'street-steep',
            type: 'line',
            source: 'cbd-street-slopes',
            minzoom: 14.5,
            filter: ['all', plain, ['==', ['get', 'band'], 'steep']],
            layout: { visibility },
            paint: { 'line-width': 1.2, 'line-color': '#FFFFFF', 'line-dasharray': [2, 2] },
          },
          beforeLayerId,
        );
        map.addLayer(
          {
            id: 'street-steps',
            type: 'line',
            source: 'cbd-street-slopes',
            filter: ['any', ['get', 'steps'], ['get', 'suspect']],
            layout: { visibility },
            paint: { 'line-width': width, 'line-color': '#1E293B', 'line-dasharray': [0.5, 0.5] },
          },
          beforeLayerId,
        );
        map.addLayer({
          id: 'street-hit',
          type: 'line',
          source: 'cbd-street-slopes',
          layout: { visibility },
          paint: { 'line-width': 16, 'line-color': '#000000', 'line-opacity': 0.01 },
        });
      }

      if (!map.getSource('flood')) {
        map.addSource('flood', { type: 'geojson', data: EMPTY_FC });
        const color = [
          'match', ['get', 'kind'], ...Object.entries(FLOOD_STYLE).flatMap(([k, s]) => [k, s.color]), '#000000',
        ] as unknown as maplibregl.ExpressionSpecification;
        const kinds = (...k: FloodKind[]): maplibregl.FilterSpecification => ['in', ['get', 'kind'], ['literal', k]];
        // The council's storm tide areas include the harbour, so they go under the water
        const water = styleLayers.find((l) => l.type === 'fill' && l['source-layer'] === 'water')?.id;
        map.addLayer(
          {
            id: 'flood-sea', type: 'fill', source: 'flood', filter: kinds('sea', 'seaRise'),
            layout: { visibility: 'none' }, paint: { 'fill-color': color, 'fill-opacity': 0.4 },
          },
          water ?? 'street-slopes',
        );
        map.addLayer(
          {
            id: 'flood-area', type: 'fill', source: 'flood', filter: kinds('plain', 'prone'),
            layout: { visibility: 'none' }, paint: { 'fill-color': color, 'fill-opacity': 0.42 },
          },
          'street-slopes',
        );
        map.addLayer(
          {
            id: 'flood-edge', type: 'line', source: 'flood', filter: kinds('plain', 'prone'),
            layout: { visibility: 'none' }, paint: { 'line-color': color, 'line-width': 1.5 },
          },
          'street-slopes',
        );
        map.addLayer(
          {
            id: 'flood-flow', type: 'line', source: 'flood', filter: kinds('flow'),
            layout: { visibility: 'none', 'line-cap': 'round' },
            paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.5, 17, 4] },
          },
          'street-slopes',
        );
      }

      if (!map.getSource('volcano-rings')) {
        map.addSource('volcano-rings', { type: 'geojson', data: VOLCANO_RINGS });
        map.addLayer(
          {
            id: 'volcano-fill',
            type: 'fill',
            source: 'volcano-rings',
            layout: { visibility: 'none' },
            paint: { 'fill-color': '#DC2626', 'fill-opacity': 0.28 },
          },
          'street-slopes',
        );
        map.addLayer({
          id: 'volcano-line',
          type: 'line',
          source: 'volcano-rings',
          layout: { visibility: 'none' },
          paint: { 'line-color': '#991B1B', 'line-width': 3, 'line-dasharray': [3, 1.5] },
        });
      }

      for (const id of ['compare-route', 'measure-route', 'places']) {
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY_FC });
      }
      if (!map.getLayer('compare-route')) {
        map.addLayer({
          id: 'compare-route-casing',
          type: 'line',
          source: 'compare-route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#FFFFFF', 'line-width': 8 },
        });
        map.addLayer({
          id: 'compare-route',
          type: 'line',
          source: 'compare-route',
          paint: { 'line-color': '#6D28D9', 'line-width': 4.5, 'line-dasharray': [2, 1] },
        });
      }

      if (!map.getSource('active-route')) {
        map.addSource('active-route', {
          type: 'geojson',
          data: buildRouteSegmentsGeoJson(activeRouteRef.current, directionRef.current),
        });
      }

      if (!map.getLayer('active-route-casing')) {
        map.addLayer({
          id: 'active-route-casing',
          type: 'line',
          source: 'active-route',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#0F172A',
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 7, 16, 10],
            'line-opacity': 0.9,
          },
        });
      }

      if (!map.getLayer('active-route-line')) {
        map.addLayer({
          id: 'active-route-line',
          type: 'line',
          source: 'active-route',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 4.5, 16, 6.5],
            'line-color': BAND_COLOR,
          },
        });
      }

      const labelFont = styleLayers
        .map((l) => (l.type === 'symbol' ? l.layout?.['text-font'] : undefined))
        .find((f) => Array.isArray(f) && f.every((x) => typeof x === 'string' && x !== 'literal')) as string[] | undefined;

      if (!map.getSource('bike-lanes')) {
        map.addSource('bike-lanes', { type: 'geojson', data: EMPTY_FC });
        const width = (extra: number): maplibregl.ExpressionSpecification => [
          'interpolate', ['linear'], ['zoom'], 13, 2.5 + extra, 15, 4 + extra, 17, 7 + extra,
        ];
        const layout = { 'line-join': 'round', visibility: 'none' } as const;
        map.addLayer(
          {
            id: 'bike-casing',
            type: 'line',
            source: 'bike-lanes',
            layout: { ...layout, 'line-cap': 'round' },
            paint: { 'line-color': '#FFFFFF', 'line-width': width(3) },
          },
          beforeLayerId,
        );
        map.addLayer(
          {
            id: 'bike-lane',
            type: 'line',
            source: 'bike-lanes',
            filter: ['!', ['get', 'shared']],
            layout: { ...layout, 'line-cap': 'round' },
            paint: { 'line-color': BIKE_COLOR, 'line-width': width(0) },
          },
          beforeLayerId,
        );
        map.addLayer(
          {
            id: 'bike-shared',
            type: 'line',
            source: 'bike-lanes',
            filter: ['get', 'shared'],
            layout,
            paint: { 'line-color': BIKE_COLOR, 'line-width': width(0), 'line-dasharray': [1.6, 0.9] },
          },
          beforeLayerId,
        );
        if (labelFont) {
          map.addLayer({
            id: 'bike-name',
            type: 'symbol',
            source: 'bike-lanes',
            minzoom: 14.5,
            layout: {
              visibility: 'none',
              'symbol-placement': 'line',
              'text-field': ['get', 'name'],
              'text-font': labelFont,
              'text-size': 12,
            },
            paint: { 'text-color': '#134E4A', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.8 },
          });
        }
      }

      if (!map.getLayer('places-dot')) {
        map.addLayer({
          id: 'places-dot',
          type: 'circle',
          source: 'places',
          paint: {
            'circle-radius': [
              'interpolate', ['linear'], ['zoom'],
              13, ['case', ['get', 'selected'], 9, 4],
              17, ['case', ['get', 'selected'], 13, 8],
            ],
            'circle-color': PLACE_COLOR,
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': ['case', ['get', 'selected'], 4, 1.5],
          },
        });
        if (labelFont) {
          map.addLayer({
            id: 'places-name',
            type: 'symbol',
            source: 'places',
            minzoom: 15.5,
            layout: {
              'text-field': ['get', 'name'],
              'text-font': labelFont,
              'text-size': 12,
              'text-anchor': 'top',
              'text-offset': [0, 0.9],
              'text-optional': true,
            },
            paint: { 'text-color': '#0F172A', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.6 },
          });
        }
      }

      if (!map.getSource('hover-sync-point')) {
        map.addSource('hover-sync-point', {
          type: 'geojson',
          data: buildHoverPointGeoJson(hoveredPointRef.current),
        });
      }

      if (!map.getLayer('hover-sync-marker')) {
        map.addLayer({
          id: 'hover-sync-marker',
          type: 'circle',
          source: 'hover-sync-point',
          paint: {
            'circle-radius': 8,
            'circle-color': BAND_COLOR,
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': 3,
          },
        });
      }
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
      const box: [[number, number], [number, number]] = [[x - 8, y - 8], [x + 8, y + 8]];
      return map.queryRenderedFeatures(box, { layers: ['places-dot'] })[0]?.properties.id ?? null;
    };

    const handleMapClick = (e: maplibregl.MapMouseEvent) => {
      if (usePointForTool(e.lngLat.lng, e.lngLat.lat)) return;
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
    // A tap also sends mouse events; on a touch screen that would leave a hover card nobody can close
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

    map.on('error', handleError);
    map.on('style.load', handleStyleLoad);
    map.on('click', handleMapClick);
    map.on('mousemove', handleMouseMove);
    map.on('mouseout', handleMouseOut);
    map.on('moveend', spreadMarkers);
    // Marker positions shift as terrain heights arrive, so check again whenever the map settles
    map.on('idle', spreadMarkers);
    if (isPhone()) {
      map.once('idle', () =>
        map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'),
      );
    }

    return () => {
      styleReadyRef.current = false;
      setStyleReady(false);
      cancelAnimationFrame(hoverFrame);
      aptMarkersRef.current.forEach((m) => m.remove());
      aptMarkersRef.current.clear();
      destMarkersRef.current.forEach((m) => m.remove());
      destMarkersRef.current.clear();
      map.off('error', handleError);
      map.off('style.load', handleStyleLoad);
      map.off('click', handleMapClick);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update terrain exaggeration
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

  // Clear the view while walking: only the route, its two ends and street names remain
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !walking) return;
    const hidden = [...basemapIconsRef.current, 'places-dot', 'places-name'].filter((id) => map.getLayer(id));
    const show = (visibility: 'visible' | 'none') => {
      for (const id of hidden) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
    };
    show('none');
    return () => {
      if (mapRef.current === map) show('visible');
    };
  }, [walking, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    if (bikeLanes) (map.getSource('bike-lanes') as maplibregl.GeoJSONSource | undefined)?.setData(bikeLanes.geojson);
    for (const id of BIKE_LAYERS) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', bikeLanes ? 'visible' : 'none');
    }
  }, [bikeLanes, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    if (flood) (map.getSource('flood') as maplibregl.GeoJSONSource | undefined)?.setData(flood);
    for (const id of FLOOD_LAYERS) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', flood ? 'visible' : 'none');
    }
  }, [flood, styleReady]);

  useEffect(() => {
    const lane = bikeLanes?.lanes.find((l) => l.name === selectedBikeLane);
    if (lane) fitTo(lane.lines.flat(), 16.5);
  }, [selectedBikeLane, bikeLanes]);

  // Update 3D buildings visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    applyBuildingVisibility(map, showBuildings);
  }, [showBuildings]);

  // Update street slope heatmap visibility & GeoJSON data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const source = map.getSource('cbd-street-slopes') as maplibregl.GeoJSONSource | undefined;
    if (source) {
      source.setData(slopes);
    }
    for (const id of STREET_LAYERS) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', showSlopeHeatmap ? 'visible' : 'none');
      }
    }
  }, [slopes, showSlopeHeatmap, styleReady]);

  // Fade other streets behind the chosen route
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    const opacity = bikeLanes || flood ? 0.2 : focusRoute && activeRoute ? 0.38 : 0.9;
    for (const id of ['street-slopes', 'street-steep', 'street-steps']) {
      if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', opacity);
    }
  }, [focusRoute, activeRoute, bikeLanes, flood, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.getLayer('relief')) return;
    map.setLayoutProperty('relief', 'visibility', showRelief ? 'visible' : 'none');
  }, [showRelief, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    (map.getSource('compare-route') as maplibregl.GeoJSONSource | undefined)?.setData(
      lineFeature(compareRoute?.coordinates ?? []),
    );
  }, [compareRoute, styleReady]);

  // Measured line, with a dot for the first point while waiting for the second
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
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
      data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: pt } });
    }
    (map.getSource('measure-route') as maplibregl.GeoJSONSource | undefined)?.setData(data);
  }, [measurePts, measured, styleReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    (map.getSource('places') as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: places.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        properties: { id: p.id, name: p.name, category: p.category, selected: p.id === selectedPlace?.id },
      })),
    });
  }, [places, selectedPlace, styleReady]);

  // On a phone a sheet covers the lower part and the search bar the top
  const viewPadding = () =>
    isPhone()
      ? isSideways()
        ? { top: 110, bottom: 40, left: SIDE_SHEET_PX + 30, right: 70 }
        : { top: 130, bottom: Math.max(60, phoneInset + 30), left: 30, right: 56 }
      : { top: 130, bottom: 100, left: 60, right: 80 };

  /** Offset that puts a point in the middle of the clear part of the map */
  const clearCentre = (): [number, number] => {
    const pad = viewPadding();
    return [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2];
  };

  const fitTo = (points: [number, number][], maxZoom: number, pitch = 45) => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
    map.fitBounds(bounds, {
      padding: viewPadding(), pitch, bearing: pitch === 0 ? 0 : map.getBearing(), maxZoom, duration: motionMs(700),
    });
  };

  // Show the nearest matches when a new kind of place is chosen
  const fittedKeyRef = useRef('');
  useEffect(() => {
    if (placesKey === fittedKeyRef.current || (placesKey && places.length === 0)) return;
    if (!styleReady) return;
    fittedKeyRef.current = placesKey;
    if (!placesKey) return;
    const home = apartments.find((a) => a.id === selectedApartmentId);
    fitTo([...places.slice(0, 12), ...(home ? [home] : [])].map((p) => [p.lng, p.lat]), 16.5);
  }, [placesKey, places, styleReady]);

  useEffect(() => {
    if (!selectedPlace) return;
    const map = mapRef.current;
    if (!map) return;
    const at = map.project([selectedPlace.lng, selectedPlace.lat]);
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const pad = viewPadding();
    // Leave the view alone when the place is already in the clear
    if (at.x > pad.left && at.x < w - pad.right && at.y > pad.top && at.y < h - pad.bottom) return;
    map.easeTo({ center: [selectedPlace.lng, selectedPlace.lat], padding: { top: 0, bottom: 0, left: 0, right: 0 }, offset: clearCentre(), duration: motionMs(500) });
  }, [selectedPlace?.id]);

  // Volcano outlines and name badges
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    for (const id of ['volcano-fill', 'volcano-line']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', showVolcanoes ? 'visible' : 'none');
    }
    if (showVolcanoes) {
      fitTo(VOLCANOES.filter((v) => v.hidden).map((v) => [v.lng, v.lat]), 15, 0);
      volcanoMarkersRef.current = VOLCANOES.map((v) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.dataset.volcano = v.id;
        el.className = `map-pin flex items-center gap-1 whitespace-nowrap rounded-full border-2 border-white px-2 py-0.5 text-xs font-bold text-white shadow-lg ${v.hidden ? 'bg-red-700' : 'bg-stone-600'}`;
        el.textContent = `▲ ${v.name.split(' / ')[0].replace(' Volcano', '')}`;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!usePointForTool(v.lng, v.lat)) onSelectVolcano(v.id);
        });
        const marker = new maplibregl.Marker({ element: el, anchor: VOLCANO_ANCHOR[v.id] ?? 'center' })
          .setLngLat([v.lng, v.lat])
          .addTo(map);
        el.setAttribute('aria-label', `${v.name}, ${v.hidden ? 'hidden' : 'visible'} volcano`);
        return marker;
      });
    }
    return () => {
      volcanoMarkersRef.current.forEach((m) => m.remove());
      volcanoMarkersRef.current = [];
    };
  }, [showVolcanoes, styleReady, onSelectVolcano]);

  // Stop numbers sit beside the pins and let taps through to them
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !stops) return;
    const markers = stops.map((s, i) => {
      const el = document.createElement('div');
      el.className = 'route-stop pointer-events-none flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-950 text-sm font-extrabold text-white shadow-lg';
      el.textContent = String(i + 1);
      el.setAttribute('aria-label', `Stop ${i + 1}: ${s.name}`);
      el.setAttribute('role', 'img');
      return new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([s.lng, s.lat]).addTo(map);
    });
    return () => markers.forEach((m) => m.remove());
  }, [stops, styleReady]);

  // Walk-through: the camera follows the route while the chart marker moves with it
  useEffect(() => {
    const map = mapRef.current;
    if (!walking || !map || !styleReady || !activeRoute) return;
    const pts = getDirectionalProfile(activeRoute, direction).points;
    const total = pts[pts.length - 1]?.distanceM ?? 0;
    if (pts.length < 2 || total <= 0) {
      onWalkingChange(false);
      return;
    }
    const at = (d: number): [number, number, number] => {
      const i = Math.max(1, pts.findIndex((p) => p.distanceM >= d));
      const a = pts[i - 1];
      const b = pts[i];
      const t = Math.min(1, Math.max(0, (d - a.distanceM) / (b.distanceM - a.distanceM || 1)));
      return [a.lng + (b.lng - a.lng) * t, a.lat + (b.lat - a.lat) * t, i];
    };
    const heading = (d: number) => {
      const [x0, y0] = at(d);
      const [x1, y1] = at(Math.min(total, d + 35));
      return (Math.atan2((x1 - x0) * Math.cos((y0 * Math.PI) / 180), y1 - y0) * 180) / Math.PI;
    };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const speed = Math.max(14, total / 45); // m/s; long routes still finish within about 45 s
    let frame = 0;
    let start = 0;
    let bearing = heading(0);
    let shown = -1;
    let lastStep = -1;
    const zoom = Math.max(map.getZoom(), 17);

    const tick = (now: number) => {
      start ||= now;
      let d = Math.min(total, ((now - start) / 1000) * speed);
      if (reduced) d = Math.min(total, Math.floor(d / 60) * 60); // jumps instead of motion
      if (d !== lastStep) {
        lastStep = d;
        const [lng, lat, i] = at(d);
        if (d < total - 5) {
          const turn = ((heading(d) - bearing + 540) % 360) - 180;
          bearing += reduced ? turn : turn * 0.05;
        }
        map.jumpTo({ center: [lng, lat], bearing, zoom, pitch: 62 });
        if (i !== shown) {
          shown = i;
          onHoverPoint(pts[i]);
        }
      }
      if (now - start >= (total / speed) * 1000) {
        onWalkingChange(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Pointer events, not 'dragstart': moving the camera every frame resets the map's own drag detection
    const stop = () => onWalkingChange(false);
    const surface = map.getCanvasContainer();
    surface.addEventListener('pointerdown', stop);
    map.on('wheel', stop);
    return () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener('pointerdown', stop);
      map.off('wheel', stop);
      onHoverPoint(null);
    };
  }, [walking, activeRoute, direction, styleReady, onHoverPoint, onWalkingChange]);

  // Update active walking route segments
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const source = map.getSource('active-route') as maplibregl.GeoJSONSource | undefined;
    if (source) {
      source.setData(routeGeoJson);
    }
  }, [routeGeoJson]);

  // Update hover-sync marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const source = map.getSource('hover-sync-point') as maplibregl.GeoJSONSource | undefined;
    if (source) {
      source.setData(hoverGeoJson);
    }
  }, [hoverGeoJson]);

  // Update map cursor for pin drop mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pinDropMode !== 'none' || measuring ? 'crosshair' : '';
  }, [pinDropMode, measuring]);

  // Sync apartment DOM markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    aptMarkersRef.current.forEach((m) => m.remove());
    aptMarkersRef.current.clear();

    for (const apt of apartments) {
      if (!Number.isFinite(apt.lat) || !Number.isFinite(apt.lng) || (apt.lat === 0 && apt.lng === 0)) {
        continue;
      }

      const effort = effortByApartmentId[apt.id];
      const palette = effort ? GRADE_COLORS[effort.grade] : NO_GRADE_COLORS;
      const isSelected = apt.id === selectedApartmentId;
      const title = `${apt.name}, ${effort ? `grade ${effort.grade}, ${effort.score} out of 100` : 'no grade yet'}`;

      const el = document.createElement('button');
      el.type = 'button';
      el.title = title;
      el.className = 'group map-pin flex flex-col items-center focus:outline-none';
      el.style.cursor = 'pointer';

      const pill = document.createElement('div');
      pill.style.backgroundColor = palette.bg;
      pill.style.color = palette.text;
      pill.style.borderColor = isSelected ? '#FFFFFF' : palette.border;
      pill.style.borderWidth = isSelected ? '3px' : '2px';
      pill.style.borderStyle = 'solid';
      pill.style.boxShadow = isSelected
        ? '0 0 0 4px rgba(56, 189, 248, 0.75), 0 8px 18px rgba(0,0,0,0.45)'
        : '0 4px 12px rgba(0,0,0,0.4)';
      pill.style.transform = isSelected ? 'scale(1.18)' : 'scale(1)';
      pill.style.transition = 'transform 150ms ease, box-shadow 150ms ease';
      pill.className =
        `flex ${apt.building && !isSelected ? 'h-6 w-6' : 'h-8 w-8'} items-center justify-center rounded-full text-xs font-extrabold tracking-tight`;
      pill.textContent = effort ? effort.grade : '…';

      const label = document.createElement('div');
      label.className = isSelected
        ? 'mt-1 max-w-[140px] truncate rounded bg-slate-950/95 px-1.5 py-0.5 text-xs font-semibold text-white ring-1 ring-sky-400/70 shadow'
        : 'mt-1 max-w-[120px] truncate rounded bg-slate-900/85 px-1.5 py-0.5 text-xs font-medium text-slate-100 opacity-90 group-hover:opacity-100 shadow';
      label.dataset.label = '';
      el.dataset.size = apt.building ? '26' : '34'; // the building list is five times as long, so its badges are smaller
      el.dataset.selected = String(isSelected);
      label.textContent = apt.name.replace(/\s*\(Reference.*\)$/i, '');

      el.appendChild(pill);
      el.appendChild(label);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!usePointForTool(apt.lng, apt.lat)) onSelectApartment(apt.id);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([apt.lng, apt.lat])
        .addTo(map);
      el.setAttribute('aria-label', title); // addTo() overwrites it with "Map marker"
      aptMarkersRef.current.set(apt.id, marker);
    }
    spreadMarkers();
  }, [apartments, effortByApartmentId, selectedApartmentId, onSelectApartment]);

  // Fly camera when selectedApartmentId changes from sidebar/modal
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedApartmentId) return;
    if (lastFlownAptRef.current === selectedApartmentId) return;

    const selected = apartments.find((a) => a.id === selectedApartmentId);
    if (!selected || !Number.isFinite(selected.lat) || !Number.isFinite(selected.lng)) return;
    if (selected.lat === 0 && selected.lng === 0) return;

    // Avoid jarring flyTo on very first mount; fly smoothly on subsequent switches
    if (lastFlownAptRef.current !== '') {
      map.flyTo({
        center: [selected.lng, selected.lat],
        zoom: Math.max(map.getZoom(), 15.4),
        pitch: DEFAULT_PITCH,
        // On a phone, centre in the part no sheet covers
        offset: isPhone() ? clearCentre() : [0, 0],
        duration: motionMs(750),
      });
    }
    lastFlownAptRef.current = selectedApartmentId;
  }, [apartments, selectedApartmentId]);

  // Sync destination DOM markers (including custom destination)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    destMarkersRef.current.forEach((m) => m.remove());
    destMarkersRef.current.clear();

    const allDestinations = customDestination
      ? [...destinations, customDestination]
      : destinations;

    for (const dest of allDestinations) {
      const isSelected = dest.id === resolvedDestinationId;
      const color = getDestinationBadgeColor(dest.category);

      const el = document.createElement('button');
      el.type = 'button';
      el.title = `${dest.name} (${dest.address})`;
      el.className = 'map-pin flex items-center gap-1 focus:outline-none';
      el.dataset.selected = String(isSelected);
      el.style.cursor = 'pointer';

      const badge = document.createElement('div');
      badge.style.backgroundColor = isSelected ? color : '#0F172A';
      badge.style.borderColor = color;
      badge.style.color = isSelected ? '#020617' : '#F8FAFC';
      badge.style.boxShadow = isSelected
        ? `0 0 0 3px rgba(255,255,255,0.85), 0 6px 14px rgba(0,0,0,0.45)`
        : '0 3px 8px rgba(0,0,0,0.4)';
      badge.className =
        'flex items-center gap-1 rounded-full border-2 px-2 py-0.5 text-xs font-bold tracking-tight transition-transform hover:scale-105';

      const dot = document.createElement('span');
      dot.style.backgroundColor = isSelected ? '#020617' : color;
      dot.className = 'inline-block h-1.5 w-1.5 rounded-full';

      const text = document.createElement('span');
      text.textContent = dest.shortName;

      badge.appendChild(dot);
      badge.appendChild(text);
      el.appendChild(badge);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!usePointForTool(dest.lng, dest.lat)) onSelectDestination(dest.id);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([dest.lng, dest.lat])
        .addTo(map);
      el.setAttribute('aria-label', `${dest.name}, destination`);
      destMarkersRef.current.set(dest.id, marker);
    }
  }, [destinations, customDestination, resolvedDestinationId, onSelectDestination]);

  // Placed after the effect that flies to a newly selected apartment, so this view wins
  useEffect(() => {
    if (showPoints && styleReady) fitTo(showPoints, 16.5);
  }, [showPoints, styleReady]);

  // With the flood list open, bring the chosen apartment into the part of the map still visible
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
  }, [selectedApartmentId, flood, styleReady]);

  // On a phone, opening the route sheet brings the whole route into the part still visible
  useEffect(() => {
    if (!fitRoute || !styleReady || !activeRoute || activeRoute.points.length < 2) return;
    fitTo(activeRoute.points.map((p) => [p.lng, p.lat]), 16.5);
  }, [fitRoute, activeRoute, styleReady]);

  // Opening the apartments or route sheet puts the map's own sheets away
  useEffect(() => {
    if (!phonePanelOpen) return;
    setLayersOpen(false);
    setPinnedStreet(null);
  }, [phonePanelOpen, selectedApartmentId]);

  // On a phone a newly chosen layer or search shows its own sheet
  useEffect(() => {
    if (phone) setLayersOpen(false);
  }, [placesKey, bikeLanes, flood, showVolcanoes]);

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
        <label key={label} className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] md:min-h-8 md:gap-2 md:text-sm">
          <input type="checkbox" checked={on} onChange={toggle} className="h-5 w-5 accent-sky-400 md:h-4 md:w-4" />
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
              <span className="h-1.5 w-5 rounded" style={{ backgroundColor: BIKE_COLOR, boxShadow: '0 0 0 1px #fff' }} />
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
      className={`relative h-full w-full overflow-hidden bg-slate-900 ${walking ? 'walking' : ''} ${stops ? 'has-stops' : ''}`}>
      {webglError ? (
        <div className="flex h-full w-full flex-col items-center justify-center bg-slate-900 p-6 text-center text-slate-200">
          <div className="max-w-md rounded-xl border border-slate-700 bg-slate-800/90 p-6 shadow-xl">
            <Mountain className="mx-auto mb-3 h-10 w-10 text-amber-400" />
            <h2 className="text-base font-semibold text-white">3D Terrain Map Unavailable</h2>
            <p className="mt-2 text-xs text-slate-300">
              WebGL could not be initialized in this browser context ({webglError}). You can still
              browse all apartments, street slope scores, elevation profiles, and comparison tables.
            </p>
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="h-full w-full" aria-label="Auckland CBD 3D Terrain Map" />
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
                if (!layersOpen) onOpenMapSheet();
                setLayersOpen((o) => !o);
              }}
              className={`flex h-11 w-11 items-center justify-center ${layersOpen ? 'bg-sky-300 text-slate-950' : 'text-sky-300'}`}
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
              className={`flex h-11 w-11 items-center justify-center ${measuring ? 'bg-sky-300 text-slate-950' : 'text-sky-300'}`}
            >
              <Ruler className="h-5 w-5" aria-hidden />
            </button>
          </div>
        )}
        {(!phone || walking) && (
          <div className={`pointer-events-auto flex max-w-full gap-1 ${walking ? '' : 'absolute left-[18.75rem] top-0 max-w-[calc(100%-18.75rem)] overflow-x-auto'} chip-row rounded-xl border border-slate-700/80 bg-slate-950/90 p-1.5 shadow-xl`}>
            {!phone && (
              <>
                {toolbarStart}
                <button type="button" aria-expanded={layersOpen} onClick={() => setLayersOpen((o) => !o)} className={TOOL_BUTTON}>
                  <Layers className="h-4 w-4 text-sky-300" aria-hidden />
                  Layers
                  <ChevronDown className={`h-3.5 w-3.5 transition ${layersOpen ? 'rotate-180' : ''}`} aria-hidden />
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
              type="button"
              aria-pressed={walking}
              disabled={!activeRoute}
              onClick={() => onWalkingChange(!walking)}
              className={`${TOOL_BUTTON} ${walking ? 'bg-sky-500/25 text-sky-200' : ''}`}
            >
              {walking ? <Pause className="h-4 w-4 text-sky-300" aria-hidden /> : <Play className="h-4 w-4 text-sky-300" aria-hidden />}
              {walking ? 'Stop' : 'Walk route'}
            </button>
            {!phone && (
              <button type="button" onClick={handleResetView} className={TOOL_BUTTON}>
                <Compass className="h-4 w-4 text-sky-300" aria-hidden />
                Reset
              </button>
            )}
          </div>
        )}

        {layersOpen && !phone && (
          <div className="pointer-events-auto w-64 rounded-xl border border-slate-700/80 bg-slate-950/90 p-3 shadow-xl">{layerControls}</div>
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
                    ? `${Math.round(measured.distanceM)} m walk, up ${Math.round(measured.outboundAscentM)} m, down ${Math.round(measured.outboundDescentM)} m, steepest ${measured.peakGradePct.toFixed(1)}%. ${tapWord} to start again.`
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
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {mapWarning && (
          <div className="max-w-xs rounded-lg border border-amber-500/40 bg-slate-950/90 px-2.5 py-1.5 text-amber-200 shadow-lg">
            {mapWarning}
          </div>
        )}
      </div>

      {/* Street details: hover to peek, click to keep */}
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

      {/* Legend: one line on a phone, with the full key one tap away */}
      {phone ? (
        !walking && (
          <button
            type="button"
            onClick={() => {
              onOpenMapSheet();
              setLayersOpen(true);
            }}
            aria-label="Slope colours: under 3% flat, 3 to 6% gentle, 6 to 10% moderate, over 10% steep. Open the full key."
            style={{ bottom: 'calc(var(--map-inset) + 0.25rem)' }}
            className="phone-legend absolute left-1 z-[5] flex items-center p-1.5"
          >
            <span className="flex items-center gap-2.5 rounded-full bg-slate-950/85 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
              {(['flat', 'gentle', 'moderate', 'steep'] as SlopeBand[]).map((band) => (
                <span key={band} className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: getSlopeColor(band) }} />
                  {SLOPE_BANDS[band].rangeLabel}
                </span>
              ))}
            </span>
          </button>
        )
      ) : (
        <div className="pointer-events-none absolute bottom-10 left-2 z-[5] flex max-w-[calc(100%-4rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-slate-950/90 px-2.5 py-1.5 text-xs text-slate-200 shadow-lg [@media(max-height:500px)]:hidden">
          {legendItems}
          {publicMode && <span className="font-semibold text-sky-300">Agency view</span>}
        </div>
      )}

      {phone && layersOpen && !walking && (
        <Sheet label="Map options" title="Map options" closeLabel="Close map options" onClose={() => setLayersOpen(false)} z="z-[33]" desktopClass="">
          <div className="px-4 pb-4">
            {layerControls}
            <h3 className="mt-4 text-[13px] font-semibold text-slate-300">What the colours mean</h3>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] text-slate-200">{legendItems}</div>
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

export const TOOL_BUTTON =
  'flex shrink-0 whitespace-nowrap min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-slate-800 disabled:opacity-40';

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
      <p>Reads {street.slopePct.toFixed(0)}%, probably a wall beside the path. Check in person.</p>
    ) : (
      <p className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: getSlopeColor(street.band) }} />
        <span>
          <strong>{street.slopePct.toFixed(1)}%</strong> {SLOPE_BANDS[street.band].label.toLowerCase()}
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
          <button type="button" onClick={() => onWalkHere(street)} className="min-h-[36px] rounded-lg bg-sky-600 px-3 text-xs font-semibold hover:bg-sky-500">
            Route to here
          </button>
        )}
        <a
          href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${street.lat},${street.lng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-[36px] items-center rounded-lg border border-slate-700 px-3 text-xs font-semibold hover:bg-slate-800"
        >
          Street View
        </a>
      </div>
    ) : (
      <p className="mt-1 text-xs text-slate-400">Click for options</p>
    )}
  </MapCard>
);
