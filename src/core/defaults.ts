import type {
  BasemapId,
  ElevationSourcePreference,
  LabelFontId,
  ModelSettings,
  PreviewMaterialMode,
  WoodSpeciesId,
} from './types';

export const MIN_STOCK_MM = 50;
export const MAX_STOCK_MM = 2000;
export const DEFAULT_STOCK_MM = 135;
export const MAX_STOCK_PRESETS = 12;

export interface StockSizePreset {
  widthMm: number;
  depthMm: number;
  label?: string;
}

export const FACTORY_MODEL_SETTINGS: ModelSettings = {
  outputSizeMm: DEFAULT_STOCK_MM,
  outputDepthMm: DEFAULT_STOCK_MM,
  baseThicknessMm: 6,
  maxReliefMm: 15.5,
  verticalExaggeration: 1.5,
  meshResolution: 400,
  smoothingPasses: 0,
  autoDespike: false,
  lockSquare: true,
  rotationDeg: 0,
  gpxStyle: 'raised',
  gpxWidthMm: 2.0,
  gpxDepthMm: 2.0,
  gpxSmoothing: 1,
  gpxGrooveEnabled: false,
  gpxGrooveWidthMm: 1.0,
  gpxGrooveDepthMm: 0.5,
  gpxGrooveLipMm: 0.6,
  labelEnabled: false,
  labelText: '',
  labelFont: 'sans',
  labelFontSizeMm: 7.5,
  labelPlateHeightMm: 5.0,
  labelEngraveDepthMm: 1.0,
  shadowboxFrame: true,
  frameEnabled: false,
  frameWidthMm: 9,
  frameHeightMm: 15.5,
  flattenWater: false,
  waterLevelM: 0,
  waterDropMm: 0.8,
  contourLines: false,
  contourIntervalM: 100,
  contourHeightMm: 0.5,
};

export const FACTORY_WOOD_SPECIES: WoodSpeciesId = 'walnut';
export const FACTORY_NEUTRAL_PREVIEW = true;
export const FACTORY_ELEVATION_PREF: ElevationSourcePreference = 'auto';
export const FACTORY_BASEMAP: BasemapId = 'esri-topo';

export interface SavedFeatureDefaults {
  woodSpecies?: WoodSpeciesId;
  neutralPreview?: boolean;
  shadowboxFrame?: boolean;
  outputSizeMm?: number;
  outputDepthMm?: number;
  stockSizePresets?: StockSizePreset[];
  gpxWidthMm?: number;
  gpxDepthMm?: number;
  gpxSmoothing?: number;
  gpxGrooveEnabled?: boolean;
  gpxGrooveWidthMm?: number;
  gpxGrooveDepthMm?: number;
  gpxGrooveLipMm?: number;
  rotationDeg?: number;
  elevationPref?: ElevationSourcePreference;
  verticalExaggeration?: number;
  flattenWater?: boolean;
  waterLevelM?: number;
  waterDropMm?: number;
  labelEnabled?: boolean;
  labelText?: string;
  labelFont?: LabelFontId;
  labelFontSizeMm?: number;
  labelPlateHeightMm?: number;
  labelEngraveDepthMm?: number;
  lockSquare?: boolean;
  maxReliefMm?: number;
  baseThicknessMm?: number;
  meshResolution?: number;
  smoothingPasses?: number;
  autoDespike?: boolean;
  basemap?: BasemapId;
}

const VALID_WOOD_SPECIES = new Set<string>(['walnut', 'maple', 'cherry', 'oak']);
const VALID_ELEVATION_PREFS = new Set<string>(['auto', 'nrcan', 'usgs', 'terrarium']);
const VALID_LABEL_FONTS = new Set<string>(['sans', 'serif', 'slab', 'mono']);
const VALID_BASEMAPS = new Set<string>(['esri-topo', 'open-topo', 'osm-street', 'esri-satellite']);

const STORAGE_KEY = 'topoforge_saved_defaults_v1';

function clampFinite(value: unknown, min: number, max: number, roundStep?: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  let clamped = Math.max(min, Math.min(max, value));
  if (roundStep && roundStep > 0) {
    clamped = Math.round(clamped / roundStep) * roundStep;
    clamped = Number(clamped.toFixed(4));
  }
  return clamped;
}

