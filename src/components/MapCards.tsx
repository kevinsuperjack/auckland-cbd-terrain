import React from 'react';
import { ExternalLink } from 'lucide-react';
import { FIELD_NOTE, type Volcano } from '../data/volcanoes';
import { Sheet } from './Sheet';
import { googleMapsUrl, walkMinutes, type PlaceResult } from '../lib/places';

export const CARD =
  'absolute bottom-12 right-14 z-20 flex max-h-[calc(100%-11rem)] w-72 flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950/95 text-sm text-slate-100 shadow-xl';
const PRIMARY = 'flex min-h-9 items-center rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-500';
const SECONDARY =
  'flex min-h-9 items-center gap-1 rounded-lg border border-slate-700 px-3 text-xs font-semibold hover:bg-slate-800';

/** Details of one thing on the map: a small card on a computer, a swipe-away sheet on a phone */
export const MapCard: React.FC<{
  label: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  onClose: () => void;
  /** A hover preview: the mouse passes through it and there is nothing to close */
  preview?: boolean;
  children: React.ReactNode;
}> = ({ label, title, sub, onClose, preview = false, children }) => (
  <Sheet
    label={label}
    title={title}
    sub={sub}
    closeLabel="Close"
    onClose={onClose}
    z="z-[31]"
    desktopClass={`${CARD} ${preview ? 'pointer-events-none' : ''}`}
    desktopHeader
    desktopClose={!preview}
    desktopBodyClass="min-h-0 overflow-y-auto"
  >
    <div className="px-4 pb-4 pt-1 text-sm md:p-3">{children}</div>
  </Sheet>
);

export const PlaceCard: React.FC<{
  place: PlaceResult;
  fromName: string;
  onClose: () => void;
  onRoute: () => void;
}> = ({ place, fromName, onClose, onRoute }) => (
  <MapCard label="Place details" title={place.name} sub={<span className="block truncate first-letter:uppercase">{place.kind}</span>} onClose={onClose}>
    {place.address && <p className="mt-1">{place.address}</p>}
    <p className="mt-1 text-sky-200">
      {place.walkM === null
        ? 'No step-free route found on mapped streets.'
        : `${walkMinutes(place.walkM)} min step-free walk (${Math.round(place.walkM)} m) from ${fromName}`}
    </p>
    {place.details && <p className="mt-1">{place.details}</p>}
    {place.phone && (
      <p className="mt-1">
        <a href={`tel:${place.phone.replace(/[^\d+]/g, '')}`} className="text-sky-300 hover:underline">
          {place.phone}
        </a>
      </p>
    )}
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" onClick={onRoute} className={PRIMARY}>
        Route to here
      </button>
      <a href={googleMapsUrl(place)} target="_blank" rel="noopener noreferrer" className={SECONDARY}>
        Hours and reviews
        <ExternalLink className="h-3 w-3" aria-hidden />
      </a>
      {place.website && (
        <a href={place.website} target="_blank" rel="noopener noreferrer" className={SECONDARY}>
          Website
        </a>
      )}
    </div>
  </MapCard>
);

export const VolcanoCard: React.FC<{ volcano: Volcano; onClose: () => void }> = ({ volcano, onClose }) => (
  <MapCard label="Volcano details" title={volcano.name} sub={`${volcano.hidden ? 'Hidden' : 'Still visible'} · ${volcano.age} old`} onClose={onClose}>
    <p>{volcano.summary}</p>
    <h3 className="mt-2 text-xs font-bold text-red-300">What it erupted</h3>
    <p>{volcano.erupted}</p>
    <h3 className="mt-2 text-xs font-bold text-red-300">What is there now</h3>
    <p>{volcano.today}</p>
    {volcano.caveat && <p className="mt-2 text-xs text-amber-200">{volcano.caveat}</p>}
    <p className="mt-2 border-t border-slate-800 pt-2 text-xs text-slate-300">{FIELD_NOTE}</p>
    <ul className="mt-2 space-y-1 text-xs">
      {volcano.sources.map((s) => (
        <li key={s.url}>
          <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:underline">
            {s.label}
          </a>
        </li>
      ))}
    </ul>
  </MapCard>
);
