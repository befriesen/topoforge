import type { ElevationGrid, GeoBounds } from '../types';

/**
 * Modular elevation provider interface.
 *
 * The current prototype uses browser-side AWS Mapzen Terrarium DEM tiles.
 * To add a Python/Node backend serving custom GeoTIFF or LiDAR DEMs in the future,
 * implement this interface and register it in `elevationProviders`.
 */
export interface ElevationProvider {
  readonly id: string;
  readonly name: string;
  readonly attribution: string;
  fetchElevationGrid(
    bounds: GeoBounds,
    targetMaxSamples: number,
    signal?: AbortSignal
  ): Promise<ElevationGrid>;
}
