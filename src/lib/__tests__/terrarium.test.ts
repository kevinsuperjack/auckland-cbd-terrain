import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bilinearInterpolateElevation,
  decodeTerrariumPixel,
  lngLatToTilePixel,
  sampleElevation,
  sampleElevations,
} from '../terrarium';

function encodeTerrariumRgb(elevationM: number): [number, number, number] {
  const shifted = elevationM + 32768;
  const r = Math.floor(shifted / 256);
  const rem = shifted - r * 256;
  const g = Math.floor(rem);
  const b = Math.round((rem - g) * 256);
  return [r, g, b];
}

function makeRgbaGrid(width: number, height: number, elevations: number[][]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = encodeTerrariumRgb(elevations[y][x]);
      const idx = (y * width + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

describe('terrarium', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('decodeTerrariumPixel', () => {
    it('decodes sea level (128, 0, 0) as 0m', () => {
      expect(decodeTerrariumPixel(128, 0, 0)).toBe(0);
    });

    it('decodes negative elevations accurately', () => {
      // (127 * 256 + 246 + 0/256) - 32768 = -10m
      expect(decodeTerrariumPixel(127, 246, 0)).toBe(-10);
      // (0, 0, 0) -> -32768m
      expect(decodeTerrariumPixel(0, 0, 0)).toBe(-32768);
    });

    it('decodes typical Auckland CBD elevations (~5m to ~50m)', () => {
      expect(decodeTerrariumPixel(128, 5, 0)).toBe(5);
      expect(decodeTerrariumPixel(128, 28, 0)).toBe(28);
      expect(decodeTerrariumPixel(128, 50, 0)).toBe(50);
    });

    it('preserves sub-meter precision from the B channel', () => {
      expect(decodeTerrariumPixel(128, 12, 128)).toBeCloseTo(12.5, 6);
      expect(decodeTerrariumPixel(128, 35, 64)).toBeCloseTo(35.25, 6);
      expect(decodeTerrariumPixel(128, 0, 1)).toBeCloseTo(1 / 256, 8);
    });
  });

  describe('lngLatToTilePixel', () => {
    it('maps Auckland CBD (174.764, -36.852) at zoom 15 to tile (32291, 19996) with pixel coords in [0, 256)', () => {
      const result = lngLatToTilePixel(174.764, -36.852, 15);
      expect(result.tileX).toBe(32291);
      expect(result.tileY).toBe(19996);
      expect(result.px).toBeGreaterThanOrEqual(0);
      expect(result.px).toBeLessThan(256);
      expect(result.py).toBeGreaterThanOrEqual(0);
      expect(result.py).toBeLessThan(256);
    });

    it('defaults to zoom 15 when zoom argument is omitted', () => {
      const implicit = lngLatToTilePixel(174.764, -36.852);
      const explicit = lngLatToTilePixel(174.764, -36.852, 15);
      expect(implicit).toEqual(explicit);
    });
  });

  describe('bilinearInterpolateElevation', () => {
    it('returns exact corner values at integer pixel coordinates', () => {
      const grid = makeRgbaGrid(2, 2, [
        [10, 20],
        [30, 40],
      ]);

      expect(bilinearInterpolateElevation(grid, 2, 2, 0, 0)).toBeCloseTo(10, 2);
      expect(bilinearInterpolateElevation(grid, 2, 2, 1, 0)).toBeCloseTo(20, 2);
      expect(bilinearInterpolateElevation(grid, 2, 2, 0, 1)).toBeCloseTo(30, 2);
      expect(bilinearInterpolateElevation(grid, 2, 2, 1, 1)).toBeCloseTo(40, 2);
    });

    it('interpolates fractional pixel coordinates accurately', () => {
      const grid = makeRgbaGrid(2, 2, [
        [10, 20],
        [30, 40],
      ]);

      // Center (0.5, 0.5) => average of 10, 20, 30, 40 = 25
      expect(bilinearInterpolateElevation(grid, 2, 2, 0.5, 0.5)).toBeCloseTo(25, 2);
      // (0.25, 0.75) => 0.75*0.25*10 + 0.25*0.25*20 + 0.75*0.75*30 + 0.25*0.75*40 = 27.5
      expect(bilinearInterpolateElevation(grid, 2, 2, 0.25, 0.75)).toBeCloseTo(27.5, 2);
    });

    it('clamps edge coordinates (px = 255.8, py = 255.9) without out-of-bounds reads', () => {
      const width = 256;
      const height = 256;
      const rgba = new Uint8ClampedArray(width * height * 4);
      const [r, g, b] = encodeTerrariumRgb(42);
      for (let i = 0; i < width * height; i++) {
        rgba[i * 4] = r;
        rgba[i * 4 + 1] = g;
        rgba[i * 4 + 2] = b;
        rgba[i * 4 + 3] = 255;
      }

      const edgeElev = bilinearInterpolateElevation(rgba, width, height, 255.8, 255.9);
      expect(Number.isFinite(edgeElev)).toBe(true);
      expect(edgeElev).toBeCloseTo(42, 2);

      const negEdgeElev = bilinearInterpolateElevation(rgba, width, height, -0.4, -0.2);
      expect(Number.isFinite(negEdgeElev)).toBe(true);
      expect(negEdgeElev).toBeCloseTo(42, 2);
    });
  });

  describe('sampleElevation and sampleElevations (Node / Open-Meteo fallback)', () => {
    it('falls back to Open-Meteo elevation API when document is undefined', async () => {
      expect(typeof document).toBe('undefined');

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ elevation: [14.2, 38.7] }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const elevations = await sampleElevations([
        [174.7642, -36.8524],
        [174.7681, -36.8535],
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toContain('api.open-meteo.com/v1/elevation');
      expect(elevations).toEqual([14.2, 38.7]);
    });

    it('samples a single coordinate via sampleElevation using Open-Meteo fallback', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ elevation: [22.5] }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const elev = await sampleElevation(174.7635, -36.8511);
      expect(elev).toBeCloseTo(22.5, 4);
    });

    it('returns 0 gracefully when both Terrarium and Open-Meteo fail', async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error('Network offline'));
      vi.stubGlobal('fetch', fetchMock);

      const single = await sampleElevation(174.7611, -36.8491);
      expect(single).toBe(0);

      const batch = await sampleElevations([
        [174.7612, -36.8492],
        [174.7613, -36.8493],
      ]);
      expect(batch).toEqual([0, 0]);
    });

    it('returns empty array for sampleElevations([]) without fetching', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const result = await sampleElevations([]);
      expect(result).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
