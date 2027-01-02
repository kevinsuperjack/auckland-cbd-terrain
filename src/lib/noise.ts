import type { StreetNetwork } from './network';
import type { Place } from './places';

export type NoiseLevel = 'calm' | 'moderate' | 'busy';

export interface NoiseProfile {
  level: NoiseLevel;
  /** Distance in metres to nearest primary arterial road segment (e.g. Nelson, Hobson, Fanshawe, Symonds) */
  primaryRoadM: number;
  /** Distance in metres to nearest secondary road segment */
  secondaryRoadM: number;
  /** Number of bars, pubs, or nightclubs within 120 m */
  barsWithin120m: number;
  /** Distance in metres to nearest bar/pub/nightclub */
  nearestBarM: number;
  /** Plain-English explanation for apartment cards and comparisons */
  summary: string;
}

export const NOISE_STYLE: Record<
  NoiseLevel,
  { label: string; badge: string; text: string; rank: number }
> = {
  calm: {
    label: 'Calm',
    badge: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35',
    text: 'text-emerald-300',
    rank: 0,
  },
  moderate: {
    label: 'Moderate',
    badge: 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/35',
    text: 'text-amber-200',
    rank: 1,
  },
  busy: {
    label: 'Busy',
    badge: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/35',
    text: 'text-rose-300',
    rank: 2,
  },
};

interface ArterialSegments {
  primary: Array<[number, number, number, number]>;
  secondary: Array<[number, number, number, number]>;
}

const arterialCache = new WeakMap<StreetNetwork, ArterialSegments>();

function getArterials(net: StreetNetwork): ArterialSegments {
  const cached = arterialCache.get(net);
  if (cached) return cached;

  const primary: Array<[number, number, number, number]> = [];
  const secondary: Array<[number, number, number, number]> = [];
  const { nodes, edges, ways } = net.data;

  for (let i = 0; i < edges.length; i++) {
    const cls = ways[edges[i][2]][1];
    if (cls !== 'primary' && cls !== 'secondary' && cls !== 'motorway' && cls !== 'trunk') continue;
    const a = nodes[edges[i][0]];
    const b = nodes[edges[i][1]];
    const seg: [number, number, number, number] = [a[0], a[1], b[0], b[1]];
    if (cls === 'secondary') secondary.push(seg);
    else primary.push(seg);
  }

  const result = { primary, secondary };
  arterialCache.set(net, result);
  return result;
}

function minDistanceToSegmentsM(
  lng: number,
  lat: number,
  segments: Array<[number, number, number, number]>,
): number {
  const ky = 111_195;
  const kx = ky * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0; i < segments.length; i++) {
    const [ax0, ay0, bx0, by0] = segments[i];
    const ax = (ax0 - lng) * kx;
    const ay = (ay0 - lat) * ky;
    const dx = (bx0 - ax0) * kx;
    const dy = (by0 - ay0) * ky;
    if (Math.min(Math.abs(ax), Math.abs(ax + dx)) > best && ax * (ax + dx) > 0) continue;
    if (Math.min(Math.abs(ay), Math.abs(ay + dy)) > best && ay * (ay + dy) > 0) continue;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Estimates night-noise & traffic exposure from local primary/secondary arterials and nearby bars/pubs.
 */
export function computeNoiseProfile(
  point: { lng: number; lat: number },
  net: StreetNetwork | null,
  bars: Pick<Place, 'lng' | 'lat' | 'category'>[],
): NoiseProfile {
  const ky = 111_195;
  const kx = ky * Math.cos((point.lat * Math.PI) / 180);

  let primaryRoadM = Infinity;
  let secondaryRoadM = Infinity;
  if (net) {
    const { primary, secondary } = getArterials(net);
    primaryRoadM = minDistanceToSegmentsM(point.lng, point.lat, primary);
    secondaryRoadM = minDistanceToSegmentsM(point.lng, point.lat, secondary);
  }

  let barsWithin120m = 0;
  let nearestBarM = Infinity;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].category !== 'bar') continue;
    const d = Math.hypot((bars[i].lng - point.lng) * kx, (bars[i].lat - point.lat) * ky);
    if (d < nearestBarM) nearestBarM = d;
    if (d <= 120) barsWithin120m++;
  }

  let level: NoiseLevel = 'calm';
  if (
    primaryRoadM <= 35 ||
    barsWithin120m >= 4 ||
    (nearestBarM <= 45 && barsWithin120m >= 2)
  ) {
    level = 'busy';
  } else if (
    primaryRoadM <= 75 ||
    secondaryRoadM <= 30 ||
    barsWithin120m >= 2 ||
    nearestBarM <= 60
  ) {
    level = 'moderate';
  }

  const reasons: string[] = [];
  if (primaryRoadM <= 75) {
    reasons.push(`${Math.max(1, Math.round(primaryRoadM))} m from main arterial`);
  } else if (secondaryRoadM <= 30) {
    reasons.push(`${Math.max(1, Math.round(secondaryRoadM))} m from busy road`);
  }
  if (barsWithin120m > 0) {
    reasons.push(`${barsWithin120m} bar${barsWithin120m === 1 ? '' : 's'} within 120 m`);
  }

  const summary =
    reasons.length > 0
      ? reasons.join(' · ')
      : 'Set back from main arterials · no bars within 120 m';

  return {
    level,
    primaryRoadM,
    secondaryRoadM,
    barsWithin120m,
    nearestBarM,
    summary,
  };
}
