import { useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Frame,
  Layers,
  Maximize2,
  Route,
  Ruler,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  TreePine,
  Upload,
} from 'lucide-react';
import { boundsDimensionsMeters, formatDistance } from '../core/geo';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import type {
  AppMode,
  ElevationSourcePreference,
  GeoBounds,
  GpxTrack,
  MeshStats,
  ModelSettings,
  WoodSpeciesId,
} from '../core/types';

interface ControlSidebarProps {
  appMode: AppMode;
  bounds: GeoBounds;
  settings: ModelSettings;
  woodSpecies: WoodSpeciesId;
  elevationPref: ElevationSourcePreference;
  tracks: GpxTrack[];
  stats: MeshStats | null;
  gpxError: string | null;
  canAct: boolean;
  activeOrderId: string | null;
  onSettingsChange: (patch: Partial<ModelSettings>) => void;
  onWoodSpeciesChange: (species: WoodSpeciesId) => void;
  onElevationPrefChange: (pref: ElevationSourcePreference) => void;
  onToggleLockSquare: (locked: boolean) => void;
  onAutoFrameGpx: (trackId?: string) => void;
  onUploadGpxFiles: (files: FileList | File[]) => void;
  onLoadSampleGpx: () => void;
  onToggleTrackVisibility: (id: string) => void;
  onRemoveTrack: (id: string) => void;
  onOpenOrderModal: () => void;
  onDownloadStl: () => void;
}

const CONTOUR_INTERVALS = [25, 50, 100, 200];

const WOOD_SWATCHES: Array<{ id: WoodSpeciesId; label: string; color: string }> = [
  { id: 'walnut', label: 'Walnut', color: '#5b3c28' },
  { id: 'maple', label: 'Maple', color: '#d9be98' },
  { id: 'cherry', label: 'Cherry', color: '#9c5c3b' },
  { id: 'oak', label: 'Oak', color: '#b7966b' },
];