/** Validate, deduplicate, and clamp an array of customer-selectable stock size presets. */
export function sanitizeStockSizePresets(raw: unknown): StockSizePreset[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const deduped = new Map<string, StockSizePreset>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const widthMm = clampFinite(obj.widthMm, MIN_STOCK_MM, MAX_STOCK_MM, 1);
    const depthMm = clampFinite(obj.depthMm, MIN_STOCK_MM, MAX_STOCK_MM, 1);
    if (widthMm === undefined || depthMm === undefined) continue;
    const cleanLabel =
      typeof obj.label === 'string' ? obj.label.trim().slice(0, 24) : '';
    const key = `${widthMm}x${depthMm}`;
    if (deduped.has(key)) {
      deduped.delete(key);
    }
    const preset: StockSizePreset = cleanLabel
      ? { widthMm, depthMm, label: cleanLabel }
      : { widthMm, depthMm };
    deduped.set(key, preset);
    if (deduped.size >= MAX_STOCK_PRESETS) break;
  }
  return Array.from(deduped.values());
}

/** Resolve validated stock width & depth in mm (depth defaults to width for legacy configs). */
export function getStockDimsMm(
  settings: Pick<ModelSettings, 'outputSizeMm' | 'outputDepthMm'>
): { widthMm: number; depthMm: number } {
  const rawW = Number(settings.outputSizeMm);
  const widthMm = Number.isFinite(rawW)
    ? Math.max(MIN_STOCK_MM, Math.min(MAX_STOCK_MM, Math.round(rawW)))
    : DEFAULT_STOCK_MM;
  const rawD = settings.outputDepthMm !== undefined ? Number(settings.outputDepthMm) : widthMm;
  const depthMm = Number.isFinite(rawD)
    ? Math.max(MIN_STOCK_MM, Math.min(MAX_STOCK_MM, Math.round(rawD)))
    : widthMm;
  return { widthMm, depthMm };
}

/** Fit geographic region proportions cleanly inside the configured physical stock bounds without stretching. */
export function computePrintDimsMm(
  widthMeters: number,
  heightMeters: number,
  stockWidthMm: number,
  stockDepthMm: number
): { printWidthMm: number; printDepthMm: number } {
  const safeW = Math.max(1e-6, widthMeters);
  const safeH = Math.max(1e-6, heightMeters);
  const aspect = safeW / safeH;
  const stockAspect = stockWidthMm / Math.max(1e-6, stockDepthMm);
  const printWidthMm = aspect >= stockAspect ? stockWidthMm : stockDepthMm * aspect;
  const printDepthMm = aspect >= stockAspect ? stockWidthMm / aspect : stockDepthMm;
  return { printWidthMm, printDepthMm };
}

/** Strictly validate and normalize an incoming defaults object or partial patch. */
export function sanitizeDefaultsPatch(raw: Record<string, unknown>): SavedFeatureDefaults {
  const out: SavedFeatureDefaults = {};

  if (typeof raw.woodSpecies === 'string' && VALID_WOOD_SPECIES.has(raw.woodSpecies)) {
    out.woodSpecies = raw.woodSpecies as WoodSpeciesId;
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
    out.elevationPref = raw.elevationPref as ElevationSourcePreference;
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
    out.labelFont = raw.labelFont as LabelFontId;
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
    out.basemap = raw.basemap as BasemapId;
  }

  return out;
}

