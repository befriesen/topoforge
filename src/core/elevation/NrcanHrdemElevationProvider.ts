import { fromUrl } from 'geotiff';
import { boundsDimensionsMeters } from '../geo';
import type { ElevationGrid, GeoBounds } from '../types';
import type { ElevationProvider } from './ElevationProvider';

const NRCAN_STAC_SEARCH = 'https://datacube.services.geo.ca/stac/api/search';

// EPSG:3979 (NAD83(CSRS) / Canada Atlas Lambert) constants on GRS80 ellipsoid
const A = 6378137.0;
const F = 1 / 298.257222101;
const E2 = 2 * F - F * F;
const E = Math.sqrt(E2);
const DEG = Math.PI / 180;

const PHI0 = 49 * DEG;
const LAM0 = -95 * DEG;
const PHI1 = 49 * DEG;
const PHI2 = 77 * DEG;

function lccM(phi: number): number {
  const s = Math.sin(phi);
  return Math.cos(phi) / Math.sqrt(1 - E2 * s * s);
}

function lccT(phi: number): number {
  const s = Math.sin(phi);
  return Math.tan(Math.PI / 4 - phi / 2) / Math.pow((1 - E * s) / (1 + E * s), E / 2);
}

const M1 = lccM(PHI1);
const M2 = lccM(PHI2);
const T0 = lccT(PHI0);
const T1 = lccT(PHI1);
const T2 = lccT(PHI2);
const LCC_N = (Math.log(M1) - Math.log(M2)) / (Math.log(T1) - Math.log(T2));
const LCC_F = M1 / (LCC_N * Math.pow(T1, LCC_N));
const RHO0 = A * LCC_F * Math.pow(T0, LCC_N);

/** Exact forward projection from WGS84/NAD83 (lat, lon) degrees -> EPSG:3979 (x, y) meters */
export function latLonToEpsg3979(latDeg: number, lonDeg: number): [number, number] {
  const phi = latDeg * DEG;
  const lam = lonDeg * DEG;
  const t = lccT(phi);
  const rho = A * LCC_F * Math.pow(t, LCC_N);
  const theta = LCC_N * (lam - LAM0);
  const x = rho * Math.sin(theta);
  const y = RHO0 - rho * Math.cos(theta);
  return [x, y];
}

export function isInCanadaCoverage(bounds: GeoBounds): boolean {
  const cLat = (bounds.north + bounds.south) / 2;
  const cLon = (bounds.east + bounds.west) / 2;
  return cLat >= 41.6 && cLat <= 83.2 && cLon >= -141.1 && cLon <= -52.5;
}

interface StacItem {
  id: string;
  bbox: [number, number, number, number];
  assets?: {
    dtm?: { href: string; nodata?: number };
  };
  properties?: {
    'proj:epsg'?: number;
    'proj:transform'?: number[];
    'proj:shape'?: [number, number];
  };
}

/**
 * Fetches Canada 1m LiDAR bare-earth DTM directly from NRCan's HRDEM STAC API
 * + AWS S3 Cloud Optimized GeoTIFFs (COGs) via HTTP Range requests in the browser.
 */
export class NrcanHrdemElevationProvider implements ElevationProvider {
  readonly id = 'nrcan-hrdem';
  readonly name = 'Canada 1m LiDAR (NRCan HRDEM)';
  readonly attribution = 'Elevation data © Natural Resources Canada (HRDEM)';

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

    // 1. Search NRCan STAC API for HRDEM 1m LiDAR DTM items intersecting bounds
    const searchUrl = `${NRCAN_STAC_SEARCH}?collections=hrdem-lidar&bbox=${bounds.west},${bounds.south},${bounds.east},${bounds.north}&limit=6`;
    const resp = await fetch(searchUrl, { mode: 'cors', signal });
    if (!resp.ok) {
      throw new Error(`NRCan HRDEM STAC search failed (${resp.status})`);
    }
    const stac = (await resp.json()) as { features?: StacItem[] };
    const items = (stac.features || []).filter(
      (it) =>
        it.assets?.dtm?.href &&
        (it.properties?.['proj:epsg'] === 3979 || it.properties?.['proj:epsg'] === undefined)
    );

    if (items.length === 0) {
      throw new Error('No NRCan HRDEM LiDAR coverage in this area');
    }

    // 2. Compute projected EPSG:3979 bounding box enclosing all 4 corners + edge midpoints
    const samplePts: Array<[number, number]> = [
      [bounds.north, bounds.west],
      [bounds.north, (bounds.west + bounds.east) / 2],
      [bounds.north, bounds.east],
      [(bounds.north + bounds.south) / 2, bounds.west],
      [(bounds.north + bounds.south) / 2, bounds.east],
      [bounds.south, bounds.west],
      [bounds.south, (bounds.west + bounds.east) / 2],
      [bounds.south, bounds.east],
    ];

