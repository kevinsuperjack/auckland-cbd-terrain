import buildingData from '../data/buildings.json';
import type { Apartment } from '../types/index.ts';

type BuildingRow = {
  id: string;
  name: string;
  address: string;
  units: number;
  lat: number;
  lng: number;
  otherAddresses?: string;
  likely?: boolean;
  shortStay?: boolean;
};

/** Buildings use the apartment shape, so routes, scores, schools, childcare and floods work for them unchanged. */
export const BUILDINGS: Apartment[] = (buildingData.buildings as BuildingRow[]).map((b) => ({
  id: b.id,
  name: b.name || b.address,
  address: b.address,
  lat: b.lat,
  lng: b.lng,
  layout: `About ${b.units} units`,
  weeklyRentNzd: 0,
  weeklyRangeNzd: '',
  monthlyRentNzd: 0,
  monthlyRentPhp: 0,
  moveInCashNzd: 0,
  guardrailStatus: 'UNKNOWN',
  applicationStatus: '',
  featuresNotes: '',
  activeUnitRef: '',
  privateNotes: '',
  portalLabel: '',
  building: {
    units: b.units,
    otherAddresses: b.otherAddresses ?? '',
    likely: b.likely ?? false,
    shortStay: b.shortStay ?? false,
  },
}));

const BUILDING_IDS = new Set(BUILDINGS.map((b) => b.id));
export const isBuildingId = (id: string): boolean => BUILDING_IDS.has(id);

const STREET: Record<string, string> = { st: 'street', rd: 'road', ave: 'avenue', ln: 'lane', pl: 'place' };

type StreetNumber = { from: number; to: number; street: string };

/** "145-147 Nelson St / 27 Union Street, CBD" -> numbers 145 to 147 on Nelson Street, and 27 on Union Street */
function streetNumbers(address: string): StreetNumber[] {
  return address.split(/[/;,&]/).flatMap((part) => {
    const m = /(\d+)[a-z]?(?:\s*[-–]\s*(\d+)[a-z]?)?\s+([a-z' -]+)/i.exec(part);
    if (!m) return [];
    const street = m[3].trim().toLowerCase().replace(/\b(st|rd|ave|ln|pl)$/, (t) => STREET[t]);
    return [{ from: Number(m[1]), to: Number(m[2] ?? m[1]), street }];
  });
}

const metres = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) =>
  Math.hypot((a.lng - b.lng) * 88_970, (a.lat - b.lat) * 111_195);

const BUILDING_NUMBERS = BUILDINGS.map((b) => ({
  building: b,
  at: streetNumbers(`${b.address}; ${b.building!.otherAddresses}`),
}));

/**
 * The building a listing is in: the same street number, or the closest building on the same street within
 * 25 m, because one site can use several numbers.
 */
export function buildingFor(place: { address: string; lng: number; lat: number }): Apartment | null {
  const wanted = streetNumbers(place.address);
  let best: Apartment | null = null;
  let bestD = Infinity;
  for (const { building, at } of BUILDING_NUMBERS) {
    const sameStreet = wanted.flatMap((w) => at.filter((b) => b.street === w.street).map((b) => ({ w, b })));
    if (sameStreet.length === 0) continue;
    const sameNumber = sameStreet.some(({ w, b }) => w.from <= b.to && b.from <= w.to);
    const d = metres(place, building);
    if (d > (sameNumber ? 120 : 25)) continue;
    const rank = d + (sameNumber ? 0 : 1000);
    if (rank < bestD) {
      bestD = rank;
      best = building;
    }
  }
  return best;
}
