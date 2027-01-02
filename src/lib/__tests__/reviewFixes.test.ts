import { describe, expect, it } from 'vitest';
import type { Apartment, ApartmentEffortSummary, ElevationPoint } from '../../types';
import { quarterLabel } from '../areaRent';
import {
  exportComparisonCsv,
  exportComparisonJson,
  parseApartmentsJson,
} from '../csv';
import { floodAt, parseFlood } from '../flood';
import { computeFirstDistanceMaxSlope } from '../gradient';
import { computeNoiseProfile } from '../noise';
import { buildNetwork } from '../network';
import { localSchools, parseSchools, parseZones } from '../schools';
import { cleanViewings, isStarted } from '../viewings';

const BASE_APT: Apartment = {
  id: 'apt-test',
  name: 'Sentinel Test',
  address: '10 Queen Street',
  lat: -36.8485,
  lng: 174.7633,
  layout: '2 Bed',
  weeklyRentNzd: 620,
  weeklyRangeNzd: '$620',
  monthlyRentNzd: 2687,
  monthlyRentPhp: 92000,
  moveInCashNzd: 3100,
  moveInDate: 'Jan 24, 2027',
  guardrailStatus: 'PASS',
  applicationStatus: 'Shortlisted',
  featuresNotes: 'Balcony',
  activeUnitRef: 'U-10',
  privateNotes: 'Check lift',
  portalLabel: 'TradeMe',
  otherUnits: [{ label: 'Unit 12', url: 'https://example.com/u12' }],
  listingCheckedOn: '2027-01-02',
  listingGone: false,
};

const BASE_EFFORT: ApartmentEffortSummary = {
  apartmentId: 'apt-test',
  score: 91,
  grade: 'A',
  verdict: 'Flat walk',
  immediate150mMaxPct: 2.5,
  immediate150mP90Pct: 1.8,
  hasStreetCoverage: true,
  returnHomeAscentM: 3,
  returnHomePeakPct: 2.5,
  steepDistanceOver6PctM: 0,
  steepDistanceOver10PctM: 0,
  walkToCampusDistanceM: 400,
  walkToCampusDurationSec: 300,
  nearestSupermarketId: 'woolworths-quay',
  nearestSupermarketDistanceM: 250,
};

