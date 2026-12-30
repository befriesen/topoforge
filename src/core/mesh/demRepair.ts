import { projectGeoToLocalUV } from '../geoRotation';
import type { DemHealStroke, GeoBounds } from '../types';

/**
 * 2-pass median-outlier despike filter:
 * Detects isolated 1–2 pixel LiDAR spikes or nodata pits whose elevation deviates far
 * beyond the local 3×3 neighborhood's median & MAD, replacing them with the neighborhood median
 * while leaving real ridges, cliffs, and peaks completely sharp.
 */
export function applyAutoDespike(src: Float32Array, cols: number, rows: number): Float32Array {
  let cur = new Float32Array(src);
  if (cols < 3 || rows < 3) return cur;

  const next = new Float32Array(src.length);
  const nb = new Float32Array(8);
  const dev = new Float32Array(8);

  for (let pass = 0; pass < 2; pass++) {
    next.set(cur);
    for (let r = 1; r < rows - 1; r++) {
      const rowOff = r * cols;
      const upOff = (r - 1) * cols;
      const dnOff = (r + 1) * cols;
      for (let c = 1; c < cols - 1; c++) {
        const val = cur[rowOff + c];
        nb[0] = cur[upOff + c - 1];
        nb[1] = cur[upOff + c];
        nb[2] = cur[upOff + c + 1];
        nb[3] = cur[rowOff + c - 1];
        nb[4] = cur[rowOff + c + 1];
        nb[5] = cur[dnOff + c - 1];
        nb[6] = cur[dnOff + c];
        nb[7] = cur[dnOff + c + 1];
        nb.sort();

        const med = (nb[3] + nb[4]) * 0.5;
        for (let k = 0; k < 8; k++) {
          dev[k] = Math.abs(nb[k] - med);
        }
        dev.sort();
        const mad = (dev[3] + dev[4]) * 0.5;

        // Threshold: at least 6m or 4.5× local MAD so genuine slopes/cliffs are never smoothed
        const threshold = Math.max(6.0, mad * 4.5);
        if (Math.abs(val - med) > threshold) {
          next[rowOff + c] = med;
        }
      }
    }
    cur.set(next);
  }

  return cur;
}

/**
 * Photoshop-style Spot Healing Brush on raw DEM elevation data:
 * For each geographic brush stroke (lat, lon, radiusMm), samples the clean surrounding
 * perimeter ring just outside the brush radius and inpaints the interior with a smooth
 * inverse-distance-weighted moving average, feathered seamlessly at the brush edge.
 */
export function applySpotHealStrokes(
  src: Float32Array,
  cols: number,
  rows: number,
  bounds: GeoBounds,
  rotationDeg: number,
  printWidthMm: number,
  printDepthMm: number,
  strokes: DemHealStroke[]
): Float32Array {
  if (!strokes || strokes.length === 0) return src;

  const out = new Float32Array(src);
  const dxMm = cols > 1 ? printWidthMm / (cols - 1) : printWidthMm;
  const dyMm = rows > 1 ? printDepthMm / (rows - 1) : printDepthMm;

  for (const stroke of strokes) {
    const { u, v } = projectGeoToLocalUV(stroke.lat, stroke.lon, bounds, rotationDeg);
    const cxMm = u * printWidthMm;
    const cyMm = v * printDepthMm;
    const R = Math.max(1.2, Math.min(25, stroke.radiusMm));
    const outerR = Math.max(R + Math.max(dxMm, dyMm) * 1.5, R * 1.48);

    // Quick bounding-box reject if stroke lies completely outside the current tile
    if (
      cxMm + outerR < 0 ||
      cxMm - outerR > printWidthMm ||
      cyMm + outerR < 0 ||
      cyMm - outerR > printDepthMm
    ) {
      continue;
    }

    const minC = Math.max(0, Math.floor((cxMm - outerR) / dxMm));
    const maxC = Math.min(cols - 1, Math.ceil((cxMm + outerR) / dxMm));
    const minR = Math.max(0, Math.floor((printDepthMm - (cyMm + outerR)) / dyMm));
    const maxR = Math.min(rows - 1, Math.ceil((printDepthMm - (cyMm - outerR)) / dyMm));

    // Collect clean reference samples from the outer ring [R .. outerR]
    const ringX: number[] = [];
    const ringY: number[] = [];
    const ringZ: number[] = [];

    const rSqMin = R * R;
    const rSqMax = outerR * outerR;
    for (let r = minR; r <= maxR; r++) {
      const py = printDepthMm - r * dyMm;
      const dy = py - cyMm;
      const rowOff = r * cols;
      for (let c = minC; c <= maxC; c++) {
        const px = c * dxMm;
        const dx = px - cxMm;
        const dSq = dx * dx + dy * dy;
        if (dSq >= rSqMin && dSq <= rSqMax) {
          ringX.push(px);
          ringY.push(py);
          ringZ.push(out[rowOff + c]);
        }
      }
    }

    if (ringZ.length === 0) continue;

    // Subsample ring to at most ~48 evenly spaced points for ultra-fast IDW evaluation
    const step = Math.max(1, Math.floor(ringZ.length / 48));
    const sampleCount = Math.ceil(ringZ.length / step);
    const sx = new Float32Array(sampleCount);
    const sy = new Float32Array(sampleCount);
    const sz = new Float32Array(sampleCount);
    let si = 0;
    for (let k = 0; k < ringZ.length && si < sampleCount; k += step) {
      sx[si] = ringX[k];
      sy[si] = ringY[k];
      sz[si] = ringZ[k];
      si++;
    }

    // Inpaint interior pixels using IDW moving average of the clean perimeter ring + cubic feathering
    const epsSq = Math.max(0.25, (R * 0.22) * (R * 0.22));
    for (let r = minR; r <= maxR; r++) {
      const py = printDepthMm - r * dyMm;
      const dy = py - cyMm;
      const rowOff = r * cols;
      for (let c = minC; c <= maxC; c++) {
        const px = c * dxMm;
        const dx = px - cxMm;
        const dSq = dx * dx + dy * dy;
        if (dSq >= rSqMin) continue;

        let wSum = 0;
        let zSum = 0;
        for (let k = 0; k < si; k++) {
          const ddx = px - sx[k];
          const ddy = py - sy[k];
          const w = 1 / (ddx * ddx + ddy * ddy + epsSq);
          wSum += w;
          zSum += w * sz[k];
        }
        const healedZ = zSum / wSum;
        const dist = Math.sqrt(dSq);
        const t = Math.max(0, Math.min(1, 1 - dist / R));
        // Full strength through inner 55% of brush, smooth cubic feather to edge
        const feather = t >= 0.45 ? 1.0 : (() => {
          const u = t / 0.45;
          return u * u * (3 - 2 * u);
        })();
        const idx = rowOff + c;
        out[idx] = out[idx] * (1 - feather) + healedZ * feather;
      }
    }
  }

  return out;
}
