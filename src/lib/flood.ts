import { zonePosition } from './schools';

/**
 * Auckland Council's flood maps, loaded live because the council keeps revising them.
 * The whole central area is requested, so no apartment address is ever sent.
 */
const SERVICE = 'https://services1.arcgis.com/n4yPwebTjJCmXB6W/ArcGIS/rest/services';
const AREA = '174.748,-36.866,174.79,-36.837';

export type FloodKind = 'plain' | 'prone' | 'flow' | 'sea' | 'seaRise';

const LAYERS: { kind: FloodKind; service: string; where: string; detail: string }[] = [
  { kind: 'plain', service: 'Flood_Plains', where: '1=1', detail: '0.00001' },
  { kind: 'prone', service: 'Flood_Prone_Areas', where: '1=1', detail: '0.00001' },
  // Only paths that drain a hectare or more: smaller ones run down almost every street
  { kind: 'flow', service: 'Overland_Flow_Paths', where: 'CatchmentAreaGroup>=3', detail: '0.00001' },
  { kind: 'sea', service: 'Coastal_Inundation_1_AEP', where: '1=1', detail: '0.00002' },
  { kind: 'seaRise', service: 'Coastal_Inundation_1_AEP_1m_sea_level_rise', where: '1=1', detail: '0.00002' },
];

export const FLOOD_STYLE: Record<FloodKind, { label: string; color: string }> = {
  plain: { label: 'Flood plain', color: '#1D4ED8' },
  prone: { label: 'Ponding if drains block', color: '#9333EA' },
  flow: { label: 'Main stormwater path', color: '#0E7490' },
  sea: { label: 'Storm tide today', color: '#B45309' },
  seaRise: { label: 'Storm tide, sea 1 m higher', color: '#F59E0B' },
};

type FloodGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.LineString | GeoJSON.MultiLineString;
export type FloodData = GeoJSON.FeatureCollection<FloodGeometry, { kind: FloodKind }>;

/** A pin marks one point of a building, so anything this close may touch the building itself. */
const CLOSE_M = 50;
/** Water paths run along most streets, so only a very close one is worth mentioning. */
const FLOW_CLOSE_M = 20;

export type FloodLevel = 'inside' | 'close' | 'clear';
export interface FloodResult {
  level: FloodLevel;
  /** Nearest first; 0 m means the pin is inside the area */
  findings: { kind: FloodKind; distanceM: number }[];
}

export function parseFlood(parts: { kind: FloodKind; data: GeoJSON.FeatureCollection }[]): FloodData {
  return {
    type: 'FeatureCollection',
    features: parts.flatMap(({ kind, data }) =>
      data.features
        .filter((f) => f.geometry && (kind === 'flow' ? /LineString$/ : /Polygon$/).test(f.geometry.type))
        .map((f) => ({ type: 'Feature' as const, geometry: f.geometry as FloodGeometry, properties: { kind } })),
    ),
  };
}

function distanceTo(lng: number, lat: number, g: FloodGeometry): number {
  if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
    const { inside, edgeM } = zonePosition(lng, lat, g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
    return inside ? 0 : edgeM;
  }
  const ky = 111_195;
  const kx = ky * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const line of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
    for (let i = 1; i < line.length; i++) {
      const ax = (line[i - 1][0] - lng) * kx;
      const ay = (line[i - 1][1] - lat) * ky;
      const dx = (line[i][0] - line[i - 1][0]) * kx;
      const dy = (line[i][1] - line[i - 1][1]) * ky;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** Null outside the area the maps were loaded for: silence there would read as "no flood risk". */
export function floodAt(at: { lng: number; lat: number }, data: FloodData): FloodResult | null {
  const [w, s, e, n] = AREA.split(',').map(Number);
  if (at.lng < w || at.lng > e || at.lat < s || at.lat > n) return null;
  const nearest = new Map<FloodKind, number>();
  for (const f of data.features) {
    const { kind } = f.properties;
    nearest.set(kind, Math.min(nearest.get(kind) ?? Infinity, distanceTo(at.lng, at.lat, f.geometry)));
  }
  // Where today's storm tide already reaches at least as close, the higher-sea map says nothing new
  const seaD = nearest.get('sea') ?? Infinity;
  const riseD = nearest.get('seaRise') ?? Infinity;
  if (seaD <= CLOSE_M && (seaD === 0 || seaD <= riseD)) nearest.delete('seaRise');
  const findings = [...nearest]
    .map(([kind, distanceM]) => ({ kind, distanceM }))
    .filter((f) => f.distanceM <= (f.kind === 'flow' ? FLOW_CLOSE_M : CLOSE_M))
    .sort((a, b) => a.distanceM - b.distanceM);
  const inside = findings.some((f) => f.kind !== 'flow' && f.distanceM === 0);
  return { level: inside ? 'inside' : findings.length > 0 ? 'close' : 'clear', findings };
}

export const FLOOD_LEVEL: Record<FloodLevel, { label: string; style: string }> = {
  inside: { label: 'Inside a mapped flood area', style: 'text-rose-300' },
  close: { label: 'Close to a mapped flood area', style: 'text-amber-200' },
  clear: { label: 'No mapped flood area within 50 m', style: 'text-slate-200' },
};

export function findingText(f: { kind: FloodKind; distanceM: number }): string {
  const where = f.distanceM === 0 ? 'at the pin' : `${Math.max(1, Math.round(f.distanceM))} m away`;
  return `${FLOOD_STYLE[f.kind].label}, ${where}`;
}

async function query(layer: (typeof LAYERS)[number]) {
  const params = new URLSearchParams({
    where: layer.where,
    geometry: AREA,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'OBJECTID',
    outSR: '4326',
    geometryPrecision: '6',
    maxAllowableOffset: layer.detail,
    f: 'geojson',
  });
  const response = await fetch(`${SERVICE}/${layer.service}/FeatureServer/0/query?${params}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  // ArcGIS reports errors and cut-off results inside a normal 200 response. A missing map must not look like "no flooding".
  if (data.error || !Array.isArray(data.features) || data.features.length === 0) throw new Error('Unexpected flood data');
  if (data.exceededTransferLimit || data.properties?.exceededTransferLimit) throw new Error('Flood data was cut off');
  return { kind: layer.kind, data: data as GeoJSON.FeatureCollection };
}

let pending: Promise<FloodData> | null = null;
export function loadFlood(): Promise<FloodData> {
  pending ??= Promise.all(LAYERS.map(query))
    .then(parseFlood)
    .catch((err) => {
      pending = null; // allow another try
      throw err;
    });
  return pending;
}
