import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import maplibregl from 'maplibre-gl';
import { isInAuckland } from '../../lib/geocoding';
import { motionMs } from './mapLayers';

export interface UserGpsPosition {
  lng: number;
  lat: number;
  accuracyM: number;
}

export function useUserLocation(mapRef: React.MutableRefObject<maplibregl.Map | null>) {
  const [active, setActive] = useState(false);
  const [locating, setLocating] = useState(false);
  const [position, setPosition] = useState<UserGpsPosition | null>(null);
  const [error, setError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const centeredOnceRef = useRef(false);

  const stop = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
    markerRef.current?.remove();
    markerRef.current = null;
    centeredOnceRef.current = false;
    setActive(false);
    setLocating(false);
    setPosition(null);
    setError(null);
  }, []);

  const flyToFix = useCallback(
    (lng: number, lat: number) => {
      const map = mapRef.current;
      if (!map || !isInAuckland(lat, lng)) return;
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 16),
        duration: motionMs(700),
      });
    },
    [mapRef],
  );

  const toggle = useCallback(() => {
    if (active) {
      if (position && isInAuckland(position.lat, position.lng)) {
        flyToFix(position.lng, position.lat);
      } else {
        stop();
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Location services are not available in this browser.');
      return;
    }

    setActive(true);
    setLocating(true);
    setError(null);
    centeredOnceRef.current = false;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const next: UserGpsPosition = {
          lng: pos.coords.longitude,
          lat: pos.coords.latitude,
          accuracyM: Math.round(pos.coords.accuracy),
        };
        setPosition(next);
        setLocating(false);
        setError(null);

        if (!centeredOnceRef.current) {
          centeredOnceRef.current = true;
          flyToFix(next.lng, next.lat);
        }
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setError('Location permission was denied. Allow location access in your browser to use Locate me.');
          setActive(false);
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
        } else if (err.code === err.TIMEOUT) {
          setError('Could not get a GPS fix in time. Move outdoors or try again.');
        } else {
          setError('Unable to determine your current location.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
    );
  }, [active, position, flyToFix, stop]);

  // Sync blue "You are here" pulsing dot on MapLibre map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !position) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }

    if (!markerRef.current) {
      const el = document.createElement('div');
      el.className = 'pointer-events-none relative flex h-6 w-6 items-center justify-center';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Your current location');

      const pulse = document.createElement('span');
      pulse.className = 'absolute inset-0 animate-ping rounded-full bg-sky-400/50';
      const dot = document.createElement('span');
      dot.className =
        'relative h-3.5 w-3.5 rounded-full border-2 border-white bg-sky-500 shadow-[0_0_0_3px_rgba(14,165,233,0.45)]';

      el.appendChild(pulse);
      el.appendChild(dot);

      markerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([position.lng, position.lat])
        .addTo(map);
    } else {
      markerRef.current.setLngLat([position.lng, position.lat]);
    }
  }, [position, mapRef]);

  useEffect(() => stop, [stop]);

  return {
    active,
    locating,
    position,
    error,
    toggle,
    stop,
    clearError: useCallback(() => setError(null), []),
  };
}
