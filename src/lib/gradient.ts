import type {
  Apartment,
  ApartmentEffortSummary,
  Destination,
  DirectionalRouteView,
  EffortGrade,
  ElevationPoint,
  RouteProfile,
  SlopeBand,
  StreetSlopeGeoJSON,
  WalkDirection,
} from '../types/index.ts';

const EARTH_RADIUS_M = 6_371_000;
const MIN_SEGMENT_M = 3;

export const SLOPE_COLORS: Record<SlopeBand, string> = {
  flat: '#38A3F5',
  gentle: '#F7D154',
  moderate: '#F28322',
  steep: '#D0202E',
};

export const SLOPE_BANDS: Record<
  SlopeBand,
  { label: string; rangeLabel: string; color: string; minPct: number; maxPct: number }
> = {
  flat: { label: 'Flat', rangeLabel: '<3%', color: '#38A3F5', minPct: 0, maxPct: 3 },
  gentle: { label: 'Gentle', rangeLabel: '3–6%', color: '#F7D154', minPct: 3, maxPct: 6 },
  moderate: { label: 'Moderate', rangeLabel: '6–10%', color: '#F28322', minPct: 6, maxPct: 10 },
  steep: { label: 'Steep', rangeLabel: '>10%', color: '#D0202E', minPct: 10, maxPct: Infinity },
};

/**
 * Computes great-circle horizontal distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceM(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Computes signed grade percentage (+ uphill, - downhill). Returns 0 for near-zero distances.
 */
export function calculateGradePct(
  elevStartM: number,
  elevEndM: number,
  distanceM: number,
): number {
  if (distanceM <= 0.1) {
    return 0;
  }
  const grade = ((elevEndM - elevStartM) / distanceM) * 100;
  return grade === 0 ? 0 : grade;
}

/**
 * Classifies an absolute or signed slope percentage into a discrete stroller slope band.
 */
export function classifySlopeBand(slopePct: number): SlopeBand {
  const absSlope = Math.abs(slopePct);
  if (absSlope < 3) return 'flat';
  if (absSlope < 6) return 'gentle';
  if (absSlope <= 10) return 'moderate';
  return 'steep';
}

/**
 * Returns the canonical hex color for a SlopeBand or numeric grade/slope percentage.
 */
export function getSlopeColor(bandOrPct: SlopeBand | number): string {
  const band = typeof bandOrPct === 'number' ? classifySlopeBand(bandOrPct) : bandOrPct;
  return SLOPE_COLORS[band];
}

/**
 * Builds elevation profile points and summary metrics from ordered route samples,
 * enforcing a sub-3m vertex filter so residual micro-segments cannot spike peak grade.
 */
export function buildRoutePoints(
  samples: Array<{ lng: number; lat: number; elevationM: number; distanceM?: number }>,
): Pick<
  RouteProfile,
  | 'points'
  | 'distanceM'
  | 'outboundAscentM'
  | 'outboundDescentM'
  | 'returnAscentM'
  | 'returnDescentM'
  | 'peakGradePct'
  | 'steepDistance6PctM'
  | 'steepDistance10PctM'
