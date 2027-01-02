import type { Apartment, Destination, RouteProfile, StreetSlopeGeoJSON } from '../types/index.ts';
import { buildRoutePoints, classifySlopeBand, haversineDistanceM } from './gradient.ts';

export interface StreetNetworkData {
  slopeWindowM: number;
  suspectPct: number;
  nodes: [number, number, number][]; // lng, lat, elevation (m, NZVD2016)
  ways: [string, string, number][]; // name, class, flags (1 steps, 2 bridge, 4 tunnel)
  edges: [number, number, number, number][]; // from, to, way, signed slope %
}

export const FLAG_STEPS = 1;
export const FLAG_BRIDGE = 2;
export const FLAG_TUNNEL = 4;

/** Route preference used for grades, so moving the slider never changes an apartment's score. */
export const SCORING_PREFERENCE = 0.5;
export const STROLLER_SPEED_MPS = 1.25;
const MAX_SNAP_M = 150;
const PROFILE_STEP_M = 10;

export interface Snap {
  edge: number;
  t: number;
  lng: number;
  lat: number;
  elevationM: number;
  offsetM: number;
}

export interface StreetNetwork {
  data: StreetNetworkData;
  lengths: Float64Array;
  /** CSR adjacency over step-free edges in the main connected area */
  offsets: Int32Array;
  targets: Int32Array;
  edgeIds: Int32Array;
  routable: Uint8Array;
}

/** Cost multiplier for a slope. Rises quickly above 3%, the point where NZTA asks for rest areas. */
export function slopePenalty(slopePct: number): number {
  const s = Math.min(30, Math.abs(slopePct));
  return s <= 2 ? 0 : (s - 2) ** 1.5 / 4;
}

export function buildNetwork(data: StreetNetworkData): StreetNetwork {
  const n = data.nodes.length;
  const m = data.edges.length;
  const lengths = new Float64Array(m);
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const stepFree = (e: number) => (data.ways[data.edges[e][2]][2] & FLAG_STEPS) === 0;

  for (let e = 0; e < m; e++) {
    const [a, b] = data.edges[e];
    const A = data.nodes[a];
    const B = data.nodes[b];
    lengths[e] = haversineDistanceM(A[0], A[1], B[0], B[1]);
    if (stepFree(e)) parent[find(a)] = find(b);
  }

  const sizes = new Map<number, number>();
  for (let i = 0; i < n; i++) sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1);
  let main = -1;
  let best = 0;
  sizes.forEach((size, root) => {
    if (size > best) {
      best = size;
      main = root;
    }
  });

  const routable = new Uint8Array(m);
  const offsets = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) {
    if (stepFree(e) && find(data.edges[e][0]) === main) {
      routable[e] = 1;
      offsets[data.edges[e][0] + 1]++;
      offsets[data.edges[e][1] + 1]++;
    }
  }
  for (let i = 0; i < n; i++) offsets[i + 1] += offsets[i];
  const cursor = offsets.slice();
  const targets = new Int32Array(offsets[n]);
  const edgeIds = new Int32Array(offsets[n]);
  for (let e = 0; e < m; e++) {
    if (!routable[e]) continue;
    const [a, b] = data.edges[e];
    targets[cursor[a]] = b;
    edgeIds[cursor[a]++] = e;
    targets[cursor[b]] = a;
    edgeIds[cursor[b]++] = e;
  }
  return { data, lengths, offsets, targets, edgeIds, routable };
}

const STREET_TYPES: Record<string, string> = {
  st: 'street',
  rd: 'road',
  ave: 'avenue',
  ln: 'lane',
  pl: 'place',
  cres: 'crescent',
  tce: 'terrace',
  dr: 'drive',
  esp: 'esplanade',
};

