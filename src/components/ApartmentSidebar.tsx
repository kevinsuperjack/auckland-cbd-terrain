import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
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
  PanelLeftClose,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  Apartment,
  ApartmentEffortSummary,
  EffortGrade,
  FilterPreset,
  GeocodingResult,
  PinDropMode,
  SortKey,
} from '../types';
import { geocodeBatchWithPacing, isInAuckland, searchAucklandCbdAddress } from '../lib/geocoding';
import type { MergeResult } from '../lib/importMerge';
import { LocalSchools, useSchools } from './LocalSchools';
import { AreaRentLine } from './AreaRentLine';
import { FloodLine, type FloodResults } from './FloodPanel';
import { ChildcareList } from './ChildcareList';
import { ViewingChecklist, type ViewingsState } from './ViewingChecklist';
import type { ChildcareNear } from '../lib/childcare';
import { isStarted } from '../lib/viewings';
import { parseApartmentsCsv, parseApartmentsJson } from '../lib/csv';

interface ApartmentSidebarProps {
  apartments: Apartment[];
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  campusPeakByApartmentId: Record<string, number>;
  selectedApartmentId: string;
  publicMode: boolean;
  pinDropMode: PinDropMode;
  onSelectApartment: (apartmentId: string) => void;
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
}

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
  apartments,
  effortByApartmentId,
  campusPeakByApartmentId,
  selectedApartmentId,
  publicMode,
  pinDropMode,
  onSelectApartment,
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
}) => {
  const schools = useSchools();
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
    if (publicMode && filterPreset !== 'all' && filterPreset !== 'flatGentle') {
      setFilterPreset('all');
    }
  }, [publicMode, filterPreset]);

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
      if (result) onSelectApartment(result.firstId);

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
    const filtered = apartments.filter((apt) => {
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

      if (sortKey === 'effort') {
        return (effB?.score ?? -1) - (effA?.score ?? -1);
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
  }, [apartments, effortByApartmentId, campusPeakByApartmentId, filterPreset, publicMode, sortKey, viewings.viewings]);

  const startedCount = apartments.filter((a) => isStarted(viewings.viewings[a.id])).length;

  return (
    <aside className="no-print flex h-full w-full shrink-0 flex-col overflow-y-auto md:w-[380px] md:overflow-hidden border-r border-slate-800 bg-slate-950 text-slate-100 lg:w-[410px]">
      {/* Brand Header & Mode Actions */}
      <div className="border-b border-slate-800 bg-slate-900/80 px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white">
              Auckland CBD Terrain Explorer
            </h1>
            <p className="text-xs text-slate-400">
              3D Slope &amp; Stroller Effort to 350 Queen St
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!sharedView && (
            <button
              type="button"
              onClick={onTogglePublicMode}
              title={
                publicMode
                  ? 'Switch to Personal Mode (shows budget cap, PHP & private notes)'
                  : "Hides budget and notes on screen only. They stay readable in the page's code, so do not send this to anyone yet"
              }
              className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition ${
                publicMode
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {publicMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{publicMode ? 'Agency view on' : 'Agency view'}</span>
            </button>
            )}

            <button
              type="button"
              onClick={handleCopyShareLink}
              title="Copy link. Warning: private notes are hidden on screen but still readable in the page's code"
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Link</span>
                </>
              )}
            </button>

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
        </div>

        {/* Action Toolbar: Compare, Import, Export */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenCompare}
            className="flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500"
          >
            <GitCompare className="h-3.5 w-3.5" />
            Compare All ({apartments.length})
          </button>

          {!publicMode && (
            <button
              type="button"
              onClick={onOpenViewings}
              className="flex items-center gap-1 rounded-lg border border-amber-400/40 bg-slate-800/80 px-2 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-slate-700"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-amber-300" />
              Viewings ({startedCount})
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json"
            onChange={handleFileImport}
            className="hidden"
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            {importing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            ) : (
              <Upload className="h-3.5 w-3.5 text-slate-300" />
            )}
            Import CSV/JSON
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={onExportJson}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5 text-sky-400" />
            Export JSON
          </button>
        </div>

        {copiedLink && (
          <p role="status" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1.5 text-xs text-amber-200">
            Link copied. Budget and notes are hidden on screen, but someone technical can still read them in the page's
            code. Apartments you added yourself are not included.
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

      {/* Address Checker & Drop Apartment Pin */}
      <div className="border-b border-slate-800 bg-slate-900/40 px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Check Any Auckland CBD Address..."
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
            Drop Apt Pin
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

      {/* Sort & Filter Controls */}
      <div className="border-b border-slate-800 px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <ArrowUpDown className="h-3 w-3" />
            <span>Sort:</span>
          </div>
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            aria-label="Sort apartments by"
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            <option value="effort">Effort Score (Flatter First)</option>
            <option value="peakGrade">Peak Grade % (Lowest First)</option>
            <option value="walkTime">Walk Time to 350 Queen St</option>
            <option value="rent">Weekly Rent (Lowest First)</option>
          </select>
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setFilterPreset('all')}
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition ${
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
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition ${
              filterPreset === 'flatGentle'
                ? 'bg-emerald-500 text-slate-950 font-semibold'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            No slope over 10%
          </button>

          {!publicMode && (
            <>
              <button
                type="button"
                onClick={() => setFilterPreset('withinCap')}
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition ${
                  filterPreset === 'withinCap'
                    ? 'bg-teal-400 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Within $675 Cap
              </button>

              <button
                type="button"
                onClick={() => setFilterPreset('shortlist')}
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition ${
                  filterPreset === 'shortlist'
                    ? 'bg-amber-300 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                My viewings
              </button>

              <button
                type="button"
                onClick={() => setFilterPreset('topPicks')}
                className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition ${
                  filterPreset === 'topPicks'
                    ? 'bg-amber-400 text-slate-950 font-semibold'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Top Picks
              </button>
            </>
          )}
        </div>
      </div>

      {/* Scrollable Apartment Cards */}
      <div className="space-y-2.5 px-3 py-3 md:flex-1 md:overflow-y-auto">
        {filteredAndSorted.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
            No apartments match the selected filter.
          </div>
        ) : (
          filteredAndSorted.map((apt) => {
            const effort = effortByApartmentId[apt.id];
            const peakGrade = campusPeakByApartmentId[apt.id];
            const isSelected = apt.id === selectedApartmentId;
            const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${apt.lat},${apt.lng}`;

            return (
              <div
                key={apt.id}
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
                      {apt.address} · {apt.layout}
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
                    <div className="text-xs text-slate-400">Walk 350Q</div>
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
                    <div className="text-xs text-slate-400">Weekly NZD</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-white">
                      {apt.weeklyRentNzd > 0 ? `$${apt.weeklyRentNzd}` : 'N/A'}
                    </div>
                  </div>
                </div>

                <AreaRentLine apartment={apt} />
                <FloodLine result={flood.results[apt.id]} failed={flood.failed} onOpen={() => onShowFlood(apt.id)} />

                {/* Private Mode Guardrail, PHP & Notes */}
                {!publicMode && (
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

                {/* Footer Row */}
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-1.5 text-xs">
                  <span className="text-xs text-slate-400">
                    150m max:{' '}
                    <span className="font-mono font-semibold text-slate-200">
                      {effort ? `${effort.immediate150mMaxPct.toFixed(1)}%` : '—'}
                    </span>
                    {effort && !effort.hasStreetCoverage && ' (route)'}
                  </span>

                  <a
                    href={streetViewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-medium text-sky-400 hover:text-sky-300"
                  >
                    <span>Open in Google Street View</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
