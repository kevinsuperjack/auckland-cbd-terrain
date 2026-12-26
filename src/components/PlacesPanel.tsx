import React, { useEffect, useMemo, useState } from 'react';
import { Bike, Footprints, Mountain, Search, Waves, X } from 'lucide-react';
import { childcareAsPlace, loadChildcare } from '../lib/childcare';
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
  onInteract: () => void;
}> = ({ places, volcanoesOn, onToggleVolcanoes, bikesOn, onToggleBikes, floodOn, onToggleFlood, onInteract }) => {
  const { filter, setFilter } = places;
  const choose = (id: PlaceCategory) => {
    setFilter({ ...EMPTY_FILTER, category: filter.category === id ? null : id, maxMinutes: filter.maxMinutes });
    onInteract();
  };
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="pointer-events-auto relative w-full md:w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <input
          type="text"
          value={filter.query}
          onChange={(e) => {
            setFilter({ ...filter, query: e.target.value });
            onInteract();
          }}
          placeholder="Search places, e.g. sushi"
          aria-label="Search places near the selected apartment"
          className="h-11 w-full rounded-xl border border-slate-700/80 bg-slate-950/90 pl-9 pr-10 text-sm text-slate-100 placeholder-slate-400 shadow-xl"
        />
        {places.active && (
          <button
            type="button"
            onClick={() => {
              places.clear();
              onInteract();
            }}
            aria-label="Clear place search"
            className="absolute right-0 top-0 flex h-11 w-10 items-center justify-center text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div
        role="group"
        aria-label="Place categories"
        onWheel={(e) => {
          e.currentTarget.scrollLeft += e.deltaY; // a mouse has no sideways swipe
        }}
        className="chip-row pointer-events-auto -mx-3 flex max-w-[calc(100%+1.5rem)] gap-1.5 overflow-x-auto px-3 py-1"
      >
        <button type="button" aria-pressed={bikesOn} onClick={onToggleBikes} className={chip(bikesOn)}>
          <Bike className="h-3.5 w-3.5 text-teal-700" aria-hidden />
          Bike lanes
        </button>
        <button type="button" aria-pressed={floodOn} onClick={onToggleFlood} className={chip(floodOn)}>
          <Waves className="h-3.5 w-3.5 text-blue-700" aria-hidden />
          Flood maps
        </button>
        <button type="button" aria-pressed={volcanoesOn} onClick={onToggleVolcanoes} className={chip(volcanoesOn)}>
          <Mountain className="h-3.5 w-3.5 text-red-600" aria-hidden />
          Volcanoes
        </button>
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
    on ? 'border-sky-300 bg-sky-200 text-slate-950' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
  }`;

export const PlacesResults: React.FC<{
  places: PlacesState;
  fromName: string;
  selectedId: string;
  /** Another details card is open, so the phone sheet steps aside */
  covered: boolean;
  onSelect: (id: string) => void;
}> = ({ places, fromName, selectedId, covered, onSelect }) => {
  const { filter, setFilter, results, kinds } = places;
  if (!places.active) return null;
  const title = PLACE_CATEGORIES.find((c) => c.id === filter.category)?.label ?? 'Places';
  return (
    <section
      aria-label="Place results"
      className={`${selectedId || covered ? 'hidden md:flex [@media(max-height:500px)]:!hidden' : 'flex'} absolute inset-x-0 bottom-0 z-10 max-h-[46%] flex-col rounded-t-2xl border border-slate-700 bg-slate-950/95 text-slate-100 shadow-2xl md:bottom-3 md:left-3 md:right-auto md:top-[7.75rem] md:max-h-none md:w-80 md:rounded-xl`}
    >
      <div className="border-b border-slate-800 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold" aria-live="polite">
            {places.loading ? 'Loading places…' : `${results.length} ${title.toLowerCase()}`}
          </h2>
          <button type="button" onClick={places.clear} aria-label="Close place results" className="flex h-8 w-8 items-center justify-center rounded hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="truncate text-xs text-slate-400">Step-free walk from {fromName}</p>
        <div className="mt-1.5 flex gap-2">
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
        <ul className="min-h-0 flex-1 divide-y divide-slate-800 overflow-y-auto">
          {results.slice(0, LIST_LIMIT).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p.id)}
                className={`flex w-full items-start justify-between gap-3 px-3 py-2 text-left hover:bg-slate-800/80 ${selectedId === p.id ? 'bg-sky-950' : ''}`}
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
    </section>
  );
};
