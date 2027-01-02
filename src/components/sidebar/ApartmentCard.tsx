import React from 'react';
import { ChevronDown, ExternalLink, Repeat, Volume2 } from 'lucide-react';
import type { Apartment, ApartmentEffortSummary, EffortGrade } from '../../types';
import type { ChildcareNear } from '../../lib/childcare';
import type { EverydayPlan } from '../../lib/everyday';
import type { FloodResult } from '../../lib/flood';
import { NOISE_STYLE, type NoiseProfile } from '../../lib/noise';
import { AreaRentLine, AreaRentsLine } from '../AreaRentLine';
import { ChildcareList } from '../ChildcareList';
import { FloodLine } from '../FloodLine';
import { LocalSchools, type SchoolState } from '../LocalSchools';
import { ViewingChecklist, type ViewingsState } from '../ViewingChecklist';

export const GRADE_BADGE_CLASSES: Record<EffortGrade, string> = {
  A: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50',
  B: 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/50',
  C: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50',
  D: 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/50',
  F: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/50',
};

export function formatWalkMinutes(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  return `${Math.max(1, Math.round(sec / 60))} min`;
}

function getSlopePillClasses(pct: number): string {
  if (pct < 3) return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  if (pct < 6) return 'bg-yellow-500/15 text-yellow-200 border-yellow-500/30';
  if (pct <= 10) return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
}

export interface ApartmentCardProps {
  apt: Apartment;
  yours: Apartment[];
  effort: ApartmentEffortSummary | undefined;
  peakGrade: number | undefined;
  everydayPlan: EverydayPlan | undefined;
  isSelected: boolean;
  expanded: boolean;
  publicMode: boolean;
  viewings: ViewingsState;
  floodResult: FloodResult | null | undefined;
  floodFailed: boolean;
  floodLoading: boolean;
  noise: NoiseProfile | undefined;
  childcareCentres: ChildcareNear[] | undefined;
  childcareFailed: boolean;
  onRetryChildcare: () => void;
  schools: SchoolState;
  onOpenSchools: () => void;
  onSelectApartment: (apartmentId: string) => void;
  onToggleExpanded: (apartmentId: string, nextExpanded: boolean) => void;
  onShowEveryday: (apartmentId: string) => void;
  onShowFlood: (apartmentId: string) => void;
  onChildcareRoute: (apartmentId: string, centre: ChildcareNear) => void;
}

