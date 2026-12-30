import type { LabelFontId, LabelHeightfield } from '../types';

export const MIN_LABEL_FONT_MM = 5.0;
export const MAX_LABEL_FONT_MM = 14.0;
/** Minimum physical stroke width (mm) needed for a 0.3mm 30° engraving bit to carve cleanly without chip-out */
export const MIN_ENGRAVE_STROKE_MM = 0.7;

export const LABEL_FONTS: Record<
  LabelFontId,
  { label: string; cssFamily: string; weight: number; trackingEm: number }
> = {
  sans: {
    label: 'Clean Sans',
    cssFamily: '"Inter", system-ui, -apple-system, sans-serif',
    weight: 700,
    trackingEm: 0.04,
  },
  serif: {
    label: 'Classic Serif',
    cssFamily: '"Playfair Display", Georgia, serif',
    weight: 700,
    trackingEm: 0.02,
  },
  slab: {
    label: 'Sturdy Slab',
    cssFamily: '"Arvo", Georgia, serif',
    weight: 700,
    trackingEm: 0.02,
  },
  mono: {
    label: 'Topo Mono',
    cssFamily: '"JetBrains Mono", monospace',
    weight: 700,
    trackingEm: 0.03,
  },
};

/** Compute a balanced north-south height (mm) for the bottom label plaque around the chosen text size. */
export function computePlaqueDepthMm(fontSizeMm: number): number {
  const clamped = Math.max(MIN_LABEL_FONT_MM, Math.min(MAX_LABEL_FONT_MM, fontSizeMm));
  return Math.max(13.0, Math.min(28.0, Math.round((clamped * 1.9 + 3.5) * 2) / 2));
}

/**
 * 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher, O(n)).
 */
function edt1d(f: Float32Array, n: number, d: Float32Array, v: Int32Array, z: Float32Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = Number.NEGATIVE_INFINITY;
  z[1] = Number.POSITIVE_INFINITY;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Number.POSITIVE_INFINITY;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

/**
 * Compute exact 2D Euclidean distance (in pixels) from every foreground pixel (`mask[i] === 1`)
 * to the nearest background pixel (`mask[i] === 0`).
 */
function computeInteriorDistancePx(mask: Uint8Array, cols: number, rows: number): Float32Array {
  const INF = 1e12;
  const grid = new Float32Array(cols * rows);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = mask[i] ? INF : 0;
  }

  const maxDim = Math.max(cols, rows);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Transform along columns
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) f[r] = grid[r * cols + c];
    edt1d(f, rows, d, v, z);
    for (let r = 0; r < rows; r++) grid[r * cols + c] = d[r];
  }

  // Transform along rows
  for (let r = 0; r < rows; r++) {
    const off = r * cols;
    for (let c = 0; c < cols; c++) f[c] = grid[off + c];
    edt1d(f, cols, d, v, z);
    for (let c = 0; c < cols; c++) grid[off + c] = Math.sqrt(d[c]);
  }

  return grid;
}

/**
 * Rasterize engraved label text on an offscreen canvas and convert it to a true 30° V-bit
 * signed-distance carve depth field (`carveMask` in [0..1]) for the bottom plaque.
 */
export function rasterizeLabelHeightfield(params: {
  text: string;
  font: LabelFontId;
  fontSizeMm: number;
  printWidthMm: number;
  engraveDepthMm: number;
  highRes: boolean;
}): LabelHeightfield {
  const { text, font, fontSizeMm, printWidthMm, engraveDepthMm, highRes } = params;
  const clampedFontMm = Math.max(MIN_LABEL_FONT_MM, Math.min(MAX_LABEL_FONT_MM, fontSizeMm));
  const plaqueDepthMm = computePlaqueDepthMm(clampedFontMm);

  const cols = highRes ? 640 : 420;
  const rows = Math.max(44, Math.round((plaqueDepthMm / printWidthMm) * cols));
  const carveMask = new Float32Array(cols * rows);

  const cleanText = text.trim();
  if (!cleanText || typeof document === 'undefined') {
    return { cols, rows, plaqueDepthMm, carveMask };
  }

  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { cols, rows, plaqueDepthMm, carveMask };
  }

  ctx.clearRect(0, 0, cols, rows);

  const pxPerMm = cols / printWidthMm;
  const fontSpec = LABEL_FONTS[font] ?? LABEL_FONTS.sans;
  // Cap height in CSS fonts is ~0.72 of font-size, so convert physical cap height mm -> CSS px
  let fontPx = (clampedFontMm / 0.72) * pxPerMm;
  const maxTextWidthPx = (printWidthMm - 12) * pxPerMm;

  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${fontSpec.weight} ${fontPx.toFixed(1)}px ${fontSpec.cssFamily}`;

  // Auto-fit if a long label would otherwise clip near the left/right edges
  const measured = ctx.measureText(cleanText);
  if (measured.width > maxTextWidthPx && measured.width > 1) {
    const scale = maxTextWidthPx / measured.width;
    const minPx = (MIN_LABEL_FONT_MM / 0.72) * pxPerMm * 0.85;
    fontPx = Math.max(minPx, fontPx * scale);
    ctx.font = `${fontSpec.weight} ${fontPx.toFixed(1)}px ${fontSpec.cssFamily}`;
  }

  // Draw crisp filled glyphs + tiny stroke boost so thin serif hairlines stay >= 0.7mm wide for CNC
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, 0.25 * pxPerMm);
  ctx.strokeStyle = '#000000';
  ctx.strokeText(cleanText, cols * 0.5, rows * 0.52);
  ctx.fillText(cleanText, cols * 0.5, rows * 0.52);

  const imgData = ctx.getImageData(0, 0, cols, rows).data;
  const mask = new Uint8Array(cols * rows);

  // Enforce a 1.0mm flat margin around all 4 edges so the stitch seam & sidewalls stay strictly flat
  const marginX = Math.max(2, Math.ceil(1.0 * pxPerMm));
  const marginY = Math.max(2, Math.ceil(1.0 * pxPerMm));

  let hasInk = false;
  for (let r = marginY; r < rows - marginY; r++) {
    const off = r * cols;
    for (let c = marginX; c < cols - marginX; c++) {
      if (imgData[(off + c) * 4 + 3] >= 115) {
        mask[off + c] = 1;
        hasInk = true;
      }
    }
  }

  if (!hasInk) {
    return { cols, rows, plaqueDepthMm, carveMask };
  }

  const distPx = computeInteriorDistancePx(mask, cols, rows);
  const mmPerPx = printWidthMm / cols;
  // 30° engraving bit (15° half-angle): tan(15°) = 0.26795 -> depth = distMm / tan(15°)
  const invTanHalfAngle = 1 / Math.tan((15 * Math.PI) / 180);
  const safeDepth = Math.max(0.2, engraveDepthMm);

  for (let i = 0; i < carveMask.length; i++) {
    if (mask[i]) {
      const distMm = distPx[i] * mmPerPx;
      const depthMm = Math.min(safeDepth, distMm * invTanHalfAngle);
      carveMask[i] = Math.max(0, Math.min(1, depthMm / safeDepth));
    }
  }

  return { cols, rows, plaqueDepthMm, carveMask };
}
