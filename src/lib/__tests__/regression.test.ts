import { afterEach, describe, expect, it, vi } from 'vitest';
import apartmentsData from '../../data/apartments.json';
import destinationsData from '../../data/destinations.json';
import { readFileSync } from 'node:fs';
import type {
  Apartment,
  CachedRoutesMap,
  Destination,
  StreetSlopeGeoJSON,
} from '../../types';
import {
  exportComparisonCsv,
  exportComparisonJson,
  parseApartmentsCsv,
  parseApartmentsJson,
} from '../csv';
import {
  buildRoutePoints,
  computeSupermarketDistances,
  getDirectionalProfile,
  haversineDistanceM,
  summarizeApartmentEffort,
} from '../gradient';
import { buildNetwork, routeOnNetwork, type StreetNetworkData } from '../network';
import {
  clearRoutingCache,
  getRouteProfile,
  resampleLineString,
} from '../routing';
import {
  bilinearInterpolateElevation,
  lngLatToTilePixel,
  sampleElevations,
} from '../terrarium';

const APARTMENTS = apartmentsData as Apartment[];
const DESTINATIONS = destinationsData as Destination[];
const NETWORK = buildNetwork(
  JSON.parse(readFileSync('public/data/street-network.json', 'utf8')) as StreetNetworkData,
);
const CACHED_ROUTES: CachedRoutesMap = Object.fromEntries(
  APARTMENTS.flatMap((a) =>
    DESTINATIONS.map((d) => [`${a.id}::${d.id}`, routeOnNetwork(NETWORK, a, d)!]),
  ),
);
const EMPTY_SLOPES: StreetSlopeGeoJSON = { type: 'FeatureCollection', features: [] };

