const TERRARIUM_TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const OPEN_METEO_ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112878;
const OPEN_METEO_BATCH_SIZE = 100;

const tileImageCache = new Map<string, ImageData>();
const inFlightTileLoads = new Map<string, Promise<ImageData>>();

export function clearTerrariumCache(): void {
  tileImageCache.clear();
  inFlightTileLoads.clear();
}

/**
 * Decodes an AWS Mapzen RGB Terrarium pixel into elevation in meters.
 * Formula: (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumPixel(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Projects WGS84 [lng, lat] into Web Mercator slippy-map tile indices and fractional pixel coordinates.
 */
export function lngLatToTilePixel(
  lng: number,
  lat: number,
  zoom = 15,
): { tileX: number; tileY: number; px: number; py: number } {
  const n = 2 ** zoom;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const normalizedLng = ((((lng + 180) % 360) + 360) % 360) - 180;

  const xFrac = ((normalizedLng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFrac =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const maxTile = n - 1;
  const tileX = Math.max(0, Math.min(maxTile, Math.floor(xFrac)));
  const tileY = Math.max(0, Math.min(maxTile, Math.floor(yFrac)));

  const px = Math.max(0, Math.min(TILE_SIZE - Number.EPSILON, (xFrac - tileX) * TILE_SIZE));
  const py = Math.max(0, Math.min(TILE_SIZE - Number.EPSILON, (yFrac - tileY) * TILE_SIZE));

  return { tileX, tileY, px, py };
}

/**
 * Bilinearly interpolates Terrarium elevation from an RGBA pixel buffer with safe bounds clamping.
 */
export function bilinearInterpolateElevation(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  px: number,
  py: number,
): number {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return 0;
  }

  const maxX = width - 1;
  const maxY = height - 1;
  const cx = Math.max(0, Math.min(maxX, px));
  const cy = Math.max(0, Math.min(maxY, py));

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(maxX, x0 + 1);
  const y1 = Math.min(maxY, y0 + 1);

  const dx = cx - x0;
  const dy = cy - y0;

  const readElev = (x: number, y: number): number => {
    const idx = (y * width + x) * 4;
    return decodeTerrariumPixel(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
  };

  const e00 = readElev(x0, y0);
  const e10 = readElev(x1, y0);
  const e01 = readElev(x0, y1);
  const e11 = readElev(x1, y1);

  return (
    (1 - dx) * (1 - dy) * e00 +
    dx * (1 - dy) * e10 +
    (1 - dx) * dy * e01 +
    dx * dy * e11
  );
}

async function loadTileImageData(tileX: number, tileY: number, zoom: number): Promise<ImageData> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('Canvas/Image APIs are unavailable in this runtime');
  }

  const key = `${zoom}/${tileX}/${tileY}`;
  const cached = tileImageCache.get(key);
  if (cached) {
    return cached;
  }

  const existing = inFlightTileLoads.get(key);
  if (existing) {
    return existing;
  }

  const promise = new Promise<ImageData>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = TILE_SIZE;
        canvas.height = TILE_SIZE;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Failed to obtain 2D context for Terrarium tile decoding'));
          return;
        }
        ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
        const imageData = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
        tileImageCache.set(key, imageData);
        resolve(imageData);
      } catch (err) {
        reject(err);
      }
    };

    img.onerror = () => {
      reject(new Error(`Failed to load Terrarium tile ${key}`));
    };

    img.src = `${TERRARIUM_TILE_URL}/${zoom}/${tileX}/${tileY}.png`;
  }).finally(() => {
    inFlightTileLoads.delete(key);
  });

  inFlightTileLoads.set(key, promise);
  return promise;
}

async function fetchOpenMeteoElevations(coords: [number, number][]): Promise<number[]> {
  const results = new Array<number>(coords.length).fill(0);
  if (typeof fetch === 'undefined' || coords.length === 0) {
    return results;
  }

  for (let start = 0; start < coords.length; start += OPEN_METEO_BATCH_SIZE) {
    const batch = coords.slice(start, start + OPEN_METEO_BATCH_SIZE);
    const latitudes = batch.map(([, lat]) => lat.toFixed(6)).join(',');
    const longitudes = batch.map(([lng]) => lng.toFixed(6)).join(',');
    const url = `${OPEN_METEO_ELEVATION_URL}?latitude=${encodeURIComponent(latitudes)}&longitude=${encodeURIComponent(longitudes)}`;

    try {
      const response = await fetch(url);
      if (!response.ok) {
        continue;
      }
      const data = (await response.json()) as { elevation?: unknown };
      if (Array.isArray(data.elevation)) {
        for (let i = 0; i < batch.length; i++) {
          const val = Number(data.elevation[i]);
          if (Number.isFinite(val)) {
            results[start + i] = val;
          }
        }
      }
    } catch {
      // Preserve 0 fallback for failed batches so callers never crash offline
    }
  }

  return results;
}

/**
 * Samples terrain elevation (meters) for a batch of [lng, lat] coordinates.
 * Uses cached browser Terrarium tiles when available, falling back to batched Open-Meteo requests.
 */
export async function sampleElevations(
  coords: [number, number][],
  zoom = 15,
): Promise<number[]> {
  if (coords.length === 0) {
    return [];
  }

  const elevations = new Array<number>(coords.length).fill(0);
  const canUseBrowserTiles = typeof document !== 'undefined' && typeof Image !== 'undefined';

  if (!canUseBrowserTiles) {
    return fetchOpenMeteoElevations(coords);
  }

  const projected = coords.map(([lng, lat]) => lngLatToTilePixel(lng, lat, zoom));
  const uniqueTiles = new Map<string, { tileX: number; tileY: number }>();

  for (const p of projected) {
    const key = `${zoom}/${p.tileX}/${p.tileY}`;
    if (!uniqueTiles.has(key)) {
      uniqueTiles.set(key, { tileX: p.tileX, tileY: p.tileY });
    }
  }

  const tileEntries = Array.from(uniqueTiles.entries());
  const loadedTiles = new Map<string, ImageData>();

  const settled = await Promise.allSettled(
    tileEntries.map(async ([key, { tileX, tileY }]) => {
      const imageData = await loadTileImageData(tileX, tileY, zoom);
      return { key, imageData };
    }),
  );

  for (const result of settled) {
    if (result.status === 'fulfilled') {
      loadedTiles.set(result.value.key, result.value.imageData);
    }
  }

  const failedIndices: number[] = [];
  for (let i = 0; i < projected.length; i++) {
    const p = projected[i];
    const key = `${zoom}/${p.tileX}/${p.tileY}`;
    const tileData = loadedTiles.get(key);
    if (tileData) {
      elevations[i] = bilinearInterpolateElevation(
        tileData.data,
        tileData.width,
        tileData.height,
        p.px,
        p.py,
      );
    } else {
      failedIndices.push(i);
    }
  }

  if (failedIndices.length > 0) {
    const fallbackCoords = failedIndices.map((idx) => coords[idx]);
    const fallbackElevations = await fetchOpenMeteoElevations(fallbackCoords);
    for (let i = 0; i < failedIndices.length; i++) {
      elevations[failedIndices[i]] = fallbackElevations[i];
    }
  }

  return elevations;
}

/**
 * Samples terrain elevation (meters) at a single [lng, lat] point.
 */
export async function sampleElevation(
  lng: number,
  lat: number,
  zoom = 15,
): Promise<number> {
  const [elevation] = await sampleElevations([[lng, lat]], zoom);
  return elevation ?? 0;
}
