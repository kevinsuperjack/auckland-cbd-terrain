import type { Apartment } from '../types';

export interface MergeResult {
  apartments: Apartment[];
  added: number;
  updated: number;
  firstId: string;
}

export const apartmentMatchKey = (a: Pick<Apartment, 'name' | 'address'>) =>
  `${a.name}|${a.address}`.toLowerCase().replace(/\s+/g, ' ').trim();
const keyOf = apartmentMatchKey;
const PLACEHOLDERS = new Set<unknown>(['', 0, undefined, null, 'UNKNOWN', 'Unknown', 'Unspecified', 'Imported']);

/**
 * Adds imported apartments. A row with the same name and address updates the existing apartment, and blank
 * cells never wipe what is already there. Two units with the same name in one file both stay.
 */
export function mergeApartments(existing: Apartment[], incoming: Apartment[]): MergeResult {
  const apartments = [...existing];
  const usedIds = new Set(existing.map((a) => a.id));
  const taken = new Set<number>();
  let added = 0;
  let updated = 0;
  let firstId = '';
  for (const next of incoming) {
    const at = existing.findIndex((a, i) => !taken.has(i) && keyOf(a) === keyOf(next));
    let id: string;
    if (at >= 0) {
      taken.add(at);
      const { id: _id, isCustom: _custom, portalLabel: _portal, ...fields } = next;
      const filled = Object.fromEntries(Object.entries(fields).filter(([, v]) => !PLACEHOLDERS.has(v)));
      const merged = { ...existing[at], ...filled };
      // A new link has not been checked yet
      if (merged.listingUrl !== existing[at].listingUrl) {
        delete merged.listingCheckedOn;
        delete merged.listingGone;
      }
      apartments[at] = merged;
      id = existing[at].id;
      updated++;
    } else {
      id = next.id;
      for (let n = 2; usedIds.has(id); n++) id = `${next.id}-${n}`;
      usedIds.add(id);
      apartments.push({ ...next, id });
      added++;
    }
    firstId ||= id;
  }
  return { apartments, added, updated, firstId };
}
