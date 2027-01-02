import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Plus,
  Printer,
  Repeat,
  Trophy,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import type { Apartment, ApartmentEffortSummary, EffortGrade } from '../types';
import { areaRentFor } from '../lib/areaRent';
import type { ChildcareNear } from '../lib/childcare';
import type { EverydayPlan } from '../lib/everyday';
import { FLOOD_LEVEL } from '../lib/flood';
import { NOISE_STYLE, type NoiseProfile } from '../lib/noise';
import { walkMinutes } from '../lib/places';
import {
  compareViewings,
  countRatings,
  EMPTY_VIEWING,
  isStarted,
  RED_FLAGS,
  STATUSES,
  viewingTime,
  type Viewings,
} from '../lib/viewings';
import type { FloodResults } from '../lib/useFlood';
import { Photo } from './ViewingChecklist';

const GRADE_BADGE: Record<EffortGrade, string> = {
  A: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50',
  B: 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/50',
  C: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50',
  D: 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/50',
  F: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/50',
};

const RED_FLAG_LABEL = Object.fromEntries(RED_FLAGS.map((f) => [f.id, f.label]));

export interface FinalistShowdownProps {
  apartments: Apartment[];
  viewings: Viewings;
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  everydayById: Record<string, EverydayPlan>;
  childcareByApartmentId: Record<string, ChildcareNear[]>;
  floodResults: FloodResults;
  noiseByApartmentId: Record<string, NoiseProfile>;
  campusName: string;
  onSelectApartment: (id: string) => void;
  onClose: () => void;
}

