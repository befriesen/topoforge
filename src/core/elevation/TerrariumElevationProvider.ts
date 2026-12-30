import { boundsDimensionsMeters, latLonToTileFrac } from '../geo';
import type { ElevationGrid, GeoBounds } from '../types';
import type { ElevationProvider } from './ElevationProvider';

const TILE_SIZE = 256;
const MIN_ZOOM = 2;
const MAX_ZOOM = 15;
const MAX_TILES_PER_FETCH = 36;
const MAX_CACHE_ENTRIES = 256;

/**
 * Decodes AWS Mapzen Terrarium RGB-encoded elevation PNG tiles directly in the browser.
 * Formula: elevation_meters = (R * 256 + G + B / 256) - 32768
 */
export class TerrariumElevationProvider implements ElevationProvider {
  readonly id = 'aws-terrarium';
  readonly name = 'AWS Terrarium DEM (Global ~30m)';
  readonly attribution = 'Elevation data © Mapzen / AWS Open Data';

  private tileCache = new Map<string, Float32Array>();
  private inflight = new Map<string, Promise<Float32Array>>();

  private chooseZoom(bounds: GeoBounds, targetMaxSamples: number): number {
    for (let z = MAX_ZOOM; z >= MIN_ZOOM; z--) {
      const nw = latLonToTileFrac(bounds.north, bounds.west, z);
      const se = latLonToTileFrac(bounds.south, bounds.east, z);
      const minX = Math.floor(nw.x);
      const maxX = Math.floor(se.x);
      const minY = Math.floor(nw.y);
      const maxY = Math.floor(se.y);

      const tilesX = maxX - minX + 1;
      const tilesY = maxY - minY + 1;
      const tileCount = tilesX * tilesY;

      const pixelSpanX = (se.x - nw.x) * TILE_SIZE;
      const pixelSpanY = (se.y - nw.y) * TILE_SIZE;
      const maxPixelSpan = Math.max(pixelSpanX, pixelSpanY);

      if (tileCount <= MAX_TILES_PER_FETCH && (maxPixelSpan <= targetMaxSamples * 2.2 || z === MIN_ZOOM)) {
        return z;
      }
      if (tileCount <= MAX_TILES_PER_FETCH && z === MAX_ZOOM) {
        return z;
      }
    }
    return MIN_ZOOM;
  }

