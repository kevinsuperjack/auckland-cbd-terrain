import { describe, expect, it } from 'vitest';
import type { Apartment, ApartmentEffortSummary } from '../../types';
import {
  exportComparisonCsv,
  exportComparisonJson,
  parseApartmentsCsv,
  parseApartmentsJson,
} from '../csv';

const SAMPLE_APT: Apartment = {
  id: 'example-apartments',
  name: 'Example Apartments',
  address: '1 Example Street, Auckland CBD',
  lat: -36.8556,
  lng: 174.7634,
  layout: '2 Bed, 1 Bath',
  weeklyRentNzd: 505,
  weeklyRangeNzd: '$495-$515',
  monthlyRentNzd: 2188.33,
  monthlyRentPhp: 75400,
  moveInCashNzd: 2525,
  guardrailStatus: 'PASS',
  applicationStatus: 'Shortlisted',
  featuresNotes: 'Near campus',
  activeUnitRef: 'UNIT-402-SECRET',
  privateNotes: 'Negotiate move-in date with agent',
  portalLabel: 'TradeMe',
};

const OVER_CAP_APT: Apartment = {
  ...SAMPLE_APT,
  id: 'hillside-example',
  name: 'Hillside Example',
  address: '2 Example Street',
  lat: -36.8535,
  lng: 174.7678,
  weeklyRentNzd: 680,
  weeklyRangeNzd: '$680',
  monthlyRentNzd: 2946.67,
  monthlyRentPhp: 101500,
  moveInCashNzd: 3400,
  guardrailStatus: 'OVER_CAP',
  applicationStatus: 'Over Budget',
  activeUnitRef: 'UNIT-2-PRIVATE',
  privateNotes: 'Too steep and over $600 cap',
};

const SAMPLE_EFFORT: ApartmentEffortSummary = {
  apartmentId: 'example-apartments',
  score: 88,
  grade: 'A',
  verdict: 'Easy flat stroller walk',
  immediate150mMaxPct: 2.4,
  immediate150mP90Pct: 1.9,
  hasStreetCoverage: true,
  returnHomeAscentM: 4,
  returnHomePeakPct: 2.8,
  steepDistanceOver6PctM: 0,
  steepDistanceOver10PctM: 0,
  walkToCampusDistanceM: 320,
  walkToCampusDurationSec: 250,
  nearestSupermarketId: 'woolworths-victoria-st',
  nearestSupermarketDistanceM: 540,
};

