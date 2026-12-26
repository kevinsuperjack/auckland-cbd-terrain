import type { GeocodingResult } from '../types/index.ts';

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
const AUCKLAND_CBD_VIEWBOX = '174.745,-36.838,174.782,-36.866';
const MIN_PACE_DELAY_MS = 1100;
const SEARCH_DOWN = 'Address search is not available right now. Try again in a minute.';

interface NominatimItem {
  display_name?: string;
  name?: string;
  lat?: string | number;
  lon?: string | number;
  address?: {
    house_number?: string;
    road?: string;
    suburb?: string;
    city?: string;
  };
}

/** The area the map can show. Coordinates outside it are typos, or latitude and longitude swapped. */
export function isInAuckland(lat: number, lng: number): boolean {
  return lat > -36.9 && lat < -36.8 && lng > 174.7 && lng < 174.84;
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.toLowerCase().includes('aborted'))
  );
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function normalizeNominatimItem(item: NominatimItem, fallbackQuery: string): GeocodingResult | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }

  const displayName = (item.display_name || item.name || fallbackQuery).trim();
  const parts = displayName
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const streetAddress =
    item.address?.house_number && item.address?.road
      ? `${item.address.house_number} ${item.address.road}`
      : item.address?.road || parts.slice(0, 2).join(', ') || displayName;

  const shortLabel = (item.name && item.name.trim()) || parts[0] || streetAddress;

  return {
    displayName,
    shortLabel,
    address: streetAddress,
    lat,
    lng,
  };
}

/**
 * Searches Nominatim bounded to the Auckland CBD bounding box.
 * Returns [] immediately if query has fewer than 3 non-whitespace characters.
 */
export async function searchAucklandCbdAddress(
  query: string,
  signal?: AbortSignal,
): Promise<GeocodingResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) {
    return [];
  }

  if (signal?.aborted) {
    throw createAbortError();
  }

  if (typeof fetch === 'undefined') {
    return [];
  }

  const url =
    `${NOMINATIM_SEARCH_URL}?format=jsonv2&q=${encodeURIComponent(trimmed)}` +
    `&viewbox=${AUCKLAND_CBD_VIEWBOX}&bounded=1&countrycodes=nz&limit=6&addressdetails=1`;

  try {
    const response = await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(SEARCH_DOWN);
    }

    const data = (await response.json()) as unknown;
    if (!Array.isArray(data)) {
      return [];
    }

    const results: GeocodingResult[] = [];
    for (const raw of data) {
      const normalized = normalizeNominatimItem(raw as NominatimItem, trimmed);
      if (normalized) {
        results.push(normalized);
      }
    }
    return results;
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      throw err instanceof Error ? err : createAbortError();
    }
    throw new Error(SEARCH_DOWN);
  }
}

/**
 * Sequentially geocodes an array of address queries with >= 1100ms pacing between network calls
 * to respect Nominatim's public rate limits during CSV/JSON batch imports.
 */
export async function geocodeBatchWithPacing(
  queries: string[],
  onProgress?: (completed: number, total: number, result: GeocodingResult | null) => void,
  signal?: AbortSignal,
  paceDelayMs = MIN_PACE_DELAY_MS,
): Promise<(GeocodingResult | null)[]> {
  const effectiveDelayMs = Math.max(MIN_PACE_DELAY_MS, paceDelayMs);
  const results: (GeocodingResult | null)[] = [];
  let hasMadeNetworkCall = false;

  for (let i = 0; i < queries.length; i++) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const query = queries[i].trim();
    if (query.length < 3) {
      results.push(null);
      onProgress?.(i + 1, queries.length, null);
      continue;
    }

    if (hasMadeNetworkCall) {
      await sleepAbortable(effectiveDelayMs, signal);
    }

    hasMadeNetworkCall = true;
    const matches = await searchAucklandCbdAddress(query, signal).catch((err) => {
      if (signal?.aborted) throw err;
      return []; // one failed lookup should not lose the rest of the import
    });
    const best = matches[0] ?? null;
    results.push(best);
    onProgress?.(i + 1, queries.length, best);
  }

  return results;
}
