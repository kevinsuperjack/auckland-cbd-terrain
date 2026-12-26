import { describe, expect, it } from 'vitest';
import type { Apartment, RouteProfile, StreetSlopeGeoJSON } from '../../types';
import {
  buildRoutePoints,
  calculateGradePct,
  classifySlopeBand,
  computeImmediateStreetStats,
  computeStrollerEffortScore,
  getDirectionalProfile,
  getSlopeColor,
  haversineDistanceM,
  summarizeApartmentEffort,
} from '../gradient';

function makeApartment(overrides: Partial<Apartment> = {}): Apartment {
  return {
    id: 'test-apt',
    name: 'Test Apartments',
    address: '430 Queen Street',
    lat: -36.855,
    lng: 174.7635,
    layout: '1 Bed + Study',
    weeklyRentNzd: 520,
    weeklyRangeNzd: '$510-$530',
    monthlyRentNzd: 2253,
    monthlyRentPhp: 77500,
    moveInCashNzd: 2600,
    guardrailStatus: 'PASS',
    applicationStatus: 'Shortlisted',
    featuresNotes: 'Lift access',
    activeUnitRef: 'REF-1',
    privateNotes: 'Private note',
    portalLabel: 'TradeMe',
    ...overrides,
  };
}

function makeSlopes(segments: Array<{ lng: number; lat: number; slopePct: number }>): StreetSlopeGeoJSON {
  return {
    type: 'FeatureCollection',
    features: segments.map((seg, idx) => ({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [seg.lng, seg.lat],
          [seg.lng + 0.0001, seg.lat + 0.0001],
        ],
      },
      properties: {
        osmId: `way-${idx}`,
        name: `Street ${idx}`,
        highway: 'residential',
        lengthM: 20,
        elevStartM: 10,
        elevEndM: 10 + (seg.slopePct / 100) * 20,
        slopePct: seg.slopePct,
        band: classifySlopeBand(seg.slopePct),
      },
    })),
  };
}

