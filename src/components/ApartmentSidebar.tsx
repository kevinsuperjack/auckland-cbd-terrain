import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  ClipboardCheck,
  GitCompare,
  Loader2,
  MapPin,
  MoreHorizontal,
  PanelLeftClose,
  Repeat,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  Destination,
  Apartment,
  ApartmentEffortSummary,
  EffortGrade,
  FilterPreset,
  GeocodingResult,
  ListSource,
  PinDropMode,
  SortKey,
} from '../types';
import { geocodeBatchWithPacing, isInAuckland, searchAucklandCbdAddress } from '../lib/geocoding';
import { apartments as privateApartments, settings } from 'virtual:private-data';
import type { MergeResult } from '../lib/importMerge';
import { LocalSchools, useSchools } from './LocalSchools';
import { AreaRentLine, AreaRentsLine } from './AreaRentLine';
import { FloodLine, type FloodResults } from './FloodPanel';
import { ChildcareList } from './ChildcareList';
import { ViewingChecklist, type ViewingsState } from './ViewingChecklist';
import { CAMPUSES, CAMPUS_GROUPS } from '../lib/campuses';
import type { ChildcareNear } from '../lib/childcare';
import type { EverydayPlan } from '../lib/everyday';
import { isStarted } from '../lib/viewings';
import { useIsPhone } from './Sheet';
import { parseApartmentsCsv, parseApartmentsJson } from '../lib/csv';

/** Cards drawn at once: the building list is long, and each card holds schools, childcare and more */
const PAGE = 40;

const ACTION =
  'flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-slate-800 px-3.5 text-[13px] font-semibold text-slate-100 transition hover:bg-slate-700';
const MENU_ROW =
  'flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[13px] font-medium text-slate-100 transition hover:bg-slate-700 disabled:opacity-50';

