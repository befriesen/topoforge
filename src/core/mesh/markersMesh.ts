import earcut from 'earcut';
import { projectGeoToLocalUV } from '../geoRotation';
import type {
  GeoBounds,
  MapMarker,
  MapMarkerShape,
  MapMarkerStyle,
  PreviewMarkerInlay,
} from '../types';

export interface MarkerShellMesh {
  markerIdx: number;
  style: MapMarkerStyle;
  positions: Float32Array;
  indices: Uint32Array;
  elevNorms: Float32Array;
  /** 1 = crisp top face, 0 = beveled side/skirt */
  isTop: Uint8Array;
}

export const MARKER_STYLE_META: Record<
  MapMarkerStyle,
  { label: string; shortLabel: string; hint: string; defaultDiaMm: number; defaultDepthMm: number }
> = {
  socket: {
    label: '3mm Ball',
    shortLabel: 'Ball socket',
    hint: 'Hemisphere cutout for gluing a 3 mm brass ball',
    defaultDiaMm: 3.0,
    defaultDepthMm: 1.5,
  },
  hole: {
    label: 'Peg Hole',
    shortLabel: 'Peg hole',
    hint: 'Cylindrical hole for gluing a 3 mm colored peg',
    defaultDiaMm: 3.0,
    defaultDepthMm: 2.0,
  },
  emboss: {
    label: 'Embossed',
    shortLabel: 'Embossed',
    hint: 'Raised 3D shape proud of the terrain',
    defaultDiaMm: 5.5,
    defaultDepthMm: 1.8,
  },
  deboss: {
    label: 'Debossed',
    shortLabel: 'Debossed',
    hint: 'Recessed shape carved into the terrain',
    defaultDiaMm: 6.5,
    defaultDepthMm: 1.2,
  },
};

export const MARKER_SHAPE_META: Record<MapMarkerShape, { label: string }> = {
  circle: { label: 'Circle' },
  star: { label: 'Star' },
  triangle: { label: 'Peak' },
  diamond: { label: 'Diamond' },
  heart: { label: 'Heart' },
  cross: { label: 'X Mark' },
};

/** Generate a clean CCW 2D polygon in normalized [-1, 1] coordinates for any marker shape. */
function buildShapePolygon(shape: MapMarkerShape): Array<[number, number]> {
  switch (shape) {
    case 'circle': {
      const n = 28;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push([Math.cos(a), Math.sin(a)]);
      }
      return pts;
    }
    case 'star': {
      const pts: Array<[number, number]> = [];
      const spikes = 5;
      const innerR = 0.42;
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? 1.0 : innerR;
        const a = Math.PI / 2 + (i * Math.PI) / spikes;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      return pts;
    }
    case 'triangle': {
      const r = 1.05;
      return [
        [0, r],
        [-r * 0.866, -r * 0.5],
        [r * 0.866, -r * 0.5],
      ];
    }
    case 'diamond': {
      return [
        [0, 1.0],
        [-0.78, 0],
        [0, -1.0],
        [0.78, 0],
      ];
    }
    case 'heart': {
      const n = 28;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        // Parametric heart, oriented upright (+Y = top lobes, -Y = point), CCW
        const t = (i / n) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy =
          13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        pts.push([-hx / 16.5, (hy + 2.0) / 16.5]);
      }
      return pts;
    }
    case 'cross': {
      // Bold 45-degree X mark (12-vertex CCW polygon)
      const arm = 0.98;
      const w = 0.30;
      const raw: Array<[number, number]> = [
        [-w, arm],
        [-w, w],
        [-arm, w],
        [-arm, -w],
        [-w, -w],
        [-w, -arm],
        [w, -arm],
        [w, -w],
        [arm, -w],
        [arm, w],
        [w, w],
        [w, arm],
      ];
      const c = Math.SQRT1_2;
      return raw.map(([x, y]) => [x * c - y * c, x * c + y * c]);
    }
  }
}

