import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import apartments from './fixtures/apartments.json';
import type { Apartment, ApartmentEffortSummary } from '../../types';
import { exportComparisonCsv, exportComparisonJson, parseApartmentsCsv } from '../csv';
import { isInAuckland } from '../geocoding';
import { mergeApartments } from '../importMerge';
import { buildNetwork, findPath, routeOnNetwork, snapAddress, snapToNetwork, walkDistancesFrom, walkDistanceTo } from '../network';
import { CAMPUSES, DEFAULT_CAMPUS_ID, initialCampusId } from '../campuses';
import { apartments as privateApartments } from 'virtual:private-data';
import { BUILDINGS, buildingFor } from '../buildings';
import { areaRentFor, rentVerdict } from '../areaRent';
import { childcareNear, parseChildcare } from '../childcare';
import { cleanViewings, compareViewings, EMPTY_VIEWING, mergeViewings, type Viewing } from '../viewings';
import { floodAt, parseFlood, type FloodKind } from '../flood';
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

describe('childcare', () => {
  const centres = parseChildcare(read('childcare.json'));

  it('lists centres by step-free walk, never shorter than the straight line', () => {
    expect(centres.length).toBeGreaterThan(40);
    for (const apt of all) {
      const near = childcareNear(centres, net, apt);
      expect(near.length).toBeGreaterThan(5);
      expect(near.map((c) => c.walkM)).toEqual(near.map((c) => c.walkM).sort((a, b) => a - b));
    }
  });
  it('has sane licence figures', () => {
    for (const c of centres) {
      expect(c.placesUnder2).toBeLessThanOrEqual(c.places);
      expect(c.hours20).toBe(true); // the card says so for every centre
    }
  });
});

describe('area rent', () => {
  it('finds an area for every apartment, inside central Auckland only', () => {
    for (const apt of all) expect(areaRentFor(apt)?.bedrooms, apt.name).toBe(2);
    expect(areaRentFor({ lng: 174.9, lat: -37, layout: '2 Bed' })).toBeNull();
    expect(areaRentFor({ lng: volt.lng, lat: volt.lat, layout: 'Studio' })).toBeNull();
  });
  it('matches the published Hobson Ridge Central figures', () => {
    const r = areaRentFor({ lng: 174.7605, lat: -36.8503, layout: '2 Bed, 1 Bath' })!;
    expect(r).toMatchObject({ area: 'Hobson Ridge Central', median: 480, low: 450, high: 545, bonds: 48 });
    expect([449, 450, 545, 546].map((w) => rentVerdict(w, r))).toEqual(['below', 'typical', 'typical', 'above']);
  });
});

describe('viewings', () => {
  const v = (patch: Partial<Viewing>): Viewing => ({ ...EMPTY_VIEWING, ...patch });

  it('drops damaged data and keeps good fields', () => {
    expect(cleanViewings('x')).toEqual({});
    expect(cleanViewings({ a: { status: 'nope', ratings: { noise: 'good', damp: 7, zzz: 'bad' }, photoIds: ['p', 3], viewingAt: 'soon' }, b: null })).toEqual({
      a: v({ ratings: { noise: 'good' }, photoIds: ['p'] }),
    });
  });
  it('keeps the newer record and every photo when merging devices', () => {
    const mine = { a: v({ notes: 'old', photoIds: ['1'], updatedAt: 1 }), b: v({ notes: 'mine', updatedAt: 9 }) };
    const theirs = { a: v({ notes: 'new', photoIds: ['2'], updatedAt: 5 }), b: v({ notes: 'stale', updatedAt: 2 }), c: v({ status: 'viewed' }) };
    const m = mergeViewings(mine, theirs);
    expect(m.a).toMatchObject({ notes: 'new', photoIds: ['1', '2'] });
    expect(m.b.notes).toBe('mine');
    expect(m.c.status).toBe('viewed');
  });
  it('puts ruled-out apartments last and better ratings first', () => {
    const list = [v({ status: 'out' }), v({ status: 'viewed' }), v({ status: 'viewed', ratings: { sun: 'good' } }), v({ status: 'shortlist' })];
    expect([...list].sort(compareViewings)).toEqual([list[3], list[2], list[1], list[0]]);
  });
});

describe('flood maps', () => {
  // Invented shapes: these test the logic, not real flood areas
  const at = { lng: 174.765, lat: -36.85 };
  const m = 1 / 111_195;
  const box = (fromM: number, toM: number): GeoJSON.Polygon => {
    const [s, n] = [at.lat + fromM * m, at.lat + toM * m];
    return { type: 'Polygon', coordinates: [[[174.76, s], [174.77, s], [174.77, n], [174.76, n], [174.76, s]]] };
  };
  const line = (offM: number): GeoJSON.LineString => ({ type: 'LineString', coordinates: [[174.76, at.lat + offM * m], [174.77, at.lat + offM * m]] });
  const part = (kind: FloodKind, geometry: GeoJSON.Geometry) => ({
    kind, data: { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, properties: {}, geometry }] },
  });
  const check = (...parts: ReturnType<typeof part>[]) => floodAt(at, parseFlood(parts));

  it('tells inside, close and clear apart', () => {
    expect(check(part('plain', box(-10, 10)))).toEqual({ level: 'inside', findings: [{ kind: 'plain', distanceM: 0 }] });
    const near = check(part('prone', box(40, 60)))!;
    expect(near.level).toBe('close');
    expect(near.findings[0].distanceM).toBeCloseTo(40, 0);
    expect(check(part('plain', box(60, 80)))).toEqual({ level: 'clear', findings: [] });
  });
  it('mentions water paths only when very close, and never calls them inside', () => {
    expect(check(part('flow', line(15)))!.level).toBe('close');
    expect(check(part('flow', line(0)))!.level).toBe('close');
    expect(check(part('flow', line(30)))!.level).toBe('clear');
  });
  it('drops the higher-sea finding where the sea already reaches today, but keeps seaRise when only seaRise floods the pin', () => {
    expect(check(part('sea', box(-5, 90)), part('seaRise', box(-15, 90)))!.findings.map((f) => f.kind)).toEqual(['sea']);
    expect(check(part('sea', box(15, 90)), part('seaRise', box(20, 90)))!.findings.map((f) => f.kind)).toEqual(['sea']);
    const coastalRise = check(part('sea', box(20, 90)), part('seaRise', box(-5, 90)))!;
    expect(coastalRise.level).toBe('inside');
    expect(coastalRise.findings.map((f) => f.kind)).toEqual(['seaRise', 'sea']);
  });
  it('gives no answer outside the mapped area', () => {
    expect(floodAt({ lng: 174.9, lat: -36.85 }, parseFlood([part('plain', box(60, 80))]))).toBeNull();
  });
});

