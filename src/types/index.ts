export type SlopeBand = 'flat' | 'gentle' | 'moderate' | 'steep';
export type EffortGrade = 'A' | 'B' | 'C' | 'D' | 'F';
export type WalkDirection = 'outbound' | 'return';
export type DestinationCategory = 'campus' | 'supermarket' | 'park' | 'transit' | 'custom';
export type GuardrailStatus = 'PASS' | 'OVER_CAP' | 'UNKNOWN';
export type SortKey = 'effort' | 'everyday' | 'peakGrade' | 'walkTime' | 'rent';
export type FilterPreset = 'all' | 'flatGentle' | 'withinCap' | 'topPicks';
/** The user's own listings, or every apartment building in the city centre */
export type ListSource = 'mine' | 'buildings';
export type PinDropMode = 'none' | 'apartment' | 'destination';

export interface Apartment {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  layout: string;
  weeklyRentNzd: number;
  weeklyRangeNzd: string;
  monthlyRentNzd: number;
  monthlyRentPhp: number;
  moveInCashNzd: number;
  guardrailStatus: GuardrailStatus;
  applicationStatus: string;
  featuresNotes: string;      // Complex/building features (safe for public/agency mode)
  activeUnitRef: string;      // Private sheet reference
  privateNotes: string;       // Personal action notes (hidden in public/agency mode)
  portalLabel: string;
  moveInDate?: string;        // e.g. "Mon, 1 Mar 2027"
  agentContact?: string;      // e.g. "Sam Example (Example Realty) · 000 000 0000"
  viewingUrl?: string;        // Direct viewing booking portal URL
  listingUrl?: string;        // Live listing URL
  otherUnits?: { label: string; url: string }[]; // More units advertised in the same building
  listingCheckedOn?: string;  // Day the listing was last opened, e.g. "2026-12-26"
  listingGone?: boolean;      // Nothing suitable was advertised on that day
  isCustom?: boolean;
  /** Set on entries from the building list, which describe a whole building and not a unit for rent */
  building?: { units: number; otherAddresses: string; likely: boolean; shortStay: boolean };
}

export interface Destination {
  id: string;
  name: string;
  shortName: string;
  address: string;
  category: DestinationCategory;
  lat: number;
  lng: number;
  isPrimary?: boolean;
}

export interface ElevationPoint {
  distanceM: number;          // Cumulative horizontal distance along active direction (0..distanceM)
  elevationM: number;
  lng: number;
  lat: number;
  gradePct: number;           // Signed grade % (+ uphill, - downhill)
  slopePct: number;           // Math.abs(gradePct)
  band: SlopeBand;
}

export interface RouteProfile {
  apartmentId: string;
  destinationId: string;
  distanceM: number;
  durationSec: number;
  coordinates: [number, number][]; // [lng, lat]
  points: ElevationPoint[];        // Outbound order (apartment -> destination), ~20-25m spacing
  outboundAscentM: number;
  outboundDescentM: number;
  returnAscentM: number;           // Equals outboundDescentM
  returnDescentM: number;          // Equals outboundAscentM
  peakGradePct: number;            // Max Math.abs(gradePct)
  steepDistance6PctM: number;      // Sum of segment meters with slopePct > 6
  steepDistance10PctM: number;     // Sum of segment meters with slopePct > 10
  source: 'step-free' | 'cached' | 'osrm-live' | 'fallback-straight';
}

export interface DirectionalRouteView {
  direction: WalkDirection;
  distanceM: number;
  durationSec: number;
  ascentM: number;
  descentM: number;
  peakGradePct: number;
  steepDistance6PctM: number;
  steepDistance10PctM: number;
  points: ElevationPoint[];
}

export interface ApartmentEffortSummary {
  apartmentId: string;
  score: number;                   // 0..100 (higher = flatter / easier)
  grade: EffortGrade;              // A..F
  verdict: string;
  immediate150mMaxPct: number;
  immediate150mP90Pct: number;
  hasStreetCoverage: boolean;      // false when no CBD street segments exist within 150m
  returnHomeAscentM: number;       // Climb on campus -> apartment
  returnHomePeakPct: number;
  steepDistanceOver6PctM: number;
  steepDistanceOver10PctM: number;
  walkToCampusDistanceM: number;
  walkToCampusDurationSec: number;
  nearestSupermarketId: string;
  nearestSupermarketDistanceM: number;
}

export interface StreetSlopeProperties {
  osmId?: string;
  name?: string;
  highway?: string;
  lengthM: number;
  elevStartM: number;
  elevEndM: number;
  slopePct: number;
  band: SlopeBand;
  steps?: boolean;    // stairway: never part of a route
  bridge?: boolean;   // bridge or tunnel: height interpolated between landings
  suspect?: boolean;  // implausibly steep, usually a retaining wall beside the path
}

export type StreetSlopeFeature = GeoJSON.Feature<GeoJSON.LineString, StreetSlopeProperties>;
export type StreetSlopeGeoJSON = GeoJSON.FeatureCollection<GeoJSON.LineString, StreetSlopeProperties>;
export type CachedRoutesMap = Record<string, RouteProfile>; // key: `${apartmentId}::${destinationId}`

export interface GeocodingResult {
  displayName: string;
  shortLabel: string;
  address: string;
  lat: number;
  lng: number;
}
