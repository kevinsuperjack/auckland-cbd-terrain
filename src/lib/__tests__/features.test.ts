import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import apartments from '../../data/apartments.json';
import type { Apartment, ApartmentEffortSummary } from '../../types';
import { exportComparisonCsv, exportComparisonJson, parseApartmentsCsv } from '../csv';
import { isInAuckland } from '../geocoding';
import { mergeApartments } from '../importMerge';
import { buildNetwork, findPath, snapAddress, snapToNetwork, walkDistancesFrom, walkDistanceTo } from '../network';
import { lanesNear, parseBikeLanes } from '../bikeLanes';
import { filterPlaces, parsePlaces, walkMinutes, withWalkDistances } from '../places';
import { loadSchools, localSchools, parseSchools, parseZones, schoolLevels, zonePosition } from '../schools';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../public/data/${f}`, import.meta.url), 'utf8'));
const net = buildNetwork(read('street-network.json'));
const places = parsePlaces(read('places.json'));
const all = apartments as Apartment[];
const volt = all[0];

describe('places', () => {
  const measured = withWalkDistances(places, net, snapAddress(net, volt));

  it('sorts by walking distance and respects the walk limit', () => {
    const cafes = filterPlaces(measured, { category: 'cafe', query: '', kind: '', maxMinutes: 5 });
    expect(cafes.length).toBeGreaterThan(0);
    expect(cafes.every((p) => p.category === 'cafe' && walkMinutes(p.walkM!) <= 5)).toBe(true);
    expect(cafes.map((p) => p.walkM)).toEqual(cafes.map((p) => p.walkM).sort((a, b) => a! - b!));
  });

  it('finds words in any order and ignores accents', () => {
    const hit = (query: string) => filterPlaces(measured, { category: null, query, kind: '', maxMinutes: 0 }).length;
    expect(hit('sushi')).toBeGreaterThan(0);
    expect(hit('cafe')).toBe(hit('café'));
    expect(hit('')).toBe(0);
  });

  it('never reports a walk shorter than the shortest path or the straight line', () => {
    const from = snapAddress(net, volt)!;
    const dist = walkDistancesFrom(net, from);
    for (const p of measured.slice(0, 200)) {
      const to = snapToNetwork(net, p.lng, p.lat);
      if (!to || p.walkM === null) continue;
      const straight = Math.hypot((to.lng - from.lng) * 88_970, (to.lat - from.lat) * 111_195);
      expect(p.walkM).toBeGreaterThanOrEqual(straight * 0.995 - 1);
    }
    const near = snapToNetwork(net, measured[0].lng, measured[0].lat)!;
    expect(findPath(net, from, near, 0)).not.toBeNull();
    expect(Number.isFinite(walkDistanceTo(net, dist, from, near))).toBe(true);
  });
});

describe('schools', () => {
  // Invented shapes and names: these test the logic, not real zones
  const square = (w: number, s: number, e: number, n: number) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
  const point = (id: number, name: string, type: string, lng: number, extra = {}) => ({
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [lng, -36.85] },
    properties: { School_Id: id, Org_Name: name, Org_Type: type, Total: 100, Status: 'Open', ...extra },
  });
  const zone = (id: number, ring: number[][], date: number | null = null) => ({
    type: 'Feature' as const,
    geometry: { type: 'Polygon' as const, coordinates: [ring] },
    properties: { School_ID: id, Effective_date: date },
  });
  const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
  const at = { lng: 174.76, lat: -36.85 };

  it('puts schools in the right tabs', () => {
    expect(schoolLevels('Contributing')).toEqual(['primary']);
    expect(schoolLevels('Full Primary')).toEqual(['primary', 'intermediate']);
    expect(schoolLevels('Secondary (Year 9-15)')).toEqual(['secondary']);
    expect(schoolLevels('Secondary (Year 7-15)')).toEqual(['intermediate', 'secondary']);
    expect(schoolLevels('Composite (Year 1-15)')).toEqual(['primary', 'intermediate', 'secondary']);
  });

  it('separates in zone, zone edge, out of zone and no zone', () => {
    const data = {
      schools: parseSchools(fc([
        point(1, 'Out', 'Contributing', 174.761), point(2, 'In', 'Contributing', 174.78),
        point(3, 'Edge', 'Contributing', 174.77), point(4, 'None', 'Contributing', 174.762),
        point(5, 'Gone', 'Contributing', 174.76, { Status: 'Closed' }),
      ])),
      zones: parseZones(fc([
        zone(1, square(174.79, -36.86, 174.8, -36.84)),
        zone(2, square(174.75, -36.86, 174.77, -36.84)),
        zone(3, square(174.7603, -36.86, 174.77, -36.84)),
      ])),
    };
    expect(localSchools(at, data).map((s) => [s.name, s.zone])).toEqual([
      ['In', 'in'], ['Edge', 'edge'], ['Out', 'out'], ['None', 'none'],
    ]);
  });

  it('treats holes as outside and labels zones that start later', () => {
    const ring = square(174.74, -36.87, 174.78, -36.83);
    expect(zonePosition(at.lng, at.lat, [[ring, square(174.75, -36.86, 174.77, -36.84)]]).inside).toBe(false);
    const later = Date.now() + 1e9;
    const schools = parseSchools(fc([point(1, 'A', 'Contributing', 174.76)]));
    expect(localSchools(at, { schools, zones: parseZones(fc([zone(1, ring, later)])) })[0].zoneFrom).toBe(later);
    const both = parseZones(fc([zone(1, ring, later), zone(1, ring)]));
    expect(localSchools(at, { schools, zones: both })[0].zoneFrom).toBeNull();
  });

  afterEach(() => vi.unstubAllGlobals());
  it('fails on an ArcGIS error, sends no apartment details, and can be retried', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return { ok: true, json: async () => ({ error: { code: 400 } }) };
    });
    await expect(loadSchools()).rejects.toThrow();
    await expect(loadSchools()).rejects.toThrow();
    expect(urls).toHaveLength(4);
    expect(urls.join()).not.toMatch(/Queen|174\.76/);
  });
});

describe('imports and exports', () => {
  const effort = { score: 80, grade: 'B', verdict: '' } as ApartmentEffortSummary;
  const full = { ...volt, agentContact: 'AGENT-X', viewingUrl: 'https://view.test/x', listingUrl: 'https://list.test/x' };

  it('keeps agent details out of public exports', () => {
    const numbers = new Proxy(effort, { get: (t, k) => (t as never)[k] ?? 0 });
    for (const out of [exportComparisonCsv, exportComparisonJson]) {
      const text = out([{ apartment: full, effort: numbers }], true);
      expect(text).toContain(volt.name);
      expect(text).not.toMatch(/AGENT-X|view\.test|list\.test/);
    }
  });

  it('reads weekly rents, contacts and only web links', () => {
    const csv = 'Name,Address,Weekly Rent (NZD),Agent & Contact,Listing / Viewing URL\n' +
      'A,1 Queen Street,$650 pw,Sam,https://a.test\nB,2 Queen Street,650 p/w,Sam,javascript:alert(1)\nC,3 Queen Street,650 weekly,,';
    const rows = parseApartmentsCsv(csv);
    expect(rows.map((r) => r.weeklyRentNzd)).toEqual([650, 650, 650]);
    expect(rows.map((r) => r.listingUrl)).toEqual(['https://a.test', undefined, undefined]);
    expect(rows[0].agentContact).toBe('Sam');
  });

  it('updates matches, keeps existing details for blank cells and keeps both same-named units', () => {
    const row = { ...volt, id: 'custom-1', weeklyRentNzd: 999, privateNotes: '', isCustom: true };
    const merged = mergeApartments(all, [row, { ...row, weeklyRentNzd: 888 }]);
    expect([merged.added, merged.updated, merged.firstId]).toEqual([1, 1, volt.id]);
    expect(merged.apartments[0]).toMatchObject({ id: volt.id, weeklyRentNzd: 999, privateNotes: volt.privateNotes });
    expect(new Set(merged.apartments.map((a) => a.id)).size).toBe(all.length + 1);
  });

  it('rejects swapped or distant coordinates', () => {
    expect(all.every((a) => isInAuckland(a.lat, a.lng))).toBe(true);
    expect(isInAuckland(174.76, -36.85)).toBe(false);
    expect(isInAuckland(0, 0)).toBe(false);
    expect(isInAuckland(NaN, 174.76)).toBe(false);
  });
});

describe('bike lanes', () => {
  const { lanes, geojson } = parseBikeLanes(read('bike-lanes.json'));

  it('lists the main lanes with the right kind and drops crossings', () => {
    const kind = (name: string) => lanes.find((l) => l.name === name)?.kind;
    expect(kind('Victoria Street West Cycleway')).toBe('bikes');
    expect(kind('Grafton Gully Cycleway')).toBe('shared');
    expect(kind('Quay Street Cycleway')).toBe('both');
    expect(kind('Takau Street')).toBeUndefined();
    expect(geojson.features.length).toBeGreaterThan(200);
  });

  it('orders by the nearest part of the lane', () => {
    const near = lanesNear(lanes, volt).map((l) => l.distanceM);
    expect(near).toEqual([...near].sort((a, b) => a - b));
    const [lng, lat] = lanes[0].lines[0][0];
    expect(lanesNear(lanes, { lng, lat })[0].distanceM).toBeLessThan(1);
  });
});
