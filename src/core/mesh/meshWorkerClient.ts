import type {
  DemHealStroke,
  ElevationGrid,
  GpxTrack,
  MapMarker,
  ModelSettings,
  PreviewMaterialMode,
  VectorLabelData,
} from '../types';
import { hydrateSolidModel, type SolidMeshRawData, type SolidTerrainModel } from './buildSolidMesh';

let workerInstance: Worker | null = null;
let seq = 0;

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./meshWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return workerInstance;
}

/**
 * Runs terrain processing + solid mesh generation in a dedicated Web Worker
 * so the main UI & 3D OrbitControls stay 60fps even at Full-Res (350×350) or Production (400×400).
 */
export function buildTerrainInWorker(
  grid: ElevationGrid,
  tracks: GpxTrack[],
  settings: ModelSettings,
  materialMode: PreviewMaterialMode,
  includeStlBuffers: boolean,
  labelData: VectorLabelData | null = null,
  healStrokes: DemHealStroke[] = [],
  markers: MapMarker[] = []
): Promise<SolidTerrainModel> {
  const requestId = ++seq;
  const worker = getWorker();

  return new Promise((resolve, reject) => {
    const onMessage = (e: MessageEvent<{ requestId: number; ok: boolean; payload?: SolidMeshRawData; error?: string }>) => {
      if (e.data.requestId !== requestId) return;
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (e.data.ok && e.data.payload) {
        resolve(hydrateSolidModel(e.data.payload));
      } else {
        reject(new Error(e.data.error || 'Failed to build mesh'));
      }
    };

    const onError = (err: ErrorEvent) => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      reject(new Error(err.message || 'Mesh worker crashed'));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({
      requestId,
      grid,
      tracks,
      settings,
      materialMode,
      includeStlBuffers,
      labelData,
      healStrokes,
      markers,
    });
  });
}
