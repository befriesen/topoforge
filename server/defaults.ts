const MIN_STOCK_MM = 50;
const MAX_STOCK_MM = 2000;
const MAX_STOCK_PRESETS = 12;

const VALID_WOOD_SPECIES = new Set<string>(['walnut', 'maple', 'cherry', 'oak']);
const VALID_ELEVATION_PREFS = new Set<string>(['auto', 'nrcan', 'usgs', 'terrarium']);
const VALID_LABEL_FONTS = new Set<string>(['sans', 'serif', 'slab', 'mono']);
const VALID_BASEMAPS = new Set<string>(['esri-topo', 'open-topo', 'osm-street', 'esri-satellite']);

function clampFinite(value: unknown, min: number, max: number, roundStep?: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  let clamped = Math.max(min, Math.min(max, value));
  if (roundStep && roundStep > 0) {
    clamped = Math.round(clamped / roundStep) * roundStep;
    clamped = Number(clamped.toFixed(4));
  }
  return clamped;
}

function sanitizeStockSizePresets(
  raw: unknown
): Array<{ widthMm: number; depthMm: number; label?: string }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const deduped = new Map<string, { widthMm: number; depthMm: number; label?: string }>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const widthMm = clampFinite(obj.widthMm, MIN_STOCK_MM, MAX_STOCK_MM, 1);
    const depthMm = clampFinite(obj.depthMm, MIN_STOCK_MM, MAX_STOCK_MM, 1);
    if (widthMm === undefined || depthMm === undefined) continue;
    const cleanLabel = typeof obj.label === 'string' ? obj.label.trim().slice(0, 24) : '';
    const key = `${widthMm}x${depthMm}`;
    if (deduped.has(key)) {
      deduped.delete(key);
    }
    deduped.set(key, cleanLabel ? { widthMm, depthMm, label: cleanLabel } : { widthMm, depthMm });
    if (deduped.size >= MAX_STOCK_PRESETS) break;
  }
  return Array.from(deduped.values());
}

