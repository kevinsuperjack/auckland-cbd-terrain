import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import maplibregl from 'maplibre-gl';
import type { Apartment, ApartmentEffortSummary, Destination } from '../../types';
import { VOLCANOES } from '../../data/volcanoes';
import type { Stop } from '../../lib/everyday';
import {
  getDestinationBadgeColor,
  GRADE_COLORS,
  NO_GRADE_COLORS,
  VOLCANO_ANCHOR,
} from './mapLayers';

interface AptMarkerEntry {
  marker: maplibregl.Marker;
  el: HTMLButtonElement;
  pill: HTMLDivElement;
  label: HTMLDivElement;
  srMeta: HTMLSpanElement;
  shortName: string;
  metaSuffix: string;
  lat: number;
  lng: number;
}

const GRID_CELL = 120;

function cellKey(cx: number, cy: number): number {
  return ((cx + 16384) << 15) | ((cy + 16384) & 0x7fff);
}

function insertGrid(grid: Map<number, { x: number; y: number }[]>, p: { x: number; y: number }): void {
  const cx = Math.floor(p.x / GRID_CELL);
  const cy = Math.floor(p.y / GRID_CELL);
  const key = cellKey(cx, cy);
  let bucket = grid.get(key);
  if (!bucket) {
    bucket = [];
    grid.set(key, bucket);
  }
  bucket.push(p);
}

function hasNeighborMatch(
  grid: Map<number, { x: number; y: number }[]>,
  x: number,
  y: number,
  predicate: (p: { x: number; y: number }) => boolean,
): boolean {
  const cx = Math.floor(x / GRID_CELL);
  const cy = Math.floor(y / GRID_CELL);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(cellKey(cx + dx, cy + dy));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        if (predicate(bucket[i])) return true;
      }
    }
  }
  return false;
}

function matchesStop(stops: Stop[] | null, lng: number, lat: number): boolean {
  if (!stops) return false;
  for (let i = 0; i < stops.length; i++) {
    if (Math.abs(stops[i].lng - lng) < 1.5e-4 && Math.abs(stops[i].lat - lat) < 1.5e-4) {
      return true;
    }
  }
  return false;
}

interface UseMapMarkersOptions {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  styleReady: boolean;
  apartments: Apartment[];
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  selectedApartmentId: string;
  destinations: Destination[];
  customDestination: Destination | null;
  resolvedDestinationId: string;
  stops: Stop[] | null;
  showVolcanoes: boolean;
  onSelectApartment: (id: string) => void;
  onSelectDestination: (id: string) => void;
  onSelectVolcano: (id: string) => void;
  usePointForTool: (lng: number, lat: number) => boolean;
  fitVolcanoes: (points: [number, number][]) => void;
}

