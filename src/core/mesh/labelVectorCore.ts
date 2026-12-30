import opentype from 'opentype.js';
import polygonClipping from 'polygon-clipping';
import type { LabelFontId, LabelVectorPolygon, VectorLabelData } from '../types';

export const MIN_LABEL_FONT_MM = 5.0;
export const MAX_LABEL_FONT_MM = 14.0;
/** Minimum physical stroke width (mm) recommended for a 0.3mm 30° engraving bit */
export const MIN_ENGRAVE_STROKE_MM = 0.7;

export const LABEL_FONT_TRACKING: Record<LabelFontId, number> = {
  sans: 0.03,
  serif: 0.02,
  slab: 0.02,
  mono: 0.02,
};

/** Compute a balanced north-south height (mm) for the bottom label plaque around the chosen text size. */
export function computePlaqueDepthMm(fontSizeMm: number): number {
  const clamped = Math.max(MIN_LABEL_FONT_MM, Math.min(MAX_LABEL_FONT_MM, fontSizeMm));
  return Math.max(13.0, Math.min(28.0, Math.round((clamped * 1.9 + 3.5) * 2) / 2));
}

type Pt2 = [number, number];

/** Signed area of a 2D closed ring (>0 = CCW, <0 = CW in standard X-right, Y-up coordinates) */
function signedArea(ring: Pt2[]): number {
  let a = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a * 0.5;
}

/** Ray-casting point-in-polygon test */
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

/** Adaptive recursive subdivision of a quadratic Bezier curve to chord-error tolerance (mm) */
function flattenQuad(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  tolSq: number,
  out: Pt2[],
  depth = 0
): void {
  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  const dx = cx - mx;
  const dy = cy - my;
  // Error bound for quadratic Bezier midpoint deviation is 0.25 * |P1 - M| -> errSq = (dx^2 + dy^2)/16
  if (depth >= 8 || (dx * dx + dy * dy) * 0.0625 <= tolSq) {
    out.push([x1, y1]);
    return;
  }
  const x01 = (x0 + cx) * 0.5;
  const y01 = (y0 + cy) * 0.5;
  const x12 = (cx + x1) * 0.5;
  const y12 = (cy + y1) * 0.5;
  const x012 = (x01 + x12) * 0.5;
  const y012 = (y01 + y12) * 0.5;
  flattenQuad(x0, y0, x01, y01, x012, y012, tolSq, out, depth + 1);
  flattenQuad(x012, y012, x12, y12, x1, y1, tolSq, out, depth + 1);
}

/** Adaptive recursive subdivision of a cubic Bezier curve to chord-error tolerance (mm) */
function flattenCubic(
  x0: number,
  y0: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x1: number,
  y1: number,
  tolSq: number,
  out: Pt2[],
  depth = 0
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d1 = Math.abs((c1x - x1) * dy - (c1y - y1) * dx);
  const d2 = Math.abs((c2x - x1) * dy - (c2y - y1) * dx);
  const lenSq = dx * dx + dy * dy;
  const flatEnough =
    lenSq < 1e-12
      ? Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - x0, c2y - y0) < Math.sqrt(tolSq)
      : (d1 + d2) * (d1 + d2) <= tolSq * lenSq * 16;

  if (depth >= 8 || flatEnough) {
    out.push([x1, y1]);
    return;
  }

  const x01 = (x0 + c1x) * 0.5;
  const y01 = (y0 + c1y) * 0.5;
  const x12 = (c1x + c2x) * 0.5;
  const y12 = (c1y + c2y) * 0.5;
  const x23 = (c2x + x1) * 0.5;
  const y23 = (c2y + y1) * 0.5;
  const x012 = (x01 + x12) * 0.5;
  const y012 = (y01 + y12) * 0.5;
  const x123 = (x12 + x23) * 0.5;
  const y123 = (y12 + y23) * 0.5;
  const xm = (x012 + x123) * 0.5;
  const ym = (y012 + y123) * 0.5;

  flattenCubic(x0, y0, x01, y01, x012, y012, xm, ym, tolSq, out, depth + 1);
  flattenCubic(xm, ym, x123, y123, x23, y23, x1, y1, tolSq, out, depth + 1);
}