/** Standalone mirror of src/core/defaults.ts sanitizer (server/ must never import from src/). */
export function sanitizeDefaultsPatch(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  if (typeof raw.woodSpecies === 'string' && VALID_WOOD_SPECIES.has(raw.woodSpecies)) {
    out.woodSpecies = raw.woodSpecies;
  }
  if (typeof raw.neutralPreview === 'boolean') out.neutralPreview = raw.neutralPreview;
  if (typeof raw.shadowboxFrame === 'boolean') out.shadowboxFrame = raw.shadowboxFrame;

  const outputSizeMm = clampFinite(raw.outputSizeMm, MIN_STOCK_MM, MAX_STOCK_MM, 1);
  if (outputSizeMm !== undefined) out.outputSizeMm = outputSizeMm;

  const outputDepthMm = clampFinite(raw.outputDepthMm, MIN_STOCK_MM, MAX_STOCK_MM, 1);
  if (outputDepthMm !== undefined) out.outputDepthMm = outputDepthMm;

  const stockSizePresets = sanitizeStockSizePresets(raw.stockSizePresets);
  if (stockSizePresets !== undefined) out.stockSizePresets = stockSizePresets;

  const gpxWidthMm = clampFinite(raw.gpxWidthMm, 1.5, 5, 0.1);
  if (gpxWidthMm !== undefined) out.gpxWidthMm = gpxWidthMm;

  const gpxDepthMm = clampFinite(raw.gpxDepthMm, 0.4, 3.5, 0.1);
  if (gpxDepthMm !== undefined) out.gpxDepthMm = gpxDepthMm;

  const gpxSmoothing = clampFinite(raw.gpxSmoothing, 0, 10, 1);
  if (gpxSmoothing !== undefined) out.gpxSmoothing = gpxSmoothing;

  if (typeof raw.gpxGrooveEnabled === 'boolean') out.gpxGrooveEnabled = raw.gpxGrooveEnabled;

  const gpxGrooveWidthMm = clampFinite(raw.gpxGrooveWidthMm, 0.4, 3.0, 0.1);
  if (gpxGrooveWidthMm !== undefined) out.gpxGrooveWidthMm = gpxGrooveWidthMm;

  const gpxGrooveDepthMm = clampFinite(raw.gpxGrooveDepthMm, 0.2, 2.0, 0.1);
  if (gpxGrooveDepthMm !== undefined) out.gpxGrooveDepthMm = gpxGrooveDepthMm;

  const gpxGrooveLipMm = clampFinite(raw.gpxGrooveLipMm, 0.2, 2.0, 0.1);
  if (gpxGrooveLipMm !== undefined) out.gpxGrooveLipMm = gpxGrooveLipMm;

  const rotationDeg = clampFinite(raw.rotationDeg, -180, 180, 1);
  if (rotationDeg !== undefined) out.rotationDeg = rotationDeg;

  if (typeof raw.elevationPref === 'string' && VALID_ELEVATION_PREFS.has(raw.elevationPref)) {
    out.elevationPref = raw.elevationPref;
  }

  const verticalExaggeration = clampFinite(raw.verticalExaggeration, 0.05, 10000, 0.001);
  if (verticalExaggeration !== undefined) out.verticalExaggeration = verticalExaggeration;

  if (typeof raw.flattenWater === 'boolean') out.flattenWater = raw.flattenWater;

  const waterLevelM = clampFinite(raw.waterLevelM, -500, 9000, 1);
  if (waterLevelM !== undefined) out.waterLevelM = waterLevelM;

  const waterDropMm = clampFinite(raw.waterDropMm, 0, 3, 0.1);
  if (waterDropMm !== undefined) out.waterDropMm = waterDropMm;

  if (typeof raw.labelEnabled === 'boolean') out.labelEnabled = raw.labelEnabled;

  if (typeof raw.labelText === 'string') {
    out.labelText = raw.labelText.slice(0, 36);
  }

  if (typeof raw.labelFont === 'string' && VALID_LABEL_FONTS.has(raw.labelFont)) {
    out.labelFont = raw.labelFont;
  }

  const labelFontSizeMm = clampFinite(raw.labelFontSizeMm, 5, 14, 0.5);
  if (labelFontSizeMm !== undefined) out.labelFontSizeMm = labelFontSizeMm;

  const labelPlateHeightMm = clampFinite(raw.labelPlateHeightMm, 1, 30, 0.5);
  if (labelPlateHeightMm !== undefined) out.labelPlateHeightMm = labelPlateHeightMm;

  const labelEngraveDepthMm = clampFinite(raw.labelEngraveDepthMm, 0.6, 1.8, 0.1);
  if (labelEngraveDepthMm !== undefined) out.labelEngraveDepthMm = labelEngraveDepthMm;

  if (typeof raw.lockSquare === 'boolean') out.lockSquare = raw.lockSquare;

  const maxReliefMm = clampFinite(raw.maxReliefMm, 5, 30, 0.5);
  if (maxReliefMm !== undefined) out.maxReliefMm = maxReliefMm;

  const baseThicknessMm = clampFinite(raw.baseThicknessMm, 2, 20, 0.5);
  if (baseThicknessMm !== undefined) out.baseThicknessMm = baseThicknessMm;

  const meshResolution = clampFinite(raw.meshResolution, 125, 400, 25);
  if (meshResolution !== undefined) out.meshResolution = meshResolution;

  const smoothingPasses = clampFinite(raw.smoothingPasses, 0, 8, 1);
  if (smoothingPasses !== undefined) out.smoothingPasses = smoothingPasses;

  if (typeof raw.autoDespike === 'boolean') out.autoDespike = raw.autoDespike;

  if (typeof raw.basemap === 'string' && VALID_BASEMAPS.has(raw.basemap)) {
    out.basemap = raw.basemap;
  }

  return out;
}
