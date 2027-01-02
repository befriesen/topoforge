import { useState } from 'react';
import type * as THREE from 'three';
import {
  ArrowLeft,
  Bandage,
  CreditCard,
  Download,
  Send,
  Tag,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  getEffectiveDefaults,
  getStockDimsMm,
  type SavedFeatureDefaults,
} from '../core/defaults';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import { IS_DIRECT_SITE, IS_ETSY_SITE } from '../core/siteMode';
import type {
  AppMode,
  DemHealStroke,
  GeoBounds,
  GpxTrack,
  MeshStats,
  ModelSettings,
  PreviewMaterialMode,
  StoreConfig,
  WoodSpeciesId,
} from '../core/types';
import { Preview3DPane } from './Preview3DPane';
import { SaveDefaultButton } from './SaveDefaultButton';
import { StockSizeControl } from './StockSizeControl';

interface DetailedModelViewProps {
  open: boolean;
  locationLabel: string;
  appMode: AppMode;
  geometry: THREE.BufferGeometry | null;
  stats: MeshStats | null;
  bounds: GeoBounds;
  settings: ModelSettings;
  tracks: GpxTrack[];
  woodSpecies: WoodSpeciesId;
  materialMode: PreviewMaterialMode;
  storeConfig: StoreConfig | null;
  healStrokeCount: number;
  loading: boolean;
  statusMessage: string;
  error: string | null;
  savedDefaults: SavedFeatureDefaults;
  savingDefaultKey: string | null;
  recentlySavedKey: string | null;
  onSaveDefault: (featureKey: string, patch: SavedFeatureDefaults) => void;
  onStockSizeChange: (widthMm: number, depthMm: number) => void;
  onBackToMap: () => void;
  onSettingsChange: (patch: Partial<ModelSettings>) => void;
  onWoodSpeciesChange: (species: WoodSpeciesId) => void;
  onMaterialModeChange: (mode: PreviewMaterialMode) => void;
  onAddHealStroke: (stroke: DemHealStroke) => void;
  onUndoHealStroke: () => void;
  onClearHealStrokes: () => void;
  onOpenOrderModal: () => void;
  onDownloadStl: () => void;
  onRegisterSnapshotCapture: (fn: (() => string | undefined) | null) => void;
}

const WOOD_LIST: Array<{ id: WoodSpeciesId; swatch: string; label: string }> = [
  { id: 'walnut', swatch: '#593d2b', label: 'Walnut' },
  { id: 'maple', swatch: '#dcc49e', label: 'Maple' },
  { id: 'cherry', swatch: '#a66242', label: 'Cherry' },
  { id: 'oak', swatch: '#bda074', label: 'Oak' },
];

