import earcut from 'earcut';
import { projectGeoToLocalUV } from '../geoRotation';
import type { GeoBounds, GpxTrack, MapMarker } from '../types';

export interface RibbonSegmentMesh {
  trackIdx: number;
  positions: Float32Array;
  indices: Uint32Array;
  /** Normalized terrain elevation (0..1) per vertex, used for neutral/wood shading */
  elevNorms: Float32Array;
  /** 2 inside paint-pen groove channel, 1 on top crown/rim, 0 on flanks/fillet/skirt */
  isCrown: Uint8Array;
}

export interface RibbonBuildResult {
  segments: RibbonSegmentMesh[];
  gpxCoverageCount: number;
  totalVertices: number;
  totalTriangles: number;
}

interface Pt2 {
  x: number;
  y: number;
}

interface ProfilePoint {
  u: number;
  h: number;
  buried: boolean;
  crown: 0 | 1 | 2;
}

/** Exact tangent of 30° draft angle from vertical (horizontal run per mm of vertical rise) */
const DRAFT_TAN_30 = Math.tan(Math.PI / 6); // ~0.57735

/**
 * Builds a symmetric 15-point rounded ridge profile with a guaranteed >= 30° draft angle
 * from vertical on all outer flanks so the CNC cutter never rubs or undercuts.
 */
function buildRoundedProfile(
  ridgeWidthMm: number,
  ridgeHeightMm: number
): { profile: ProfilePoint[]; hw: number } {
  const h = Math.max(0.1, ridgeHeightMm);
  const flankRunMm = 0.91 * h * DRAFT_TAN_30;
  const crownMm = Math.max(0.24, ridgeWidthMm * 0.5 - flankRunMm);
  const baseHw = Math.max(ridgeWidthMm * 0.5, crownMm + flankRunMm + 0.06);

  const uCrownMid = (crownMm * 0.5) / baseHw;
  const uCrownEdge = crownMm / baseHw;
  const uFlankUpper = (crownMm + (0.91 - 0.55) * h * DRAFT_TAN_30) / baseHw;
  const uFlankLower = (crownMm + (0.91 - 0.22) * h * DRAFT_TAN_30) / baseHw;
  const uFillet = (crownMm + (0.91 - 0.06) * h * DRAFT_TAN_30) / baseHw;

  return {
    hw: baseHw,
    profile: [
      { u: -1.08, h: 0.0, buried: true, crown: 0 },
      { u: -1.0, h: 0.0, buried: false, crown: 0 },
      { u: -uFillet, h: 0.06, buried: false, crown: 0 },
      { u: -uFlankLower, h: 0.22, buried: false, crown: 0 },
      { u: -uFlankUpper, h: 0.55, buried: false, crown: 0 },
      { u: -uCrownEdge, h: 0.91, buried: false, crown: 1 },
      { u: -uCrownMid, h: 0.985, buried: false, crown: 1 },
      { u: 0.0, h: 1.0, buried: false, crown: 1 },
      { u: uCrownMid, h: 0.985, buried: false, crown: 1 },
      { u: uCrownEdge, h: 0.91, buried: false, crown: 1 },
      { u: uFlankUpper, h: 0.55, buried: false, crown: 0 },
      { u: uFlankLower, h: 0.22, buried: false, crown: 0 },
      { u: uFillet, h: 0.06, buried: false, crown: 0 },
      { u: 1.0, h: 0.0, buried: false, crown: 0 },
      { u: 1.08, h: 0.0, buried: true, crown: 0 },
    ],
  };
}

/**
 * Builds a symmetric 15-point cross-section with a recessed center channel for paint-pen fill,
 * configurable raised lip width on each side, and an exact 30° draft angle on both the inner
 * groove walls and the outer flanks for CNC cutter clearance.
 */