> {
  if (samples.length === 0) {
    return {
      points: [],
      distanceM: 0,
      outboundAscentM: 0,
      outboundDescentM: 0,
      returnAscentM: 0,
      returnDescentM: 0,
      peakGradePct: 0,
      steepDistance6PctM: 0,
      steepDistance10PctM: 0,
    };
  }

  if (samples.length === 1) {
    return {
      points: [
        {
          distanceM: 0,
          elevationM: samples[0].elevationM,
          lng: samples[0].lng,
          lat: samples[0].lat,
          gradePct: 0,
          slopePct: 0,
          band: 'flat',
        },
      ],
      distanceM: 0,
      outboundAscentM: 0,
      outboundDescentM: 0,
      returnAscentM: 0,
      returnDescentM: 0,
      peakGradePct: 0,
      steepDistance6PctM: 0,
      steepDistance10PctM: 0,
    };
  }

  // Filter intermediate vertices closer than 3m to previous kept vertex, preserving start & end
  // Walking distance along the path when supplied (keeps switchback ramps honest), else straight-line
  const gap = (a: (typeof samples)[number], b: (typeof samples)[number]): number =>
    a.distanceM !== undefined && b.distanceM !== undefined
      ? b.distanceM - a.distanceM
      : haversineDistanceM(a.lng, a.lat, b.lng, b.lat);

  const kept: typeof samples = [samples[0]];
  for (let i = 1; i < samples.length - 1; i++) {
    const prev = kept[kept.length - 1];
    const curr = samples[i];
    if (gap(prev, curr) >= MIN_SEGMENT_M) {
      kept.push(curr);
    }
  }
  const endSample = samples[samples.length - 1];
  kept.push(endSample);

  // If the last intermediate vertex is < 3m before the preserved end point, drop that intermediate vertex
  if (kept.length >= 3) {
    const penult = kept[kept.length - 2];
    if (gap(penult, endSample) < MIN_SEGMENT_M) {
      kept.splice(kept.length - 2, 1);
    }
  }

  const segDistances: number[] = [0];
  let totalDistanceM = 0;
  for (let i = 1; i < kept.length; i++) {
    const segDist = gap(kept[i - 1], kept[i]);
    segDistances.push(segDist);
    totalDistanceM += segDist;
  }

  const isSubThreeMeterRoute = totalDistanceM < MIN_SEGMENT_M;

  const points: ElevationPoint[] = [];
  let cumulativeDistM = 0;
  let outboundAscentM = 0;
  let outboundDescentM = 0;
  let peakGradePct = 0;
  let steepDistance6PctM = 0;
  let steepDistance10PctM = 0;

  for (let i = 0; i < kept.length; i++) {
    const sample = kept[i];
    if (i === 0) {
      points.push({
        distanceM: 0,
        elevationM: sample.elevationM,
        lng: sample.lng,
        lat: sample.lat,
        gradePct: 0,
        slopePct: 0,
        band: 'flat',
      });
      continue;
    }

    const prev = kept[i - 1];
    const segDist = segDistances[i];
    cumulativeDistM += segDist;

    const gradePct = isSubThreeMeterRoute
      ? 0
      : calculateGradePct(prev.elevationM, sample.elevationM, segDist);
    const slopePct = Math.abs(gradePct);
    const band = classifySlopeBand(slopePct);

    if (!isSubThreeMeterRoute) {
      const deltaElev = sample.elevationM - prev.elevationM;
      if (deltaElev > 0) {
        outboundAscentM += deltaElev;
      } else if (deltaElev < 0) {
        outboundDescentM += Math.abs(deltaElev);
      }

      if (slopePct > peakGradePct) {
        peakGradePct = slopePct;
      }
      if (slopePct > 6) {
        steepDistance6PctM += segDist;
      }
      if (slopePct > 10) {
        steepDistance10PctM += segDist;
      }
    }

    points.push({
      distanceM: cumulativeDistM,
      elevationM: sample.elevationM,
      lng: sample.lng,
      lat: sample.lat,
      gradePct,
      slopePct,
      band,
    });
  }

  return {
    points,
    distanceM: totalDistanceM,
    outboundAscentM,
    outboundDescentM,
    returnAscentM: outboundDescentM,
    returnDescentM: outboundAscentM,
    peakGradePct,
    steepDistance6PctM,
    steepDistance10PctM,
  };
}

/**
 * Produces an outbound or return directional view of a RouteProfile,
 * reversing points, cumulative distance, and segment grades cleanly for 'return'.
 */