export function ControlSidebar({
  appMode,
  bounds,
  settings,
  woodSpecies,
  elevationPref,
  tracks,
  stats,
  gpxError,
  canAct,
  activeOrderId,
  onSettingsChange,
  onWoodSpeciesChange,
  onElevationPrefChange,
  onToggleLockSquare,
  onAutoFrameGpx,
  onUploadGpxFiles,
  onLoadSampleGpx,
  onToggleTrackVisibility,
  onRemoveTrack,
  onOpenOrderModal,
  onDownloadStl,
}: ControlSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);
  const [openSections, setOpenSections] = useState({
    woodAndFrame: true,
    gpx: true,
    relief: true,
    cncShop: true,
  });

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const dims = boundsDimensionsMeters(bounds);

  return (
    <aside className="control-sidebar" aria-label="Carving configuration controls">
      <div className="sidebar-scroll">
        {appMode === 'shop' && activeOrderId && (
          <div className="active-order-banner">
            Loaded Order <strong>{activeOrderId}</strong>
          </div>
        )}

        {/* 1. Wood Species & Integral Frame */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('woodAndFrame')}
            aria-expanded={openSections.woodAndFrame}
          >
            <span className="section-header-left">
              <TreePine size={15} className="section-header-icon" />
              <span>Wood &amp; Frame</span>
            </span>
            {openSections.woodAndFrame ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>

          {openSections.woodAndFrame && (
            <div className="section-body">
              <div className="field-row">
                <div className="field-label-row">
                  <span className="field-label">Wood Species</span>
                  <span className="field-value">{WOOD_PALETTES[woodSpecies].label}</span>
                </div>
                <div className="wood-swatch-grid">
                  {WOOD_SWATCHES.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      id={`wood-${w.id}`}
                      className={`wood-swatch-btn ${woodSpecies === w.id ? 'active' : ''}`}
                      onClick={() => onWoodSpeciesChange(w.id)}
                    >
                      <span className="wood-swatch-dot" style={{ background: w.color }} />
                      <span>{w.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-label-row">
                <span className="field-label">Carving Stock Size</span>
                <span className="field-value">
                  {settings.outputSizeMm} × {settings.outputSizeMm} mm
                </span>
              </div>

              {/* Integral Frame Option */}
              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Frame size={13} style={{ color: 'var(--accent-primary)' }} />
                    Integral Wood Frame
                  </span>
                  <span className="field-hint">Machined raised border around the map</span>
                </div>
                <button
                  type="button"
                  id="toggle-frame"
                  role="switch"
                  aria-checked={settings.frameEnabled}
                  className={`toggle-switch ${settings.frameEnabled ? 'on' : ''}`}
                  onClick={() => onSettingsChange({ frameEnabled: !settings.frameEnabled })}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              {settings.frameEnabled && (
                <div className="sub-controls">
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-frame-width" className="field-label">
                        Border Width
                      </label>
                      <span className="field-value">{settings.frameWidthMm.toFixed(0)} mm</span>
                    </div>
                    <input
                      id="slider-frame-width"
                      type="range"
                      className="studio-slider"
                      min={4}
                      max={18}
                      step={1}
                      value={settings.frameWidthMm}
                      onChange={(e) => onSettingsChange({ frameWidthMm: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-frame-height" className="field-label">
                        Border Rim Height
                      </label>
                      <span className="field-value">
                        {Math.min(settings.frameHeightMm, settings.maxReliefMm).toFixed(1)} mm
                      </span>
                    </div>
                    <input
                      id="slider-frame-height"
                      type="range"
                      className="studio-slider"
                      min={4}
                      max={settings.maxReliefMm}
                      step={0.5}
                      value={Math.min(settings.frameHeightMm, settings.maxReliefMm)}
                      onChange={(e) => onSettingsChange({ frameHeightMm: Number(e.target.value) })}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 2. GPX Routes (Raised Ridge or V-Shaped Groove) */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('gpx')}
            aria-expanded={openSections.gpx}
          >
            <span className="section-header-left">
              <Route size={15} className="section-header-icon" />
              <span>GPX Trail Overlay</span>
              {tracks.length > 0 && <span className="section-count-badge">{tracks.length}</span>}
            </span>
            {openSections.gpx ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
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
                <Upload size={18} style={{ color: 'var(--accent-trail)' }} />
                <p className="gpx-dropzone-title">Drop .gpx file(s) or click to upload</p>
                <p className="gpx-dropzone-sub">Add your hike, run, ski tour, or bike route</p>
              </div>

              <div className="btn-row">
                <button
                  type="button"
                  id="load-sample-gpx-btn"
                  className="secondary-btn"
                  onClick={onLoadSampleGpx}
                >
                  <Route size={13} />
                  Sample GPX
                </button>
                <button
                  type="button"
                  id="auto-frame-gpx-btn"
                  className="secondary-btn"
                  disabled={tracks.filter((t) => t.visible).length === 0}
                  onClick={() => onAutoFrameGpx()}
                >
                  <Crosshair size={13} />
                  Auto-Frame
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
                        <Crosshair size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={track.visible ? 'Hide route' : 'Show route'}
                        onClick={() => onToggleTrackVisibility(track.id)}
                      >
                        {track.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Remove route"
                        onClick={() => onRemoveTrack(track.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Raised Ridge vs V-Shaped Groove */}
              <div className="field-row">
                <span className="field-label">Route Carve Style</span>
                <div className="btn-row">
                  <button
                    type="button"
                    id="gpx-style-raised"
                    className={`secondary-btn ${settings.gpxStyle === 'raised' ? 'active' : ''}`}
                    onClick={() => onSettingsChange({ gpxStyle: 'raised' })}
                  >
                    Raised Ridge
                  </button>
                  <button
                    type="button"
                    id="gpx-style-vgroove"
                    className={`secondary-btn ${settings.gpxStyle === 'v-groove' ? 'active' : ''}`}
                    onClick={() => onSettingsChange({ gpxStyle: 'v-groove' })}
                  >
                    V-Groove
                  </button>
                </div>
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-gpx-width" className="field-label">
                    {settings.gpxStyle === 'v-groove' ? 'Groove Width' : 'Ridge Width'}
                  </label>
                  <span className="field-value">{settings.gpxWidthMm.toFixed(1)} mm</span>
                </div>
                <input
                  id="slider-gpx-width"
                  type="range"
                  className="studio-slider trail-slider"
                  min={0.8}
                  max={5}
                  step={0.2}
                  value={settings.gpxWidthMm}
                  onChange={(e) => onSettingsChange({ gpxWidthMm: Number(e.target.value) })}
                />
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-gpx-depth" className="field-label">
                    {settings.gpxStyle === 'v-groove' ? 'V-Groove Depth' : 'Ridge Height'}
                  </label>
                  <span className="field-value">{settings.gpxDepthMm.toFixed(1)} mm</span>
                </div>
                <input
                  id="slider-gpx-depth"
                  type="range"
                  className="studio-slider trail-slider"
                  min={0.4}
                  max={3.5}
                  step={0.1}
                  value={settings.gpxDepthMm}
                  onChange={(e) => onSettingsChange({ gpxDepthMm: Number(e.target.value) })}
                />
              </div>
            </div>
          )}
        </div>

        {/* 3. Terrain Relief & Style */}
        <div className="control-section">
          <button
            type="button"
            className="section-header-btn"
            onClick={() => toggleSection('relief')}
            aria-expanded={openSections.relief}
          >
            <span className="section-header-left">
              <Compass size={15} className="section-header-icon" />
              <span>Terrain &amp; Relief</span>
            </span>
            {openSections.relief ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>

          {openSections.relief && (
            <div className="section-body">
              <div className="field-label-row">
                <span className="field-label">Selected Area</span>
                <span className="field-value">
                  {formatDistance(dims.widthMeters)} × {formatDistance(dims.heightMeters)}
                </span>
              </div>

              <div className="field-row">
                <div className="field-label-row">
                  <label htmlFor="slider-exaggeration" className="field-label">
                    Vertical Exaggeration
                  </label>
                  <span className="field-value">
                    {(stats
                      ? stats.effectiveExaggeration
                      : settings.verticalExaggeration
                    ).toFixed(2)}×
                    {stats?.reliefCapped ? ' (max)' : ''}
                  </span>
                </div>
                <input
                  id="slider-exaggeration"
                  type="range"
                  className="studio-slider"
                  min={stats ? Math.min(0.5, Math.max(0.1, Number((stats.maxPossibleExaggeration * 0.5).toFixed(2)))) : 0.5}
                  max={stats ? stats.maxPossibleExaggeration : 5}
                  step={0.01}
                  value={
                    stats
                      ? Math.min(settings.verticalExaggeration, stats.maxPossibleExaggeration)
                      : settings.verticalExaggeration
                  }
                  onChange={(e) =>
                    onSettingsChange({ verticalExaggeration: Number(e.target.value) })
                  }
                />
                {stats && (
                  <p className="field-hint">
                    Carved relief: <strong>{stats.actualReliefMm.toFixed(1)} mm</strong> of{' '}
                    {settings.maxReliefMm} mm max (up to {stats.maxPossibleExaggeration.toFixed(2)}×)
                  </p>
                )}
              </div>

              {/* Sea-Level / Water Flattening */}
              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label">Flatten Water / Lakes</span>
                  <span className="field-hint">Level flat pockets below elevation threshold</span>
                </div>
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

              {settings.flattenWater && (
                <div className="sub-controls">
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-water-level" className="field-label">
                        Water Elevation
                      </label>
                      <span className="field-value">{settings.waterLevelM} m</span>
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
                        Shoreline Step
                      </label>
                      <span className="field-value">{settings.waterDropMm.toFixed(1)} mm</span>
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

              {/* Raised Contour Lines */}
              <div className="toggle-row">
                <div className="toggle-label-group">
                  <span className="field-label">Raised Contour Lines</span>
                  <span className="field-hint">Topographic lines carved along slopes</span>
                </div>
                <button
                  type="button"
                  id="toggle-contour-lines"
                  role="switch"
                  aria-checked={settings.contourLines}
                  className={`toggle-switch ${settings.contourLines ? 'on' : ''}`}
                  onClick={() => onSettingsChange({ contourLines: !settings.contourLines })}
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              {settings.contourLines && (
                <div className="sub-controls">
                  <div className="field-row">
                    <div className="field-label-row">
                      <span className="field-label">Contour Interval</span>
                      <span className="field-value">{settings.contourIntervalM} m</span>
                    </div>
                    <div className="chip-row">
                      {CONTOUR_INTERVALS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`chip-btn ${settings.contourIntervalM === m ? 'active' : ''}`}
                          onClick={() => onSettingsChange({ contourIntervalM: m })}
                        >
                          {m} m
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field-row">
                    <div className="field-label-row">
                      <label htmlFor="slider-contour-height" className="field-label">
                        Line Height
                      </label>
                      <span className="field-value">{settings.contourHeightMm.toFixed(1)} mm</span>
                    </div>
                    <input
                      id="slider-contour-height"
                      type="range"
                      className="studio-slider"
                      min={0.2}
                      max={1.5}
                      step={0.1}
                      value={settings.contourHeightMm}
                      onChange={(e) =>
                        onSettingsChange({ contourHeightMm: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Shop-Only Technical CNC Settings */}
        {appMode === 'shop' && (
          <div className="control-section">
            <button
              type="button"
              className="section-header-btn"
              onClick={() => toggleSection('cncShop')}
              aria-expanded={openSections.cncShop}
            >
              <span className="section-header-left">
                <SlidersHorizontal size={15} className="section-header-icon" />
                <span>CNC Stock &amp; Mesh (Shop)</span>
              </span>
              {openSections.cncShop ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>

            {openSections.cncShop && (
              <div className="section-body">
                <div className="field-row">
                  <span className="field-label">Elevation Data Source</span>
                  <div className="btn-row">
                    <button
                      type="button"
                      id="elev-source-auto"
                      className={`secondary-btn ${elevationPref === 'auto' ? 'active' : ''}`}
                      onClick={() => onElevationPrefChange('auto')}
                    >
                      Auto 1m LiDAR
                    </button>
                    <button
                      type="button"
                      id="elev-source-terrarium"
                      className={`secondary-btn ${elevationPref === 'terrarium' ? 'active' : ''}`}
                      onClick={() => onElevationPrefChange('terrarium')}
                    >
                      Global 30m
                    </button>
                  </div>
                  {stats && <p className="field-hint">Active: {stats.sourceName}</p>}
                </div>

                <div className="btn-row">
                  <button
                    type="button"
                    id="shape-square-lock"
                    className={`secondary-btn ${settings.lockSquare ? 'active' : ''}`}
                    onClick={() => onToggleLockSquare(true)}
                  >
                    <Square size={13} />
                    Square 1:1
                  </button>
                  <button
                    type="button"
                    id="shape-free-rect"
                    className={`secondary-btn ${!settings.lockSquare ? 'active' : ''}`}
                    onClick={() => onToggleLockSquare(false)}
                  >
                    <Maximize2 size={13} />
                    Free Rect
                  </button>
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="slider-output-size" className="field-label">
                      <Ruler size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                      Stock Size
                    </label>
                    <span className="field-value">{settings.outputSizeMm} mm</span>
                  </div>
                  <input
                    id="slider-output-size"
                    type="range"
                    className="studio-slider"
                    min={80}
                    max={300}
                    step={5}
                    value={settings.outputSizeMm}
                    onChange={(e) => onSettingsChange({ outputSizeMm: Number(e.target.value) })}
                  />
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="slider-max-relief" className="field-label">
                      Max Relief Cap
                    </label>
                    <span className="field-value">{settings.maxReliefMm.toFixed(1)} mm</span>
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
                      Base Thickness
                    </label>
                    <span className="field-value">{settings.baseThicknessMm.toFixed(1)} mm</span>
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
                      Mesh Resolution
                    </label>
                    <span className="field-value">{settings.meshResolution} pts</span>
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
                      DEM Smoothing
                    </label>
                    <span className="field-value">
                      {settings.smoothingPasses === 0 ? 'Off' : `${settings.smoothingPasses}×`}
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
                <span className="spec-label">Carved Relief</span>
                <span className="spec-value">
                  {stats.actualReliefMm.toFixed(1)} / {settings.maxReliefMm} mm
                </span>
              </div>
            </div>

            {appMode === 'shop' && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="watertight-pill">
                  <CheckCircle2 size={13} />
                  Watertight Z-up STL
                </span>
                <span className="field-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Layers size={11} />
                  {stats.gridCols}×{stats.gridRows} · {(stats.triangleCount / 1000).toFixed(0)}k tris
                </span>
              </div>
            )}
          </>
        ) : (
          <span className="field-hint">Fetching elevation tiles…</span>
        )}

        {appMode === 'customer' ? (
          <button
            type="button"
            id="sidebar-submit-order-btn"
            className="primary-btn"
            style={{ width: '100%' }}
            disabled={!canAct}
            onClick={onOpenOrderModal}
          >
            <Send size={14} />
            <span>Submit Custom Order</span>
          </button>
        ) : (
          <button
            type="button"
            id="sidebar-download-stl-btn"
            className="primary-btn"
            style={{ width: '100%' }}
            disabled={!canAct}
            onClick={onDownloadStl}
          >
            <Download size={15} />
            <span>Export Binary STL</span>
          </button>
        )}
      </div>
    </aside>
  );
}
