import campusData from '../data/campuses.json';
import { settings } from 'virtual:private-data';
import type { Destination } from '../types/index.ts';

export type Campus = Destination & {
  group: 'university' | 'college';
  /** Page where the address was checked */
  source: string;
};

export const CAMPUSES = campusData as Campus[];
/** Used until the user picks a campus */
export const DEFAULT_CAMPUS_ID =
  CAMPUSES.find((c) => c.id === settings.defaultCampusId)?.id ?? 'uoa-city';

export const CAMPUS_GROUPS: { id: Campus['group']; label: string }[] = [
  { id: 'university', label: 'Universities' },
  { id: 'college', label: 'Polytechnics and colleges' },
];

const KEY = 'terrain-campus';

export function findCampus(id: string | null | undefined): Campus | undefined {
  return CAMPUSES.find((c) => c.id === id);
}

/** A link wins over the campus saved on this device. Older links only carry the campus as their destination. */
export function initialCampusId(params: URLSearchParams, saved: string | null): string {
  return (
    findCampus(params.get('campus')) ??
    findCampus(params.get('dest')) ??
    findCampus(saved) ??
    findCampus(DEFAULT_CAMPUS_ID)!
  ).id;
}

export function readSavedCampus(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // storage blocked
  }
}

export function saveCampus(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Storage blocked: the choice lasts until reload
  }
}