/** Remove near-duplicate consecutive vertices & strictly collinear intermediate points from an open ring */
function cleanOpenRing(pts: Pt2[], minDist = 1e-4): Pt2[] {
  const minDistSq = minDist * minDist;
  const dedup: Pt2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (dedup.length === 0) {
      dedup.push(p);
    } else {
      const prev = dedup[dedup.length - 1];
      const dx = p[0] - prev[0];
      const dy = p[1] - prev[1];
      if (dx * dx + dy * dy > minDistSq) {
        dedup.push(p);
      }
    }
  }
  while (dedup.length > 1) {
    const first = dedup[0];
    const last = dedup[dedup.length - 1];
    const dx = first[0] - last[0];
    const dy = first[1] - last[1];
    if (dx * dx + dy * dy <= minDistSq) {
      dedup.pop();
    } else {
      break;
    }
  }
  if (dedup.length < 3) return dedup;

  // Iteratively drop strictly collinear intermediate points (earcut's filterPoints would otherwise drop them)
  let ring = dedup;
  for (let pass = 0; pass < 4 && ring.length >= 3; pass++) {
    const next: Pt2[] = [];
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const prev = ring[(i - 1 + n) % n];
      const curr = ring[i];
      const nxt = ring[(i + 1) % n];
      const abx = curr[0] - prev[0];
      const aby = curr[1] - prev[1];
      const bcx = nxt[0] - curr[0];
      const bcy = nxt[1] - curr[1];
      const cross = abx * bcy - aby * bcx;
      const dot = abx * bcx + aby * bcy;
      const lenProduct = Math.hypot(abx, aby) * Math.hypot(bcx, bcy);
      // Drop curr only if it lies strictly along the straight segment prev -> nxt (dot > 0 and |sin| < 1e-4)
      if (lenProduct > 1e-12 && dot > 0 && Math.abs(cross) <= lenProduct * 1e-4) {
        continue;
      }
      next.push(curr);
    }
    if (next.length === ring.length) break;
    ring = next;
  }
  return ring;
}

/** Convert an opentype.Path into closed rings in Y-up mm coordinates */
function extractPathRings(path: opentype.Path, tolMm: number): Pt2[][] {
  const tolSq = tolMm * tolMm;
  const rings: Pt2[][] = [];
  let current: Pt2[] = [];
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;

  const commitRing = () => {
    const cleaned = cleanOpenRing(current);
    if (cleaned.length >= 3 && Math.abs(signedArea(cleaned)) > 1e-6) {
      rings.push(cleaned);
    }
    current = [];
  };

  for (const cmd of path.commands) {
    if (cmd.type === 'M') {
      if (current.length > 0) commitRing();
      cx = cmd.x;
      cy = -cmd.y;
      startX = cx;
      startY = cy;
      current = [[cx, cy]];
    } else if (cmd.type === 'L') {
      cx = cmd.x;
      cy = -cmd.y;
      current.push([cx, cy]);
    } else if (cmd.type === 'Q') {
      const nx = cmd.x;
      const ny = -cmd.y;
      flattenQuad(cx, cy, cmd.x1, -cmd.y1, nx, ny, tolSq, current);
      cx = nx;
      cy = ny;
    } else if (cmd.type === 'C') {
      const nx = cmd.x;
      const ny = -cmd.y;
      flattenCubic(cx, cy, cmd.x1, -cmd.y1, cmd.x2, -cmd.y2, nx, ny, tolSq, current);
      cx = nx;
      cy = ny;
    } else if (cmd.type === 'Z') {
      if (current.length > 0) {
        cx = startX;
        cy = startY;
        commitRing();
      }
    }
  }
  if (current.length > 0) commitRing();
  return rings;
}

/**
 * Group a glyph's closed rings into normalized GeoJSON Polygons ([outerCCW, ...holesCW])
 * using exact nesting depth so both TTF and OTF winding conventions work identically.
 */
function ringsToGeoPolygons(rings: Pt2[][]): polygonClipping.Polygon[] {
  if (rings.length === 0) return [];
  const items = rings.map((ring, idx) => ({
    idx,
    ring,
    absArea: Math.abs(signedArea(ring)),
  }));

  const parentOf = new Array<number>(items.length).fill(-1);
  const depthOf = new Array<number>(items.length).fill(0);

  for (let i = 0; i < items.length; i++) {
    let bestParent = -1;
    let bestArea = Infinity;
    const probe = items[i].ring[0];
    for (let j = 0; j < items.length; j++) {
      if (i === j || items[j].absArea <= items[i].absArea) continue;
      if (pointInRing(probe, items[j].ring) && items[j].absArea < bestArea) {
        bestArea = items[j].absArea;
        bestParent = j;
      }
    }
    parentOf[i] = bestParent;
  }

  for (let i = 0; i < items.length; i++) {
    let d = 0;
    let p = parentOf[i];
    while (p !== -1 && d < 16) {
      d++;
      p = parentOf[p];
    }
    depthOf[i] = d;
  }

  const closeRing = (pts: Pt2[], wantCCW: boolean): Pt2[] => {
    const area = signedArea(pts);
    const ordered = (wantCCW ? area < 0 : area > 0) ? [...pts].reverse() : [...pts];
    ordered.push([ordered[0][0], ordered[0][1]]);
    return ordered;
  };

  const polys: polygonClipping.Polygon[] = [];
  for (let i = 0; i < items.length; i++) {
    if (depthOf[i] % 2 === 0) {
      const outer = closeRing(items[i].ring, true);
      const holes: Pt2[][] = [];
      for (let j = 0; j < items.length; j++) {
        if (parentOf[j] === i && depthOf[j] === depthOf[i] + 1) {
          holes.push(closeRing(items[j].ring, false));
        }
      }
      polys.push([outer, ...holes]);
    }
  }
  return polys;
}

