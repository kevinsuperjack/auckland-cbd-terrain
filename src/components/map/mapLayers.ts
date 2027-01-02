import maplibregl from 'maplibre-gl';
import type {
  Destination,
  EffortGrade,
  ElevationPoint,
  RouteProfile,
  SlopeBand,
  StreetSlopeGeoJSON,
  WalkDirection,
} from '../../types';
import { VOLCANOES } from '../../data/volcanoes';
import { FLOOD_STYLE, type FloodKind } from '../../lib/flood';
import { getDirectionalProfile, SLOPE_COLORS } from '../../lib/gradient';
import { PLACE_CATEGORIES } from '../../lib/places';

/** Bike lanes: unlike any slope colour, so the two can be read together */
export const BIKE_COLOR = '#0F766E';
export const FLOOD_LAYERS = ['flood-sea', 'flood-area', 'flood-edge', 'flood-flow'];
export const BIKE_LAYERS = ['bike-casing', 'bike-lane', 'bike-shared', 'bike-name'];
export const STREET_LAYERS = ['street-slopes', 'street-steep', 'street-steps', 'street-hit'];

export const DEFAULT_CENTER: [number, number] = [174.7645, -36.8515];
export const DEFAULT_ZOOM = 15.1;
export const DEFAULT_PITCH = 58;
export const DEFAULT_BEARING = -25;

export const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export const GRADE_COLORS: Record<EffortGrade, { bg: string; border: string; text: string }> = {
  A: { bg: '#10B981', border: '#A7F3D0', text: '#022C22' },
  B: { bg: '#34D399', border: '#D1FAE5', text: '#022C22' },
  C: { bg: '#F59E0B', border: '#FDE68A', text: '#451A03' },
  D: { bg: '#F97316', border: '#FED7AA', text: '#431407' },
  F: { bg: '#EF4444', border: '#FECACA', text: '#450A0A' },
};

export const NO_GRADE_COLORS = { bg: '#475569', border: '#CBD5E1', text: '#F8FAFC' };

export const motionMs = (ms: number) =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;

export const PLACE_COLOR = [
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
export const VOLCANO_ANCHOR: Record<string, maplibregl.PositionAnchor> = {
  grafton: 'right',
  pukekawa: 'left',
};

export const VOLCANO_RINGS: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: VOLCANOES.flatMap((v) =>
    v.rings.map((r) => ({
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'Polygon' as const,
        coordinates: [circlePolygon(v.lng, v.lat, r.diameterM / 2)],
      },
    })),
  ),
};

export interface StreetInfo {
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

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
];

export const BAND_COLOR: maplibregl.ExpressionSpecification = [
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

export function readStreet(f: maplibregl.MapGeoJSONFeature, lngLat: maplibregl.LngLat): StreetInfo {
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

export function lineFeature(coords: [number, number][]): GeoJSON.FeatureCollection {
  return coords.length < 2
    ? { type: 'FeatureCollection', features: [] }
    : {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
        ],
      };
}

export function buildRouteSegmentsGeoJson(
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

  return { type: 'FeatureCollection', features };
}

export function buildHoverPointGeoJson(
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
        geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
        properties: { band: point.band },
      },
    ],
  };
}

export function getDestinationBadgeColor(category: Destination['category']): string {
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

export function applyBuildingVisibility(
  map: maplibregl.Map,
  visible: boolean,
  normalizeNullHeights = false,
): void {
  const style = map.getStyle();
  const layers = style?.layers ?? [];
  const extrusionIds = layers.filter((layer) => layer.type === 'fill-extrusion').map((l) => l.id);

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
            ['to-number', ['get', 'render_height'], 12],
          ],
          'fill-extrusion-base': ['to-number', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.78,
        },
      });
      extrusionIds.push('building-3d');
    } catch {
      // Ignore if openmaptiles schema lacks building layer
    }
  }

  for (const id of extrusionIds) {
    if (!map.getLayer(id)) continue;
    if (normalizeNullHeights) {
      try {
        map.setPaintProperty(id, 'fill-extrusion-height', [
          'interpolate',
          ['linear'],
          ['zoom'],
          14,
          0,
          14.5,
          ['to-number', ['get', 'render_height'], 12],
        ]);
        map.setPaintProperty(id, 'fill-extrusion-base', [
          'to-number',
          ['get', 'render_min_height'],
          0,
        ]);
      } catch {
        // Keep basemap defaults if incompatible expression
      }
    }
    map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }
}