export function getDirectionalProfile(
  route: RouteProfile,
  direction: WalkDirection,
): DirectionalRouteView {
  if (direction === 'outbound') {
    return {
      direction: 'outbound',
      distanceM: route.distanceM,
      durationSec: route.durationSec,
      ascentM: route.outboundAscentM,
      descentM: route.outboundDescentM,
      peakGradePct: route.peakGradePct,
      steepDistance6PctM: route.steepDistance6PctM,
      steepDistance10PctM: route.steepDistance10PctM,
      points: route.points.map((p) => ({ ...p })),
    };
  }

  const reversed = [...route.points].reverse();
  const points: ElevationPoint[] = [];
  let cumulativeDistM = 0;

  for (let i = 0; i < reversed.length; i++) {
    const curr = reversed[i];
    if (i === 0) {
      points.push({
        distanceM: 0,
        elevationM: curr.elevationM,
        lng: curr.lng,
        lat: curr.lat,
        gradePct: 0,
        slopePct: 0,
        band: 'flat',
      });
      continue;
    }

    const prev = reversed[i - 1];
    const segDist = prev.distanceM - curr.distanceM;
    cumulativeDistM += segDist;

    const gradePct =
      route.distanceM < MIN_SEGMENT_M
        ? 0
        : calculateGradePct(prev.elevationM, curr.elevationM, segDist);
    const slopePct = Math.abs(gradePct);
    const band = classifySlopeBand(slopePct);

    points.push({
      distanceM: cumulativeDistM,
      elevationM: curr.elevationM,
      lng: curr.lng,
      lat: curr.lat,
      gradePct,
      slopePct,
      band,
    });
  }

  return {
    direction: 'return',
    distanceM: route.distanceM,
    durationSec: route.durationSec,
    ascentM: route.returnAscentM,
    descentM: route.returnDescentM,
    peakGradePct: route.peakGradePct,
    steepDistance6PctM: route.steepDistance6PctM,
    steepDistance10PctM: route.steepDistance10PctM,
    points,
  };
}

function percentile90(sortedAsc: number[]): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil(0.9 * sortedAsc.length) - 1),
  );
  return sortedAsc[idx];
}

interface IndexedSlopeSegment {
  startLng: number;
  startLat: number;
  endLng: number;
  endLat: number;
  midLng: number;
  midLat: number;
  slopePct: number;
}

const GRID_CELL_DEG = 0.002; // ~220 m lat / ~178 m lng
const slopeGridCache = new WeakMap<StreetSlopeGeoJSON, Map<string, IndexedSlopeSegment[]>>();

function getSlopeGrid(slopes: StreetSlopeGeoJSON): Map<string, IndexedSlopeSegment[]> {
  let grid = slopeGridCache.get(slopes);
  if (grid) return grid;
  grid = new Map();
  const addCell = (lng: number, lat: number, seg: IndexedSlopeSegment) => {
    const key = `${Math.floor(lng / GRID_CELL_DEG)},${Math.floor(lat / GRID_CELL_DEG)}`;
    let bucket = grid!.get(key);
    if (!bucket) {
      bucket = [];
      grid!.set(key, bucket);
    }
    if (bucket[bucket.length - 1] !== seg) bucket.push(seg);
  };
  for (const feature of slopes.features) {
    const coords = feature.geometry?.coordinates;
    if (!coords || coords.length === 0) continue;
    if (feature.properties?.steps || feature.properties?.suspect) continue;
    const start = coords[0];
    const end = coords[coords.length - 1];
    const seg: IndexedSlopeSegment = {
      startLng: start[0],
      startLat: start[1],
      endLng: end[0],
      endLat: end[1],
      midLng: (start[0] + end[0]) / 2,
      midLat: (start[1] + end[1]) / 2,
      slopePct: Math.abs(Number(feature.properties?.slopePct) || 0),
    };
    addCell(seg.startLng, seg.startLat, seg);
    addCell(seg.endLng, seg.endLat, seg);
    addCell(seg.midLng, seg.midLat, seg);
  }
  slopeGridCache.set(slopes, grid);
  return grid;
}

/**
 * Computes max and 90th-percentile slope % across CBD street segments within radiusM of (lng, lat).
 */
