import * as THREE from 'three';
import type { GpxTrack, MeshStats, PreviewMaterialMode, WoodSpeciesId } from '../types';
import type { ProcessedTerrain } from './terrainProcessor';

export interface SolidTerrainModel {
  /** Strictly watertight indexed Z-up solid mesh in millimeters (ready for binary STL export) */
  stlPositions: Float32Array;
  stlIndices: Uint32Array;
  /** Three.js preview geometry (non-indexed with crisp side-wall normals & wood/topo vertex colors) */
  previewGeometry: THREE.BufferGeometry;
  stats: MeshStats;
}

interface WoodPalette {
  label: string;
  light: [number, number, number];
  dark: [number, number, number];
  wallTint: number;
  grooveDarken: number;
  ridgeLift: number;
}

export const WOOD_PALETTES: Record<WoodSpeciesId, WoodPalette> = {
  walnut: {
    label: 'Black Walnut',
    light: [0.43, 0.30, 0.21],
    dark: [0.27, 0.18, 0.12],
    wallTint: 0.86,
    grooveDarken: 0.52,
    ridgeLift: 1.28,
  },
  maple: {
    label: 'Hard Maple',
    light: [0.87, 0.77, 0.62],
    dark: [0.76, 0.64, 0.48],
    wallTint: 0.90,
    grooveDarken: 0.68,
    ridgeLift: 0.78,
  },
  cherry: {
    label: 'American Cherry',
    light: [0.68, 0.41, 0.27],
    dark: [0.51, 0.28, 0.17],
    wallTint: 0.88,
    grooveDarken: 0.58,
    ridgeLift: 1.18,
  },
  oak: {
    label: 'White Oak',
    light: [0.76, 0.64, 0.47],
    dark: [0.61, 0.49, 0.34],
    wallTint: 0.88,
    grooveDarken: 0.62,
    ridgeLift: 0.82,
  },
};

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

/**
 * Subtle 3D procedural hardwood grain function in stock millimeter space (x, y, z).
 * Because it depends on Z elevation as well as X/Y, carving down through a solid block
 * naturally reveals organic growth-ring contours across mountain slopes.
 */
function sampleWoodGrain(
  xMm: number,
  yMm: number,
  zMm: number,
  palette: WoodPalette
): [number, number, number] {
  // Slight organic wave along the grain direction (X)
  const warp =
    Math.sin(xMm * 0.045 + yMm * 0.012) * 2.2 +
    Math.sin(xMm * 0.11 - yMm * 0.03) * 0.85;
  // Concentric growth rings compressed slightly along Z (slab thickness)
  const ringCoord = (yMm * 0.34 + warp) * 0.85 + zMm * 1.15;
  const ringWave = Math.sin(ringCoord * 1.65) * 0.5 + 0.5;
  // Fine longitudinal wood fiber streaks
  const fiber = Math.sin(yMm * 2.4 + Math.sin(xMm * 0.08) * 3.0) * 0.5 + 0.5;
  const t = Math.pow(ringWave, 1.55) * 0.78 + fiber * 0.22;

  return [
    palette.dark[0] + (palette.light[0] - palette.dark[0]) * t,
    palette.dark[1] + (palette.light[1] - palette.dark[1]) * t,
    palette.dark[2] + (palette.light[2] - palette.dark[2]) * t,
  ];
}

/** Smooth hypsometric topographic color ramp */
function sampleTopoColor(t: number): [number, number, number] {
  const stops: Array<[number, number, number, number]> = [
    [0.0, 0.34, 0.50, 0.36],
    [0.25, 0.56, 0.65, 0.44],
    [0.5, 0.77, 0.73, 0.56],
    [0.74, 0.64, 0.58, 0.53],
    [0.9, 0.84, 0.85, 0.87],
    [1.0, 0.96, 0.97, 0.98],
  ];
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (clamped <= b[0]) {
      const f = (clamped - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
    }
  }
  return [0.96, 0.97, 0.98];
}