/** Exact signed distance to a simple closed CCW 2D polygon (negative inside, positive outside). */
function signedDistanceToPolygon(px: number, py: number, poly: ReadonlyArray<[number, number]>): number {
  let minDistSq = Number.POSITIVE_INFINITY;
  let inside = false;
  const n = poly.length;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];

    // Ray-casting parity check
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }

    // Distance to segment [j -> i]
    const dx = xi - xj;
    const dy = yi - yj;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - xj) * dx + (py - yj) * dy) / lenSq)) : 0;
    const cx = xj + t * dx;
    const cy = yj + t * dy;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < minDistSq) minDistSq = dSq;
  }

  const dist = Math.sqrt(minDistSq);
  return inside ? -dist : dist;
}

function sampleGridBilinear(
  data: Float32Array,
  cols: number,
  rows: number,
  xMm: number,
  yMm: number,
  printWidthMm: number,
  printDepthMm: number
): number {
  const u = Math.max(0, Math.min(1, xMm / printWidthMm));
  const v = Math.max(0, Math.min(1, (printDepthMm - yMm) / printDepthMm));
  const cx = u * (cols - 1);
  const cy = v * (rows - 1);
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
  return (h00 + (h10 - h00) * fx) * (1 - fy) + (h01 + (h11 - h01) * fx) * fy;
}

export interface MarkerApplyParams {
  markers: MapMarker[];
  bounds: GeoBounds;
  rotationDeg: number;
  cols: number;
  rows: number;
  printWidthMm: number;
  printDepthMm: number;
  innerMinX: number;
  innerMaxX: number;
  innerMinY: number;
  innerMaxY: number;
  heightsMm: Float32Array;
  elevNorm: Float32Array;
  frameMask: Float32Array;
  maxAllowedZ: number;
}

/**
 * Carves recessed map markers (deboss shapes, 3mm brass ball hemispherical sockets, and cylindrical peg holes)
 * directly into the terrain heightfield (guaranteed 100% watertight 2-manifold).
 * Returns a per-vertex mask (0 = normal, 1 = deboss/hole, 2 = brass ball socket) for preview shading.
 */
