import { haversineDistanceM } from './gradient';

/**
 * Ministry of Education school directory and enrolment zones, published by Eagle Technology on ArcGIS Online.
 * Both are fetched for the whole central area, so no apartment address is ever sent.
 */
const SERVICE = 'https://services.arcgis.com/XTtANUDT8Va4DLwI/ArcGIS/rest/services';
const DIRECTORY = `${SERVICE}/Schools_Directory_New_Zealand/FeatureServer/0/query`;
const ZONES = `${SERVICE}/NZ_School_Zone_boundaries/FeatureServer/0/query`;
const AREA = '174.66,-36.93,174.86,-36.78';

/** The published zone shapes are simplified, so this close to an edge the answer is not safe to rely on. */
const EDGE_M = 75;
const NEARBY_M = 2500;
const MAX_SCHOOLS = 15;

export type SchoolLevel = 'primary' | 'intermediate' | 'secondary';

export interface School {
  id: number;
  name: string;
  street: string;
  type: string;
  authority: string;
  gender: string;
  roll: number | null;
  website: string;
  lng: number;
  lat: number;
  levels: SchoolLevel[];
}

export interface SchoolZone {
  schoolId: number;
  /** Set when the zone starts in the future */
  effective: number | null;
  polygons: number[][][][];
}

export interface SchoolData {
  schools: School[];
  zones: SchoolZone[];
}

export type ZoneStatus = 'in' | 'edge' | 'out' | 'none';

export interface LocalSchool extends School {
  distanceM: number;
  /** in/out = clear of the boundary, edge = too close to tell, none = no zone published for this school */
  zone: ZoneStatus;
  zoneFrom: number | null;
  /** Set when the apartment is currently in zone, but a published future zone excludes or shrinks past it */
  zoneUntil?: number | null;
}

export function schoolLevels(type: string): SchoolLevel[] {
  const t = type.toLowerCase();
  const allAges = t.includes('composite') && (/year 1\b/.test(t) || !t.includes('year'));
  const levels: SchoolLevel[] = [];
  if (/contributing|primary/.test(t) || allAges) levels.push('primary');
  if (/intermediate|full primary|composite|year 7/.test(t)) levels.push('intermediate');
  if (/secondary|composite/.test(t)) levels.push('secondary');
  return levels;
}

type Properties = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const webUrl = (v: unknown) => {
  const t = text(v);
  return !t ? '' : /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t) ? `https://${t}` : '';
};

export function parseSchools(data: GeoJSON.FeatureCollection): School[] {
  return data.features.flatMap((f) => {
    const p = (f.properties ?? {}) as Properties;
    if (f.geometry?.type !== 'Point' || !text(p.Org_Name) || /closed/i.test(text(p.Status))) return [];
    const [lng, lat] = f.geometry.coordinates;
    const type = text(p.Org_Type);
    return [
      {
        id: Number(p.School_Id),
        name: text(p.Org_Name),
        street: text(p.Add1_Line1),
        type,
        authority: text(p.Authority),
        gender: text(p.CoEd_Status),
        roll: typeof p.Total === 'number' ? p.Total : null,
        website: webUrl(p.URL),
        lng,
        lat,
        levels: schoolLevels(type),
      },
    ];
  });
}

export function parseZones(data: GeoJSON.FeatureCollection, now = Date.now()): SchoolZone[] {
  return data.features.flatMap((f) => {
    const p = (f.properties ?? {}) as Properties;
    const g = f.geometry;
    if (g?.type !== 'Polygon' && g?.type !== 'MultiPolygon') return [];
    const raw = p.Effective_date;
    const date = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : NaN;
    return [
      {
        schoolId: Number(p.School_ID),
        effective: date > now ? date : null,
        polygons: g.type === 'Polygon' ? [g.coordinates] : g.coordinates,
      },
    ];
  });
}