export function setupTerrainLayers(
  map: maplibregl.Map,
  opts: {
    exaggeration: number;
    showBuildings: boolean;
    showSlopeHeatmap: boolean;
    slopes: StreetSlopeGeoJSON;
    activeRoute: RouteProfile | null;
    direction: WalkDirection;
    hoveredPoint: ElevationPoint | null;
    onTerrainWarning: (msg: string) => void;
  },
): string[] {
  try {
    if (!map.getSource('terrarium-dem')) {
      // Align 3D terrain mesh maxzoom with vector tile maxzoom (14) so overscaled 3D buildings
      // never hit MapLibre's elevation matrix maxzoom mismatch warning, while relief-dem uses Z16 LiDAR.
      const vectorSource = map.getStyle()?.sources?.openmaptiles as { maxzoom?: number } | undefined;
      const terrainMaxZoom = Math.min(16, vectorSource?.maxzoom ?? 14);
      map.addSource('terrarium-dem', {
        type: 'raster-dem',
        tiles: ['lidar://{z}/{x}/{y}'],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: terrainMaxZoom,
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
      exaggeration: opts.exaggeration,
    });
  } catch {
    opts.onTerrainWarning('3D terrain extrusion could not initialize on this device.');
  }

  applyBuildingVisibility(map, opts.showBuildings, true);

  const styleLayers = map.getStyle().layers ?? [];
  const basemapIcons = styleLayers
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
      data: opts.slopes || EMPTY_FC,
    });
  }

  if (!map.getLayer('street-slopes')) {
    const visibility = opts.showSlopeHeatmap ? 'visible' : 'none';
    const width: maplibregl.ExpressionSpecification = [
      'interpolate',
      ['linear'],
      ['zoom'],
      13,
      1.5,
      15,
      3,
      17,
      6,
    ];
    const plain: maplibregl.FilterSpecification = [
      'all',
      ['!', ['get', 'steps']],
      ['!', ['get', 'suspect']],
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
      'match',
      ['get', 'kind'],
      ...Object.entries(FLOOD_STYLE).flatMap(([k, s]) => [k, s.color]),
      '#000000',
    ] as unknown as maplibregl.ExpressionSpecification;
    const kinds = (...k: FloodKind[]): maplibregl.FilterSpecification => [
      'in',
      ['get', 'kind'],
      ['literal', k],
    ];
    const water = styleLayers.find((l) => l.type === 'fill' && l['source-layer'] === 'water')?.id;
    map.addLayer(
      {
        id: 'flood-sea',
        type: 'fill',
        source: 'flood',
        filter: kinds('sea', 'seaRise'),
        layout: { visibility: 'none' },
        paint: { 'fill-color': color, 'fill-opacity': 0.4 },
      },
      water ?? 'street-slopes',
    );
    map.addLayer(
      {
        id: 'flood-area',
        type: 'fill',
        source: 'flood',
        filter: kinds('plain', 'prone'),
        layout: { visibility: 'none' },
        paint: { 'fill-color': color, 'fill-opacity': 0.42 },
      },
      'street-slopes',
    );
    map.addLayer(
      {
        id: 'flood-edge',
        type: 'line',
        source: 'flood',
        filter: kinds('plain', 'prone'),
        layout: { visibility: 'none' },
        paint: { 'line-color': color, 'line-width': 1.5 },
      },
      'street-slopes',
    );
    map.addLayer(
      {
        id: 'flood-flow',
        type: 'line',
        source: 'flood',
        filter: kinds('flow'),
        layout: { visibility: 'none', 'line-cap': 'round' },
        paint: {
          'line-color': color,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.5, 17, 4],
        },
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
      data: buildRouteSegmentsGeoJson(opts.activeRoute, opts.direction),
    });
  }

  if (!map.getLayer('active-route-casing')) {
    map.addLayer({
      id: 'active-route-casing',
      type: 'line',
      source: 'active-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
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
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 4.5, 16, 6.5],
        'line-color': BAND_COLOR,
      },
    });
  }

  const labelFont = styleLayers
    .map((l) => (l.type === 'symbol' ? l.layout?.['text-font'] : undefined))
    .find(
      (f) => Array.isArray(f) && f.every((x) => typeof x === 'string' && x !== 'literal'),
    ) as string[] | undefined;

  if (!map.getSource('bike-lanes')) {
    map.addSource('bike-lanes', { type: 'geojson', data: EMPTY_FC });
    const width = (extra: number): maplibregl.ExpressionSpecification => [
      'interpolate',
      ['linear'],
      ['zoom'],
      13,
      2.5 + extra,
      15,
      4 + extra,
      17,
      7 + extra,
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
        paint: {
          'line-color': BIKE_COLOR,
          'line-width': width(0),
          'line-dasharray': [1.6, 0.9],
        },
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
        paint: {
          'text-color': '#134E4A',
          'text-halo-color': '#FFFFFF',
          'text-halo-width': 1.8,
        },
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
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          ['case', ['get', 'selected'], 9, 4],
          17,
          ['case', ['get', 'selected'], 13, 8],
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
        paint: {
          'text-color': '#0F172A',
          'text-halo-color': '#FFFFFF',
          'text-halo-width': 1.6,
        },
      });
    }
  }

  if (!map.getSource('hover-sync-point')) {
    map.addSource('hover-sync-point', {
      type: 'geojson',
      data: buildHoverPointGeoJson(opts.hoveredPoint),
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

  return basemapIcons;
}
