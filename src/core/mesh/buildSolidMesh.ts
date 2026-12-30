import * as THREE from 'three';
import type { GpxTrack, MeshStats, PreviewMaterialMode, WoodSpeciesId } from '../types';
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
  const pCols = plaque ? plaque.cols : 0;
  const pRows = plaque ? plaque.rows : 0;
  const plaqueVertStart = terrainTopVertCount;
  const plaqueVertCount = plaque ? pRows * pCols : 0;

  const hasWestSeam = Boolean(plaque && plaque.splitColLeft > 0);
  const hasEastSeam = Boolean(plaque && plaque.splitColRight < cols - 1);

  // Build CCW outer perimeter ring around the combined top surface (viewed from +Z)
  const perimeterTopIndices: number[] = [];
  if (!plaque) {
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
      for (let pr = 0; pr < pRows - 1; pr++) perimeterTopIndices.push(plaqueVertStart + pr * pCols);
    } else {
      for (let r = 0; r < rows - 1; r++) perimeterTopIndices.push(r * cols);
      for (let c = 0; c <= plaque.splitColLeft; c++) {
        perimeterTopIndices.push((rows - 1) * cols + c);
      }
    }

    // 3. South edge of plaque (west -> east)
    const pSouthEnd = hasEastSeam ? pCols : pCols - 1;
    for (let pc = 0; pc < pSouthEnd; pc++) {
      perimeterTopIndices.push(plaqueVertStart + (pRows - 1) * pCols + pc);
    }

    // 4. Right-of-plaque south edge (if partial-width) + East edge
    if (hasEastSeam) {
      for (let c = plaque.splitColRight; c < cols - 1; c++) {
        perimeterTopIndices.push((rows - 1) * cols + c);
      }
      for (let r = rows - 1; r >= 1; r--) perimeterTopIndices.push(r * cols + (cols - 1));
    } else {
      for (let pr = pRows - 1; pr >= 0; pr--) {
        perimeterTopIndices.push(plaqueVertStart + pr * pCols + (pCols - 1));
      }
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

  const cutoutQuads = plaque
    ? (rows - 1 - plaque.splitRow) * (plaque.splitColRight - plaque.splitColLeft)
    : 0;
  const terrainTopTriCount = 2 * ((rows - 1) * (cols - 1) - cutoutQuads);
  const northSeamTris = plaque ? plaque.splitColRight - plaque.splitColLeft + (pCols - 1) : 0;
  const westSeamTris = hasWestSeam && plaque ? rows - 1 - plaque.splitRow + (pRows - 1) : 0;
  const eastSeamTris = hasEastSeam && plaque ? rows - 1 - plaque.splitRow + (pRows - 1) : 0;
  const seamTriCount = northSeamTris + westSeamTris + eastSeamTris;
  const plaqueTriCount = plaque ? 2 * (pRows - 1) * (pCols - 1) : 0;
  const topTriCount = terrainTopTriCount + seamTriCount + plaqueTriCount;
  const wallTriCount = 2 * P;
  const bottomTriCount = P;
  const baseTriCount = topTriCount + wallTriCount + bottomTriCount;

  const totalVertices = baseVertices + ribbonVertexCount;
  const totalTriangles = baseTriCount + ribbonTriCount;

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

  // 2. High-res centered bottom engraved label plaque vertices
  const pMinX = plaque ? (hasWestSeam ? plaque.seamMinX + 0.1 : 0) : 0;
  const pMaxX = plaque ? (hasEastSeam ? plaque.seamMaxX - 0.1 : printWidthMm) : printWidthMm;
  const pTopY = plaque ? Math.max(0.5, plaque.seamY - 0.1) : 0;

  if (plaque) {
    const pSpanX = Math.max(1, pMaxX - pMinX);
    const pDx = pCols > 1 ? pSpanX / (pCols - 1) : pSpanX;
    const pDy = pRows > 1 ? pTopY / (pRows - 1) : pTopY;
    for (let pr = 0; pr < pRows; pr++) {
      const y = pr === pRows - 1 ? 0 : pTopY - pr * pDy;
      const rowOff = pr * pCols;
      for (let pc = 0; pc < pCols; pc++) {
        const vIdx = plaqueVertStart + rowOff + pc;
        const pOff = vIdx * 3;
        const mask = plaque.carveMask[rowOff + pc];
        stlPositions[pOff] = pc === pCols - 1 ? pMaxX : pMinX + pc * pDx;
        stlPositions[pOff + 1] = y;
        stlPositions[pOff + 2] = plaque.plaqueZ - mask * plaque.engraveDepthMm;
      }
    }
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

  // Watertight monotone 2-pointer seam strips on North, West, and East sides of plaque
  if (plaque) {
    const tRowOff = plaque.splitRow * cols;
    const pSpanX = Math.max(1, pMaxX - pMinX);
    const pDx = pCols > 1 ? pSpanX / (pCols - 1) : pSpanX;
    const pDy = pRows > 1 ? pTopY / (pRows - 1) : pTopY;

    // North seam strip: terrain (splitRow, splitColLeft..splitColRight) <-> plaque row 0 (0..pCols-1)
    let ti = plaque.splitColLeft;
    let pj = 0;
    while (ti < plaque.splitColRight || pj < pCols - 1) {
      const advanceTerrain =
        ti < plaque.splitColRight &&
        (pj === pCols - 1 || (ti + 1) * dx <= pMinX + (pj + 1) * pDx);
      if (advanceTerrain) {
        stlIndices[triCursor++] = plaqueVertStart + pj;
        stlIndices[triCursor++] = tRowOff + ti + 1;
        stlIndices[triCursor++] = tRowOff + ti;
        ti++;
      } else {
        stlIndices[triCursor++] = plaqueVertStart + pj;
        stlIndices[triCursor++] = plaqueVertStart + pj + 1;
        stlIndices[triCursor++] = tRowOff + ti;
        pj++;
      }
    }

    // West seam strip: terrain (splitRow..rows-1, splitColLeft) <-> plaque col 0 (0..pRows-1)
    if (hasWestSeam) {
      let tr = plaque.splitRow;
      let pr = 0;
      while (tr < rows - 1 || pr < pRows - 1) {
        const nextTy = printDepthMm - (tr + 1) * dy;
        const nextPy = pr + 1 === pRows - 1 ? 0 : pTopY - (pr + 1) * pDy;
        const advanceTerrain = tr < rows - 1 && (pr === pRows - 1 || nextTy >= nextPy);
        if (advanceTerrain) {
          stlIndices[triCursor++] = tr * cols + plaque.splitColLeft;
          stlIndices[triCursor++] = (tr + 1) * cols + plaque.splitColLeft;
          stlIndices[triCursor++] = plaqueVertStart + pr * pCols;
          tr++;
        } else {
          stlIndices[triCursor++] = tr * cols + plaque.splitColLeft;
          stlIndices[triCursor++] = plaqueVertStart + (pr + 1) * pCols;
          stlIndices[triCursor++] = plaqueVertStart + pr * pCols;
          pr++;
        }
      }
    }

    // East seam strip: plaque col pCols-1 (0..pRows-1) <-> terrain (splitRow..rows-1, splitColRight)
    if (hasEastSeam) {
      let tr = plaque.splitRow;
      let pr = 0;
      while (tr < rows - 1 || pr < pRows - 1) {
        const nextTy = printDepthMm - (tr + 1) * dy;
        const nextPy = pr + 1 === pRows - 1 ? 0 : pTopY - (pr + 1) * pDy;
        const advanceTerrain = tr < rows - 1 && (pr === pRows - 1 || nextTy >= nextPy);
        if (advanceTerrain) {
          stlIndices[triCursor++] = plaqueVertStart + pr * pCols + (pCols - 1);
          stlIndices[triCursor++] = (tr + 1) * cols + plaque.splitColRight;
          stlIndices[triCursor++] = tr * cols + plaque.splitColRight;
          tr++;
        } else {
          stlIndices[triCursor++] = plaqueVertStart + pr * pCols + (pCols - 1);
          stlIndices[triCursor++] = plaqueVertStart + (pr + 1) * pCols + (pCols - 1);
          stlIndices[triCursor++] = tr * cols + plaque.splitColRight;
          pr++;
        }
      }
    }

    // Plaque top surface triangles
    for (let pr = 0; pr < pRows - 1; pr++) {
      const rowTop = plaqueVertStart + pr * pCols;
      const rowBot = plaqueVertStart + (pr + 1) * pCols;
      for (let pc = 0; pc < pCols - 1; pc++) {
        const tl = rowTop + pc;
        const tr = rowTop + pc + 1;
        const bl = rowBot + pc;
        const br = rowBot + pc + 1;

        stlIndices[triCursor++] = bl;
        stlIndices[triCursor++] = br;
        stlIndices[triCursor++] = tr;

        stlIndices[triCursor++] = bl;
        stlIndices[triCursor++] = tr;
        stlIndices[triCursor++] = tl;
      }
    }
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

  const { previewPositions, previewNormals, previewColors } = buildPreviewArrays(
    terrain,
    tracks,
    materialMode,
    stlPositions,
    stlIndices,
    topTriCount,
    baseTriCount,
    baseVertices,
    terrainTopVertCount,
    topVertexCount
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
  topTriCount: number,
  baseTriCount: number,
  baseVertices: number,
  terrainTopVertCount: number,
  topVertexCount: number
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
    plaque,
    frameMask,
  } = terrain;
  const terrainRows = rows;
  const halfW = printWidthMm * 0.5;
  const halfD = printDepthMm * 0.5;

  const isWood = materialMode !== 'topo' && materialMode !== 'neutral';
  const woodPalette = isWood ? WOOD_PALETTES[materialMode] : null;
  const isNeutral = materialMode === 'neutral';

  const topNormals = new Float32Array(topVertexCount * 3);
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

  for (let i = 0; i < topVertexCount; i++) {
    const o = i * 3;
    const len = Math.hypot(topNormals[o], topNormals[o + 1], topNormals[o + 2]) || 1;
    topNormals[o] /= len;
    topNormals[o + 1] /= len;
    topNormals[o + 2] /= len;
  }

  const trackRgb = tracks.map((t) => parseHexRgb(t.color));
  const topColors = new Float32Array(topVertexCount * 3);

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

    topColors[i * 3] = r;
    topColors[i * 3 + 1] = g;
    topColors[i * 3 + 2] = b;
  }

  // Color high-res bottom engraved label plaque vertices
  if (plaque) {
    const pCount = plaque.rows * plaque.cols;
    for (let pi = 0; pi < pCount; pi++) {
      const vIdx = terrainTopVertCount + pi;
      const mask = plaque.carveMask[pi];
      let r: number;
      let g: number;
      let b: number;

      if (woodPalette) {
        const [wr, wg, wb] = sampleWoodGrain(
          stlPositions[vIdx * 3],
          stlPositions[vIdx * 3 + 1],
          stlPositions[vIdx * 3 + 2],
          woodPalette
        );
        const darken = 1 - mask * 0.48;
        r = wr * darken;
        g = wg * darken;
        b = wb * darken;
      } else if (isNeutral) {
        const base = 0.58;
        const shade = base * (1 - mask * 0.52);
        r = shade;
        g = shade * 0.995;
        b = shade * 0.985;
      } else {
        const darken = 1 - mask * 0.52;
        r = 0.34 * darken;
        g = 0.37 * darken;
        b = 0.41 * darken;
      }

      topColors[vIdx * 3] = r;
      topColors[vIdx * 3 + 1] = g;
      topColors[vIdx * 3 + 2] = b;
    }
  }

  // Pre-build flat metadata arrays for ribbon vertices so preview coloring is O(1)
  const ribbonVertTotal = stlPositions.length / 3 - baseVertices;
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
    for (let t = baseTriCount; t < totalTriCount; t++) {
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

    if (t < topTriCount) {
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
    } else {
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
          const lift = isCrownV ? woodPalette.ridgeLift * 0.92 : 0.98;
          previewColors[outBase + v * 3] = Math.min(1, wr * elevShade * lift);
          previewColors[outBase + v * 3 + 1] = Math.min(1, wg * elevShade * lift);
          previewColors[outBase + v * 3 + 2] = Math.min(1, wb * elevShade * lift);
        } else if (isNeutral) {
          // Same neutral matte clay material as terrain with smooth rounded-ridge shading
          const en = rIdx >= 0 ? ribbonElev[rIdx] : 0.5;
          const slopeFactor = 0.86 + 0.14 * Math.max(0, vnz);
          const baseShade = (0.36 + en * 0.38) * slopeFactor;
          const shade = Math.max(0.24, Math.min(0.84, baseShade + (isCrownV ? 0.05 : -0.015)));
          previewColors[outBase + v * 3] = shade;
          previewColors[outBase + v * 3 + 1] = shade * 0.995;
          previewColors[outBase + v * 3 + 2] = shade * 0.985;
        } else {
          const tIdx = rIdx >= 0 ? ribbonTrack[rIdx] : -1;
          const [tr, tg, tb] = tIdx >= 0 && trackRgb[tIdx] ? trackRgb[tIdx] : [0.78, 0.35, 0.2];
          previewColors[outBase + v * 3] = tr;
          previewColors[outBase + v * 3 + 1] = tg;
          previewColors[outBase + v * 3 + 2] = tb;
        }
      }
    }
  }

  return { previewPositions, previewNormals, previewColors };
}