    let projMinX = Number.POSITIVE_INFINITY;
    let projMaxX = Number.NEGATIVE_INFINITY;
    let projMinY = Number.POSITIVE_INFINITY;
    let projMaxY = Number.NEGATIVE_INFINITY;
    for (const [lat, lon] of samplePts) {
      const [px, py] = latLonToEpsg3979(lat, lon);
      if (px < projMinX) projMinX = px;
      if (px > projMaxX) projMaxX = px;
      if (py < projMinY) projMinY = py;
      if (py > projMaxY) projMaxY = py;
    }

    // Read COG window at slightly higher resolution so geographic resampling is razor sharp
    const readW = Math.min(512, Math.round(cols * 1.3));
    const readH = Math.min(512, Math.round(rows * 1.3));

    // Accumulate valid LiDAR samples across matching projects (newest/first takes precedence)
    const data = new Float32Array(cols * rows).fill(Number.NaN);
    let filledCount = 0;

    // Limit to at most 3 overlapping LiDAR projects for snappy browser response
    for (const item of items.slice(0, 3)) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (filledCount >= cols * rows * 0.995) break;

      const dtmHref = item.assets!.dtm!.href;
      const nodata = item.assets!.dtm!.nodata ?? -32767;

      try {
        const tiff = await fromUrl(dtmHref);
        const rasters = await tiff.readRasters({
          bbox: [projMinX, projMinY, projMaxX, projMaxY],
          width: readW,
          height: readH,
          resampleMethod: 'bilinear',
          fillValue: nodata,
          signal,
        });

        const raster = rasters[0] as Float32Array | Float64Array;
        if (!raster || raster.length !== readW * readH) continue;

        const spanX = projMaxX - projMinX;
        const spanY = projMaxY - projMinY;

        // Resample from EPSG:3979 window onto exact uniform (lat, lon) grid with bilinear interpolation
        for (let r = 0; r < rows; r++) {
          const v = rows > 1 ? r / (rows - 1) : 0;
          const lat = bounds.north - v * (bounds.north - bounds.south);
          const rowOff = r * cols;

          for (let c = 0; c < cols; c++) {
            const idx = rowOff + c;
            if (Number.isFinite(data[idx])) continue; // already filled by higher-priority LiDAR

            const u = cols > 1 ? c / (cols - 1) : 0;
            const lon = bounds.west + u * (bounds.east - bounds.west);
            const [px, py] = latLonToEpsg3979(lat, lon);

            const rx = ((px - projMinX) / spanX) * (readW - 1);
            const ry = ((projMaxY - py) / spanY) * (readH - 1);
            if (rx < 0 || rx > readW - 1 || ry < 0 || ry > readH - 1) continue;

            const x0 = Math.floor(rx);
            const y0 = Math.floor(ry);
            const x1 = Math.min(readW - 1, x0 + 1);
            const y1 = Math.min(readH - 1, y0 + 1);
            const fx = rx - x0;
            const fy = ry - y0;

            const h00 = raster[y0 * readW + x0];
            const h10 = raster[y0 * readW + x1];
            const h01 = raster[y1 * readW + x0];
            const h11 = raster[y1 * readW + x1];

            const isValid = (h: number) =>
              Number.isFinite(h) && Math.abs(h - nodata) > 1 && h > -500 && h < 9000;

            if (isValid(h00) && isValid(h10) && isValid(h01) && isValid(h11)) {
              const top = h00 + (h10 - h00) * fx;
              const bot = h01 + (h11 - h01) * fx;
              data[idx] = top + (bot - top) * fy;
              filledCount++;
            } else {
              // Nearest valid neighbor if right on the project boundary
              const candidates = [h00, h10, h01, h11].filter(isValid);
              if (candidates.length >= 2) {
                data[idx] = candidates.reduce((a, b) => a + b, 0) / candidates.length;
                filledCount++;
              }
            }
          }
        }
      } catch {
        // Ignore individual COG read error and continue to next project or fallback
      }
    }

    if (filledCount < cols * rows * 0.1) {
      throw new Error('Insufficient NRCan HRDEM LiDAR coverage in selected bounds');
    }

    let minElev = Number.POSITIVE_INFINITY;
    let maxElev = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (Number.isFinite(v)) {
        if (v < minElev) minElev = v;
        if (v > maxElev) maxElev = v;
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
    };
  }
}