export const FinalistShowdown: React.FC<FinalistShowdownProps> = ({
  apartments,
  viewings,
  effortByApartmentId,
  everydayById,
  childcareByApartmentId,
  floodResults,
  noiseByApartmentId,
  campusName,
  onSelectApartment,
  onClose,
}) => {
  // Prioritize apartments from the user's own list (non-building listings) when available, else all apartments
  const pool = useMemo(() => {
    const personal = apartments.filter((a) => !a.building);
    const list = personal.length > 0 ? personal : apartments;
    return [...list].sort((a, b) => {
      const va = viewings[a.id];
      const vb = viewings[b.id];
      const sa = isStarted(va) && va.status !== 'out' ? 0 : 1;
      const sb = isStarted(vb) && vb.status !== 'out' ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (sa === 0 && va && vb) {
        const cmp = compareViewings(va, vb);
        if (cmp !== 0) return cmp;
      }
      return (effortByApartmentId[b.id]?.score ?? -1) - (effortByApartmentId[a.id]?.score ?? -1);
    });
  }, [apartments, viewings, effortByApartmentId]);

  const [slots, setSlots] = useState<string[]>(() => pool.slice(0, Math.min(3, pool.length)).map((a) => a.id));

  const finalists = useMemo(
    () =>
      slots
        .map((id) => apartments.find((a) => a.id === id))
        .filter((a): a is Apartment => Boolean(a)),
    [slots, apartments],
  );

  // Compute best-in-group metrics for subtle winner highlights
  const bestEffort = Math.max(-1, ...finalists.map((a) => effortByApartmentId[a.id]?.score ?? -1));
  const bestEveryday = Math.max(-1, ...finalists.map((a) => everydayById[a.id]?.score ?? -1));
  const lowestRent = Math.min(
    Infinity,
    ...finalists.map((a) => (a.weeklyRentNzd > 0 ? a.weeklyRentNzd : Infinity)),
  );
  const lowestClimb = Math.min(
    Infinity,
    ...finalists.map((a) => effortByApartmentId[a.id]?.returnHomeAscentM ?? Infinity),
  );
  const calmestNoise = Math.min(
    Infinity,
    ...finalists.map((a) =>
      noiseByApartmentId[a.id] ? NOISE_STYLE[noiseByApartmentId[a.id].level].rank : Infinity,
    ),
  );

  const updateSlot = (idx: number, nextId: string) => {
    setSlots((prev) => prev.map((id, i) => (i === idx ? nextId : id)));
  };

  const addThirdSlot = () => {
    if (slots.length >= 3) return;
    const next = pool.find((a) => !slots.includes(a.id));
    if (next) setSlots((prev) => [...prev, next.id]);
  };

  const removeSlot = (idx: number) => {
    if (slots.length <= 2) return;
    setSlots((prev) => prev.filter((_, i) => i !== idx));
  };

  if (pool.length === 0) {
    return (
      <p className="p-6 text-sm text-slate-300">
        No apartments available to compare yet.
      </p>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-4">
      {/* Finalist picker bar */}
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <Trophy className="h-4 w-4" aria-hidden />
            Compare 2–3 finalists:
          </span>
          {slots.map((slotId, idx) => (
            <div key={idx} className="flex items-center gap-1">
              <label htmlFor={`finalist-slot-${idx}`} className="sr-only">
                Finalist {idx + 1}
              </label>
              <select
                id={`finalist-slot-${idx}`}
                name={`finalistSlot${idx + 1}`}
                value={slotId}
                onChange={(e) => updateSlot(idx, e.target.value)}
                className="min-h-9 max-w-[13rem] rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {pool.map((apt) => (
                  <option key={apt.id} value={apt.id}>
                    {apt.name}
                    {apt.weeklyRentNzd > 0 ? ` ($${apt.weeklyRentNzd}/wk)` : ''}
                  </option>
                ))}
              </select>
              {slots.length > 2 && (
                <button
                  type="button"
                  data-round-btn
                  aria-label={`Remove finalist ${idx + 1}`}
                  onClick={() => removeSlot(idx)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </div>
          ))}
          {slots.length < 3 && pool.length >= 3 && (
            <button
              type="button"
              onClick={addThirdSlot}
              className="flex min-h-9 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-xs font-semibold text-sky-300 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add 3rd
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-100 hover:bg-slate-700"
        >
          <Printer className="h-3.5 w-3.5 text-slate-300" aria-hidden />
          Print / PDF
        </button>
      </div>

      {/* 2-up / 3-up decision cards */}
      <div
        className={`grid gap-3 ${
          finalists.length === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-3'
        }`}
      >
        {finalists.map((apt, idx) => {
          const v = viewings[apt.id] ?? EMPTY_VIEWING;
          const eff = effortByApartmentId[apt.id];
          const day = everydayById[apt.id];
          const noise = noiseByApartmentId[apt.id];
          const flood = floodResults[apt.id];
          const care = childcareByApartmentId[apt.id]?.[0];
          const areaRent = areaRentFor(apt);
          const ratings = countRatings(v);
          const statusLabel = STATUSES.find((s) => s.id === v.status)?.label ?? 'Not started';

          const isBestEffort = eff && eff.score === bestEffort && bestEffort > 0;
          const isBestEveryday = day && day.score === bestEveryday && bestEveryday > 0;
          const isLowestRent = apt.weeklyRentNzd > 0 && apt.weeklyRentNzd === lowestRent;
          const isLowestClimb = eff && eff.returnHomeAscentM === lowestClimb;
          const isCalmest =
            noise && NOISE_STYLE[noise.level].rank === calmestNoise;

          return (
            <article
              key={`${apt.id}-${idx}`}
              className="flex flex-col rounded-xl border border-slate-800 bg-slate-950/75 p-4 shadow-lg"
            >
              {/* Card Title */}
              <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold text-slate-300">
                      #{idx + 1}
                    </span>
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-300">
                      {statusLabel}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-base font-bold text-white">{apt.name}</h3>
                  <p className="text-xs text-slate-400">
                    {apt.address} · {apt.layout}
                  </p>
                  {viewingTime(v.viewingAt) && (
                    <p className="mt-0.5 text-xs text-sky-300">Viewing: {viewingTime(v.viewingAt)}</p>
                  )}
                </div>

                <div
                  className={`flex shrink-0 flex-col items-center rounded-lg px-2.5 py-1.5 ${
                    eff ? GRADE_BADGE[eff.grade] : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  <span className="text-lg font-extrabold leading-none">{eff?.grade ?? '—'}</span>
                  <span className="mt-0.5 font-mono text-[11px] font-semibold">
                    {eff ? `${eff.score}/100` : '—'}
                  </span>
                </div>
              </div>

              {/* Key Metrics Grid */}
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div
                  className={`rounded-lg border p-2 ${
                    isLowestRent
                      ? 'border-emerald-500/40 bg-emerald-950/25'
                      : 'border-slate-800 bg-slate-900/70'
                  }`}
                >
                  <dt className="text-slate-400">Weekly rent</dt>
                  <dd className="mt-0.5 font-mono text-sm font-bold text-white">
                    {apt.weeklyRentNzd > 0 ? `$${apt.weeklyRentNzd}/wk` : 'Unlisted'}
                  </dd>
                  {areaRent && (
                    <div className="text-[11px] text-slate-400">Area median ${areaRent.median}</div>
                  )}
                </div>

                <div
                  className={`rounded-lg border p-2 ${
                    isBestEffort
                      ? 'border-emerald-500/40 bg-emerald-950/25'
                      : 'border-slate-800 bg-slate-900/70'
                  }`}
                >
                  <dt className="text-slate-400">Walk to {campusName}</dt>
                  <dd className="mt-0.5 font-mono text-sm font-bold text-white">
                    {eff
                      ? `${Math.max(1, Math.round(eff.walkToCampusDurationSec / 60))} min`
                      : '—'}
                  </dd>
                  <div className="text-[11px] text-slate-400">
                    {eff ? `${Math.round(eff.walkToCampusDistanceM)} m` : ''}
                  </div>
                </div>

                <div
                  className={`rounded-lg border p-2 ${
                    isLowestClimb
                      ? 'border-emerald-500/40 bg-emerald-950/25'
                      : 'border-slate-800 bg-slate-900/70'
                  }`}
                >
                  <dt className="text-slate-400">Return climb</dt>
                  <dd className="mt-0.5 font-mono text-sm font-bold text-amber-200">
                    {eff ? `+${Math.round(eff.returnHomeAscentM)} m` : '—'}
                  </dd>
                  <div className="text-[11px] text-slate-400">
                    {eff ? `Peak ${eff.returnHomePeakPct.toFixed(1)}%` : ''}
                  </div>
                </div>

                <div
                  className={`rounded-lg border p-2 ${
                    isBestEveryday
                      ? 'border-emerald-500/40 bg-emerald-950/25'
                      : 'border-slate-800 bg-slate-900/70'
                  }`}
                >
                  <dt className="flex items-center gap-1 text-slate-400">
                    <Repeat className="h-3 w-3 text-sky-300" aria-hidden />
                    Everyday loop
                  </dt>
                  <dd className="mt-0.5 font-mono text-sm font-bold text-white">
                    {day ? `${day.grade} · ${day.score}` : '—'}
                  </dd>
                  <div className="text-[11px] text-slate-400">
                    {day ? `${Math.round(day.route.durationSec / 60)} min/day` : 'Calculating…'}
                  </div>
                </div>
              </dl>

              {/* Liveability Signals */}
              <div className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-xs">
                <div className="flex items-start gap-2">
                  <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-200">Night noise: </span>
                    {noise ? (
                      <>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
                            NOISE_STYLE[noise.level].badge
                          } ${isCalmest ? 'ring-2 ring-emerald-400/50' : ''}`}
                        >
                          {NOISE_STYLE[noise.level].label}
                        </span>
                        <div className="mt-0.5 text-[11px] text-slate-400">{noise.summary}</div>
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Waves className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-300" aria-hidden />
                  <div>
                    <span className="font-semibold text-slate-200">Flood maps: </span>
                    {flood ? (
                      <span className={`font-semibold ${FLOOD_LEVEL[flood.level].style}`}>
                        {FLOOD_LEVEL[flood.level].label}
                      </span>
                    ) : (
                      <span className="text-slate-400">Loading / unavailable</span>
                    )}
                  </div>
                </div>

                <div>
                  <span className="font-semibold text-slate-200">Nearest childcare: </span>
                  <span className="text-slate-300">
                    {care ? `${walkMinutes(care.walkM)} min — ${care.name}` : '—'}
                  </span>
                </div>
              </div>

              {/* Viewing Checklist & Red Flags */}
              <div className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">Viewing checklist</span>
                  <span className="text-slate-400">
                    {ratings.answered > 0
                      ? `${ratings.good} good · ${ratings.ok} OK · ${ratings.bad} bad`
                      : 'Not rated yet'}
                  </span>
                </div>

                {v.redFlags.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {v.redFlags.map((flagId) => (
                      <span
                        key={flagId}
                        className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-200 ring-1 ring-rose-500/40"
                      >
                        <AlertTriangle className="h-3 w-3" aria-hidden />
                        {RED_FLAG_LABEL[flagId] ?? flagId}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="flex items-center gap-1 text-[11px] text-emerald-300/90">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    No red flags tagged
                  </p>
                )}

                {v.healthyHomes && (
                  <p className="text-[11px] text-emerald-300">Healthy Homes statement seen</p>
                )}

                {v.notes && (
                  <p className="whitespace-pre-wrap rounded-lg bg-slate-900/90 p-2 text-slate-200">
                    {v.notes}
                  </p>
                )}

                {v.photoIds.length > 0 && (
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    {v.photoIds.slice(0, 3).map((pid, pIdx) => (
                      <Photo
                        key={pid}
                        id={pid}
                        label={`Photo ${pIdx + 1} of ${apt.name}`}
                        className="h-16 w-full rounded-lg"
                      />
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  onSelectApartment(apt.id);
                  onClose();
                }}
                className="no-print mt-auto flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 pt-2 mt-4 py-2 text-xs font-semibold text-sky-300 hover:bg-slate-800"
              >
                <MapPin className="h-3.5 w-3.5" aria-hidden />
                Show on 3D map
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
};
