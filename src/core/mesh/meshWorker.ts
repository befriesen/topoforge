import type {
  DemHealStroke,
  ElevationGrid,
  GpxTrack,
  MapMarker,
  ModelSettings,
  PreviewMaterialMode,
  VectorLabelData,
} from '../types';
import { buildSolidMeshRaw } from './buildSolidMesh';
import { processTerrain } from './terrainProcessor';

export interface MeshWorkerRequest {
  requestId: number;
  grid: ElevationGrid;
  tracks: GpxTrack[];
  settings: ModelSettings;
  materialMode: PreviewMaterialMode;
  includeStlBuffers: boolean;
  labelData?: VectorLabelData | null;
  healStrokes?: DemHealStroke[];
  markers?: MapMarker[];
}

self.onmessage = (event: MessageEvent<MeshWorkerRequest>) => {
  const {
    requestId,
    grid,
    tracks,
    settings,
    materialMode,
    includeStlBuffers,
    labelData,
    healStrokes,
    markers,
  } = event.data;
  try {
    const processed = processTerrain(
      grid,
      tracks,
      settings,
      labelData ?? null,
      healStrokes ?? [],
      markers ?? []
    );
    const raw = buildSolidMeshRaw(processed, tracks, materialMode);

    // Never send STL geometry buffers back when running in customer mode
    const stlPositions = includeStlBuffers ? raw.stlPositions : new Float32Array(0);
    const stlIndices = includeStlBuffers ? raw.stlIndices : new Uint32Array(0);

    const transferList: Transferable[] = [
      raw.previewPositions.buffer,
      raw.previewNormals.buffer,
      raw.previewColors.buffer,
    ];
    if (includeStlBuffers) {
      transferList.push(stlPositions.buffer, stlIndices.buffer);
    }

    (self as unknown as Worker).postMessage(
      {
        requestId,
        ok: true,
        payload: {
          stlPositions,
          stlIndices,
          previewPositions: raw.previewPositions,
          previewNormals: raw.previewNormals,
          previewColors: raw.previewColors,
          stats: raw.stats,
        },
      },
      transferList
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      requestId,
      ok: false,
      error: (err as Error).message || 'Mesh worker failed',
    });
  }
};
