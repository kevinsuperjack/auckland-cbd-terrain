import { snapToNetwork, STROLLER_SPEED_MPS, walkDistancesFrom, walkDistanceTo, type Snap, type StreetNetwork } from './network';

export type PlaceCategory =
  | 'restaurant' | 'cafe' | 'bar' | 'grocery' | 'hotel' | 'sight'
  | 'park' | 'playground' | 'health' | 'toilets' | 'transport' | 'childcare';

export interface Place {
  id: string;
  category: PlaceCategory;
  kind: string;
  name: string;
  lng: number;
  lat: number;
  address: string;
  phone: string;
  website: string;
  /** One extra line for the details card */
  details?: string;
}

export interface PlaceResult extends Place {
  /** Shortest step-free walk from the selected apartment; null when it cannot be reached on mapped streets */
  walkM: number | null;
}

export interface PlaceFilter {
  category: PlaceCategory | null;
  query: string;
  kind: string;
  maxMinutes: number; // 0 = any
}

export const PLACE_CATEGORIES: { id: PlaceCategory; label: string; color: string }[] = [
  { id: 'restaurant', label: 'Restaurants', color: '#EA580C' },
  { id: 'cafe', label: 'Cafés', color: '#92400E' },
  { id: 'grocery', label: 'Groceries', color: '#2563EB' },
  { id: 'hotel', label: 'Hotels', color: '#BE185D' },
  { id: 'sight', label: 'Museums & sights', color: '#7C3AED' },
  { id: 'childcare', label: 'Childcare centres', color: '#C026D3' },
  { id: 'park', label: 'Parks', color: '#15803D' },
  { id: 'playground', label: 'Playgrounds', color: '#4D7C0F' },
  { id: 'health', label: 'Pharmacy & doctors', color: '#DC2626' },
  { id: 'toilets', label: 'Toilets', color: '#0E7490' },
  { id: 'transport', label: 'Trains & ferries', color: '#1E40AF' },
  { id: 'bar', label: 'Bars', color: '#A16207' },
];

type PlaceRow = [PlaceCategory, string, string, number, number, string, string, string];

export function parsePlaces(data: { places: PlaceRow[] }): Place[] {
  return data.places.map(([category, kind, name, lng, lat, address, phone, website], i) => ({
    id: `place-${i}`, category, kind, name, lng, lat, address, phone, website,
  }));
}

let rawPlacesPromise: Promise<Place[]> | null = null;

/** Shared deduplicated loader for local bundled places.json (used by Places search and Night-Noise scoring). */
export function loadLocalPlaces(): Promise<Place[]> {
  rawPlacesPromise ??= fetch('./data/places.json')
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => parsePlaces(data))
    .catch((err) => {
      rawPlacesPromise = null;
      throw err;
    });
  return rawPlacesPromise;
}

const plain = (t: string) =>
  t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function walkMinutes(metres: number): number {
  return Math.max(1, Math.round(metres / STROLLER_SPEED_MPS / 60));
}

export function filterPlaces(places: PlaceResult[], filter: PlaceFilter): PlaceResult[] {
  const words = plain(filter.query).split(/\s+/).filter(Boolean);
  if (!filter.category && words.length === 0) return [];
  return places
    .filter((p) => {
      if (filter.category && p.category !== filter.category) return false;
      if (filter.kind && p.kind !== filter.kind) return false;
      if (filter.maxMinutes > 0 && (p.walkM === null || walkMinutes(p.walkM) > filter.maxMinutes)) return false;
      if (words.length === 0) return true;
      const label = PLACE_CATEGORIES.find((c) => c.id === p.category)?.label ?? '';
      const text = plain(`${p.name} ${p.kind} ${p.address} ${label}`);
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => (a.walkM ?? Infinity) - (b.walkM ?? Infinity) || a.name.localeCompare(b.name));
}

/** Snapping 1,300 places scans the whole network, so it runs once per network and is then reused. */
const snapCache = new WeakMap<StreetNetwork, Map<string, Snap | null>>();

export function withWalkDistances<T extends { id: string; lng: number; lat: number }>(
  places: T[],
  net: StreetNetwork | null,
  from: Snap | null,
): (T & { walkM: number | null })[] {
  if (!net || !from) return places.map((p) => ({ ...p, walkM: null }));
  let snaps = snapCache.get(net);
  if (!snaps) snapCache.set(net, (snaps = new Map()));
  const dist = walkDistancesFrom(net, from);
  return places.map((p) => {
    let snap = snaps.get(p.id);
    if (snap === undefined) {
      snap = snapToNetwork(net, p.lng, p.lat);
      snaps.set(p.id, snap);
    }
    const walkM = snap ? walkDistanceTo(net, dist, from, snap) : Infinity;
    return { ...p, walkM: Number.isFinite(walkM) ? walkM : null };
  });
}

export function googleMapsUrl(p: { name: string; address: string; lat: number; lng: number; kind?: string }): string {
  const generic = p.kind === 'playground' || p.name === 'Public toilets';
  const query = generic ? `${p.lat},${p.lng}` : `${p.name}, ${p.address || 'Auckland'}, Auckland`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