export const ApartmentCard: React.FC<ApartmentCardProps> = React.memo(
  ({
    apt,
    yours,
    effort,
    peakGrade,
    everydayPlan,
    isSelected,
    expanded,
    publicMode,
    viewings,
    floodResult,
    floodFailed,
    floodLoading,
    noise,
    childcareCentres,
    childcareFailed,
    onRetryChildcare,
    schools,
    onOpenSchools,
    onSelectApartment,
    onToggleExpanded,
    onShowEveryday,
    onShowFlood,
    onChildcareRoute,
  }) => {
    const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${apt.lat},${apt.lng}`;
    const hasPrivateDetails =
      !publicMode &&
      Boolean(
        apt.activeUnitRef ||
          apt.agentContact ||
          apt.privateNotes ||
          apt.viewingUrl ||
          apt.listingUrl ||
          apt.otherUnits?.length ||
          apt.listingCheckedOn,
      );

    return (
      <div
        data-card={apt.id}
        className={`w-full rounded-xl border p-2.5 text-left transition md:p-3 ${
          isSelected
            ? 'border-sky-400/80 bg-slate-900 shadow-lg shadow-sky-950/50 ring-1 ring-sky-400/40'
            : 'border-slate-800 bg-slate-900/55 hover:border-slate-700 hover:bg-slate-900'
        }`}
      >
        {/* Selectable summary region (header + key metrics); expanded details below don't trigger sheet close */}
        <div
          onClick={() => onSelectApartment(apt.id)}
          className="cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2 className="min-w-0 text-sm font-bold text-white">
                  <button
                    type="button"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectApartment(apt.id);
                    }}
                    className="card-name block max-w-full truncate text-left hover:underline"
                  >
                    {apt.name}
                  </button>
                </h2>
                {!publicMode && apt.moveInDate && (
                  <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-xs font-semibold text-sky-300 ring-1 ring-sky-400/40">
                    {apt.moveInDate.replace(', 2027', '').replace(' 2027', '')}
                  </span>
                )}
                {apt.isCustom && (
                  <span className="shrink-0 rounded bg-indigo-500/20 px-1.5 py-0.5 text-xs font-semibold text-indigo-300 ring-1 ring-indigo-400/40">
                    Custom
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-slate-400">
                {apt.building
                  ? [
                      apt.name !== apt.address && apt.address,
                      apt.building.otherAddresses && `also ${apt.building.otherAddresses}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : `${apt.address} · ${apt.layout}`}
              </p>
            </div>

            <div
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 ${
                effort ? GRADE_BADGE_CLASSES[effort.grade] : 'bg-slate-800 text-slate-300'
              }`}
              title={effort?.verdict ?? 'No grade yet: waiting for street heights'}
            >
              <span className="text-sm font-extrabold leading-none">{effort?.grade ?? '—'}</span>
              <span className="font-mono text-xs font-semibold opacity-90">{effort?.score}</span>
            </div>
          </div>

          <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
            <div className="rounded-lg bg-slate-950/70 px-1.5 py-1">
              <div className="text-xs text-slate-400">To campus</div>
              <div className="text-xs font-semibold text-slate-100">
                {effort ? `${Math.round(effort.walkToCampusDistanceM)}m` : '—'}
              </div>
              <div className="text-xs text-slate-400">
                {effort ? formatWalkMinutes(effort.walkToCampusDurationSec) : ''}
              </div>
            </div>

            <div className="rounded-lg bg-slate-950/70 px-1.5 py-1">
              <div className="text-xs text-slate-400">Peak Grade</div>
              <div
                className={`mx-auto mt-0.5 inline-block rounded border px-1 py-0.5 font-mono text-xs font-semibold ${
                  peakGrade === undefined
                    ? 'border-slate-700 text-slate-300'
                    : getSlopePillClasses(peakGrade)
                }`}
              >
                {peakGrade === undefined ? '—' : `${peakGrade.toFixed(1)}%`}
              </div>
            </div>

            <div className="rounded-lg bg-slate-950/70 px-1.5 py-1">
              <div className="text-xs text-slate-400">Return Climb</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-100">
                {effort ? `+${Math.round(effort.returnHomeAscentM)}m` : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-slate-950/70 px-1.5 py-1">
              <div className="text-xs text-slate-400">{apt.building ? 'Units' : 'Weekly NZD'}</div>
              <div className="mt-0.5 font-mono text-xs font-bold text-white">
                {apt.building
                  ? `~${apt.building.units}`
                  : apt.weeklyRentNzd > 0
                    ? `$${apt.weeklyRentNzd}`
                    : 'N/A'}
              </div>
            </div>
          </div>

          {!publicMode && !apt.building && (
            <div className="chip-row mt-1.5 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap text-xs md:mt-2 md:flex-wrap md:whitespace-normal">
              <span
                className={`rounded px-1.5 py-0.5 font-bold ${
                  apt.guardrailStatus === 'PASS'
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : apt.guardrailStatus === 'OVER_CAP'
                      ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                      : 'bg-slate-700/60 text-slate-300'
                }`}
              >
                {apt.guardrailStatus === 'OVER_CAP' ? 'OVER CAP' : apt.guardrailStatus}
              </span>

              {noise && (
                <span
                  title={`Night noise & traffic: ${noise.summary}`}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${NOISE_STYLE[noise.level].badge}`}
                >
                  <Volume2 className="h-3 w-3" aria-hidden />
                  {NOISE_STYLE[noise.level].label}
                </span>
              )}

              {apt.applicationStatus && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-medium text-slate-200">
                  {apt.applicationStatus}
                </span>
              )}

              {apt.monthlyRentPhp > 0 && (
                <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-slate-300">
                  ₱{apt.monthlyRentPhp.toLocaleString()}/mo
                </span>
              )}

              {apt.moveInCashNzd > 0 && (
                <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-slate-300">
                  ${apt.moveInCashNzd.toLocaleString()} move-in
                </span>
              )}
            </div>
          )}
        </div>

        {everydayPlan && (
          <button
            type="button"
            onClick={() => onShowEveryday(apt.id)}
            title={`Show everyday loop from ${apt.name}`}
            className="mt-1.5 flex min-h-9 w-full items-center gap-2 rounded-lg bg-slate-950/70 px-2 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Repeat className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden />
            <span className="truncate">
              Everyday route
              <span className="sr-only"> from {apt.name},</span>
            </span>
            <span className="ml-auto shrink-0 text-slate-400">
              {formatWalkMinutes(everydayPlan.route.durationSec)}
            </span>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 font-bold ${GRADE_BADGE_CLASSES[everydayPlan.grade]}`}
            >
              <span className="sr-only">grade </span>
              {everydayPlan.grade} {everydayPlan.score}
            </span>
          </button>
        )}

        {yours.length > 0 && (
          <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-2 py-1.5 text-xs text-emerald-100">
            <span className="font-semibold">On your list:</span>
            {yours.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => onSelectApartment(a.id)}
                className="block py-0.5 text-left font-semibold text-emerald-300 hover:underline"
              >
                {a.name}
                {a.weeklyRentNzd > 0 && `, $${a.weeklyRentNzd} a week`}
              </button>
            ))}
          </div>
        )}

        {(apt.building?.likely || apt.building?.shortStay) && (
          <p className="mt-2 text-xs text-amber-200">
            {apt.building.likely && 'Probably apartments, but the map data does not confirm it. '}
            {apt.building.shortStay && 'A hotel or short-stay business also uses this address.'}
          </p>
        )}

        {expanded && (
          <div className="cursor-default">
            {apt.building ? <AreaRentsLine place={apt} /> : <AreaRentLine apartment={apt} />}
            <FloodLine
              result={floodResult}
              failed={floodFailed}
              loading={floodLoading}
              onOpen={() => onShowFlood(apt.id)}
            />

            {noise && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-300">
                <Volume2 className="mt-px h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                <span>
                  <span
                    className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-bold ${NOISE_STYLE[noise.level].badge}`}
                  >
                    {NOISE_STYLE[noise.level].label} night noise
                  </span>
                  <span className="text-slate-400">{noise.summary}</span>
                </span>
              </p>
            )}

            {effort && (
              <p className="mt-2 text-xs text-slate-300">
                Steepest within 150 m of the door: {effort.immediate150mMaxPct.toFixed(1)}%
                {!effort.hasStreetCoverage && ' (route only)'}
              </p>
            )}

            {apt.featuresNotes && (
              <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-300">
                {apt.featuresNotes}
              </p>
            )}

            {hasPrivateDetails && (
              <div className="mt-1.5 space-y-0.5 rounded-lg border border-amber-500/20 bg-amber-950/20 px-2 py-1.5 text-xs text-amber-200/90">
                {apt.activeUnitRef && <div className="font-medium">{apt.activeUnitRef}</div>}
                {apt.agentContact && <div className="text-sky-300/90">Contact: {apt.agentContact}</div>}
                {apt.privateNotes && <div className="text-amber-300/80">Note: {apt.privateNotes}</div>}
                {(apt.viewingUrl || apt.listingUrl || (apt.otherUnits && apt.otherUnits.length > 0)) && (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {apt.viewingUrl && (
                      <a
                        href={apt.viewingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-8 items-center gap-1 font-semibold text-emerald-300 hover:text-emerald-200"
                      >
                        <span>Book Viewing</span>
                        <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    )}
                    {apt.listingUrl && (
                      <a
                        href={apt.listingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-8 items-center gap-1 font-semibold text-sky-300 hover:text-sky-200"
                      >
                        <span>Open Listing</span>
                        <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    )}
                    {apt.otherUnits?.map((u) => (
                      <a
                        key={u.url}
                        href={u.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-8 items-center gap-1 font-semibold text-sky-300 hover:text-sky-200"
                      >
                        <span>{u.label}</span>
                        <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    ))}
                  </div>
                )}
                {apt.listingCheckedOn && (
                  <div className={apt.listingGone ? 'font-semibold text-rose-300' : 'text-slate-400'}>
                    {apt.listingGone ? 'Not listed' : 'Listing live'} when checked on{' '}
                    {new Date(`${apt.listingCheckedOn}T00:00`).toLocaleDateString('en-NZ', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </div>
                )}
              </div>
            )}

            {!publicMode && !apt.id.startsWith('custom-') && (
              <ViewingChecklist apartment={apt} state={viewings} />
            )}
            <ChildcareList
              apartmentName={apt.name}
              centres={childcareCentres}
              failed={childcareFailed}
              onRetry={onRetryChildcare}
              onRoute={(c) => onChildcareRoute(apt.id, c)}
            />
            <LocalSchools apartment={apt} state={schools} onOpen={onOpenSchools} />
          </div>
        )}

        <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-1 text-xs font-semibold">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => onToggleExpanded(apt.id, !expanded)}
            className="flex min-h-8 items-center gap-1 text-sky-300 hover:text-sky-200"
          >
            {expanded ? 'Fewer details' : 'More details'}
            <span className="sr-only"> for {apt.name}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition ${expanded ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </button>
          {apt.building ? (
            <a
              href={`https://www.google.com/search?q=${encodeURIComponent(
                `"${apt.address}" ${apt.name === apt.address ? '' : apt.name} Auckland apartment for rent`,
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 text-sky-300 hover:text-sky-200"
            >
              Search Google for rentals here
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          ) : !expanded && !publicMode && apt.listingUrl ? (
            <a
              href={apt.listingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 text-sky-300 hover:text-sky-200"
            >
              Open listing
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          ) : (
            <a
              href={streetViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 text-sky-300 hover:text-sky-200"
            >
              Street View
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          )}
        </div>
      </div>
    );
  },
);
