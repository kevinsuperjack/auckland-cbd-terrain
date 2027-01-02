import React, { useEffect, useMemo, useState } from 'react';
import { Bike, Footprints, Mountain, Search, Waves, X } from 'lucide-react';
import { childcareAsPlace, loadChildcare } from '../lib/childcare';
import { LIST_DETENTS, Sheet, SIDE_PANEL, type ListSheet } from './Sheet';
import type { StreetNetwork } from '../lib/network';
import { snapAddress } from '../lib/network';
import {
  filterPlaces,
  parsePlaces,
  PLACE_CATEGORIES,
  walkMinutes,
  withWalkDistances,
  type Place,
  type PlaceCategory,
  type PlaceFilter,
  type PlaceResult,
} from '../lib/places';

const EMPTY_FILTER: PlaceFilter = { category: null, query: '', kind: '', maxMinutes: 0 };
const LIST_LIMIT = 60;

/** Place data loads the first time someone searches, then stays in memory. */
export function usePlaces(
  network: StreetNetwork | null,
  origin: { lng: number; lat: number; address: string } | null,
) {
  const [filter, setFilter] = useState<PlaceFilter>(EMPTY_FILTER);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const active = filter.category !== null || filter.query.trim().length >= 2;

  useEffect(() => {
    if (!active || places) return;
    const controller = new AbortController();
    setFailed(false);
    const request = fetch('./data/places.json', { signal: controller.signal }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    Promise.all([request, loadChildcare()])
      .then(([data, childcare]) => {
        if (!controller.signal.aborted) setPlaces([...parsePlaces(data), ...childcare.map(childcareAsPlace)]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [active, places, attempt]);

  const measured = useMemo<PlaceResult[]>(() => {
    if (!places) return [];
    const from = network && origin ? snapAddress(network, origin) : null;
    // Some listed centres are outside the mapped streets, so "no step-free route" would be wrong for them
    return withWalkDistances(places, network, from).filter((p) => p.category !== 'childcare' || p.walkM !== null);
  }, [places, network, origin]);

  const results = useMemo(() => (active ? filterPlaces(measured, filter) : []), [active, measured, filter]);
  const kinds = useMemo(() => {
    if (!filter.category) return [];
    const count = new Map<string, number>();
    for (const p of measured) if (p.category === filter.category) count.set(p.kind, (count.get(p.kind) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]);
  }, [measured, filter.category]);

  // The map moves when the category changes, or once typing pauses
  const query = filter.query.trim();
  const wantedKey = active ? `${filter.category ?? ''}:${query}` : '';
  const [viewKey, setViewKey] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setViewKey(wantedKey), query ? 600 : 0);
    return () => window.clearTimeout(timer);
  }, [wantedKey, query]);

  return {
    viewKey,
    filter,
    setFilter,
    clear: () => setFilter(EMPTY_FILTER),
    retry: () => setAttempt((n) => n + 1),
    active,
    loading: active && !places && !failed,
    failed: active && failed,
    results,
    kinds,
    all: measured,
  };
}

type PlacesState = ReturnType<typeof usePlaces>;

export const PlacesBar: React.FC<{
  places: PlacesState;
  volcanoesOn: boolean;
  onToggleVolcanoes: () => void;
  bikesOn: boolean;
  onToggleBikes: () => void;
  floodOn: boolean;
  onToggleFlood: () => void;
  /** `searching` is false when the search was just cleared */
  onInteract: (searching: boolean) => void;
}> = ({ places, volcanoesOn, onToggleVolcanoes, bikesOn, onToggleBikes, floodOn, onToggleFlood, onInteract }) => {
  const { filter, setFilter } = places;
  const choose = (id: PlaceCategory) => {
    setFilter({ ...EMPTY_FILTER, category: filter.category === id ? null : id, maxMinutes: filter.maxMinutes });
    onInteract(filter.category !== id);
  };
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="pointer-events-auto relative w-full md:w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <input
          id="places-search"
          name="placesSearch"
          type="text"
          value={filter.query}
          onChange={(e) => {
            setFilter({ ...filter, query: e.target.value });
            onInteract(e.target.value.trim().length >= 2 || filter.category !== null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur(); // puts the phone keyboard away
          }}
          enterKeyHint="search"
          placeholder="Search places, e.g. sushi"
          aria-label="Search places near the selected apartment"
          className="h-11 w-full rounded-xl border border-slate-700/80 bg-slate-950/90 pl-9 pr-10 text-sm text-slate-100 placeholder-slate-400 shadow-xl"
        />
        {places.active && (
          <button
            type="button"
            onClick={() => {
              places.clear();
              onInteract(false);
            }}
            aria-label="Clear place search"
            className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      <div
        role="group"
        aria-label="Map overlays and place categories"
        onWheel={(e) => {
          e.currentTarget.scrollLeft += e.deltaY; // a mouse has no sideways swipe
        }}
        className="chip-row pointer-events-auto -mx-3 flex max-w-[calc(100%+1.5rem)] items-center gap-1.5 overflow-x-auto px-3 pr-8 py-1 [mask-image:linear-gradient(to_right,black_0,black_calc(100%-24px),transparent_100%)]"
      >
        <button type="button" aria-pressed={bikesOn} onClick={onToggleBikes} className={chip(bikesOn)}>
          <Bike className={`h-3.5 w-3.5 ${bikesOn ? '' : 'text-teal-300'}`} aria-hidden />
          Bike lanes
        </button>
        <button type="button" aria-pressed={floodOn} onClick={onToggleFlood} className={chip(floodOn)}>
          <Waves className={`h-3.5 w-3.5 ${floodOn ? '' : 'text-blue-300'}`} aria-hidden />
          Flood maps
        </button>
        <button type="button" aria-pressed={volcanoesOn} onClick={onToggleVolcanoes} className={chip(volcanoesOn)}>
          <Mountain className={`h-3.5 w-3.5 ${volcanoesOn ? '' : 'text-red-300'}`} aria-hidden />
          Volcanoes
        </button>
        <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-slate-600/80" />
        {PLACE_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={filter.category === c.id}
            onClick={() => choose(c.id)}
            className={chip(filter.category === c.id)}
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} aria-hidden />
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
};

const chip = (on: boolean) =>
  `flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-semibold shadow-md ${
    on ? 'border-sky-300 bg-sky-300 text-slate-950' : 'border-slate-700/80 bg-slate-950/90 text-slate-100 hover:bg-slate-800'
  }`;

export const PlacesResults: React.FC<{
  places: PlacesState;
  fromName: string;
  selectedId: string;
  /** Another details card is open, so the phone sheet steps aside */
  covered: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  sheet: ListSheet;
}> = ({ places, fromName, selectedId, covered, onSelect, onClose, sheet }) => {
  const { filter, setFilter, results, kinds } = places;
  if (!places.active) return null;
  const title = PLACE_CATEGORIES.find((c) => c.id === filter.category)?.label ?? 'Places';
  return (
    <Sheet
      {...sheet}
      open={sheet.open && !selectedId && !covered}
      detents={LIST_DETENTS}
      label="Place results"
      title={places.loading ? 'Loading places…' : `${results.length} ${title.toLowerCase()}`}
      sub={`Step-free walk from ${fromName}`}
      closeLabel="Close place results"
      onClose={onClose}
      desktopClass={`${SIDE_PANEL} ${selectedId || covered ? '[@media(max-height:500px)]:!hidden' : ''}`}
      desktopHeader
      desktopBodyClass="min-h-0 flex-1 overflow-y-auto"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {places.loading ? 'Loading places…' : `${results.length} ${title.toLowerCase()} found`}
      </p>
      <div className="border-b border-slate-800 px-4 py-2 md:px-3">
        <div className="flex gap-2">
          <select
            value={filter.maxMinutes}
            onChange={(e) => setFilter({ ...filter, maxMinutes: Number(e.target.value) })}
            aria-label="Maximum walking time"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
          >
            <option value={0}>Any distance</option>
            <option value={5}>Within 5 min</option>
            <option value={10}>Within 10 min</option>
            <option value={15}>Within 15 min</option>
          </select>
          {kinds.length > 1 && (
            <select
              value={filter.kind}
              onChange={(e) => setFilter({ ...filter, kind: e.target.value })}
              aria-label="Type"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs capitalize"
            >
              <option value="">All types</option>
              {kinds.map(([kind, n]) => (
                <option key={kind} value={kind}>
                  {kind} ({n})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {places.failed ? (
        <div role="alert" className="p-3 text-sm text-amber-200">
          Places did not load.{' '}
          <button type="button" onClick={places.retry} className="font-semibold underline">
            Try again
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-slate-800">
          {results.slice(0, LIST_LIMIT).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p.id)}
                className={`flex w-full items-start justify-between gap-3 px-4 py-2 md:px-3 text-left hover:bg-slate-800/80 ${selectedId === p.id ? 'bg-sky-950' : ''}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{p.name}</span>
                  <span className="block truncate text-xs text-slate-400">
                    <span className="capitalize">{p.kind}</span>
                    {p.address ? ` · ${p.address}` : ''}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-sky-200">
                  {p.walkM === null ? (
                    <span className="font-normal text-slate-400">No step-free route</span>
                  ) : (
                    <>
                      <Footprints className="h-3.5 w-3.5" aria-hidden />
                      {walkMinutes(p.walkM)} min
                    </>
                  )}
                </span>
              </button>
            </li>
          ))}
          {!places.loading && results.length === 0 && (
            <li className="p-3 text-sm text-slate-400">Nothing matches. Try a longer walk or a different word.</li>
          )}
          {results.length > LIST_LIMIT && (
            <li className="p-3 text-xs text-slate-400">Showing the nearest {LIST_LIMIT}. All {results.length} are on the map.</li>
          )}
        </ul>
      )}
    </Sheet>
  );
};