export function useMapMarkers({
  mapRef,
  styleReady,
  apartments,
  effortByApartmentId,
  selectedApartmentId,
  destinations,
  customDestination,
  resolvedDestinationId,
  stops,
  showVolcanoes,
  onSelectApartment,
  onSelectDestination,
  onSelectVolcano,
  usePointForTool,
  fitVolcanoes,
}: UseMapMarkersOptions) {
  const aptMarkersRef = useRef<Map<string, AptMarkerEntry>>(new Map());
  const destMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const volcanoMarkersRef = useRef<maplibregl.Marker[]>([]);

  const onSelectAptRef = useRef(onSelectApartment);
  onSelectAptRef.current = onSelectApartment;
  const onSelectDestRef = useRef(onSelectDestination);
  onSelectDestRef.current = onSelectDestination;
  const usePointRef = useRef(usePointForTool);
  usePointRef.current = usePointForTool;

  /** O(N) spatial-grid marker spreading; keeps selected pins anchored while nudging overlapping badges */
  const spreadMarkers = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const badgeGrid = new Map<number, { x: number; y: number }[]>();
    const nameGrid = new Map<number, { x: number; y: number }[]>();

    const entries = [...aptMarkersRef.current.values()].sort(
      (a, b) =>
        Number(b.el.dataset.selected === 'true') - Number(a.el.dataset.selected === 'true'),
    );

    for (const entry of entries) {
      const at = map.project(entry.marker.getLngLat());
      const size = Number(entry.el.dataset.size);
      const candidates: [number, number][] = [
        [0, 0],
        [-size, 0],
        [size, 0],
        [0, -size - 2],
        [0, size + 2],
        [-size, -size],
        [size, -size],
        [-size, size],
        [size, size],
      ];
      let chosen: [number, number] = [0, 0];
      for (const [dx, dy] of candidates) {
        const tx = at.x + dx;
        const ty = at.y + dy;
        const clashed = hasNeighborMatch(
          badgeGrid,
          tx,
          ty,
          (p) => Math.hypot(p.x - tx, p.y - ty) < size,
        );
        if (!clashed) {
          chosen = [dx, dy];
          break;
        }
      }

      const pos = { x: at.x + chosen[0], y: at.y + chosen[1] };
      const crowded =
        hasNeighborMatch(
          nameGrid,
          pos.x,
          pos.y,
          (p) => Math.abs(p.x - pos.x) < 120 && Math.abs(p.y - pos.y) < 24,
        ) ||
        hasNeighborMatch(
          badgeGrid,
          pos.x,
          pos.y,
          (p) => Math.abs(p.x - pos.x) < 76 && Math.abs(p.y - pos.y) < 48,
        );

      insertGrid(badgeGrid, pos);
      if (!crowded) insertGrid(nameGrid, pos);

      entry.marker.setOffset(chosen);
      entry.label.style.display = crowded ? 'none' : 'block';
      entry.srMeta.textContent = crowded
        ? `${entry.shortName}${entry.metaSuffix}`
        : entry.metaSuffix;
    }
  }, [mapRef]);

  // Diff-based apartment marker sync (updates DOM in place without thrashing 194 Marker instances)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentMap = aptMarkersRef.current;
    const activeIds = new Set<string>();

    for (const apt of apartments) {
      if (
        !Number.isFinite(apt.lat) ||
        !Number.isFinite(apt.lng) ||
        (apt.lat === 0 && apt.lng === 0)
      ) {
        continue;
      }
      activeIds.add(apt.id);

      const effort = effortByApartmentId[apt.id];
      const palette = effort ? GRADE_COLORS[effort.grade] : NO_GRADE_COLORS;
      const isPrimarySelected = apt.id === selectedApartmentId;
      const isTourStop = matchesStop(stops, apt.lng, apt.lat);
      const isHighlighted = isPrimarySelected || isTourStop;
      const gradeText = effort ? effort.grade : '…';
      const shortName = apt.name.replace(/\s*\(Reference.*\)$/i, '');
      const title = `${apt.name}, ${
        effort ? `grade ${effort.grade}, ${effort.score} out of 100` : 'no grade yet'
      }`;

      let entry = currentMap.get(apt.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.setAttribute('data-round-btn', '');
        el.className = 'group map-pin relative flex items-center justify-center focus:outline-none';
        el.style.cursor = 'pointer';

        const pill = document.createElement('div');
        pill.style.borderStyle = 'solid';
        pill.style.transition = 'transform 150ms ease, box-shadow 150ms ease';
        pill.setAttribute('aria-hidden', 'true');

        const label = document.createElement('div');
        label.dataset.label = '';

        const srMeta = document.createElement('span');
        srMeta.className = 'sr-only';

        el.appendChild(pill);
        el.appendChild(label);
        el.appendChild(srMeta);

        const marker = new maplibregl.Marker({
          element: el,
          anchor: 'center',
          opacityWhenCovered: '0.78',
        })
          .setLngLat([apt.lng, apt.lat])
          .addTo(map);
        // Remove MapLibre's default aria-label="Map marker" so visible label + sr-only meta form the accessible name
        el.removeAttribute('aria-label');

        const created: AptMarkerEntry = {
          marker,
          el,
          pill,
          label,
          srMeta,
          shortName,
          metaSuffix: '',
          lat: apt.lat,
          lng: apt.lng,
        };

        const aptId = apt.id;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!usePointRef.current(created.lng, created.lat)) {
            onSelectAptRef.current(aptId);
          }
        });

        currentMap.set(apt.id, created);
        entry = created;
      } else if (entry.lat !== apt.lat || entry.lng !== apt.lng) {
        entry.lat = apt.lat;
        entry.lng = apt.lng;
        entry.marker.setLngLat([apt.lng, apt.lat]);
      }

      entry.el.title = title;
      entry.el.removeAttribute('aria-label');
      entry.el.dataset.size = apt.building ? '30' : '38';
      entry.el.dataset.selected = String(isHighlighted);
      entry.shortName = shortName;
      entry.metaSuffix = effort
        ? `, grade ${effort.grade}, ${effort.score} out of 100`
        : ', no grade yet';
      entry.srMeta.textContent = entry.metaSuffix;

      entry.pill.style.backgroundColor = palette.bg;
      entry.pill.style.color = palette.text;
      entry.pill.style.borderColor = isPrimarySelected ? '#FFFFFF' : palette.border;
      entry.pill.style.borderWidth = isPrimarySelected ? '3px' : '2px';
      entry.pill.style.boxShadow = isPrimarySelected
        ? '0 0 0 4px rgba(56, 189, 248, 0.75), 0 8px 18px rgba(0,0,0,0.45)'
        : '0 4px 12px rgba(0,0,0,0.4)';
      entry.pill.style.transform = isPrimarySelected ? 'scale(1.18)' : 'scale(1)';
      entry.pill.className = `flex ${
        apt.building && !isPrimarySelected ? 'h-6 w-6' : 'h-8 w-8'
      } items-center justify-center rounded-full text-xs font-extrabold tracking-tight`;
      entry.pill.textContent = gradeText;

      entry.label.className = isPrimarySelected
        ? 'pointer-events-none absolute left-1/2 top-full z-10 mt-1 max-w-[140px] -translate-x-1/2 truncate rounded bg-slate-950/95 px-1.5 py-0.5 text-xs font-semibold text-white ring-1 ring-sky-400/70 shadow'
        : 'pointer-events-none absolute left-1/2 top-full mt-1 max-w-[120px] -translate-x-1/2 truncate rounded bg-slate-900/85 px-1.5 py-0.5 text-xs font-medium text-slate-100 opacity-90 group-hover:opacity-100 shadow';
      entry.label.textContent = shortName;
    }

    currentMap.forEach((entry, id) => {
      if (!activeIds.has(id)) {
        entry.marker.remove();
        currentMap.delete(id);
      }
    });

    spreadMarkers();
  }, [apartments, effortByApartmentId, selectedApartmentId, stops, spreadMarkers, mapRef]);

  // Sync destination markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    destMarkersRef.current.forEach((m) => m.remove());
    destMarkersRef.current.clear();

    const allDestinations = customDestination
      ? [...destinations, customDestination]
      : destinations;

    for (const dest of allDestinations) {
      const isPrimarySelected = dest.id === resolvedDestinationId;
      const isTourStop = matchesStop(stops, dest.lng, dest.lat);
      const isHighlighted = isPrimarySelected || isTourStop;
      const color = getDestinationBadgeColor(dest.category);

      const el = document.createElement('button');
      el.type = 'button';
      el.title = `${dest.name} (${dest.address})`;
      el.className = 'map-pin flex items-center gap-1 focus:outline-none';
      el.dataset.selected = String(isHighlighted);
      el.style.cursor = 'pointer';

      const badge = document.createElement('div');
      badge.style.backgroundColor = isPrimarySelected ? color : '#0F172A';
      badge.style.borderColor = color;
      badge.style.color = isPrimarySelected ? '#020617' : '#F8FAFC';
      badge.style.boxShadow = isPrimarySelected
        ? '0 0 0 3px rgba(255,255,255,0.85), 0 6px 14px rgba(0,0,0,0.45)'
        : '0 3px 8px rgba(0,0,0,0.4)';
      badge.className =
        'flex items-center gap-1 rounded-full border-2 px-2 py-0.5 text-xs font-bold tracking-tight transition-transform hover:scale-105';

      const dot = document.createElement('span');
      dot.style.backgroundColor = isPrimarySelected ? '#020617' : color;
      dot.className = 'inline-block h-1.5 w-1.5 rounded-full';

      const text = document.createElement('span');
      text.textContent = dest.shortName;

      badge.appendChild(dot);
      badge.appendChild(text);
      el.appendChild(badge);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!usePointRef.current(dest.lng, dest.lat)) onSelectDestRef.current(dest.id);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
        opacityWhenCovered: '0.78',
      })
        .setLngLat([dest.lng, dest.lat])
        .addTo(map);
      // Starts with exact visible text (`dest.shortName`) for WCAG 2.5.3 compliance
      el.setAttribute(
        'aria-label',
        dest.name !== dest.shortName
          ? `${dest.shortName} — ${dest.name}, destination`
          : `${dest.shortName}, destination`,
      );
      destMarkersRef.current.set(dest.id, marker);
    }
  }, [destinations, customDestination, resolvedDestinationId, stops, mapRef]);

  // Volcano outlines and name badges
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !map.isStyleLoaded()) return;
    for (const id of ['volcano-fill', 'volcano-line']) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', showVolcanoes ? 'visible' : 'none');
      }
    }
    if (showVolcanoes) {
      fitVolcanoes(VOLCANOES.filter((v) => v.hidden).map((v) => [v.lng, v.lat]));
      volcanoMarkersRef.current = VOLCANOES.map((v) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.dataset.volcano = v.id;
        el.className = `map-pin flex items-center gap-1 whitespace-nowrap rounded-full border-2 border-white px-2 py-0.5 text-xs font-bold text-white shadow-lg ${
          v.hidden ? 'bg-red-700' : 'bg-stone-600'
        }`;
        const shortVolcano = v.name.split(' / ')[0].replace(' Volcano', '');
        const visibleLabel = `▲ ${shortVolcano}`;
        el.textContent = visibleLabel;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!usePointRef.current(v.lng, v.lat)) onSelectVolcano(v.id);
        });
        const marker = new maplibregl.Marker({
          element: el,
          anchor: VOLCANO_ANCHOR[v.id] ?? 'center',
          opacityWhenCovered: '0.78',
        })
          .setLngLat([v.lng, v.lat])
          .addTo(map);
        el.setAttribute(
          'aria-label',
          `${visibleLabel} — ${v.name}, ${v.hidden ? 'hidden' : 'visible'} volcano`,
        );
        return marker;
      });
    }
    return () => {
      volcanoMarkersRef.current.forEach((m) => m.remove());
      volcanoMarkersRef.current = [];
    };
  }, [showVolcanoes, styleReady, onSelectVolcano, fitVolcanoes, mapRef]);

  // Numbered stop badges along multi-stop everyday/viewing routes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !stops) return;
    const markers = stops.map((s, i) => {
      const el = document.createElement('div');
      el.className =
        'route-stop pointer-events-none flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-950 text-sm font-extrabold text-white shadow-lg';
      el.textContent = String(i + 1);
      el.setAttribute('aria-label', `Stop ${i + 1}: ${s.name}`);
      el.setAttribute('role', 'img');
      return new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([s.lng, s.lat])
        .addTo(map);
    });
    return () => markers.forEach((m) => m.remove());
  }, [stops, styleReady, mapRef]);

  const clearAllMarkers = useCallback(() => {
    aptMarkersRef.current.forEach((entry) => entry.marker.remove());
    aptMarkersRef.current.clear();
    destMarkersRef.current.forEach((m) => m.remove());
    destMarkersRef.current.clear();
    volcanoMarkersRef.current.forEach((m) => m.remove());
    volcanoMarkersRef.current = [];
  }, []);

  return { spreadMarkers, clearAllMarkers };
}
