import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GitCompare,
  Loader2,
  MapPin,
  MoreHorizontal,
  PanelLeftClose,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  Apartment,
  ApartmentEffortSummary,
  Destination,
  FilterPreset,
  ListSource,
  PinDropMode,
  SortKey,
} from '../types';
import { apartments as privateApartments, settings } from 'virtual:private-data';
import type { MergeResult } from '../lib/importMerge';
import { useSchools } from './LocalSchools';
import type { FloodResults } from '../lib/useFlood';
import type { ViewingsState } from './ViewingChecklist';
import { CAMPUSES, CAMPUS_GROUPS } from '../lib/campuses';
import type { ChildcareNear } from '../lib/childcare';
import type { EverydayPlan } from '../lib/everyday';
import type { NoiseProfile } from '../lib/noise';
import { isStarted } from '../lib/viewings';
import { useIsPhone } from './Sheet';
import { AddressSearchBox } from './sidebar/AddressSearchBox';
import { ApartmentCard } from './sidebar/ApartmentCard';
import { useApartmentImport } from './sidebar/useApartmentImport';

/** Cards drawn at once: the building list is long, and each card holds schools, childcare and more */
const PAGE = 40;

const ACTION =
  'flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-slate-800 px-2.5 text-xs font-semibold text-slate-100 transition hover:bg-slate-700 md:gap-1.5 md:px-3';
const MENU_ROW =
  'flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[13px] font-medium text-slate-100 transition hover:bg-slate-700 disabled:opacity-50';

export interface ApartmentSidebarProps {
  list: ListSource;
  myCount: number;
  buildingCount: number;
  onChangeList: (list: ListSource) => void;
  /** Buildings graded so far, or null when that does not apply */
  scored: number | null;
  listingsByBuilding: Record<string, Apartment[]>;
  startedCount: number;
  campus: Destination;
  onChangeCampus: (id: string) => void;
  apartments: Apartment[];
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  campusPeakByApartmentId: Record<string, number>;
  selectedApartmentId: string;
  publicMode: boolean;
  pinDropMode: PinDropMode;
  onSelectApartment: (apartmentId: string) => void;
  /** Select without leaving the list */
  onPickImported: (apartmentId: string) => void;
  onAddCustomApartments: (newApartments: Apartment[]) => MergeResult;
  onChangePinDropMode: (mode: PinDropMode) => void;
  onTogglePublicMode: () => void;
  onOpenCompare: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  sharedView: boolean;
  onHide: () => void;
  childcare: { byApartment: Record<string, ChildcareNear[]>; failed: boolean; retry: () => void };
  onChildcareRoute: (apartmentId: string, centre: ChildcareNear) => void;
  viewings: ViewingsState;
  flood: { results: FloodResults; failed: boolean; loading?: boolean };
  noiseByApartmentId?: Record<string, NoiseProfile>;
  onShowFlood: (apartmentId: string) => void;
  onOpenViewings: () => void;
  everyday: Record<string, EverydayPlan>;
  onShowEveryday: (apartmentId: string) => void;
  /** The building list is only worked out when something needs it */
  onNeedEveryday: (needed: boolean) => void;
  /** Phone: the card to open and scroll to; a new object asks again */
  details: { id: string } | null;
}

/** True only where the page holds the user's own listings, see vite.config.ts */
const HAS_PRIVATE = privateApartments.length > 0;