describe('csv & json import/export', () => {
  describe('parseApartmentsCsv', () => {
    it('parses quoted commas/addresses, strips currency formatting, and assigns PASS/OVER_CAP/UNKNOWN guardrails', () => {
      const csv = [
        'Building / Complex,Address,Weekly Rent (NZD),Layout,Lat,Lng,Features',
        '"Example Apartments","1 Example Street, Auckland CBD",$505/wk,"1 Bed, Study",-36.8556,174.7634,"Quiet courtyard, lift"',
        '"Luxury Penthouse","2 Example Street, Auckland","$1,200","2 Bed",-36.8535,174.7678,"Steep hill"',
        '"Unknown Rent Flat","88 Symonds Street",TBA,"Studio",-36.856,174.765,"No price listed"',
      ].join('\n');

      const parsed = parseApartmentsCsv(csv, 600);
      expect(parsed).toHaveLength(3);

      expect(parsed[0].name).toBe('Example Apartments');
      expect(parsed[0].address).toBe('1 Example Street, Auckland CBD');
      expect(parsed[0].weeklyRentNzd).toBe(505);
      expect(parsed[0].monthlyRentNzd).toBe(Math.round((505 * 52) / 12));
      expect(parsed[0].guardrailStatus).toBe('PASS');
      expect(parsed[0].layout).toBe('1 Bed, Study');
      expect(parsed[0].lat).toBeCloseTo(-36.8556, 4);
      expect(parsed[0].lng).toBeCloseTo(174.7634, 4);
      expect(parsed[0].isCustom).toBe(true);
      expect(parsed[0].id).toMatch(/^custom-/);

      expect(parsed[1].weeklyRentNzd).toBe(1200);
      expect(parsed[1].guardrailStatus).toBe('OVER_CAP');

      expect(parsed[2].weeklyRentNzd).toBe(0);
      expect(parsed[2].guardrailStatus).toBe('UNKNOWN');
    });
  });

  describe('parseApartmentsJson', () => {
    it('parses both full Apartment objects and simplified listing objects', () => {
      const json = JSON.stringify([
        {
          name: 'City Gardens',
          address: '76 Albert Street',
          weeklyRent: '$590/wk',
          layout: '2 Bed',
          lat: -36.847,
          lng: 174.764,
          featuresNotes: 'Near supermarket',
        },
        {
          ...SAMPLE_APT,
          weeklyRentNzd: 710,
        },
      ]);

      const parsed = parseApartmentsJson(json, 600);
      expect(parsed).toHaveLength(2);
      expect(parsed[0].name).toBe('City Gardens');
      expect(parsed[0].weeklyRentNzd).toBe(590);
      expect(parsed[0].guardrailStatus).toBe('PASS');
      expect(parsed[0].isCustom).toBe(true);

      expect(parsed[1].weeklyRentNzd).toBe(710);
      expect(parsed[1].guardrailStatus).toBe('OVER_CAP');
      expect(parsed[1].isCustom).toBe(true);
    });

    it('rejects invalid JSON and non-array payloads with an Error', () => {
      expect(() => parseApartmentsJson('{invalid json')).toThrow();
      expect(() => parseApartmentsJson(JSON.stringify({ name: 'Not an array' }))).toThrow();
      expect(() => parseApartmentsJson('null')).toThrow();
    });
  });

  describe('exportComparisonCsv & round-trip', () => {
    it('round-trips exported CSV through parseApartmentsCsv preserving Lat/Lng and core fields', () => {
      const csv = exportComparisonCsv([{ apartment: SAMPLE_APT, effort: SAMPLE_EFFORT }], false);
      const reimported = parseApartmentsCsv(csv, 600);

      expect(reimported).toHaveLength(1);
      expect(reimported[0].name).toBe(SAMPLE_APT.name);
      expect(reimported[0].address).toBe(SAMPLE_APT.address);
      expect(reimported[0].layout).toBe(SAMPLE_APT.layout);
      expect(reimported[0].weeklyRentNzd).toBe(SAMPLE_APT.weeklyRentNzd);
      expect(reimported[0].lat).toBeCloseTo(SAMPLE_APT.lat, 5);
      expect(reimported[0].lng).toBeCloseTo(SAMPLE_APT.lng, 5);
    });

    it('strictly redacts private fields when publicMode = true and includes them when publicMode = false', () => {
      const rows = [
        { apartment: SAMPLE_APT, effort: SAMPLE_EFFORT },
        {
          apartment: OVER_CAP_APT,
          effort: { ...SAMPLE_EFFORT, apartmentId: OVER_CAP_APT.id, score: 35, grade: 'F' as const },
        },
      ];

      const publicCsv = exportComparisonCsv(rows, true);
      expect(publicCsv).not.toContain('Guardrail Status');
      expect(publicCsv).not.toContain('PASS');
      expect(publicCsv).not.toContain('OVER_CAP');
      expect(publicCsv).not.toContain('Monthly Rent (PHP)');
      expect(publicCsv).not.toContain('75400');
      expect(publicCsv).not.toContain('Move-In Cash');
      expect(publicCsv).not.toContain('2525');
      expect(publicCsv).not.toContain('Active Unit Ref');
      expect(publicCsv).not.toContain('UNIT-402-SECRET');
      expect(publicCsv).not.toContain('Application Status');
      expect(publicCsv).not.toContain('Shortlisted');
      expect(publicCsv).not.toContain('Private Notes');
      expect(publicCsv).not.toContain('Negotiate move-in date with agent');
      // Safe fields remain visible
      expect(publicCsv).toContain('Example Apartments');
      expect(publicCsv).toContain('1 Example Street, Auckland CBD');

      const privateCsv = exportComparisonCsv(rows, false);
      expect(privateCsv).toContain('Guardrail Status');
      expect(privateCsv).toContain('PASS');
      expect(privateCsv).toContain('OVER_CAP');
      expect(privateCsv).toContain('Monthly Rent (PHP)');
      expect(privateCsv).toContain('Move-In Cash');
      expect(privateCsv).toContain('Active Unit Ref');
      expect(privateCsv).toContain('Application Status');
      expect(privateCsv).toContain('Private Notes');
    });
  });

  describe('exportComparisonJson', () => {
    it('strictly omits private fields when publicMode = true and retains them when publicMode = false', () => {
      const rows = [{ apartment: SAMPLE_APT, effort: SAMPLE_EFFORT }];

      const publicRaw = exportComparisonJson(rows, true);
      const publicObj = JSON.parse(publicRaw);
      expect(publicObj.publicMode).toBe(true);
      expect(Array.isArray(publicObj.apartments)).toBe(true);
      expect(publicObj.apartments).toHaveLength(1);

      const pubApt = publicObj.apartments[0];
      expect(pubApt).not.toHaveProperty('guardrailStatus');
      expect(pubApt).not.toHaveProperty('monthlyRentPhp');
      expect(pubApt).not.toHaveProperty('moveInCashNzd');
      expect(pubApt).not.toHaveProperty('activeUnitRef');
      expect(pubApt).not.toHaveProperty('applicationStatus');
      expect(pubApt).not.toHaveProperty('privateNotes');
      expect(publicRaw).not.toContain('UNIT-402-SECRET');
      expect(publicRaw).not.toContain('Negotiate move-in date with agent');
      expect(publicRaw).not.toContain('OVER_CAP');
      // Safe public fields remain
      expect(pubApt.name).toBe('Example Apartments');
      expect(pubApt.weeklyRentNzd).toBe(505);

      const privateRaw = exportComparisonJson(rows, false);
      const privateObj = JSON.parse(privateRaw);
      expect(privateObj.publicMode).toBe(false);
      const privApt = privateObj.apartments[0];
      expect(privApt.guardrailStatus).toBe('PASS');
      expect(privApt.monthlyRentPhp).toBe(75400);
      expect(privApt.moveInCashNzd).toBe(2525);
      expect(privApt.activeUnitRef).toBe('UNIT-402-SECRET');
      expect(privApt.applicationStatus).toBe('Shortlisted');
      expect(privApt.privateNotes).toBe('Negotiate move-in date with agent');
    });
  });
});