/**
 * Builds a mathematically watertight, closed manifold Z-up solid mesh
 * (top heightfield + 4 perimeter skirt walls + T-junction-free bottom fan)
 * alongside a Three.js BufferGeometry for real-time carved wood or topo preview.
 */
export function buildSolidTerrainModel(
  terrain: ProcessedTerrain,
  tracks: GpxTrack[],
  materialMode: PreviewMaterialMode
): SolidTerrainModel {
  const { cols, rows, printWidthMm, printDepthMm, heightsMm } = terrain;
  const dx = cols > 1 ? printWidthMm / (cols - 1) : printWidthMm;
  const dy = rows > 1 ? printDepthMm / (rows - 1) : printDepthMm;

  // Ordered CCW perimeter index list (viewed from +Z looking down)
  const perimeterTopIndices: number[] = [];
  for (let c = cols - 1; c >= 1; c--) perimeterTopIndices.push(c);
  for (let r = 0; r < rows - 1; r++) perimeterTopIndices.push(r * cols);
  for (let c = 0; c < cols - 1; c++) perimeterTopIndices.push((rows - 1) * cols + c);
  for (let r = rows - 1; r >= 1; r--) perimeterTopIndices.push(r * cols + (cols - 1));

  const P = perimeterTopIndices.length;
  const topVertexCount = rows * cols;
  const totalVertices = topVertexCount + P + 1;
  const bottomCenterIndex = topVertexCount + P;

  const topTriCount = 2 * (rows - 1) * (cols - 1);
  const wallTriCount = 2 * P;
  const bottomTriCount = P;
  const totalTriangles = topTriCount + wallTriCount + bottomTriCount;

  const stlPositions = new Float32Array(totalVertices * 3);
  const stlIndices = new Uint32Array(totalTriangles * 3);

  for (let r = 0; r < rows; r++) {
    const y = printDepthMm - r * dy;
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      const vIdx = rowOff + c;
      const pOff = vIdx * 3;
      stlPositions[pOff] = c * dx;
      stlPositions[pOff + 1] = y;
      stlPositions[pOff + 2] = heightsMm[vIdx];
    }
  }

  for (let k = 0; k < P; k++) {
    const tIdx = perimeterTopIndices[k];
    const bIdx = topVertexCount + k;
    stlPositions[bIdx * 3] = stlPositions[tIdx * 3];
    stlPositions[bIdx * 3 + 1] = stlPositions[tIdx * 3 + 1];
    stlPositions[bIdx * 3 + 2] = 0;
  }

  stlPositions[bottomCenterIndex * 3] = printWidthMm * 0.5;
  stlPositions[bottomCenterIndex * 3 + 1] = printDepthMm * 0.5;
  stlPositions[bottomCenterIndex * 3 + 2] = 0;

  let triCursor = 0;

  // 1. Top terrain surface (+Z)
  for (let r = 0; r < rows - 1; r++) {
    const rowTop = r * cols;
    const rowBot = (r + 1) * cols;
    for (let c = 0; c < cols - 1; c++) {
      const tl = rowTop + c;
      const tr = rowTop + c + 1;
      const bl = rowBot + c;
      const br = rowBot + c + 1;

      stlIndices[triCursor++] = bl;
      stlIndices[triCursor++] = br;
      stlIndices[triCursor++] = tr;

      stlIndices[triCursor++] = bl;
      stlIndices[triCursor++] = tr;
      stlIndices[triCursor++] = tl;
    }
  }

  // 2. Perimeter side walls (outward normals)
  for (let k = 0; k < P; k++) {
    const kNext = (k + 1) % P;
    const t0 = perimeterTopIndices[k];
    const t1 = perimeterTopIndices[kNext];
    const b0 = topVertexCount + k;
    const b1 = topVertexCount + kNext;

    stlIndices[triCursor++] = t1;
    stlIndices[triCursor++] = t0;
    stlIndices[triCursor++] = b0;

    stlIndices[triCursor++] = t1;
    stlIndices[triCursor++] = b0;
    stlIndices[triCursor++] = b1;
  }

  // 3. Bottom flat plate fan (-Z, zero T-junctions)
  for (let k = 0; k < P; k++) {
    const kNext = (k + 1) % P;
    const b0 = topVertexCount + k;
    const b1 = topVertexCount + kNext;

    stlIndices[triCursor++] = bottomCenterIndex;
    stlIndices[triCursor++] = b1;
    stlIndices[triCursor++] = b0;
  }

  const previewGeometry = buildPreviewGeometry(
    terrain,
    tracks,
    materialMode,
    stlPositions,
    stlIndices,
    topTriCount
  );

  const stlByteSize = 84 + totalTriangles * 50;

  const stats: MeshStats = {
    printWidthMm,
    printDepthMm,
    printHeightMm: terrain.maxHeightMm,
    actualReliefMm: terrain.actualReliefMm,
    reliefCapped: terrain.reliefCapped,
    maxPossibleExaggeration: terrain.maxPossibleExaggeration,
    effectiveExaggeration: terrain.effectiveExaggeration,
    sourceName: terrain.sourceName,
    minElevM: terrain.minElevM,
    maxElevM: terrain.maxElevM,
    reliefM: terrain.reliefM,
    scaleDenominator: terrain.scaleDenominator,
    triangleCount: totalTriangles,
    vertexCount: totalVertices,
    stlByteSize,
    gridCols: cols,
    gridRows: rows,
    gpxCoverageCount: terrain.gpxCoverageCount,
  };

  return {
    stlPositions,
    stlIndices,
    previewGeometry,
    stats,
  };
}

