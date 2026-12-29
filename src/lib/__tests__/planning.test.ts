import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import apartments from './fixtures/apartments.json';
import destinations from '../../data/destinations.json';
import type { Apartment, Destination } from '../../types';
import { CAMPUSES } from '../campuses';
import { parseChildcare } from '../childcare';
import { cleanEveryday, EVERYDAY_DEFAULTS, everydayPlanner, joinRoutes, reverseRoute, scoreEveryday } from '../everyday';
import { summarizeApartmentEffort } from '../gradient';
import { buildNetwork, networkToGeoJson, routeOnNetwork } from '../network';
import {
  aucklandDate, aucklandMoment, bookedOn, calendarFile, cleanDay, clock, planDay, toMinutes, type DayStop,
} from '../viewingDay';
import { EMPTY_VIEWING } from '../viewings';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../public/data/${f}`, import.meta.url), 'utf8'));
const net = buildNetwork(read('street-network.json'));
const slopes = networkToGeoJson(net);
const centres = parseChildcare(read('childcare.json'));
const shops = (destinations as Destination[]).filter((d) => d.category === 'supermarket');
const campus = CAMPUSES[0];
const homes = (apartments as Apartment[]).slice(0, 6);

describe('everyday route', () => {
  const plan = everydayPlanner(net, campus, centres, shops, slopes, EVERYDAY_DEFAULTS);

  it('is one loop: home, childcare, campus, childcare, supermarket, home', () => {
    for (const home of homes) {
      const p = plan(home)!;
      expect(p.legs.map((l) => l.from)).toEqual(['Home', p.centre!.name, campus.shortName, p.centre!.name, p.shop!.shortName]);
      expect(p.legs.map((l) => l.to)).toEqual([p.centre!.name, campus.shortName, p.centre!.name, p.shop!.shortName, 'Home']);
      const pts = p.route.points;
      const first = pts[0];
      const last = pts[pts.length - 1];
      expect([last.lng, last.lat]).toEqual([first.lng, first.lat]);
      expect(last.distanceM).toBeCloseTo(p.route.distanceM, 3);
      // A loop climbs as much as it descends
      expect(p.route.outboundAscentM).toBeCloseTo(p.route.outboundDescentM, 3);
      expect(pts.every((x, i) => i === 0 || x.distanceM >= pts[i - 1].distanceM)).toBe(true);
      // Legs meet: no jump between one walk and the next
      for (let i = 1; i < p.legs.length; i++) {
        const a = p.legs[i - 1].route.points;
        expect(Math.abs(a[a.length - 1].lng - p.legs[i].route.points[0].lng)).toBeLessThan(1e-9);
      }
    }
  });

  it('finds a day about as easy as the best centre and shop can give', () => {
    const home = homes[0];
    const auto = plan(home)!;
    const near = centres.filter((c) => Math.hypot((c.lng - home.lng) * 89_000, (c.lat - home.lat) * 111_000) < 700).slice(0, 12);
    const scores = near.flatMap((c) => shops.map((s) =>
      everydayPlanner(net, campus, centres, shops, slopes, { centre: c.id, under2: false, shop: s.id })(home)?.score ?? 0));
    expect(auto.score).toBeGreaterThanOrEqual(Math.max(...scores) - 8);
  });

  it('follows the settings', () => {
    const with_ = (s: Partial<typeof EVERYDAY_DEFAULTS>) => everydayPlanner(net, campus, centres, shops, slopes, { ...EVERYDAY_DEFAULTS, ...s })(homes[0]);
    expect(with_({ under2: true })!.centre!.placesUnder2).toBeGreaterThan(0);
    expect(with_({ centre: 'none' })!.legs).toHaveLength(3);
    expect(with_({ shop: 'none' })!.legs).toHaveLength(4);
    expect(with_({ shop: shops[1].id })!.shop!.id).toBe(shops[1].id);
    expect(with_({ centre: 'ece-gone' })).toBeNull();
    expect(plan({ id: 'x', name: 'Far away', lng: 175.5, lat: -37.5 })).toBeNull();
    expect(cleanEveryday({ centre: 4, under2: 'yes' })).toEqual(EVERYDAY_DEFAULTS);
  });

  it('matches the campus grade when the day is only campus and back', () => {
    const only = everydayPlanner(net, campus, centres, shops, slopes, { centre: 'none', under2: false, shop: 'none' });
    for (const home of homes) {
      const r = routeOnNetwork(net, home, campus)!;
      const campusScore = summarizeApartmentEffort(home, r, [], slopes).score;
      const day = only(home)!;
      // Same points; only the climb differs, as half of both directions instead of the way home
      const climbGap = Math.abs(r.outboundAscentM - r.returnAscentM) / 2;
      const peakGap = Math.max(0, r.peakGradePct - 8);
      expect(Math.abs(day.score - campusScore)).toBeLessThanOrEqual(climbGap * 0.75 + peakGap + 1);
    }
  });

  it('turns and joins routes without losing anything', () => {
    const r = routeOnNetwork(net, homes[0], campus)!;
    const back = reverseRoute(r);
    expect(back.outboundAscentM).toBe(r.outboundDescentM);
    expect(back.points[0].elevationM).toBe(r.points[r.points.length - 1].elevationM);
    const loop = joinRoutes([r, back], 'day');
    expect(loop.distanceM).toBeCloseTo(2 * r.distanceM, 6);
    expect(loop.points).toHaveLength(2 * r.points.length - 1);
    expect(scoreEveryday(loop, 0).score).toBeLessThanOrEqual(100);
  });
});

describe('viewing day', () => {
  // Stops on a line, 10 minutes apart
  const line = (positions: number[], from = 0) => (a: number | null, b: number) => ({
    minutes: Math.abs((a === null ? from : positions[a]) - positions[b]) * 10,
    climbM: 0,
  });
  const open = (id: string): DayStop => ({ id, booked: null });

  it('visits open stops in walking order', () => {
    const plan = planDay([open('c'), open('a'), open('b')], 600, 20, line([3, 1, 2]));
    expect(plan.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(plan[0]).toMatchObject({ arrive: 615, begin: 615, end: 635 });
    expect(plan[1].begin).toBe(650);
  });

  it('keeps booked times and fits the others around them', () => {
    const stops = [{ id: 'booked', booked: 660 }, open('near'), open('far')];
    const plan = planDay(stops, 600, 20, line([1, 0, 4]));
    const booked = plan.find((p) => p.id === 'booked')!;
    expect(booked.begin).toBe(660);
    expect(booked.lateMin).toBe(0);
    expect(plan[0].id).toBe('near');
  });

  it('says how late when bookings cannot both be reached', () => {
    const plan = planDay([{ id: 'a', booked: 600 }, { id: 'b', booked: 610 }], 600, 20, line([0, 2]));
    expect(plan.map((p) => p.id)).toEqual(['a', 'b']);
    expect(plan[1].lateMin).toBe(35);
  });

  it('avoids climbing when walks take the same time', () => {
    const climb = [[0, 30], [0, 0]];
    const plan = planDay([open('low'), open('high')], 600, 20, (a, b) => ({ minutes: a === null ? 0 : 10, climbM: a === null ? 0 : climb[a][b] }));
    expect(plan.map((p) => p.id)).toEqual(['high', 'low']);
  });

  it('handles the largest day quickly, and an empty one', () => {
    const pos = [5, 2, 7, 1, 8, 3, 6, 4];
    const t = performance.now();
    expect(planDay(pos.map((p) => open(String(p))), 600, 20, line(pos)).map((p) => p.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(planDay([], 600, 20, line([]))).toEqual([]);
  });

  it('uses Auckland time in calendars, in summer and winter', () => {
    expect(aucklandMoment('2027-01-20', toMinutes('10:30')).toISOString()).toBe('2027-01-19T21:30:00.000Z');
    expect(aucklandMoment('2027-07-01', toMinutes('09:00')).toISOString()).toBe('2027-06-30T21:00:00.000Z');
    expect(aucklandDate(0, Date.parse('2026-12-29T12:00:00Z'))).toBe('2026-12-30');
    const ics = calendarFile('2027-01-20', [{ name: 'Tower, one; two', address: '1 Example Street', begin: 630, end: 650, booked: false }], new Date(0));
    expect(ics).toContain('DTSTART:20270119T213000Z');
    expect(ics).toContain('not booked yet: Tower\\, one\\; two');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it('reads times and repairs saved settings', () => {
    expect([0, 725, 780].map(clock)).toEqual(['12:00 am', '12:05 pm', '1:00 pm']);
    const v = { a: { ...EMPTY_VIEWING, viewingAt: '2027-01-20T14:30' } };
    expect(bookedOn(v, 'a', '2027-01-20')).toBe(870);
    expect(bookedOn(v, 'a', '2027-01-21')).toBeNull();
    expect(cleanDay({ date: '2001-01-01', start: '99:99', minutes: 900, on: ['x'] }, '2099-01-01')).toEqual({
      date: '2099-01-01', start: '10:00', from: 'first', minutes: 20, on: null, off: [],
    });
  });
});
