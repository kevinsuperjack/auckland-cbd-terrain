import maplibregl from 'maplibre-gl';

const MAPZEN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const MAPZEN_MAX_ZOOM = 15;
let localTiles: Promise<Set<string>> | null = null;

function loadIndex(): Promise<Set<string>> {
  localTiles ??= fetch('./terrain/index.json')
    .then((r) => (r.ok ? r.json() : { tiles: [] }))
    .then((j: { tiles: string[] }) => new Set(j.tiles))
    .catch(() => new Set<string>());
  return localTiles;
}

async function fetchBuffer(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Terrain tile HTTP ${res.status}`);
  return res.arrayBuffer();
}

/** lidar://z/x/y: bundled 2024 LiDAR where it exists, coarser public tiles beyond it (backdrop only). */
export function registerTerrainProtocol(): void {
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
    const buf = await fetchBuffer(
      `${MAPZEN}/${MAPZEN_MAX_ZOOM}/${Math.floor(x / f)}/${Math.floor(y / f)}.png`,
      abort.signal,
    );
    const bitmap = await createImageBitmap(new Blob([buf]));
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
  });
}
