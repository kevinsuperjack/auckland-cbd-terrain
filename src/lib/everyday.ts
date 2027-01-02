import type { Destination, EffortGrade, RouteProfile, StreetSlopeGeoJSON } from '../types';
import type { Childcare } from './childcare';
import { computeImmediateStreetStats, computeStrollerEffortScore, getDirectionalProfile } from './gradient';
import { cachedDistancesFrom, routeOnNetwork, snapAddress, walkDistanceTo, type Snap, type StreetNetwork } from './network';

/**
 * The walks of an ordinary day as one loop: home, childcare, campus, childcare, supermarket, home.
 * Drop-off and pick-up are both counted, because a centre on the wrong side of a hill is climbed twice.
 */
export interface EverydaySettings {
  /** 'auto' = the centre that makes the easiest day, 'none' = no childcare, otherwise a centre id */
  centre: string;
  /** Only look at centres licensed for children under 2 */
  under2: boolean;
  /** 'auto' = the supermarket that makes the easiest day, 'none', otherwise a destination id */
  shop: string;
}
export const EVERYDAY_DEFAULTS: EverydaySettings = { centre: 'auto', under2: false, shop: 'auto' };

export interface Stop {
  name: string;
  lng: number;
  lat: number;
}
export interface Leg {
  from: string;
  to: string;
  route: RouteProfile;
}
export interface EverydayPlan {
  score: number;
  grade: EffortGrade;
  legs: Leg[];
  /** Numbered on the map, home not included; childcare is one stop although it is visited twice */
  stops: Stop[];
  /** Every leg joined, so the map, chart and 3D walk treat the day as one route */
  route: RouteProfile;
  centre: Childcare | null;
  shop: Destination | null;
}

const KEY = 'terrain-everyday-v1';
export function cleanEveryday(raw: unknown): EverydaySettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === 'string' && x ? x : 'auto');
  return { centre: text(v.centre), under2: v.under2 === true, shop: text(v.shop) };
}
export function readEveryday(): EverydaySettings {
  try {
    return cleanEveryday(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return EVERYDAY_DEFAULTS;
  }
}
export function saveEveryday(s: EverydaySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the choice lasts until reload
  }
}

/** The same walk the other way round. */
export function reverseRoute(r: RouteProfile): RouteProfile {
  return {
    ...r,
    apartmentId: r.destinationId,
    destinationId: r.apartmentId,
    coordinates: [...r.coordinates].reverse(),
    points: getDirectionalProfile(r, 'return').points,
    outboundAscentM: r.returnAscentM,
    outboundDescentM: r.returnDescentM,
    returnAscentM: r.outboundAscentM,
    returnDescentM: r.outboundDescentM,
  };
}

/** Several walks in a row as one route. */
export function joinRoutes(routes: RouteProfile[], id: string): RouteProfile {
  if (routes.length === 0) {
    return {
      apartmentId: '',
      destinationId: id,
      distanceM: 0,
      durationSec: 0,
      coordinates: [],
      points: [],
      outboundAscentM: 0,
      outboundDescentM: 0,
      returnAscentM: 0,
      returnDescentM: 0,
      peakGradePct: 0,
      steepDistance6PctM: 0,
      steepDistance10PctM: 0,
      source: 'step-free',
    };
  }
  const sum = (f: (r: RouteProfile) => number) => routes.reduce((n, r) => n + f(r), 0);
  const points: RouteProfile['points'] = [];
  const coordinates: [number, number][] = [];
  let walked = 0;
  for (const r of routes) {
    for (const p of points.length > 0 ? r.points.slice(1) : r.points) points.push({ ...p, distanceM: walked + p.distanceM });
    for (const c of coordinates.length > 0 ? r.coordinates.slice(1) : r.coordinates) coordinates.push(c);
    walked += r.distanceM;
  }
  return {
    apartmentId: routes[0].apartmentId,
    destinationId: id,
    distanceM: walked,
    durationSec: sum((r) => r.durationSec),
    coordinates,
    points,
    outboundAscentM: sum((r) => r.outboundAscentM),
    outboundDescentM: sum((r) => r.outboundDescentM),
    returnAscentM: sum((r) => r.returnAscentM),
    returnDescentM: sum((r) => r.returnDescentM),
    peakGradePct: Math.max(0, ...routes.map((r) => r.peakGradePct)),
    steepDistance6PctM: sum((r) => r.steepDistance6PctM),
    steepDistance10PctM: sum((r) => r.steepDistance10PctM),
    source: 'step-free',
  };
}

