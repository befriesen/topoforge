import { useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  MapPin,
  Maximize2,
  Plus,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  getEffectiveDefaults,
  getStockDimsMm,
  MAX_STOCK_PRESETS,
  type SavedFeatureDefaults,
  type StockSizePreset,
} from '../core/defaults';
import { boundsDimensionsMeters, formatDistance } from '../core/geo';
import {
  LABEL_FONTS,
  MAX_LABEL_FONT_MM,
  MIN_LABEL_FONT_MM,
} from '../core/mesh/labelVector';
import { MARKER_SHAPE_META, MARKER_STYLE_META } from '../core/mesh/markersMesh';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import { IS_STATIC_SITE } from '../core/siteMode';
import type {
  AppMode,
  ElevationSourcePreference,
  GeoBounds,
  GpxTrack,
  LabelFontId,
  MapMarker,
  MapMarkerShape,
  MapMarkerStyle,
  MeshStats,
  ModelSettings,
  PreviewMaterialMode,
  WoodSpeciesId,
} from '../core/types';
import { SaveDefaultButton } from './SaveDefaultButton';
import { StockSizeControl } from './StockSizeControl';

export interface MarkerDraftPreset {
  style: MapMarkerStyle;
  shape: MapMarkerShape;
  diameterMm: number;
  depthMm: number;
}

interface ControlSidebarProps {
  appMode: AppMode;
  bounds: GeoBounds;
  settings: ModelSettings;
  woodSpecies: WoodSpeciesId;
  materialMode: PreviewMaterialMode;
  elevationPref: ElevationSourcePreference;
  tracks: GpxTrack[];
  markers: MapMarker[];
  selectedMarkerId: string | null;
  placingMarker: boolean;
  markerPreset: MarkerDraftPreset;
  stats: MeshStats | null;
  gpxError: string | null;
  canAct: boolean;
  activeOrderId: string | null;
  savedDefaults: SavedFeatureDefaults;
  savingDefaultKey: string | null;
  recentlySavedKey: string | null;
  defaultsError: string | null;
  onSaveDefault: (featureKey: string, patch: SavedFeatureDefaults) => void;
  onResetDefaults: () => void;
  onStockSizeChange: (widthMm: number, depthMm: number) => void;
  onSettingsChange: (patch: Partial<ModelSettings>) => void;
  onWoodSpeciesChange: (species: WoodSpeciesId) => void;
  onMaterialModeChange: (mode: PreviewMaterialMode) => void;
  onElevationPrefChange: (pref: ElevationSourcePreference) => void;
  onToggleLockSquare: (locked: boolean) => void;
  onAutoFrameGpx: (trackId?: string) => void;
  onUploadGpxFiles: (files: FileList | File[]) => void;
  onLoadSampleGpx: () => void;
  onToggleTrackVisibility: (id: string) => void;
  onRemoveTrack: (id: string) => void;
  onTogglePlacingMarker: () => void;
  onAddMarkerAtCenter: () => void;
  onMarkerPresetChange: (patch: Partial<MarkerDraftPreset>) => void;
  onSelectMarker: (id: string | null) => void;
  onUpdateMarker: (id: string, patch: Partial<MapMarker>) => void;
  onRemoveMarker: (id: string) => void;
  onClearMarkers: () => void;
  onOpenOrderModal: () => void;
  onDownloadStl: () => void;
}

const WOOD_SWATCHES: Array<{ id: WoodSpeciesId; label: string; color: string }> = [
  { id: 'walnut', label: 'Walnut', color: '#5b3c28' },
  { id: 'maple', label: 'Maple', color: '#d9be98' },
  { id: 'cherry', label: 'Cherry', color: '#9c5c3b' },
  { id: 'oak', label: 'Oak', color: '#b7966b' },
];

const DATA_SOURCE_OPTIONS: Array<{ id: ElevationSourcePreference; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'nrcan', label: 'CA 1m' },
  { id: 'usgs', label: 'US 1m' },
  { id: 'terrarium', label: '30m' },
];

