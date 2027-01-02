import { computePrintDimsMm, getStockDimsMm } from '../defaults';
import { projectGeoToLocalUV } from '../geoRotation';
import type {
  DemHealStroke,
  ElevationGrid,
  GpxTrack,
  LabelVectorPolygon,
  MapMarker,
  ModelSettings,
  PreviewMarkerInlay,
  VectorLabelData,
} from '../types';
import { applyAutoDespike, applySpotHealStrokes } from './demRepair';
import { buildGpxRibbonMeshes, type RibbonSegmentMesh } from './gpxRibbon';
import {
  applyMarkerCutoutsToTerrain,
  buildEmbossedMarkerMeshes,
  type MarkerShellMesh,
} from './markersMesh';

export interface ProcessedPlaque {
  /** Terrain grid cutout: rows >= splitRow and cols in [splitColLeft, splitColRight] */
  splitRow: number;
  splitColLeft: number;
  splitColRight: number;
  /** Physical Y coordinate (mm from south edge) of the north seam */
  seamY: number;
  /** Physical X coordinates (mm from west edge) of the west & east seams */
  seamMinX: number;
  /** Physical X coordinates (mm from west edge) of the west & east seams */
  seamMaxX: number;
  /** Flat plaque surface height in mm (baseThickness + labelPlateHeight) */
  plaqueZ: number;
  /** Safe clamped engraving depth in mm */
  engraveDepthMm: number;
  /** Crisp non-overlapping vector glyph polygons centered around (0, 0) in mm */
  polygons: LabelVectorPolygon[];
}

export interface ProcessedTerrain {
  cols: number;
  rows: number;
  printWidthMm: number;
  printDepthMm: number;
  maxHeightMm: number;
  actualReliefMm: number;
  reliefCapped: boolean;
  maxPossibleExaggeration: number;
  recommendedExaggeration: number;
  effectiveExaggeration: number;
  sourceName: string;
  minElevM: number;
  maxElevM: number;
  reliefM: number;
  scaleDenominator: number;
  /** Final Z height in mm at each grid vertex (row-major, row 0 = north) */
  heightsMm: Float32Array;
  /** Normalized base terrain elevation [0..1] for topo coloring */
  elevNorm: Float32Array;
  /** 1 if vertex is flattened water, 0 otherwise */
  waterMask: Uint8Array;
  /** 0..1 intensity of embossed contour line */
  contourMask: Float32Array;
  /** Watertight 3D swept beveled ridge meshes for smoothed GPX tracks */
  ribbonMeshes: RibbonSegmentMesh[];
  /** Watertight 3D beveled solid shells for embossed map markers */
  markerMeshes: MarkerShellMesh[];
  /** Per-vertex mask for recessed map markers (0 = none, 1 = deboss/hole, 2 = brass ball socket) */
  markerMask: Uint8Array;
  /** Preview-only 3D inlays (brass balls & pegs) seated in carved sockets/holes */
  previewMarkerInlays: PreviewMarkerInlay[];
  /** Optional high-res bottom engraved label plaque stitched into the terrain */
  plaque: ProcessedPlaque | null;
  /** 0..1 intensity of integral raised perimeter frame */
  frameMask: Float32Array;
  /** Number of visible GPX tracks intersecting the selected bounds */
  gpxCoverageCount: number;
}

/**
 * Separable [1, 2, 1] / 4 Gaussian blur pass on a row-major Float32Array grid.
 */
function smoothGrid(src: Float32Array, cols: number, rows: number, passes: number): Float32Array {
  let current = new Float32Array(src);
  if (passes <= 0) return current;

  const temp = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        const cL = c > 0 ? c - 1 : 0;
        const cR = c < cols - 1 ? c + 1 : cols - 1;
        temp[rowOff + c] =
          (current[rowOff + cL] + 2 * current[rowOff + c] + current[rowOff + cR]) * 0.25;
      }
    }
    for (let r = 0; r < rows; r++) {
      const rU = r > 0 ? r - 1 : 0;
      const rD = r < rows - 1 ? r + 1 : rows - 1;
      const offU = rU * cols;
      const offM = r * cols;
      const offD = rD * cols;
      for (let c = 0; c < cols; c++) {
        current[offM + c] = (temp[offU + c] + 2 * temp[offM + c] + temp[offD + c]) * 0.25;
      }
    }
  }
  return current;
}