  private async fetchTileHeights(z: number, x: number, y: number, signal?: AbortSignal): Promise<Float32Array> {
    const n = 2 ** z;
    const wrappedX = ((x % n) + n) % n;
    const clampedY = Math.max(0, Math.min(n - 1, y));
    const key = `${z}/${wrappedX}/${clampedY}`;

    const cached = this.tileCache.get(key);
    if (cached) {
      // Refresh LRU ordering
      this.tileCache.delete(key);
      this.tileCache.set(key, cached);
      return cached;
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = (async (): Promise<Float32Array> => {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${wrappedX}/${clampedY}.png`;
      const response = await fetch(url, { mode: 'cors', signal });
      if (!response.ok) {
        throw new Error(`Elevation tile fetch failed (${response.status}) for ${key}`);
      }
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);

      const canvas = document.createElement('canvas');
      canvas.width = TILE_SIZE;
      canvas.height = TILE_SIZE;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        bitmap.close();
        throw new Error('Could not acquire 2D canvas context to decode elevation tile');
      }
      ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE);
      bitmap.close();

      const imgData = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
      const heights = new Float32Array(TILE_SIZE * TILE_SIZE);
      for (let i = 0, p = 0; i < heights.length; i++, p += 4) {
        const r = imgData[p];
        const g = imgData[p + 1];
        const b = imgData[p + 2];
        heights[i] = r * 256 + g + b / 256 - 32768;
      }

      this.tileCache.set(key, heights);
      if (this.tileCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = this.tileCache.keys().next().value;
        if (oldestKey) this.tileCache.delete(oldestKey);
      }
      return heights;
    })();

    this.inflight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inflight.delete(key);
    }
  }

  async fetchElevationGrid(
    bounds: GeoBounds,
    targetMaxSamples: number,
    signal?: AbortSignal
  ): Promise<ElevationGrid> {
    const { widthMeters, heightMeters } = boundsDimensionsMeters(bounds);
    const aspect = widthMeters / heightMeters;

    const clampedMax = Math.max(40, Math.min(450, Math.round(targetMaxSamples)));
    const cols = aspect >= 1 ? clampedMax : Math.max(24, Math.round(clampedMax * aspect));
    const rows = aspect >= 1 ? Math.max(24, Math.round(clampedMax / aspect)) : clampedMax;

    const zoom = this.chooseZoom(bounds, clampedMax);
    const nw = latLonToTileFrac(bounds.north, bounds.west, zoom);
    const se = latLonToTileFrac(bounds.south, bounds.east, zoom);

    const minTileX = Math.floor(nw.x);
    const maxTileX = Math.floor(se.x);
    const minTileY = Math.floor(nw.y);
    const maxTileY = Math.floor(se.y);

    const tilesWide = maxTileX - minTileX + 1;
    const tilesHigh = maxTileY - minTileY + 1;

    // Fetch all tiles in parallel
    const tileTasks: Array<Promise<{ tx: number; ty: number; heights: Float32Array }>> = [];
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        tileTasks.push(
          this.fetchTileHeights(zoom, tx, ty, signal).then((heights) => ({ tx, ty, heights }))
        );
      }
    }

    const loadedTiles = await Promise.all(tileTasks);
    if (signal?.aborted) {
      throw new DOMException('Elevation fetch aborted', 'AbortError');
    }

    // Stitch tiles into one contiguous elevation raster for fast bilinear sampling
    const mosaicW = tilesWide * TILE_SIZE;
    const mosaicH = tilesHigh * TILE_SIZE;
    const mosaic = new Float32Array(mosaicW * mosaicH);

    for (const { tx, ty, heights } of loadedTiles) {
      const offsetX = (tx - minTileX) * TILE_SIZE;
      const offsetY = (ty - minTileY) * TILE_SIZE;
      for (let py = 0; py < TILE_SIZE; py++) {
        const srcRowStart = py * TILE_SIZE;
        const dstRowStart = (offsetY + py) * mosaicW + offsetX;
        mosaic.set(heights.subarray(srcRowStart, srcRowStart + TILE_SIZE), dstRowStart);
      }
    }

    // Sample onto uniform geographic (lat, lon) grid with bilinear interpolation
    const data = new Float32Array(cols * rows);
    let minElev = Number.POSITIVE_INFINITY;
    let maxElev = Number.NEGATIVE_INFINITY;

    const maxPx = mosaicW - 1.001;
    const maxPy = mosaicH - 1.001;

    for (let r = 0; r < rows; r++) {
      const v = rows > 1 ? r / (rows - 1) : 0;
      const lat = bounds.north - v * (bounds.north - bounds.south);
      const fracY = latLonToTileFrac(lat, bounds.west, zoom).y;
      const py = Math.max(0, Math.min(maxPy, (fracY - minTileY) * TILE_SIZE));
      const y0 = Math.floor(py);
      const y1 = Math.min(mosaicH - 1, y0 + 1);
      const fy = py - y0;

      const rowOffset0 = y0 * mosaicW;
      const rowOffset1 = y1 * mosaicW;

      for (let c = 0; c < cols; c++) {
        const u = cols > 1 ? c / (cols - 1) : 0;
        const lon = bounds.west + u * (bounds.east - bounds.west);
        const fracX = ((lon + 180) / 360) * 2 ** zoom;
        const px = Math.max(0, Math.min(maxPx, (fracX - minTileX) * TILE_SIZE));
        const x0 = Math.floor(px);
        const x1 = Math.min(mosaicW - 1, x0 + 1);
        const fx = px - x0;

        const h00 = mosaic[rowOffset0 + x0];
        const h10 = mosaic[rowOffset0 + x1];
        const h01 = mosaic[rowOffset1 + x0];
        const h11 = mosaic[rowOffset1 + x1];

        const top = h00 + (h10 - h00) * fx;
        const bot = h01 + (h11 - h01) * fx;
        const elev = top + (bot - top) * fy;

        data[r * cols + c] = elev;
        if (elev < minElev) minElev = elev;
        if (elev > maxElev) maxElev = elev;
      }
    }

    return {
      cols,
      rows,
      data,
      minElev,
      maxElev,
      bounds: { ...bounds },
      widthMeters,
      heightMeters,
      sourceName: this.name,
      zoomUsed: zoom,
    };
  }
}

export const defaultElevationProvider: ElevationProvider = new TerrariumElevationProvider();
