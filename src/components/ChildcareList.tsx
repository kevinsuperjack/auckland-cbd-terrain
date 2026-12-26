import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Baby, ChevronDown, ChevronUp } from 'lucide-react';
import { licenceText, loadChildcare, type Childcare, type ChildcareNear } from '../lib/childcare';
import { walkMinutes } from '../lib/places';

export function useChildcare() {
  const [data, setData] = useState<Childcare[] | null>(null);
  const [failed, setFailed] = useState(false);
  const retry = useCallback(() => {
    setFailed(false);
    loadChildcare().then(setData, () => setFailed(true));
  }, []);
  useEffect(retry, [retry]);
  return { data, failed, retry };
}

export const ChildcareList: React.FC<{
  apartmentName: string;
  /** Nearest first; undefined until streets and centres have loaded */
  centres: ChildcareNear[] | undefined;
  failed: boolean;
  onRetry: () => void;
  onRoute: (c: ChildcareNear) => void;
}> = ({ apartmentName, centres, failed, onRetry, onRoute }) => {
  const [open, setOpen] = useState(false);
  const [under2, setUnder2] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const matches = useMemo(() => (centres ?? []).filter((c) => !under2 || c.placesUnder2 > 0), [centres, under2]);
  const shown = matches.slice(0, showAll ? 15 : 3);
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <div className="mt-2 border-t border-slate-800/80 pt-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Childcare near ${apartmentName}`}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-[28px] w-full items-center gap-1.5 text-left font-semibold text-slate-200 hover:text-white"
      >
        <Baby className="h-4 w-4 text-fuchsia-300" aria-hidden />
        Childcare
        <span className="font-normal text-slate-400">
          {failed ? 'not loaded' : !centres ? 'loading…' : centres[0] ? `nearest ${walkMinutes(centres[0].walkM)} min walk` : 'none reachable'}
        </span>
        <Chevron className="ml-auto h-4 w-4 text-slate-400" aria-hidden />
      </button>

      {open && failed && (
        <p role="alert" className="py-1.5 text-amber-200">
          The childcare list did not load.{' '}
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Try again
          </button>
        </p>
      )}
      {open && centres && (
        <>
          <label className="mt-1 flex min-h-[28px] w-fit items-center gap-2 text-slate-200">
            <input type="checkbox" checked={under2} onChange={(e) => setUnder2(e.target.checked)} className="h-4 w-4 accent-fuchsia-500" />
            Takes children under 2
          </label>
          <ul className="mt-1 divide-y divide-slate-800">
            {shown.map((c) => (
              <li key={c.id} className="py-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white">{c.name}</div>
                    <div className="text-slate-300">{c.address}</div>
                    <div className="text-slate-400">
                      {licenceText(c)}.{' '}
                      {c.children === null ? 'New, no roll published yet.' : `${c.children} enrolled in July 2025.`}
                    </div>
                  </div>
                  <span className="shrink-0 text-right font-semibold text-slate-200">
                    {walkMinutes(c.walkM)} min
                    <span className="block font-normal text-slate-400">{Math.round(c.walkM / 10) * 10} m</span>
                  </span>
                </div>
                <div className="mt-1 flex gap-4">
                  <button type="button" onClick={() => onRoute(c)} className="min-h-[28px] font-semibold text-sky-300 hover:text-sky-200">
                    Show walking route
                  </button>
                  {c.phone && (
                    <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="flex min-h-[28px] items-center font-semibold text-sky-300 hover:text-sky-200">
                      {c.phone}
                    </a>
                  )}
                </div>
              </li>
            ))}
            {matches.length === 0 && <li className="py-2 text-slate-400">None reachable without steps on mapped streets.</li>}
          </ul>
          {matches.length > 3 && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="py-1.5 font-semibold text-sky-300 hover:text-sky-200">
              {showAll ? 'Show fewer' : `Show the nearest ${Math.min(15, matches.length)}`}
            </button>
          )}
          <p className="pt-1 text-slate-400">
            All listed centres offer 20 Hours ECE, for ages 3 and over. Licensed places are the legal maximum, not vacancies, so call to
            ask. Walks are at stroller pace without steps.{' '}
            <a
              href="https://www.educationcounts.govt.nz/directories/early-childhood-services"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-300 hover:underline"
            >
              Ministry of Education
            </a>
            , 26 Dec 2026.
          </p>
        </>
      )}
    </div>
  );
};
