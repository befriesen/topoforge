import * as THREE from 'three';
import type { GpxTrack, MeshStats, PreviewMaterialMode, WoodSpeciesId } from '../types';
import {
  buildVectorPlaqueMesh,
  PLAQUE_TRI_FLOOR,
  PLAQUE_TRI_WALL,
} from './plaqueVectorMesh';
import type { ProcessedTerrain } from './terrainProcessor';

export interface SolidMeshRawData {
  stlPositions: Float32Array;
  stlIndices: Uint32Array;
  previewPositions: Float32Array;
  previewNormals: Float32Array;
  previewColors: Float32Array;
  stats: MeshStats;
}

export interface SolidTerrainModel {
  stlPositions: Float32Array;
  stlIndices: Uint32Array;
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

function sampleWoodGrain(
  xMm: number,
  yMm: number,
  zMm: number,
  palette: WoodPalette
): [number, number, number] {
  const warp =
    Math.sin(xMm * 0.045 + yMm * 0.012) * 2.2 +
    Math.sin(xMm * 0.11 - yMm * 0.03) * 0.85;
  const ringCoord = (yMm * 0.34 + warp) * 0.85 + zMm * 1.15;
  const ringWave = Math.sin(ringCoord * 1.65) * 0.5 + 0.5;
  const fiber = Math.sin(yMm * 2.4 + Math.sin(xMm * 0.08) * 3.0) * 0.5 + 0.5;
  const rawT = Math.pow(ringWave, 1.15) * 0.72 + fiber * 0.28;
  // Subtle grain contrast so wood reads naturally without overpowering terrain relief
  const t = 0.5 + (rawT - 0.5) * 0.42;

  return [
    palette.dark[0] + (palette.light[0] - palette.dark[0]) * t,
    palette.dark[1] + (palette.light[1] - palette.dark[1]) * t,
    palette.dark[2] + (palette.light[2] - palette.dark[2]) * t,
  ];
}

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
 * Worker-safe pure typed-array builder for watertight Z-up solid mesh + preview attributes.
 */
export function buildSolidMeshRaw(
  terrain: ProcessedTerrain,
  tracks: GpxTrack[],
  materialMode: PreviewMaterialMode
): SolidMeshRawData {
  const { cols, rows, printWidthMm, printDepthMm, heightsMm, plaque } = terrain;
  const dx = cols > 1 ? printWidthMm / (cols - 1) : printWidthMm;
  const dy = rows > 1 ? printDepthMm / (rows - 1) : printDepthMm;

  const terrainTopVertCount = rows * cols;
  const plaqueVertStart = terrainTopVertCount;

  const hasWestSeam = Boolean(plaque && plaque.splitColLeft > 0);
  const hasEastSeam = Boolean(plaque && plaque.splitColRight < cols - 1);

  const plaqueMesh = plaque
    ? buildVectorPlaqueMesh({
        plaque,
        cols,
        rows,
        printWidthMm,
        printDepthMm,
        dx,
        dy,
        baseVertOffset: plaqueVertStart,
      })
    : null;

  const plaqueVertCount = plaqueMesh ? plaqueMesh.positions.length / 3 : 0;

  // Build CCW outer perimeter ring around the combined top surface (viewed from +Z)
  const perimeterTopIndices: number[] = [];
  if (!plaque || !plaqueMesh) {
    for (let c = cols - 1; c >= 1; c--) perimeterTopIndices.push(c);
    for (let r = 0; r < rows - 1; r++) perimeterTopIndices.push(r * cols);
    for (let c = 0; c < cols - 1; c++) perimeterTopIndices.push((rows - 1) * cols + c);
    for (let r = rows - 1; r >= 1; r--) perimeterTopIndices.push(r * cols + (cols - 1));
  } else {
    // 1. North edge of terrain (east -> west)
    for (let c = cols - 1; c >= 1; c--) perimeterTopIndices.push(c);

    // 2. West edge (+ left-of-plaque south edge if partial-width)
    if (!hasWestSeam) {
      for (let r = 0; r <= plaque.splitRow; r++) perimeterTopIndices.push(r * cols);
    } else {
      for (let r = 0; r < rows - 1; r++) perimeterTopIndices.push(r * cols);
      for (let c = 0; c <= plaque.splitColLeft; c++) {
        perimeterTopIndices.push((rows - 1) * cols + c);
      }
    }

    // 3. Plaque outer perimeter splice (west inset corner if full-width, iSW, iSE, east inset corner if full-width)
    for (const vIdx of plaqueMesh.outerPerimeterSplice) {
      perimeterTopIndices.push(vIdx);
    }

    // 4. Right-of-plaque south edge (if partial-width) + East edge
    if (hasEastSeam) {
      for (let c = plaque.splitColRight; c < cols - 1; c++) {
        perimeterTopIndices.push((rows - 1) * cols + c);
      }
      for (let r = rows - 1; r >= 1; r--) perimeterTopIndices.push(r * cols + (cols - 1));
    } else {
      for (let r = plaque.splitRow; r >= 1; r--) perimeterTopIndices.push(r * cols + (cols - 1));
    }
  }

  const P = perimeterTopIndices.length;
  const topVertexCount = terrainTopVertCount + plaqueVertCount;
  const baseVertices = topVertexCount + P + 1;
  const bottomCenterIndex = topVertexCount + P;

  let ribbonVertexCount = 0;
  let ribbonTriCount = 0;
  for (const seg of terrain.ribbonMeshes) {
    ribbonVertexCount += seg.positions.length / 3;
    ribbonTriCount += seg.indices.length / 3;
  }

  let markerVertexCount = 0;
  let markerTriCount = 0;
  for (const shell of terrain.markerMeshes) {
    markerVertexCount += shell.positions.length / 3;
    markerTriCount += shell.indices.length / 3;
  }

  const cutoutQuads = plaque
    ? (rows - 1 - plaque.splitRow) * (plaque.splitColRight - plaque.splitColLeft)
    : 0;
  const terrainTopTriCount = 2 * ((rows - 1) * (cols - 1) - cutoutQuads);
  const plaqueTriCount = plaqueMesh ? plaqueMesh.indices.length / 3 : 0;
  const topTriCount = terrainTopTriCount + plaqueTriCount;
  const wallTriCount = 2 * P;
  const bottomTriCount = P;
  const baseTriCount = topTriCount + wallTriCount + bottomTriCount;

  const totalVertices = baseVertices + ribbonVertexCount + markerVertexCount;
  const totalTriangles = baseTriCount + ribbonTriCount + markerTriCount;

  const stlPositions = new Float32Array(totalVertices * 3);
  const stlIndices = new Uint32Array(totalTriangles * 3);

  // 1. Terrain top vertices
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

  // 2. Vector-engraved bottom label plaque vertices (corners, glyph top/bottom rings)
  if (plaqueMesh && plaqueMesh.positions.length > 0) {
    stlPositions.set(plaqueMesh.positions, plaqueVertStart * 3);
  }

  // 3. Bottom perimeter vertices (z = 0)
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

  // Terrain top surface triangles (skipping the centered bottom cutout rectangle when plaque is active)
  for (let r = 0; r < rows - 1; r++) {
    const rowTop = r * cols;
    const rowBot = (r + 1) * cols;
    for (let c = 0; c < cols - 1; c++) {
      if (
        plaque &&
        r >= plaque.splitRow &&
        c >= plaque.splitColLeft &&
        c < plaque.splitColRight
      ) {
        continue;
      }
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

  // Vector-engraved plaque triangles (top surface + counter islands + engraved floor + vertical walls)
  if (plaqueMesh && plaqueMesh.indices.length > 0) {
    stlIndices.set(plaqueMesh.indices, triCursor);
    triCursor += plaqueMesh.indices.length;
  }

  // Sidewalls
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

  // Bottom cap
  for (let k = 0; k < P; k++) {
    const kNext = (k + 1) % P;
    const b0 = topVertexCount + k;
    const b1 = topVertexCount + kNext;

    stlIndices[triCursor++] = bottomCenterIndex;
    stlIndices[triCursor++] = b1;
    stlIndices[triCursor++] = b0;
  }

  // Append smooth spline-swept 3D GPX ridge shells
  let vCursor = baseVertices;
  for (const seg of terrain.ribbonMeshes) {
    stlPositions.set(seg.positions, vCursor * 3);
    const segIdx = seg.indices;
    for (let i = 0; i < segIdx.length; i++) {
      stlIndices[triCursor++] = vCursor + segIdx[i];
    }
    vCursor += seg.positions.length / 3;
  }

  // Append watertight 3D beveled embossed map marker shells
  const ribbonEndTriCount = baseTriCount + ribbonTriCount;
  for (const shell of terrain.markerMeshes) {
    stlPositions.set(shell.positions, vCursor * 3);
    const shellIdx = shell.indices;
    for (let i = 0; i < shellIdx.length; i++) {
      stlIndices[triCursor++] = vCursor + shellIdx[i];
    }
    vCursor += shell.positions.length / 3;
  }

  const { previewPositions, previewNormals, previewColors } = buildPreviewArrays(
    terrain,
    tracks,
    materialMode,
    stlPositions,
    stlIndices,
    terrainTopTriCount,
    topTriCount,
    baseTriCount,
    ribbonEndTriCount,
    baseVertices,
    ribbonVertexCount,
    terrainTopVertCount,
    plaqueMesh?.triKinds ?? null
  );

  const stlByteSize = 84 + totalTriangles * 50;

  const stats: MeshStats = {
    printWidthMm,
    printDepthMm,
    printHeightMm: terrain.maxHeightMm,
    actualReliefMm: terrain.actualReliefMm,
    reliefCapped: terrain.reliefCapped,
    maxPossibleExaggeration: terrain.maxPossibleExaggeration,
    recommendedExaggeration: terrain.recommendedExaggeration,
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
    previewMarkerInlays: terrain.previewMarkerInlays,
  };

  return {
    stlPositions,
    stlIndices,
    previewPositions,
    previewNormals,
    previewColors,
    stats,
  };
}

/** Wrap raw typed arrays returned by the Web Worker into a Three.js BufferGeometry */
export function hydrateSolidModel(raw: SolidMeshRawData): SolidTerrainModel {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(raw.previewPositions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(raw.previewNormals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(raw.previewColors, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    stlPositions: raw.stlPositions,
    stlIndices: raw.stlIndices,
    previewGeometry: geometry,
    stats: raw.stats,
  };
}

export function buildSolidTerrainModel(
  terrain: ProcessedTerrain,
  tracks: GpxTrack[],
  materialMode: PreviewMaterialMode
): SolidTerrainModel {
  return hydrateSolidModel(buildSolidMeshRaw(terrain, tracks, materialMode));
}

function buildPreviewArrays(
  terrain: ProcessedTerrain,
  tracks: GpxTrack[],
  materialMode: PreviewMaterialMode,
  stlPositions: Float32Array,
  stlIndices: Uint32Array,
  terrainTopTriCount: number,
  topTriCount: number,
  baseTriCount: number,
  ribbonEndTriCount: number,
  baseVertices: number,
  ribbonVertexCount: number,
  terrainTopVertCount: number,
  plaqueTriKinds: Uint8Array | null
): {
  previewPositions: Float32Array;
  previewNormals: Float32Array;
  previewColors: Float32Array;
} {
  const {
    cols,
    rows,
    printWidthMm,
    printDepthMm,
    elevNorm,
    waterMask,
    contourMask,
    ribbonMeshes,
    markerMask,
    frameMask,
  } = terrain;
  const terrainRows = rows;
  const halfW = printWidthMm * 0.5;
  const halfD = printDepthMm * 0.5;

  const isWood = materialMode !== 'topo' && materialMode !== 'neutral';
  const woodPalette = isWood ? WOOD_PALETTES[materialMode] : null;
  const isNeutral = materialMode === 'neutral';

  const topNormals = new Float32Array(terrainTopVertCount * 3);
  for (let t = 0; t < terrainTopTriCount; t++) {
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

  for (let i = 0; i < terrainTopVertCount; i++) {
    const o = i * 3;
    const len = Math.hypot(topNormals[o], topNormals[o + 1], topNormals[o + 2]) || 1;
    topNormals[o] /= len;
    topNormals[o + 1] /= len;
    topNormals[o + 2] /= len;
  }

  const trackRgb = tracks.map((t) => parseHexRgb(t.color));
  const topColors = new Float32Array(terrainTopVertCount * 3);

  for (let i = 0; i < terrainTopVertCount; i++) {
    const px = stlPositions[i * 3];
    const py = stlPositions[i * 3 + 1];
    const pz = stlPositions[i * 3 + 2];

    let r: number;
    let g: number;
    let b: number;

    if (woodPalette) {
      [r, g, b] = sampleWoodGrain(px, py, pz, woodPalette);
      if (waterMask[i] === 1) {
        r *= 0.86;
        g *= 0.86;
        b *= 0.86;
      } else if (frameMask[i] > 0.5) {
        r = Math.min(1, r * 1.04);
        g = Math.min(1, g * 1.04);
        b = Math.min(1, b * 1.04);
      } else {
        // Carry over neutral-style curvature AO + slope shading so terrain contours read clearly on wood
        const row = (i / cols) | 0;
        const col = i - row * cols;
        const rUp = row > 0 ? row - 1 : row;
        const rDn = row < terrainRows - 1 ? row + 1 : row;
        const cLt = col > 0 ? col - 1 : col;
        const cRt = col < cols - 1 ? col + 1 : col;
        const avgNeighborZ =
          (stlPositions[(rUp * cols + col) * 3 + 2] +
            stlPositions[(rDn * cols + col) * 3 + 2] +
            stlPositions[(row * cols + cLt) * 3 + 2] +
            stlPositions[(row * cols + cRt) * 3 + 2]) *
          0.25;
        const curvature = Math.max(-1, Math.min(1, (pz - avgNeighborZ) * 2.2));
        const nz = Math.max(0, Math.min(1, topNormals[i * 3 + 2]));
        const slopeFactor = 0.88 + 0.12 * nz;
        const elevShade = 0.86 + elevNorm[i] * 0.24;
        const mult = Math.max(0.62, Math.min(1.24, elevShade * slopeFactor + curvature * 0.14));
        r = Math.min(1, r * mult);
        g = Math.min(1, g * mult);
        b = Math.min(1, b * mult);
      }
    } else if (isNeutral) {
      if (frameMask[i] > 0.5) {
        r = 0.48;
        g = 0.48;
        b = 0.47;
      } else if (waterMask[i] === 1) {
        r = 0.33;
        g = 0.36;
        b = 0.40;
      } else {
        // High-contrast matte clay ramp + local curvature (cavity/ridge) + slope contrast
        const row = (i / cols) | 0;
        const col = i - row * cols;
        const rUp = row > 0 ? row - 1 : row;
        const rDn = row < terrainRows - 1 ? row + 1 : row;
        const cLt = col > 0 ? col - 1 : col;
        const cRt = col < cols - 1 ? col + 1 : col;
        const avgNeighborZ =
          (stlPositions[(rUp * cols + col) * 3 + 2] +
            stlPositions[(rDn * cols + col) * 3 + 2] +
            stlPositions[(row * cols + cLt) * 3 + 2] +
            stlPositions[(row * cols + cRt) * 3 + 2]) *
          0.25;
        // Positive on ridges/peaks, negative in valleys/gullies
        const curvature = Math.max(-1, Math.min(1, (pz - avgNeighborZ) * 2.4));
        const nz = Math.max(0, Math.min(1, topNormals[i * 3 + 2]));
        const slopeFactor = 0.84 + 0.16 * nz;
        const baseShade = (0.36 + elevNorm[i] * 0.38) * slopeFactor;
        const shade = Math.max(0.22, Math.min(0.84, baseShade + curvature * 0.13));
        r = shade;
        g = shade * 0.995;
        b = shade * 0.985;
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

    const cm = contourMask[i];
    if (cm > 0.05) {
      const dark = 1 - cm * (isNeutral ? 0.22 : 0.14);
      r *= dark;
      g *= dark;
      b *= dark;
    }

    const mm = markerMask[i];
    if (mm === 1) {
      // Recessed deboss or peg-hole interior
      const dark = isNeutral ? 0.66 : 0.7;
      r *= dark;
      g *= dark;
      b *= dark;
    } else if (mm === 2) {
      // Hemispherical brass-ball socket interior
      if (isNeutral) {
        r = r * 0.62;
        g = g * 0.62;
        b = b * 0.61;
      } else {
        r *= 0.66;
        g *= 0.64;
        b *= 0.58;
      }
    }

    topColors[i * 3] = r;
    topColors[i * 3 + 1] = g;
    topColors[i * 3 + 2] = b;
  }

  // Pre-build flat metadata arrays for ribbon vertices so preview coloring is O(1)
  const ribbonVertTotal = ribbonVertexCount;
  const ribbonElev = new Float32Array(Math.max(0, ribbonVertTotal));
  const ribbonCrown = new Uint8Array(Math.max(0, ribbonVertTotal));
  const ribbonTrack = new Int16Array(Math.max(0, ribbonVertTotal));
  let rvOff = 0;
  for (const seg of ribbonMeshes) {
    const segVerts = seg.positions.length / 3;
    ribbonElev.set(seg.elevNorms, rvOff);
    ribbonCrown.set(seg.isCrown, rvOff);
    ribbonTrack.fill(seg.trackIdx, rvOff, rvOff + segVerts);
    rvOff += segVerts;
  }

  const totalTriCount = stlIndices.length / 3;

  // Smooth vertex normals for the rounded-top + filleted GPX ribbon shell
  const ribbonNormals = new Float32Array(Math.max(0, ribbonVertTotal) * 3);
  if (ribbonVertTotal > 0) {
    for (let t = baseTriCount; t < ribbonEndTriCount; t++) {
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

      const r0 = (i0 - baseVertices) * 3;
      const r1 = (i1 - baseVertices) * 3;
      const r2 = (i2 - baseVertices) * 3;
      ribbonNormals[r0] += nx;
      ribbonNormals[r0 + 1] += ny;
      ribbonNormals[r0 + 2] += nz;
      ribbonNormals[r1] += nx;
      ribbonNormals[r1 + 1] += ny;
      ribbonNormals[r1 + 2] += nz;
      ribbonNormals[r2] += nx;
      ribbonNormals[r2 + 1] += ny;
      ribbonNormals[r2 + 2] += nz;
    }
    for (let i = 0; i < ribbonVertTotal; i++) {
      const o = i * 3;
      const len = Math.hypot(ribbonNormals[o], ribbonNormals[o + 1], ribbonNormals[o + 2]) || 1;
      ribbonNormals[o] /= len;
      ribbonNormals[o + 1] /= len;
      ribbonNormals[o + 2] /= len;
    }
  }

  const previewPositions = new Float32Array(totalTriCount * 9);
  const previewNormals = new Float32Array(totalTriCount * 9);
  const previewColors = new Float32Array(totalTriCount * 9);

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

    previewPositions[outBase] = ax;
    previewPositions[outBase + 1] = ay;
    previewPositions[outBase + 2] = az;
    previewPositions[outBase + 3] = bx;
    previewPositions[outBase + 4] = by;
    previewPositions[outBase + 5] = bz;
    previewPositions[outBase + 6] = cx;
    previewPositions[outBase + 7] = cy;
    previewPositions[outBase + 8] = cz;

    if (t < terrainTopTriCount) {
      previewNormals[outBase] = topNormals[i0 * 3];
      previewNormals[outBase + 1] = topNormals[i0 * 3 + 1];
      previewNormals[outBase + 2] = topNormals[i0 * 3 + 2];
      previewNormals[outBase + 3] = topNormals[i1 * 3];
      previewNormals[outBase + 4] = topNormals[i1 * 3 + 1];
      previewNormals[outBase + 5] = topNormals[i1 * 3 + 2];
      previewNormals[outBase + 6] = topNormals[i2 * 3];
      previewNormals[outBase + 7] = topNormals[i2 * 3 + 1];
      previewNormals[outBase + 8] = topNormals[i2 * 3 + 2];

      previewColors[outBase] = topColors[i0 * 3];
      previewColors[outBase + 1] = topColors[i0 * 3 + 1];
      previewColors[outBase + 2] = topColors[i0 * 3 + 2];
      previewColors[outBase + 3] = topColors[i1 * 3];
      previewColors[outBase + 4] = topColors[i1 * 3 + 1];
      previewColors[outBase + 5] = topColors[i1 * 3 + 2];
      previewColors[outBase + 6] = topColors[i2 * 3];
      previewColors[outBase + 7] = topColors[i2 * 3 + 1];
      previewColors[outBase + 8] = topColors[i2 * 3 + 2];
    } else if (t < topTriCount) {
      // Crisp flat-shaded vector label plaque (flat top, engraved letter floor, vertical walls)
      const kind = plaqueTriKinds ? plaqueTriKinds[t - terrainTopTriCount] : 0;
      let nx = 0;
      let ny = 0;
      let nz = 1;
      if (kind === PLAQUE_TRI_WALL) {
        const e1x = bx - ax;
        const e1y = by - ay;
        const e1z = bz - az;
        const e2x = cx - ax;
        const e2y = cy - ay;
        const e2z = cz - az;
        nx = e1y * e2z - e1z * e2y;
        ny = e1z * e2x - e1x * e2z;
        nz = e1x * e2y - e1y * e2x;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
      }

      const shadeMult = kind === PLAQUE_TRI_FLOOR ? 0.52 : kind === PLAQUE_TRI_WALL ? 0.68 : 1.0;
      const verts = [i0, i1, i2];
      for (let v = 0; v < 3; v++) {
        previewNormals[outBase + v * 3] = nx;
        previewNormals[outBase + v * 3 + 1] = ny;
        previewNormals[outBase + v * 3 + 2] = nz;

        if (woodPalette) {
          const vi = verts[v];
          const [wr, wg, wb] = sampleWoodGrain(
            stlPositions[vi * 3],
            stlPositions[vi * 3 + 1],
            stlPositions[vi * 3 + 2],
            woodPalette
          );
          previewColors[outBase + v * 3] = wr * shadeMult;
          previewColors[outBase + v * 3 + 1] = wg * shadeMult;
          previewColors[outBase + v * 3 + 2] = wb * shadeMult;
        } else if (isNeutral) {
          const shade = 0.58 * shadeMult;
          previewColors[outBase + v * 3] = shade;
          previewColors[outBase + v * 3 + 1] = shade * 0.995;
          previewColors[outBase + v * 3 + 2] = shade * 0.985;
        } else {
          previewColors[outBase + v * 3] = 0.34 * shadeMult;
          previewColors[outBase + v * 3 + 1] = 0.37 * shadeMult;
          previewColors[outBase + v * 3 + 2] = 0.41 * shadeMult;
        }
      }
    } else if (t < baseTriCount) {
      // Block sidewalls & underside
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
        previewNormals[outBase + v * 3] = nx;
        previewNormals[outBase + v * 3 + 1] = ny;
        previewNormals[outBase + v * 3 + 2] = nz;

        if (woodPalette) {
          const vi = verts[v];
          const [wr, wg, wb] = sampleWoodGrain(
            stlPositions[vi * 3],
            stlPositions[vi * 3 + 1],
            stlPositions[vi * 3 + 2],
            woodPalette
          );
          previewColors[outBase + v * 3] = wr * woodPalette.wallTint;
          previewColors[outBase + v * 3 + 1] = wg * woodPalette.wallTint;
          previewColors[outBase + v * 3 + 2] = wb * woodPalette.wallTint;
        } else if (isNeutral) {
          previewColors[outBase + v * 3] = 0.42;
          previewColors[outBase + v * 3 + 1] = 0.42;
          previewColors[outBase + v * 3 + 2] = 0.41;
        } else {
          previewColors[outBase + v * 3] = 0.27;
          previewColors[outBase + v * 3 + 1] = 0.29;
          previewColors[outBase + v * 3 + 2] = 0.32;
        }
      }
    } else if (t < ribbonEndTriCount) {
      // Swept 3D GPX ridge ribbon triangles with smooth vertex normals across rounded top & fillet
      const verts = [i0, i1, i2];
      for (let v = 0; v < 3; v++) {
        const vi = verts[v];
        const rIdx = vi - baseVertices;
        const rnOff = rIdx * 3;
        const vnx = rIdx >= 0 ? ribbonNormals[rnOff] : 0;
        const vny = rIdx >= 0 ? ribbonNormals[rnOff + 1] : 0;
        const vnz = rIdx >= 0 ? ribbonNormals[rnOff + 2] : 1;
        const isCrownV = rIdx >= 0 && ribbonCrown[rIdx] === 1;
        const isGrooveV = rIdx >= 0 && ribbonCrown[rIdx] === 2;

        previewNormals[outBase + v * 3] = vnx;
        previewNormals[outBase + v * 3 + 1] = vny;
        previewNormals[outBase + v * 3 + 2] = vnz;

        if (woodPalette) {
          const [wr, wg, wb] = sampleWoodGrain(
            stlPositions[vi * 3],
            stlPositions[vi * 3 + 1],
            stlPositions[vi * 3 + 2],
            woodPalette
          );
          const en = rIdx >= 0 ? ribbonElev[rIdx] : 0.5;
          const elevShade = 0.86 + en * 0.24;
          const lift = isGrooveV ? 0.78 : isCrownV ? woodPalette.ridgeLift * 0.92 : 0.98;
          previewColors[outBase + v * 3] = Math.min(1, wr * elevShade * lift);
          previewColors[outBase + v * 3 + 1] = Math.min(1, wg * elevShade * lift);
          previewColors[outBase + v * 3 + 2] = Math.min(1, wb * elevShade * lift);
        } else if (isNeutral) {
          // Same neutral matte clay material as terrain with smooth rounded-ridge shading
          const en = rIdx >= 0 ? ribbonElev[rIdx] : 0.5;
          const slopeFactor = 0.86 + 0.14 * Math.max(0, vnz);
          const baseShade = (0.36 + en * 0.38) * slopeFactor;
          const delta = isGrooveV ? -0.09 : isCrownV ? 0.05 : -0.015;
          const shade = Math.max(0.2, Math.min(0.84, baseShade + delta));
          previewColors[outBase + v * 3] = shade;
          previewColors[outBase + v * 3 + 1] = shade * 0.995;
          previewColors[outBase + v * 3 + 2] = shade * 0.985;
        } else {
          const tIdx = rIdx >= 0 ? ribbonTrack[rIdx] : -1;
          const [tr, tg, tb] = tIdx >= 0 && trackRgb[tIdx] ? trackRgb[tIdx] : [0.78, 0.35, 0.2];
          const mul = isGrooveV ? 0.74 : 1.0;
          previewColors[outBase + v * 3] = tr * mul;
          previewColors[outBase + v * 3 + 1] = tg * mul;
          previewColors[outBase + v * 3 + 2] = tb * mul;
        }
      }
    } else {
      // Watertight 3D embossed map marker shells with crisp faceted normals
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

      const isTopFace = nz > 0.85;
      const verts = [i0, i1, i2];
      for (let v = 0; v < 3; v++) {
        const vi = verts[v];
        previewNormals[outBase + v * 3] = nx;
        previewNormals[outBase + v * 3 + 1] = ny;
        previewNormals[outBase + v * 3 + 2] = nz;

        if (woodPalette) {
          const [wr, wg, wb] = sampleWoodGrain(
            stlPositions[vi * 3],
            stlPositions[vi * 3 + 1],
            stlPositions[vi * 3 + 2],
            woodPalette
          );
          const lift = isTopFace ? Math.min(1.22, woodPalette.ridgeLift * 0.96) : 0.92;
          previewColors[outBase + v * 3] = Math.min(1, wr * lift);
          previewColors[outBase + v * 3 + 1] = Math.min(1, wg * lift);
          previewColors[outBase + v * 3 + 2] = Math.min(1, wb * lift);
        } else if (isNeutral) {
          const shade = isTopFace ? 0.72 : 0.56;
          previewColors[outBase + v * 3] = shade;
          previewColors[outBase + v * 3 + 1] = shade * 0.995;
          previewColors[outBase + v * 3 + 2] = shade * 0.985;
        } else {
          const shade = isTopFace ? 0.88 : 0.72;
          previewColors[outBase + v * 3] = 0.85 * shade;
          previewColors[outBase + v * 3 + 1] = 0.64 * shade;
          previewColors[outBase + v * 3 + 2] = 0.28 * shade;
        }
      }
    }
  }

  return { previewPositions, previewNormals, previewColors };
}