export function DetailedModelView({
  open,
  locationLabel,
  appMode,
  geometry,
  stats,
  bounds,
  settings,
  tracks,
  woodSpecies,
  materialMode,
  storeConfig,
  healStrokeCount,
  loading,
  statusMessage,
  error,
  savedDefaults,
  savingDefaultKey,
  recentlySavedKey,
  onSaveDefault,
  onStockSizeChange,
  onBackToMap,
  onSettingsChange,
  onWoodSpeciesChange,
  onMaterialModeChange,
  onAddHealStroke,
  onUndoHealStroke,
  onClearHealStrokes,
  onOpenOrderModal,
  onDownloadStl,
  onRegisterSnapshotCapture,
}: DetailedModelViewProps) {
  const [healMode, setHealMode] = useState(false);
  const [brushRadiusMm, setBrushRadiusMm] = useState(5.0);

  if (!open) return null;

  const isAdmin = appMode === 'shop';
  const canSubmit = Boolean(geometry && !loading);
  const visibleTracks = tracks.filter((t) => t.visible);
  const stockDims = getStockDimsMm(settings);
  const effective = getEffectiveDefaults(savedDefaults);
  const effectiveStock = getStockDimsMm(effective.settings);
  const currentExag = Number(
    (stats ? stats.effectiveExaggeration : settings.verticalExaggeration).toFixed(2)
  );
  const isNeutral = materialMode === 'neutral';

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
        featureKey={`detailed-${featureKey}`}
        featureLabel={featureLabel}
        isCurrentDefault={isCurrentDefault}
        isCustomSaved={isCustomSaved}
        saving={savingDefaultKey === featureKey}
        justSaved={recentlySavedKey === featureKey}
        onSave={() => onSaveDefault(featureKey, patch)}
      />
    );
  };

  const renderPrimaryCta = (fullWidth = false) => {
    if (isAdmin) {
      return (
        <button
          type="button"
          id={fullWidth ? 'detailed-export-stl-footer' : 'detailed-export-stl-header'}
          className="primary-btn"
          style={fullWidth ? { width: '100%' } : undefined}
          disabled={!canSubmit}
          onClick={onDownloadStl}
        >
          <Download size={15} strokeWidth={1.6} />
          <span>Export binary STL</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        id={fullWidth ? 'detailed-submit-order-footer' : 'detailed-submit-order-header'}
        className="primary-btn"
        style={fullWidth ? { width: '100%' } : undefined}
        disabled={!canSubmit}
        onClick={onOpenOrderModal}
      >
        {IS_ETSY_SITE ? (
          <>
            <Tag size={15} strokeWidth={1.6} />
            <span>Save design for Etsy</span>
          </>
        ) : IS_DIRECT_SITE ? (
          <>
            <CreditCard size={15} strokeWidth={1.6} />
            <span>Order &amp; pay</span>
            {!fullWidth && storeConfig && (
              <span className="btn-size-badge">
                ${Math.round(storeConfig.fixedPriceCents / 100)} {storeConfig.currency}
              </span>
            )}
          </>
        ) : (
          <>
            <Send size={15} strokeWidth={1.6} />
            <span>Submit custom order</span>
          </>
        )}
      </button>
    );
  };

  return (
    <div className="detailed-screen" role="dialog" aria-modal="true" aria-label="Detailed 3D Model Preview and Touchups">
      <header className="detailed-header">
        <div className="detailed-header-left">
          <button
            type="button"
            id="back-to-map-btn"
            className="secondary-btn"
            style={{ height: 34, padding: '0 12px' }}
            onClick={() => {
              setHealMode(false);
              onBackToMap();
            }}
          >
            <ArrowLeft size={15} strokeWidth={1.6} />
            <span>Back to map</span>
          </button>

          <div className="detailed-title-group">
            <h2 className="detailed-title">{locationLabel}</h2>
            <span className="detailed-subtitle">
              Detailed high-resolution preview &amp; touchups
              {stats ? ` · ${stats.gridCols}×${stats.gridRows} · ${stats.sourceName}` : ''}
            </span>
          </div>
        </div>

        <div className="detailed-header-right">
          {renderPrimaryCta(false)}
        </div>
      </header>

      <div className="detailed-body">
        <div className="detailed-viewport">
          <Preview3DPane
            geometry={geometry}
            stats={stats}
            bounds={bounds}
            rotationDeg={settings.rotationDeg}
            materialMode={materialMode}
            appMode={appMode}
            maxReliefMm={settings.maxReliefMm}
            shadowboxFrame={settings.shadowboxFrame}
            previewQuality="full"
            autoDespike={settings.autoDespike}
            healStrokeCount={healStrokeCount}
            allowTouchup={true}
            externalHealMode={healMode}
            externalBrushRadiusMm={brushRadiusMm}
            onHealModeChange={setHealMode}
            loading={loading}
            statusMessage={statusMessage}
            error={error}
            visible={true}
            onMaterialModeChange={onMaterialModeChange}
            onPreviewQualityChange={() => {}}
            onToggleAutoDespike={() => onSettingsChange({ autoDespike: !settings.autoDespike })}
            onAddHealStroke={onAddHealStroke}
            onUndoHealStroke={onUndoHealStroke}
            onClearHealStrokes={onClearHealStrokes}
            onRegisterSnapshotCapture={onRegisterSnapshotCapture}
          />
        </div>

        <aside className="detailed-sidebar" aria-label="Detailed model touchup controls">
          <div className="sidebar-scroll">
            {/* 1. Terrain touchups */}
            <div className="control-section">
              <div className="detailed-section-title">Terrain touchups</div>
              <div className="section-body">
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
                      id="detailed-toggle-despike"
                      role="switch"
                      aria-checked={settings.autoDespike}
                      className={`toggle-switch ${settings.autoDespike ? 'on' : ''}`}
                      onClick={() => onSettingsChange({ autoDespike: !settings.autoDespike })}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </div>
                </div>

                <div className="field-row">
                  <button
                    type="button"
                    id="detailed-heal-brush-btn"
                    className={`secondary-btn ${healMode ? 'active' : ''}`}
                    style={{ width: '100%' }}
                    onClick={() => setHealMode((v) => !v)}
                  >
                    <Bandage size={15} strokeWidth={1.6} />
                    <span>
                      {healMode ? 'Spot healing brush active' : 'Spot healing brush'}
                    </span>
                  </button>
                  <p className="field-hint">
                    {healMode
                      ? 'Click or drag on the 3D terrain to smooth blemishes (scroll to zoom, right-drag to pan)'
                      : 'Paint directly over minor elevation glitches to blend them smoothly'}
                  </p>
                </div>

                {(healMode || healStrokeCount > 0) && (
                  <>
                    <div className="field-row">
                      <div className="field-label-row">
                        <label htmlFor="detailed-brush-size" className="field-label">
                          Brush radius
                        </label>
                        <span className="field-value">{brushRadiusMm.toFixed(1)} mm</span>
                      </div>
                      <input
                        id="detailed-brush-size"
                        type="range"
                        className="studio-slider"
                        min={2}
                        max={14}
                        step={0.5}
                        value={brushRadiusMm}
                        onChange={(e) => setBrushRadiusMm(Number(e.target.value))}
                      />
                    </div>

                    <div className="btn-row">
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={healStrokeCount === 0}
                        onClick={onUndoHealStroke}
                      >
                        <Undo2 size={14} strokeWidth={1.6} />
                        Undo ({healStrokeCount})
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={healStrokeCount === 0}
                        onClick={onClearHealStrokes}
                      >
                        <Trash2 size={14} strokeWidth={1.6} />
                        Clear
                      </button>
                    </div>
                  </>
                )}

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="detailed-smoothing" className="field-label">
                      Overall smoothing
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
                    id="detailed-smoothing"
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={4}
                    step={1}
                    value={Math.min(4, settings.smoothingPasses)}
                    onChange={(e) => onSettingsChange({ smoothingPasses: Number(e.target.value) })}
                  />
                </div>
              </div>
            </div>

            {/* 2. Finish & relief */}
            <div className="control-section">
              <div className="detailed-section-title">Finish &amp; relief</div>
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
                    {WOOD_LIST.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        className={`wood-swatch-btn ${
                          woodSpecies === w.id && materialMode !== 'neutral' ? 'active' : ''
                        }`}
                        onClick={() => onWoodSpeciesChange(w.id)}
                      >
                        <span className="wood-swatch-dot" style={{ background: w.swatch }} />
                        <span>{w.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="toggle-row">
                  <div className="toggle-label-group">
                    <span className="field-label">Neutral preview</span>
                    <span className="field-hint">High-contrast matte grey</span>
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
                      idPrefix="detailed"
                      widthMm={stockDims.widthMm}
                      depthMm={stockDims.depthMm}
                      onChange={onStockSizeChange}
                    />
                    {effective.stockSizePresets.length > 0 && (
                      <div className="stock-preset-grid">
                        {effective.stockSizePresets.map((p) => {
                          const active =
                            p.widthMm === stockDims.widthMm && p.depthMm === stockDims.depthMm;
                          return (
                            <button
                              key={`${p.widthMm}x${p.depthMm}`}
                              type="button"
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
                    )}
                  </div>
                ) : (
                  effective.stockSizePresets.length >= 2 && (
                    <div className="field-row">
                      <div className="field-label-row">
                        <span className="field-label">Stock size</span>
                        <span className="field-value">
                          {stockDims.widthMm} × {stockDims.depthMm} mm
                        </span>
                      </div>
                      <div className="stock-preset-grid">
                        {effective.stockSizePresets.map((p) => {
                          const active =
                            p.widthMm === stockDims.widthMm && p.depthMm === stockDims.depthMm;
                          return (
                            <button
                              key={`${p.widthMm}x${p.depthMm}`}
                              type="button"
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
                  )
                )}

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="detailed-exaggeration" className="field-label">
                      Vertical exaggeration
                    </label>
                    <span className="field-value-group">
                      <span className="field-value">
                        {currentExag.toFixed(2)}
                        ×{stats?.reliefCapped ? ' (max)' : ''}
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
                    id="detailed-exaggeration"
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
                </div>
              </div>
            </div>

            {/* 3. GPX & Label fine-tune (only if active) */}
            {(visibleTracks.length > 0 || settings.labelEnabled) && (
              <div className="control-section">
                <div className="detailed-section-title">Route &amp; label</div>
                <div className="section-body">
                  {visibleTracks.length > 0 && (
                    <>
                      <div className="field-row">
                        <div className="field-label-row">
                          <label htmlFor="detailed-gpx-width" className="field-label">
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
                          id="detailed-gpx-width"
                          type="range"
                          className="studio-slider"
                          min={1.5}
                          max={5}
                          step={0.1}
                          value={settings.gpxWidthMm}
                          onChange={(e) =>
                            onSettingsChange({ gpxWidthMm: Number(e.target.value) })
                          }
                        />
                      </div>
                      <div className="field-row">
                        <div className="field-label-row">
                          <label htmlFor="detailed-gpx-depth" className="field-label">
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
                          id="detailed-gpx-depth"
                          type="range"
                          className="studio-slider"
                          min={0.4}
                          max={3.5}
                          step={0.1}
                          value={settings.gpxDepthMm}
                          onChange={(e) =>
                            onSettingsChange({ gpxDepthMm: Number(e.target.value) })
                          }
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
                            className={`chip-btn ${!settings.gpxGrooveEnabled ? 'active' : ''}`}
                            style={{ flex: 1, textAlign: 'center', padding: '5px 6px' }}
                            onClick={() => onSettingsChange({ gpxGrooveEnabled: false })}
                          >
                            Rounded
                          </button>
                          <button
                            type="button"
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
                              <label htmlFor="detailed-gpx-groove-width" className="field-label">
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
                              id="detailed-gpx-groove-width"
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
                              <label htmlFor="detailed-gpx-groove-depth" className="field-label">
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
                              id="detailed-gpx-groove-depth"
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
                              <label htmlFor="detailed-gpx-groove-lip" className="field-label">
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
                                    (settings.gpxGrooveLipMm ?? 0.6) -
                                      effective.settings.gpxGrooveLipMm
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
                              id="detailed-gpx-groove-lip"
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
                          <label htmlFor="detailed-gpx-smooth" className="field-label">
                            Route smoothing
                          </label>
                          <span className="field-value-group">
                            <span className="field-value">
                              {settings.gpxSmoothing === 0 ? 'Off' : settings.gpxSmoothing}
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
                          id="detailed-gpx-smooth"
                          type="range"
                          className="studio-slider"
                          min={0}
                          max={10}
                          step={1}
                          value={settings.gpxSmoothing}
                          onChange={(e) =>
                            onSettingsChange({ gpxSmoothing: Number(e.target.value) })
                          }
                        />
                      </div>
                    </>
                  )}

                  {settings.labelEnabled && (
                    <>
                      <div className="field-row">
                        <div className="field-label-row">
                          <label htmlFor="detailed-label-height" className="field-label">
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
                          id="detailed-label-height"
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
                      </div>
                      <div className="field-row">
                        <div className="field-label-row">
                          <label htmlFor="detailed-label-depth" className="field-label">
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
                          id="detailed-label-depth"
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
              </div>
            )}
          </div>

          <div className="sidebar-footer">
            {stats && (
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
            )}
            {renderPrimaryCta(true)}
          </div>
        </aside>
      </div>
    </div>
  );
}