/**
 * Same points as the campus grade. That grade counts one direction of a there-and-back walk, so the climb and
 * the steep metres of the whole loop are halved to stay on the same scale.
 */
export function scoreEveryday(loop: RouteProfile, nearbyP90Pct: number) {
  const { score, grade } = computeStrollerEffortScore({
    immediate150mMaxPct: 0,
    immediate150mP90Pct: nearbyP90Pct,
    returnHomeAscentM: loop.outboundAscentM / 2,
    returnHomePeakPct: Math.max(0, ...loop.points.map((p) => p.gradePct)),
    steepDistanceOver6PctM: loop.steepDistance6PctM / 2,
    steepDistanceOver10PctM: loop.steepDistance10PctM / 2,
  });
  return { score, grade };
}

/** When days are compared, a metre of climbing counts as this many metres of walking */
const CLIMB_AS_M = 15;
/** Days that get full routes and a score; the best score wins */
const SHORTLIST = 6;

type Home = { id: string; name: string; lng: number; lat: number; address?: string };

/**
 * Prepares everything that does not depend on the home, so each apartment only costs its own walks.
 * The returned function gives null when the day can't be walked without steps on mapped streets.
 */
export function everydayPlanner(
  net: StreetNetwork,
  campus: Destination,
  centres: Childcare[],
  shops: Destination[],
  slopes: StreetSlopeGeoJSON,
  settings: EverydaySettings,
): (home: Home) => EverydayPlan | null {
  const centreOptions =
    settings.centre === 'none'
      ? []
      : settings.centre === 'auto'
        ? centres.filter((c) => !settings.under2 || c.placesUnder2 > 0)
        : centres.filter((c) => c.id === settings.centre);
  const shopOptions =
    settings.shop === 'none' ? [] : settings.shop === 'auto' ? shops : shops.filter((s) => s.id === settings.shop);
  const wantsCentre = settings.centre !== 'none';
  const wantsShop = settings.shop !== 'none';
  if ((wantsCentre && centreOptions.length === 0) || (wantsShop && shopOptions.length === 0)) return () => null;

  const allStops = [...centreOptions, ...shopOptions, campus];
  const snaps = new Map<string, Snap | null>(allStops.map((t) => [t.id, snapAddress(net, t)]));
  const distTables = new Map<string, Float64Array>();
  for (const t of allStops) {
    const s = snaps.get(t.id);
    if (s) distTables.set(t.id, cachedDistancesFrom(net, s));
  }
  const distanceBetweenSnaps = (targetId: string, otherSnap: Snap | null): number => {
    const tSnap = snaps.get(targetId);
    const table = distTables.get(targetId);
    if (!tSnap || !table || !otherSnap) return Infinity;
    const d = walkDistanceTo(net, table, tSnap, otherSnap);
    return Number.isFinite(d) ? d + tSnap.offsetM + otherSnap.offsetM : Infinity;
  };
  const heights = new Map(allStops.map((t) => [t.id, snaps.get(t.id)?.elevationM ?? 0]));
  const height = (id: string) => heights.get(id)!;

  // The same home gives the same object, so an open route is not redrawn for nothing
  const known = new Map<string, EverydayPlan | null>();
  const shared = new Map<string, RouteProfile | null>();
  const between = (a: Childcare | Destination, b: Childcare | Destination) => {
    const key = `${a.id}>${b.id}`;
    if (!shared.has(key)) shared.set(key, routeOnNetwork(net, a, b));
    return shared.get(key)!;
  };

  const work = (home: Home): EverydayPlan | null => {
    const homeSnap = snapAddress(net, home);
    if (!homeSnap) return null;
    const homeHeight = homeSnap.elevationM;
    const options: { cost: number; centre: Childcare | null; shop: Destination | null }[] = [];
    // Distance plus the climb between the ends of each walk: enough to rule out most combinations quickly
    const cost = (walks: [metres: number, from: number, to: number][]) =>
      walks.reduce((n, [m, from, to]) => n + m + Math.max(0, to - from) * CLIMB_AS_M, 0);
    for (const centre of wantsCentre ? centreOptions : [null]) {
      const last = centre?.id ?? campus.id;
      const lastSnap = snaps.get(last) ?? null;
      const h = height(last);
      const morning: [number, number, number][] = centre
        ? [
            [distanceBetweenSnaps(centre.id, homeSnap), homeHeight, h],
            [distanceBetweenSnaps(campus.id, lastSnap), h, height(campus.id)],
            [distanceBetweenSnaps(campus.id, lastSnap), height(campus.id), h],
          ]
        : [[distanceBetweenSnaps(campus.id, homeSnap), homeHeight, h]];
      if (!wantsShop) options.push({ cost: cost([...morning, [distanceBetweenSnaps(last, homeSnap), h, homeHeight]]), centre, shop: null });
      shopOptions.forEach((shop) => {
        const s = height(shop.id);
        options.push({
          cost: cost([
            ...morning,
            [distanceBetweenSnaps(shop.id, lastSnap), h, s],
            [distanceBetweenSnaps(shop.id, homeSnap), s, homeHeight],
          ]),
          centre,
          shop,
        });
      });
    }
    const candidates = options.filter((x) => x.cost < Infinity).sort((x, y) => x.cost - y.cost).slice(0, SHORTLIST);
    if (candidates.length === 0) return null;
    const nearbyP90Pct = computeImmediateStreetStats(home.lng, home.lat, slopes, 150).p90Pct;
    const own = new Map<string, RouteProfile | null>();
    const out = (to: Childcare | Destination) => {
      if (!own.has(to.id)) own.set(to.id, routeOnNetwork(net, home, to));
      return own.get(to.id)!;
    };
    let best: EverydayPlan | null = null;
    for (const o of candidates) {
      const plan = build(o.centre, o.shop, out, nearbyP90Pct);
      if (plan && (!best || plan.score > best.score)) best = plan;
    }
    return best;
  };

  const build = (
    centre: Childcare | null,
    shop: Destination | null,
    out: (to: Childcare | Destination) => RouteProfile | null,
    nearbyP90Pct: number,
  ): EverydayPlan | null => {
    const legs: { from: string; to: string; route: RouteProfile | null }[] = [];
    const add = (from: string, to: string, route: RouteProfile | null) => legs.push({ from, to, route });
    const back = (r: RouteProfile | null) => r && reverseRoute(r);
    if (centre) {
      const onward = between(centre, campus);
      add('Home', centre.name, out(centre));
      add(centre.name, campus.shortName, onward);
      add(campus.shortName, centre.name, back(onward));
      if (!shop) add(centre.name, 'Home', back(out(centre)));
    } else {
      add('Home', campus.shortName, out(campus));
      if (!shop) add(campus.shortName, 'Home', back(out(campus)));
    }
    if (shop) {
      add(centre?.name ?? campus.shortName, shop.shortName, between(centre ?? campus, shop));
      add(shop.shortName, 'Home', back(out(shop)));
    }
    if (legs.some((l) => !l.route)) return null;

    const done = legs as Leg[];
    const route = joinRoutes(done.map((l) => l.route), 'everyday');
    const stop = (s: Childcare | Destination): Stop => ({ name: 'shortName' in s ? s.shortName : s.name, lng: s.lng, lat: s.lat });
    return {
      ...scoreEveryday(route, nearbyP90Pct),
      legs: done,
      stops: [...(centre ? [stop(centre)] : []), stop(campus), ...(shop ? [stop(shop)] : [])],
      route,
      centre,
      shop,
    };
  };
  return (home) => {
    const key = `${home.id}@${home.lng},${home.lat}`;
    if (!known.has(key)) known.set(key, work(home));
    return known.get(key)!;
  };
}