export const ApartmentSidebar: React.FC<ApartmentSidebarProps> = React.memo(
  ({
    list,
    myCount,
    buildingCount,
    onChangeList,
    scored,
    listingsByBuilding,
    startedCount,
    campus,
    onChangeCampus,
    apartments,
    effortByApartmentId,
    campusPeakByApartmentId,
    selectedApartmentId,
    publicMode,
    pinDropMode,
    onSelectApartment,
    onPickImported,
    onAddCustomApartments,
    onChangePinDropMode,
    onTogglePublicMode,
    onOpenCompare,
    onExportCsv,
    onExportJson,
    sharedView,
    onHide,
    childcare,
    onChildcareRoute,
    viewings,
    flood,
    noiseByApartmentId,
    onShowFlood,
    onOpenViewings,
    everyday,
    onShowEveryday,
    onNeedEveryday,
    details,
  }) => {
    const [schoolsWanted, setSchoolsWanted] = useState(false);
    const schools = useSchools(schoolsWanted);
    const handleOpenSchools = useCallback(() => setSchoolsWanted(true), []);

    const buildings = list === 'buildings';
    const phone = useIsPhone();
    const [tool, setTool] = useState<'' | 'add' | 'more'>('');
    const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
    const [opened, setOpened] = useState<Record<string, boolean>>({});
    const root = useRef<HTMLElement>(null);
    const [nameQuery, setNameQuery] = useState('');
    const [limit, setLimit] = useState(PAGE);
    const [sortKey, setSortKey] = useState<SortKey>('effort');
    const [filterPreset, setFilterPreset] = useState<FilterPreset | 'shortlist'>('all');
    const [copiedLink, setCopiedLink] = useState(false);

    const { importing, importStatus, importError, setImportError, fileInputRef, handleFileImport } =
      useApartmentImport({
        knownApartments: apartments,
        onAddCustomApartments,
        onPickImported,
      });

    useEffect(() => {
      const listingsOnly = filterPreset === 'withinCap' || filterPreset === 'topPicks';
      if (
        (publicMode && filterPreset !== 'all' && filterPreset !== 'flatGentle') ||
        (buildings && listingsOnly)
      ) {
        setFilterPreset('all');
      }
    }, [publicMode, filterPreset, buildings]);

    const handleCopyShareLink = async () => {
      const url = new URL(window.location.href);
      url.searchParams.set('mode', 'public');
      url.searchParams.set('shared', '1');
      try {
        await navigator.clipboard.writeText(url.toString());
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 12_000);
      } catch {
        window.prompt('Copy shareable Agency / Public link:', url.toString());
      }
    };

    const filteredAndSorted = useMemo(() => {
      const words = nameQuery.toLowerCase().split(/\s+/).filter(Boolean);
      const filtered = apartments.filter((apt) => {
        if (words.length > 0) {
          const text = `${apt.name} ${apt.address} ${apt.building?.otherAddresses ?? ''} ${apt.layout ?? ''}`.toLowerCase();
          if (!words.every((w) => text.includes(w))) return false;
        }
        const effort = effortByApartmentId[apt.id];
        if (filterPreset === 'flatGentle') {
          return (
            effort !== undefined &&
            (campusPeakByApartmentId[apt.id] ?? effort.returnHomePeakPct) <= 10
          );
        }
        if (!publicMode && filterPreset === 'shortlist') {
          const v = viewings.viewings[apt.id];
          return isStarted(v) && v.status !== 'out';
        }
        if (!publicMode && filterPreset === 'withinCap') {
          return apt.guardrailStatus === 'PASS';
        }
        if (!publicMode && filterPreset === 'topPicks') {
          const status = apt.applicationStatus.toLowerCase();
          return status.includes('top') || status.includes('viewing');
        }
        return true;
      });

      return [...filtered].sort((a, b) => {
        const effA = effortByApartmentId[a.id];
        const effB = effortByApartmentId[b.id];

        if (sortKey === 'effort' || (buildings && sortKey === 'rent')) {
          return (effB?.score ?? -1) - (effA?.score ?? -1);
        }
        if (sortKey === 'everyday') {
          return (everyday[b.id]?.score ?? -1) - (everyday[a.id]?.score ?? -1);
        }
        if (sortKey === 'peakGrade') {
          const peakA = campusPeakByApartmentId[a.id] ?? Number.MAX_SAFE_INTEGER;
          const peakB = campusPeakByApartmentId[b.id] ?? Number.MAX_SAFE_INTEGER;
          return peakA - peakB;
        }
        if (sortKey === 'walkTime') {
          return (
            (effA?.walkToCampusDurationSec ?? 99999) - (effB?.walkToCampusDurationSec ?? 99999)
          );
        }
        if (sortKey === 'rent') {
          const rentA = a.weeklyRentNzd > 0 ? a.weeklyRentNzd : Number.MAX_SAFE_INTEGER;
          const rentB = b.weeklyRentNzd > 0 ? b.weeklyRentNzd : Number.MAX_SAFE_INTEGER;
          return rentA - rentB;
        }
        return 0;
      });
    }, [
      apartments,
      effortByApartmentId,
      campusPeakByApartmentId,
      everyday,
      filterPreset,
      publicMode,
      sortKey,
      viewings.viewings,
      buildings,
      nameQuery,
    ]);

    useEffect(() => onNeedEveryday(sortKey === 'everyday'), [sortKey, onNeedEveryday]);
    useEffect(() => setLimit(PAGE), [list, filterPreset, sortKey, nameQuery, campus.id]);

    const shown = useMemo(() => {
      const top = filteredAndSorted.slice(0, limit);
      const selected = filteredAndSorted.findIndex((a) => a.id === selectedApartmentId);
      return selected >= limit ? [filteredAndSorted[selected], ...top] : top;
    }, [filteredAndSorted, limit, selectedApartmentId]);

    useEffect(() => {
      if (!details) return;
      setNameQuery('');
      setFilterPreset('all');
      setOpened((o) => ({ ...o, [details.id]: true }));
      const frame = requestAnimationFrame(() => {
        const card = root.current?.querySelector(`[data-card="${CSS.escape(details.id)}"]`);
        const scroller = root.current?.closest('[data-sheet-body]');
        if (card && scroller) {
          scroller.scrollTop +=
            card.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
        }
      });
      return () => cancelAnimationFrame(frame);
    }, [details]);

    const handleToggleExpanded = useCallback((apartmentId: string, nextExpanded: boolean) => {
      setOpened((o) => ({ ...o, [apartmentId]: nextExpanded }));
    }, []);

    const showFilterInput = !phone || mobileFilterOpen || nameQuery.length > 0;

    return (
      <aside
        ref={root}
        className="no-print flex w-full shrink-0 flex-col bg-slate-950 text-slate-100 md:h-full md:w-[380px] md:overflow-hidden md:border-r md:border-slate-800 lg:w-[410px]"
      >
        {/* Brand header on desktop; on phone the sheet provides the header */}
        <div className="hidden items-start justify-between gap-2 px-4 pt-3 md:flex">
          <div>
            <h1 className="text-base font-bold tracking-tight text-white">
              Auckland CBD Terrain Explorer
            </h1>
            <p className="text-xs text-slate-400">3D slopes and walking effort to your campus</p>
          </div>
          <button
            id="hide-apartments"
            type="button"
            onClick={onHide}
            aria-label="Hide apartments panel"
            title="Hide this panel"
            className="hidden items-center rounded-lg bg-slate-800 p-1.5 text-slate-300 transition hover:bg-slate-700 hover:text-white md:flex"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {/* Row 1 on phone combines list switcher + campus selector; stacked cleanly on desktop */}
        <div className="flex items-center gap-1.5 px-3 pt-1 md:flex-col md:items-stretch md:gap-2.5 md:px-4 md:pt-2.5">
          {myCount > 0 && (
            <div
              role="group"
              aria-label="What to show"
              className="grid shrink-0 grid-cols-2 gap-0.5 rounded-lg bg-slate-900 p-0.5 md:gap-1 md:p-1"
            >
              {(
                [
                  ['mine', phone ? `Mine (${myCount})` : `My list (${myCount})`],
                  ['buildings', phone ? `All (${buildingCount})` : `All buildings (${buildingCount})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={list === id}
                  onClick={() => list !== id && onChangeList(id)}
                  className={`min-h-8 rounded-md px-2 text-xs font-semibold transition md:min-h-9 ${
                    list === id ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <label
              htmlFor="campus"
              className="sr-only shrink-0 text-[13px] font-semibold text-slate-200 md:not-sr-only"
            >
              Campus
            </label>
            <select
              id="campus"
              name="campus"
              aria-label="Campus"
              value={campus.id}
              onChange={(e) => onChangeCampus(e.target.value)}
              className="min-h-9 w-full min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none md:min-h-10 md:text-sm"
            >
              {CAMPUS_GROUPS.map((g) => (
                <optgroup key={g.id} label={g.label}>
                  {CAMPUSES.filter((c) => c.group === g.id).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.address})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        </div>

        {buildings && (
          <div className="px-3 md:px-4">
            <p className="mt-1.5 hidden text-xs text-slate-400 md:block">
              Apartment buildings in the city centre. Being listed here doesn't mean a unit is for rent now.
            </p>
            {scored !== null && scored < buildingCount && (
              <p role="status" className="mt-1 text-xs text-sky-300">
                Working out scores: {scored} of {buildingCount}
              </p>
            )}
          </div>
        )}

        {/* Quick text filter (always visible on desktop; 1-tap toggle on phone) */}
        {showFilterInput && (
          <div className="px-3 pt-1.5 md:px-4 md:pt-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <input
                id="apartment-filter"
                name="apartmentFilter"
                type="search"
                value={nameQuery}
                onChange={(e) => setNameQuery(e.target.value)}
                placeholder={
                  buildings
                    ? 'Filter buildings by name or street…'
                    : 'Filter my list by name or street…'
                }
                aria-label={
                  buildings
                    ? 'Filter buildings by name or street'
                    : 'Filter my list by name or street'
                }
                className="min-h-9 w-full rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-8 text-xs text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:outline-none"
              />
              {nameQuery && (
                <button
                  type="button"
                  onClick={() => setNameQuery('')}
                  aria-label="Clear filter"
                  className="absolute right-0 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Everyday actions row (unclipped on 390px mobile) */}
        <div className="px-3 pt-1.5 md:px-4 md:pt-2.5">
          <div className="chip-row flex items-center gap-1 overflow-x-auto md:gap-1.5">
            <button type="button" onClick={onOpenCompare} className={ACTION}>
              <GitCompare className="h-3.5 w-3.5 text-sky-300 md:h-4 md:w-4" aria-hidden />
              Compare
            </button>
            {!publicMode && (
              <button type="button" onClick={onOpenViewings} className={ACTION}>
                <ClipboardCheck className="h-3.5 w-3.5 text-amber-300 md:h-4 md:w-4" aria-hidden />
                Viewings{startedCount > 0 && ` (${startedCount})`}
              </button>
            )}
            {phone && (
              <button
                type="button"
                aria-expanded={showFilterInput}
                aria-label="Filter list by name or street"
                onClick={() => {
                  if (showFilterInput && nameQuery) setNameQuery('');
                  setMobileFilterOpen((o) => !o);
                }}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-100 transition hover:bg-slate-700 ${
                  showFilterInput ? 'bg-slate-600' : ''
                }`}
              >
                <Search className="h-4 w-4 text-sky-300" aria-hidden />
              </button>
            )}
            <button
              type="button"
              aria-expanded={tool === 'add'}
              onClick={() => setTool(tool === 'add' ? '' : 'add')}
              className={`${ACTION} ${tool === 'add' ? 'bg-slate-600' : ''}`}
            >
              <MapPin className="h-3.5 w-3.5 text-sky-300 md:h-4 md:w-4" aria-hidden />
              Add
            </button>
            <button
              type="button"
              aria-expanded={tool === 'more'}
              aria-label={phone ? 'More options' : undefined}
              onClick={() => setTool(tool === 'more' ? '' : 'more')}
              className={`${
                phone
                  ? 'ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-100 transition hover:bg-slate-700'
                  : ACTION
              } ${tool === 'more' ? 'bg-slate-600' : ''}`}
            >
              <MoreHorizontal className="h-4 w-4 text-sky-300" aria-hidden />
              {!phone && 'More'}
            </button>
          </div>

          <input
            id="apartment-import-file"
            name="apartmentImportFile"
            ref={fileInputRef}
            type="file"
            accept=".csv,.json"
            onChange={handleFileImport}
            className="hidden"
          />

          {tool === 'more' && (
            <div className="mt-2 rounded-xl bg-slate-800/80 p-1">
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className={MENU_ROW}
              >
                {importing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" aria-hidden />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-slate-300" aria-hidden />
                )}
                Import a CSV or JSON file
              </button>

              <button type="button" onClick={onExportCsv} className={MENU_ROW}>
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
                Export as CSV
              </button>

              <button type="button" onClick={onExportJson} className={MENU_ROW}>
                <Download className="h-3.5 w-3.5 text-sky-400" aria-hidden />
                Export as JSON
              </button>

              {!sharedView && (
                <button
                  type="button"
                  onClick={onTogglePublicMode}
                  title={
                    publicMode
                      ? 'Show budget and private notes again'
                      : HAS_PRIVATE
                        ? "Hides budget and notes on screen only. They stay readable in the page's code, so do not send this to anyone yet"
                        : 'Hides your notes and viewings on screen'
                  }
                  className={MENU_ROW}
                >
                  {publicMode ? (
                    <EyeOff className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <Eye className="h-3.5 w-3.5" aria-hidden />
                  )}
                  <span>
                    {publicMode ? 'Turn agency view off' : 'Agency view: hide budget and notes'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyShareLink}
                title={
                  HAS_PRIVATE
                    ? "Copy link. Warning: private notes are hidden on screen but still readable in the page's code"
                    : 'Copy a link to this view'
                }
                className={MENU_ROW}
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden />
                    <span>Copy a link to this view</span>
                  </>
                )}
              </button>
            </div>
          )}

          {publicMode && !sharedView && (
            <p className="mt-1.5 text-xs text-sky-200">
              Agency view is on: budget and notes are hidden on screen.{' '}
              <button type="button" onClick={onTogglePublicMode} className="font-semibold underline">
                Turn off
              </button>
            </p>
          )}
          {copiedLink && (
            <p
              role="status"
              className="mt-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1.5 text-xs text-amber-200"
            >
              Link copied.{' '}
              {HAS_PRIVATE &&
                "Budget and notes are hidden on screen, but someone technical can still read them in the page's code. "}
              Apartments you added yourself are not included.
            </p>
          )}
          {importStatus && (
            <div
              role="status"
              className="mt-1.5 rounded-lg border border-sky-500/30 bg-sky-950/60 px-2.5 py-1.5 text-xs text-sky-200"
            >
              {importStatus}
            </div>
          )}
          {importError && (
            <div
              role="alert"
              className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-xs text-rose-200"
            >
              <span>{importError}</span>
              <button
                type="button"
                aria-label="Dismiss import error"
                onClick={() => setImportError(null)}
                className="flex h-7 w-7 items-center justify-center rounded hover:bg-rose-900/60"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>

        {tool === 'add' && (
          <AddressSearchBox
            pinDropMode={pinDropMode}
            onChangePinDropMode={onChangePinDropMode}
            onAddCustomApartments={onAddCustomApartments}
            onSelectApartment={onSelectApartment}
          />
        )}

        {/* Sort & Filter Controls */}
        <div className="border-b border-slate-800 px-3 py-1.5 md:px-4 md:py-2">
          <div className="chip-row -mx-3 flex items-center gap-1.5 overflow-x-auto px-3 md:mx-0 md:flex-wrap md:px-0">
            <select
              id="apartment-sort"
              name="apartmentSort"
              value={buildings && sortKey === 'rent' ? 'effort' : sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              aria-label="Sort apartments by"
              className="h-9 w-[9rem] shrink-0 rounded-full border border-slate-700 bg-slate-900 px-2.5 text-xs font-medium text-slate-200 md:w-auto md:px-3"
            >
              <option value="effort">Easiest first</option>
              <option value="everyday">Easiest everyday route</option>
              <option value="peakGrade">Gentlest slope</option>
              <option value="walkTime">Shortest walk</option>
              {!buildings && <option value="rent">Lowest rent</option>}
            </select>

            <button
              type="button"
              aria-pressed={filterPreset === 'all'}
              onClick={() => setFilterPreset('all')}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                filterPreset === 'all'
                  ? 'bg-sky-500 font-semibold text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              All ({apartments.length})
            </button>

            <button
              type="button"
              aria-pressed={filterPreset === 'flatGentle'}
              onClick={() => setFilterPreset('flatGentle')}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                filterPreset === 'flatGentle'
                  ? 'bg-emerald-500 font-semibold text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              No slope over 10%
            </button>

            {!publicMode && (
              <>
                {!buildings && settings.weeklyCapNzd !== undefined && (
                  <button
                    type="button"
                    aria-pressed={filterPreset === 'withinCap'}
                    onClick={() => setFilterPreset('withinCap')}
                    className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                      filterPreset === 'withinCap'
                        ? 'bg-teal-400 font-semibold text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    Within ${settings.weeklyCapNzd} a week
                  </button>
                )}

                <button
                  type="button"
                  aria-pressed={filterPreset === 'shortlist'}
                  onClick={() => setFilterPreset('shortlist')}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                    filterPreset === 'shortlist'
                      ? 'bg-amber-300 font-semibold text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  My viewings
                </button>

                {!buildings && HAS_PRIVATE && (
                  <button
                    type="button"
                    aria-pressed={filterPreset === 'topPicks'}
                    onClick={() => setFilterPreset('topPicks')}
                    className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                      filterPreset === 'topPicks'
                        ? 'bg-amber-400 font-semibold text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" aria-hidden />
                    Top Picks
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Scrollable Apartment Cards */}
        <div className="space-y-2 px-3 py-2.5 md:flex-1 md:space-y-2.5 md:overflow-y-auto md:py-3">
          {filteredAndSorted.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
              No {buildings ? 'buildings' : 'apartments'} match.
            </div>
          ) : (
            shown.map((apt) => {
              const yours = publicMode ? [] : listingsByBuilding[apt.id] ?? [];
              const isSelected = apt.id === selectedApartmentId;
              const expanded = opened[apt.id] ?? (isSelected && !phone);

              return (
                <ApartmentCard
                  key={apt.id}
                  apt={apt}
                  yours={yours}
                  effort={effortByApartmentId[apt.id]}
                  peakGrade={campusPeakByApartmentId[apt.id]}
                  everydayPlan={everyday[apt.id]}
                  isSelected={isSelected}
                  expanded={expanded}
                  publicMode={publicMode}
                  viewings={viewings}
                  floodResult={flood.results[apt.id]}
                  floodFailed={flood.failed}
                  floodLoading={Boolean(flood.loading)}
                  noise={noiseByApartmentId?.[apt.id]}
                  childcareCentres={childcare.byApartment[apt.id]}
                  childcareFailed={childcare.failed}
                  onRetryChildcare={childcare.retry}
                  schools={schools}
                  onOpenSchools={handleOpenSchools}
                  onSelectApartment={onSelectApartment}
                  onToggleExpanded={handleToggleExpanded}
                  onShowEveryday={onShowEveryday}
                  onShowFlood={onShowFlood}
                  onChildcareRoute={onChildcareRoute}
                />
              );
            })
          )}
          {filteredAndSorted.length > limit && (
            <button
              type="button"
              onClick={() => setLimit((n) => n + PAGE)}
              className="min-h-10 w-full rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-sky-300 hover:bg-slate-800"
            >
              Show {Math.min(PAGE, filteredAndSorted.length - limit)} more of{' '}
              {filteredAndSorted.length}
            </button>
          )}
        </div>
      </aside>
    );
  },
);