export function computeImmediateStreetStats(
  lng: number,
  lat: number,
  slopes: StreetSlopeGeoJSON,
  radiusM = 150,
): { maxPct: number; p90Pct: number; segmentCount: number } {
  const matchedSlopes: number[] = [];
  const maxLat = radiusM / 110_000;
  const maxLng = radiusM / 85_000;
  const minCx = Math.floor((lng - maxLng) / GRID_CELL_DEG);
  const maxCx = Math.floor((lng + maxLng) / GRID_CELL_DEG);
  const minCy = Math.floor((lat - maxLat) / GRID_CELL_DEG);
  const maxCy = Math.floor((lat + maxLat) / GRID_CELL_DEG);
  const grid = getSlopeGrid(slopes);
  const seen = new Set<IndexedSlopeSegment>();

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      const bucket = grid.get(`${cx},${cy}`);
      if (!bucket) continue;
      for (const seg of bucket) {
        if (seen.has(seg)) continue;
        seen.add(seg);
        const dStart = haversineDistanceM(lng, lat, seg.startLng, seg.startLat);
        const dEnd = haversineDistanceM(lng, lat, seg.endLng, seg.endLat);
        const dMid = haversineDistanceM(lng, lat, seg.midLng, seg.midLat);
        if (Math.min(dStart, dEnd, dMid) <= radiusM) {
          matchedSlopes.push(seg.slopePct);
        }
      }
    }
  }

  if (matchedSlopes.length === 0) {
    return { maxPct: 0, p90Pct: 0, segmentCount: 0 };
  }

  matchedSlopes.sort((a, b) => a - b);
  return {
    maxPct: matchedSlopes[matchedSlopes.length - 1],
    p90Pct: percentile90(matchedSlopes),
    segmentCount: matchedSlopes.length,
  };
}

/**
 * Computes the maximum absolute slope % encountered within the first `windowM` metres of a directional walk.
 */
export function computeFirstDistanceMaxSlope(points: ElevationPoint[], windowM = 150): number {
  if (points.length < 2) return 0;
  let maxSlope = 0;
  let foundInWindow = false;
  for (let i = 1; i < points.length; i++) {
    if (points[i].distanceM > windowM && foundInWindow) break;
    const segSlope = Number.isFinite(points[i].slopePct)
      ? points[i].slopePct
      : Math.abs(points[i].gradePct);
    maxSlope = Math.max(maxSlope, segSlope);
    foundInWindow = true;
    if (points[i].distanceM >= windowM) break;
  }
  return maxSlope;
}

/**
 * Computes the 0..100 Stroller Effort Score, A..F grade, and human-readable verdict.
 */
export function computeStrollerEffortScore(input: {
  immediate150mMaxPct: number;
  immediate150mP90Pct: number;
  returnHomeAscentM: number;
  returnHomePeakPct: number;
  steepDistanceOver6PctM: number;
  steepDistanceOver10PctM: number;
}): { score: number; grade: EffortGrade; verdict: string } {
  // Nearby streets: typical steepness around the door. The 150 m maximum is reported but not
  // scored, because one steep street you never use would otherwise sink every apartment.
  const immediatePenalty = Math.min(20, Math.max(0, input.immediate150mP90Pct - 4) * 2);
  // Climb home, pushing a loaded stroller
  const returnClimbPenalty = Math.min(30, input.returnHomeAscentM * 0.75);
  // Steepness of the walk itself; 8% is NZTA's maximum footpath gradient
  const steepPenalty = Math.min(
    50,
    Math.max(0, input.returnHomePeakPct - 8) +
      (input.steepDistanceOver6PctM / 100) * 4 +
      (input.steepDistanceOver10PctM / 100) * 8,
  );

  const score = Math.round(
    Math.max(0, Math.min(100, 100 - immediatePenalty - returnClimbPenalty - steepPenalty)),
  );

  let grade: EffortGrade;
  let verdict: string;
  if (score >= 85) {
    grade = 'A';
    verdict = 'Effortless stroller walk — flat immediate streets & minimal climb';
  } else if (score >= 70) {
    grade = 'B';
    verdict = 'Easy daily walk — gentle grades & manageable return climb';
  } else if (score >= 55) {
    grade = 'C';
    verdict = 'Moderate effort — noticeable slopes or steady return uphill';
  } else if (score >= 40) {
    grade = 'D';
    verdict = 'Challenging with stroller — steep sections & heavy climb';
  } else {
    grade = 'F';
    verdict = 'Very steep — strenuous uphill push returning home';
  }

  return { score, grade, verdict };
}

