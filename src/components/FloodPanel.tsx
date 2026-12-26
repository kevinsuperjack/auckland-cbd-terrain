import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Waves, X } from 'lucide-react';
import { findingText, FLOOD_LEVEL, FLOOD_STYLE, loadFlood, type FloodData, type FloodLevel, type FloodResult } from '../lib/flood';

export function useFlood() {
  const [data, setData] = useState<FloodData | null>(null);
  const [failed, setFailed] = useState(false);
  const retry = useCallback(() => {
    setFailed(false);
    loadFlood().then(setData, () => setFailed(true));
  }, []);
  useEffect(retry, [retry]);
  return { data, failed, retry };
}

/** undefined = still loading, null = outside the mapped area */
export type FloodResults = Record<string, FloodResult | null>;

export const FloodLine: React.FC<{ result: FloodResult | null | undefined; failed: boolean; onOpen: () => void }> = ({ result, failed, onOpen }) => (
  <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-300">
    <Waves className="mt-px h-3.5 w-3.5 shrink-0 text-blue-300" aria-hidden />
    <span>
      {result ? (
        <>
          <span className={`font-semibold ${FLOOD_LEVEL[result.level].style}`}>{FLOOD_LEVEL[result.level].label}.</span>{' '}
          {result.findings.length > 0 && `${result.findings.map(findingText).join('; ')}. `}
        </>
      ) : (
        <span className="text-slate-400">
          {failed ? 'Flood maps did not load. ' : result === null ? 'Outside the flood maps loaded here. ' : 'Loading flood maps… '}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
        className="block font-semibold text-sky-300 hover:underline"
      >
        Show on map
      </button>
    </span>
  </p>
);

const ORDER: FloodLevel[] = ['inside', 'close', 'clear'];

export const FloodPanel: React.FC<{
  apartments: { id: string; name: string }[];
  results: FloodResults;
  ready: boolean;
  failed: boolean;
  onRetry: () => void;
  selectedId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}> = ({ apartments, results, ready, failed, onRetry, selectedId, onSelect, onClose }) => {
  const rows = useMemo(
    () =>
      apartments
        .flatMap((a) => {
          const r = results[a.id];
          return r ? [{ ...a, r }] : [];
        })
        .sort(
          (a, b) =>
            ORDER.indexOf(a.r.level) - ORDER.indexOf(b.r.level) ||
            (a.r.findings[0]?.distanceM ?? 0) - (b.r.findings[0]?.distanceM ?? 0) ||
            a.name.localeCompare(b.name),
        ),
    [apartments, results],
  );
  return (
    <section
      aria-label="Flood maps"
      className="absolute inset-x-0 bottom-0 z-10 flex max-h-[42%] flex-col rounded-t-2xl border border-slate-700 bg-slate-950/95 text-slate-100 shadow-2xl md:bottom-3 md:left-3 md:right-auto md:top-[7.75rem] md:max-h-none md:w-80 md:rounded-xl"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <h2 className="text-sm font-bold">Flood maps</h2>
        <button type="button" onClick={onClose} aria-label="Hide flood maps" className="flex h-8 w-8 items-center justify-center rounded hover:bg-slate-800">
          <X className="h-4 w-4" />
        </button>
      </div>
      {ready && (
        <ul aria-label="Colour key" className="flex flex-wrap gap-x-3 gap-y-1 border-b border-slate-800 px-3 py-2 text-[11px] text-slate-300">
          {Object.entries(FLOOD_STYLE).map(([kind, s]) => (
            <li key={kind} className="flex items-center gap-1.5">
              <span className={`w-3.5 rounded-sm ring-1 ring-white/70 ${kind === 'flow' ? 'h-1' : 'h-2.5'}`} style={{ backgroundColor: s.color }} aria-hidden />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {failed ? (
        <p role="alert" className="p-3 text-sm text-amber-200">
          Auckland Council's flood maps did not load.{' '}
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Try again
          </button>
        </p>
      ) : !ready ? (
        <p role="status" className="p-3 text-sm text-slate-400">Loading…</p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-slate-800 overflow-y-auto">
          {rows.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                aria-pressed={selectedId === a.id}
                onClick={() => onSelect(a.id)}
                className={`w-full px-3 py-2 text-left hover:bg-slate-800/80 ${selectedId === a.id ? 'bg-sky-950' : ''}`}
              >
                <span className="block text-sm font-semibold">{a.name}</span>
                <span className={`block text-xs ${FLOOD_LEVEL[a.r.level].style}`}>{FLOOD_LEVEL[a.r.level].label}</span>
                {a.r.findings.map((f) => (
                  <span key={f.kind} className="block text-xs text-slate-300">{findingText(f)}</span>
                ))}
              </button>
            </li>
          ))}
          <li className="space-y-2 p-3 text-xs text-slate-300">
            <p>
              These maps show where water may go in a very heavy storm, the kind with a 1 in 100 chance each year. They do not describe one building:
              its floor height, basement and drains are not included. Distances are from the map pin, not the building's edge.
            </p>
            <p>Before you sign, ask about past flooding, the car park and the storage level.</p>
            <p className="text-slate-400">
              Source: Auckland Council.{' '}
              <a
                href="https://aucklandcouncil.govt.nz/en/environment/looking-after-aucklands-water/flooding-blockages/check-flood-risks-before-buy-build.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-300 hover:underline"
              >
                Check an address with the council
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </p>
          </li>
        </ul>
      )}
    </section>
  );
};