/** "53 Cook St / 15 Union Street" -> ["cook street", "union street"] */
export function streetNamesIn(address: string): string[] {
  return [...address.matchAll(/\d[\d\-A-Za-z]*\s+([^\d,/]+)/g)].map((m) =>
    m[1]
      .trim()
      .toLowerCase()
      .replace(/\b(st|rd|ave|ln|pl|cres|tce|dr|esp)\b\.?/g, (t) => STREET_TYPES[t.replace('.', '')]),
  );
}

/**
 * Where a walk starts or ends. The front door is normally on the street in the address, so that street
 * wins within 60 m; otherwise the nearest step-free path (which could be a rear service lane) is used.
 */
export function snapAddress(net: StreetNetwork, place: { lng: number; lat: number; address?: string }): Snap | null {
  const names = streetNamesIn(place.address ?? '');
  const named = names.length > 0 ? snapToNetwork(net, place.lng, place.lat, names, 60) : null;
  return named ?? snapToNetwork(net, place.lng, place.lat);
}

/** Nearest point on a step-free street, or null when the location is outside the mapped area. */
export function snapToNetwork(
  net: StreetNetwork,
  lng: number,
  lat: number,
  names?: string[],
  maxM = MAX_SNAP_M,
): Snap | null {
  const kx = Math.cos((lat * Math.PI) / 180) * 111_195;
  const ky = 111_195;
  let best: Snap | null = null;
  let bestD = maxM;
  const { nodes, edges, ways } = net.data;
  for (let e = 0; e < edges.length; e++) {
    if (!net.routable[e]) continue;
    if (names && !names.includes(ways[edges[e][2]][0].toLowerCase())) continue;
    const A = nodes[edges[e][0]];
    const ax = (A[0] - lng) * kx;
    const ay = (A[1] - lat) * ky;
    const B = nodes[edges[e][1]];
    const dx = (B[0] - A[0]) * kx;
    const dy = (B[1] - A[1]) * ky;
    if (Math.min(Math.abs(ax), Math.abs(ax + dx)) > bestD && ax * (ax + dx) > 0) continue;
    if (Math.min(Math.abs(ay), Math.abs(ay + dy)) > bestD && ay * (ay + dy) > 0) continue;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < bestD) {
      bestD = d;
      best = {
        edge: e,
        t,
        lng: A[0] + (B[0] - A[0]) * t,
        lat: A[1] + (B[1] - A[1]) * t,
        elevationM: A[2] + (B[2] - A[2]) * t,
        offsetM: d,
      };
    }
  }
  return best;
}

function edgeCost(net: StreetNetwork, e: number, preference: number): number {
  const edge = net.data.edges[e];
  const cls = net.data.ways[edge[2]][1];
  // Prefer mapped footpaths over walking along a main road's centreline
  const traffic = cls === 'primary' || cls === 'secondary' ? 1.15 : 1;
  return net.lengths[e] * traffic * (1 + preference * slopePenalty(edge[3]));
}

/** Shortest step-free walking distance from one place to every point on the network, in metres. */
export function walkDistancesFrom(net: StreetNetwork, from: Snap): Float64Array {
  const dist = new Float64Array(net.data.nodes.length).fill(Infinity);
  const { push, pop, size } = createHeap();
  const relax = (v: number, d: number) => {
    if (d < dist[v]) {
      dist[v] = d;
      push(d, v);
    }
  };
  const [a, b] = net.data.edges[from.edge];
  relax(a, net.lengths[from.edge] * from.t);
  relax(b, net.lengths[from.edge] * (1 - from.t));
  while (size() > 0) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    for (let i = net.offsets[u]; i < net.offsets[u + 1]; i++) relax(net.targets[i], d + net.lengths[net.edgeIds[i]]);
  }
  return dist;
}

/** Reads one destination out of walkDistancesFrom. */
export function walkDistanceTo(net: StreetNetwork, dist: Float64Array, from: Snap, to: Snap): number {
  const [a, b] = net.data.edges[to.edge];
  const len = net.lengths[to.edge];
  const direct = from.edge === to.edge ? len * Math.abs(from.t - to.t) : Infinity;
  return Math.min(direct, dist[a] + len * to.t, dist[b] + len * (1 - to.t));
}