export function ControlSidebar({
  appMode,
  bounds,
  settings,
  woodSpecies,
  materialMode,
  elevationPref,
  tracks,
  markers,
  selectedMarkerId,
  placingMarker,
  markerPreset,
  stats,
  gpxError,
  canAct,
  activeOrderId,
  savedDefaults,
  savingDefaultKey,
  recentlySavedKey,
  defaultsError,
  onSaveDefault,
  onResetDefaults,
  onStockSizeChange,
  onSettingsChange,
  onWoodSpeciesChange,
  onMaterialModeChange,
  onElevationPrefChange,
  onToggleLockSquare,
  onAutoFrameGpx,
  onUploadGpxFiles,
  onLoadSampleGpx,
  onToggleTrackVisibility,
  onRemoveTrack,
  onTogglePlacingMarker,
  onAddMarkerAtCenter,
  onMarkerPresetChange,
  onSelectMarker,
  onUpdateMarker,
  onRemoveMarker,
  onClearMarkers,
  onOpenOrderModal,
  onDownloadStl,
}: ControlSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);
  const [presetLabel, setPresetLabel] = useState('');
  const [openSections, setOpenSections] = useState({
    woodAndFrame: true,
    gpx: true,
    markers: true,
    relief: true,
    label: true,
    cncShop: true,
  });

  const selectedMarker = markers.find((m) => m.id === selectedMarkerId) ?? null;
  const activeMarkerStyle = selectedMarker ? selectedMarker.style : markerPreset.style;
  const activeMarkerShape = selectedMarker ? selectedMarker.shape : markerPreset.shape;
  const activeMarkerDia = selectedMarker ? selectedMarker.diameterMm : markerPreset.diameterMm;
  const activeMarkerDepth = selectedMarker ? selectedMarker.depthMm : markerPreset.depthMm;

  const updateActiveMarkerOrPreset = (patch: Partial<MarkerDraftPreset>) => {
    onMarkerPresetChange(patch);
    if (selectedMarker) {
      onUpdateMarker(selectedMarker.id, patch);
    }
  };

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isAdmin = appMode === 'shop';
  const dims = boundsDimensionsMeters(bounds);
  const stockDims = getStockDimsMm(settings);
  const isSquareStock = stockDims.widthMm === stockDims.depthMm;
  const effective = getEffectiveDefaults(savedDefaults);
  const effectiveStock = getStockDimsMm(effective.settings);
  const savedPresets = effective.stockSizePresets;
  const savedOverrideCount = Object.entries(savedDefaults).filter(
    ([key, val]) => !(key === 'stockSizePresets' && Array.isArray(val) && val.length === 0)
  ).length;
  const currentExag = Number(
    (stats ? stats.effectiveExaggeration : settings.verticalExaggeration).toFixed(2)
  );
  const isNeutral = materialMode === 'neutral';

  const handleAddStockPreset = () => {
    const cleanLabel = presetLabel.trim().slice(0, 24);
    const newPreset: StockSizePreset = cleanLabel
      ? { widthMm: stockDims.widthMm, depthMm: stockDims.depthMm, label: cleanLabel }
      : { widthMm: stockDims.widthMm, depthMm: stockDims.depthMm };

    let nextPresets: StockSizePreset[];
    const existsIdx = savedPresets.findIndex(
      (p) => p.widthMm === newPreset.widthMm && p.depthMm === newPreset.depthMm
    );
    if (existsIdx >= 0) {
      nextPresets = savedPresets.map((p, i) => (i === existsIdx ? newPreset : p));
    } else if (
      savedPresets.length === 0 &&
      (stockDims.widthMm !== effectiveStock.widthMm || stockDims.depthMm !== effectiveStock.depthMm)
    ) {
      nextPresets = [
        { widthMm: effectiveStock.widthMm, depthMm: effectiveStock.depthMm },
        newPreset,
      ];
    } else if (savedPresets.length < MAX_STOCK_PRESETS) {
      nextPresets = [...savedPresets, newPreset];
    } else {
      return;
    }

    onSaveDefault('stockSizePresets', { stockSizePresets: nextPresets });
    setPresetLabel('');
  };

  const handleRemoveStockPreset = (widthMm: number, depthMm: number) => {
    const remaining = savedPresets.filter(
      (p) => !(p.widthMm === widthMm && p.depthMm === depthMm)
    );
    onSaveDefault('stockSizePresets', { stockSizePresets: remaining });
  };

  const renderSaveBtn = (
    featureKey: string,
    featureLabel: string,
    isCurrentDefault: boolean,
    isCustomSaved: boolean,
    patch: SavedFeatureDefaults
  ) => {
    if (!isAdmin) return null;
    return (
      <SaveDefaultButton
        featureKey={featureKey}
        featureLabel={featureLabel}
        isCurrentDefault={isCurrentDefault}
        isCustomSaved={isCustomSaved}
        saving={savingDefaultKey === featureKey}
        justSaved={recentlySavedKey === featureKey}
        onSave={() => onSaveDefault(featureKey, patch)}
      />
    );
  };

  return (
    <aside className="control-sidebar" aria-label="Carving configuration controls">
      <div className="sidebar-scroll">
        {isAdmin && activeOrderId && (
          <div className="active-order-banner">
            Loaded order <strong>{activeOrderId}</strong>
          </div>
        )}

        {isAdmin && (
          <div className="admin-defaults-bar">
            <div className="admin-defaults-bar-row">
              <span className="admin-defaults-title">
                <Bookmark size={12} strokeWidth={1.9} />
                <span>Shop &amp; design defaults</span>
                {savedOverrideCount > 0 && (
                  <span className="section-count-badge">{savedOverrideCount}</span>
                )}
              </span>
              {savedOverrideCount > 0 && (
                <button
                  type="button"
                  id="reset-all-defaults-btn"
                  className="admin-reset-defaults-btn"
                  disabled={savingDefaultKey !== null}
                  onClick={onResetDefaults}
                >
                  {savingDefaultKey === '__reset__' ? 'Resetting…' : 'Reset all'}
                </button>
              )}
            </div>
            {defaultsError && <div className="error-banner">{defaultsError}</div>}
          </div>
        )}

        {/* 1. Wood & frame */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('woodAndFrame')}
            aria-expanded={openSections.woodAndFrame}
          >
            <span className="section-header-left">
              <span>Wood &amp; frame</span>
            </span>
            {openSections.woodAndFrame ? (
              <ChevronDown size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            )}
          </button>

          {openSections.woodAndFrame && (
            <div className="section-body">
              <div className="field-row">
                <div className="field-label-row">
                  <span className="field-label">Wood species</span>
                  <span className="field-value-group">
                    <span className="field-value">{WOOD_PALETTES[woodSpecies].label}</span>
                    {renderSaveBtn(
                      'woodSpecies',
                      'wood species',
                      woodSpecies === effective.woodSpecies,
                      savedDefaults.woodSpecies !== undefined,
                      { woodSpecies }
                    )}
                  </span>
                </div>
                <div className="wood-swatch-grid">
                  {WOOD_SWATCHES.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      id={`wood-${w.id}`}
                      className={`wood-swatch-btn ${
                        woodSpecies === w.id && materialMode !== 'neutral' ? 'active' : ''
                      }`}
                      onClick={() => onWoodSpeciesChange(w.id)}
                    >
                      <span className="wood-swatch-dot" style={{ background: w.color }} />
                      <span>{w.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label">Neutral preview</span>
                  <span className="field-hint">Matte grey view without wood grain</span>
                </div>
                <div className="toggle-controls-group">
                  {renderSaveBtn(
                    'neutralPreview',
                    'neutral preview',
                    isNeutral === effective.neutralPreview,
                    savedDefaults.neutralPreview !== undefined,
                    { neutralPreview: isNeutral }
                  )}
                  <button
                    type="button"
                    id="toggle-neutral-preview"
                    role="switch"
                    aria-checked={isNeutral}
                    className={`toggle-switch ${isNeutral ? 'on' : ''}`}
                    onClick={() =>
                      onMaterialModeChange(isNeutral ? woodSpecies : 'neutral')
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>

              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label">Black shadowbox frame</span>
                  <span className="field-hint">Float-mounted on white mat</span>
                </div>
                <div className="toggle-controls-group">
                  {renderSaveBtn(
                    'shadowboxFrame',
                    'black shadowbox frame',
                    settings.shadowboxFrame === effective.settings.shadowboxFrame,
                    savedDefaults.shadowboxFrame !== undefined,
                    { shadowboxFrame: settings.shadowboxFrame }
                  )}
                  <button
                    type="button"
                    id="toggle-shadowbox-frame"
                    role="switch"
                    aria-checked={settings.shadowboxFrame}
                    className={`toggle-switch ${settings.shadowboxFrame ? 'on' : ''}`}
                    onClick={() => onSettingsChange({ shadowboxFrame: !settings.shadowboxFrame })}
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>

              {isAdmin ? (
                <div className="field-row">
                  <div className="field-label-row">
                    <span className="field-label">Stock size</span>
                    {renderSaveBtn(
                      'stockSize',
                      'stock size',
                      stockDims.widthMm === effectiveStock.widthMm &&
                        stockDims.depthMm === effectiveStock.depthMm,
                      savedDefaults.outputSizeMm !== undefined ||
                        savedDefaults.outputDepthMm !== undefined,
                      { outputSizeMm: stockDims.widthMm, outputDepthMm: stockDims.depthMm }
                    )}
                  </div>
                  <StockSizeControl
                    idPrefix="sidebar"
                    widthMm={stockDims.widthMm}
                    depthMm={stockDims.depthMm}
                    onChange={onStockSizeChange}
                  />

                  <div className="stock-presets-manager">
                    <div className="field-label-row">
                      <span className="field-hint" style={{ fontWeight: 500 }}>
                        Selectable sizes (shop &amp; design)
                      </span>
                      {savedPresets.length > 0 && (
                        <span className="section-count-badge">{savedPresets.length}</span>
                      )}
                    </div>
                    <div className="stock-preset-add-row">
                      <input
                        id="stock-preset-label-input"
                        type="text"
                        className="text-input stock-preset-label-input"
                        maxLength={24}
                        placeholder="Optional name (e.g. Wide)"
                        value={presetLabel}
                        onChange={(e) => setPresetLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddStockPreset();
                          }
                        }}
                      />
                      <button
                        type="button"
                        id="add-stock-preset-btn"
                        className="stock-preset-add-btn"
                        disabled={
                          savingDefaultKey === 'stockSizePresets' ||
                          (savedPresets.length >= MAX_STOCK_PRESETS &&
                            !savedPresets.some(
                              (p) => p.widthMm === stockDims.widthMm && p.depthMm === stockDims.depthMm
                            ))
                        }
                        title={`Add ${stockDims.widthMm} × ${stockDims.depthMm} mm as a selectable size for shop & design`}
                        onClick={handleAddStockPreset}
                      >
                        {recentlySavedKey === 'stockSizePresets' ? (
                          <>
                            <Check size={12} strokeWidth={2.2} />
                            <span>Saved</span>
                          </>
                        ) : (
                          <>
                            <Plus size={12} strokeWidth={2.2} />
                            <span>Add size</span>
                          </>
                        )}
                      </button>
                    </div>

                    {savedPresets.length === 0 ? (
                      <p className="field-hint">
                        Add sizes above to let shop &amp; design customers choose.
                      </p>
                    ) : (
                      <div className="stock-admin-preset-list">
                        {savedPresets.map((p) => {
                          const isActive =
                            p.widthMm === stockDims.widthMm && p.depthMm === stockDims.depthMm;
                          const isDefault =
                            p.widthMm === effectiveStock.widthMm && p.depthMm === effectiveStock.depthMm;
                          return (
                            <div
                              key={`${p.widthMm}x${p.depthMm}`}
                              className={`stock-admin-preset-item ${isActive ? 'active' : ''}`}
                            >
                              <button
                                type="button"
                                className="stock-admin-preset-select"
                                onClick={() => onStockSizeChange(p.widthMm, p.depthMm)}
                                title={`Load ${p.widthMm} × ${p.depthMm} mm`}
                              >
                                {p.label && (
                                  <span className="stock-preset-btn-label">{p.label}</span>
                                )}
                                <span className="stock-preset-btn-dims">
                                  {p.widthMm} × {p.depthMm} mm
                                </span>
                                {isDefault && (
                                  <span className="stock-preset-default-tag">Default</span>
                                )}
                              </button>
                              <button
                                type="button"
                                className="stock-admin-preset-remove"
                                disabled={savingDefaultKey === 'stockSizePresets'}
                                aria-label={`Remove ${p.widthMm} × ${p.depthMm} mm`}
                                title="Remove selectable size"
                                onClick={() => handleRemoveStockPreset(p.widthMm, p.depthMm)}
                              >
                                <X size={12} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : savedPresets.length >= 2 ? (
                <div className="field-row">
                  <div className="field-label-row">
                    <span className="field-label">Stock size</span>
                    <span className="field-value">
                      {stockDims.widthMm} × {stockDims.depthMm} mm
                    </span>
                  </div>
                  <div className="stock-preset-grid" role="radiogroup" aria-label="Stock size">
                    {savedPresets.map((p) => {
                      const active =
                        p.widthMm === stockDims.widthMm && p.depthMm === stockDims.depthMm;
                      return (
                        <button
                          key={`${p.widthMm}x${p.depthMm}`}
                          type="button"
                          id={`stock-preset-${p.widthMm}x${p.depthMm}`}
                          className={`stock-preset-btn ${active ? 'active' : ''}`}
                          onClick={() => onStockSizeChange(p.widthMm, p.depthMm)}
                        >
                          {p.label && <span className="stock-preset-btn-label">{p.label}</span>}
                          <span className="stock-preset-btn-dims">
                            {p.widthMm} × {p.depthMm} mm
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="field-label-row">
                  <span className="field-label">Stock size</span>
                  <span className="field-value">
                    {stockDims.widthMm} × {stockDims.depthMm} mm
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 2. GPX trail */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('gpx')}
            aria-expanded={openSections.gpx}
          >
            <span className="section-header-left">
              <span>GPX trail</span>
              {tracks.length > 0 && <span className="section-count-badge">{tracks.length}</span>}
            </span>
            {openSections.gpx ? (
              <ChevronDown size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            )}
          </button>

          {openSections.gpx && (
            <div className="section-body">
              <input
                ref={fileInputRef}
                id="gpx-file-input"
                type="file"
                accept=".gpx,application/gpx+xml,text/xml"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onUploadGpxFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              <div
                className={`gpx-dropzone ${draggingOver ? 'dragging' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDraggingOver(true);
                }}
                onDragLeave={() => setDraggingOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDraggingOver(false);
                  if (e.dataTransfer.files.length > 0) {
                    onUploadGpxFiles(e.dataTransfer.files);
                  }
                }}
              >
                <Upload size={16} strokeWidth={1.6} style={{ color: 'var(--text-secondary)' }} />
                <p className="gpx-dropzone-title">Drop .gpx file or click to upload</p>
                <p className="gpx-dropzone-sub">Hike, run, ski tour, or bike route</p>
              </div>

              <div className="btn-row">
                <button
                  type="button"
                  id="load-sample-gpx-btn"
                  className="secondary-btn"
                  onClick={onLoadSampleGpx}
                >
                  Sample GPX
                </button>
                <button
                  type="button"
                  id="auto-frame-gpx-btn"
                  className="secondary-btn"
                  disabled={tracks.filter((t) => t.visible).length === 0}
                  onClick={() => onAutoFrameGpx()}
                >
                  <Crosshair size={14} strokeWidth={1.6} />
                  Auto-frame
                </button>
              </div>

              {gpxError && <div className="error-banner">{gpxError}</div>}

              {tracks.length > 0 && (
                <div className="gpx-track-list">
                  {tracks.map((track) => (
                    <div key={track.id} className="gpx-track-item">
                      <span
                        className="gpx-color-dot"
                        style={{
                          background: track.visible ? track.color : 'var(--border-strong)',
                        }}
                      />
                      <div className="gpx-track-meta">
                        <div className="gpx-track-name" title={track.name}>
                          {track.name}
                        </div>
                        <div className="gpx-track-stats">
                          {track.distanceKm.toFixed(1)} km
                          {track.elevationGainM !== null ? ` · +${track.elevationGainM} m` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Frame map to this route"
                        onClick={() => onAutoFrameGpx(track.id)}
                      >
                        <Crosshair size={14} strokeWidth={1.6} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={track.visible ? 'Hide route' : 'Show route'}
                        onClick={() => onToggleTrackVisibility(track.id)}
                      >
                        {track.visible ? <Eye size={14} strokeWidth={1.6} /> : <EyeOff size={14} strokeWidth={1.6} />}
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Remove route"
                        onClick={() => onRemoveTrack(track.id)}
                      >
                        <Trash2 size={14} strokeWidth={1.6} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-gpx-width" className="field-label">
                    Ridge width
                  </label>
                  <span className="field-value-group">
                    <span className="field-value">{settings.gpxWidthMm.toFixed(1)} mm</span>
                    {renderSaveBtn(
                      'gpxWidthMm',
                      'ridge width',
                      Math.abs(settings.gpxWidthMm - effective.settings.gpxWidthMm) < 0.01,
                      savedDefaults.gpxWidthMm !== undefined,
                      { gpxWidthMm: Number(settings.gpxWidthMm.toFixed(1)) }
                    )}
                  </span>
                </div>
                <input
                  id="slider-gpx-width"
                  type="range"
                  className="studio-slider"
                  min={1.5}
                  max={5}
                  step={0.1}
                  value={settings.gpxWidthMm}
                  onChange={(e) => onSettingsChange({ gpxWidthMm: Number(e.target.value) })}
                />
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-gpx-depth" className="field-label">
                    Ridge height
                  </label>
                  <span className="field-value-group">
                    <span className="field-value">{settings.gpxDepthMm.toFixed(1)} mm</span>
                    {renderSaveBtn(
                      'gpxDepthMm',
                      'ridge height',
                      Math.abs(settings.gpxDepthMm - effective.settings.gpxDepthMm) < 0.01,
                      savedDefaults.gpxDepthMm !== undefined,
                      { gpxDepthMm: Number(settings.gpxDepthMm.toFixed(1)) }
                    )}
                  </span>
                </div>
                <input
                  id="slider-gpx-depth"
                  type="range"
                  className="studio-slider"
                  min={0.4}
                  max={3.5}
                  step={0.1}
                  value={settings.gpxDepthMm}
                  onChange={(e) => onSettingsChange({ gpxDepthMm: Number(e.target.value) })}
                />
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <span className="field-label">Trail profile</span>
                  <span className="field-value-group">
                    <span className="field-value">
                      {settings.gpxGrooveEnabled ? 'Paint groove' : 'Rounded'}
                    </span>
                    {renderSaveBtn(
                      'gpxGrooveEnabled',
                      'trail profile',
                      Boolean(settings.gpxGrooveEnabled) ===
                        Boolean(effective.settings.gpxGrooveEnabled),
                      savedDefaults.gpxGrooveEnabled !== undefined,
                      { gpxGrooveEnabled: Boolean(settings.gpxGrooveEnabled) }
                    )}
                  </span>
                </div>
                <div className="chip-row" role="radiogroup" aria-label="GPX trail profile">
                  <button
                    type="button"
                    id="gpx-profile-rounded"
                    className={`chip-btn ${!settings.gpxGrooveEnabled ? 'active' : ''}`}
                    style={{ flex: 1, textAlign: 'center', padding: '5px 6px' }}
                    onClick={() => onSettingsChange({ gpxGrooveEnabled: false })}
                  >
                    Rounded
                  </button>
                  <button
                    type="button"
                    id="gpx-profile-groove"
                    className={`chip-btn ${settings.gpxGrooveEnabled ? 'active' : ''}`}
                    style={{ flex: 1, textAlign: 'center', padding: '5px 6px' }}
                    onClick={() => onSettingsChange({ gpxGrooveEnabled: true })}
                  >
                    Paint groove
                  </button>
                </div>
                {settings.gpxGrooveEnabled && (
                  <p className="field-hint">Center channel for paint-pen fill</p>
                )}
              </div>

              {settings.gpxGrooveEnabled && (
                <div className="sub-controls">
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-gpx-groove-width" className="field-label">
                        Groove width
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">
                          {(settings.gpxGrooveWidthMm ?? 1.0).toFixed(1)} mm
                        </span>
                        {renderSaveBtn(
                          'gpxGrooveWidthMm',
                          'groove width',
                          Math.abs(
                            (settings.gpxGrooveWidthMm ?? 1.0) -
                              effective.settings.gpxGrooveWidthMm
                          ) < 0.01,
                          savedDefaults.gpxGrooveWidthMm !== undefined,
                          {
                            gpxGrooveWidthMm: Number(
                              (settings.gpxGrooveWidthMm ?? 1.0).toFixed(1)
                            ),
                          }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-gpx-groove-width"
                      type="range"
                      className="studio-slider"
                      min={0.4}
                      max={3.0}
                      step={0.1}
                      value={settings.gpxGrooveWidthMm ?? 1.0}
                      onChange={(e) =>
                        onSettingsChange({ gpxGrooveWidthMm: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-gpx-groove-depth" className="field-label">
                        Groove depth
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">
                          {(settings.gpxGrooveDepthMm ?? 0.5).toFixed(1)} mm
                        </span>
                        {renderSaveBtn(
                          'gpxGrooveDepthMm',
                          'groove depth',
                          Math.abs(
                            (settings.gpxGrooveDepthMm ?? 0.5) -
                              effective.settings.gpxGrooveDepthMm
                          ) < 0.01,
                          savedDefaults.gpxGrooveDepthMm !== undefined,
                          {
                            gpxGrooveDepthMm: Number(
                              (settings.gpxGrooveDepthMm ?? 0.5).toFixed(1)
                            ),
                          }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-gpx-groove-depth"
                      type="range"
                      className="studio-slider"
                      min={0.2}
                      max={2.0}
                      step={0.1}
                      value={settings.gpxGrooveDepthMm ?? 0.5}
                      onChange={(e) =>
                        onSettingsChange({ gpxGrooveDepthMm: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-gpx-groove-lip" className="field-label">
                        Lip width
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">
                          {(settings.gpxGrooveLipMm ?? 0.6).toFixed(1)} mm
                        </span>
                        {renderSaveBtn(
                          'gpxGrooveLipMm',
                          'groove lip width',
                          Math.abs(
                            (settings.gpxGrooveLipMm ?? 0.6) - effective.settings.gpxGrooveLipMm
                          ) < 0.01,
                          savedDefaults.gpxGrooveLipMm !== undefined,
                          {
                            gpxGrooveLipMm: Number(
                              (settings.gpxGrooveLipMm ?? 0.6).toFixed(1)
                            ),
                          }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-gpx-groove-lip"
                      type="range"
                      className="studio-slider"
                      min={0.2}
                      max={2.0}
                      step={0.1}
                      value={settings.gpxGrooveLipMm ?? 0.6}
                      onChange={(e) =>
                        onSettingsChange({ gpxGrooveLipMm: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              )}

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-gpx-smoothing" className="field-label">
                    Route smoothing
                  </label>
                  <span className="field-value-group">
                    <span className="field-value">
                      {settings.gpxSmoothing === 0 ? 'Off' : `${settings.gpxSmoothing}`}
                    </span>
                    {renderSaveBtn(
                      'gpxSmoothing',
                      'route smoothing',
                      settings.gpxSmoothing === effective.settings.gpxSmoothing,
                      savedDefaults.gpxSmoothing !== undefined,
                      { gpxSmoothing: settings.gpxSmoothing }
                    )}
                  </span>
                </div>
                <input
                  id="slider-gpx-smoothing"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={10}
                  step={1}
                  value={settings.gpxSmoothing}
                  onChange={(e) => onSettingsChange({ gpxSmoothing: Number(e.target.value) })}
                />
              </div>
            </div>
          )}
        </div>

        {/* 3. Map markers */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('markers')}
            aria-expanded={openSections.markers}
          >
            <span className="section-header-left">
              <span>Map markers</span>
              {markers.length > 0 && <span className="section-count-badge">{markers.length}</span>}
            </span>
            {openSections.markers ? (
              <ChevronDown size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            )}
          </button>

          {openSections.markers && (
            <div className="section-body">
              <div className="btn-row">
                <button
                  type="button"
                  id="place-marker-btn"
                  className={`secondary-btn ${placingMarker ? 'active' : ''}`}
                  onClick={onTogglePlacingMarker}
                >
                  <MapPin size={14} strokeWidth={1.7} />
                  <span>{placingMarker ? 'Click map…' : 'Place on map'}</span>
                </button>
                <button
                  type="button"
                  id="drop-marker-center-btn"
                  className="secondary-btn"
                  onClick={onAddMarkerAtCenter}
                  title="Drop a marker at the center of the selected area"
                >
                  <Plus size={14} strokeWidth={1.7} />
                  <span>At center</span>
                </button>
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <span className="field-label">
                    {selectedMarker ? 'Selected marker style' : 'Marker style'}
                  </span>
                  <span className="field-value">{MARKER_STYLE_META[activeMarkerStyle].label}</span>
                </div>
                <div className="marker-style-grid" role="radiogroup" aria-label="Marker style">
                  {(['socket', 'hole', 'emboss', 'deboss'] as MapMarkerStyle[]).map((styleId) => (
                    <button
                      key={styleId}
                      type="button"
                      id={`marker-style-${styleId}`}
                      className={`chip-btn ${activeMarkerStyle === styleId ? 'active' : ''}`}
                      onClick={() => {
                        const meta = MARKER_STYLE_META[styleId];
                        updateActiveMarkerOrPreset({
                          style: styleId,
                          diameterMm: meta.defaultDiaMm,
                          depthMm: meta.defaultDepthMm,
                        });
                      }}
                    >
                      {MARKER_STYLE_META[styleId].label}
                    </button>
                  ))}
                </div>
                <p className="field-hint">{MARKER_STYLE_META[activeMarkerStyle].hint}</p>
              </div>

              {(activeMarkerStyle === 'emboss' || activeMarkerStyle === 'deboss') && (
                <div className="field-row">
                  <div className="field-label-row">
                    <span className="field-label">Shape</span>
                    <span className="field-value">{MARKER_SHAPE_META[activeMarkerShape].label}</span>
                  </div>
                  <div className="marker-shape-grid" role="radiogroup" aria-label="Marker shape">
                    {(['circle', 'star', 'triangle', 'diamond', 'heart', 'cross'] as MapMarkerShape[]).map(
                      (shapeId) => (
                        <button
                          key={shapeId}
                          type="button"
                          id={`marker-shape-${shapeId}`}
                          className={`chip-btn ${activeMarkerShape === shapeId ? 'active' : ''}`}
                          onClick={() => updateActiveMarkerOrPreset({ shape: shapeId })}
                        >
                          {MARKER_SHAPE_META[shapeId].label}
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-marker-dia" className="field-label">
                    Diameter
                  </label>
                  <span className="field-value">{activeMarkerDia.toFixed(1)} mm</span>
                </div>
                <input
                  id="slider-marker-dia"
                  type="range"
                  className="studio-slider"
                  min={2.0}
                  max={12.0}
                  step={0.2}
                  value={activeMarkerDia}
                  onChange={(e) =>
                    updateActiveMarkerOrPreset({ diameterMm: Number(e.target.value) })
                  }
                />
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-marker-depth" className="field-label">
                    {activeMarkerStyle === 'emboss' ? 'Height' : 'Cut depth'}
                  </label>
                  <span className="field-value">{activeMarkerDepth.toFixed(1)} mm</span>
                </div>
                <input
                  id="slider-marker-depth"
                  type="range"
                  className="studio-slider"
                  min={0.4}
                  max={5.0}
                  step={0.1}
                  value={activeMarkerDepth}
                  onChange={(e) =>
                    updateActiveMarkerOrPreset({ depthMm: Number(e.target.value) })
                  }
                />
              </div>

              {selectedMarker && (
                <div className="field-row">
                  <label htmlFor="input-marker-label" className="field-label">
                    Note / label (for job sheet)
                  </label>
                  <input
                    id="input-marker-label"
                    type="text"
                    className="text-input"
                    maxLength={28}
                    placeholder="e.g. Summit, Cabin, Start"
                    value={selectedMarker.label ?? ''}
                    onChange={(e) =>
                      onUpdateMarker(selectedMarker.id, { label: e.target.value })
                    }
                  />
                </div>
              )}

              {markers.length > 0 && (
                <div className="marker-list">
                  {markers.map((m, idx) => {
                    const isSelected = m.id === selectedMarkerId;
                    const styleMeta = MARKER_STYLE_META[m.style];
                    const desc =
                      m.style === 'emboss' || m.style === 'deboss'
                        ? `${styleMeta.shortLabel} ${MARKER_SHAPE_META[m.shape].label}`
                        : styleMeta.shortLabel;
                    return (
                      <div
                        key={m.id}
                        className={`marker-list-item ${isSelected ? 'active' : ''}`}
                      >
                        <button
                          type="button"
                          className="marker-list-select"
                          onClick={() => onSelectMarker(isSelected ? null : m.id)}
                        >
                          <span className={`marker-dot style-${m.style}`} />
                          <span className="marker-list-meta">
                            <span className="marker-list-title">
                              {m.label?.trim() || `Marker ${idx + 1}`}
                            </span>
                            <span className="marker-list-sub">
                              {desc} · {m.diameterMm.toFixed(1)}×{m.depthMm.toFixed(1)} mm
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="Remove marker"
                          onClick={() => onRemoveMarker(m.id)}
                        >
                          <Trash2 size={13} strokeWidth={1.6} />
                        </button>
                      </div>
                    );
                  })}
                  {markers.length > 1 && (
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ width: '100%', height: 28, fontSize: 12 }}
                      onClick={onClearMarkers}
                    >
                      Clear all markers
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Terrain & relief */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('relief')}
            aria-expanded={openSections.relief}
          >
            <span className="section-header-left">
              <span>Terrain &amp; relief</span>
            </span>
            {openSections.relief ? (
              <ChevronDown size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            )}
          </button>

          {openSections.relief && (
            <div className="section-body">
              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-rotation" className="field-label">
                    Map rotation
                  </label>
                  <span className="field-value-group">
                    <span className="field-value">
                      {Math.round(settings.rotationDeg)}°
                      {settings.rotationDeg !== 0 && (
                        <button
                          type="button"
                          className="inline-reset-btn"
                          onClick={() => onSettingsChange({ rotationDeg: 0 })}
                        >
                          Reset
                        </button>
                      )}
                    </span>
                    {renderSaveBtn(
                      'rotationDeg',
                      'map rotation',
                      Math.round(settings.rotationDeg) === Math.round(effective.settings.rotationDeg),
                      savedDefaults.rotationDeg !== undefined,
                      { rotationDeg: Math.round(settings.rotationDeg) }
                    )}
                  </span>
                </div>
                <input
                  id="slider-rotation"
                  type="range"
                  className="studio-slider"
                  min={-180}
                  max={180}
                  step={1}
                  value={settings.rotationDeg}
                  onChange={(e) => onSettingsChange({ rotationDeg: Number(e.target.value) })}
                />
              </div>

              {(isAdmin || IS_STATIC_SITE) && (
                <div className="field-row">
                  <div className="field-label-row">
                    <span className="field-label">Elevation source</span>
                    <span className="field-value-group">
                      <span className="field-value">
                        {DATA_SOURCE_OPTIONS.find((d) => d.id === elevationPref)?.label}
                      </span>
                      {renderSaveBtn(
                        'elevationPref',
                        'elevation source',
                        elevationPref === effective.elevationPref,
                        savedDefaults.elevationPref !== undefined,
                        { elevationPref }
                      )}
                    </span>
                  </div>
                  <div className="chip-row" role="radiogroup" aria-label="Elevation data source">
                    {DATA_SOURCE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        id={`elev-source-${opt.id}`}
                        className={`chip-btn ${elevationPref === opt.id ? 'active' : ''}`}
                        style={{ flex: 1, textAlign: 'center', padding: '5px 6px' }}
                        onClick={() => onElevationPrefChange(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {stats && <p className="field-hint">Active: {stats.sourceName}</p>}
                </div>
              )}

              <div className="field-label-row">
                <span className="field-label">Selected area</span>
                <span className="field-value">
                  {formatDistance(dims.widthMeters)} × {formatDistance(dims.heightMeters)}
                </span>
              </div>

              {dims.widthMeters > 60000 && (
                <div className="guardrail-hint">
                  Large region selected ({(dims.widthMeters / 1000).toFixed(0)} km across). Zoom in
                  for sharper mountain detail
                </div>
              )}
              {dims.widthMeters < 1000 &&
                stats &&
                !stats.sourceName.includes('LiDAR') && (
                  <div className="guardrail-hint">
                    Tight area on 30 m terrain data; features look softer than in 1 m LiDAR regions
                  </div>
                )}

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-exaggeration" className="field-label">
                    Vertical exaggeration
                  </label>
                  <span className="field-value-group">
                    <span className="field-value">
                      {currentExag.toFixed(2)}×
                      {stats?.reliefCapped ? ' (max)' : ''}
                    </span>
                    {renderSaveBtn(
                      'verticalExaggeration',
                      'vertical exaggeration',
                      savedDefaults.verticalExaggeration !== undefined
                        ? Math.abs(currentExag - savedDefaults.verticalExaggeration) < 0.01
                        : Boolean(stats && Math.abs(currentExag - stats.recommendedExaggeration) < 0.01),
                      savedDefaults.verticalExaggeration !== undefined,
                      { verticalExaggeration: currentExag }
                    )}
                  </span>
                </div>
                <input
                  id="slider-exaggeration"
                  type="range"
                  className="studio-slider"
                  min={
                    stats
                      ? Math.min(
                          0.5,
                          Math.max(0.05, Number((stats.maxPossibleExaggeration * 0.25).toFixed(3)))
                        )
                      : 0.5
                  }
                  max={stats ? stats.maxPossibleExaggeration : 10}
                  step="any"
                  value={
                    stats
                      ? Math.min(settings.verticalExaggeration, stats.maxPossibleExaggeration)
                      : settings.verticalExaggeration
                  }
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const maxExag = stats?.maxPossibleExaggeration;
                    const nextVal =
                      maxExag !== undefined && raw >= maxExag - (maxExag > 50 ? 0.05 : 0.005)
                        ? maxExag
                        : Number(raw.toFixed(maxExag && maxExag > 50 ? 1 : 2));
                    onSettingsChange({ verticalExaggeration: nextVal });
                  }}
                />
                {stats && (
                  <p className="field-hint">
                    Relief {stats.actualReliefMm.toFixed(1)} of {settings.maxReliefMm} mm max (up to{' '}
                    {stats.maxPossibleExaggeration.toFixed(2)}×)
                  </p>
                )}
              </div>

              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label">Flatten water</span>
                  <span className="field-hint">Level flat pockets below elevation</span>
                </div>
                <div className="toggle-controls-group">
                  {renderSaveBtn(
                    'flattenWater',
                    'flatten water',
                    settings.flattenWater === effective.settings.flattenWater,
                    savedDefaults.flattenWater !== undefined,
                    { flattenWater: settings.flattenWater }
                  )}
                  <button
                    type="button"
                    id="toggle-water-flatten"
                    role="switch"
                    aria-checked={settings.flattenWater}
                    className={`toggle-switch ${settings.flattenWater ? 'on' : ''}`}
                    onClick={() => onSettingsChange({ flattenWater: !settings.flattenWater })}
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>

              {settings.flattenWater && (
                <div className="sub-controls">
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-water-level" className="field-label">
                        Water elevation
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">{settings.waterLevelM} m</span>
                        {renderSaveBtn(
                          'waterLevelM',
                          'water elevation',
                          settings.waterLevelM === effective.settings.waterLevelM,
                          savedDefaults.waterLevelM !== undefined,
                          { waterLevelM: Math.round(settings.waterLevelM) }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-water-level"
                      type="range"
                      className="studio-slider"
                      min={-20}
                      max={Math.max(500, Math.round((stats?.maxElevM ?? 2000) * 0.9))}
                      step={5}
                      value={settings.waterLevelM}
                      onChange={(e) => onSettingsChange({ waterLevelM: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-water-drop" className="field-label">
                        Shoreline step
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">{settings.waterDropMm.toFixed(1)} mm</span>
                        {renderSaveBtn(
                          'waterDropMm',
                          'shoreline step',
                          Math.abs(settings.waterDropMm - effective.settings.waterDropMm) < 0.01,
                          savedDefaults.waterDropMm !== undefined,
                          { waterDropMm: Number(settings.waterDropMm.toFixed(1)) }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-water-drop"
                      type="range"
                      className="studio-slider"
                      min={0}
                      max={3}
                      step={0.2}
                      value={settings.waterDropMm}
                      onChange={(e) => onSettingsChange({ waterDropMm: Number(e.target.value) })}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Bottom engraved label plaque */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('label')}
            aria-expanded={openSections.label}
          >
            <span className="section-header-left">
              <span>Bottom label</span>
              {settings.labelEnabled && <span className="section-count-badge">On</span>}
            </span>
            {openSections.label ? (
              <ChevronDown size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronRight size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
            )}
          </button>

          {openSections.label && (
            <div className="section-body">
              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label">Engraved label plaque</span>
                  <span className="field-hint">Flat raised or recessed strip at bottom</span>
                </div>
                <div className="toggle-controls-group">
                  {renderSaveBtn(
                    'labelEnabled',
                    'engraved label plaque',
                    settings.labelEnabled === effective.settings.labelEnabled,
                    savedDefaults.labelEnabled !== undefined,
                    { labelEnabled: settings.labelEnabled }
                  )}
                  <button
                    type="button"
                    id="toggle-bottom-label"
                    role="switch"
                    aria-checked={settings.labelEnabled}
                    className={`toggle-switch ${settings.labelEnabled ? 'on' : ''}`}
                    onClick={() => onSettingsChange({ labelEnabled: !settings.labelEnabled })}
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>

              {settings.labelEnabled && (
                <>
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="input-label-text" className="field-label">
                        Label text
                      </label>
                      {renderSaveBtn(
                        'labelText',
                        'label text',
                        settings.labelText === effective.settings.labelText,
                        savedDefaults.labelText !== undefined,
                        { labelText: settings.labelText.slice(0, 36) }
                      )}
                    </div>
                    <input
                      id="input-label-text"
                      type="text"
                      className="text-input"
                      maxLength={36}
                      placeholder="e.g. Mount Rundle"
                      value={settings.labelText}
                      onChange={(e) => onSettingsChange({ labelText: e.target.value })}
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-label-row">
                      <span className="field-label">Font</span>
                      {renderSaveBtn(
                        'labelFont',
                        'label font',
                        settings.labelFont === effective.settings.labelFont,
                        savedDefaults.labelFont !== undefined,
                        { labelFont: settings.labelFont }
                      )}
                    </div>
                    <div className="source-grid">
                      {(Object.keys(LABEL_FONTS) as LabelFontId[]).map((fontId) => (
                        <button
                          key={fontId}
                          type="button"
                          id={`label-font-${fontId}`}
                          className={`secondary-btn ${settings.labelFont === fontId ? 'active' : ''}`}
                          style={{ fontFamily: LABEL_FONTS[fontId].cssFamily }}
                          onClick={() => onSettingsChange({ labelFont: fontId })}
                        >
                          {LABEL_FONTS[fontId].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-label-size" className="field-label">
                        Text size
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">{settings.labelFontSizeMm.toFixed(1)} mm</span>
                        {renderSaveBtn(
                          'labelFontSizeMm',
                          'label text size',
                          Math.abs(settings.labelFontSizeMm - effective.settings.labelFontSizeMm) < 0.01,
                          savedDefaults.labelFontSizeMm !== undefined,
                          { labelFontSizeMm: Number(settings.labelFontSizeMm.toFixed(1)) }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-label-size"
                      type="range"
                      className="studio-slider"
                      min={MIN_LABEL_FONT_MM}
                      max={MAX_LABEL_FONT_MM}
                      step={0.5}
                      value={settings.labelFontSizeMm}
                      onChange={(e) =>
                        onSettingsChange({ labelFontSizeMm: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-label-height" className="field-label">
                        Plaque height
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">
                          {settings.labelPlateHeightMm.toFixed(1)} mm
                        </span>
                        {renderSaveBtn(
                          'labelPlateHeightMm',
                          'plaque height',
                          Math.abs(settings.labelPlateHeightMm - effective.settings.labelPlateHeightMm) < 0.01,
                          savedDefaults.labelPlateHeightMm !== undefined,
                          { labelPlateHeightMm: Number(settings.labelPlateHeightMm.toFixed(1)) }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-label-height"
                      type="range"
                      className="studio-slider"
                      min={1.0}
                      max={settings.maxReliefMm}
                      step={0.5}
                      value={Math.min(settings.labelPlateHeightMm, settings.maxReliefMm)}
                      onChange={(e) =>
                        onSettingsChange({ labelPlateHeightMm: Number(e.target.value) })
                      }
                    />
                    <p className="field-hint">
                      Slide lower to recess into terrain, higher to raise above
                    </p>
                  </div>

                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-label-depth" className="field-label">
                        Engrave depth
                      </label>
                      <span className="field-value-group">
                        <span className="field-value">
                          {settings.labelEngraveDepthMm.toFixed(1)} mm
                        </span>
                        {renderSaveBtn(
                          'labelEngraveDepthMm',
                          'engrave depth',
                          Math.abs(settings.labelEngraveDepthMm - effective.settings.labelEngraveDepthMm) < 0.01,
                          savedDefaults.labelEngraveDepthMm !== undefined,
                          { labelEngraveDepthMm: Number(settings.labelEngraveDepthMm.toFixed(1)) }
                        )}
                      </span>
                    </div>
                    <input
                      id="slider-label-depth"
                      type="range"
                      className="studio-slider"
                      min={0.6}
                      max={1.8}
                      step={0.1}
                      value={settings.labelEngraveDepthMm}
                      onChange={(e) =>
                        onSettingsChange({ labelEngraveDepthMm: Number(e.target.value) })
                      }
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* 5. Admin-only CNC settings */}
        {isAdmin && (
          <div className="control-section">
            <button
              type="button"
              className="section-header-btn"
              onClick={() => toggleSection('cncShop')}
              aria-expanded={openSections.cncShop}
            >
              <span className="section-header-left">
                <span>CNC stock &amp; mesh</span>
              </span>
              {openSections.cncShop ? (
                <ChevronDown size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
              ) : (
                <ChevronRight size={15} strokeWidth={1.6} style={{ color: 'var(--text-muted)' }} />
              )}
            </button>

            {openSections.cncShop && (
              <div className="section-body">
                <div className="field-row">
                  <div className="field-label-row">
                    <span className="field-label">Selection shape</span>
                    {renderSaveBtn(
                      'lockSquare',
                      'selection shape lock',
                      settings.lockSquare === effective.settings.lockSquare,
                      savedDefaults.lockSquare !== undefined,
                      { lockSquare: settings.lockSquare }
                    )}
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      id="shape-square-lock"
                      className={`secondary-btn ${settings.lockSquare ? 'active' : ''}`}
                      onClick={() => onToggleLockSquare(true)}
                    >
                      <Square size={14} strokeWidth={1.6} />
                      {isSquareStock ? 'Square 1:1' : 'Match stock'}
                    </button>
                    <button
                      type="button"
                      id="shape-free-rect"
                      className={`secondary-btn ${!settings.lockSquare ? 'active' : ''}`}
                      onClick={() => onToggleLockSquare(false)}
                    >
                      <Maximize2 size={14} strokeWidth={1.6} />
                      Free rect
                    </button>
                  </div>
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="slider-max-relief" className="field-label">
                      Max relief cap
                    </label>
                    <span className="field-value-group">
                      <span className="field-value">{settings.maxReliefMm.toFixed(1)} mm</span>
                      {renderSaveBtn(
                        'maxReliefMm',
                        'max relief cap',
                        Math.abs(settings.maxReliefMm - effective.settings.maxReliefMm) < 0.01,
                        savedDefaults.maxReliefMm !== undefined,
                        { maxReliefMm: Number(settings.maxReliefMm.toFixed(1)) }
                      )}
                    </span>
                  </div>
                  <input
                    id="slider-max-relief"
                    type="range"
                    className="studio-slider"
                    min={5}
                    max={30}
                    step={0.5}
                    value={settings.maxReliefMm}
                    onChange={(e) => onSettingsChange({ maxReliefMm: Number(e.target.value) })}
                  />
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="slider-base-thickness" className="field-label">
                      Base thickness
                    </label>
                    <span className="field-value-group">
                      <span className="field-value">{settings.baseThicknessMm.toFixed(1)} mm</span>
                      {renderSaveBtn(
                        'baseThicknessMm',
                        'base thickness',
                        Math.abs(settings.baseThicknessMm - effective.settings.baseThicknessMm) < 0.01,
                        savedDefaults.baseThicknessMm !== undefined,
                        { baseThicknessMm: Number(settings.baseThicknessMm.toFixed(1)) }
                      )}
                    </span>
                  </div>
                  <input
                    id="slider-base-thickness"
                    type="range"
                    className="studio-slider"
                    min={2}
                    max={20}
                    step={0.5}
                    value={settings.baseThicknessMm}
                    onChange={(e) => onSettingsChange({ baseThicknessMm: Number(e.target.value) })}
                  />
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="slider-resolution" className="field-label">
                      STL resolution
                    </label>
                    <span className="field-value-group">
                      <span className="field-value">{settings.meshResolution} pts</span>
                      {renderSaveBtn(
                        'meshResolution',
                        'STL resolution',
                        settings.meshResolution === effective.settings.meshResolution,
                        savedDefaults.meshResolution !== undefined,
                        { meshResolution: settings.meshResolution }
                      )}
                    </span>
                  </div>
                  <input
                    id="slider-resolution"
                    type="range"
                    className="studio-slider"
                    min={125}
                    max={400}
                    step={25}
                    value={settings.meshResolution}
                    onChange={(e) => onSettingsChange({ meshResolution: Number(e.target.value) })}
                  />
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="slider-smoothing" className="field-label">
                      DEM smoothing
                    </label>
                    <span className="field-value-group">
                      <span className="field-value">
                        {settings.smoothingPasses === 0 ? 'Off' : `${settings.smoothingPasses}×`}
                      </span>
                      {renderSaveBtn(
                        'smoothingPasses',
                        'DEM smoothing',
                        settings.smoothingPasses === effective.settings.smoothingPasses,
                        savedDefaults.smoothingPasses !== undefined,
                        { smoothingPasses: settings.smoothingPasses }
                      )}
                    </span>
                  </div>
                  <input
                    id="slider-smoothing"
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={8}
                    step={1}
                    value={settings.smoothingPasses}
                    onChange={(e) => onSettingsChange({ smoothingPasses: Number(e.target.value) })}
                  />
                </div>

                <div className="toggle-row">
                  <div className="toggle-label-group">
                    <span className="field-label">Auto-despike</span>
                    <span className="field-hint">Remove isolated LiDAR spikes &amp; pits</span>
                  </div>
                  <div className="toggle-controls-group">
                    {renderSaveBtn(
                      'autoDespike',
                      'auto-despike',
                      settings.autoDespike === effective.settings.autoDespike,
                      savedDefaults.autoDespike !== undefined,
                      { autoDespike: settings.autoDespike }
                    )}
                    <button
                      type="button"
                      id="sidebar-toggle-despike"
                      role="switch"
                      aria-checked={settings.autoDespike}
                      className={`toggle-switch ${settings.autoDespike ? 'on' : ''}`}
                      onClick={() => onSettingsChange({ autoDespike: !settings.autoDespike })}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky Footer */}
      <div className="sidebar-footer">
        {stats ? (
          <>
            <div className="specs-grid">
              <div className="spec-cell">
                <span className="spec-label">Stock (W×D×H)</span>
                <span className="spec-value">
                  {stats.printWidthMm.toFixed(0)}×{stats.printDepthMm.toFixed(0)}×
                  {stats.printHeightMm.toFixed(1)} mm
                </span>
              </div>
              <div className="spec-cell">
                <span className="spec-label">Carved relief</span>
                <span className="spec-value">
                  {stats.actualReliefMm.toFixed(1)} / {settings.maxReliefMm} mm
                </span>
              </div>
            </div>

            {isAdmin && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="watertight-pill">
                  <CheckCircle2 size={14} strokeWidth={1.6} />
                  Watertight Z-up STL
                </span>
                <span className="field-hint">
                  {stats.gridCols}×{stats.gridRows} · {(stats.triangleCount / 1000).toFixed(0)}k tris
                </span>
              </div>
            )}
          </>
        ) : (
          <span className="field-hint">Loading elevation data…</span>
        )}

        {appMode === 'customer' ? (
          <button
            type="button"
            id="sidebar-generate-detailed-btn"
            className="primary-btn"
            style={{ width: '100%' }}
            disabled={!canAct}
            onClick={onOpenOrderModal}
          >
            <span>Generate detailed model</span>
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <button
              type="button"
              id="sidebar-generate-detailed-btn"
              className="secondary-btn"
              style={{ width: '100%' }}
              disabled={!canAct}
              onClick={onOpenOrderModal}
            >
              <span>Generate detailed model</span>
            </button>
            <button
              type="button"
              id="sidebar-download-stl-btn"
              className="primary-btn"
              style={{ width: '100%' }}
              disabled={!canAct}
              onClick={onDownloadStl}
            >
              <Download size={15} strokeWidth={1.6} />
              <span>Export binary STL</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