export function applyMarkerCutoutsToTerrain(params: MarkerApplyParams): {
  markerMask: Uint8Array;
  previewInlays: PreviewMarkerInlay[];
} {
  const {
    markers,
    bounds,
    rotationDeg,
    cols,
    rows,
    printWidthMm,
    printDepthMm,
    innerMinX,
    innerMaxX,
    innerMinY,
    innerMaxY,
    heightsMm,
    frameMask,
  } = params;

  const markerMask = new Uint8Array(cols * rows);
  const previewInlays: PreviewMarkerInlay[] = [];
  if (markers.length === 0) return { markerMask, previewInlays };

  const innerW = Math.max(10, innerMaxX - innerMinX);
  const innerD = Math.max(10, innerMaxY - innerMinY);
  const dxMm = cols > 1 ? printWidthMm / (cols - 1) : printWidthMm;
  const dyMm = rows > 1 ? printDepthMm / (rows - 1) : printDepthMm;
  const cellMm = Math.max(dxMm, dyMm);
  const halfW = printWidthMm * 0.5;
  const halfD = printDepthMm * 0.5;

  for (const marker of markers) {
    if (marker.style === 'emboss') continue;

    const { u, v } = projectGeoToLocalUV(marker.lat, marker.lon, bounds, rotationDeg);
    if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) continue;

    const cx = innerMinX + u * innerW;
    const cy = innerMinY + v * innerD;
    const radiusMm = Math.max(0.75, Math.min(20, marker.diameterMm * 0.5));
    const depthMm = Math.max(0.2, Math.min(10, marker.depthMm));

    // Only affect vertices within bounding box of marker + bevel margin
    const marginMm = radiusMm + cellMm * 2.0;
    const cMin = Math.max(1, Math.floor((cx - marginMm) / dxMm));
    const cMax = Math.min(cols - 2, Math.ceil((cx + marginMm) / dxMm));
    const rMin = Math.max(1, Math.floor((printDepthMm - (cy + marginMm)) / dyMm));
    const rMax = Math.min(rows - 2, Math.ceil((printDepthMm - (cy - marginMm)) / dyMm));
    if (cMin > cMax || rMin > rMax) continue;

    const centerZ = sampleGridBilinear(heightsMm, cols, rows, cx, cy, printWidthMm, printDepthMm);
    const minFloorZ = 1.5; // Always preserve at least 1.5mm of solid wood beneath any hole/socket

    if (marker.style === 'socket') {
      const floorZ = Math.max(minFloorZ, centerZ - depthMm);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        previewInlays.push({
          id: marker.id,
          style: 'socket',
          xMm: cx - halfW,
          yMm: cy - halfD,
          surfaceZMm: centerZ,
          floorZMm: floorZ,
          radiusMm,
          depthMm,
        });
      }
      // Hemispherical bowl cutout for gluing a 3mm brass ball (seats cleanly even on sloped terrain)
      for (let r = rMin; r <= rMax; r++) {
        const py = printDepthMm - r * dyMm;
        const dy = py - cy;
        const rowOff = r * cols;
        for (let c = cMin; c <= cMax; c++) {
          const idx = rowOff + c;
          if (frameMask[idx] > 0.05) continue;
          const px = c * dxMm;
          const dist = Math.hypot(px - cx, dy);
          if (dist >= radiusMm) continue;

          const normR = dist / radiusMm;
          const hemiFactor = Math.sqrt(Math.max(0, 1 - normR * normR));
          // Carve relative to a slightly leveled reference so the ball socket is horizontal & crisp
          const refZ = Math.min(heightsMm[idx], centerZ + 0.35 * (1 - hemiFactor));
          const targetZ = Math.max(minFloorZ, refZ - depthMm * hemiFactor);
          if (targetZ < heightsMm[idx]) {
            heightsMm[idx] = targetZ;
            markerMask[idx] = 2;
          }
        }
      }
    } else if (marker.style === 'hole') {
      // Cylindrical flat-bottomed pocket for gluing a 3mm colored peg
      const wallWidth = Math.max(0.18, cellMm * 0.55);
      const innerR = Math.max(0.2, radiusMm - wallWidth * 0.5);
      const outerR = radiusMm + wallWidth * 0.5;
      const flatFloorZ = Math.max(minFloorZ, centerZ - depthMm);

      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        previewInlays.push({
          id: marker.id,
          style: 'hole',
          xMm: cx - halfW,
          yMm: cy - halfD,
          surfaceZMm: centerZ,
          floorZMm: flatFloorZ,
          radiusMm,
          depthMm,
        });
      }

      for (let r = rMin; r <= rMax; r++) {
        const py = printDepthMm - r * dyMm;
        const dy = py - cy;
        const rowOff = r * cols;
        for (let c = cMin; c <= cMax; c++) {
          const idx = rowOff + c;
          if (frameMask[idx] > 0.05) continue;
          const px = c * dxMm;
          const dist = Math.hypot(px - cx, dy);
          if (dist >= outerR) continue;

          let t: number;
          if (dist <= innerR) {
            t = 1;
          } else {
            const uWall = 1 - (dist - innerR) / (outerR - innerR);
            t = uWall * uWall * (3 - 2 * uWall);
          }
          const targetZ = heightsMm[idx] * (1 - t) + flatFloorZ * t;
          if (targetZ < heightsMm[idx]) {
            heightsMm[idx] = Math.max(minFloorZ, targetZ);
            if (t > 0.2) markerMask[idx] = 1;
          }
        }
      }
    } else if (marker.style === 'deboss') {
      // Recessed shape carved via exact 2D polygon SDF
      const poly = buildShapePolygon(marker.shape);
      const wallNorm = Math.max(0.08, Math.min(0.28, (cellMm * 0.85) / radiusMm));

      for (let r = rMin; r <= rMax; r++) {
        const py = printDepthMm - r * dyMm;
        const ny = (py - cy) / radiusMm;
        const rowOff = r * cols;
        for (let c = cMin; c <= cMax; c++) {
          const idx = rowOff + c;
          if (frameMask[idx] > 0.05) continue;
          const px = c * dxMm;
          const nx = (px - cx) / radiusMm;
          if (nx * nx + ny * ny > 1.6) continue;

          const sd = signedDistanceToPolygon(nx, ny, poly);
          if (sd >= wallNorm * 0.5) continue;

          let t: number;
          if (sd <= -wallNorm * 0.5) {
            t = 1;
          } else {
            const uWall = 0.5 - sd / wallNorm;
            t = uWall * uWall * (3 - 2 * uWall);
          }
          const targetZ = Math.max(minFloorZ, heightsMm[idx] - depthMm * t);
          if (targetZ < heightsMm[idx]) {
            heightsMm[idx] = targetZ;
            if (t > 0.25) markerMask[idx] = 1;
          }
        }
      }
    }
  }

  return { markerMask, previewInlays };
}

