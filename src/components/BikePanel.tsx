import React, { useMemo } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { lanesNear, type BikeLane, type BikeLanes } from '../lib/bikeLanes';

const KIND: Record<BikeLane['kind'], string> = {
  bikes: 'Bike lane',
  shared: 'Shared by bikes and walkers',
  both: 'Part bike lane, part shared with walkers',
};

const distance = (m: number) =>
  m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;

export const BikePanel: React.FC<{
  data: BikeLanes | null;
  failed: boolean;
  onRetry: () => void;
  from: { name: string; lng: number; lat: number } | null;
  selected: string;
  onSelect: (name: string) => void;
  onClose: () => void;
}> = ({ data, failed, onRetry, from, selected, onSelect, onClose }) => {
  const lanes = useMemo(() => (data && from ? lanesNear(data.lanes, from) : []), [data, from]);
  return (
    <section
      aria-label="Bike lanes"
      className="absolute inset-x-0 bottom-0 z-10 flex max-h-[42%] flex-col rounded-t-2xl border border-slate-700 bg-slate-950/95 text-slate-100 shadow-2xl md:bottom-3 md:left-3 md:right-auto md:top-[7.75rem] md:max-h-none md:w-80 md:rounded-xl"
    >
      <div className="border-b border-slate-800 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">{data ? `${lanes.length} named bike lanes and paths` : 'Bike lanes'}</h2>
          <button type="button" onClick={onClose} aria-label="Hide bike lanes" className="flex h-8 w-8 items-center justify-center rounded hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-xs text-slate-400">Nearest to {from?.name} first, in a straight line</p>
      </div>
      {failed ? (
        <p role="alert" className="p-3 text-sm text-amber-200">
          Bike lanes did not load.{' '}
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Try again
          </button>
        </p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-slate-800 overflow-y-auto">
          {!data && <li className="p-3 text-sm text-slate-400">Loading…</li>}
          {lanes.map((l) => (
            <li key={l.name}>
              <button
                type="button"
                aria-pressed={selected === l.name}
                onClick={() => onSelect(l.name)}
                className={`flex w-full items-start justify-between gap-3 px-3 py-2 text-left hover:bg-slate-800/80 ${selected === l.name ? 'bg-teal-950' : ''}`}
              >
                <span>
                  <span className="block text-sm font-semibold">{l.name}</span>
                  <span className="block text-xs text-slate-400">{KIND[l.kind]}</span>
                </span>
                <span className="shrink-0 text-xs font-semibold text-teal-200">{distance(l.distanceM)}</span>
              </button>
            </li>
          ))}
          {data && (
            <li className="p-3 text-xs text-slate-400">
              Lanes that are only painted on the road are not included. Source: OpenStreetMap.{' '}
              <a
                href="https://at.govt.nz/cycling-walking/maps-rides/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-300 hover:underline"
              >
                Auckland Transport maps
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </li>
          )}
        </ul>
      )}
    </section>
  );
};
