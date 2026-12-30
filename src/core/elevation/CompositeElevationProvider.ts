import type { ElevationGrid, ElevationSourcePreference, GeoBounds } from '../types';
import { getRotatedBoundingBox, resampleRotatedGrid } from '../geoRotation';
import type { ElevationProvider } from './ElevationProvider';
import { isInCanadaCoverage, NrcanHrdemElevationProvider } from './NrcanHrdemElevationProvider';
import { TerrariumElevationProvider } from './TerrariumElevationProvider';
import { isInUsCoverage, Usgs3depElevationProvider } from './Usgs3depElevationProvider';

/**
 * Smart multi-source elevation provider:
 * - Automatically fetches 1m LiDAR in Canada (NRCan HRDEM) and the US (USGS 3DEP)
 * - Seamlessly gap-fills any partial LiDAR project boundaries using AWS Terrarium DEM
 *   with automatic vertical datum alignment so there are zero edge seams
 * - Falls back cleanly to AWS Terrarium globally or when LiDAR is unavailable
 */
export class CompositeElevationProvider implements ElevationProvider {
  readonly id = 'composite-lidar';
  readonly name = 'Auto (Canada/US 1m LiDAR + Global Fallback)';
  readonly attribution = 'Elevation © NRCan HRDEM / USGS 3DEP / Mapzen AWS';

  private nrcan = new NrcanHrdemElevationProvider();
  private usgs = new Usgs3depElevationProvider();
  private terrarium = new TerrariumElevationProvider();

  /** Blend any NaN gaps in a LiDAR grid using a matching baseline grid, aligning vertical datum offset */
  private fillGapsWithBaseline(primary: ElevationGrid, baseline: ElevationGrid): ElevationGrid {
    const count = primary.data.length;
    let missingCount = 0;
    for (let i = 0; i < count; i++) {
      if (!Number.isFinite(primary.data[i])) missingCount++;
    }
    if (missingCount === 0) return primary;

    // Estimate median/mean vertical datum offset (CGVD2013/NAVD88 vs EGM96) on overlapping pixels
    let diffSum = 0;
    let overlapCount = 0;
    const step = Math.max(1, Math.floor(count / 2000));
    for (let i = 0; i < count; i += step) {
      if (Number.isFinite(primary.data[i]) && Number.isFinite(baseline.data[i])) {
        diffSum += primary.data[i] - baseline.data[i];
        overlapCount++;
      }
    }
    const datumOffset = overlapCount > 10 ? diffSum / overlapCount : 0;

    const merged = new Float32Array(primary.data);
    let minElev = Number.POSITIVE_INFINITY;
    let maxElev = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < count; i++) {
      let v = merged[i];
      if (!Number.isFinite(v)) {
        v = baseline.data[i] + datumOffset;
        merged[i] = v;
      }
      if (v < minElev) minElev = v;
      if (v > maxElev) maxElev = v;
    }

    const lidarPct = Math.round(((count - missingCount) / count) * 100);
    return {
      ...primary,
      data: merged,
      minElev,
      maxElev,
      sourceName: lidarPct < 98 ? `${primary.sourceName} (${lidarPct}% + 30m fill)` : primary.sourceName,
    };
  }

  private async fillIfNeeded(
    primary: ElevationGrid,
    bounds: GeoBounds,
    targetMaxSamples: number,
    signal?: AbortSignal
  ): Promise<ElevationGrid> {
    let hasGaps = false;
    for (let i = 0; i < primary.data.length; i++) {
      if (!Number.isFinite(primary.data[i])) {
        hasGaps = true;
        break;
      }
    }
    if (!hasGaps) return primary;
    const baseGrid = await this.terrarium.fetchElevationGrid(bounds, targetMaxSamples, signal);
    return this.fillGapsWithBaseline(primary, baseGrid);
  }

  private async fetchAxisAligned(
    bounds: GeoBounds,
    targetMaxSamples: number,
    signal?: AbortSignal,
    preference: ElevationSourcePreference = 'auto'
  ): Promise<ElevationGrid> {
    if (preference === 'terrarium') {
      return this.terrarium.fetchElevationGrid(bounds, targetMaxSamples, signal);
    }

    if (preference === 'nrcan') {
      const lidarGrid = await this.nrcan.fetchElevationGrid(bounds, targetMaxSamples, signal);
      return this.fillIfNeeded(lidarGrid, bounds, targetMaxSamples, signal);
    }

    if (preference === 'usgs') {
      const usgsGrid = await this.usgs.fetchElevationGrid(bounds, targetMaxSamples, signal);
      return this.fillIfNeeded(usgsGrid, bounds, targetMaxSamples, signal);
    }

    // 'auto': Try Canada 1m LiDAR (NRCan HRDEM) first if inside Canada
    if (isInCanadaCoverage(bounds)) {
      try {
        const lidarGrid = await this.nrcan.fetchElevationGrid(bounds, targetMaxSamples, signal);
        return await this.fillIfNeeded(lidarGrid, bounds, targetMaxSamples, signal);
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
      }
    }

    // Try US 1m/10m LiDAR (USGS 3DEP) if inside US
    if (isInUsCoverage(bounds)) {
      try {
        const usgsGrid = await this.usgs.fetchElevationGrid(bounds, targetMaxSamples, signal);
        return await this.fillIfNeeded(usgsGrid, bounds, targetMaxSamples, signal);
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
      }
    }

    // Global ~30m fallback
    return this.terrarium.fetchElevationGrid(bounds, targetMaxSamples, signal);
  }

  async fetchElevationGrid(
    bounds: GeoBounds,
    targetMaxSamples: number,
    signal?: AbortSignal,
    preference: ElevationSourcePreference = 'auto',
    rotationDeg = 0
  ): Promise<ElevationGrid> {
    if (!rotationDeg || Math.abs(rotationDeg) < 0.01) {
      return this.fetchAxisAligned(bounds, targetMaxSamples, signal, preference);
    }

    const aabb = getRotatedBoundingBox(bounds, rotationDeg);
    const oversampled = Math.min(520, Math.ceil(targetMaxSamples * 1.25));
    const aabbGrid = await this.fetchAxisAligned(aabb, oversampled, signal, preference);
    return resampleRotatedGrid(aabbGrid, bounds, rotationDeg, targetMaxSamples);
  }
}

export const compositeElevationProvider = new CompositeElevationProvider();