/**
 * Pure synchronous vector outline builder from an already-parsed opentype.Font.
 * Zero DOM or bundler dependencies so it can be tested directly in Node or Workers.
 */
export function buildVectorLabelFromFont(
  font: opentype.Font,
  params: {
    text: string;
    fontId: LabelFontId;
    fontSizeMm: number;
    printWidthMm: number;
    highRes: boolean;
  }
): VectorLabelData {
  const { text, fontId, fontSizeMm, printWidthMm, highRes } = params;
  const clampedFontMm = Math.max(MIN_LABEL_FONT_MM, Math.min(MAX_LABEL_FONT_MM, fontSizeMm));
  const plaqueDepthMm = computePlaqueDepthMm(clampedFontMm);
  const cleanText = text.trim();

  if (!cleanText) {
    const fallbackWidthMm = Math.min(printWidthMm, Math.max(36, Math.round(clampedFontMm * 6)));
    return {
      plaqueWidthMm: fallbackWidthMm,
      plaqueDepthMm,
      polygons: [],
    };
  }

  const trackingEm = LABEL_FONT_TRACKING[fontId] ?? 0.03;
  // Measure actual cap height from 'H' so fontSizeMm matches real physical letter cap height in mm
  const capGlyph = font.charToGlyph('H');
  const capBox = capGlyph.getBoundingBox();
  const capRatio =
    capBox && capBox.y2 > capBox.y1 ? (capBox.y2 - capBox.y1) / font.unitsPerEm : 0.72;

  let emSizeMm = clampedFontMm / Math.max(0.5, capRatio);
  const sideMarginMm = Math.max(5.5, clampedFontMm * 0.75);
  const maxTextWidthMm = Math.max(12, printWidthMm - sideMarginMm * 2);

  const opts: opentype.RenderOptions = {
    kerning: true,
    letterSpacing: trackingEm,
  };

  const rawPath = font.getPath(cleanText, 0, 0, emSizeMm, opts);
  const rawBox = rawPath.getBoundingBox();
  const rawWidthMm = Math.max(0, rawBox.x2 - rawBox.x1);
  if (rawWidthMm > maxTextWidthMm && rawWidthMm > 1e-3) {
    const scale = maxTextWidthMm / rawWidthMm;
    const minEmMm = (MIN_LABEL_FONT_MM / Math.max(0.5, capRatio)) * 0.8;
    emSizeMm = Math.max(minEmMm, emSizeMm * scale);
  }

  const glyphPaths = font.getPaths(cleanText, 0, 0, emSizeMm, opts);
  const fullPath = font.getPath(cleanText, 0, 0, emSizeMm, opts);
  const bbox = fullPath.getBoundingBox();

  if (!Number.isFinite(bbox.x1) || !Number.isFinite(bbox.x2) || bbox.x2 <= bbox.x1) {
    const fallbackWidthMm = Math.min(printWidthMm, Math.max(36, Math.round(clampedFontMm * 6)));
    return {
      plaqueWidthMm: fallbackWidthMm,
      plaqueDepthMm,
      polygons: [],
    };
  }

  const textWidthMm = bbox.x2 - bbox.x1;
  const plaqueWidthMm = Math.min(
    printWidthMm,
    Math.max(24, Math.ceil((textWidthMm + sideMarginMm * 2) * 2) / 2)
  );

  // Center text optically in plaque coordinates (x=0 center, y=0 vertical center, Y-up)
  const centerX = (bbox.x1 + bbox.x2) * 0.5;
  const centerYUp = (-bbox.y1 + -bbox.y2) * 0.5;

  // Adaptive Bezier chord-error tolerance: 0.012mm (12 microns) in detailed/STL, 0.028mm in fast preview
  const tolMm = highRes ? 0.012 : 0.028;

  const allGlyphPolys: polygonClipping.Polygon[] = [];
  for (const gp of glyphPaths) {
    if (gp.commands.length === 0) continue;
    const rings = extractPathRings(gp, tolMm);
    if (rings.length === 0) continue;
    const shifted = rings.map((r) => r.map(([x, y]): Pt2 => [x - centerX, y - centerYUp]));
    const polys = ringsToGeoPolygons(shifted);
    for (const p of polys) allGlyphPolys.push(p);
  }

  if (allGlyphPolys.length === 0) {
    return { plaqueWidthMm, plaqueDepthMm, polygons: [] };
  }

  const borderMm = 1.2;
  const halfSafeW = Math.max(2, plaqueWidthMm * 0.5 - borderMm);
  const halfSafeH = Math.max(2, plaqueDepthMm * 0.5 - borderMm);
  const safeRect: polygonClipping.Polygon = [
    [
      [-halfSafeW, -halfSafeH],
      [halfSafeW, -halfSafeH],
      [halfSafeW, halfSafeH],
      [-halfSafeW, halfSafeH],
      [-halfSafeW, -halfSafeH],
    ],
  ];

  let merged: polygonClipping.MultiPolygon;
  try {
    const unioned =
      allGlyphPolys.length === 1
        ? ([allGlyphPolys[0]] as polygonClipping.MultiPolygon)
        : polygonClipping.union(allGlyphPolys[0], ...allGlyphPolys.slice(1));
    merged = polygonClipping.intersection(unioned, safeRect);
  } catch {
    merged = allGlyphPolys;
  }

  const polygons: LabelVectorPolygon[] = [];
  for (const poly of merged) {
    if (!poly || poly.length === 0) continue;
    const outerRaw = cleanOpenRing(poly[0] as Pt2[], 1e-4);
    if (outerRaw.length < 3) continue;
    const outerArea = signedArea(outerRaw);
    if (Math.abs(outerArea) < 1e-5) continue;
    const outer = outerArea < 0 ? [...outerRaw].reverse() : outerRaw;

    const holes: Pt2[][] = [];
    for (let h = 1; h < poly.length; h++) {
      const holeRaw = cleanOpenRing(poly[h] as Pt2[], 1e-4);
      if (holeRaw.length < 3) continue;
      const holeArea = signedArea(holeRaw);
      if (Math.abs(holeArea) < 1e-5) continue;
      holes.push(holeArea > 0 ? [...holeRaw].reverse() : holeRaw);
    }

    polygons.push({ outer, holes });
  }

  // Separate rare zero-thickness font pinch vertices (e.g. slashed '0' or touching serif corners)
  // by 2 microns along each ring's local bisector so every vertical edge is strictly 2-manifold.
  const xyUsage = new Map<string, { outer: number; hole: number }>();
  const qKey = (p: Pt2) => `${Math.round(p[0] * 1e4)}:${Math.round(p[1] * 1e4)}`;
  const bump = (p: Pt2, isOuter: boolean) => {
    const k = qKey(p);
    const rec = xyUsage.get(k) ?? { outer: 0, hole: 0 };
    if (isOuter) rec.outer++;
    else rec.hole++;
    xyUsage.set(k, rec);
  };
  for (const poly of polygons) {
    for (const p of poly.outer) bump(p, true);
    for (const h of poly.holes) {
      for (const p of h) bump(p, false);
    }
  }

  const nudgeRingPinches = (ring: Pt2[], isOuterCCW: boolean) => {
    const n = ring.length;
    const offsets: Array<[number, number] | null> = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const rec = xyUsage.get(qKey(ring[i]));
      if (!rec || rec.outer + rec.hole <= 1) continue;
      // Outer-outer: move both inward (+1); hole-hole: move both into island (-1);
      // Outer-hole: move outer outward (-1) and hole into island (-1) so they separate cleanly.
      const side = isOuterCCW ? (rec.hole > 0 ? -1 : 1) : -1;
      const prev = ring[(i - 1 + n) % n];
      const curr = ring[i];
      const next = ring[(i + 1) % n];
      const e1x = curr[0] - prev[0];
      const e1y = curr[1] - prev[1];
      const l1 = Math.hypot(e1x, e1y) || 1;
      const e2x = next[0] - curr[0];
      const e2y = next[1] - curr[1];
      const l2 = Math.hypot(e2x, e2y) || 1;
      // Left normal of edge (ex, ey) is (-ey, ex)
      const n1x = (-e1y / l1) * side;
      const n1y = (e1x / l1) * side;
      const n2x = (-e2y / l2) * side;
      const n2y = (e2x / l2) * side;
      let bx = n1x + n2x;
      let by = n1y + n2y;
      const bl = Math.hypot(bx, by);
      if (bl > 1e-6) {
        bx /= bl;
        by /= bl;
      } else {
        bx = n1x;
        by = n1y;
      }
      offsets[i] = [bx * 0.002, by * 0.002];
    }
    for (let i = 0; i < n; i++) {
      const off = offsets[i];
      if (off) {
        ring[i] = [ring[i][0] + off[0], ring[i][1] + off[1]];
      }
    }
  };

  for (const poly of polygons) {
    nudgeRingPinches(poly.outer, true);
    for (const h of poly.holes) {
      nudgeRingPinches(h, false);
    }
  }

  return {
    plaqueWidthMm,
    plaqueDepthMm,
    polygons,
  };
}
