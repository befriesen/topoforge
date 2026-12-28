import { fromArrayBuffer } from 'geotiff';
import { boundsDimensionsMeters } from '../geo';
import type { ElevationGrid, GeoBounds } from '../types';
import type { ElevationProvider } from './ElevationProvider';

const USGS_3DEP_EXPORT_URL =
  'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';

/** Rough bounding box covering CONUS, Alaska, Hawaii, and US territories */
export function isInUsCoverage(bounds: GeoBounds): boolean {
  const cLat = (bounds.north + bounds.south) / 2;
  const cLon = (bounds.east + bounds.west) / 2;
  const inConus = cLat >= 24.0 && cLat <= 49.6 && cLon >= -125.5 && cLon <= -66.5;
  const inAlaska = cLat >= 51.0 && cLat <= 71.8 && cLon >= -179.5 && cLon <= -129.5;
  const inHawaii = cLat >= 18.5 && cLat <= 22.8 && cLon >= -161.0 && cLon <= -154.5;
  return inConus || inAlaska || inHawaii;
}

/**
 * Fetches high-resolution USGS 3DEP elevation data (1m LiDAR where available, 10m nationwide)
 * directly as a 32-bit float GeoTIFF with full browser CORS support.
 */
export class Usgs3depElevationProvider implements ElevationProvider {
  readonly id = 'usgs-3dep';
  readonly name = 'US 1m/10m LiDAR (USGS 3DEP)';
  readonly attribution = 'Elevation data © USGS 3D Elevation Program (3DEP)';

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

    const params = new URLSearchParams({
      bbox: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`,
      bboxSR: '4326',
      size: `${cols},${rows}`,
      imageSR: '4326',
      format: 'tiff',
      pixelType: 'F32',
      noData: '-99999',
      interpolation: 'RSP_BilinearInterpolation',
      f: 'image',
    });

    const resp = await fetch(`${USGS_3DEP_EXPORT_URL}?${params.toString()}`, {
      mode: 'cors',
      signal,
    });
    if (!resp.ok) {
      throw new Error(`USGS 3DEP request failed (${resp.status})`);
    }
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('tiff') && !contentType.includes('octet-stream')) {
      throw new Error(`USGS 3DEP returned unexpected content type: ${contentType}`);
    }

    const buf = await resp.arrayBuffer();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const tiff = await fromArrayBuffer(buf);
    const image = await tiff.getImage();
    const rasters = await image.readRasters({ interleave: false });
    const raw = rasters[0] as Float32Array | Float64Array | Int16Array;

    if (!raw || raw.length !== cols * rows) {
      throw new Error('USGS 3DEP raster dimensions mismatch');
    }

    const data = new Float32Array(cols * rows);
    let minElev = Number.POSITIVE_INFINITY;
    let maxElev = Number.NEGATIVE_INFINITY;
    let validCount = 0;

    for (let i = 0; i < data.length; i++) {
      const v = raw[i];
      if (!Number.isFinite(v) || v <= -10000 || v >= 10000) {
        data[i] = Number.NaN;
      } else {
        data[i] = v;
        validCount++;
        if (v < minElev) minElev = v;
        if (v > maxElev) maxElev = v;
      }
    }

    if (validCount < data.length * 0.25) {
      throw new Error('Insufficient USGS 3DEP coverage in selected area');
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
