import { cachedDistancesFrom, snapAddress, walkDistanceTo, type Snap, type StreetNetwork } from './network';
import type { Place } from './places';

type ChildcareRow = [number, string, string, string, string, string, number, number, number, number, number | null, number | null, boolean];

export interface Childcare {
  id: string;
  name: string;
  kind: string;
  address: string;
  phone: string;
  lng: number;
  lat: number;
  places: number;
  placesUnder2: number;
  /** Children enrolled at the last yearly count; null for centres that opened since */
  childrenUnder2: number | null;
  children: number | null;
  hours20: boolean;
}

export type ChildcareNear = Childcare & { walkM: number };

export function parseChildcare(data: { services: ChildcareRow[] }): Childcare[] {
  return data.services.map(
    ([id, name, kind, street, suburb, phone, lng, lat, places, placesUnder2, childrenUnder2, children, hours20]) => ({
      id: `ece-${id}`, name, kind, address: `${street}, ${suburb}`, phone, lng, lat,
      places, placesUnder2, childrenUnder2, children, hours20,
    }),
  );
}

let pending: Promise<Childcare[]> | null = null;
export function loadChildcare(): Promise<Childcare[]> {
  pending ??= fetch('./data/childcare.json')
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(parseChildcare)
    .catch((err) => {
      pending = null; // allow another try
      throw err;
    });
  return pending;
}

const centreSnapCache = new WeakMap<StreetNetwork, Map<string, Snap | null>>();

function getCentreSnap(net: StreetNetwork, c: Childcare): Snap | null {
  let byId = centreSnapCache.get(net);
  if (!byId) {
    byId = new Map();
    centreSnapCache.set(net, byId);
  }
  const key = `${c.id}@${c.lng},${c.lat}`;
  if (!byId.has(key)) {
    byId.set(key, snapAddress(net, c));
  }
  return byId.get(key) ?? null;
}

/** Centres that can be reached without steps, nearest first. Uses reverse-Dijkstra cached per centre. */
export function childcareNear(
  all: Childcare[],
  net: StreetNetwork | null,
  from: { lng: number; lat: number; address?: string },
): ChildcareNear[] {
  if (!net) return [];
  const homeSnap = snapAddress(net, from);
  if (!homeSnap) return [];
  const out: ChildcareNear[] = [];
  for (const c of all) {
    const cSnap = getCentreSnap(net, c);
    if (!cSnap) continue;
    const dist = walkDistanceTo(net, cachedDistancesFrom(net, cSnap), cSnap, homeSnap);
    if (Number.isFinite(dist)) {
      out.push({ ...c, walkM: dist + homeSnap.offsetM + cSnap.offsetM });
    }
  }
  return out.sort((a, b) => a.walkM - b.walkM);
}

export function licenceText(c: Childcare): string {
  return `Licensed for ${c.places} children, ${c.placesUnder2 > 0 ? `up to ${c.placesUnder2} under 2` : 'none under 2'}`;
}

/** Lets the map search, dots and place card show childcare like any other place. */
export function childcareAsPlace(c: Childcare): Place {
  return {
    id: c.id, category: 'childcare', kind: c.kind, name: c.name, lng: c.lng, lat: c.lat,
    address: c.address, phone: c.phone, website: '', details: licenceText(c),
  };
}