const distanceTableCache = new WeakMap<StreetNetwork, Map<string, Float64Array>>();

/** Memoized walkDistancesFrom for shared destinations (supermarkets, childcare centres, campuses). */
export function cachedDistancesFrom(net: StreetNetwork, from: Snap): Float64Array {
  let bySnap = distanceTableCache.get(net);
  if (!bySnap) {
    bySnap = new Map();
    distanceTableCache.set(net, bySnap);
  }
  const key = `${from.edge}:${from.t.toFixed(4)}`;
  let dist = bySnap.get(key);
  if (!dist) {
    if (bySnap.size >= 160) {
      const oldest = bySnap.keys().next().value;
      if (oldest !== undefined) bySnap.delete(oldest);
    }
    dist = walkDistancesFrom(net, from);
    bySnap.set(key, dist);
  }
  return dist;
}

function createHeap() {
  const heapK: number[] = [];
  const heapV: number[] = [];
  const push = (k: number, v: number) => {
    let i = heapK.length;
    heapK.push(k);
    heapV.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapK[p] <= k) break;
      heapK[i] = heapK[p];
      heapV[i] = heapV[p];
      i = p;
    }
    heapK[i] = k;
    heapV[i] = v;
  };
  const pop = (): [number, number] => {
    const k = heapK[0];
    const v = heapV[0];
    const lk = heapK.pop() as number;
    const lv = heapV.pop() as number;
    const len = heapK.length;
    if (len > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= len) break;
        if (c + 1 < len && heapK[c + 1] < heapK[c]) c++;
        if (heapK[c] >= lk) break;
        heapK[i] = heapK[c];
        heapV[i] = heapV[c];
        i = c;
      }
      heapK[i] = lk;
      heapV[i] = lv;
    }
    return [k, v];
  };
  return { push, pop, size: () => heapK.length };
}

/** Step-free route. preference 0 = shortest, 1 = flattest. Returns ordered [lng, lat, elevation]. */
export function findPath(
  net: StreetNetwork,
  from: Snap,
  to: Snap,
  preference: number,
): [number, number, number][] | null {
  const { nodes, edges } = net.data;
  const start: [number, number, number] = [from.lng, from.lat, from.elevationM];
  const end: [number, number, number] = [to.lng, to.lat, to.elevationM];
  const cFrom = edgeCost(net, from.edge, preference);
  const cTo = edgeCost(net, to.edge, preference);

  const dist = new Float64Array(nodes.length).fill(Infinity);
  const prev = new Int32Array(nodes.length).fill(-1);
  const { push, pop, size } = createHeap();
  const relax = (v: number, d: number, p: number) => {
    if (d < dist[v]) {
      dist[v] = d;
      prev[v] = p;
      push(d, v);
    }
  };

  const [fa, fb] = edges[from.edge];
  const [ta, tb] = edges[to.edge];
  relax(fa, cFrom * from.t, -1);
  relax(fb, cFrom * (1 - from.t), -1);

  let bestEnd = -1;
  let bestCost = from.edge === to.edge ? cFrom * Math.abs(from.t - to.t) : Infinity;
  while (size() > 0) {
    const [d, u] = pop();
    if (d >= bestCost) break;
    if (d > dist[u]) continue;
    if (u === ta && d + cTo * to.t < bestCost) {
      bestCost = d + cTo * to.t;
      bestEnd = u;
    }
    if (u === tb && d + cTo * (1 - to.t) < bestCost) {
      bestCost = d + cTo * (1 - to.t);
      bestEnd = u;
    }
    for (let i = net.offsets[u]; i < net.offsets[u + 1]; i++) {
      relax(net.targets[i], d + edgeCost(net, net.edgeIds[i], preference), u);
    }
  }
  if (bestCost === Infinity) return null;

  const path: [number, number, number][] = [end];
  for (let u = bestEnd; u !== -1; u = prev[u]) path.push(nodes[u]);
  path.push(start);
  return path.reverse();
}

