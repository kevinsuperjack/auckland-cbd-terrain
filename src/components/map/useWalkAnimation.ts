import { useEffect } from 'react';
import type React from 'react';
import type maplibregl from 'maplibre-gl';
import type { ElevationPoint, RouteProfile, WalkDirection } from '../../types';
import { getDirectionalProfile } from '../../lib/gradient';

interface UseWalkAnimationOptions {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  basemapIconsRef: React.MutableRefObject<string[]>;
  stopButtonRef: React.RefObject<HTMLButtonElement | null>;
  walking: boolean;
  styleReady: boolean;
  activeRoute: RouteProfile | null;
  direction: WalkDirection;
  onHoverPoint: (point: ElevationPoint | null) => void;
  onWalkingChange: (walking: boolean) => void;
}

export function useWalkAnimation({
  mapRef,
  basemapIconsRef,
  stopButtonRef,
  walking,
  styleReady,
  activeRoute,
  direction,
  onHoverPoint,
  onWalkingChange,
}: UseWalkAnimationOptions): void {
  // Hide upright basemap symbols during a 3D walk so only the route, active pins and flat street names show
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !walking || !map.isStyleLoaded()) return;
    const hidden = [...basemapIconsRef.current, 'places-dot', 'places-name'].filter((id) =>
      map.getLayer(id),
    );
    const show = (visibility: 'visible' | 'none') => {
      for (const id of hidden) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
      }
    };
    show('none');
    return () => {
      if (mapRef.current === map) show('visible');
    };
  }, [walking, styleReady, mapRef, basemapIconsRef]);

  // Camera follow animation + Escape/pointer/wheel cancellation
  useEffect(() => {
    const map = mapRef.current;
    if (!walking || !map || !styleReady || !activeRoute) return;

    const pts = getDirectionalProfile(activeRoute, direction).points;
    const total = pts[pts.length - 1]?.distanceM ?? 0;
    if (pts.length < 2 || total <= 0) {
      onWalkingChange(false);
      return;
    }

    // Move keyboard focus to Stop button so keyboard/screen-reader users can stop immediately
    requestAnimationFrame(() => stopButtonRef.current?.focus());

    const at = (d: number): [number, number, number] => {
      const i = Math.max(1, pts.findIndex((p) => p.distanceM >= d));
      const a = pts[i - 1];
      const b = pts[i];
      const t = Math.min(1, Math.max(0, (d - a.distanceM) / (b.distanceM - a.distanceM || 1)));
      return [a.lng + (b.lng - a.lng) * t, a.lat + (b.lat - a.lat) * t, i];
    };
    const heading = (d: number) => {
      const [x0, y0] = at(d);
      const [x1, y1] = at(Math.min(total, d + 35));
      return (Math.atan2((x1 - x0) * Math.cos((y0 * Math.PI) / 180), y1 - y0) * 180) / Math.PI;
    };

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const speed = Math.max(14, total / 45);
    let frame = 0;
    let start = 0;
    let bearing = heading(0);
    let shown = -1;
    let lastStep = -1;
    const zoom = Math.max(map.getZoom(), 17);

    const tick = (now: number) => {
      start ||= now;
      let d = Math.min(total, ((now - start) / 1000) * speed);
      if (reduced) d = Math.min(total, Math.floor(d / 60) * 60);
      if (d !== lastStep) {
        lastStep = d;
        const [lng, lat, i] = at(d);
        if (d < total - 5) {
          const turn = ((heading(d) - bearing + 540) % 360) - 180;
          bearing += reduced ? turn : turn * 0.05;
        }
        map.jumpTo({ center: [lng, lat], bearing, zoom, pitch: 62 });
        if (i !== shown) {
          shown = i;
          onHoverPoint(pts[i]);
        }
      }
      if (now - start >= (total / speed) * 1000) {
        onWalkingChange(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const stop = () => onWalkingChange(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stop();
      }
    };
    const surface = map.getCanvasContainer();
    surface.addEventListener('pointerdown', stop);
    window.addEventListener('keydown', onKeyDown);
    map.on('wheel', stop);

    return () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', onKeyDown);
      map.off('wheel', stop);
      onHoverPoint(null);
    };
  }, [
    walking,
    activeRoute,
    direction,
    styleReady,
    onHoverPoint,
    onWalkingChange,
    mapRef,
    stopButtonRef,
  ]);
}