describe('gate 2 regression & edge-case checks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearRoutingCache();
  });

  describe('real dataset integrity & scoring contracts', () => {
    it('contains all 10 apartments, 8 destinations, and all 80 step-free routes with mirrored return metrics', () => {
      expect(APARTMENTS.length).toBeGreaterThanOrEqual(10);
      expect(DESTINATIONS).toHaveLength(8);

      for (const apt of APARTMENTS) {
        expect(Number.isFinite(apt.lat)).toBe(true);
        expect(Number.isFinite(apt.lng)).toBe(true);
        expect(apt.lat).toBeLessThan(-36.8);
        expect(apt.lng).toBeGreaterThan(174.7);

        for (const dest of DESTINATIONS) {
          const key = `${apt.id}::${dest.id}`;
          const route = CACHED_ROUTES[key];
          expect(route, `Missing cached route ${key}`).toBeDefined();
          expect(route.source).toBe('step-free');
          expect(route.points.length).toBeGreaterThanOrEqual(2);

          const out = getDirectionalProfile(route, 'outbound');
          const ret = getDirectionalProfile(route, 'return');
          expect(out.ascentM).toBeCloseTo(ret.descentM, 5);
          expect(out.descentM).toBeCloseTo(ret.ascentM, 5);
          expect(ret.points[0].distanceM).toBe(0);
          expect(ret.points[ret.points.length - 1].distanceM).toBeCloseTo(route.distanceM, 0);

          if (route.distanceM >= 3) {
            for (let i = 1; i < route.points.length; i++) {
              const segDist = route.points[i].distanceM - route.points[i - 1].distanceM;
              expect(
                segDist,
                `Sub-3m segment in ${key} at point ${i}: ${segDist}m`,
              ).toBeGreaterThanOrEqual(3 - 1e-6);
            }
          }
        }
      }
    });

    it('produces valid scores, grades, verdicts, and realistic Auckland CBD ordering for all 10 real apartments', () => {
      const campus = DESTINATIONS.find((d) => d.id === 'future-skills-academy');
      expect(campus).toBeDefined();

      const scoresById: Record<string, number> = {};
      for (const apt of APARTMENTS) {
        const campusRoute = CACHED_ROUTES[`${apt.id}::${campus!.id}`];
        const superDists = computeSupermarketDistances(apt, DESTINATIONS);
        const summary = summarizeApartmentEffort(apt, campusRoute, superDists, EMPTY_SLOPES);

        expect(summary.score).toBeGreaterThanOrEqual(0);
        expect(summary.score).toBeLessThanOrEqual(100);
        expect(['A', 'B', 'C', 'D', 'F']).toContain(summary.grade);
        expect(summary.verdict.length).toBeGreaterThan(10);
        expect(summary.nearestSupermarketId).toBeTruthy();
        expect(summary.nearestSupermarketDistanceM).toBeGreaterThan(0);

        scoresById[apt.id] = summary.score;
      }

      // Queen St / Airedale / Vogel Lane corridors should outscore steep ridge apartments
      expect(scoresById['17-vogel-lane']).toBeGreaterThan(scoresById['mount-st-apartments']);
      expect(scoresById['airedale-suites']).toBeGreaterThan(scoresById['mount-st-apartments']);
      expect(scoresById['volt-apartments']).toBeGreaterThan(scoresById['tetra-house']);
      expect(scoresById['volt-apartments']).toBeGreaterThan(scoresById['sugartree-altro']);
    });
  });

  describe('csv/json adversarial parsing & publicMode redaction', () => {
    it('handles UTF-8 BOM, CRLF, escaped quotes, embedded newlines, empty rows, and zero/negative rent', () => {
      const adversarialCsv =
        '\uFEFFName,Address,Weekly Rent,Notes\r\n' +
        '"Alpha ""Suite""\nTower","10 Queen St, CBD","$675/wk","Line1\r\nLine2"\r\n' +
        ',,,\r\n' +
        '"Zero Rent","20 Shortland St",0,\r\n' +
        '"Negative Rent","30 Albert St",-500,\r\n' +
        '"Over Cap","40 Symonds St","$675.01","Boundary"\r\n';

      const parsed = parseApartmentsCsv(adversarialCsv);
      expect(parsed).toHaveLength(4);

      expect(parsed[0].name).toBe('Alpha "Suite"\nTower');
      expect(parsed[0].address).toBe('10 Queen St, CBD');
      expect(parsed[0].weeklyRentNzd).toBe(675);
      expect(parsed[0].guardrailStatus).toBe('PASS');
      expect(parsed[0].featuresNotes).toBe('Line1\r\nLine2');

      expect(parsed[1].weeklyRentNzd).toBe(0);
      expect(parsed[1].guardrailStatus).toBe('UNKNOWN');

      expect(parsed[2].weeklyRentNzd).toBe(0);
      expect(parsed[2].guardrailStatus).toBe('UNKNOWN');

      expect(parsed[3].weeklyRentNzd).toBe(675.01);
      expect(parsed[3].guardrailStatus).toBe('OVER_CAP');

      // Export & re-import round-trip preserves escaped quotes and embedded newlines
      const sampleRoute = CACHED_ROUTES['volt-apartments::future-skills-academy'];
      const rows = parsed.map((apt) => ({
        apartment: apt,
        effort: summarizeApartmentEffort(
          apt,
          sampleRoute,
          computeSupermarketDistances(apt, DESTINATIONS),
          EMPTY_SLOPES,
        ),
      }));
      const exported = exportComparisonCsv(rows, false);
      const reimported = parseApartmentsCsv(exported);
      expect(reimported).toHaveLength(4);
      expect(reimported[0].name).toBe('Alpha "Suite"\nTower');
      expect(reimported[0].featuresNotes).toBe('Line1\r\nLine2');
    });

    it('redacts all private fields across all 10 real apartments when publicMode = true', () => {
      const rows = APARTMENTS.map((apt) => ({
        apartment: apt,
        effort: summarizeApartmentEffort(
          apt,
          CACHED_ROUTES[`${apt.id}::future-skills-academy`],
          computeSupermarketDistances(apt, DESTINATIONS),
          EMPTY_SLOPES,
        ),
      }));

      const publicCsv = exportComparisonCsv(rows, true);
      const publicJsonRaw = exportComparisonJson(rows, true);
      const publicJson = JSON.parse(publicJsonRaw) as {
        publicMode: boolean;
        apartments: Array<Record<string, unknown>>;
      };

      expect(publicJson.publicMode).toBe(true);
      expect(publicJson.apartments).toHaveLength(APARTMENTS.length);

      for (const apt of APARTMENTS) {
        expect(publicCsv).not.toContain(apt.activeUnitRef);
        expect(publicJsonRaw).not.toContain(apt.activeUnitRef);
        expect(publicCsv).not.toContain(apt.privateNotes);
        expect(publicJsonRaw).not.toContain(apt.privateNotes);
        expect(publicCsv).not.toContain(apt.applicationStatus);
        expect(publicJsonRaw).not.toContain(apt.applicationStatus);
        const csvCells = publicCsv.split(/[\n,]+/).map((c) => c.trim());
        expect(csvCells).not.toContain(String(apt.monthlyRentPhp));
        expect(publicJsonRaw).not.toContain(String(apt.monthlyRentPhp));
        expect(csvCells).not.toContain(String(apt.moveInCashNzd));
        expect(publicJsonRaw).not.toContain(`"moveInCashNzd"`);
      }

      expect(publicCsv).not.toContain('OVER_CAP');
      expect(publicJsonRaw).not.toContain('OVER_CAP');

      for (const forbiddenTerm of [
        '$675',
        'OVER_CAP',
        'OVER CAP',
        'within budget',
        'negotiate',
        'PHP',
        'privateNotes',
      ]) {
        expect(publicCsv.toLowerCase()).not.toContain(forbiddenTerm.toLowerCase());
        expect(publicJsonRaw.toLowerCase()).not.toContain(forbiddenTerm.toLowerCase());
      }

      for (const item of publicJson.apartments) {
        for (const forbidden of [
          'guardrailStatus',
          'monthlyRentPhp',
          'moveInCashNzd',
          'activeUnitRef',
          'applicationStatus',
          'privateNotes',
        ]) {
          expect(item).not.toHaveProperty(forbidden);
        }
      }

      // Wrapped exported JSON can be re-parsed back into custom Apartments
      const reimportedFromJson = parseApartmentsJson(publicJsonRaw);
      expect(reimportedFromJson).toHaveLength(APARTMENTS.length);
      const mountSt = reimportedFromJson.find((a) => a.name === 'Mount St Apartments');
      expect(mountSt?.guardrailStatus).toBe('OVER_CAP');
    });
  });

  describe('routing, gradient & terrarium edge cases', () => {
    it('handles empty, single, identical consecutive coords, and <3m penultimate vertices cleanly', () => {
      expect(buildRoutePoints([]).points).toEqual([]);

      const single = buildRoutePoints([{ lng: 174.764, lat: -36.852, elevationM: 25 }]);
      expect(single.points).toHaveLength(1);
      expect(single.distanceM).toBe(0);
      expect(single.peakGradePct).toBe(0);

      const identical = buildRoutePoints([
        { lng: 174.764, lat: -36.852, elevationM: 25 },
        { lng: 174.764, lat: -36.852, elevationM: 40 },
        { lng: 174.764, lat: -36.852, elevationM: 12 },
      ]);
      expect(identical.distanceM).toBe(0);
      expect(identical.peakGradePct).toBe(0);
      expect(identical.points.every((p) => p.gradePct === 0)).toBe(true);

      const clustered = buildRoutePoints([
        { lng: 174.764, lat: -36.854, elevationM: 10 },
        { lng: 174.764, lat: -36.854, elevationM: 90 },
        { lng: 174.764, lat: -36.85399, elevationM: 50 }, // ~1.1m from start
        { lng: 174.764, lat: -36.8537, elevationM: 11.5 }, // ~33m
        { lng: 174.764, lat: -36.85341, elevationM: 13.0 }, // ~1.1m before end -> dropped as penult
        { lng: 174.764, lat: -36.8534, elevationM: 13.2 },
      ]);
      expect(clustered.points).toHaveLength(3);
      expect(clustered.peakGradePct).toBeLessThan(6);

      const resampled = resampleLineString([
        [174.764, -36.854],
        [174.764, -36.854],
        [174.764, -36.85399],
        [174.764, -36.85341],
        [174.764, -36.8534],
      ]);
      for (let i = 1; i < resampled.length; i++) {
        const seg = haversineDistanceM(
          resampled[i - 1][0],
          resampled[i - 1][1],
          resampled[i][0],
          resampled[i][1],
        );
        expect(seg).toBeGreaterThanOrEqual(3 - 1e-6);
      }
    });

    it('rejects with AbortError without falling back to straight-line when signal aborts', async () => {
      const apt: Apartment = {
        ...APARTMENTS[0],
        id: 'custom-abort-probe',
        isCustom: true,
      };
      const dest: Destination = {
        ...DESTINATIONS[0],
        id: 'custom-dest-abort-probe',
        category: 'custom',
      };

      const preAborted = new AbortController();
      preAborted.abort();
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      await expect(getRouteProfile(apt, dest, {}, preAborted.signal)).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();

      const midController = new AbortController();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          midController.abort();
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          throw err;
        }),
      );

      await expect(getRouteProfile(apt, dest, {}, midController.signal)).rejects.toThrow(/aborted/i);
    });

    it('clamps extreme coords/buffers in terrarium and batches >100 coords for Open-Meteo', async () => {
      const antimeridian = lngLatToTilePixel(180, 0, 15);
      expect(antimeridian.tileX).toBeGreaterThanOrEqual(0);
      expect(antimeridian.tileX).toBeLessThan(2 ** 15);

      const pole = lngLatToTilePixel(174.764, -90, 15);
      expect(pole.tileY).toBeGreaterThanOrEqual(0);
      expect(pole.tileY).toBeLessThan(2 ** 15);

      expect(bilinearInterpolateElevation(new Uint8ClampedArray(4), 0, 0, 0, 0)).toBe(0);
      expect(bilinearInterpolateElevation(new Uint8ClampedArray(8), 2, 2, 0, 0)).toBe(0);

      let batchCalls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          batchCalls++;
          const url = new URL(String(input));
          const count = (url.searchParams.get('latitude') || '').split(',').filter(Boolean).length;
          return new Response(
            JSON.stringify({ elevation: Array(count).fill(batchCalls * 10) }),
            { status: 200 },
          );
        }),
      );

      const coords: [number, number][] = Array.from({ length: 105 }, (_, i) => [
        174.76 + i * 0.0001,
        -36.85,
      ]);
      const elevations = await sampleElevations(coords);
      expect(batchCalls).toBe(2);
      expect(elevations).toHaveLength(105);
      expect(elevations[0]).toBe(10);
      expect(elevations[99]).toBe(10);
      expect(elevations[100]).toBe(20);
      expect(elevations[104]).toBe(20);
    });
  });
});
