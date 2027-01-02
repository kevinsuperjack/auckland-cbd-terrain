import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, GraduationCap } from 'lucide-react';
import { loadSchools, localSchools, type LocalSchool, type SchoolData, type SchoolLevel } from '../lib/schools';

export interface SchoolState {
  data: SchoolData | null;
  failed: boolean;
  retry: () => void;
}

export function useSchools(enabled = true): SchoolState {
  const [data, setData] = useState<SchoolData | null>(null);
  const [failed, setFailed] = useState(false);
  const retry = useCallback(() => {
    setFailed(false);
    loadSchools().then(setData, () => setFailed(true));
  }, []);
  useEffect(() => {
    if (enabled && !data) retry();
  }, [enabled, data, retry]);
  return { data, failed, retry };
}

const TABS: { id: SchoolLevel | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'primary', label: 'Primary' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'secondary', label: 'Secondary' },
];

const distance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
const day = (t: number) => new Date(t).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });

export const LocalSchools: React.FC<{
  apartment: { name: string; lng: number; lat: number };
  state: SchoolState;
  onOpen?: () => void;
}> = ({ apartment, state, onOpen }) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SchoolLevel | 'all'>('all');
  const [showAll, setShowAll] = useState(false);
  const { data, failed, retry } = state;
  const schools = useMemo(
    () => (data ? localSchools({ lng: apartment.lng, lat: apartment.lat }, data) : []),
    [data, apartment.lng, apartment.lat],
  );
  const inZone = schools.filter((s) => s.zone === 'in').length;
  const inTab = (id: SchoolLevel | 'all') => schools.filter((s) => id === 'all' || s.levels.includes(id));
  const matches = inTab(tab);
  const shown = showAll ? matches : matches.slice(0, 3);
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    // The card around this selects the apartment on click; using the school list should not
    <div className="mt-2 border-t border-slate-800/80 pt-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) onOpen?.();
        }}
        className="flex min-h-10 w-full items-center gap-1.5 text-left font-semibold text-slate-200 hover:text-white"
      >
        <GraduationCap className="h-4 w-4 text-emerald-300" aria-hidden />
        Local schools
        <span className="font-normal text-slate-400">
          {data ? `${inZone} in zone` : failed ? 'not loaded' : open ? 'loading…' : 'check zones'}
        </span>
        <Chevron className="ml-auto h-4 w-4 text-slate-400" aria-hidden />
      </button>

      {open && failed && (
        <p role="alert" className="py-1.5 text-amber-200">
          The Ministry of Education school data did not load.{' '}
          <button type="button" onClick={retry} className="font-semibold underline">
            Try again
          </button>
        </p>
      )}

      {open && data && (
        <>
          <div role="tablist" aria-label="School level" className="mt-1 flex flex-wrap gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`min-h-8 rounded-md px-2.5 py-1 font-medium ${
                  tab === t.id ? 'bg-sky-500 font-semibold text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {t.label} ({inTab(t.id).length})
              </button>
            ))}
          </div>
          <ul className="mt-1.5 divide-y divide-slate-800">
            {shown.map((s) => (
              <SchoolRow key={s.id} school={s} />
            ))}
            {matches.length === 0 && <li className="py-2 text-slate-400">None within 2.5 km.</li>}
          </ul>
          {matches.length > 3 && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="py-1.5 font-semibold text-sky-300 hover:text-sky-200">
              {showAll ? 'Show fewer' : `Show all ${matches.length} schools`}
            </button>
          )}
          <p className="pt-1 text-slate-400">
            Distances are straight lines. Zone shapes are simplified, so check the exact address with the school before you
            sign.{' '}
            <a
              href="https://www.educationcounts.govt.nz/data-services/school-enrolment-zones"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-300 hover:underline"
            >
              Ministry of Education
            </a>
            , Eagle Technology.
          </p>
        </>
      )}
    </div>
  );
};

const SchoolRow: React.FC<{ school: LocalSchool }> = ({ school: s }) => (
  <li className="flex items-start justify-between gap-2 py-2">
    <div className="min-w-0">
      {s.zone === 'in' && (
        <span className={`mb-0.5 inline-block rounded px-1.5 py-0.5 font-bold text-slate-950 ${s.zoneUntil ? 'bg-amber-300' : 'bg-emerald-500'}`}>
          IN ZONE{s.zoneFrom ? ` from ${day(s.zoneFrom)}` : s.zoneUntil ? ` until ${day(s.zoneUntil)}` : ''}
        </span>
      )}
      {s.zone === 'edge' && (
        <span className="mb-0.5 inline-block rounded bg-amber-300 px-1.5 py-0.5 font-bold text-slate-950">
          ON THE ZONE EDGE: ask the school
        </span>
      )}
      <div className="text-sm font-semibold text-white">
        {s.website ? (
          <a href={s.website} target="_blank" rel="noopener noreferrer" className="hover:underline">
            {s.name}
          </a>
        ) : (
          s.name
        )}
      </div>
      {s.street && <div className="text-slate-300">{s.street}</div>}
      <div className="text-slate-400">
        {[
          s.type,
          s.gender,
          s.authority,
          s.roll !== null && `${s.roll.toLocaleString('en-NZ')} enrolled`,
          s.zone === 'none' && 'no zone published',
        ]
          .filter(Boolean)
          .join(', ')}
      </div>
    </div>
    <span className="shrink-0 font-semibold text-slate-200">{distance(s.distanceM)}</span>
  </li>
);
