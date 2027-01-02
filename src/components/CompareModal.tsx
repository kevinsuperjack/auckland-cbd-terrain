import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  FileSpreadsheet,
  Printer,
  Trophy,
  X,
} from 'lucide-react';
import type {
  Apartment,
  ApartmentEffortSummary,
  Destination,
  EffortGrade,
} from '../types';

import { areaRentFor } from '../lib/areaRent';
import type { ChildcareNear } from '../lib/childcare';
import type { EverydayPlan } from '../lib/everyday';
import { walkMinutes } from '../lib/places';
import { FLOOD_LEVEL, type FloodLevel } from '../lib/flood';
import { NOISE_STYLE, type NoiseProfile } from '../lib/noise';
import type { FloodResults } from './FloodPanel';
import { useDialog } from './useDialog';

const FLOOD_SHORT: Record<FloodLevel, string> = { inside: 'Inside', close: 'Close', clear: 'None in 50 m' };
const FLOOD_RANK: Record<FloodLevel, number> = { clear: 0, close: 1, inside: 2 };

interface CompareModalProps {
  open: boolean;
  apartments: Apartment[];
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  campusPeakByApartmentId: Record<string, number>;
  childcareByApartmentId: Record<string, ChildcareNear[]>;
  floodResults: FloodResults;
  noiseByApartmentId?: Record<string, NoiseProfile>;
  everyday: Record<string, EverydayPlan>;
  campusName: string;
  destinations: Destination[];
  selectedApartmentId: string;
  publicMode: boolean;
  onClose: () => void;
  onSelectApartment: (apartmentId: string) => void;
  onOpenFinalists?: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

type CompareColumn =
  | 'name'
  | 'effort'
  | 'everyday'
  | 'immediate150m'
  | 'walkCampus'
  | 'returnClimb'
  | 'peakGrade'
  | 'steep6'
  | 'supermarket'
  | 'childcare'
  | 'noise'
  | 'flood'
  | 'weeklyRent'
  | 'areaRent'
  | 'guardrail'
  | 'monthlyPhp';

const GRADE_BADGE_CLASSES: Record<EffortGrade, string> = {
  A: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50',
  B: 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/50',
  C: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50',
  D: 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/50',
  F: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/50',
};

const COLUMNS: { id: CompareColumn; label: string; isPrivate?: boolean }[] = [
  { id: 'name', label: 'Apartment' },
  { id: 'effort', label: 'Effort Score' },
  { id: 'everyday', label: 'Everyday Route' },
  { id: 'immediate150m', label: 'Immediate 150m' },
  { id: 'walkCampus', label: 'Walk to campus' },
  { id: 'returnClimb', label: 'Return Climb' },
  { id: 'peakGrade', label: 'Peak Grade' },
  { id: 'steep6', label: 'Steep >6%' },
  { id: 'supermarket', label: 'Nearest Supermarket' },
  { id: 'childcare', label: 'Nearest Childcare' },
  { id: 'noise', label: 'Night Noise' },
  { id: 'flood', label: 'Flood Maps' },
  { id: 'weeklyRent', label: 'Weekly NZD' },
  { id: 'areaRent', label: 'Area Median' },
  { id: 'guardrail', label: 'Guardrail', isPrivate: true },
  { id: 'monthlyPhp', label: 'Monthly PHP', isPrivate: true },
];

export const CompareModal: React.FC<CompareModalProps> = ({
  open,
  apartments,
  effortByApartmentId,
  campusPeakByApartmentId,
  childcareByApartmentId,
  floodResults,
  noiseByApartmentId = {},
  everyday,
  campusName,
  destinations,
  selectedApartmentId,
  publicMode,
  onClose,
  onSelectApartment,
  onOpenFinalists,
  onExportCsv,
  onExportJson,
}) => {
  // A building has no rent, budget or bedroom count of its own
  const buildings = Boolean(apartments[0]?.building);
  const hidePrivate = publicMode || buildings;
  const hasPhp = apartments.some((a) => a.monthlyRentPhp > 0);
  const columns = COLUMNS.filter(
    (c) =>
      !(hidePrivate && c.isPrivate) &&
      !(buildings && (c.id === 'weeklyRent' || c.id === 'areaRent')) &&
      !(c.id === 'monthlyPhp' && !hasPhp),
  );
  const [sortCol, setSortCol] = useState<CompareColumn>('effort');
  const [sortAsc, setSortAsc] = useState(false);
  const [rowLimit, setRowLimit] = useState<number>(60);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const backdropDownRef = useRef<boolean>(false);

  useEffect(() => {
    if (!columns.some((c) => c.id === sortCol)) {
      setSortCol('effort');
      setSortAsc(false);
    }
  }, [hidePrivate, buildings, sortCol]);

  useDialog(open, sheetRef, onClose);

  const destinationMap = useMemo(() => {
    const map: Record<string, Destination> = {};
    for (const d of destinations) {
      map[d.id] = d;
    }
    return map;
  }, [destinations]);

  const sortedApartments = useMemo(() => {
    const dir = sortAsc ? 1 : -1;
    const value = (a: Apartment): string | number | undefined => {
      const eff = effortByApartmentId[a.id];
      switch (sortCol) {
        case 'name':
          return a.name;
        case 'effort':
          return eff?.score;
        case 'everyday':
          return everyday[a.id]?.score;
        case 'immediate150m':
          return eff?.immediate150mMaxPct;
        case 'walkCampus':
          return eff?.walkToCampusDistanceM;
        case 'returnClimb':
          return eff?.returnHomeAscentM;
        case 'peakGrade':
          return campusPeakByApartmentId[a.id];
        case 'steep6':
          return eff?.steepDistanceOver6PctM;
        case 'supermarket':
          return eff?.nearestSupermarketDistanceM;
        case 'childcare':
          return childcareByApartmentId[a.id]?.[0]?.walkM;
        case 'noise': {
          const n = noiseByApartmentId[a.id];
          return n ? NOISE_STYLE[n.level].rank : undefined;
        }
        case 'flood': {
          const f = floodResults[a.id];
          return f ? FLOOD_RANK[f.level] : undefined;
        }
        case 'areaRent':
          return areaRentFor(a)?.median;
        case 'weeklyRent':
          return a.weeklyRentNzd || undefined;
        case 'guardrail':
          return a.guardrailStatus;
        case 'monthlyPhp':
          return a.monthlyRentPhp || undefined;
      }
    };
    return [...apartments].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      // Unknown values stay at the bottom in both directions
      if (va === undefined || vb === undefined) return Number(va === undefined) - Number(vb === undefined);
      return dir * (typeof va === 'string' ? va.localeCompare(String(vb)) : va - Number(vb));
    });
  }, [apartments, effortByApartmentId, campusPeakByApartmentId, childcareByApartmentId, floodResults, noiseByApartmentId, everyday, sortCol, sortAsc]);

  if (!open) {
    return null;
  }

  const handleSort = (col: CompareColumn, defaultAsc = true) => {
    if (sortCol === col) {
      setSortAsc((prev) => !prev);
    } else {
      setSortCol(col);
      setSortAsc(defaultAsc);
    }
  };

  useEffect(() => {
    if (open) setRowLimit(60);
  }, [open, apartments.length]);

  const renderSortIcon = (col: CompareColumn) => {
    if (sortCol !== col) return null;
    return sortAsc ? (
      <ArrowUp className="inline h-3 w-3 text-sky-400" aria-hidden />
    ) : (
      <ArrowDown className="inline h-3 w-3 text-sky-400" aria-hidden />
    );
  };

  return (
    <div
      className="compare-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:items-center md:p-4"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) onClose();
        backdropDownRef.current = false;
      }}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-modal-title"
        tabIndex={-1}
        className="compare-modal-sheet outline-none flex h-full w-full max-w-7xl flex-col overflow-hidden rounded-t-[20px] border md:h-auto md:max-h-[90vh] md:rounded-2xl border-slate-700 bg-slate-900 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 py-2.5 pl-4 pr-2 md:px-5 md:py-4">
          <div className="min-w-0">
            <h2 id="compare-modal-title" className="text-base font-bold text-white">
              Compare {apartments.length} {buildings ? 'buildings' : 'apartments'}
            </h2>
            <p className="text-xs text-slate-400">
              Pick a heading to sort, or a name to see it on the map.
            </p>
          </div>

          <div className="no-print flex shrink-0 items-center gap-1.5 md:gap-2">
            {!publicMode && onOpenFinalists && (
              <button
                type="button"
                onClick={onOpenFinalists}
                className="flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 md:px-3"
              >
                <Trophy className="h-3.5 w-3.5 text-amber-300" aria-hidden />
                <span>Finalists</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExportCsv}
              className="flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700 md:px-3"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={onExportJson}
              className="flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700 md:px-3"
            >
              <Download className="h-3.5 w-3.5 text-sky-400" aria-hidden />
              <span>JSON</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="hidden items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700 md:flex"
            >
              <Printer className="h-3.5 w-3.5 text-amber-300" aria-hidden />
              Print
            </button>

            <button
              type="button"
              data-round-btn
              onClick={onClose}
              aria-label="Close comparison modal"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-800 text-slate-200 transition hover:bg-slate-700 hover:text-white md:h-9 md:w-9"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[68rem] border-collapse print:min-w-0 md:min-w-0 text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-950/95 text-xs uppercase tracking-wider text-slate-400">
              <tr>
                {columns.map((c, i) => (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={sortCol === c.id ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                    className={`border-b border-slate-800 px-1 py-1 ${i === 0 ? 'sticky left-0 z-10 bg-slate-950' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(c.id, c.id !== 'effort' && c.id !== 'everyday' && c.id !== 'guardrail')}
                      className="px-2 py-2 text-left font-bold uppercase tracking-wider hover:text-white"
                    >
                      {c.id === 'walkCampus' ? `Walk to ${campusName}` : c.label} {renderSortIcon(c.id)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {sortedApartments.map((apt, rowIdx) => {
                const effort = effortByApartmentId[apt.id];
                const peakGrade = campusPeakByApartmentId[apt.id];
                const nearestSuper = effort?.nearestSupermarketId
                  ? destinationMap[effort.nearestSupermarketId]
                  : undefined;
                const isSelected = apt.id === selectedApartmentId;
                const childcare = childcareByApartmentId[apt.id]?.[0];
                const day = everyday[apt.id];
                const areaRent = areaRentFor(apt);
                const noise = noiseByApartmentId[apt.id];
                const flood = floodResults[apt.id];
                const walkMin = effort
                  ? Math.max(1, Math.round(effort.walkToCampusDurationSec / 60))
                  : 0;

                return (
                  <tr
                    key={apt.id}
                    onClick={() => {
                      onSelectApartment(apt.id);
                      onClose();
                    }}
                    className={`cursor-pointer transition hover:bg-slate-800/70 ${
                      isSelected ? 'bg-sky-950/40' : ''
                    } ${rowIdx >= rowLimit ? 'hidden print:table-row' : ''}`}
                  >
                    <th scope="row" className={`sticky left-0 min-w-[8.5rem] max-w-[10rem] px-4 py-3 text-left font-normal md:max-w-none ${isSelected ? 'bg-sky-950' : 'bg-slate-900'}`}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectApartment(apt.id);
                          onClose();
                        }}
                        className="text-left font-semibold text-white hover:underline"
                      >
                        {apt.name}
                      </button>
                      <div className="text-xs text-slate-400">
                        {apt.address} · {apt.layout}
                      </div>
                    </th>

                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-bold ${effort ? GRADE_BADGE_CLASSES[effort.grade] : 'bg-slate-800 text-slate-300'}`}
                      >
                        {effort ? `${effort.grade} · ${effort.score}` : '—'}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-3 py-3 font-mono text-slate-200">
                      {day ? (
                        <>
                          <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${GRADE_BADGE_CLASSES[day.grade]}`}>
                            {day.grade} · {day.score}
                          </span>
                          <div className="mt-1 text-xs text-slate-400">{Math.round(day.route.durationSec / 60)} min a day</div>
                        </>
                      ) : '—'}
                    </td>

                    <td className="px-3 py-3 font-mono text-slate-200">
                      {effort ? `${effort.immediate150mMaxPct.toFixed(1)}%` : '—'}
                      {effort && (
                        <span className="ml-1 text-xs text-slate-400">
                          (p90 {effort.immediate150mP90Pct.toFixed(1)}%)
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-3 font-mono text-slate-200">
                      {effort ? `${Math.round(effort.walkToCampusDistanceM)}m (${walkMin} min)` : '—'}
                    </td>

                    <td className="px-3 py-3 font-mono text-amber-300">
                      {effort ? `+${Math.round(effort.returnHomeAscentM)}m` : '—'}
                    </td>

                    <td className="px-3 py-3 font-mono font-semibold text-white">
                      {peakGrade === undefined ? '—' : `${peakGrade.toFixed(1)}%`}
                    </td>

                    <td className="px-3 py-3 font-mono text-orange-300">
                      {effort ? `${Math.round(effort.steepDistanceOver6PctM)}m` : '—'}
                    </td>

                    <td className="px-3 py-3 text-slate-200">
                      <div>{nearestSuper?.shortName ?? '—'}</div>
                      <div className="font-mono text-xs text-slate-400">
                        {effort ? `${Math.round(effort.nearestSupermarketDistanceM)}m` : ''}
                      </div>
                    </td>

                    <td className="px-3 py-3 text-slate-200">
                      <div>{childcare?.name ?? '—'}</div>
                      <div className="text-xs text-slate-400">{childcare ? `${walkMinutes(childcare.walkM)} min` : ''}</div>
                    </td>

                    <td className="px-3 py-3">
                      {noise ? (
                        <>
                          <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${NOISE_STYLE[noise.level].badge}`}>
                            {NOISE_STYLE[noise.level].label}
                          </span>
                          <div className="mt-0.5 max-w-[11rem] text-[11px] text-slate-400">{noise.summary}</div>
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td className={`px-3 py-3 font-semibold ${flood ? FLOOD_LEVEL[flood.level].style : 'text-slate-400'}`}>
                      {flood ? FLOOD_SHORT[flood.level] : '—'}
                    </td>

                    {!buildings && (
                      <>
                        <td className="px-3 py-3 font-mono font-semibold text-white">
                          {apt.weeklyRentNzd > 0 ? `$${apt.weeklyRentNzd}/wk` : 'N/A'}
                        </td>
                        <td className="px-3 py-3 font-mono text-slate-200">
                          {areaRent ? `$${areaRent.median}` : '—'}
                        </td>
                      </>
                    )}

                    {!hidePrivate && (
                      <>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded px-1.5 py-0.5 text-xs font-bold ${
                              apt.guardrailStatus === 'PASS'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : apt.guardrailStatus === 'OVER_CAP'
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : 'bg-slate-700 text-slate-300'
                            }`}
                          >
                            {apt.guardrailStatus === 'OVER_CAP' ? 'OVER CAP' : apt.guardrailStatus}
                          </span>
                        </td>
                        {hasPhp && (
                        <td className="px-3 py-3 font-mono text-slate-300">
                          {apt.monthlyRentPhp > 0
                            ? `₱${apt.monthlyRentPhp.toLocaleString()}`
                            : '—'}
                        </td>
                        )}
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {sortedApartments.length > rowLimit && (
            <div className="no-print border-t border-slate-800 p-3 text-center">
              <button
                type="button"
                onClick={() => setRowLimit((n) => n + 60)}
                className="min-h-9 rounded-lg border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs font-semibold text-sky-300 hover:bg-slate-700"
              >
                Show more ({sortedApartments.length - rowLimit} remaining)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
