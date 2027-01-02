import React, { useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import { LIST_DETENTS, Sheet, SIDE_PANEL, type ListSheet } from './Sheet';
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
  sheet: ListSheet;
}> = ({ data, failed, onRetry, from, selected, onSelect, onClose, sheet }) => {
  const lanes = useMemo(() => (data && from ? lanesNear(data.lanes, from) : []), [data, from]);
  return (
    <Sheet
      {...sheet}
      detents={LIST_DETENTS}
      label="Bike lanes"
      title={data ? `${lanes.length} named bike lanes and paths` : 'Bike lanes'}
      sub={`Nearest to ${from?.name ?? ''} first, in a straight line`}
      closeLabel="Hide bike lanes"
      onClose={onClose}
      desktopClass={SIDE_PANEL}
      desktopHeader
      desktopBodyClass="min-h-0 flex-1 overflow-y-auto"
    >
      {failed ? (
        <p role="alert" className="p-3 text-sm text-amber-200">
          Bike lanes did not load.{' '}
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Try again
          </button>
        </p>
      ) : (
        <ul className="divide-y divide-slate-800">
          {!data && <li className="p-3 text-sm text-slate-400">Loading…</li>}
          {lanes.map((l) => (
            <li key={l.name}>
              <button
                type="button"
                aria-current={selected === l.name ? 'true' : undefined}
                onClick={() => onSelect(l.name)}
                className={`flex w-full items-start justify-between gap-3 px-4 py-2 md:px-3 text-left hover:bg-slate-800/80 ${selected === l.name ? 'bg-teal-950' : ''}`}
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
    </Sheet>
  );
};
