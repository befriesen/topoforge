import earcut from 'earcut';
import type { ProcessedPlaque } from './terrainProcessor';

export const PLAQUE_TRI_TOP = 0;
export const PLAQUE_TRI_FLOOR = 1;
export const PLAQUE_TRI_WALL = 2;

export interface BuiltVectorPlaqueMesh {
  /** Newly allocated vertex coordinates [x, y, z, ...] starting at baseVertOffset */
  positions: Float32Array;
  /**
   * Ordered plaque outer-wall perimeter vertices to splice between the West terrain edge
   * (ending at terrain[splitRow, 0] if !hasWestSeam, or terrain[rows-1, splitColLeft] if hasWestSeam)
   * and the East terrain edge
   * (starting at terrain[rows-1, splitColRight] if hasEastSeam, or terrain[splitRow, cols-1] if !hasEastSeam).
   */
  outerPerimeterSplice: number[];
  /** Triangle indices (referencing both terrain boundary vertices and newly allocated plaque vertices) */
  indices: Uint32Array;
  /** Per-triangle surface classification (0 = flat top, 1 = engraved floor, 2 = engraved vertical wall) */
  triKinds: Uint8Array;
}

type Pt2 = [number, number];

function pointInRing(pt: Pt2, ring: Pt2[]): boolean {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Triangulate a 2D polygon (CCW outer ring + optional CW hole rings) with earcut,
 * guaranteeing every emitted triangle has upward (+Z) CCW orientation in (x, y).
 */
function triangulateUpward(
  outerXY: Pt2[],
  outerIds: number[],
  holeRingsXY: Pt2[][],
  holeRingsIds: number[][],
  outIndices: number[],
  outKinds: number[],
  kind: number
): void {
  const flatCoords: number[] = [];
  const globalIds: number[] = [];
  const holeOffsets: number[] = [];

  for (let i = 0; i < outerXY.length; i++) {
    flatCoords.push(outerXY[i][0], outerXY[i][1]);
    globalIds.push(outerIds[i]);
  }

  for (let h = 0; h < holeRingsXY.length; h++) {
    holeOffsets.push(globalIds.length);
    const hXY = holeRingsXY[h];
    const hIds = holeRingsIds[h];
    for (let i = 0; i < hXY.length; i++) {
      flatCoords.push(hXY[i][0], hXY[i][1]);
      globalIds.push(hIds[i]);
    }
  }

  // Rotate 2D coordinates by an oblique angle (~23.9°) solely during earcut hole-bridging so
  // shared horizontal baselines across letters (e.g. R-U-N-D-L-E) never collapse collinearly along
  // earcut's horizontal bridge rays; emitted triangles still use exact unrotated vertex coordinates.
  const cosA = Math.cos(0.4173);
  const sinA = Math.sin(0.4173);
  const earcutCoords = new Array<number>(flatCoords.length);
  for (let i = 0; i < flatCoords.length; i += 2) {
    const x = flatCoords[i];
    const y = flatCoords[i + 1];
    earcutCoords[i] = x * cosA - y * sinA;
    earcutCoords[i + 1] = x * sinA + y * cosA;
  }

  const tris = earcut(earcutCoords, holeOffsets.length > 0 ? holeOffsets : undefined, 2);
  for (let t = 0; t < tris.length; t += 3) {
    const g0 = globalIds[tris[t]];
    const g1 = globalIds[tris[t + 1]];
    const g2 = globalIds[tris[t + 2]];
    if (g0 === g1 || g1 === g2 || g2 === g0) continue;
    // earcut preserves CCW (+Z) orientation for CCW outer + CW holes (rotation has det = +1)
    outIndices.push(g0, g1, g2);
    outKinds.push(kind);
  }
}

/**
 * Builds a 100% watertight, 2-manifold vector-engraved bottom label plaque mesh.
 *
 * Topology guarantee:
 * - An inner 4-corner rectangle (zero collinear boundary vertices!) holds all vector glyph holes,
 *   so earcut NEVER prunes perimeter vertices.
 * - Flat 0.25mm border triangle fans connect the 4 inner corners directly to every shared terrain
 *   cutout vertex along North, West, and East with exact opposite half-edges.
 */
export function buildVectorPlaqueMesh(params: {
  plaque: ProcessedPlaque;
  cols: number;
  rows: number;
  printWidthMm: number;
  printDepthMm: number;
  dx: number;
  dy: number;
  baseVertOffset: number;
}): BuiltVectorPlaqueMesh {
  const { plaque, cols, rows, printWidthMm, baseVertOffset } = params;
  const hasWestSeam = plaque.splitColLeft > 0;
  const hasEastSeam = plaque.splitColRight < cols - 1;

  const pMinX = hasWestSeam ? plaque.seamMinX : 0;
  const pMaxX = hasEastSeam ? plaque.seamMaxX : printWidthMm;
  const pTopY = plaque.seamY;
  const topZ = plaque.plaqueZ;
  const floorZ = plaque.plaqueZ - plaque.engraveDepthMm;

  const newPos: number[] = [];
  const vertKeyMap = new Map<string, number>();
  const pushVertex = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x * 1e5)}:${Math.round(y * 1e5)}:${Math.round(z * 1e5)}`;
    const existing = vertKeyMap.get(key);
    if (existing !== undefined) return existing;
    const id = baseVertOffset + newPos.length / 3;
    vertKeyMap.set(key, id);
    newPos.push(x, y, z);
    return id;
  };

  // 1. Inner 4-corner plaque box inset by 0.25mm from any terrain seam (zero collinear vertices!)
  const inset = 0.25;
  const iMinX = hasWestSeam ? pMinX + inset : 0;
  const iMaxX = hasEastSeam ? pMaxX - inset : printWidthMm;
  const iTopY = Math.max(0.5, pTopY - inset);

  const iSW = pushVertex(iMinX, 0, topZ);
  const iSE = pushVertex(iMaxX, 0, topZ);
  const iNE = pushVertex(iMaxX, iTopY, topZ);
  const iNW = pushVertex(iMinX, iTopY, topZ);

  const innerBoxXY: Pt2[] = [
    [iMinX, 0],
    [iMaxX, 0],
    [iMaxX, iTopY],
    [iMinX, iTopY],
  ];
  const innerBoxIds: number[] = [iSW, iSE, iNE, iNW];

  // Outer block perimeter vertices added by the plaque along West/South/East outer walls
  const outerPerimeterSplice: number[] = [];
  if (!hasWestSeam) {
    outerPerimeterSplice.push(iNW);
  }
  outerPerimeterSplice.push(iSW, iSE);
  if (!hasEastSeam) {
    outerPerimeterSplice.push(iNE);
  }

  // 2. Transform centered vector glyph polygons into STL (x, y) space strictly inside the inner box
  const centerX = (pMinX + pMaxX) * 0.5;
  const centerY = pTopY * 0.5;
  const safeMinX = iMinX + 0.35;
  const safeMaxX = iMaxX - 0.35;
  const safeMinY = 0.35;
  const safeMaxY = iTopY - 0.35;

  interface WorldGlyphPoly {
    outerXY: Pt2[];
    outerTopIds: number[];
    outerBotIds: number[];
    holes: Array<{
      xy: Pt2[];
      topIds: number[];
      botIds: number[];
      nestedChildren: number[];
    }>;
    parentHole: { polyIdx: number; holeIdx: number } | null;
  }

  const worldPolys: WorldGlyphPoly[] = [];

  for (const poly of plaque.polygons) {
    if (poly.outer.length < 3) continue;
    let inBounds = true;
    const outerXY: Pt2[] = poly.outer.map(([lx, ly]) => {
      const wx = centerX + lx;
      const wy = centerY + ly;
      if (wx <= safeMinX || wx >= safeMaxX || wy <= safeMinY || wy >= safeMaxY) {
        inBounds = false;
      }
      return [wx, wy];
    });
    if (!inBounds) continue;

    const outerTopIds = outerXY.map(([x, y]) => pushVertex(x, y, topZ));
    const outerBotIds = outerXY.map(([x, y]) => pushVertex(x, y, floorZ));

    const holes: WorldGlyphPoly['holes'] = [];
    for (const h of poly.holes) {
      if (h.length < 3) continue;
      const hXY: Pt2[] = h.map(([lx, ly]) => [centerX + lx, centerY + ly]);
      const topIds = hXY.map(([x, y]) => pushVertex(x, y, topZ));
      const botIds = hXY.map(([x, y]) => pushVertex(x, y, floorZ));
      holes.push({ xy: hXY, topIds, botIds, nestedChildren: [] });
    }

    worldPolys.push({
      outerXY,
      outerTopIds,
      outerBotIds,
      holes,
      parentHole: null,
    });
  }

  // Detect any nested glyph outer contour sitting inside another glyph's counter hole (e.g. ®)
  for (let i = 0; i < worldPolys.length; i++) {
    const probe = worldPolys[i].outerXY[0];
    for (let j = 0; j < worldPolys.length; j++) {
      if (i === j) continue;
      for (let h = 0; h < worldPolys[j].holes.length; h++) {
        if (pointInRing(probe, worldPolys[j].holes[h].xy)) {
          worldPolys[i].parentHole = { polyIdx: j, holeIdx: h };
          worldPolys[j].holes[h].nestedChildren.push(i);
          break;
        }
      }
      if (worldPolys[i].parentHole) break;
    }
  }

  const triIndices: number[] = [];
  const triKinds: number[] = [];

  // 3A. Exact conformal border fans stitching the 4-corner inner box to the terrain cutout edges
  // North border fan (between iNW->iNE and terrain[splitRow, splitColLeft..splitColRight])
  const northRowOff = plaque.splitRow * cols;
  for (let c = plaque.splitColLeft; c < plaque.splitColRight; c++) {
    triIndices.push(iNW, northRowOff + c + 1, northRowOff + c);
    triKinds.push(PLAQUE_TRI_TOP);
  }
  triIndices.push(iNW, iNE, northRowOff + plaque.splitColRight);
  triKinds.push(PLAQUE_TRI_TOP);

  // West border fan (if partial-width)
  if (hasWestSeam) {
    for (let r = plaque.splitRow; r < rows - 1; r++) {
      triIndices.push(iNW, r * cols + plaque.splitColLeft, (r + 1) * cols + plaque.splitColLeft);
      triKinds.push(PLAQUE_TRI_TOP);
    }
    triIndices.push(iNW, (rows - 1) * cols + plaque.splitColLeft, iSW);
    triKinds.push(PLAQUE_TRI_TOP);
  }

  // East border fan (if partial-width)
  if (hasEastSeam) {
    for (let r = plaque.splitRow; r < rows - 1; r++) {
      triIndices.push(iNE, (r + 1) * cols + plaque.splitColRight, r * cols + plaque.splitColRight);
      triKinds.push(PLAQUE_TRI_TOP);
    }
    triIndices.push(iNE, iSE, (rows - 1) * cols + plaque.splitColRight);
    triKinds.push(PLAQUE_TRI_TOP);
  }

  // 3B. Flat inner plaque top surface (4-corner rectangle minus top-level glyph outers)
  const topHoleRingsXY: Pt2[][] = [];
  const topHoleRingsIds: number[][] = [];
  for (let i = 0; i < worldPolys.length; i++) {
    const wp = worldPolys[i];
    if (!wp.parentHole) {
      topHoleRingsXY.push([...wp.outerXY].reverse());
      topHoleRingsIds.push([...wp.outerTopIds].reverse());
    }
  }
  triangulateUpward(
    innerBoxXY,
    innerBoxIds,
    topHoleRingsXY,
    topHoleRingsIds,
    triIndices,
    triKinds,
    PLAQUE_TRI_TOP
  );

  // 3C. Raised counter islands (e.g. interior of O, A, B, R, e) at z = plaqueZ
  for (let i = 0; i < worldPolys.length; i++) {
    const wp = worldPolys[i];
    for (const h of wp.holes) {
      const islandOuterXY = [...h.xy].reverse();
      const islandOuterIds = [...h.topIds].reverse();
      const childHolesXY: Pt2[][] = [];
      const childHolesIds: number[][] = [];
      for (const childIdx of h.nestedChildren) {
        const child = worldPolys[childIdx];
        childHolesXY.push([...child.outerXY].reverse());
        childHolesIds.push([...child.outerTopIds].reverse());
      }
      triangulateUpward(
        islandOuterXY,
        islandOuterIds,
        childHolesXY,
        childHolesIds,
        triIndices,
        triKinds,
        PLAQUE_TRI_TOP
      );
    }
  }

  // 3D. Flat engraved glyph floors at z = plaqueZ - engraveDepthMm
  for (const wp of worldPolys) {
    triangulateUpward(
      wp.outerXY,
      wp.outerBotIds,
      wp.holes.map((h) => h.xy),
      wp.holes.map((h) => h.botIds),
      triIndices,
      triKinds,
      PLAQUE_TRI_FLOOR
    );
  }

  // 3E. Crisp vertical engraved walls along every glyph outer contour (CCW) and inner counter (CW)
  const emitWalls = (topIds: number[], botIds: number[]) => {
    const n = topIds.length;
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const t0 = topIds[i];
      const t1 = topIds[next];
      const b0 = botIds[i];
      const b1 = botIds[next];

      triIndices.push(t0, t1, b1);
      triKinds.push(PLAQUE_TRI_WALL);

      triIndices.push(t0, b1, b0);
      triKinds.push(PLAQUE_TRI_WALL);
    }
  };

  for (const wp of worldPolys) {
    emitWalls(wp.outerTopIds, wp.outerBotIds);
    for (const h of wp.holes) {
      emitWalls(h.topIds, h.botIds);
    }
  }

  return {
    positions: new Float32Array(newPos),
    outerPerimeterSplice,
    indices: new Uint32Array(triIndices),
    triKinds: new Uint8Array(triKinds),
  };
}