describe('code & security review regression tests', () => {
  it('keeps coastal seaRise level as "inside" when building is inside +1m seaRise and 25m outside current sea', () => {
    // ~0.00028 deg lng at -36.85 lat is ~25 m east of 174.7633
    const currentSea: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [174.76358, -36.849],
                [174.7645, -36.849],
                [174.7645, -36.848],
                [174.76358, -36.848],
                [174.76358, -36.849],
              ],
            ],
          },
        },
      ],
    };
    const seaRiseZone: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [174.7625, -36.849],
                [174.7645, -36.849],
                [174.7645, -36.848],
                [174.7625, -36.848],
                [174.7625, -36.849],
              ],
            ],
          },
        },
      ],
    };

    const data = parseFlood([
      { kind: 'sea', data: currentSea },
      { kind: 'seaRise', data: seaRiseZone },
    ]);
    const result = floodAt({ lng: 174.7633, lat: -36.8485 }, data);

    expect(result).not.toBeNull();
    expect(result!.level).toBe('inside');
    expect(result!.findings.some((f) => f.kind === 'seaRise' && f.distanceM === 0)).toBe(true);
  });

  it('neutralizes CSV formula-injection prefixes on strings while preserving negative numeric coordinates', () => {
    const riskyApt: Apartment = {
      ...BASE_APT,
      name: "=CMD|' /C calc'!A0",
      address: '  +10 Queen St',
      featuresNotes: '@SUM(1+1)',
      privateNotes: '-2+3+cmd',
      lat: -36.8485,
      lng: 174.7633,
    };

    const csv = exportComparisonCsv([{ apartment: riskyApt, effort: BASE_EFFORT }], false);
    expect(csv).toContain("'=CMD|");
    expect(csv).toContain("'  +10 Queen St");
    expect(csv).toContain("'@SUM(1+1)");
    expect(csv).toContain("'-2+3+cmd");
    // Negative numeric latitude must remain unquoted numeric -36.8485
    expect(csv).toContain(',-36.8485,174.7633,');
  });

  it('omits moveInDate in public JSON export and preserves otherUnits/listingCheckedOn on JSON round-trip', () => {
    const publicJson = exportComparisonJson([{ apartment: BASE_APT, effort: BASE_EFFORT }], true);
    expect(publicJson).not.toContain('moveInDate');
    expect(publicJson).not.toContain('Jan 24');

    const fullJson = exportComparisonJson([{ apartment: BASE_APT, effort: BASE_EFFORT }], false);
    const reparsed = parseApartmentsJson(fullJson);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0].otherUnits).toEqual([{ label: 'Unit 12', url: 'https://example.com/u12' }]);
    expect(reparsed[0].listingCheckedOn).toBe('2027-01-02');
    expect(reparsed[0].listingGone).toBe(false);
  });

  it('computes directional max slope over the first 150m of a walk accurately', () => {
    const points: ElevationPoint[] = [
      { lng: 174.76, lat: -36.85, distanceM: 0, elevationM: 10, gradePct: 0, slopePct: 0, band: 'flat' },
      { lng: 174.76, lat: -36.85, distanceM: 80, elevationM: 13.6, gradePct: 4.5, slopePct: 4.5, band: 'gentle' },
      { lng: 174.76, lat: -36.85, distanceM: 140, elevationM: 18.5, gradePct: -8.2, slopePct: 8.2, band: 'moderate' },
      { lng: 174.76, lat: -36.85, distanceM: 260, elevationM: 35.0, gradePct: 14.0, slopePct: 14.0, band: 'steep' },
    ];
    expect(computeFirstDistanceMaxSlope(points, 150)).toBeCloseTo(8.2, 5);
  });

  it('rejects malformed viewingAt timestamps and prototype-pollution keys in cleanViewings', () => {
    const raw = JSON.parse(
      '{"apt-1":{"status":"booked","viewingAt":"2027-99-99T25:99","notes":"ok"},"apt-2":{"status":"booked","viewingAt":"2027-01-24T10:30"},"constructor":{"status":"booked"}}',
    );
    const cleaned = cleanViewings(raw);
    expect(cleaned['apt-1']?.viewingAt).toBe('');
    expect(cleaned['apt-2']?.viewingAt).toBe('2027-01-24T10:30');
    expect(Object.prototype.hasOwnProperty.call(cleaned, 'constructor')).toBe(false);
  });

  it('flags shrinking future school zones with zoneUntil when current zone is in and future zone is out', () => {
    const futureDate = Date.now() + 86_400_000 * 60;
    const schools = parseSchools({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [174.76, -36.85] },
          properties: {
            School_Id: 101,
            Org_Name: 'Shrinking Zone School',
            Org_Type: 'Contributing',
            Total: 300,
            Status: 'Open',
          },
        },
      ],
    });
    const zones = parseZones({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [174.75, -36.86],
                [174.77, -36.86],
                [174.77, -36.84],
                [174.75, -36.84],
                [174.75, -36.86],
              ],
            ],
          },
          properties: { School_ID: 101, Effective_date: null },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [174.765, -36.86],
                [174.775, -36.86],
                [174.775, -36.84],
                [174.765, -36.84],
                [174.765, -36.86],
              ],
            ],
          },
          properties: { School_ID: 101, Effective_date: futureDate },
        },
      ],
    });

    const res = localSchools({ lng: 174.76, lat: -36.85 }, { schools, zones });
    expect(res).toHaveLength(1);
    expect(res[0].zone).toBe('in');
    expect(res[0].zoneUntil).toBe(futureDate);
  });

  it('handles cross-year quarter spans cleanly in quarterLabel', () => {
    expect(quarterLabel('2026-11')).toBe('Nov 2026 to Jan 2027');
    expect(quarterLabel('2026-08')).toBe('Aug to Oct 2026');
  });

  it('classifies Night-Noise & Traffic into calm, moderate, and busy from local arterials and bars', () => {
    const net = buildNetwork({
      slopeWindowM: 25,
      suspectPct: 25,
      nodes: [
        [174.76, -36.85, 20],
        [174.76, -36.849, 20],
        [174.762, -36.85, 20],
        [174.762, -36.849, 20],
      ],
      ways: [
        ['Hobson Street', 'primary', 0],
        ['Quiet Lane', 'residential', 0],
      ],
      edges: [
        [0, 1, 0, 1],
        [2, 3, 1, 1],
      ],
    });
    const bars = [
      { lng: 174.7621, lat: -36.8495, category: 'bar' as const },
      { lng: 174.7622, lat: -36.8494, category: 'bar' as const },
    ];

    // Right beside primary arterial -> busy
    expect(computeNoiseProfile({ lng: 174.7601, lat: -36.8495 }, net, []).level).toBe('busy');
    // Quiet residential street with 0 bars -> calm
    expect(computeNoiseProfile({ lng: 174.762, lat: -36.8495 }, net, []).level).toBe('calm');
    // Residential street right beside 2 bars -> busy (nearest <= 45m & count >= 2)
    expect(computeNoiseProfile({ lng: 174.762, lat: -36.8495 }, net, bars).level).toBe('busy');
    // 80m from 2 bars (away from arterials) -> moderate
    expect(computeNoiseProfile({ lng: 174.7629, lat: -36.8495 }, net, bars).level).toBe('moderate');
  });

  it('sanitizes and deduplicates 1-tap viewing redFlags and marks apartments with redFlags as started', () => {
    const cleaned = cleanViewings({
      'apt-1': {
        status: 'none',
        redFlags: ['tiny-lift', 'damp-smell', 'tiny-lift', 'not-a-real-flag'],
      },
    });
    expect(cleaned['apt-1']?.redFlags).toEqual(['tiny-lift', 'damp-smell']);
    expect(isStarted(cleaned['apt-1'])).toBe(true);
  });
});
