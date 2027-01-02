import maplibregl from 'maplibre-gl';

const MAPZEN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const MAPZEN_MAX_ZOOM = 15;
const MAX_PARENT_CACHE = 48;

let registered = false;
let localTiles: Promise<Set<string>> | null = null;
const parentCache = new Map<string, ArrayBuffer>();
const parentInFlight = new Map<string, Promise<ArrayBuffer>>();

function loadIndex(): Promise<Set<string>> {
  localTiles ??= fetch('./terrain/index.json')
    .then((r) => {
      if (!r.ok) throw new Error(`Terrain index HTTP ${r.status}`);
      return r.json();
    })
    .then((j: { tiles: string[] }) => new Set(Array.isArray(j.tiles) ? j.tiles : []))
    .catch(() => {
      // Allow retry on subsequent tile requests rather than permanently caching an empty Set
      localTiles = null;
      return new Set<string>();
    });
  return localTiles;
}

async function fetchBuffer(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) throw new Error(`Terrain tile HTTP ${res.status}`);
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType && !contentType.includes('image/') && !contentType.includes('octet-stream')) {
    throw new Error(`Expected terrain image, received ${contentType}`);
  }
  return res.arrayBuffer();
}

function getParentTileBuffer(px: number, py: number): Promise<ArrayBuffer> {
  const key = `${px}/${py}`;
  const cached = parentCache.get(key);
  if (cached) return Promise.resolve(cached);

  const active = parentInFlight.get(key);
  if (active) return active;

  const url = `${MAPZEN}/${MAPZEN_MAX_ZOOM}/${px}/${py}.png`;
  const req = fetchBuffer(url)
    .then((buf) => {
      if (parentCache.size >= MAX_PARENT_CACHE) {
        const oldest = parentCache.keys().next().value;
        if (oldest !== undefined) parentCache.delete(oldest);
      }
      parentCache.set(key, buf);
      parentInFlight.delete(key);
      return buf;
    })
    .catch((err) => {
      parentInFlight.delete(key);
      throw err;
    });

  parentInFlight.set(key, req);
  return req;
}

/** lidar://z/x/y: bundled 2024 LiDAR where it exists, coarser public tiles beyond it (backdrop only). */
export function registerTerrainProtocol(): void {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol('lidar', async (params, abort) => {
    const [z, x, y] = params.url.replace('lidar://', '').split('/').map(Number);
    const tiles = await loadIndex();
    if (tiles.has(`${z}/${x}/${y}`)) {
      return { data: await fetchBuffer(`./terrain/${z}/${x}/${y}.png`, abort.signal) };
    }
    if (z <= MAPZEN_MAX_ZOOM) {
      return { data: await fetchBuffer(`${MAPZEN}/${z}/${x}/${y}.png`, abort.signal) };
    }
    const f = 2 ** (z - MAPZEN_MAX_ZOOM);
    const buf = await getParentTileBuffer(Math.floor(x / f), Math.floor(y / f));
    if (abort.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const bitmap = await createImageBitmap(new Blob([buf]));
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas unavailable');
      ctx.imageSmoothingEnabled = false; // encoded heights must not be blended
      const s = 256 / f;
      ctx.drawImage(bitmap, (x % f) * s, (y % f) * s, s, s, 0, 0, 256, 256);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('Terrain tile could not be encoded');
      return { data: await blob.arrayBuffer() };
    } finally {
      bitmap.close();
    }
  });
}