function buildGroovedProfile(
  ridgeWidthMm: number,
  ridgeHeightMm: number,
  grooveWidthMm: number,
  grooveDepthMm: number,
  lipWidthMm: number
): { profile: ProfilePoint[]; hw: number } {
  const h = Math.max(0.1, ridgeHeightMm);
  const clampedDepth = Math.min(Math.max(0.1, grooveDepthMm), h * 0.85);
  const grooveFloorH = Math.max(0.12, 1.0 - clampedDepth / h);

  const grooveTopMm = Math.max(0.2, grooveWidthMm * 0.5);
  // 30° draft angle inward on the paint-pen channel walls
  const grooveBotMm = Math.max(0.04, grooveTopMm - clampedDepth * DRAFT_TAN_30);
  const lipMm = Math.max(0.2, lipWidthMm);
  const rimOuterMm = grooveTopMm + lipMm;

  // 30° draft angle outward on the outer ridge flanks
  const flankRunMm = h * DRAFT_TAN_30;
  const baseHw = Math.max(ridgeWidthMm * 0.5, rimOuterMm + flankRunMm);
  const actualFlankRun = Math.max(flankRunMm, baseHw - rimOuterMm);

  const grooveBotU = grooveBotMm / baseHw;
  const grooveTopU = grooveTopMm / baseHw;
  const rimOuterU = rimOuterMm / baseHw;
  const flankMidU = (rimOuterMm + actualFlankRun * 0.48) / baseHw;
  const filletU = (rimOuterMm + actualFlankRun * 0.84) / baseHw;

  return {
    hw: baseHw,
    profile: [
      { u: -1.08, h: 0.0, buried: true, crown: 0 },
      { u: -1.0, h: 0.0, buried: false, crown: 0 },
      { u: -filletU, h: 0.16, buried: false, crown: 0 },
      { u: -flankMidU, h: 0.52, buried: false, crown: 0 },
      { u: -rimOuterU, h: 1.0, buried: false, crown: 1 },
      { u: -grooveTopU, h: 1.0, buried: false, crown: 1 },
      { u: -grooveBotU, h: grooveFloorH, buried: false, crown: 2 },
      { u: 0.0, h: grooveFloorH, buried: false, crown: 2 },
      { u: grooveBotU, h: grooveFloorH, buried: false, crown: 2 },
      { u: grooveTopU, h: 1.0, buried: false, crown: 1 },
      { u: rimOuterU, h: 1.0, buried: false, crown: 1 },
      { u: flankMidU, h: 0.52, buried: false, crown: 0 },
      { u: filletU, h: 0.16, buried: false, crown: 0 },
      { u: 1.0, h: 0.0, buried: false, crown: 0 },
      { u: 1.08, h: 0.0, buried: true, crown: 0 },
    ],
  };
}

/**
 * Evaluates the symmetric radial height & crown classification of a ProfilePoint[] at radial distance r in [0, 1].
 * Used to revolve both the rounded ridge and the paint-groove rim wall cleanly around both ends of each track.
 */
function evalProfileRadial(
  profile: ReadonlyArray<ProfilePoint>,
  r: number
): { h: number; crown: 0 | 1 | 2 } {
  const halfStart = Math.floor(profile.length / 2);
  const clampedR = Math.max(0, Math.min(1, r));
  let prev = profile[halfStart];
  for (let k = halfStart + 1; k < profile.length; k++) {
    const cur = profile[k];
    if (cur.buried) break;
    if (clampedR <= cur.u + 1e-6) {
      const span = Math.max(1e-6, cur.u - prev.u);
      const t = Math.max(0, Math.min(1, (clampedR - prev.u) / span));
      const h = prev.h + (cur.h - prev.h) * t;
      const crown: 0 | 1 | 2 = t < 0.5 ? prev.crown : cur.crown;
      return { h, crown };
    }
    prev = cur;
  }
  return { h: 0, crown: 0 };
}

/**
 * Returns monotonically increasing sin(theta) ring positions in (0, 1) for semicircular rounded endcaps.
 * When grooved, aligns ring stops with the groove wall & outer rim so the paint-pen channel is crisply capped.
 */
function buildCapSinSteps(profile: ReadonlyArray<ProfilePoint>, grooveEnabled: boolean): number[] {
  if (!grooveEnabled) {
    return [0.22, 0.42, 0.6, 0.76, 0.88, 0.96, 0.996];
  }
  const halfStart = Math.floor(profile.length / 2);
  const stops: number[] = [];
  for (let k = halfStart + 1; k < profile.length; k++) {
    const pt = profile[k];
    if (pt.buried || pt.u >= 0.995) continue;
    stops.push(pt.u);
  }
  stops.push(0.96, 0.996);
  // Deduplicate and keep strictly ascending
  const out: number[] = [];
  for (const s of stops.sort((a, b) => a - b)) {
    if (out.length === 0 || s - out[out.length - 1] > 0.015) {
      out.push(s);
    }
  }
  return out;
}

/**
 * Triangulates any simple (including concave/grooved) 2D cross-section profile using earcut.
 * Returns index triples oriented CCW in (u, z) — which matches the Start Cap (-T outward normal).
 * Reversing each triple (a, c, b) matches the End Cap (+T outward normal).
 */
function triangulateProfileCap(
  profile: ReadonlyArray<ProfilePoint>,
  ridgeWidthMm: number,
  ridgeHeightMm: number
): number[] {
  const hw = Math.max(0.1, ridgeWidthMm * 0.5);
  const coords: number[] = new Array(profile.length * 2);
  for (let k = 0; k < profile.length; k++) {
    coords[k * 2] = profile[k].u * hw;
    coords[k * 2 + 1] = profile[k].buried ? -0.6 : profile[k].h * ridgeHeightMm;
  }
  const tris = earcut(coords);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i];
    const b = tris[i + 1];
    const c = tris[i + 2];
    const u0 = coords[a * 2];
    const z0 = coords[a * 2 + 1];
    const u1 = coords[b * 2];
    const z1 = coords[b * 2 + 1];
    const u2 = coords[c * 2];
    const z2 = coords[c * 2 + 1];
    const area2 = (u1 - u0) * (z2 - z0) - (z1 - z0) * (u2 - u0);
    if (area2 < 0) {
      tris[i + 1] = c;
      tris[i + 2] = b;
    }
  }
  return tris;
}