describe('gradient', () => {
  describe('haversineDistanceM', () => {
    it('returns 0 for identical coordinates', () => {
      expect(haversineDistanceM(174.7642, -36.8524, 174.7642, -36.8524)).toBe(0);
    });

    it('computes accurate Auckland CBD distance from 350 Queen St to Britomart (~970m)', () => {
      // 350 Queen St: (174.7642, -36.8524), Britomart: (174.7681, -36.8442)
      const dist = haversineDistanceM(174.7642, -36.8524, 174.7681, -36.8442);
      expect(dist).toBeGreaterThan(900);
      expect(dist).toBeLessThan(1050);
    });
  });

  describe('calculateGradePct', () => {
    it('returns 0 when distanceM <= 0.1 (near-zero guard)', () => {
      expect(calculateGradePct(10, 25, 0)).toBe(0);
      expect(calculateGradePct(10, 25, 0.05)).toBe(0);
      expect(calculateGradePct(10, 25, 0.1)).toBe(0);
    });

    it('computes signed uphill and downhill grade percentages', () => {
      expect(calculateGradePct(10, 15, 100)).toBeCloseTo(5, 6);
      expect(calculateGradePct(20, 12, 100)).toBeCloseTo(-8, 6);
    });
  });

  describe('classifySlopeBand & getSlopeColor', () => {
    it('classifies exact boundary values including negative grades', () => {
      expect(classifySlopeBand(0)).toBe('flat');
      expect(classifySlopeBand(2.99)).toBe('flat');
      expect(classifySlopeBand(-2.99)).toBe('flat');

      expect(classifySlopeBand(3.0)).toBe('gentle');
      expect(classifySlopeBand(-3.0)).toBe('gentle');
      expect(classifySlopeBand(5.99)).toBe('gentle');
      expect(classifySlopeBand(-5.99)).toBe('gentle');

      expect(classifySlopeBand(6.0)).toBe('moderate');
      expect(classifySlopeBand(-6.0)).toBe('moderate');
      expect(classifySlopeBand(10.0)).toBe('moderate');
      expect(classifySlopeBand(-10.0)).toBe('moderate');

      expect(classifySlopeBand(10.01)).toBe('steep');
      expect(classifySlopeBand(-10.01)).toBe('steep');
    });

    it('returns expected hex colors for bands and numeric grades', () => {
      expect(getSlopeColor('flat')).toBe('#38A3F5');
      expect(getSlopeColor('gentle')).toBe('#F7D154');
      expect(getSlopeColor('moderate')).toBe('#F28322');
      expect(getSlopeColor('steep')).toBe('#D0202E');

      expect(getSlopeColor(1.5)).toBe('#38A3F5');
      expect(getSlopeColor(4.0)).toBe('#F7D154');
      expect(getSlopeColor(8.5)).toBe('#F28322');
      expect(getSlopeColor(13.0)).toBe('#D0202E');
    });
  });

  describe('buildRoutePoints', () => {
    it('skips <3m clustered vertices so micro-segments do not spike peakGradePct', () => {
      // Step ~25m north per 0.000225 deg latitude; middle vertex is ~0.5m from start with +5m noise
      const result = buildRoutePoints([
        { lng: 174.764, lat: -36.854, elevationM: 10 },
        { lng: 174.764, lat: -36.853995, elevationM: 15 }, // ~0.55m away -> must be skipped
        { lng: 174.764, lat: -36.853775, elevationM: 10.5 }, // ~25m from start
        { lng: 174.764, lat: -36.85355, elevationM: 11.0 }, // ~50m from start
      ]);

      expect(result.peakGradePct).toBeLessThan(5);
      expect(result.points.length).toBe(3);
    });

    it('sets gradePct = 0 when total route distance is under 3m', () => {
      const result = buildRoutePoints([
        { lng: 174.764, lat: -36.854, elevationM: 10 },
        { lng: 174.764, lat: -36.85399, elevationM: 14 }, // ~1.1m
      ]);

      expect(result.peakGradePct).toBe(0);
      expect(result.points.every((p) => p.gradePct === 0)).toBe(true);
    });

    it('computes outbound ascent/descent and mirrored return ascent/descent accurately', () => {
      // ~25m per 0.0002248 deg lat
      const stepLat = 0.0002248;
      const result = buildRoutePoints([
        { lng: 174.764, lat: -36.854, elevationM: 10 },
        { lng: 174.764, lat: -36.854 + stepLat, elevationM: 12 }, // +2m (~8% uphill)
        { lng: 174.764, lat: -36.854 + stepLat * 2, elevationM: 15 }, // +3m (~12% uphill)
        { lng: 174.764, lat: -36.854 + stepLat * 3, elevationM: 13.5 }, // -1.5m (~6% downhill)
      ]);

      expect(result.outboundAscentM).toBeCloseTo(5, 1);
      expect(result.outboundDescentM).toBeCloseTo(1.5, 1);
      expect(result.returnAscentM).toBeCloseTo(result.outboundDescentM, 4);
      expect(result.returnDescentM).toBeCloseTo(result.outboundAscentM, 4);
      expect(result.peakGradePct).toBeGreaterThan(10);
      expect(result.steepDistance6PctM).toBeGreaterThan(40);
      expect(result.steepDistance10PctM).toBeGreaterThan(20);
    });
  });

  describe('getDirectionalProfile', () => {
    it('flips ascent/descent and reverses/negates grades on return while preserving distance and peakGradePct', () => {
      const stepLat = 0.0002248; // ~25m
      const samples = [
        { lng: 174.764, lat: -36.854, elevationM: 10 },
        { lng: 174.764, lat: -36.854 + stepLat, elevationM: 12 },
        { lng: 174.764, lat: -36.854 + stepLat * 2, elevationM: 15 },
      ];
      const built = buildRoutePoints(samples);
      const route: RouteProfile = {
        apartmentId: 'apt-1',
        destinationId: 'dest-1',
        coordinates: samples.map((s) => [s.lng, s.lat]),
        durationSec: 60,
        source: 'cached',
        ...built,
      };

      const outbound = getDirectionalProfile(route, 'outbound');
      const ret = getDirectionalProfile(route, 'return');

      expect(outbound.direction).toBe('outbound');
      expect(outbound.ascentM).toBeCloseTo(5, 4);
      expect(outbound.descentM).toBeCloseTo(0, 4);
      expect(outbound.distanceM).toBeCloseTo(route.distanceM, 4);
      expect(outbound.peakGradePct).toBeCloseTo(route.peakGradePct, 4);

      expect(ret.direction).toBe('return');
      expect(ret.ascentM).toBeCloseTo(route.returnAscentM, 4);
      expect(ret.descentM).toBeCloseTo(route.returnDescentM, 4);
      expect(ret.distanceM).toBeCloseTo(route.distanceM, 4);
      expect(ret.peakGradePct).toBeCloseTo(route.peakGradePct, 4);

      // Reversed order: starts at destination (elev 15, distance 0) and ends at apartment (elev 10)
      expect(ret.points[0].elevationM).toBe(15);
      expect(ret.points[0].distanceM).toBe(0);
      expect(ret.points[ret.points.length - 1].elevationM).toBe(10);
      expect(ret.points[ret.points.length - 1].distanceM).toBeCloseTo(route.distanceM, 2);

      // Strictly uphill outbound => non-zero return segment grades are negative (downhill)
      const nonZeroOutbound = outbound.points.filter((p) => p.gradePct !== 0);
      const nonZeroReturn = ret.points.filter((p) => p.gradePct !== 0);
      expect(nonZeroOutbound.length).toBeGreaterThan(0);
      expect(nonZeroOutbound.every((p) => p.gradePct > 0)).toBe(true);
      expect(nonZeroReturn.length).toBeGreaterThan(0);
      expect(nonZeroReturn.every((p) => p.gradePct < 0)).toBe(true);
    });
  });

  describe('computeImmediateStreetStats, computeStrollerEffortScore, summarizeApartmentEffort', () => {
    it('computes maxPct, p90Pct, and segmentCount within 150m', () => {
      const slopes = makeSlopes([
        { lng: 174.7635, lat: -36.855, slopePct: 1.5 },
        { lng: 174.7636, lat: -36.8551, slopePct: 2.0 },
        { lng: 174.7637, lat: -36.8549, slopePct: 7.0 },
        { lng: 174.78, lat: -36.87, slopePct: 25.0 }, // far outside 150m
      ]);

      const stats = computeImmediateStreetStats(174.7635, -36.855, slopes, 150);
      expect(stats.segmentCount).toBe(3);
      expect(stats.maxPct).toBeCloseTo(7.0, 2);
      expect(stats.p90Pct).toBeGreaterThanOrEqual(2.0);
      expect(stats.p90Pct).toBeLessThanOrEqual(7.0);
    });

    it('scores flat Queen St profile as Grade A/B and steep Mount St / Wakefield St as Grade D/F', () => {
      const flatScore = computeStrollerEffortScore({
        immediate150mMaxPct: 2.2,
        immediate150mP90Pct: 1.8,
        returnHomeAscentM: 3,
        returnHomePeakPct: 2.5,
        steepDistanceOver6PctM: 0,
        steepDistanceOver10PctM: 0,
      });

      const steepScore = computeStrollerEffortScore({
        immediate150mMaxPct: 14.5,
        immediate150mP90Pct: 11.8,
        returnHomeAscentM: 36,
        returnHomePeakPct: 14.5,
        steepDistanceOver6PctM: 280,
        steepDistanceOver10PctM: 140,
      });

      expect(flatScore.score).toBeGreaterThanOrEqual(85);
      expect(['A', 'B']).toContain(flatScore.grade);
      expect(steepScore.score).toBeLessThan(55);
      expect(['D', 'F']).toContain(steepScore.grade);
      expect(flatScore.score - steepScore.score).toBeGreaterThan(40);
    });

    it('sets hasStreetCoverage: false and uses route-derived fallback when segmentCount === 0', () => {
      const stepLat = 0.0002248; // ~25m
      // Steep descent from apartment (60m -> 45m over 125m = 12% climb on return!)
      const samples = [
        { lng: 174.74, lat: -36.87, elevationM: 60 },
        { lng: 174.74, lat: -36.87 + stepLat, elevationM: 57 },
        { lng: 174.74, lat: -36.87 + stepLat * 2, elevationM: 54 },
        { lng: 174.74, lat: -36.87 + stepLat * 3, elevationM: 51 },
        { lng: 174.74, lat: -36.87 + stepLat * 4, elevationM: 48 },
        { lng: 174.74, lat: -36.87 + stepLat * 5, elevationM: 45 },
      ];
      const built = buildRoutePoints(samples);
      const route: RouteProfile = {
        apartmentId: 'outside-cbd',
        destinationId: 'future-skills-academy',
        coordinates: samples.map((s) => [s.lng, s.lat]),
        durationSec: 120,
        source: 'osrm-live',
        ...built,
      };
      const emptySlopes: StreetSlopeGeoJSON = { type: 'FeatureCollection', features: [] };
      const apt = makeApartment({ id: 'outside-cbd', lng: 174.74, lat: -36.87 });

      const summary = summarizeApartmentEffort(
        apt,
        route,
        [
          { id: 'super-b', distanceM: 650 },
          { id: 'super-a', distanceM: 320 },
        ],
        emptySlopes
      );

      expect(summary.hasStreetCoverage).toBe(false);
      expect(summary.immediate150mMaxPct).toBeGreaterThan(8);
      expect(summary.immediate150mP90Pct).toBeGreaterThan(8);
      expect(summary.score).toBeLessThan(85); // Not blindly scored 100
      expect(summary.nearestSupermarketId).toBe('super-a');
      expect(summary.nearestSupermarketDistanceM).toBe(320);
    });
  });
});
