import areaRents from '../data/area-rents.json';

/** Quarter start as YYYY-MM, new bonds, median, lower quartile, upper quartile */
type RentRow = [string, number, number, number, number];
type Area = { code: string; name: string; rents: Record<string, RentRow>; rings: [number, number][][] };
const AREAS = areaRents.areas as unknown as Area[];

export interface AreaRent {
  area: string;
  bedrooms: number;
  period: string;
  bonds: number;
  median: number;
  low: number;
  high: number;
  /** Fewer than 12 new rentals: one unusual rent can move the figures a lot */
  small: boolean;
}

export type RentVerdict = 'below' | 'typical' | 'above';

export function inRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > lat !== by > lat && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export function quarterLabel(start: string): string {
  const [year, month] = start.split('-').map(Number);
  const startDate = new Date(year, month - 1, 1);
  const endDate = new Date(year, month + 1, 1);
  const fmt = (d: Date, withYear: boolean) =>
    d.toLocaleDateString('en-NZ', withYear ? { month: 'short', year: 'numeric' } : { month: 'short' });
  const sameYear = startDate.getFullYear() === endDate.getFullYear();
  return `${fmt(startDate, !sameYear)} to ${fmt(endDate, true)}`;
}

/** What other apartments with as many bedrooms rent for in the same small area. */
export function areaRentFor(apt: { lng: number; lat: number; layout: string }): AreaRent | null {
  const bedrooms = Number(/(\d+)\s*bed/i.exec(apt.layout)?.[1]);
  const area = AREAS.find((a) => a.rings.some((r) => inRing(apt.lng, apt.lat, r)));
  const row = area?.rents[String(bedrooms)];
  if (!area || !row) return null;
  const [quarter, bonds, median, low, high] = row;
  return { area: area.name, bedrooms, period: quarterLabel(quarter), bonds, median, low, high, small: bonds < 12 };
}

/** Rents for each apartment size in the small area around a place. */
export function areaRentsAt(place: { lng: number; lat: number }): AreaRent[] {
  return [1, 2, 3].flatMap((beds) => areaRentFor({ ...place, layout: `${beds} Bed` }) ?? []);
}

export function rentVerdict(weekly: number, rent: AreaRent): RentVerdict {
  return weekly < rent.low ? 'below' : weekly > rent.high ? 'above' : 'typical';
}