/**
 * Liang-Barsky line segment clipper against axis-aligned rectangle [minX, maxX] x [minY, maxY].
 */
function clipSegmentToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): [Pt2, Pt2] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [x0 - minX, maxX - x0, y0 - minY, maxY - y0];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  return [
    { x: x0 + t0 * dx, y: y0 + t0 * dy },
    { x: x0 + t1 * dx, y: y0 + t1 * dy },
  ];
}

/**
 * Clip a polyline in mm coordinates against the inner window rectangle, splitting into
 * contiguous sub-polylines wherever the track exits and re-enters the bounds.
 */
function clipPolylineToRect(
  pts: Pt2[],
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): Pt2[][] {
  const out: Pt2[][] = [];
  let current: Pt2[] = [];

  for (let i = 1; i < pts.length; i++) {
    const clipped = clipSegmentToRect(
      pts[i - 1].x,
      pts[i - 1].y,
      pts[i].x,
      pts[i].y,
      minX,
      maxX,
      minY,
      maxY
    );
    if (!clipped) {
      if (current.length >= 2) out.push(current);
      current = [];
      continue;
    }

    const [a, b] = clipped;
    if (current.length === 0) {
      current.push(a, b);
    } else {
      const last = current[current.length - 1];
      const gap = Math.hypot(a.x - last.x, a.y - last.y);
      if (gap > 1e-3) {
        if (current.length >= 2) out.push(current);
        current = [a, b];
      } else {
        current.push(b);
      }
    }
  }
  if (current.length >= 2) out.push(current);
  return out;
}

/** Remove consecutive near-duplicate points (GPS stationary jitter). */
function deduplicatePolyline(pts: Pt2[], minDistMm: number): Pt2[] {
  if (pts.length <= 2) return pts;
  const minSq = minDistMm * minDistMm;
  const res: Pt2[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = res[res.length - 1];
    const dx = pts[i].x - prev.x;
    const dy = pts[i].y - prev.y;
    if (dx * dx + dy * dy >= minSq) {
      res.push(pts[i]);
    }
  }
  const last = pts[pts.length - 1];
  const prev = res[res.length - 1];
  if (Math.hypot(last.x - prev.x, last.y - prev.y) > 1e-4) {
    res.push(last);
  }
  return res;
}

