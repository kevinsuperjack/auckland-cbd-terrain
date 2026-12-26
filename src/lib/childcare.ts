import { snapAddress, type StreetNetwork } from './network';
import { withWalkDistances, type Place } from './places';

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

/** Centres that can be reached without steps, nearest first. */
export function childcareNear(
  all: Childcare[],
  net: StreetNetwork | null,
  from: { lng: number; lat: number; address?: string },
): ChildcareNear[] {
  if (!net) return [];
  return withWalkDistances(all, net, snapAddress(net, from))
    .filter((c): c is ChildcareNear => c.walkM !== null)
    .sort((a, b) => a.walkM - b.walkM);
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
