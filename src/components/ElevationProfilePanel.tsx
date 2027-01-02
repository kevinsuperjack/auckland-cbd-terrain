import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useIsPhone } from './Sheet';
import type { DayTour } from './DayPlanner';
import { EverydayDetails, RouteLegs } from './RouteLegs';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  MapPin,
  TrendingUp,
} from 'lucide-react';
import type {
  Apartment,
  ApartmentEffortSummary,
  Destination,
  EffortGrade,
  ElevationPoint,
  PinDropMode,
  RouteProfile,
  WalkDirection,
} from '../types';
import { hasElevation } from '../lib/routing';
import {
  computeFirstDistanceMaxSlope,
  getDirectionalProfile,
  getSlopeColor,
  SLOPE_BANDS,
} from '../lib/gradient';

interface ElevationProfilePanelProps {
  apartment: Apartment | null;
  effort: ApartmentEffortSummary | null;
  campus: Destination;
  everyday: React.ComponentProps<typeof EverydayDetails>;
  dayTour: DayTour | null;
  onEditDay: () => void;
  destinations: Destination[];
  customDestination: Destination | null;
  selectedDestinationId: string;
  resolvedDestination: Destination | null;
  route: RouteProfile | null;
  routeLoading: boolean;
  direction: WalkDirection;
  hoveredPoint: ElevationPoint | null;
  pinDropMode: PinDropMode;
  onSelectDestination: (destinationId: string) => void;
  onChangeDirection: (direction: WalkDirection) => void;
  onHoverPoint: (point: ElevationPoint | null) => void;
  onChangePinDropMode: (mode: PinDropMode) => void;
  apartments: Apartment[];
  preference: number;
  onChangePreference: (value: number) => void;
  compareApartment: Apartment | null;
  compareRoute: RouteProfile | null;
  onChangeCompare: (apartmentId: string) => void;
  /** Phone: open this apartment's card */
  onOpenDetails: () => void;
}

export const GRADE_PILL_CLASSES: Record<EffortGrade, string> = {
  A: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50',
  B: 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/50',
  C: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50',
  D: 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/50',
  F: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/50',
};

const PRESET_TABS: Array<{ id: string; label: string }> = [
  { id: 'nearest-supermarket', label: 'Nearest Supermarket' },
  { id: 'myers-park', label: 'Myers Park' },
  { id: 'victoria-park', label: 'Victoria Park' },
  { id: 'albert-park', label: 'Albert Park' },
  { id: 'waitemata-britomart', label: 'Britomart Hub' },
];

function slopeTextClass(pct: number): string {
  if (pct < 3) return 'text-sky-300';
  if (pct < 6) return 'text-amber-300';
  if (pct <= 10) return 'text-orange-300';
  return 'text-rose-300';
}