/** Combine factory defaults with any saved overrides into full active state defaults. */
export function getEffectiveDefaults(saved: SavedFeatureDefaults): {
  settings: ModelSettings;
  woodSpecies: WoodSpeciesId;
  neutralPreview: boolean;
  materialMode: PreviewMaterialMode;
  elevationPref: ElevationSourcePreference;
  basemap: BasemapId;
  stockSizePresets: StockSizePreset[];
  hasSavedVerticalExaggeration: boolean;
} {
  const stockSizePresets = saved.stockSizePresets ?? [];
  const rawW = saved.outputSizeMm ?? FACTORY_MODEL_SETTINGS.outputSizeMm;
  const rawD =
    saved.outputDepthMm ??
    (saved.outputSizeMm !== undefined ? saved.outputSizeMm : FACTORY_MODEL_SETTINGS.outputDepthMm ?? rawW);

  const matchesPreset = stockSizePresets.some(
    (p) => p.widthMm === rawW && p.depthMm === rawD
  );
  const outputSizeMm =
    stockSizePresets.length > 0 && !matchesPreset ? stockSizePresets[0].widthMm : rawW;
  const outputDepthMm =
    stockSizePresets.length > 0 && !matchesPreset ? stockSizePresets[0].depthMm : rawD;

  const settings: ModelSettings = {
    ...FACTORY_MODEL_SETTINGS,
    outputSizeMm,
    outputDepthMm,
    ...(saved.baseThicknessMm !== undefined ? { baseThicknessMm: saved.baseThicknessMm } : {}),
    ...(saved.maxReliefMm !== undefined ? { maxReliefMm: saved.maxReliefMm } : {}),
    ...(saved.verticalExaggeration !== undefined
      ? { verticalExaggeration: saved.verticalExaggeration }
      : {}),
    ...(saved.meshResolution !== undefined ? { meshResolution: saved.meshResolution } : {}),
    ...(saved.smoothingPasses !== undefined ? { smoothingPasses: saved.smoothingPasses } : {}),
    ...(saved.autoDespike !== undefined ? { autoDespike: saved.autoDespike } : {}),
    ...(saved.lockSquare !== undefined ? { lockSquare: saved.lockSquare } : {}),
    ...(saved.rotationDeg !== undefined ? { rotationDeg: saved.rotationDeg } : {}),
    ...(saved.gpxWidthMm !== undefined ? { gpxWidthMm: saved.gpxWidthMm } : {}),
    ...(saved.gpxDepthMm !== undefined ? { gpxDepthMm: saved.gpxDepthMm } : {}),
    ...(saved.gpxSmoothing !== undefined ? { gpxSmoothing: saved.gpxSmoothing } : {}),
    ...(saved.gpxGrooveEnabled !== undefined ? { gpxGrooveEnabled: saved.gpxGrooveEnabled } : {}),
    ...(saved.gpxGrooveWidthMm !== undefined ? { gpxGrooveWidthMm: saved.gpxGrooveWidthMm } : {}),
    ...(saved.gpxGrooveDepthMm !== undefined ? { gpxGrooveDepthMm: saved.gpxGrooveDepthMm } : {}),
    ...(saved.gpxGrooveLipMm !== undefined ? { gpxGrooveLipMm: saved.gpxGrooveLipMm } : {}),
    ...(saved.labelEnabled !== undefined ? { labelEnabled: saved.labelEnabled } : {}),
    ...(saved.labelText !== undefined ? { labelText: saved.labelText } : {}),
    ...(saved.labelFont !== undefined ? { labelFont: saved.labelFont } : {}),
    ...(saved.labelFontSizeMm !== undefined ? { labelFontSizeMm: saved.labelFontSizeMm } : {}),
    ...(saved.labelPlateHeightMm !== undefined
      ? { labelPlateHeightMm: saved.labelPlateHeightMm }
      : {}),
    ...(saved.labelEngraveDepthMm !== undefined
      ? { labelEngraveDepthMm: saved.labelEngraveDepthMm }
      : {}),
    ...(saved.shadowboxFrame !== undefined ? { shadowboxFrame: saved.shadowboxFrame } : {}),
    ...(saved.flattenWater !== undefined ? { flattenWater: saved.flattenWater } : {}),
    ...(saved.waterLevelM !== undefined ? { waterLevelM: saved.waterLevelM } : {}),
    ...(saved.waterDropMm !== undefined ? { waterDropMm: saved.waterDropMm } : {}),
  };

  const woodSpecies = saved.woodSpecies ?? FACTORY_WOOD_SPECIES;
  const neutralPreview = saved.neutralPreview ?? FACTORY_NEUTRAL_PREVIEW;
  const materialMode: PreviewMaterialMode = neutralPreview ? 'neutral' : woodSpecies;
  const elevationPref = saved.elevationPref ?? FACTORY_ELEVATION_PREF;
  const basemap = saved.basemap ?? FACTORY_BASEMAP;

  return {
    settings,
    woodSpecies,
    neutralPreview,
    materialMode,
    elevationPref,
    basemap,
    stockSizePresets,
    hasSavedVerticalExaggeration: saved.verticalExaggeration !== undefined,
  };
}

export function loadStaticDefaults(): SavedFeatureDefaults {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return sanitizeDefaultsPatch(parsed as Record<string, unknown>);
  } catch {
    return {};
  }
}

export function saveStaticDefaultsPatch(patch: SavedFeatureDefaults): SavedFeatureDefaults {
  const existing = loadStaticDefaults();
  const cleanPatch = sanitizeDefaultsPatch(patch as Record<string, unknown>);
  const next: SavedFeatureDefaults = { ...existing, ...cleanPatch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function clearStaticDefaults(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