/** Resamples a path at even ~10 m steps so every slope is measured over a real walking distance. */
export function samplePath(path: [number, number, number][]) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + haversineDistanceM(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]));
  }
  const total = cum[cum.length - 1];
  const count = Math.max(1, Math.round(total / PROFILE_STEP_M));
  const samples = [];
  let j = 0;
  for (let i = 0; i <= count; i++) {
    const d = (total * i) / count;
    while (j < path.length - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j];
    const t = span > 0 ? Math.min(1, (d - cum[j]) / span) : 0;
    const a = path[j];
    const b = path[j + 1] ?? a;
    samples.push({
      lng: a[0] + (b[0] - a[0]) * t,
      lat: a[1] + (b[1] - a[1]) * t,
      elevationM: a[2] + (b[2] - a[2]) * t,
      distanceM: d,
    });
  }
  return samples;
}

export function routeOnNetwork(
  net: StreetNetwork,
  apartment: Pick<Apartment, 'id' | 'lng' | 'lat'> & { address?: string },
  destination: Pick<Destination, 'id' | 'lng' | 'lat'> & { address?: string; category?: string },
  preference = SCORING_PREFERENCE,
): RouteProfile | null {
  const from = snapAddress(net, apartment);
  const to = snapAddress(
    net,
    destination.category === 'park' ? { lng: destination.lng, lat: destination.lat } : destination,
  );
  if (!from || !to) return null;
  const solve = (p: number) => {
    const path = findPath(net, from, to, p);
    return path && { path, built: buildRoutePoints(samplePath(path)) };
  };
  const shortest = solve(0);
  if (!shortest) return null;

  // A flatter route must never climb more, or have more >10% slope, than the shortest one
  const climb = (r: typeof shortest) => r.built.outboundAscentM + r.built.outboundDescentM;
  let chosen = shortest;
  for (const p of [preference, preference * 0.75, preference * 0.5, preference * 0.25]) {
    if (p <= 0) break;
    const option = solve(p);
    if (
      option &&
      climb(option) <= climb(shortest) + 0.5 &&
      option.built.steepDistance10PctM <= shortest.built.steepDistance10PctM + 0.5
    ) {
      chosen = option;
      break;
    }
  }
  const { path, built } = chosen;
  return {
    apartmentId: apartment.id,
    destinationId: destination.id,
    durationSec: Math.round(built.distanceM / STROLLER_SPEED_MPS),
    coordinates: path.map(([lng, lat]) => [lng, lat]),
    ...built,
    source: 'step-free',
  };
}

/** Street segments for the map. Steps and unverified slopes carry flags so they are never drawn as flat. */
export function networkToGeoJson(net: StreetNetwork): StreetSlopeGeoJSON {
  const { nodes, edges, ways, suspectPct } = net.data;
  return {
    type: 'FeatureCollection',
    features: edges.map(([a, b, w, slope], id) => {
      const [name, highway, flags] = ways[w];
      const steps = (flags & FLAG_STEPS) !== 0;
      const slopePct = Math.abs(slope);
      return {
        type: 'Feature',
        id,
        geometry: {
          type: 'LineString',
          coordinates: [
            [nodes[a][0], nodes[a][1]],
            [nodes[b][0], nodes[b][1]],
          ],
        },
        properties: {
          name,
          highway,
          lengthM: Math.round(net.lengths[id] * 10) / 10,
          elevStartM: nodes[a][2],
          elevEndM: nodes[b][2],
          slopePct,
          band: classifySlopeBand(slopePct),
          steps,
          bridge: (flags & (FLAG_BRIDGE | FLAG_TUNNEL)) !== 0,
          suspect: !steps && slopePct > suspectPct,
        },
      };
    }),
  };
}