/** Ramer-Douglas-Peucker simplification in mm space to strip GPS micro-zig-zags. */
function simplifyRdp(pts: Pt2[], epsilonMm: number): Pt2[] {
  if (pts.length <= 2 || epsilonMm <= 0) return pts;
  const epsSq = epsilonMm * epsilonMm;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;

    const ax = pts[start].x;
    const ay = pts[start].y;
    const bx = pts[end].x;
    const by = pts[end].y;
    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    let maxDistSq = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const px = pts[i].x;
      const py = pts[i].y;
      let dSq: number;
      if (abLenSq < 1e-12) {
        dSq = (px - ax) * (px - ax) + (py - ay) * (py - ay);
      } else {
        const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq));
        const cx = ax + t * abx;
        const cy = ay + t * aby;
        dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      }
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > epsSq && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: Pt2[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

/** Chaikin corner-cutting pass for extra-smooth curves at higher smoothing levels. */
function chaikinPass(pts: Pt2[]): Pt2[] {
  if (pts.length <= 2) return pts;
  const out: Pt2[] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    out.push(
      { x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y },
      { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y }
    );
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Evaluate a Centripetal Catmull-Rom spline (alpha = 0.5, loop-free & overshoot-free)
 * between p1 and p2 at parameter t in [t1, t2].
 */
function evalCentripetalCatmullRom(
  p0: Pt2,
  p1: Pt2,
  p2: Pt2,
  p3: Pt2,
  samples: number
): Pt2[] {
  const distPow = (a: Pt2, b: Pt2) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    return Math.pow(Math.max(d, 1e-4), 0.5);
  };

  const t0 = 0;
  const t1 = t0 + distPow(p0, p1);
  const t2 = t1 + distPow(p1, p2);
  const t3 = t2 + distPow(p2, p3);

  const out: Pt2[] = [];
  for (let s = 0; s < samples; s++) {
    const t = t1 + ((t2 - t1) * s) / samples;

    const a1x = ((t1 - t) / (t1 - t0)) * p0.x + ((t - t0) / (t1 - t0)) * p1.x;
    const a1y = ((t1 - t) / (t1 - t0)) * p0.y + ((t - t0) / (t1 - t0)) * p1.y;
    const a2x = ((t2 - t) / (t2 - t1)) * p1.x + ((t - t1) / (t2 - t1)) * p2.x;
    const a2y = ((t2 - t) / (t2 - t1)) * p1.y + ((t - t1) / (t2 - t1)) * p2.y;
    const a3x = ((t3 - t) / (t3 - t2)) * p2.x + ((t - t2) / (t3 - t2)) * p3.x;
    const a3y = ((t3 - t) / (t3 - t2)) * p2.y + ((t - t2) / (t3 - t2)) * p3.y;

    const b1x = ((t2 - t) / (t2 - t0)) * a1x + ((t - t0) / (t2 - t0)) * a2x;
    const b1y = ((t2 - t) / (t2 - t0)) * a1y + ((t - t0) / (t2 - t0)) * a2y;
    const b2x = ((t3 - t) / (t3 - t1)) * a2x + ((t - t1) / (t3 - t1)) * a3x;
    const b2y = ((t3 - t) / (t3 - t1)) * a2y + ((t - t1) / (t3 - t1)) * a3y;

    const cx = ((t2 - t) / (t2 - t1)) * b1x + ((t - t1) / (t2 - t1)) * b2x;
    const cy = ((t2 - t) / (t2 - t1)) * b1y + ((t - t1) / (t2 - t1)) * b2y;
    out.push({ x: cx, y: cy });
  }
  return out;
}

/**
 * Resample any polyline at uniform arc-length intervals (`stepMm`) for clean mesh topology.
 */
function resampleUniform(dense: Pt2[], stepMm: number): Pt2[] {
  if (dense.length < 2) return [];
  const cumLen = new Float64Array(dense.length);
  for (let i = 1; i < dense.length; i++) {
    cumLen[i] =
      cumLen[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y);
  }
  const totalLen = cumLen[dense.length - 1];
  if (totalLen < 0.2) return [];

  const numSteps = Math.max(2, Math.round(totalLen / stepMm));
  const actualStep = totalLen / numSteps;
  const resampled: Pt2[] = [dense[0]];

  let cursor = 1;
  for (let s = 1; s < numSteps; s++) {
    const target = s * actualStep;
    while (cursor < dense.length - 1 && cumLen[cursor] < target) {
      cursor++;
    }
    const prevLen = cumLen[cursor - 1];
    const segLen = Math.max(1e-9, cumLen[cursor] - prevLen);
    const t = Math.max(0, Math.min(1, (target - prevLen) / segLen));
    resampled.push({
      x: dense[cursor - 1].x + (dense[cursor].x - dense[cursor - 1].x) * t,
      y: dense[cursor - 1].y + (dense[cursor].y - dense[cursor - 1].y) * t,
    });
  }
  resampled.push(dense[dense.length - 1]);
  return resampled;
}

/**
 * Smooth a polyline according to `smoothing` (0 = Off / raw polyline, 1..10 = increasing spline smoothing),
 * then resample at uniform arc-length intervals (`stepMm`).
 */
function smoothAndResamplePolyline(rawPts: Pt2[], stepMm: number, smoothing: number): Pt2[] {
  const s = Math.max(0, Math.min(10, smoothing));

  if (s <= 0) {
    // Smoothing Off: preserve exact raw GPX polyline, only stripping coincident duplicates
    const dedup = deduplicatePolyline(rawPts, 0.04);
    if (dedup.length < 2) return [];
    return resampleUniform(dedup, stepMm);
  }

  const sNorm = s / 10; // 0.1 .. 1.0
  const dedupDist = 0.08 + sNorm * 0.55;
  const rdpEps = 0.06 + sNorm * sNorm * 1.15;

  const dedup = deduplicatePolyline(rawPts, dedupDist);
  if (dedup.length < 2) return [];
  let ctrl = simplifyRdp(dedup, rdpEps);
  if (ctrl.length < 2) return [];

  // Extra Chaikin corner softening at higher smoothing settings
  if (s >= 6) ctrl = chaikinPass(ctrl);
  if (s >= 9) ctrl = chaikinPass(ctrl);

  // Build dense Centripetal Catmull-Rom spline curve
  const dense: Pt2[] = [];
  if (ctrl.length === 2) {
    dense.push(ctrl[0], ctrl[1]);
  } else {
    for (let i = 0; i < ctrl.length - 1; i++) {
      const p1 = ctrl[i];
      const p2 = ctrl[i + 1];
      const p0 = i > 0 ? ctrl[i - 1] : { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y };
      const p3 =
        i < ctrl.length - 2 ? ctrl[i + 2] : { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y };
      const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const samples = Math.max(2, Math.min(48, Math.ceil(segLen / (stepMm * 0.5))));
      const sub = evalCentripetalCatmullRom(p0, p1, p2, p3, samples);
      for (const pt of sub) dense.push(pt);
    }
    dense.push(ctrl[ctrl.length - 1]);
  }

  return resampleUniform(dense, stepMm);
}

/** Bilinear sample of a row-major terrain grid (`r=0` at `y=printDepthMm`, `c=0` at `x=0`). */
function sampleGridBilinear(
  arr: Float32Array,
  cols: number,
  rows: number,
  x: number,
  y: number,
  printWidthMm: number,
  printDepthMm: number
): number {
  const fx = Math.max(0, Math.min(cols - 1, (x / printWidthMm) * (cols - 1)));
  const fy = Math.max(0, Math.min(rows - 1, ((printDepthMm - y) / printDepthMm) * (rows - 1)));
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(cols - 1, c0 + 1);
  const r1 = Math.min(rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const v00 = arr[r0 * cols + c0];
  const v10 = arr[r0 * cols + c1];
  const v01 = arr[r1 * cols + c0];
  const v11 = arr[r1 * cols + c1];
  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}

/** 1D Gaussian smooth along spline Z values to prevent single-cell DEM dips from notching the ridge. */
function smoothZProfile(zArr: Float32Array, passes: number): Float32Array {
  let src = new Float32Array(zArr);
  if (passes <= 0) return src;
  let dst = new Float32Array(zArr.length);
  for (let p = 0; p < passes; p++) {
    dst[0] = src[0];
    dst[src.length - 1] = src[src.length - 1];
    for (let i = 1; i < src.length - 1; i++) {
      dst[i] = 0.25 * src[i - 1] + 0.5 * src[i] + 0.25 * src[i + 1];
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  return src;
}

interface ExclusionCircle {
  cx: number;
  cy: number;
  r: number;
}

/**
 * Splits a 2D polyline around circular marker exclusion zones so GPX tracks are cleanly
 * interrupted where a brass ball socket, peg hole, or marker sits, with rounded/capped ends on both sides.
 */
function clipPolylineOutsideCircles(
  initialPoly: Pt2[],
  circles: ReadonlyArray<ExclusionCircle>
): Pt2[][] {
  let polys: Pt2[][] = [initialPoly];
  if (circles.length === 0) return polys;

  const pushPt = (arr: Pt2[], x: number, y: number) => {
    const last = arr[arr.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) > 1e-4) {
      arr.push({ x, y });
    }
  };

  for (const circle of circles) {
    const { cx, cy, r } = circle;
    const rSq = r * r;
    const nextPolys: Pt2[][] = [];

    for (const poly of polys) {
      if (poly.length < 2) continue;
      let current: Pt2[] = [];

      const flush = () => {
        if (current.length >= 2) {
          let totalLen = 0;
          for (let k = 1; k < current.length; k++) {
            totalLen += Math.hypot(current[k].x - current[k - 1].x, current[k].y - current[k - 1].y);
          }
          if (totalLen >= 0.25) nextPolys.push(current);
        }
        current = [];
      };

      for (let i = 0; i < poly.length - 1; i++) {
        const a = poly[i];
        const b = poly[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const fx = a.x - cx;
        const fy = a.y - cy;
        const A = dx * dx + dy * dy;
        const C = fx * fx + fy * fy - rSq;

        if (A < 1e-12) {
          if (C >= 0) pushPt(current, a.x, a.y);
          continue;
        }

        const B = 2 * (fx * dx + fy * dy);
        const disc = B * B - 4 * A * C;

        if (disc <= 0) {
          if (C >= 0) {
            pushPt(current, a.x, a.y);
            pushPt(current, b.x, b.y);
          } else {
            flush();
          }
          continue;
        }

        const sqrtD = Math.sqrt(disc);
        const t1 = (-B - sqrtD) / (2 * A);
        const t2 = (-B + sqrtD) / (2 * A);

        // Segment entirely outside the circle
        if (t2 <= 0 || t1 >= 1) {
          pushPt(current, a.x, a.y);
          pushPt(current, b.x, b.y);
          continue;
        }

        // Segment entirely inside the circle
        if (t1 <= 0 && t2 >= 1) {
          flush();
          continue;
        }

        // First outside portion [0, t1]
        if (t1 > 0) {
          pushPt(current, a.x, a.y);
          pushPt(current, a.x + dx * t1, a.y + dy * t1);
          flush();
        } else {
          flush();
        }

        // Second outside portion [t2, 1]
        if (t2 < 1) {
          pushPt(current, a.x + dx * t2, a.y + dy * t2);
          pushPt(current, b.x, b.y);
        }
      }
      flush();
    }
    polys = nextPolys;
    if (polys.length === 0) break;
  }

  return polys;
}

/**
 * Generates watertight, outward-winding 3D swept ridge shells with a gently rounded top
 * and concave bottom fillet along smoothed GPX tracks.
 */
export function buildGpxRibbonMeshes(params: {
  tracks: GpxTrack[];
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
  plaqueMinY?: number;
  heightsMm: Float32Array;
  elevNorm: Float32Array;
  ridgeWidthMm: number;
  ridgeHeightMm: number;
  smoothing: number;
  maxAllowedZ: number;
  grooveEnabled?: boolean;
  grooveWidthMm?: number;
  grooveDepthMm?: number;
  grooveLipMm?: number;
  markers?: MapMarker[];
}): RibbonBuildResult {
  const {
    tracks,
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
    plaqueMinY = 0,
    heightsMm,
    elevNorm,
    ridgeWidthMm,
    ridgeHeightMm,
    smoothing,
    maxAllowedZ,
    grooveEnabled = false,
    grooveWidthMm = 1.0,
    grooveDepthMm = 0.5,
    grooveLipMm = 0.6,
    markers = [],
  } = params;

  const segments: RibbonSegmentMesh[] = [];
  let gpxCoverageCount = 0;
  let totalVertices = 0;
  let totalTriangles = 0;

  if (ridgeWidthMm <= 0 || ridgeHeightMm <= 0) {
    return { segments, gpxCoverageCount, totalVertices, totalTriangles };
  }

  const lonSpan = bounds.east - bounds.west;
  const latSpan = bounds.north - bounds.south;
  if (lonSpan <= 0 || latSpan <= 0) {
    return { segments, gpxCoverageCount, totalVertices, totalTriangles };
  }

  const builtProfile = grooveEnabled
    ? buildGroovedProfile(ridgeWidthMm, ridgeHeightMm, grooveWidthMm, grooveDepthMm, grooveLipMm)
    : buildRoundedProfile(ridgeWidthMm, ridgeHeightMm);
  const activeProfile = builtProfile.profile;
  const hw = builtProfile.hw;
  const profileCount = activeProfile.length;
  const capSinSteps = buildCapSinSteps(activeProfile, Boolean(grooveEnabled));
  const capRingCount = capSinSteps.length;
  const capTris = triangulateProfileCap(activeProfile, hw * 2, ridgeHeightMm);
  const capTrisPerEnd = capTris.length / 3;

  const innerW = Math.max(10, innerMaxX - innerMinX);
  const innerD = Math.max(10, innerMaxY - innerMinY);

  const stepMm = Math.min(0.45, Math.max(0.24, hw * 0.44));
  const zSmoothPasses = smoothing <= 0 ? 0 : Math.min(6, Math.max(1, Math.round(smoothing * 0.55)));

  // Project placed markers into physical XY exclusion circles (markerRadius + ridgeHalfWidth + 0 mm)
  const markerExclusions: ExclusionCircle[] = [];
  for (const m of markers) {
    const { u, v } = projectGeoToLocalUV(m.lat, m.lon, bounds, rotationDeg);
    if (u < -0.1 || u > 1.1 || v < -0.1 || v > 1.1) continue;
    markerExclusions.push({
      cx: innerMinX + u * innerW,
      cy: innerMinY + v * innerD,
      r: Math.max(0.75, m.diameterMm * 0.5) + hw,
    });
  }

  // Inset clip box slightly so the ribbon fillet, rounded endcaps & skirt stay strictly inside stock, frame, and above label plaque
  const effectiveMinY = Math.max(innerMinY, plaqueMinY);
  const clipMargin = Math.min(hw * 1.05, Math.min(innerW, innerD) * 0.08);
  const clipMinX = innerMinX + clipMargin;
  const clipMaxX = innerMaxX - clipMargin;
  const clipMinY = effectiveMinY + clipMargin;
  const clipMaxY = innerMaxY - clipMargin;

  // Hard clamp for outer vertices so nothing ever protrudes past the stock boundary
  const clampMinX = Math.max(0.05, innerMinX);
  const clampMaxX = Math.min(printWidthMm - 0.05, innerMaxX);
  const clampMinY = Math.max(0.05, effectiveMinY);
  const clampMaxY = Math.min(printDepthMm - 0.05, innerMaxY);

  const clampX = (x: number) => Math.max(clampMinX, Math.min(clampMaxX, x));
  const clampY = (y: number) => Math.max(clampMinY, Math.min(clampMaxY, y));

  for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
    const track = tracks[tIdx];
    if (!track.visible) continue;

    let trackHasGeometry = false;

    for (const seg of track.segments) {
      if (seg.length < 2) continue;

      const projected: Pt2[] = new Array(seg.length);
      for (let i = 0; i < seg.length; i++) {
        const { u, v } = projectGeoToLocalUV(seg[i].lat, seg[i].lon, bounds, rotationDeg);
        projected[i] = {
          x: innerMinX + u * innerW,
          y: innerMinY + v * innerD,
        };
      }

      const clippedPolylines = clipPolylineToRect(
        projected,
        clipMinX,
        clipMaxX,
        clipMinY,
        clipMaxY
      );

      for (const poly of clippedPolylines) {
        const baseSpline = smoothAndResamplePolyline(poly, stepMm, smoothing);
        if (baseSpline.length < 2) continue;

        const interruptedSplines =
          markerExclusions.length > 0
            ? clipPolylineOutsideCircles(baseSpline, markerExclusions)
            : [baseSpline];

        for (const spline of interruptedSplines) {
          if (spline.length < 2) continue;

          const n = spline.length;
        const totalRings = n + capRingCount * 2;

        const rawCenterZ = new Float32Array(n);
        const centerElevNorm = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          rawCenterZ[i] = sampleGridBilinear(
            heightsMm,
            cols,
            rows,
            spline[i].x,
            spline[i].y,
            printWidthMm,
            printDepthMm
          );
          centerElevNorm[i] = sampleGridBilinear(
            elevNorm,
            cols,
            rows,
            spline[i].x,
            spline[i].y,
            printWidthMm,
            printDepthMm
          );
        }
        const smoothCenterZ = smoothZProfile(rawCenterZ, zSmoothPasses);

        const vertCount = totalRings * profileCount;
        const triCount = (totalRings - 1) * profileCount * 2 + capTrisPerEnd * 2;

        const positions = new Float32Array(vertCount * 3);
        const indices = new Uint32Array(triCount * 3);
        const elevNorms = new Float32Array(vertCount);
        const isCrown = new Uint8Array(vertCount);

        // Helper to write a semicircular rounded/groove-capped endcap ring at ringIndex
        const writeCapRing = (
          ringIndex: number,
          endX: number,
          endY: number,
          endZ: number,
          endEn: number,
          outTx: number,
          outTy: number,
          rx: number,
          ry: number,
          sinT: number
        ) => {
          const cosT = Math.sqrt(Math.max(0.0025, 1 - sinT * sinT));
          const cx = clampX(endX + outTx * (hw * sinT));
          const cy = clampY(endY + outTy * (hw * sinT));
          const localHw = hw * cosT;
          const baseV = ringIndex * profileCount;

          for (let k = 0; k < profileCount; k++) {
            const prof = activeProfile[k];
            const vx = clampX(cx + rx * (prof.u * localHw));
            const vy = clampY(cy + ry * (prof.u * localHw));
            const groundZ = sampleGridBilinear(
              heightsMm,
              cols,
              rows,
              vx,
              vy,
              printWidthMm,
              printDepthMm
            );

            let vz: number;
            let crownVal: 0 | 1 | 2 = 0;
            if (prof.buried) {
              vz = Math.max(0.3, Math.min(groundZ - 1.2, endZ - 0.6));
            } else {
              const rNorm = Math.min(1, Math.hypot(sinT, Math.abs(prof.u) * cosT));
              const evalPt = evalProfileRadial(activeProfile, rNorm);
              crownVal = evalPt.crown;
              const refZ = groundZ * (1 - evalPt.h * 0.65) + endZ * (evalPt.h * 0.65);
              vz = Math.min(maxAllowedZ, Math.max(0.45, refZ + evalPt.h * ridgeHeightMm));
            }

            const vIdx = baseV + k;
            positions[vIdx * 3] = vx;
            positions[vIdx * 3 + 1] = vy;
            positions[vIdx * 3 + 2] = vz;
            elevNorms[vIdx] = endEn;
            isCrown[vIdx] = crownVal;
          }
        };

        // Start tangent (pointing from spline[0] -> spline[1])
        let sTx = spline[1].x - spline[0].x;
        let sTy = spline[1].y - spline[0].y;
        const sLen = Math.hypot(sTx, sTy) || 1;
        sTx /= sLen;
        sTy /= sLen;
        const sRx = sTy;
        const sRy = -sTx;

        // Start cap rings: outermost tip (ring 0) inward toward spline[0] (ring capRingCount - 1)
        for (let s = 0; s < capRingCount; s++) {
          const sinT = capSinSteps[capRingCount - 1 - s];
          writeCapRing(
            s,
            spline[0].x,
            spline[0].y,
            smoothCenterZ[0],
            centerElevNorm[0],
            -sTx,
            -sTy,
            sRx,
            sRy,
            sinT
          );
        }

        // Main swept spline rings (ring indices capRingCount .. capRingCount + n - 1)
        for (let i = 0; i < n; i++) {
          const prev = spline[i > 0 ? i - 1 : 0];
          const next = spline[i < n - 1 ? i + 1 : n - 1];
          let tx = next.x - prev.x;
          let ty = next.y - prev.y;
          const tLen = Math.hypot(tx, ty) || 1;
          tx /= tLen;
          ty /= tLen;

          // Right-hand perpendicular in XY plane: T x (+Z) = (ty, -tx)
          const rx = ty;
          const ry = -tx;

          const cx = spline[i].x;
          const cy = spline[i].y;
          const cz = smoothCenterZ[i];
          const en = centerElevNorm[i];

          const leftEdgeX = clampX(cx - rx * hw);
          const leftEdgeY = clampY(cy - ry * hw);
          const rightEdgeX = clampX(cx + rx * hw);
          const rightEdgeY = clampY(cy + ry * hw);

          const leftTerrainZ = sampleGridBilinear(
            heightsMm,
            cols,
            rows,
            leftEdgeX,
            leftEdgeY,
            printWidthMm,
            printDepthMm
          );
          const rightTerrainZ = sampleGridBilinear(
            heightsMm,
            cols,
            rows,
            rightEdgeX,
            rightEdgeY,
            printWidthMm,
            printDepthMm
          );

          const baseV = (capRingCount + i) * profileCount;
          for (let k = 0; k < profileCount; k++) {
            const prof = activeProfile[k];
            const vx = clampX(cx + rx * (prof.u * hw));
            const vy = clampY(cy + ry * (prof.u * hw));

            // Interpolate local ground surface across the cross-section so the bottom fillet hugs side-slopes
            const uClamped = Math.max(-1, Math.min(1, prof.u));
            const groundZ =
              uClamped < 0
                ? cz + (leftTerrainZ - cz) * -uClamped
                : cz + (rightTerrainZ - cz) * uClamped;

            let vz: number;
            if (prof.buried) {
              vz = Math.max(0.3, Math.min(groundZ - 1.2, cz - 0.6));
            } else {
              // Blend groundZ smoothly toward centerZ as we climb up to the crown so the top stays level
              const refZ = groundZ * (1 - prof.h * 0.65) + cz * (prof.h * 0.65);
              vz = Math.min(maxAllowedZ, Math.max(0.45, refZ + prof.h * ridgeHeightMm));
            }

            const vIdx = baseV + k;
            positions[vIdx * 3] = vx;
            positions[vIdx * 3 + 1] = vy;
            positions[vIdx * 3 + 2] = vz;
            elevNorms[vIdx] = en;
            isCrown[vIdx] = prof.crown;
          }
        }

        // End tangent (pointing from spline[n - 2] -> spline[n - 1])
        let eTx = spline[n - 1].x - spline[n - 2].x;
        let eTy = spline[n - 1].y - spline[n - 2].y;
        const eLen = Math.hypot(eTx, eTy) || 1;
        eTx /= eLen;
        eTy /= eLen;
        const eRx = eTy;
        const eRy = -eTx;

        // End cap rings: outward from spline[n - 1] to outermost tip (ring totalRings - 1)
        for (let s = 0; s < capRingCount; s++) {
          const sinT = capSinSteps[s];
          writeCapRing(
            capRingCount + n + s,
            spline[n - 1].x,
            spline[n - 1].y,
            smoothCenterZ[n - 1],
            centerElevNorm[n - 1],
            eTx,
            eTy,
            eRx,
            eRy,
            sinT
          );
        }

        let cursor = 0;

        // Longitudinal quad strips around the closed profile ring (including both rounded endcaps)
        for (let i = 0; i < totalRings - 1; i++) {
          const aBase = i * profileCount;
          const bBase = (i + 1) * profileCount;
          for (let side = 0; side < profileCount; side++) {
            const sNext = (side + 1) % profileCount;
            const a0 = aBase + side;
            const a1 = aBase + sNext;
            const b0 = bBase + side;
            const b1 = bBase + sNext;

            indices[cursor++] = a0;
            indices[cursor++] = a1;
            indices[cursor++] = b1;

            indices[cursor++] = a0;
            indices[cursor++] = b1;
            indices[cursor++] = b0;
          }
        }

        // Start tip closure (outward normal = -T) via earcut triangulation of the 2D profile
        for (let t = 0; t < capTris.length; t += 3) {
          indices[cursor++] = capTris[t];
          indices[cursor++] = capTris[t + 1];
          indices[cursor++] = capTris[t + 2];
        }

        // End tip closure (outward normal = +T) — reversed winding
        const eBase = (totalRings - 1) * profileCount;
        for (let t = 0; t < capTris.length; t += 3) {
          indices[cursor++] = eBase + capTris[t];
          indices[cursor++] = eBase + capTris[t + 2];
          indices[cursor++] = eBase + capTris[t + 1];
        }

        segments.push({
          trackIdx: tIdx,
          positions,
          indices,
          elevNorms,
          isCrown,
        });

          trackHasGeometry = true;
          totalVertices += vertCount;
          totalTriangles += triCount;
        }
      }
    }

    if (trackHasGeometry) gpxCoverageCount++;
  }

  return { segments, gpxCoverageCount, totalVertices, totalTriangles };
}