/** Whether a point is inside, and how far it is from the nearest edge in metres. */
export function zonePosition(lng: number, lat: number, polygons: number[][][][]): { inside: boolean; edgeM: number } {
  const ky = 111_195;
  const kx = ky * Math.cos((lat * Math.PI) / 180);
  let inside = false;
  let edgeM = Infinity;
  for (const polygon of polygons) {
    let hit = false; // even-odd over every ring, so holes count as outside
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const ax = (ring[j][0] - lng) * kx;
        const ay = (ring[j][1] - lat) * ky;
        const bx = (ring[i][0] - lng) * kx;
        const by = (ring[i][1] - lat) * ky;
        if (ay > 0 !== by > 0 && ax + ((bx - ax) * -ay) / (by - ay) > 0) hit = !hit;
        const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len2));
        edgeM = Math.min(edgeM, Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)));
      }
    }
    if (hit) inside = true;
  }
  return { inside, edgeM };
}

/** Every school whose zone covers the apartment, then the nearest others. */
export function localSchools(at: { lng: number; lat: number }, data: SchoolData): LocalSchool[] {
  const rank: Record<ZoneStatus, number> = { in: 0, edge: 1, out: 2, none: 2 };
  const all = data.schools.map((school): LocalSchool => {
    let currentZone: ZoneStatus = 'none';
    let futureZone: ZoneStatus = 'none';
    let futureDate: number | null = null;
    for (const z of data.zones) {
      if (z.schoolId !== school.id) continue;
      const { inside, edgeM } = zonePosition(at.lng, at.lat, z.polygons);
      const status: ZoneStatus = edgeM < EDGE_M ? 'edge' : inside ? 'in' : 'out';
      if (z.effective === null) {
        if (currentZone === 'none' || rank[status] < rank[currentZone]) currentZone = status;
      } else if (futureZone === 'none' || rank[status] < rank[futureZone]) {
        futureZone = status;
        futureDate = z.effective;
      }
    }
    let zone: ZoneStatus = currentZone;
    let zoneFrom: number | null = null;
    let zoneUntil: number | null = null;
    if (currentZone === 'none' && futureZone !== 'none') {
      zone = futureZone;
      zoneFrom = futureDate;
    } else if (futureZone !== 'none' && rank[futureZone] < rank[currentZone]) {
      zone = futureZone;
      zoneFrom = futureDate;
    } else if (currentZone === 'in' && futureZone !== 'none' && rank[futureZone] > rank[currentZone]) {
      zoneUntil = futureDate;
    }
    return {
      ...school,
      zone,
      zoneFrom,
      ...(zoneUntil ? { zoneUntil } : {}),
      distanceM: haversineDistanceM(at.lng, at.lat, school.lng, school.lat),
    };
  });
  all.sort((a, b) => rank[a.zone] - rank[b.zone] || a.distanceM - b.distanceM);
  const zoned = all.filter((s) => rank[s.zone] < 2);
  const nearby = all.filter((s) => rank[s.zone] === 2 && s.distanceM <= NEARBY_M);
  return [...zoned, ...nearby.slice(0, Math.max(0, MAX_SCHOOLS - zoned.length))];
}

async function query(url: string, outFields: string): Promise<GeoJSON.FeatureCollection> {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: AREA,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields,
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  const response = await fetch(`${url}?${params}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  // ArcGIS reports errors and cut-off results inside a normal 200 response
  if (data.error || !Array.isArray(data.features)) throw new Error('Unexpected school data');
  if (data.exceededTransferLimit || data.properties?.exceededTransferLimit) throw new Error('School data was cut off');
  return data;
}

let pending: Promise<SchoolData> | null = null;

export function loadSchools(): Promise<SchoolData> {
  pending ??= Promise.all([
    query(DIRECTORY, 'School_Id,Org_Name,Add1_Line1,Org_Type,Authority,CoEd_Status,Total,URL,Status'),
    query(ZONES, 'School_ID,School_name,Effective_date'),
  ])
    .then(([directory, zones]) => {
      const data = { schools: parseSchools(directory), zones: parseZones(zones) };
      if (data.schools.length === 0 || data.zones.length === 0) throw new Error('No school data');
      return data;
    })
    .catch((err) => {
      pending = null; // allow another try
      throw err;
    });
  return pending;
}
