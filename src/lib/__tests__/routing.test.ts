import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Apartment, CachedRoutesMap, Destination, RouteProfile } from '../../types';
import { haversineDistanceM } from '../gradient';
import { getRouteProfile, resampleLineString } from '../routing';

function makeApartment(overrides: Partial<Apartment> = {}): Apartment {
  return {
    id: 'volt-apartments',
    name: 'Volt Apartments',
    address: '430 Queen Street',
    lat: -36.8556,
    lng: 174.7634,
    layout: '1 Bed',
    weeklyRentNzd: 505,
    weeklyRangeNzd: '$505',
    monthlyRentNzd: 2188,
    monthlyRentPhp: 75400,
    moveInCashNzd: 2525,
    guardrailStatus: 'PASS',
    applicationStatus: 'Shortlisted',
    featuresNotes: 'Near campus',
    activeUnitRef: 'REF',
    privateNotes: '',
    portalLabel: 'TradeMe',
    ...overrides,
  };
}

function makeDestination(overrides: Partial<Destination> = {}): Destination {
  return {
    id: 'future-skills-academy',
    name: 'Future Skills Academy',
    shortName: '350 Queen St',
    address: '350 Queen Street',
    category: 'campus',
    lat: -36.8524,
    lng: 174.7642,
    isPrimary: true,
    ...overrides,
  };
}

describe('routing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('resampleLineString', () => {
    it('preserves exact start & end points, skips <3m clustered vertices, and subdivides long segments to <= stepM', () => {
      const start: [number, number] = [174.764, -36.855];
      const clustered: [number, number] = [174.764, -36.854995]; // ~0.55m from start
      const end: [number, number] = [174.764, -36.8541]; // ~100m north of start

      const resampled = resampleLineString([start, clustered, end], 22, 3);

      expect(resampled[0]).toEqual(start);
      expect(resampled[resampled.length - 1]).toEqual(end);
      // Clustered point should not remain as a tiny <3m segment
      expect(resampled).not.toContainEqual(clustered);

      for (let i = 1; i < resampled.length; i++) {
        const segDist = haversineDistanceM(
          resampled[i - 1][0],
          resampled[i - 1][1],
          resampled[i][0],
          resampled[i][1]
        );
        expect(segDist).toBeGreaterThanOrEqual(3 - 1e-6);
        expect(segDist).toBeLessThanOrEqual(22 + 0.5);
      }
    });
  });

  describe('getRouteProfile', () => {
    it('returns cached route immediately without network calls for non-custom apartments & destinations', async () => {
      const apt = makeApartment({ id: 'volt-apartments', isCustom: false });
      const dest = makeDestination({ id: 'future-skills-academy', category: 'campus' });
      const cachedProfile: RouteProfile = {
        apartmentId: apt.id,
        destinationId: dest.id,
        distanceM: 360,
        durationSec: 270,
        coordinates: [
          [apt.lng, apt.lat],
          [dest.lng, dest.lat],
        ],
        points: [
          {
            distanceM: 0,
            elevationM: 20,
            lng: apt.lng,
            lat: apt.lat,
            gradePct: 0,
            slopePct: 0,
            band: 'flat',
          },
          {
            distanceM: 360,
            elevationM: 22,
            lng: dest.lng,
            lat: dest.lat,
            gradePct: 0.56,
            slopePct: 0.56,
            band: 'flat',
          },
        ],
        outboundAscentM: 2,
        outboundDescentM: 0,
        returnAscentM: 0,
        returnDescentM: 2,
        peakGradePct: 0.56,
        steepDistance6PctM: 0,
        steepDistance10PctM: 0,
        source: 'cached',
      };

      const cachedRoutes: CachedRoutesMap = {
        'volt-apartments::future-skills-academy': cachedProfile,
      };

      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const route = await getRouteProfile(apt, dest, cachedRoutes);
      expect(route).toEqual(cachedProfile);
      expect(route.source).toBe('cached');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('falls back to fallback-straight when OSRM returns HTTP 429', async () => {
      const apt = makeApartment({
        id: 'custom-429',
        isCustom: true,
        lng: 174.7611,
        lat: -36.8511,
      });
      const dest = makeDestination({
        id: 'custom-dest-429',
        category: 'custom',
        lng: 174.7651,
        lat: -36.8521,
      });

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('routing.openstreetmap.de')) {
          return new Response('Too Many Requests', { status: 429 });
        }
        if (url.includes('open-meteo.com')) {
          return new Response(JSON.stringify({ elevation: Array(30).fill(15) }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const route = await getRouteProfile(apt, dest, {});
      expect(route.source).toBe('fallback-straight');
      expect(route.apartmentId).toBe(apt.id);
      expect(route.destinationId).toBe(dest.id);
      expect(route.distanceM).toBeGreaterThan(300);
      expect(route.points.length).toBeGreaterThan(2);
    });

    it('returns osrm-live route profile when OSRM succeeds for uncached/custom pair', async () => {
      const apt = makeApartment({
        id: 'custom-live',
        isCustom: true,
        lng: 174.7605,
        lat: -36.8505,
      });
      const dest = makeDestination({
        id: 'custom-dest-live',
        category: 'custom',
        lng: 174.7635,
        lat: -36.8515,
      });

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('routing.openstreetmap.de')) {
          return new Response(
            JSON.stringify({
              code: 'Ok',
              routes: [
                {
                  distance: 310,
                  duration: 240,
                  geometry: {
                    type: 'LineString',
                    coordinates: [
                      [apt.lng, apt.lat],
                      [174.762, -36.851],
                      [dest.lng, dest.lat],
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('open-meteo.com')) {
          const parsedUrl = new URL(url);
          const lats = (parsedUrl.searchParams.get('latitude') || '').split(',').filter(Boolean);
          return new Response(JSON.stringify({ elevation: lats.map((_, idx) => 10 + idx) }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const route = await getRouteProfile(apt, dest, {});
      expect(route.source).toBe('osrm-live');
      expect(route.apartmentId).toBe(apt.id);
      expect(route.destinationId).toBe(dest.id);
      expect(route.distanceM).toBeGreaterThan(250);
      expect(route.points.length).toBeGreaterThan(2);
    });

    it('falls back to fallback-straight when OSRM fetch rejects', async () => {
      const apt = makeApartment({
        id: 'custom-reject',
        isCustom: true,
        lng: 174.7622,
        lat: -36.8532,
      });
      const dest = makeDestination({
        id: 'future-skills-academy',
        category: 'campus',
        lng: 174.7642,
        lat: -36.8524,
      });

      const fetchMock = vi.fn().mockRejectedValue(new Error('Connection refused'));
      vi.stubGlobal('fetch', fetchMock);

      const route = await getRouteProfile(apt, dest, {});
      expect(route.source).toBe('fallback-straight');
      expect(route.distanceM).toBeGreaterThan(150);
      expect(route.points.length).toBeGreaterThan(1);
    });
  });
});