export const ElevationProfilePanel: React.FC<ElevationProfilePanelProps> = ({
  apartment,
  effort,
  campus,
  everyday,
  dayTour,
  onEditDay,
  customDestination,
  selectedDestinationId,
  resolvedDestination,
  route,
  routeLoading,
  direction,
  hoveredPoint,
  pinDropMode,
  onSelectDestination,
  onChangeDirection,
  onHoverPoint,
  onChangePinDropMode,
  apartments,
  preference,
  onChangePreference,
  compareApartment,
  compareRoute,
  onChangeCompare,
  onOpenDetails,
}) => {
  const phone = useIsPhone();
  const [collapsed, setCollapsed] = useState(false);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(720);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateWidth = () => {
      const next = Math.max(300, Math.floor(el.clientWidth));
      setChartWidth(next);
    };
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapsed]);

  const directional = useMemo(() => {
    if (!route) return null;
    return getDirectionalProfile(route, direction);
  }, [route, direction]);
  const compareView = useMemo(
    () => (compareRoute ? getDirectionalProfile(compareRoute, direction) : null),
    [compareRoute, direction],
  );

  const first150mSlopePct = useMemo(
    () => (directional ? computeFirstDistanceMaxSlope(directional.points, 150) : 0),
    [directional],
  );

  const showsEveryday = selectedDestinationId === 'everyday';
  const showsDay = selectedDestinationId === 'viewings' && dayTour !== null;
  const grade = showsEveryday ? everyday.plan : effort;

  const chartHeight = 114;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 12;
  const padBottom = 22;
  const plotW = Math.max(100, chartWidth - padLeft - padRight);
  const plotH = Math.max(40, chartHeight - padTop - padBottom);

  const chartGeometry = useMemo(() => {
    if (!directional || directional.points.length === 0) {
      return null;
    }

    const pts = directional.points;
    const totalDist = Math.max(
      1,
      directional.distanceM || pts[pts.length - 1].distanceM || 1,
      compareView?.distanceM ?? 0,
    );
    const elevations = [...pts, ...(compareView?.points ?? [])].map((p) => p.elevationM);
    const rawMin = Math.min(...elevations);
    const rawMax = Math.max(...elevations);
    const span = rawMax - rawMin;
    const padding = Math.max(2, span * 0.15);
    const minElev = Math.floor(rawMin - padding);
    const maxElev = Math.ceil(rawMax + padding);
    const elevRange = Math.max(1, maxElev - minElev);

    const toX = (distM: number) => padLeft + (distM / totalDist) * plotW;
    const toY = (elevM: number) => padTop + plotH - ((elevM - minElev) / elevRange) * plotH;
    const baseY = padTop + plotH;

    const plotted = pts.map((p) => ({
      point: p,
      x: toX(p.distanceM),
      y: toY(p.elevationM),
    }));

    return {
      pts,
      plotted,
      totalDist,
      minElev,
      maxElev,
      midElev: Math.round((minElev + maxElev) / 2),
      baseY,
      toX,
      toY,
    };
  }, [directional, compareView, plotW, plotH]);

  const staticChartSvg = useMemo(() => {
    if (!chartGeometry || chartGeometry.plotted.length < 2) return null;
    return (
      <>
        {[
          { elev: chartGeometry.maxElev, y: padTop },
          { elev: chartGeometry.midElev, y: padTop + plotH / 2 },
          { elev: chartGeometry.minElev, y: chartGeometry.baseY },
        ].map((tick, idx) => (
          <g key={idx}>
            <line
              x1={padLeft}
              y1={tick.y}
              x2={padLeft + plotW}
              y2={tick.y}
              stroke="#1E293B"
              strokeDasharray={idx === 2 ? undefined : '3 3'}
            />
            <text
              x={padLeft - 6}
              y={tick.y + 3}
              textAnchor="end"
              fill="#94A3B8"
              fontSize="12"
              fontFamily="monospace"
            >
              {tick.elev}m
            </text>
          </g>
        ))}

        {chartGeometry.plotted.map((curr, idx) => {
          if (idx === 0) return null;
          const prev = chartGeometry.plotted[idx - 1];
          const color = getSlopeColor(curr.point.band);
          const polygonPoints = `${prev.x},${chartGeometry.baseY} ${prev.x},${prev.y} ${curr.x},${curr.y} ${curr.x},${chartGeometry.baseY}`;

          return (
            <g key={`seg-${idx}`}>
              <polygon points={polygonPoints} fill={color} fillOpacity={0.3} />
              <line
                x1={prev.x}
                y1={prev.y}
                x2={curr.x}
                y2={curr.y}
                stroke={color}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
            </g>
          );
        })}

        {compareView && (
          <polyline
            points={compareView.points
              .map((p) => `${chartGeometry.toX(p.distanceM)},${chartGeometry.toY(p.elevationM)}`)
              .join(' ')}
            fill="none"
            stroke="#C4B5FD"
            strokeWidth={2}
            strokeDasharray="6 3"
          />
        )}

        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const dist = Math.round(chartGeometry.totalDist * frac);
          const x = padLeft + plotW * frac;
          return (
            <text
              key={frac}
              x={x}
              y={chartHeight - 5}
              textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
              fill="#94A3B8"
              fontSize="12"
              fontFamily="monospace"
            >
              {dist}m
            </text>
          );
        })}
      </>
    );
  }, [chartGeometry, compareView, plotW, plotH]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!chartGeometry || chartGeometry.pts.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const clampedX = Math.max(padLeft, Math.min(padLeft + plotW, relX));
    const targetDist = ((clampedX - padLeft) / plotW) * chartGeometry.totalDist;

    let closest = chartGeometry.pts[0];
    let bestDiff = Math.abs(closest.distanceM - targetDist);
    for (let i = 1; i < chartGeometry.pts.length; i++) {
      const diff = Math.abs(chartGeometry.pts[i].distanceM - targetDist);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = chartGeometry.pts[i];
      }
    }
    onHoverPoint(closest);
  };

  const handleChartKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!chartGeometry || chartGeometry.pts.length === 0) return;
    const pts = chartGeometry.pts;
    if (e.key === 'Escape') {
      onHoverPoint(null);
      return;
    }
    const curIdx = hoveredPoint
      ? Math.max(
          0,
          pts.findIndex((p) => Math.abs(p.distanceM - hoveredPoint.distanceM) < 0.5),
        )
      : 0;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = Math.min(pts.length - 1, hoveredPoint ? curIdx + 1 : 0);
    else if (e.key === 'ArrowLeft') nextIdx = Math.max(0, hoveredPoint ? curIdx - 1 : 0);
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = pts.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      onHoverPoint(pts[nextIdx]);
    }
  };

  const handleCustomTabClick = () => {
    if (customDestination && selectedDestinationId !== 'custom-pin') {
      onSelectDestination('custom-pin');
    } else {
      onChangePinDropMode(pinDropMode === 'destination' ? 'none' : 'destination');
    }
  };

  if (!apartment) {
    return null;
  }

  const noHeights = route !== null && route.source !== 'step-free' && !hasElevation(route);
  const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${apartment.lat},${apartment.lng}`;
  const walkMin = directional ? Math.max(1, Math.round(directional.durationSec / 60)) : 0;

  const hoveredPlot =
    hoveredPoint && chartGeometry
      ? chartGeometry.plotted.find(
          (p) =>
            Math.abs(p.point.distanceM - hoveredPoint.distanceM) < 0.5 &&
            Math.abs(p.point.lat - hoveredPoint.lat) < 1e-6,
        ) ?? {
          point: hoveredPoint,
          x: chartGeometry.toX(hoveredPoint.distanceM),
          y: chartGeometry.toY(hoveredPoint.elevationM),
        }
      : null;

  const singleWalkTabs = [{ id: campus.id, label: campus.shortName }, ...PRESET_TABS];
  const loopTabs = [
    { id: 'everyday', label: 'Everyday loop' },
    ...(dayTour ? [{ id: 'viewings', label: 'Viewing day' }] : []),
  ];

  const chartAriaLabel = directional && !noHeights
    ? `Route elevation profile: ${Math.round(directional.distanceM)} metres, +${Math.round(directional.ascentM)} metres ascent, -${Math.round(directional.descentM)} metres descent, ${directional.peakGradePct.toFixed(1)} percent peak grade. Use Left and Right arrow keys to inspect along the walk.`
    : 'Route elevation and slope gradient profile';

  return (
    <section
      aria-label="Elevation Profile Drawer"
      className="no-print flex flex-col bg-slate-950/95 text-slate-100 md:z-20 md:border-t md:border-slate-800 md:shadow-2xl md:backdrop-blur-md"
    >
      {/* Drawer Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-1.5 md:border-b md:border-slate-800/80 md:py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="hidden items-center gap-2 md:flex">
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-extrabold ${showsDay ? 'hidden' : grade ? GRADE_PILL_CLASSES[grade.grade] : 'bg-slate-800 text-slate-300'}`}
            >
              {grade ? `${showsEveryday ? 'Everyday grade' : 'Grade'} ${grade.grade} · ${grade.score}` : 'No grade yet'}
            </span>
            <h2 className="truncate text-sm font-bold text-white">{showsDay ? 'Viewing day' : apartment.name}</h2>
          </div>

          {effort && !showsEveryday && !showsDay && (
            <span className="hidden text-xs text-slate-400 xl:inline">{effort.verdict}</span>
          )}

          {routeLoading && (
            <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Routing...
            </span>
          )}

          {route?.source === 'step-free' && (
            <span className="rounded bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-200">Step-free</span>
          )}
          {route?.source === 'osrm-live' && !routeLoading && (
            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300">
              Outside the mapped area: may include steps
            </span>
          )}
          {route?.source === 'fallback-straight' && !routeLoading && (
            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300">
              {noHeights ? 'Straight line, no height data' : 'Straight-line terrain estimate'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!showsDay && (
            <>
              <button
                type="button"
                onClick={onOpenDetails}
                className="inline-flex min-h-9 items-center rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-sky-300 md:hidden"
              >
                All details
              </button>
              <a
                href={streetViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-sky-300 transition md:min-h-8 hover:border-sky-500/60 hover:text-sky-200"
              >
                <span>Street View</span>
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden md:inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                <span>Expand Profile</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                <span>Collapse</span>
              </>
            )}
          </button>
        </div>
      </div>

      {(phone || !collapsed) && (
        <div className="flex flex-col px-4 pb-4 md:block md:py-2.5">
          {/* Destination Tabs (Single Walks vs Daily Loops separated clearly) */}
          <div className="min-w-0">
            <div
              role="group"
              aria-label="Route destinations"
              className="chip-row -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pr-8 md:mx-0 md:flex-wrap md:gap-1 md:overflow-visible md:px-0 md:pr-0 [mask-image:linear-gradient(to_right,black_0,black_calc(100%-20px),transparent_100%)] md:[mask-image:none]"
            >
              {singleWalkTabs.map((tab) => {
                const isActive = selectedDestinationId === tab.id;
                const displayLabel =
                  tab.id === 'nearest-supermarket' && isActive && resolvedDestination
                    ? `Nearest: ${resolvedDestination.shortName}`
                    : tab.label;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onSelectDestination(tab.id)}
                    className={`min-h-8 shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      isActive
                        ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                        : 'bg-slate-900 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800'
                    }`}
                  >
                    {displayLabel}
                  </button>
                );
              })}

              <button
                type="button"
                aria-pressed={selectedDestinationId === 'custom-pin' || pinDropMode === 'destination'}
                title={customDestination ? 'Select custom pin' : 'Place a destination on the map'}
                onClick={handleCustomTabClick}
                className={`flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  selectedDestinationId === 'custom-pin' || pinDropMode === 'destination'
                    ? 'bg-rose-500 text-white font-semibold shadow-sm'
                    : 'bg-slate-900 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800'
                }`}
              >
                <MapPin className="h-3 w-3" aria-hidden />
                <span className="max-w-[160px] truncate">
                  {pinDropMode === 'destination'
                    ? 'Tap the map…'
                    : customDestination
                      ? customDestination.shortName
                      : 'Custom Pin'}
                </span>
              </button>

              {selectedDestinationId === 'custom-pin' && customDestination && pinDropMode !== 'destination' && (
                <button
                  type="button"
                  onClick={() => onChangePinDropMode('destination')}
                  className="min-h-8 shrink-0 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2 py-1 text-xs font-medium text-rose-200 hover:bg-rose-900/50"
                >
                  Move pin
                </button>
              )}

              <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-slate-700/80" />

              {loopTabs.map((tab) => {
                const isActive = selectedDestinationId === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onSelectDestination(tab.id)}
                    className={`min-h-8 shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      isActive
                        ? 'bg-teal-400 text-slate-950 font-semibold shadow-sm'
                        : 'bg-slate-900/90 text-teal-200 ring-1 ring-teal-500/30 hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {showsEveryday && (
            <div className="mt-2.5 md:mt-2">
              <EverydayDetails {...everyday} />
            </div>
          )}
          {showsDay && (
            <div className="mt-2.5 space-y-2 md:mt-2">
              <RouteLegs legs={dayTour.legs} label="Walks between viewings" />
              <button
                type="button"
                onClick={onEditDay}
                className="min-h-9 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-sky-300 hover:bg-slate-800"
              >
                Change the plan
              </button>
            </div>
          )}

          {/* Direction Toggle — order-1 on mobile so Return Home uphill toggle is immediately visible in half detent */}
          {!showsDay && !showsEveryday && (
            <div className="order-1 mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <div
                role="group"
                aria-label="Walk direction"
                className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs"
              >
                <button
                  type="button"
                  aria-pressed={direction === 'outbound'}
                  onClick={() => onChangeDirection('outbound')}
                  className={`flex min-h-8 items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    direction === 'outbound'
                      ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <TrendingUp className="h-3 w-3" aria-hidden />
                  To destination
                </button>
                <button
                  type="button"
                  aria-pressed={direction === 'return'}
                  onClick={() => onChangeDirection('return')}
                  className={`flex min-h-8 items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    direction === 'return'
                      ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ArrowLeftRight className="h-3 w-3" aria-hidden />
                  Return home
                </button>
              </div>

              <div className="hidden flex-1 flex-wrap items-center justify-end gap-x-5 gap-y-2 md:flex">
                <label className="flex min-w-[230px] max-w-xs flex-1 items-center gap-2">
                  <span>Shortest</span>
                  <input
                    id="route-pref-desktop"
                    name="route-pref-desktop"
                    type="range"
                    min={0}
                    max={100}
                    step={10}
                    value={Math.round(preference * 100)}
                    onChange={(e) => onChangePreference(Number(e.target.value) / 100)}
                    aria-label="Route preference, from shortest to flattest"
                    className="h-6 flex-1 cursor-pointer accent-sky-400"
                  />
                  <span>Flattest</span>
                </label>
                <label className="flex items-center gap-2">
                  <span>Compare with</span>
                  <select
                    id="route-compare-desktop"
                    name="route-compare-desktop"
                    value={compareApartment?.id ?? ''}
                    onChange={(e) => onChangeCompare(e.target.value)}
                    className="max-w-[190px] rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                  >
                    <option value="">None</option>
                    {apartments
                      .filter((a) => a.id !== apartment.id)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>
                {compareApartment && !compareView && <span>No step-free route to compare.</span>}
              </div>
            </div>
          )}

          {/*Everyday mode Compare dropdown on desktop */}
          {!showsDay && showsEveryday && (
            <div className="order-4 mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-300">
              <label className="flex items-center gap-2">
                <span>Compare with</span>
                <select
                  id="everyday-compare-select"
                  name="everyday-compare-select"
                  value={compareApartment?.id ?? ''}
                  onChange={(e) => onChangeCompare(e.target.value)}
                  className="max-w-[190px] rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                >
                  <option value="">None</option>
                  {apartments
                    .filter((a) => a.id !== apartment.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
              {compareApartment && !compareView && <span>No step-free route to compare.</span>}
            </div>
          )}

          {/* Metrics Strip — order-2 on mobile */}
          <div className="order-2 mt-2 grid grid-cols-4 gap-1.5 text-center md:order-none md:mt-2 md:grid-cols-7 md:gap-2">
            <div className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1">
              <div className="text-xs text-slate-400">Distance</div>
              <div className="font-mono text-xs font-bold text-white">
                {directional ? `${Math.round(directional.distanceM)}m` : '—'}
              </div>
              {compareView && <div className="font-mono text-xs text-violet-300">{Math.round(compareView.distanceM)}m</div>}
            </div>

            <div className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1">
              <div className="text-xs text-slate-400">Walk Time</div>
              <div className="font-mono text-xs font-bold text-white">
                {directional ? `${walkMin} min` : '—'}
              </div>
              {compareView && <div className="font-mono text-xs text-violet-300">{Math.max(1, Math.round(compareView.durationSec / 60))} min</div>}
            </div>

            <div className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1">
              <div className="text-xs text-slate-400">Ascent</div>
              <div className="font-mono text-xs font-bold text-amber-300">
                {directional && !noHeights ? `+${Math.round(directional.ascentM)}m` : '—'}
              </div>
              {compareView && <div className="font-mono text-xs text-violet-300">+{Math.round(compareView.ascentM)}m</div>}
            </div>

            <div className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1">
              <div className="text-xs text-slate-400">Descent</div>
              <div className="font-mono text-xs font-bold text-emerald-300">
                {directional && !noHeights ? `-${Math.round(directional.descentM)}m` : '—'}
              </div>
              {compareView && <div className="font-mono text-xs text-violet-300">-{Math.round(compareView.descentM)}m</div>}
            </div>

            <div className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1">
              <div className="text-xs text-slate-400">Peak Grade</div>
              <div className={`font-mono text-xs font-bold ${directional && !noHeights ? slopeTextClass(directional.peakGradePct) : 'text-white'}`}>
                {directional && !noHeights ? `${directional.peakGradePct.toFixed(1)}%` : '—'}
              </div>
              {compareView && <div className="font-mono text-xs text-violet-300">{compareView.peakGradePct.toFixed(1)}%</div>}
            </div>

            <div className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1">
              <div className="text-xs text-slate-400">Steep &gt;6%</div>
              <div className="font-mono text-xs font-bold text-orange-300">
                {directional && !noHeights ? `${Math.round(directional.steepDistance6PctM)}m` : '—'}
              </div>
              {compareView && <div className="font-mono text-xs text-violet-300">{Math.round(compareView.steepDistance6PctM)}m</div>}
            </div>

            <div
              className="rounded-lg bg-slate-900/90 px-1 py-1.5 ring-1 ring-slate-800 md:px-2 md:py-1"
              title="Steepest segment encountered in the first 150 m of this walk"
            >
              <div className="text-xs text-slate-400">Route 1st 150m</div>
              <div className={`font-mono text-xs font-bold ${directional && !noHeights ? slopeTextClass(first150mSlopePct) : 'text-slate-300'}`}>
                {directional && !noHeights ? `${first150mSlopePct.toFixed(1)}%` : '—'}
              </div>
            </div>
          </div>

          {/* Interactive SVG Elevation Chart — order-3 on mobile, data-no-sheet-drag exempts from sheet pull-down */}
          <div
            ref={chartContainerRef}
            data-no-sheet-drag
            className="relative order-3 mt-2 w-full rounded-xl border border-slate-800/90 bg-slate-900/70 md:order-none"
          >
            {!noHeights && chartGeometry && staticChartSvg ? (
              <svg
                width={chartWidth}
                height={chartHeight}
                tabIndex={0}
                className="block select-none overflow-visible rounded-xl"
                style={{ touchAction: 'none' }}
                onPointerDown={handlePointerMove}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse' || e.buttons > 0) handlePointerMove(e);
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'mouse') onHoverPoint(null);
                }}
                onKeyDown={handleChartKeyDown}
                role="img"
                aria-label={chartAriaLabel}
              >
                {staticChartSvg}

                {hoveredPlot && (
                  <g pointerEvents="none">
                    <line
                      x1={hoveredPlot.x}
                      y1={padTop}
                      x2={hoveredPlot.x}
                      y2={chartGeometry.baseY}
                      stroke="#E2E8F0"
                      strokeWidth={1.25}
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={hoveredPlot.x}
                      cy={hoveredPlot.y}
                      r={5}
                      fill={getSlopeColor(hoveredPlot.point.band)}
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                  </g>
                )}
              </svg>
            ) : (
              <div className="flex h-[114px] items-center justify-center text-xs text-slate-400">
                {noHeights
                  ? routeLoading
                    ? 'Loading heights…'
                    : 'Heights did not load for this walk, so its slopes are unknown.'
                  : showsEveryday
                    ? 'No route to draw yet.'
                    : 'Select an apartment and destination to see the slopes on the walk.'}
              </div>
            )}

            {hoveredPlot && (
              <div
                className="pointer-events-none absolute top-1.5 z-10 rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-1 text-xs shadow-xl"
                style={{
                  left: Math.min(Math.max(8, hoveredPlot.x - 70), Math.max(8, chartWidth - 210)),
                }}
              >
                <div className="flex items-center gap-2 font-mono">
                  <span className="text-slate-300">{Math.round(hoveredPlot.point.distanceM)}m</span>
                  <span className="font-semibold text-white">{hoveredPlot.point.elevationM.toFixed(1)}m elev</span>
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: getSlopeColor(hoveredPlot.point.band) }}
                  />
                  <span className="font-bold text-white">
                    {hoveredPlot.point.gradePct >= 0 ? '+' : ''}
                    {hoveredPlot.point.gradePct.toFixed(1)}%
                  </span>
                  <span className="text-xs text-slate-400">({SLOPE_BANDS[hoveredPlot.point.band].label})</span>
                </div>
              </div>
            )}
          </div>

          {/* Secondary Mobile Controls (Shortest/Flattest slider & Compare select) — order-4 on mobile */}
          {!showsDay && !showsEveryday && (
            <div className="order-4 mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300 md:hidden">
              <label className="flex min-w-[220px] flex-1 items-center gap-2">
                <span>Shortest</span>
                <input
                  id="route-pref-mobile"
                  name="route-pref-mobile"
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  value={Math.round(preference * 100)}
                  onChange={(e) => onChangePreference(Number(e.target.value) / 100)}
                  aria-label="Route preference, from shortest to flattest"
                  className="h-6 flex-1 cursor-pointer accent-sky-400"
                />
                <span>Flattest</span>
              </label>
              <label className="flex w-full items-center justify-between gap-2">
                <span>Compare with</span>
                <select
                  id="route-compare-mobile"
                  name="route-compare-mobile"
                  value={compareApartment?.id ?? ''}
                  onChange={(e) => onChangeCompare(e.target.value)}
                  className="max-w-[210px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="">None</option>
                  {apartments
                    .filter((a) => a.id !== apartment.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
              {compareApartment && !compareView && <span>No step-free route to compare.</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