describe('listing checks', () => {
  const checked = { ...(apartments[0] as Apartment), listingUrl: 'https://old.test/1', listingCheckedOn: '2026-12-26', listingGone: true };
  it('forgets the check when an import brings a new link, and keeps it otherwise', () => {
    const fresh = mergeApartments([checked], [{ ...checked, listingUrl: 'https://new.test/2', listingCheckedOn: undefined, listingGone: undefined }]).apartments[0];
    expect(fresh.listingCheckedOn).toBeUndefined();
    expect(fresh.listingGone).toBeUndefined();
    const same = mergeApartments([checked], [{ ...checked, listingCheckedOn: undefined, listingGone: undefined }]).apartments[0];
    expect(same.listingCheckedOn).toBe('2026-12-26');
  });
});

describe('campuses', () => {
  it('has a step-free route to every campus from every apartment', () => {
    expect(new Set(CAMPUSES.map((c) => c.id)).size).toBe(CAMPUSES.length);
    for (const c of CAMPUSES) {
      const at = snapAddress(net, c);
      expect(at, c.name).not.toBeNull();
      expect(at!.offsetM, c.name).toBeLessThan(60);
      const missing = all.filter((a) => !routeOnNetwork(net, a, c));
      expect(missing.map((a) => a.name), c.name).toEqual([]);
    }
  }, 120_000);

  it('opens with the campus in the link, then the saved one, then the default', () => {
    const p = (q: string) => new URLSearchParams(q);
    expect(initialCampusId(p('campus=aut-city&dest=myers-park'), 'uoa-city')).toBe('aut-city');
    expect(initialCampusId(p('dest=future-skills-academy'), 'uoa-city')).toBe('future-skills-academy');
    expect(initialCampusId(p('dest=myers-park'), 'uoa-city')).toBe('uoa-city');
    expect(initialCampusId(p('campus=nonsense'), 'gone')).toBe(DEFAULT_CAMPUS_ID);
  });

  it('uses a real campus as the default', () => {
    expect(CAMPUSES.some((c) => c.id === DEFAULT_CAMPUS_ID)).toBe(true);
  });

  it('names the chosen campus in the exported file', () => {
    expect(exportComparisonCsv([], true, 'AUT City').split('\n')[0]).toContain('Walk to AUT City (m)');
  });
});

describe('buildings', () => {
  it('has unique buildings inside the map, each with a step-free route to every campus', () => {
    expect(BUILDINGS).toHaveLength(194);
    expect(new Set(BUILDINGS.map((b) => b.id)).size).toBe(194);
    const near = CAMPUSES.find((c) => c.id === 'uoa-city')!;
    expect(BUILDINGS.filter((b) => !routeOnNetwork(net, b, near)).map((b) => b.address)).toEqual([]);
    // Any one start reaching every campus means all of them do, because the streets are one connected network
    expect(CAMPUSES.filter((c) => !routeOnNetwork(net, BUILDINGS[0], c))).toEqual([]);
  }, 30_000);

  it('finds the building by street number, by number range, and by a close number on the same street', () => {
    const b = (address: string) => BUILDINGS.find((x) => x.address === address)!;
    const at = (x: Apartment, address: string) => buildingFor({ lng: x.lng, lat: x.lat, address })?.address;
    expect(at(b('369 Queen Street'), 'Apt 5, 369 Queen St')).toBe('369 Queen Street');
    expect(at(b('106 Vincent Street'), '104-106 Vincent Street')).toBe('106 Vincent Street');
    expect(at(b('33 Mount Street'), '31 Mount Street')).toBe('33 Mount Street');
  });

  it('does not match another street next door, or the same address far away', () => {
    const b = BUILDINGS.find((x) => x.address === '369 Queen Street')!;
    expect(buildingFor({ lng: b.lng, lat: b.lat, address: '369 Elsewhere Road' })).toBeNull();
    expect(buildingFor({ lng: b.lng + 0.01, lat: b.lat, address: '369 Queen Street' })).toBeNull();
    expect(buildingFor({ lng: b.lng, lat: b.lat, address: 'Dropped pin' })).toBeNull();
  });
});

describe.runIf(privateApartments.length > 0)('your own listings', () => {
  it('all have a step-free route and an area rent', () => {
    const campus = CAMPUSES.find((c) => c.id === DEFAULT_CAMPUS_ID)!;
    const broken = privateApartments.filter((a) => !routeOnNetwork(net, a, campus) || !areaRentFor(a));
    expect(broken.map((a) => a.name)).toEqual([]);
  });
});