function buildPreviewGeometry(
  terrain: ProcessedTerrain,
  tracks: GpxTrack[],
  materialMode: PreviewMaterialMode,
  stlPositions: Float32Array,
  stlIndices: Uint32Array,
  topTriCount: number
): THREE.BufferGeometry {
  const {
    cols,
    rows,
    printWidthMm,
    printDepthMm,
    elevNorm,
    waterMask,
    contourMask,
    gpxMask,
    gpxStyle,
    gpxTrackIdx,
    frameMask,
  } = terrain;
  const halfW = printWidthMm * 0.5;
  const halfD = printDepthMm * 0.5;

  const isWood = materialMode !== 'topo' && materialMode !== 'neutral';
  const woodPalette = isWood ? WOOD_PALETTES[materialMode] : null;
  const isNeutral = materialMode === 'neutral';

  // Smooth normals for top surface
  const topCount = rows * cols;
  const topNormals = new Float32Array(topCount * 3);
  for (let t = 0; t < topTriCount; t++) {
    const i0 = stlIndices[t * 3];
    const i1 = stlIndices[t * 3 + 1];
    const i2 = stlIndices[t * 3 + 2];

    const ax = stlPositions[i0 * 3];
    const ay = stlPositions[i0 * 3 + 1];
    const az = stlPositions[i0 * 3 + 2];
    const bx = stlPositions[i1 * 3];
    const by = stlPositions[i1 * 3 + 1];
    const bz = stlPositions[i1 * 3 + 2];
    const cx = stlPositions[i2 * 3];
    const cy = stlPositions[i2 * 3 + 1];
    const cz = stlPositions[i2 * 3 + 2];

    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    topNormals[i0 * 3] += nx;
    topNormals[i0 * 3 + 1] += ny;
    topNormals[i0 * 3 + 2] += nz;
    topNormals[i1 * 3] += nx;
    topNormals[i1 * 3 + 1] += ny;
    topNormals[i1 * 3 + 2] += nz;
    topNormals[i2 * 3] += nx;
    topNormals[i2 * 3 + 1] += ny;
    topNormals[i2 * 3 + 2] += nz;
  }

  for (let i = 0; i < topCount; i++) {
    const o = i * 3;
    const len = Math.hypot(topNormals[o], topNormals[o + 1], topNormals[o + 2]) || 1;
    topNormals[o] /= len;
    topNormals[o + 1] /= len;
    topNormals[o + 2] /= len;
  }

  const trackRgb = tracks.map((t) => parseHexRgb(t.color));
  const topColors = new Float32Array(topCount * 3);

  for (let i = 0; i < topCount; i++) {
    const px = stlPositions[i * 3];
    const py = stlPositions[i * 3 + 1];
    const pz = stlPositions[i * 3 + 2];

    let r: number;
    let g: number;
    let b: number;

    if (woodPalette) {
      [r, g, b] = sampleWoodGrain(px, py, pz, woodPalette);
      if (waterMask[i] === 1) {
        r *= 0.88;
        g *= 0.88;
        b *= 0.88;
      }
      if (frameMask[i] > 0.5) {
        r = Math.min(1, r * 1.04);
        g = Math.min(1, g * 1.04);
        b = Math.min(1, b * 1.04);
      }
    } else if (isNeutral) {
      // Grain-free architectural neutral matte stone so contours, ridges, and grooves stand out crisply
      if (frameMask[i] > 0.5) {
        r = 0.80;
        g = 0.79;
        b = 0.77;
      } else if (waterMask[i] === 1) {
        r = 0.75;
        g = 0.77;
        b = 0.79;
      } else {
        const shade = 0.79 + elevNorm[i] * 0.14;
        r = shade;
        g = shade * 0.995;
        b = shade * 0.98;
      }
    } else {
      if (frameMask[i] > 0.5) {
        r = 0.30;
        g = 0.32;
        b = 0.35;
      } else if (waterMask[i] === 1) {
        r = 0.25;
        g = 0.51;
        b = 0.67;
      } else {
        [r, g, b] = sampleTopoColor(elevNorm[i]);
      }
    }

    // Subtle contour shading
    const cm = contourMask[i];
    if (cm > 0.05) {
      const dark = 1 - cm * (isNeutral ? 0.22 : 0.14);
      r *= dark;
      g *= dark;
      b *= dark;
    }

    // Visual emphasis on GPX track
    const gm = gpxMask[i];
    if (gm > 0.04) {
      if (woodPalette) {
        if (gpxStyle === 'v-groove') {
          const mult = 1 - gm * (1 - woodPalette.grooveDarken);
          r *= mult;
          g *= mult;
          b *= mult;
        } else {
          const mix = Math.min(0.65, gm * 0.65);
          const mult = woodPalette.ridgeLift;
          r = Math.min(1, r * (1 - mix) + r * mult * mix);
          g = Math.min(1, g * (1 - mix) + g * mult * mix);
          b = Math.min(1, b * (1 - mix) + b * mult * mix);
        }
      } else if (isNeutral) {
        const tIdx = gpxTrackIdx[i];
        const [tr, tg, tb] = tIdx >= 0 && trackRgb[tIdx] ? trackRgb[tIdx] : [0.78, 0.35, 0.2];
        const mix = gpxStyle === 'v-groove' ? Math.min(0.85, gm * 0.95) : Math.min(0.9, gm * 1.0);
        r = r * (1 - mix) + tr * mix;
        g = g * (1 - mix) + tg * mix;
        b = b * (1 - mix) + tb * mix;
      } else {
        const tIdx = gpxTrackIdx[i];
        const [tr, tg, tb] = tIdx >= 0 && trackRgb[tIdx] ? trackRgb[tIdx] : [0.78, 0.35, 0.2];
        const mix = Math.min(1, gm * 1.15);
        r = r * (1 - mix) + tr * mix;
        g = g * (1 - mix) + tg * mix;
        b = b * (1 - mix) + tb * mix;
      }
    }

    topColors[i * 3] = r;
    topColors[i * 3 + 1] = g;
    topColors[i * 3 + 2] = b;
  }

  const totalTriCount = stlIndices.length / 3;
  const posOut = new Float32Array(totalTriCount * 9);
  const normOut = new Float32Array(totalTriCount * 9);
  const colOut = new Float32Array(totalTriCount * 9);

  for (let t = 0; t < totalTriCount; t++) {
    const i0 = stlIndices[t * 3];
    const i1 = stlIndices[t * 3 + 1];
    const i2 = stlIndices[t * 3 + 2];

    const outBase = t * 9;

    const ax = stlPositions[i0 * 3] - halfW;
    const ay = stlPositions[i0 * 3 + 1] - halfD;
    const az = stlPositions[i0 * 3 + 2];
    const bx = stlPositions[i1 * 3] - halfW;
    const by = stlPositions[i1 * 3 + 1] - halfD;
    const bz = stlPositions[i1 * 3 + 2];
    const cx = stlPositions[i2 * 3] - halfW;
    const cy = stlPositions[i2 * 3 + 1] - halfD;
    const cz = stlPositions[i2 * 3 + 2];

    posOut[outBase] = ax;
    posOut[outBase + 1] = ay;
    posOut[outBase + 2] = az;
    posOut[outBase + 3] = bx;
    posOut[outBase + 4] = by;
    posOut[outBase + 5] = bz;
    posOut[outBase + 6] = cx;
    posOut[outBase + 7] = cy;
    posOut[outBase + 8] = cz;

    if (t < topTriCount) {
      normOut[outBase] = topNormals[i0 * 3];
      normOut[outBase + 1] = topNormals[i0 * 3 + 1];
      normOut[outBase + 2] = topNormals[i0 * 3 + 2];
      normOut[outBase + 3] = topNormals[i1 * 3];
      normOut[outBase + 4] = topNormals[i1 * 3 + 1];
      normOut[outBase + 5] = topNormals[i1 * 3 + 2];
      normOut[outBase + 6] = topNormals[i2 * 3];
      normOut[outBase + 7] = topNormals[i2 * 3 + 1];
      normOut[outBase + 8] = topNormals[i2 * 3 + 2];

      colOut[outBase] = topColors[i0 * 3];
      colOut[outBase + 1] = topColors[i0 * 3 + 1];
      colOut[outBase + 2] = topColors[i0 * 3 + 2];
      colOut[outBase + 3] = topColors[i1 * 3];
      colOut[outBase + 4] = topColors[i1 * 3 + 1];
      colOut[outBase + 5] = topColors[i1 * 3 + 2];
      colOut[outBase + 6] = topColors[i2 * 3];
      colOut[outBase + 7] = topColors[i2 * 3 + 1];
      colOut[outBase + 8] = topColors[i2 * 3 + 2];
    } else {
      const e1x = bx - ax;
      const e1y = by - ay;
      const e1z = bz - az;
      const e2x = cx - ax;
      const e2y = cy - ay;
      const e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const verts = [i0, i1, i2];
      for (let v = 0; v < 3; v++) {
        normOut[outBase + v * 3] = nx;
        normOut[outBase + v * 3 + 1] = ny;
        normOut[outBase + v * 3 + 2] = nz;

        if (woodPalette) {
          const vi = verts[v];
          const [wr, wg, wb] = sampleWoodGrain(
            stlPositions[vi * 3],
            stlPositions[vi * 3 + 1],
            stlPositions[vi * 3 + 2],
            woodPalette
          );
          colOut[outBase + v * 3] = wr * woodPalette.wallTint;
          colOut[outBase + v * 3 + 1] = wg * woodPalette.wallTint;
          colOut[outBase + v * 3 + 2] = wb * woodPalette.wallTint;
        } else if (isNeutral) {
          colOut[outBase + v * 3] = 0.72;
          colOut[outBase + v * 3 + 1] = 0.71;
          colOut[outBase + v * 3 + 2] = 0.69;
        } else {
          colOut[outBase + v * 3] = 0.27;
          colOut[outBase + v * 3 + 1] = 0.29;
          colOut[outBase + v * 3 + 2] = 0.32;
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colOut, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
