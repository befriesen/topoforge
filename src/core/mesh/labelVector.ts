import opentype from 'opentype.js';
import arvoBoldUrl from '../../assets/fonts/arvo-700.ttf?url';
import interBoldUrl from '../../assets/fonts/inter-700.ttf?url';
import jetbrainsMonoBoldUrl from '../../assets/fonts/jetbrains-mono-700.ttf?url';
import playfairBoldUrl from '../../assets/fonts/playfair-display-700.ttf?url';
import type { LabelFontId, VectorLabelData } from '../types';
import {
  buildVectorLabelFromFont,
  computePlaqueDepthMm,
  LABEL_FONT_TRACKING,
  MAX_LABEL_FONT_MM,
  MIN_ENGRAVE_STROKE_MM,
  MIN_LABEL_FONT_MM,
} from './labelVectorCore';

export {
  buildVectorLabelFromFont,
  computePlaqueDepthMm,
  MAX_LABEL_FONT_MM,
  MIN_ENGRAVE_STROKE_MM,
  MIN_LABEL_FONT_MM,
};

export const LABEL_FONTS: Record<
  LabelFontId,
  { label: string; cssFamily: string; weight: number; trackingEm: number; url: string }
> = {
  sans: {
    label: 'Clean Sans',
    cssFamily: '"Inter", system-ui, -apple-system, sans-serif',
    weight: 700,
    trackingEm: LABEL_FONT_TRACKING.sans,
    url: interBoldUrl,
  },
  serif: {
    label: 'Classic Serif',
    cssFamily: '"Playfair Display", Georgia, serif',
    weight: 700,
    trackingEm: LABEL_FONT_TRACKING.serif,
    url: playfairBoldUrl,
  },
  slab: {
    label: 'Sturdy Slab',
    cssFamily: '"Arvo", Georgia, serif',
    weight: 700,
    trackingEm: LABEL_FONT_TRACKING.slab,
    url: arvoBoldUrl,
  },
  mono: {
    label: 'Topo Mono',
    cssFamily: '"JetBrains Mono", monospace',
    weight: 700,
    trackingEm: LABEL_FONT_TRACKING.mono,
    url: jetbrainsMonoBoldUrl,
  },
};

const fontPromiseCache = new Map<LabelFontId, Promise<opentype.Font>>();

/** Lazily load and cache the parsed TrueType font for true vector Bezier outline extraction */
export function loadLabelFont(fontId: LabelFontId): Promise<opentype.Font> {
  const existing = fontPromiseCache.get(fontId);
  if (existing) return existing;

  const spec = LABEL_FONTS[fontId] ?? LABEL_FONTS.sans;
  const promise = fetch(spec.url)
    .then((resp) => {
      if (!resp.ok) throw new Error(`Failed to load font ${spec.label} (${resp.status})`);
      return resp.arrayBuffer();
    })
    .then((buf) => opentype.parse(buf))
    .catch((err) => {
      fontPromiseCache.delete(fontId);
      throw err;
    });

  fontPromiseCache.set(fontId, promise);
  return promise;
}

/**
 * Load the selected bold TrueType font (cached) and generate clean, non-rasterized
 * vector glyph polygons for the bottom CNC label plaque.
 */
export async function buildVectorLabelData(params: {
  text: string;
  font: LabelFontId;
  fontSizeMm: number;
  printWidthMm: number;
  highRes: boolean;
}): Promise<VectorLabelData> {
  const clampedFontMm = Math.max(MIN_LABEL_FONT_MM, Math.min(MAX_LABEL_FONT_MM, params.fontSizeMm));
  const plaqueDepthMm = computePlaqueDepthMm(clampedFontMm);
  if (!params.text.trim()) {
    const fallbackWidthMm = Math.min(
      params.printWidthMm,
      Math.max(36, Math.round(clampedFontMm * 6))
    );
    return {
      plaqueWidthMm: fallbackWidthMm,
      plaqueDepthMm,
      polygons: [],
    };
  }

  const font = await loadLabelFont(params.font);
  return buildVectorLabelFromFont(font, {
    text: params.text,
    fontId: params.font,
    fontSizeMm: params.fontSizeMm,
    printWidthMm: params.printWidthMm,
    highRes: params.highRes,
  });
}