/** Bilinear sample from a row-major grid at normalized coordinates u (0..1 west->east), v (0..1 north->south) */
function sampleBilinear(
  data: Float32Array,
  cols: number,
  rows: number,
  u: number,
  v: number
): number {
  const cx = Math.max(0, Math.min(cols - 1.0001, u * (cols - 1)));
  const cy = Math.max(0, Math.min(rows - 1.0001, v * (rows - 1)));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const h00 = data[y0 * cols + x0];
  const h10 = data[y0 * cols + x1];
  const h01 = data[y1 * cols + x0];
  const h11 = data[y1 * cols + x1];
  const top = h00 + (h10 - h00) * fx;
  const bot = h01 + (h11 - h01) * fx;
  return top + (bot - top) * fy;
}

/**
 * Processes raw DEM elevation data for CNC wood milling:
 * - Supports adjustable square or rectangular stock dimensions (default 135x135mm) and strict max relief capping (15.5mm)
 * - Optional integral raised perimeter frame (remaps full map into the inner window cleanly)
 * - Smooth spline-swept 3D GPX raised ridge (zero heightfield stair-stepping)
 * - Optional sea-level flattening
 */
export function processTerrain(
  grid: ElevationGrid,
  tracks: GpxTrack[],
  settings: ModelSettings,
  labelData: VectorLabelData | null = null,
  healStrokes: DemHealStroke[] = [],
  markers: MapMarker[] = []
): ProcessedTerrain {
  const { cols, rows, bounds, widthMeters, heightMeters } = grid;
  const count = cols * rows;

  // Physical stock footprint (mm)
  const stockDims = getStockDimsMm(settings);
  const { printWidthMm, printDepthMm } = computePrintDimsMm(
    widthMeters,
    heightMeters,
    stockDims.widthMm,
    stockDims.depthMm
  );

  // Integral frame geometry
  const frameWidthMm = settings.frameEnabled
    ? Math.max(2, Math.min(settings.frameWidthMm, Math.min(printWidthMm, printDepthMm) * 0.25))
    : 0;
  const innerMinX = frameWidthMm;
  const innerMaxX = printWidthMm - frameWidthMm;
  const innerMinY = frameWidthMm;
  const innerMaxY = printDepthMm - frameWidthMm;
  const innerW = Math.max(10, innerMaxX - innerMinX);
  const innerD = Math.max(10, innerMaxY - innerMinY);

  const mmPerMeter = innerW / widthMeters;
  const scaleDenominator = Math.max(1, Math.round((widthMeters * 1000) / innerW));

  const dxMm = cols > 1 ? printWidthMm / (cols - 1) : printWidthMm;
  const dyMm = rows > 1 ? printDepthMm / (rows - 1) : printDepthMm;
  const cellSizeMm = Math.max(dxMm, dyMm);

  // 1. Optional DEM blemish repair (Auto-Despike + Spot Healing Brush) & DEM smoothing
  let repairedSource = grid.data;
  if (settings.autoDespike) {
    repairedSource = applyAutoDespike(repairedSource, cols, rows);
  }
  if (healStrokes.length > 0) {
    repairedSource = applySpotHealStrokes(
      repairedSource,
      cols,
      rows,
      bounds,
      settings.rotationDeg ?? 0,
      printWidthMm,
      printDepthMm,
      healStrokes
    );
  }
  const smoothedSource = smoothGrid(repairedSource, cols, rows, Math.round(settings.smoothingPasses));

  // 2. Resample DEM into inner window (if frame is enabled) so no map area is cropped by the border
  const elev = new Float32Array(count);
  const frameMask = new Float32Array(count);
  const frameBevelMm = Math.max(1.0, cellSizeMm * 1.4);

  if (settings.frameEnabled && frameWidthMm > 0) {
    for (let r = 0; r < rows; r++) {
      const py = printDepthMm - r * dyMm;
      const distOutY = Math.max(innerMinY - py, py - innerMaxY, 0);
      const vInner = Math.max(0, Math.min(1, (innerMaxY - py) / innerD));

      for (let c = 0; c < cols; c++) {
        const px = c * dxMm;
        const distOutX = Math.max(innerMinX - px, px - innerMaxX, 0);
        const distOut = Math.max(distOutX, distOutY);
        const idx = r * cols + c;

        const uInner = Math.max(0, Math.min(1, (px - innerMinX) / innerW));
        elev[idx] = sampleBilinear(smoothedSource, cols, rows, uInner, vInner);

        if (distOut > 0) {
          const t = Math.min(1, distOut / frameBevelMm);
          // Crisp chamfered transition into the flat raised frame rim
          frameMask[idx] = t * t * (3 - 2 * t);
        }
      }
    }
  } else {
    elev.set(smoothedSource);
  }

  // 3. Water / sea-level flattening (only inside inner terrain area)
  const waterMask = new Uint8Array(count);
  let minElevM = Number.POSITIVE_INFINITY;
  let maxElevM = Number.NEGATIVE_INFINITY;
  let waterCount = 0;

  for (let i = 0; i < count; i++) {
    let e = elev[i];
    if (settings.flattenWater && frameMask[i] < 0.05 && e <= settings.waterLevelM) {
      e = settings.waterLevelM;
      elev[i] = e;
      waterMask[i] = 1;
      waterCount++;
    }
    if (frameMask[i] < 0.5) {
      if (e < minElevM) minElevM = e;
      if (e > maxElevM) maxElevM = e;
    }
  }

  if (!Number.isFinite(minElevM)) {
    minElevM = grid.minElev;
    maxElevM = grid.maxElev;
  }

  const reliefM = Math.max(0, maxElevM - minElevM);
  const elevNorm = new Float32Array(count);
  const waterDrop = settings.flattenWater && waterCount > 0 ? Math.max(0, settings.waterDropMm) : 0;

  // 4. Compute exact max possible vertical exaggeration for maxReliefMm cap.
  //    Only reserve GPX ridge height where visible GPX tracks actually sit on the terrain,
  //    so valley/off-peak trails never prevent mountain peaks from using the full maxReliefMm.
  const maxReliefCap = Math.max(1, settings.maxReliefMm);
  const visibleTracks = tracks.filter((t) => t.visible);
  const hasRaisedGpx = visibleTracks.length > 0 && settings.gpxDepthMm > 0 && settings.gpxWidthMm > 0;
  const contourAllowance = settings.contourLines
    ? Math.min(settings.contourHeightMm, maxReliefCap * 0.15)
    : 0;
  const terrainBudgetMm = Math.max(0.5, maxReliefCap - contourAllowance - waterDrop);

  let maxGpxRelM = 0;
  if (hasRaisedGpx) {
    const rotDeg = settings.rotationDeg ?? 0;
    for (const track of visibleTracks) {
      for (const seg of track.segments) {
        for (const pt of seg) {
          const { u, v } = projectGeoToLocalUV(pt.lat, pt.lon, bounds, rotDeg);
          if (u < 0 || u > 1 || v < 0 || v > 1) continue;
          // Map inner-window UV to full grid UV (row 0 = north -> v = 1)
          const px = innerMinX + u * innerW;
          const py = innerMinY + v * innerD;
          const gridU = Math.max(0, Math.min(1, px / printWidthMm));
          const gridV = Math.max(0, Math.min(1, (printDepthMm - py) / printDepthMm));
          const eAtPt = sampleBilinear(elev, cols, rows, gridU, gridV);
          const relAtPt = Math.max(0, eAtPt - minElevM);
          if (relAtPt > maxGpxRelM) maxGpxRelM = relAtPt;
        }
      }
    }
  }

  const reliefAt1xMm = reliefM * mmPerMeter;
  const rawMaxTerrainExag = reliefAt1xMm > 1e-4 ? terrainBudgetMm / reliefAt1xMm : 100.0;
  let rawMaxExag = rawMaxTerrainExag;
  if (hasRaisedGpx && maxGpxRelM > 1e-4) {
    const gpxRidgeMm = Math.min(settings.gpxDepthMm, maxReliefCap * 0.5);
    const gpxBudgetMm = Math.max(0.5, terrainBudgetMm - gpxRidgeMm);
    const rawMaxGpxExag = gpxBudgetMm / (maxGpxRelM * mmPerMeter);
    if (rawMaxGpxExag < rawMaxExag) {
      rawMaxExag = rawMaxGpxExag;
    }
  }

  // Keep 3 decimal places so steep peaks can reach full maxReliefMm without losing tenths of a mm to rounding
  const maxPossibleExaggeration = Math.max(0.05, Math.round(rawMaxExag * 1000) / 1000);

  // Default vertical exaggeration: 1.5x unless that exceeds maxReliefMm, in which case use the maximum possible
  const recommendedExaggeration = Math.min(1.5, maxPossibleExaggeration);

  const effectiveExaggeration = Math.min(settings.verticalExaggeration, maxPossibleExaggeration);
  const reliefCapped = settings.verticalExaggeration >= maxPossibleExaggeration - 1e-4;

  const heightsMm = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const rel = Math.max(0, elev[i] - minElevM);
    elevNorm[i] = reliefM > 1e-4 ? Math.min(1, rel / reliefM) : 0;
    const terrainMm =
      rel * mmPerMeter * effectiveExaggeration + (waterMask[i] === 1 ? 0 : waterDrop);
    heightsMm[i] = settings.baseThicknessMm + terrainMm;
  }

  // 5. Optional raised topographic contour lines (inside inner window only)
  const contourMask = new Float32Array(count);
  if (settings.contourLines && settings.contourIntervalM > 0 && settings.contourHeightMm > 0) {
    const interval = settings.contourIntervalM;
    const contourHalfWidthMm = Math.max(0.4, cellSizeMm * 0.85);
    const minGrad = interval * 0.0015;

    for (let r = 0; r < rows; r++) {
      const rU = r > 0 ? r - 1 : 0;
      const rD = r < rows - 1 ? r + 1 : rows - 1;
      const spanY = (rD - rU) * dyMm || dyMm;

      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (waterMask[idx] === 1 || frameMask[idx] > 0.05) continue;

        const cL = c > 0 ? c - 1 : 0;
        const cR = c < cols - 1 ? c + 1 : cols - 1;
        const spanX = (cR - cL) * dxMm || dxMm;

        const dEdx = (elev[r * cols + cR] - elev[r * cols + cL]) / spanX;
        const dEdy = (elev[rD * cols + c] - elev[rU * cols + c]) / spanY;
        const gradMag = Math.hypot(dEdx, dEdy);
        if (gradMag < minGrad) continue;

        const e = elev[idx];
        const nearest = Math.round(e / interval) * interval;
        const distMm = Math.abs(e - nearest) / gradMag;

        if (distMm < contourHalfWidthMm) {
          const u = 1 - distMm / contourHalfWidthMm;
          const factor = u * u * (3 - 2 * u);
          contourMask[idx] = factor;
          heightsMm[idx] += factor * settings.contourHeightMm;
        }
      }
    }
  }

  // 6. Optional bottom label plaque (centered, sized to text width + margin, 3-sided 1.8mm bevel)
  const maxAllowedZ = settings.baseThicknessMm + maxReliefCap;
  let plaque: ProcessedPlaque | null = null;
  if (settings.labelEnabled && labelData && labelData.plaqueDepthMm > 0) {
    const splitRow = Math.min(
      rows - 3,
      Math.max(2, Math.floor((printDepthMm - labelData.plaqueDepthMm) / dyMm))
    );
    const seamY = printDepthMm - splitRow * dyMm;

    const targetW = Math.min(printWidthMm, Math.max(20, labelData.plaqueWidthMm || printWidthMm));
    let splitColLeft = 0;
    let splitColRight = cols - 1;
    if (targetW < printWidthMm - dxMm * 4) {
      const minX = (printWidthMm - targetW) * 0.5;
      const maxX = (printWidthMm + targetW) * 0.5;
      splitColLeft = Math.max(2, Math.min(cols - 4, Math.floor(minX / dxMm)));
      splitColRight = Math.min(cols - 3, Math.max(splitColLeft + 2, Math.ceil(maxX / dxMm)));
    }
    const seamMinX = splitColLeft * dxMm;
    const seamMaxX = splitColRight * dxMm;

    const plaqueZ = Math.min(
      maxAllowedZ,
      Math.max(
        Math.min(settings.baseThicknessMm, 2.0),
        settings.baseThicknessMm + Math.max(0.5, Math.min(maxReliefCap, settings.labelPlateHeightMm))
      )
    );
    const safeEngraveDepth = Math.min(
      Math.max(0.2, settings.labelEngraveDepthMm),
      Math.max(0.2, plaqueZ - 1.5)
    );

    const bevelMm = 1.8;
    for (let r = 0; r < rows; r++) {
      const py = printDepthMm - r * dyMm;
      const dyOut = Math.max(0, py - seamY);
      if (dyOut > bevelMm) continue;
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        const px = c * dxMm;
        const dxOut = Math.max(seamMinX - px, px - seamMaxX, 0);
        if (dxOut > bevelMm) continue;
        const distOut = Math.hypot(dxOut, dyOut);
        if (distOut <= bevelMm) {
          const t = Math.max(0, Math.min(1, 1 - distOut / bevelMm));
          const blend = t * t * (3 - 2 * t);
          const idx = rowOff + c;
          heightsMm[idx] = heightsMm[idx] * (1 - blend) + plaqueZ * blend;
        }
      }
    }

    // Guarantee exact constant Z on all 3 seam edges
    const seamRowOff = splitRow * cols;
    for (let c = splitColLeft; c <= splitColRight; c++) {
      heightsMm[seamRowOff + c] = plaqueZ;
    }
    for (let r = splitRow; r < rows; r++) {
      heightsMm[r * cols + splitColLeft] = plaqueZ;
      heightsMm[r * cols + splitColRight] = plaqueZ;
    }

    plaque = {
      splitRow,
      splitColLeft,
      splitColRight,
      seamY,
      seamMinX,
      seamMaxX,
      plaqueZ,
      engraveDepthMm: safeEngraveDepth,
      polygons: labelData.polygons,
    };
  }

  // 7. Smooth spline-swept 3D GPX raised ridge meshes (zero grid stair-stepping)
  const ribbonResult =
    visibleTracks.length > 0 && settings.gpxDepthMm > 0 && settings.gpxWidthMm > 0
      ? buildGpxRibbonMeshes({
          tracks,
          bounds,
          rotationDeg: settings.rotationDeg ?? 0,
          cols,
          rows,
          printWidthMm,
          printDepthMm,
          innerMinX,
          innerMaxX,
          innerMinY,
          innerMaxY,
          plaqueMinY: plaque && plaque.splitColLeft === 0 && plaque.splitColRight === cols - 1 ? plaque.seamY + 1.8 : 0,
          heightsMm,
          elevNorm,
          ridgeWidthMm: settings.gpxWidthMm,
          ridgeHeightMm: settings.gpxDepthMm,
          smoothing: settings.gpxSmoothing ?? 1,
          maxAllowedZ,
          grooveEnabled: Boolean(settings.gpxGrooveEnabled),
          grooveWidthMm: settings.gpxGrooveWidthMm ?? 1.0,
          grooveDepthMm: settings.gpxGrooveDepthMm ?? 0.5,
          grooveLipMm: settings.gpxGrooveLipMm ?? 0.6,
          markers,
        })
      : { segments: [], gpxCoverageCount: 0, totalVertices: 0, totalTriangles: 0 };

  // 8. Apply integral raised frame rim (clamped to <= baseThickness + maxReliefCap)
  if (settings.frameEnabled && frameWidthMm > 0) {
    const frameTargetZ =
      settings.baseThicknessMm + Math.min(maxReliefCap, Math.max(1, settings.frameHeightMm));
    for (let i = 0; i < count; i++) {
      const fm = frameMask[i];
      if (fm > 0) {
        heightsMm[i] = heightsMm[i] * (1 - fm) + frameTargetZ * fm;
      }
    }
  }

  // 9. Apply map markers (deboss shapes, 3mm brass ball hemisphere sockets, peg holes + 3D embossed shells)
  const markerParams = {
    markers,
    bounds,
    rotationDeg: settings.rotationDeg ?? 0,
    cols,
    rows,
    printWidthMm,
    printDepthMm,
    innerMinX,
    innerMaxX,
    innerMinY,
    innerMaxY,
    heightsMm,
    elevNorm,
    frameMask,
    maxAllowedZ,
  };
  const { markerMask, previewInlays: previewMarkerInlays } = applyMarkerCutoutsToTerrain(markerParams);
  const markerMeshes = buildEmbossedMarkerMeshes(markerParams);

  // Final height & relief stats (including raised GPX ribbon peaks, embossed markers, and plaque)
  let maxHeightMm = settings.baseThicknessMm;
  let maxTerrainOnlyMm = settings.baseThicknessMm;
  for (let i = 0; i < count; i++) {
    if (heightsMm[i] > maxAllowedZ) {
      heightsMm[i] = maxAllowedZ;
    }
    if (heightsMm[i] > maxHeightMm) maxHeightMm = heightsMm[i];
    if (frameMask[i] < 0.5 && heightsMm[i] > maxTerrainOnlyMm) {
      maxTerrainOnlyMm = heightsMm[i];
    }
  }
  if (plaque && plaque.plaqueZ > maxHeightMm) {
    maxHeightMm = plaque.plaqueZ;
  }
  for (const seg of ribbonResult.segments) {
    for (let i = 2; i < seg.positions.length; i += 3) {
      const z = seg.positions[i];
      if (z > maxHeightMm) maxHeightMm = z;
      if (z > maxTerrainOnlyMm) maxTerrainOnlyMm = z;
    }
  }
  for (const shell of markerMeshes) {
    for (let i = 2; i < shell.positions.length; i += 3) {
      const z = shell.positions[i];
      if (z > maxHeightMm) maxHeightMm = z;
      if (z > maxTerrainOnlyMm) maxTerrainOnlyMm = z;
    }
  }

  const actualReliefMm = Math.max(0, maxTerrainOnlyMm - settings.baseThicknessMm);

  return {
    cols,
    rows,
    printWidthMm,
    printDepthMm,
    maxHeightMm,
    actualReliefMm,
    reliefCapped,
    maxPossibleExaggeration,
    recommendedExaggeration,
    effectiveExaggeration,
    sourceName: grid.sourceName,
    minElevM,
    maxElevM,
    reliefM,
    scaleDenominator,
    heightsMm,
    elevNorm,
    waterMask,
    contourMask,
    ribbonMeshes: ribbonResult.segments,
    markerMeshes,
    markerMask,
    previewMarkerInlays,
    plaque,
    frameMask,
    gpxCoverageCount: ribbonResult.gpxCoverageCount,
  };
}
