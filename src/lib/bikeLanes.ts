import { haversineDistanceM } from './gradient';

type LaneProperties = { name: string; shared: boolean };
export type BikeLaneGeoJson = GeoJSON.FeatureCollection<GeoJSON.LineString, LaneProperties>;

export interface BikeLane {
  name: string;
  /** bikes = its own lane, shared = marked for bikes and walkers, both = some of each */
  kind: 'bikes' | 'shared' | 'both';
  lines: [number, number][][];
}

export interface BikeLanes {
  geojson: BikeLaneGeoJson;
  lanes: BikeLane[];
}

/** Short leftovers named after the street they cross are not lanes worth listing. */
const MIN_LISTED_M = 100;

function lengthM(line: [number, number][]): number {
  let m = 0;
  for (let i = 1; i < line.length; i++) m += haversineDistanceM(...line[i - 1], ...line[i]);
  return m;
}

export function parseBikeLanes(geojson: BikeLaneGeoJson): BikeLanes {
  const groups = new Map<string, { bikes: number; shared: number; lines: [number, number][][] }>();
  for (const f of geojson.features) {
    const { name, shared } = f.properties;
    if (!name) continue;
    const g = groups.get(name) ?? { bikes: 0, shared: 0, lines: [] };
    const line = f.geometry.coordinates as [number, number][];
    g[shared ? 'shared' : 'bikes'] += lengthM(line);
    g.lines.push(line);
    groups.set(name, g);
  }
  const lanes: BikeLane[] = [];
  for (const [name, { bikes, shared, lines }] of groups) {
    const total = bikes + shared;
    if (total < MIN_LISTED_M) continue;
    // Under a tenth of the other kind is a crossing or a join, not a real stretch
    const kind = shared < total * 0.1 ? 'bikes' : bikes < total * 0.1 ? 'shared' : 'both';
    lanes.push({ name, kind, lines });
  }
  return { geojson, lanes };
}

let pendingBikes: Promise<BikeLanes> | null = null;
export function loadBikeLanes(): Promise<BikeLanes> {
  pendingBikes ??= fetch('./data/bike-lanes.json')
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(parseBikeLanes)
    .catch((err) => {
      pendingBikes = null;
      throw err;
    });
  return pendingBikes;
}

/** Straight-line distance to the closest part of each lane, nearest first. */
export function lanesNear(lanes: BikeLane[], at: { lng: number; lat: number }): (BikeLane & { distanceM: number })[] {
  const ky = 111_195;
  const kx = ky * Math.cos((at.lat * Math.PI) / 180);
  const toLine = (line: [number, number][]) => {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
      const ax = (line[i - 1][0] - at.lng) * kx;
      const ay = (line[i - 1][1] - at.lat) * ky;
      const dx = (line[i][0] - at.lng) * kx - ax;
      const dy = (line[i][1] - at.lat) * ky - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return best;
  };
  return lanes
    .map((l) => ({ ...l, distanceM: Math.min(...l.lines.map(toLine)) }))
    .sort((a, b) => a.distanceM - b.distanceM);
}