interface ApartmentSidebarProps {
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
  flood: { results: FloodResults; failed: boolean };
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

const GRADE_BADGE_CLASSES: Record<EffortGrade, string> = {
  A: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50',
  B: 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/50',
  C: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50',
  D: 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/50',
  F: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/50',
};

function formatWalkMinutes(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  return `${Math.max(1, Math.round(sec / 60))} min`;
}

function getSlopePillClasses(pct: number): string {
  if (pct < 3) return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  if (pct < 6) return 'bg-yellow-500/15 text-yellow-200 border-yellow-500/30';
  if (pct <= 10) return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
}

export const ApartmentSidebar: React.FC<ApartmentSidebarProps> = ({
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
  onShowFlood,
  onOpenViewings,
  everyday,
  onShowEveryday,
  onNeedEveryday,
  details,
}) => {
  const schools = useSchools();
  const buildings = list === 'buildings';
  const phone = useIsPhone();
  const [tool, setTool] = useState<'' | 'add' | 'more'>('');
  /** Cards the user opened or shut; otherwise only the selected card is open, and none on a phone */
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const root = useRef<HTMLElement>(null);
  const [nameQuery, setNameQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [sortKey, setSortKey] = useState<SortKey>('effort');
  const [filterPreset, setFilterPreset] = useState<FilterPreset | 'shortlist'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodingResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);

  // Reset private filters when entering publicMode
  useEffect(() => {
    const listingsOnly = filterPreset === 'withinCap' || filterPreset === 'topPicks';
    if ((publicMode && filterPreset !== 'all' && filterPreset !== 'flatGentle') || (buildings && listingsOnly)) {
      setFilterPreset('all');
    }
  }, [publicMode, filterPreset, buildings]);

  // Debounced Nominatim CBD search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3) {
      setSearchResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(async () => {
      try {
        const results = await searchAucklandCbdAddress(trimmed, controller.signal);
        if (!controller.signal.aborted) {
          setSearchResults(results);
          setSearching(false);
          if (results.length === 0) {
            setSearchError('No matching Auckland CBD addresses found.');
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setSearching(false);
          setSearchError(err instanceof Error ? err.message : 'Address search failed.');
        }
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  // Cleanup any in-flight batch geocoding on unmount
  useEffect(() => {
    return () => {
      importAbortRef.current?.abort();
    };
  }, []);

  const handleSelectGeocodedAddress = (res: GeocodingResult) => {
    const id = `custom-search-${Date.now()}`;
    const newApt: Apartment = {
      id,
      name: res.shortLabel || res.address,
      address: res.address,
      lat: res.lat,
      lng: res.lng,
      layout: 'Custom Check',
      weeklyRentNzd: 0,
      weeklyRangeNzd: 'Unlisted',
      monthlyRentNzd: 0,
      monthlyRentPhp: 0,
      moveInCashNzd: 0,
      guardrailStatus: 'UNKNOWN',
      applicationStatus: 'Custom Address',
      featuresNotes: 'Added via Auckland CBD address search',
      activeUnitRef: '',
      privateNotes: '',
      portalLabel: 'Address Check',
      isCustom: true,
    };

    onSelectApartment(onAddCustomApartments([newApt]).firstId);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
  };

  const handleCopyShareLink = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'public');
    url.searchParams.set('shared', '1');
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 12_000);
    } catch {
      // Fallback prompt if clipboard API blocked
      window.prompt('Copy shareable Agency / Public link:', url.toString());
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;

    setImporting(true);
    setImportError(null);
    setImportStatus(`Reading ${file.name}...`);

    try {
      const text = await file.text();
      const isJson =
        file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{');
      const parsed = isJson ? parseApartmentsJson(text) : parseApartmentsCsv(text);

      if (parsed.length === 0) {
        setImportError('No valid apartment rows were found in the imported file.');
        setImportStatus(null);
        setImporting(false);
        return;
      }

      const missingIndices: number[] = [];
      const queries: string[] = [];
      parsed.forEach((apt, idx) => {
        // Missing, mistyped or swapped coordinates are looked up from the address instead
        if (!isInAuckland(apt.lat, apt.lng)) {
          missingIndices.push(idx);
          queries.push(apt.address || apt.name);
        }
      });

      const resolved = [...parsed];
      if (queries.length > 0) {
        setImportStatus(`Geocoding ${queries.length} address(es) safely...`);
        const geoResults = await geocodeBatchWithPacing(
          queries,
          (completed, total) => {
            if (!controller.signal.aborted) {
              setImportStatus(`Geocoding ${completed}/${total} imported addresses...`);
            }
          },
          controller.signal,
        );

        missingIndices.forEach((aptIdx, geoIdx) => {
          const match = geoResults[geoIdx];
          if (match) {
            resolved[aptIdx] = {
              ...resolved[aptIdx],
              lat: match.lat,
              lng: match.lng,
            };
          }
        });
      }

      const validApts = resolved.filter(
        (a) => isInAuckland(a.lat, a.lng),
      );
      const skipped = resolved.length - validApts.length;

      const result = validApts.length > 0 ? onAddCustomApartments(validApts) : null;
      if (result) onPickImported(result.firstId); // stays on the list, where the result is reported

      setImportStatus(
        [
          `${result?.added ?? 0} added, ${result?.updated ?? 0} updated.`,
          skipped > 0 && `${skipped} skipped: the address was not found in central Auckland, or address search is down.`,
        ]
          .filter(Boolean)
          .join(' '),
      );
      if (skipped === 0) window.setTimeout(() => setImportStatus(null), 5000);
    } catch (err) {
      if (!controller.signal.aborted) {
        setImportError(err instanceof Error ? err.message : 'Failed to import file.');
        setImportStatus(null);
      }
    } finally {
      if (!controller.signal.aborted) {
        setImporting(false);
      }
    }
  };

  const filteredAndSorted = useMemo(() => {
    const words = buildings ? nameQuery.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const filtered = apartments.filter((apt) => {
      const text = `${apt.name} ${apt.address} ${apt.building?.otherAddresses ?? ''}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
      const effort = effortByApartmentId[apt.id];
      if (filterPreset === 'flatGentle') {
        return effort !== undefined && (campusPeakByApartmentId[apt.id] ?? effort.returnHomePeakPct) <= 10;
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
        return (effA?.walkToCampusDurationSec ?? 99999) - (effB?.walkToCampusDurationSec ?? 99999);
      }
      if (sortKey === 'rent') {
        const rentA = a.weeklyRentNzd > 0 ? a.weeklyRentNzd : Number.MAX_SAFE_INTEGER;
        const rentB = b.weeklyRentNzd > 0 ? b.weeklyRentNzd : Number.MAX_SAFE_INTEGER;
        return rentA - rentB;
      }
      return 0;
    });
  }, [apartments, effortByApartmentId, campusPeakByApartmentId, everyday, filterPreset, publicMode, sortKey, viewings.viewings, buildings, nameQuery]);

  useEffect(() => onNeedEveryday(sortKey === 'everyday'), [sortKey, onNeedEveryday]);

  // Start again from the top of the list when its contents change
  useEffect(() => setLimit(PAGE), [list, filterPreset, sortKey, nameQuery, campus.id]);

  // A building picked on the map may be further down than the cards drawn so far, so it goes first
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
      if (card && scroller) scroller.scrollTop += card.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
    });
    return () => cancelAnimationFrame(frame);
  }, [details]);

  return (
    <aside ref={root} className="no-print flex w-full shrink-0 flex-col bg-slate-950 text-slate-100 md:h-full md:w-[380px] md:overflow-hidden md:border-r md:border-slate-800 lg:w-[410px]">
      {/* Brand header on a computer; on a phone the sheet has its own title */}
      <div className="hidden items-start justify-between gap-2 px-4 pt-3 md:flex">
        <div>
          <h1 className="text-base font-bold tracking-tight text-white">Auckland CBD Terrain Explorer</h1>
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

      {/* Which list: the user's own listings or every building */}
      <div className="px-4 pt-0.5 md:pt-3">
        {myCount > 0 && (
          <div role="group" aria-label="What to show" className="grid grid-cols-2 gap-1 rounded-lg bg-slate-900 p-1">
            {(
              [
                ['mine', `My list (${myCount})`],
                ['buildings', `All buildings (${buildingCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={list === id}
                onClick={() => list !== id && onChangeList(id)}
                className={`min-h-9 rounded-md px-2 text-xs font-semibold transition ${
                  list === id ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {buildings && (
          <>
            <p className={`text-xs text-slate-400 ${myCount > 0 ? 'mt-2' : ''}`}>
              Apartment buildings in the city centre. Being listed here doesn't mean a unit is for rent now.
            </p>
            <input
              type="search"
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
              placeholder="Find a building by name or street"
              aria-label="Find a building by name or street"
              className="mt-2 min-h-9 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            {scored !== null && scored < buildingCount && (
              <p role="status" className="mt-1.5 text-xs text-sky-300">
                Working out scores: {scored} of {buildingCount}
              </p>
            )}
          </>
        )}
      </div>

      {/* Campus: every score, walk time and sort order is measured from here */}
      <div className="flex items-center gap-3 px-4 pt-3">
        <label htmlFor="campus" className="shrink-0 text-[13px] font-semibold text-slate-200">
          Campus
        </label>
        <select
          id="campus"
          value={campus.id}
          onChange={(e) => onChangeCampus(e.target.value)}
          className="min-h-10 w-full min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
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

      {/* Everyday actions; the rest sits under More */}
      <div className="border-b border-slate-800 px-4 py-3">
        <div className="chip-row -mx-4 flex gap-1.5 overflow-x-auto px-4">
          <button type="button" onClick={onOpenCompare} className={ACTION}>
            <GitCompare className="h-4 w-4 text-sky-300" aria-hidden />
            Compare
          </button>
          {!publicMode && (
            <button type="button" onClick={onOpenViewings} className={ACTION}>
              <ClipboardCheck className="h-4 w-4 text-amber-300" aria-hidden />
              Viewings{startedCount > 0 && ` (${startedCount})`}
            </button>
          )}
          <button type="button" aria-expanded={tool === 'add'} onClick={() => setTool(tool === 'add' ? '' : 'add')} className={`${ACTION} ${tool === 'add' ? 'bg-slate-600' : ''}`}>
            <MapPin className="h-4 w-4 text-sky-300" aria-hidden />
            Add
          </button>
          <button type="button" aria-expanded={tool === 'more'} onClick={() => setTool(tool === 'more' ? '' : 'more')} className={`${ACTION} ${tool === 'more' ? 'bg-slate-600' : ''}`}>
            <MoreHorizontal className="h-4 w-4 text-sky-300" aria-hidden />
            More
          </button>
        </div>
          <input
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
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            ) : (
              <Upload className="h-3.5 w-3.5 text-slate-300" />
            )}
            Import a CSV or JSON file
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            className={MENU_ROW}
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            Export as CSV
          </button>

          <button
            type="button"
            onClick={onExportJson}
            className={MENU_ROW}
          >
            <Download className="h-3.5 w-3.5 text-sky-400" />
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
              {publicMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{publicMode ? 'Turn agency view off' : 'Agency view: hide budget and notes'}</span>
            </button>
            )}

            <button
              type="button"
              onClick={handleCopyShareLink}
              title={HAS_PRIVATE ? "Copy link. Warning: private notes are hidden on screen but still readable in the page's code" : 'Copy a link to this view'}
              className={MENU_ROW}
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy a link to this view</span>
                </>
              )}
            </button>

          </div>
        )}
        {publicMode && !sharedView && (
          <p className="mt-2 text-xs text-sky-200">
            Agency view is on: budget and notes are hidden on screen.{' '}
            <button type="button" onClick={onTogglePublicMode} className="font-semibold underline">
              Turn off
            </button>
          </p>
        )}
        {copiedLink && (
          <p role="status" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1.5 text-xs text-amber-200">
            Link copied.{' '}
            {HAS_PRIVATE &&
              "Budget and notes are hidden on screen, but someone technical can still read them in the page's code. "}
            Apartments you added yourself are not included.
          </p>
        )}

        {importStatus && (
          <div role="status" className="mt-2 rounded-lg border border-sky-500/30 bg-sky-950/60 px-2.5 py-1.5 text-xs text-sky-200">
            {importStatus}
          </div>
        )}
        {importError && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-xs text-rose-200">
            <span>{importError}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setImportError(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {tool === 'add' && (
      <div className="border-b border-slate-800 bg-slate-900/40 px-4 py-3">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Type a CBD address"
              aria-label="Check Any Auckland CBD Address"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            {searching && (
              <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-sky-400" />
            )}
            {!searching && searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                  setSearchError(null);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              onChangePinDropMode(pinDropMode === 'apartment' ? 'none' : 'apartment')
            }
            title="Click map to evaluate a custom apartment pin"
            className={`flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              pinDropMode === 'apartment'
                ? 'bg-amber-500 text-slate-950'
                : 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            Use the map
          </button>
        </div>

        {(searchResults.length > 0 || searchError) && (
          <div className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-xl">
            {searchError ? (
              <div className="px-3 py-2 text-xs text-slate-400">{searchError}</div>
            ) : (
              searchResults.map((res, idx) => (
                <button
                  key={`${res.lat}-${res.lng}-${idx}`}
                  type="button"
                  onClick={() => handleSelectGeocodedAddress(res)}
                  className="flex w-full flex-col border-b border-slate-800 px-3 py-2 text-left last:border-b-0 hover:bg-slate-800/80"
                >
                  <span className="text-xs font-semibold text-sky-300">{res.shortLabel}</span>
                  <span className="truncate text-xs text-slate-400">{res.displayName}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
      )}

      {/* Sort & Filter Controls */}
      <div className="border-b border-slate-800 px-4 py-2.5">
        <div className="chip-row -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          <select
            value={buildings && sortKey === 'rent' ? 'effort' : sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            aria-label="Sort apartments by"
            className="h-9 w-[9.5rem] shrink-0 rounded-full border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-200 md:w-auto"
          >
            <option value="effort">Easiest first</option>
            <option value="everyday">Easiest everyday route</option>
            <option value="peakGrade">Gentlest slope</option>
            <option value="walkTime">Shortest walk</option>
            {!buildings && <option value="rent">Lowest rent</option>}
          </select>
          <button
            type="button"
            onClick={() => setFilterPreset('all')}
            className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
              filterPreset === 'all'
                ? 'bg-sky-500 text-slate-950 font-semibold'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            All ({apartments.length})
          </button>

          <button
            type="button"
            onClick={() => setFilterPreset('flatGentle')}
            className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
              filterPreset === 'flatGentle'
                ? 'bg-emerald-500 text-slate-950 font-semibold'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            No slope over 10%
          </button>

          {!publicMode && (
            <>
              {!buildings && settings.weeklyCapNzd !== undefined && <button
                type="button"
                onClick={() => setFilterPreset('withinCap')}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                  filterPreset === 'withinCap'
                    ? 'bg-teal-400 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Within ${settings.weeklyCapNzd} a week
              </button>}

              <button
                type="button"
                onClick={() => setFilterPreset('shortlist')}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                  filterPreset === 'shortlist'
                    ? 'bg-amber-300 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                My viewings
              </button>

              {!buildings && HAS_PRIVATE && <button
                type="button"
                onClick={() => setFilterPreset('topPicks')}
                className={`flex items-center gap-1 shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                  filterPreset === 'topPicks'
                    ? 'bg-amber-400 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Top Picks
              </button>}
            </>
          )}
        </div>
      </div>

      {/* Scrollable Apartment Cards */}
      <div className="space-y-2.5 px-3 py-3 md:flex-1 md:overflow-y-auto">
        {filteredAndSorted.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
            No {buildings ? 'buildings' : 'apartments'} match.
          </div>
        ) : (
          shown.map((apt) => {
            const yours = publicMode ? [] : listingsByBuilding[apt.id] ?? [];
            const effort = effortByApartmentId[apt.id];
            const peakGrade = campusPeakByApartmentId[apt.id];
            const isSelected = apt.id === selectedApartmentId;
            const expanded = opened[apt.id] ?? (isSelected && !phone);
            const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${apt.lat},${apt.lng}`;

            return (
              <div
                key={apt.id}
                data-card={apt.id}
                onClick={() => onSelectApartment(apt.id)}
                className={`w-full cursor-pointer rounded-xl border p-3 text-left transition ${
                  isSelected
                    ? 'border-sky-400/80 bg-slate-900 shadow-lg shadow-sky-950/50 ring-1 ring-sky-400/40'
                    : 'border-slate-800 bg-slate-900/55 hover:border-slate-700 hover:bg-slate-900'
                }`}
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h2 className="min-w-0 text-sm font-bold text-white">
                        {/* The whole card is clickable; this button is the keyboard and screen reader way in */}
                        <button type="button" aria-pressed={isSelected} className="card-name block max-w-full truncate text-left hover:underline">
                          {apt.name}
                        </button>
                      </h2>
                      {apt.moveInDate && (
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
                        ? [apt.name !== apt.address && apt.address, apt.building.otherAddresses && `also ${apt.building.otherAddresses}`]
                            .filter(Boolean)
                            .join(' · ')
                        : `${apt.address} · ${apt.layout}`}
                    </p>
                  </div>

                  {/* Effort Grade + Score Pill */}
                  <div
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 ${effort ? GRADE_BADGE_CLASSES[effort.grade] : 'bg-slate-800 text-slate-300'}`}
                    title={effort?.verdict ?? 'No grade yet: waiting for street heights'}
                  >
                    <span className="text-sm font-extrabold leading-none">{effort?.grade ?? '—'}</span>
                    <span className="font-mono text-xs font-semibold opacity-90">
                      {effort?.score}
                    </span>
                  </div>
                </div>

                {/* Terrain & Rent Metrics Grid */}
                <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center">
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
                      className={`mx-auto mt-0.5 inline-block rounded border px-1 py-0.5 font-mono text-xs font-semibold ${peakGrade === undefined ? 'border-slate-700 text-slate-300' : getSlopePillClasses(peakGrade)}`}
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
                      {apt.building ? `~${apt.building.units}` : apt.weeklyRentNzd > 0 ? `$${apt.weeklyRentNzd}` : 'N/A'}
                    </div>
                  </div>
                </div>

                {everyday[apt.id] && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onShowEveryday(apt.id);
                    }}
                    aria-label={`Show the everyday route from ${apt.name}, grade ${everyday[apt.id].grade}`}
                    className="mt-1.5 flex min-h-9 w-full items-center gap-2 rounded-lg bg-slate-950/70 px-2 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <Repeat className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden />
                    <span className="truncate">Everyday route</span>
                    <span className="ml-auto shrink-0 text-slate-400">{formatWalkMinutes(everyday[apt.id].route.durationSec)}</span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 font-bold ${GRADE_BADGE_CLASSES[everyday[apt.id].grade]}`}>
                      {everyday[apt.id].grade} {everyday[apt.id].score}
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
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectApartment(a.id);
                        }}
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
                {/* Budget and status, hidden in agency view */}
                {!publicMode && !apt.building && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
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

                {expanded && (
                  <>
                {apt.building ? <AreaRentsLine place={apt} /> : <AreaRentLine apartment={apt} />}
                <FloodLine result={flood.results[apt.id]} failed={flood.failed} onOpen={() => onShowFlood(apt.id)} />

                {effort && (
                  <p className="mt-2 text-xs text-slate-300">
                    Steepest within 150 m of the door: {effort.immediate150mMaxPct.toFixed(1)}%
                    {!effort.hasStreetCoverage && ' (route only)'}
                  </p>
                )}
                {/* Building features (public safe) */}
                {apt.featuresNotes && (
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-300">
                    {apt.featuresNotes}
                  </p>
                )}

                {/* Private unit ref, contact & personal notes */}
                {!publicMode && (apt.activeUnitRef || apt.agentContact || apt.privateNotes) && (
                  <div className="mt-1.5 space-y-0.5 rounded-lg border border-amber-500/20 bg-amber-950/20 px-2 py-1 text-xs text-amber-200/90">
                    {apt.activeUnitRef && <div className="font-medium">{apt.activeUnitRef}</div>}
                    {apt.agentContact && (
                      <div className="text-sky-300/90">Contact: {apt.agentContact}</div>
                    )}
                    {apt.privateNotes && <div className="text-amber-300/80">Note: {apt.privateNotes}</div>}
                    {(apt.viewingUrl || apt.listingUrl || apt.otherUnits) && (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {apt.viewingUrl && (
                          <a
                            href={apt.viewingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 font-semibold text-emerald-300 hover:text-emerald-200"
                          >
                            <span>Book Viewing</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {apt.listingUrl && (
                          <a
                            href={apt.listingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 font-semibold text-sky-300 hover:text-sky-200"
                          >
                            <span>Open Listing</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {apt.otherUnits?.map((u) => (
                          <a
                            key={u.url}
                            href={u.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 font-semibold text-sky-300 hover:text-sky-200"
                          >
                            <span>{u.label}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ))}
                      </div>
                    )}
                    {apt.listingCheckedOn && (
                      <div className={apt.listingGone ? 'font-semibold text-rose-300' : 'text-slate-400'}>
                        {apt.listingGone ? 'Not listed' : 'Listing live'} when checked on{' '}
                        {new Date(`${apt.listingCheckedOn}T00:00`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' })}
                      </div>
                    )}
                  </div>
                )}

                {/* Dropped pins and address checks vanish on reload, so a checklist would be lost */}
                {!publicMode && !apt.id.startsWith('custom-') && <ViewingChecklist apartment={apt} state={viewings} />}
                <ChildcareList
                  apartmentName={apt.name}
                  centres={childcare.byApartment[apt.id]}
                  failed={childcare.failed}
                  onRetry={childcare.retry}
                  onRoute={(c) => onChildcareRoute(apt.id, c)}
                />
                <LocalSchools apartment={apt} state={schools} />


                  </>
                )}

                {/* Footer Row */}
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-1 text-xs font-semibold">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Fewer' : 'More'} details for ${apt.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpened((o) => ({ ...o, [apt.id]: !expanded }));
                    }}
                    className="flex min-h-8 items-center gap-1 text-sky-300 hover:text-sky-200"
                  >
                    {expanded ? 'Fewer details' : 'More details'}
                    <ChevronDown className={`h-3.5 w-3.5 transition ${expanded ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                  {apt.building ? (
                    <a
                      href={`https://www.google.com/search?q=${encodeURIComponent(
                        `"${apt.address}" ${apt.name === apt.address ? '' : apt.name} Auckland apartment for rent`,
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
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
                      onClick={(e) => e.stopPropagation()}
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
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex min-h-8 items-center gap-1 text-sky-300 hover:text-sky-200"
                    >
                      Street View
                      <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
        {filteredAndSorted.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((n) => n + PAGE)}
            className="min-h-10 w-full rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-sky-300 hover:bg-slate-800"
          >
            Show {Math.min(PAGE, filteredAndSorted.length - limit)} more of {filteredAndSorted.length}
          </button>
        )}
      </div>
    </aside>
  );
};