/**
 * Computes straight-line distances (meters) from an apartment to preset supermarket destinations.
 */
export function computeSupermarketDistances(
  apartment: Pick<Apartment, 'lng' | 'lat'>,
  destinations: Destination[],
): Array<{ id: string; distanceM: number }> {
  return destinations
    .filter((d) => d.category === 'supermarket')
    .map((d) => ({
      id: d.id,
      distanceM: haversineDistanceM(apartment.lng, apartment.lat, d.lng, d.lat),
    }))
    .sort((a, b) => a.distanceM - b.distanceM);
}

/**
 * Summarizes an apartment's stroller effort using its campus route, supermarket distances,
 * and surrounding CBD street slope segments (falling back to the route's first 150m if outside GeoJSON coverage).
 */
export function summarizeApartmentEffort(
  apartment: Apartment,
  campusRoute: RouteProfile,
  supermarketDistances: Array<{ id: string; distanceM: number }>,
  slopes: StreetSlopeGeoJSON,
): ApartmentEffortSummary {
  const streetStats = computeImmediateStreetStats(apartment.lng, apartment.lat, slopes, 150);
  const hasStreetCoverage = streetStats.segmentCount > 0;

  let immediate150mMaxPct = streetStats.maxPct;
  let immediate150mP90Pct = streetStats.p90Pct;

  if (!hasStreetCoverage) {
    const first150Points = campusRoute.points.filter(
      (p) => p.distanceM > 0 && p.distanceM <= 150,
    );
    const fallbackPoints =
      first150Points.length > 0 ? first150Points : campusRoute.points.slice(1, 2);
    const routeSlopes = fallbackPoints.map((p) => p.slopePct).sort((a, b) => a - b);
    immediate150mMaxPct = routeSlopes.length > 0 ? routeSlopes[routeSlopes.length - 1] : 0;
    immediate150mP90Pct = percentile90(routeSlopes);
  }

  const returnView = getDirectionalProfile(campusRoute, 'return');
  const returnHomeAscentM = returnView.ascentM;
  const returnHomePeakPct = Math.max(0, ...returnView.points.map((p) => p.gradePct));
  const steepDistanceOver6PctM = campusRoute.steepDistance6PctM;
  const steepDistanceOver10PctM = campusRoute.steepDistance10PctM;

  const { score, grade, verdict } = computeStrollerEffortScore({
    immediate150mMaxPct,
    immediate150mP90Pct,
    returnHomeAscentM,
    returnHomePeakPct,
    steepDistanceOver6PctM,
    steepDistanceOver10PctM,
  });

  let nearestSupermarketId = '';
  let nearestSupermarketDistanceM = 0;
  if (supermarketDistances.length > 0) {
    const nearest = supermarketDistances.reduce((best, curr) =>
      curr.distanceM < best.distanceM ? curr : best,
    );
    nearestSupermarketId = nearest.id;
    nearestSupermarketDistanceM = nearest.distanceM;
  }

  return {
    apartmentId: apartment.id,
    score,
    grade,
    verdict,
    immediate150mMaxPct,
    immediate150mP90Pct,
    hasStreetCoverage,
    returnHomeAscentM,
    returnHomePeakPct,
    steepDistanceOver6PctM,
    steepDistanceOver10PctM,
    walkToCampusDistanceM: campusRoute.distanceM,
    walkToCampusDurationSec: campusRoute.durationSec,
    nearestSupermarketId,
    nearestSupermarketDistanceM,
  };
}