/**
 * Builds crisp, 100% watertight 2-manifold 3D beveled shells for all 'emboss' markers.
 * Each shell seats cleanly into the terrain with a buried skirt so it stays sharp at any DEM resolution.
 */
export function buildEmbossedMarkerMeshes(params: MarkerApplyParams): MarkerShellMesh[] {
  const {
    markers,
    bounds,
    rotationDeg,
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
    maxAllowedZ,
  } = params;

  const shells: MarkerShellMesh[] = [];
  if (markers.length === 0) return shells;

  const innerW = Math.max(10, innerMaxX - innerMinX);
  const innerD = Math.max(10, innerMaxY - innerMinY);

  const clampX = (x: number) => Math.max(0.1, Math.min(printWidthMm - 0.1, x));
  const clampY = (y: number) => Math.max(0.1, Math.min(printDepthMm - 0.1, y));

  for (let mIdx = 0; mIdx < markers.length; mIdx++) {
    const marker = markers[mIdx];
    if (marker.style !== 'emboss') continue;

    const { u, v } = projectGeoToLocalUV(marker.lat, marker.lon, bounds, rotationDeg);
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;

    const cx = innerMinX + u * innerW;
    const cy = innerMinY + v * innerD;
    const radiusMm = Math.max(0.75, Math.min(20, marker.diameterMm * 0.5));
    const heightMm = Math.max(0.3, Math.min(10, marker.depthMm));

    const poly = buildShapePolygon(marker.shape);
    const M = poly.length;
    if (M < 3) continue;

    // Triangulate the 2D CCW polygon once with earcut
    const flatCoords = new Array<number>(M * 2);
    for (let i = 0; i < M; i++) {
      flatCoords[i * 2] = poly[i][0];
      flatCoords[i * 2 + 1] = poly[i][1];
    }
    const capTris = earcut(flatCoords);
    if (capTris.length < 3) continue;

    // Ensure capTris are strictly CCW (+Z normal)
    for (let i = 0; i < capTris.length; i += 3) {
      const a = capTris[i];
      const b = capTris[i + 1];
      const c = capTris[i + 2];
      const ax = poly[a][0];
      const ay = poly[a][1];
      const bx = poly[b][0];
      const by = poly[b][1];
      const cx2 = poly[c][0];
      const cy2 = poly[c][1];
      const area2 = (bx - ax) * (cy2 - ay) - (by - ay) * (cx2 - ax);
      if (area2 < 0) {
        capTris[i + 1] = c;
        capTris[i + 2] = b;
      }
    }

    const centerZ = sampleGridBilinear(heightsMm, cols, rows, cx, cy, printWidthMm, printDepthMm);
    const centerEn = sampleGridBilinear(elevNorm, cols, rows, cx, cy, printWidthMm, printDepthMm);

    // Find max ground Z under the footprint so the raised cap sits proud of sloped terrain
    let maxGroundZ = centerZ;
    let minGroundZ = centerZ;
    const edgeGroundZ = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      const vx = clampX(cx + poly[i][0] * radiusMm);
      const vy = clampY(cy + poly[i][1] * radiusMm);
      const gz = sampleGridBilinear(heightsMm, cols, rows, vx, vy, printWidthMm, printDepthMm);
      edgeGroundZ[i] = gz;
      if (gz > maxGroundZ) maxGroundZ = gz;
      if (gz < minGroundZ) minGroundZ = gz;
    }

    const topZ = Math.min(maxAllowedZ, Math.max(centerZ + heightMm, maxGroundZ + Math.min(0.6, heightMm * 0.45)));
    const midZ = Math.min(topZ - 0.1, minGroundZ);
    const bottomZ = Math.max(0.3, midZ - 1.2);

    // 30° draft angle from vertical on all extruded marker walls (dx = dz * tan(30°))
    const draftTan30 = Math.tan(Math.PI / 6);
    const topScale = 1.0;
    const midScale = 1.0 + (Math.max(0, topZ - midZ) * draftTan30) / radiusMm;
    const botScale = 1.0 + (Math.max(0, topZ - bottomZ) * draftTan30) / radiusMm;

    // 3 rings of M vertices expanding outward at 30° from topZ down into the terrain:
    // Ring 0: buried skirt (z = bottomZ)
    // Ring 1: terrain base (z = midZ)
    // Ring 2: crisp top face (z = topZ, exact diameterMm)
    const vertCount = M * 3;
    const capTriCount = capTris.length / 3;
    const triCount = M * 4 + capTriCount * 2;

    const positions = new Float32Array(vertCount * 3);
    const indices = new Uint32Array(triCount * 3);
    const elevNorms = new Float32Array(vertCount);
    const isTop = new Uint8Array(vertCount);

    const ringScales = [botScale, midScale, topScale];
    const ringZs = [bottomZ, midZ, topZ];

    for (let r = 0; r < 3; r++) {
      const sc = ringScales[r];
      const rz = ringZs[r];
      const baseV = r * M;
      for (let i = 0; i < M; i++) {
        const vIdx = baseV + i;
        positions[vIdx * 3] = clampX(cx + poly[i][0] * radiusMm * sc);
        positions[vIdx * 3 + 1] = clampY(cy + poly[i][1] * radiusMm * sc);
        positions[vIdx * 3 + 2] = rz;
        elevNorms[vIdx] = centerEn;
        isTop[vIdx] = r === 2 ? 1 : 0;
      }
    }

    let cursor = 0;
    // Side walls: Ring 0 -> Ring 1, Ring 1 -> Ring 2 (outward normals)
    for (let r = 0; r < 2; r++) {
      const loBase = r * M;
      const hiBase = (r + 1) * M;
      for (let i = 0; i < M; i++) {
        const iNext = (i + 1) % M;
        const lo0 = loBase + i;
        const lo1 = loBase + iNext;
        const hi0 = hiBase + i;
        const hi1 = hiBase + iNext;

        indices[cursor++] = lo0;
        indices[cursor++] = lo1;
        indices[cursor++] = hi1;

        indices[cursor++] = lo0;
        indices[cursor++] = hi1;
        indices[cursor++] = hi0;
      }
    }

    // Top cap (Ring 2, CCW -> +Z normal)
    const topBase = 2 * M;
    for (let t = 0; t < capTris.length; t += 3) {
      indices[cursor++] = topBase + capTris[t];
      indices[cursor++] = topBase + capTris[t + 1];
      indices[cursor++] = topBase + capTris[t + 2];
    }

    // Bottom cap (Ring 0, CW -> -Z normal)
    for (let t = 0; t < capTris.length; t += 3) {
      indices[cursor++] = capTris[t];
      indices[cursor++] = capTris[t + 2];
      indices[cursor++] = capTris[t + 1];
    }

    shells.push({
      markerIdx: mIdx,
      style: marker.style,
      positions,
      indices,
      elevNorms,
      isTop,
    });
  }

  return shells;
}
