import React from 'react';
import { ExternalLink, X } from 'lucide-react';
import { FIELD_NOTE, type Volcano } from '../data/volcanoes';
import { googleMapsUrl, walkMinutes, type PlaceResult } from '../lib/places';

export const CARD =
  'absolute bottom-3 left-2 right-2 z-20 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-sm text-slate-100 shadow-xl md:bottom-12 md:left-auto md:right-14 md:w-72';
const PRIMARY = 'flex min-h-[36px] items-center rounded-lg bg-sky-600 px-3 text-xs font-semibold hover:bg-sky-500';
const SECONDARY =
  'flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-700 px-3 text-xs font-semibold hover:bg-slate-800';

const Header: React.FC<{ title: string; sub: string; onClose: () => void }> = ({ title, sub, onClose }) => (
  <div className="flex items-start justify-between gap-2">
    <div className="min-w-0">
      <h2 className="font-bold">{title}</h2>
      <p className="text-xs text-slate-400 first-letter:uppercase">{sub}</p>
    </div>
    <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-slate-800">
      <X className="h-4 w-4" />
    </button>
  </div>
);

export const PlaceCard: React.FC<{
  place: PlaceResult;
  fromName: string;
  onClose: () => void;
  onRoute: () => void;
}> = ({ place, fromName, onClose, onRoute }) => (
  <section aria-label="Place details" className={CARD}>
    <Header title={place.name} sub={place.kind} onClose={onClose} />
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
  </section>
);

export const VolcanoCard: React.FC<{ volcano: Volcano; onClose: () => void }> = ({ volcano, onClose }) => (
  <section aria-label="Volcano details" className={`${CARD} max-h-[60%] overflow-y-auto md:max-h-[calc(100%-11rem)]`}>
    <Header title={volcano.name} sub={`${volcano.hidden ? 'Hidden' : 'Still visible'} · ${volcano.age} old`} onClose={onClose} />
    <p className="mt-2">{volcano.summary}</p>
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
  </section>
);
