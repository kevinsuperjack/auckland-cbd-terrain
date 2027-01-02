export const STATUSES = [
  { id: 'none', label: 'Not started' },
  { id: 'shortlist', label: 'Shortlisted' },
  { id: 'booked', label: 'Viewing booked' },
  { id: 'viewed', label: 'Viewed' },
  { id: 'applied', label: 'Applied' },
  { id: 'out', label: 'Ruled out' },
] as const;
export type ViewingStatus = (typeof STATUSES)[number]['id'];

export const RATINGS = [
  { id: 'good', label: 'Good' },
  { id: 'ok', label: 'OK' },
  { id: 'bad', label: 'Bad' },
] as const;
export type Rating = (typeof RATINGS)[number]['id'];

export const CHECKS = [
  { id: 'noise', label: 'Street noise', hint: 'Listen with the windows shut' },
  { id: 'damp', label: 'Damp and mould', hint: 'Look at bathroom ceilings and behind curtains' },
  { id: 'sun', label: 'Sun and daylight', hint: 'Which way do the main windows face?' },
  { id: 'lift', label: 'Lift', hint: 'Does the stroller fit? Is there a second lift?' },
  { id: 'entry', label: 'Stroller access', hint: 'No steps from the street to the front door' },
  { id: 'storage', label: 'Stroller storage', hint: 'Space inside or a locker' },
  { id: 'heating', label: 'Heating and airflow', hint: 'Fixed heater, extractor fans, windows that open' },
  { id: 'safety', label: 'Child safety', hint: 'Balcony rail, window catches' },
  { id: 'condition', label: 'Overall condition', hint: 'Appliances, carpet, water pressure' },
] as const;
export type CheckId = (typeof CHECKS)[number]['id'];

export const RED_FLAGS = [
  { id: 'lobby-steps', label: 'Lobby steps' },
  { id: 'tiny-lift', label: 'Tiny lift' },
  { id: 'damp-smell', label: 'Damp / musty' },
  { id: 'no-stroller-space', label: 'No stroller space' },
  { id: 'street-noise', label: 'Street noise' },
  { id: 'dark-south', label: 'Dark / south-facing' },
] as const;
export type RedFlagId = (typeof RED_FLAGS)[number]['id'];

export interface Viewing {
  status: ViewingStatus;
  /** Local date and time as typed, e.g. 2027-01-08T14:30 */
  viewingAt: string;
  ratings: Partial<Record<CheckId, Rating>>;
  redFlags: RedFlagId[];
  healthyHomes: boolean;
  notes: string;
  photoIds: string[];
  updatedAt: number;
}
export type Viewings = Record<string, Viewing>;

export const EMPTY_VIEWING: Viewing = {
  status: 'none', viewingAt: '', ratings: {}, redFlags: [], healthyHomes: false, notes: '', photoIds: [], updatedAt: 0,
};

const VALID_VIEWING_AT = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/;
const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype']);

/** Accepts anything, returns only well-formed records: files and browser storage can be old or damaged. */
export function cleanViewings(raw: unknown): Viewings {
  const out: Viewings = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || FORBIDDEN_IDS.has(id)) continue;
    const v = value as Record<string, unknown>;
    const given = (v.ratings && typeof v.ratings === 'object' ? v.ratings : {}) as Record<string, unknown>;
    const ratings: Viewing['ratings'] = {};
    for (const c of CHECKS) {
      const rating = RATINGS.find((r) => r.id === given[c.id]);
      if (rating) ratings[c.id] = rating.id;
    }
    const rawAt = typeof v.viewingAt === 'string' ? v.viewingAt.slice(0, 16) : '';
    const validAt = VALID_VIEWING_AT.test(rawAt) && !Number.isNaN(Date.parse(rawAt)) ? rawAt : '';
    const validFlags = new Set<string>(RED_FLAGS.map((f) => f.id));
    const redFlags = Array.isArray(v.redFlags)
      ? [...new Set(v.redFlags.filter((f): f is RedFlagId => typeof f === 'string' && validFlags.has(f)))]
      : [];
    out[id] = {
      status: STATUSES.find((s) => s.id === v.status)?.id ?? 'none',
      viewingAt: validAt,
      ratings,
      redFlags,
      healthyHomes: v.healthyHomes === true,
      notes: typeof v.notes === 'string' ? v.notes.slice(0, 20_000) : '',
      photoIds: Array.isArray(v.photoIds)
        ? v.photoIds.filter((p): p is string => typeof p === 'string' && p.length > 0 && p.length <= 128).slice(0, 50)
        : [],
      updatedAt: typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) ? v.updatedAt : 0,
    };
  }
  return out;
}

/** For each apartment the newer record wins; photos and red flags from both are kept. */
export function mergeViewings(mine: Viewings, theirs: Viewings): Viewings {
  const out = { ...mine };
  for (const [id, b] of Object.entries(theirs)) {
    const a = mine[id];
    if (!a) out[id] = b;
    else {
      out[id] = {
        ...(b.updatedAt > a.updatedAt ? b : a),
        photoIds: [...new Set([...a.photoIds, ...b.photoIds])],
      };
    }
  }
  return out;
}

export function countRatings(v: Viewing): Record<Rating, number> & { answered: number } {
  const all = Object.values(v.ratings);
  const n = (r: Rating) => all.filter((x) => x === r).length;
  return { good: n('good'), ok: n('ok'), bad: n('bad'), answered: all.length };
}

export const isStarted = (v: Viewing | undefined): v is Viewing =>
  !!v &&
  (v.status !== 'none' ||
    !!v.viewingAt ||
    !!v.notes ||
    v.healthyHomes ||
    v.redFlags.length > 0 ||
    v.photoIds.length > 0 ||
    Object.keys(v.ratings).length > 0);

const ORDER: ViewingStatus[] = ['applied', 'shortlist', 'viewed', 'booked', 'none', 'out'];
/** Applied and shortlisted first, ruled out last; more good answers first within a group. */
export function compareViewings(a: Viewing, b: Viewing): number {
  const score = (v: Viewing) => countRatings(v).good - countRatings(v).bad;
  return ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || score(b) - score(a);
}

export function viewingTime(at: string): string {
  const d = new Date(at);
  return at && !Number.isNaN(d.getTime())
    ? d.toLocaleString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '';
}

const KEY = 'terrain-viewings-v1';
export function readViewings(): Viewings {
  try {
    return cleanViewings(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return {};
  }
}
/** False when the browser refuses to store it, so the person can be told. */
export function writeViewings(v: Viewings): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}
export const VIEWINGS_KEY = KEY;
