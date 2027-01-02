import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  MapPin,
  Plus,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  getEffectiveDefaults,
  getStockDimsMm,
  type SavedFeatureDefaults,
} from '../core/defaults';
import {
  boundsDimensionsMeters,
  FAMOUS_PLACES,
  fitBoundsToAspect,
  formatDistance,
} from '../core/geo';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import {
  LABEL_FONTS,
  MAX_LABEL_FONT_MM,
  MIN_LABEL_FONT_MM,
} from '../core/mesh/labelVector';
import { MARKER_SHAPE_META, MARKER_STYLE_META } from '../core/mesh/markersMesh';
import type {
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
import type { MarkerDraftPreset } from './ControlSidebar';

export type GuidedStepId = 'gpx' | 'terrain' | 'label' | 'wood' | 'detailed';

export const GUIDED_STEPS: ReadonlyArray<{
  id: GuidedStepId;
  shortLabel: string;
  title: string;
  subtitle: string;
  optional?: boolean;
}> = [
  {
    id: 'gpx',
    shortLabel: 'GPX',
    title: 'Upload a GPX route',
    subtitle: 'Optional — drop a hike, run, ski tour, or bike route to carve as a raised trail.',
    optional: true,
  },
  {
    id: 'terrain',
    shortLabel: 'Terrain',
    title: 'Frame terrain & relief',
    subtitle: 'Search a place above or drag the green box on the map, then tune vertical relief.',
  },
  {
    id: 'label',
    shortLabel: 'Label',
    title: 'Bottom engraved label',
    subtitle: 'Optional — add a clean vector-engraved title strip along the bottom edge.',
    optional: true,
  },
  {
    id: 'wood',
    shortLabel: 'Wood',
    title: 'Wood species & frame',
    subtitle: 'Choose your solid hardwood and whether to float-mount it in a black shadowbox.',
  },
  {
    id: 'detailed',
    shortLabel: 'Detailed',
    title: 'Generate detailed model',
    subtitle: 'Load full high-resolution LiDAR terrain to inspect, touch up, and finalize.',
  },
];

const WOOD_SWATCHES: Array<{ id: WoodSpeciesId; label: string; color: string }> = [
  { id: 'walnut', label: 'Walnut', color: '#5b3c28' },
  { id: 'maple', label: 'Maple', color: '#d9be98' },
  { id: 'cherry', label: 'Cherry', color: '#9c5c3b' },
  { id: 'oak', label: 'Oak', color: '#b7966b' },
];

interface GuidedSidebarProps {
  stepIndex: number;
  locationLabel: string;
  bounds: GeoBounds;
  settings: ModelSettings;
  woodSpecies: WoodSpeciesId;
  materialMode: PreviewMaterialMode;
  tracks: GpxTrack[];
  markers: MapMarker[];
  selectedMarkerId: string | null;
  placingMarker: boolean;
  markerPreset: MarkerDraftPreset;
  stats: MeshStats | null;
  gpxError: string | null;
  canAct: boolean;
  savedDefaults: SavedFeatureDefaults;
  onStepChange: (nextIndex: number) => void;
  onSwitchToStudio: () => void;
  onSelectLocation: (bounds: GeoBounds, label: string) => void;
  onStockSizeChange: (widthMm: number, depthMm: number) => void;
  onSettingsChange: (patch: Partial<ModelSettings>) => void;
  onWoodSpeciesChange: (species: WoodSpeciesId) => void;
  onMaterialModeChange: (mode: PreviewMaterialMode) => void;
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
  onGenerateDetailed: () => void;
}

export function GuidedSidebar({
  stepIndex,
  locationLabel,
  bounds,
  settings,
  woodSpecies,
  materialMode,
  tracks,
  markers,
  selectedMarkerId,
  placingMarker,
  markerPreset,
  stats,
  gpxError,
  canAct,
  savedDefaults,
  onStepChange,
  onSwitchToStudio,
  onSelectLocation,
  onStockSizeChange,
  onSettingsChange,
  onWoodSpeciesChange,
  onMaterialModeChange,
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
  onGenerateDetailed,
}: GuidedSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);
  const [showMarkersPanel, setShowMarkersPanel] = useState(false);

  const clampedIdx = Math.max(0, Math.min(GUIDED_STEPS.length - 1, stepIndex));
  const currentStep = GUIDED_STEPS[clampedIdx];
  const isFirst = clampedIdx === 0;
  const isLast = clampedIdx === GUIDED_STEPS.length - 1;

  const dims = boundsDimensionsMeters(bounds);
  const stockDims = getStockDimsMm(settings);
  const stockAspect = stockDims.widthMm / stockDims.depthMm;
  const effective = getEffectiveDefaults(savedDefaults);
  const savedPresets = effective.stockSizePresets;
  const currentExag = Number(
    (stats ? stats.effectiveExaggeration : settings.verticalExaggeration).toFixed(2)
  );
  const isNeutral = materialMode === 'neutral';
  const visibleTracks = tracks.filter((t) => t.visible);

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

  return (
    <aside className="control-sidebar guided-sidebar" aria-label="Guided carving builder">
      {/* Stepper Header */}
      <div className="guided-header">
        <div className="guided-header-top">
          <span className="guided-step-counter">
            Step {clampedIdx + 1} of {GUIDED_STEPS.length}
          </span>
          <button
            type="button"
            id="guided-switch-studio-btn"
            className="guided-studio-link"
            onClick={onSwitchToStudio}
          >
            <SlidersHorizontal size={12} strokeWidth={1.8} />
            <span>Full studio</span>
          </button>
        </div>

        <nav className="guided-stepper" aria-label="Creation steps">
          {GUIDED_STEPS.map((st, idx) => {
            const done = idx < clampedIdx;
            const active = idx === clampedIdx;
            return (
              <button
                key={st.id}
                type="button"
                id={`guided-step-tab-${st.id}`}
                className={`guided-step-pill ${active ? 'active' : ''} ${done ? 'done' : ''}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => onStepChange(idx)}
              >
                <span className="guided-step-dot">
                  {done ? <Check size={10} strokeWidth={2.6} /> : idx + 1}
                </span>
                <span className="guided-step-pill-label">{st.shortLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="guided-step-heading">
          <h2 className="guided-step-title">{currentStep.title}</h2>
          <p className="guided-step-subtitle">{currentStep.subtitle}</p>
        </div>
      </div>

      {/* Step Body */}
      <div className="sidebar-scroll guided-body">
        {/* STEP 1: GPX ROUTE */}
        {currentStep.id === 'gpx' && (
          <div className="guided-step-content">
            <input
              ref={fileInputRef}
              id="guided-gpx-file-input"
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
              className={`gpx-dropzone guided-dropzone ${draggingOver ? 'dragging' : ''}`}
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
              <Upload size={18} strokeWidth={1.6} style={{ color: 'var(--accent-primary)' }} />
              <p className="gpx-dropzone-title">Drop .gpx file or click to upload</p>
              <p className="gpx-dropzone-sub">Strava, Garmin, AllTrails, Gaia, or CalTopo GPX</p>
            </div>

            <div className="btn-row">
              <button
                type="button"
                id="guided-sample-gpx-btn"
                className="secondary-btn"
                onClick={onLoadSampleGpx}
              >
                Try sample GPX
              </button>
              <button
                type="button"
                id="guided-auto-frame-gpx-btn"
                className="secondary-btn"
                disabled={visibleTracks.length === 0}
                onClick={() => onAutoFrameGpx()}
              >
                <Crosshair size={14} strokeWidth={1.6} />
                Auto-frame
              </button>
            </div>

            {gpxError && <div className="error-banner">{gpxError}</div>}

            {tracks.length > 0 ? (
              <>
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

                <div className="field-row">
                  <div className="field-label-row">
                    <span className="field-label">Trail profile</span>
                    <span className="field-value">
                      {settings.gpxGrooveEnabled ? 'Paint groove' : 'Rounded'}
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
                    <p className="field-hint">Capped center channel for paint-pen fill</p>
                  )}
                </div>

                <div className="field-row">
                  <div className="field-label-row">
                    <label htmlFor="guided-gpx-width" className="field-label">
                      Ridge width
                    </label>
                    <span className="field-value">{settings.gpxWidthMm.toFixed(1)} mm</span>
                  </div>
                  <input
                    id="guided-gpx-width"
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
                    <label htmlFor="guided-gpx-depth" className="field-label">
                      Ridge height
                    </label>
                    <span className="field-value">{settings.gpxDepthMm.toFixed(1)} mm</span>
                  </div>
                  <input
                    id="guided-gpx-depth"
                    type="range"
                    className="studio-slider"
                    min={0.4}
                    max={3.5}
                    step={0.1}
                    value={settings.gpxDepthMm}
                    onChange={(e) => onSettingsChange({ gpxDepthMm: Number(e.target.value) })}
                  />
                </div>

                {settings.gpxGrooveEnabled && (
                  <div className="sub-controls">
                    <div className="field-row">
                      <div className="field-label-row">
                        <label htmlFor="guided-gpx-groove-width" className="field-label">
                          Groove width
                        </label>
                        <span className="field-value">
                          {(settings.gpxGrooveWidthMm ?? 1.0).toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        id="guided-gpx-groove-width"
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
                        <label htmlFor="guided-gpx-groove-depth" className="field-label">
                          Groove depth
                        </label>
                        <span className="field-value">
                          {(settings.gpxGrooveDepthMm ?? 0.5).toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        id="guided-gpx-groove-depth"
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
                        <label htmlFor="guided-gpx-groove-lip" className="field-label">
                          Lip width
                        </label>
                        <span className="field-value">
                          {(settings.gpxGrooveLipMm ?? 0.6).toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        id="guided-gpx-groove-lip"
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
                    <label htmlFor="guided-gpx-smooth" className="field-label">
                      Route smoothing
                    </label>
                    <span className="field-value">
                      {settings.gpxSmoothing === 0 ? 'Off' : settings.gpxSmoothing}
                    </span>
                  </div>
                  <input
                    id="guided-gpx-smooth"
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={10}
                    step={1}
                    value={settings.gpxSmoothing}
                    onChange={(e) => onSettingsChange({ gpxSmoothing: Number(e.target.value) })}
                  />
                </div>
              </>
            ) : (
              <div className="guided-tip-box">
                No GPX file? No problem—click <strong>Skip</strong> below to carve any mountain, valley, or lake on Earth without a trail.
              </div>
            )}
          </div>
        )}

        {/* STEP 2: TERRAIN SELECTION & VERTICAL EXAGGERATION */}
        {currentStep.id === 'terrain' && (
          <div className="guided-step-content">
            <div className="guided-tip-box">
              Use the <strong>Search location</strong> bar at the top or drag &amp; resize the green frame on the map to choose your exact area.
            </div>

            <div className="field-row">
              <span className="field-label">Quick featured peaks</span>
              <div className="guided-places-chips">
                {FAMOUS_PLACES.slice(0, 4).map((place) => (
                  <button
                    key={place.name}
                    type="button"
                    className={`chip-btn ${locationLabel === place.name ? 'active' : ''}`}
                    onClick={() => {
                      const nextBounds = settings.lockSquare
                        ? fitBoundsToAspect(place.bounds, stockAspect)
                        : place.bounds;
                      onSelectLocation(nextBounds, place.name);
                    }}
                  >
                    {place.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-label-row">
              <span className="field-label">Selected area</span>
              <span className="field-value">
                {formatDistance(dims.widthMeters)} × {formatDistance(dims.heightMeters)}
              </span>
            </div>

            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="guided-exaggeration" className="field-label">
                  Vertical exaggeration
                </label>
                <span className="field-value">
                  {currentExag.toFixed(2)}×{stats?.reliefCapped ? ' (max)' : ''}
                </span>
              </div>
              <input
                id="guided-exaggeration"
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

            <div className="field-row">
              <div className="field-label-row">
                <label htmlFor="guided-rotation" className="field-label">
                  Map rotation
                </label>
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
              </div>
              <input
                id="guided-rotation"
                type="range"
                className="studio-slider"
                min={-180}
                max={180}
                step={1}
                value={settings.rotationDeg}
                onChange={(e) => onSettingsChange({ rotationDeg: Number(e.target.value) })}
              />
            </div>

            <div className="toggle-row">
              <div className="toggle-label-group">
                <span className="field-label">Flatten water</span>
                <span className="field-hint">Level lakes &amp; ocean below elevation</span>
              </div>
              <button
                type="button"
                id="guided-toggle-water"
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
                    <label htmlFor="guided-water-level" className="field-label">
                      Water elevation
                    </label>
                    <span className="field-value">{settings.waterLevelM} m</span>
                  </div>
                  <input
                    id="guided-water-level"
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
                    <label htmlFor="guided-water-drop" className="field-label">
                      Shoreline step
                    </label>
                    <span className="field-value">{settings.waterDropMm.toFixed(1)} mm</span>
                  </div>
                  <input
                    id="guided-water-drop"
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

            {/* Optional Map Markers drawer inside Terrain step */}
            <div className="guided-markers-box">
              <div className="field-label-row">
                <span className="field-label">
                  Map markers {markers.length > 0 ? `(${markers.length})` : '(optional)'}
                </span>
                <button
                  type="button"
                  className="inline-reset-btn"
                  onClick={() => setShowMarkersPanel((v) => !v)}
                >
                  {showMarkersPanel || markers.length > 0 ? 'Hide' : 'Add pins'}
                </button>
              </div>
              {(showMarkersPanel || markers.length > 0 || placingMarker) && (
                <div className="sub-controls" style={{ marginTop: 6 }}>
                  <div className="btn-row">
                    <button
                      type="button"
                      className={`secondary-btn ${placingMarker ? 'active' : ''}`}
                      onClick={onTogglePlacingMarker}
                    >
                      <MapPin size={13} strokeWidth={1.7} />
                      <span>{placingMarker ? 'Click map…' : 'Place on map'}</span>
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={onAddMarkerAtCenter}
                    >
                      <Plus size={13} strokeWidth={1.7} />
                      <span>At center</span>
                    </button>
                  </div>
                  <div className="marker-style-grid">
                    {(['socket', 'hole', 'emboss', 'deboss'] as MapMarkerStyle[]).map((styleId) => (
                      <button
                        key={styleId}
                        type="button"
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
                  {(activeMarkerStyle === 'emboss' || activeMarkerStyle === 'deboss') && (
                    <div className="marker-shape-grid">
                      {(['circle', 'star', 'triangle', 'diamond', 'heart', 'cross'] as MapMarkerShape[]).map(
                        (shapeId) => (
                          <button
                            key={shapeId}
                            type="button"
                            className={`chip-btn ${activeMarkerShape === shapeId ? 'active' : ''}`}
                            onClick={() => updateActiveMarkerOrPreset({ shape: shapeId })}
                          >
                            {MARKER_SHAPE_META[shapeId].label}
                          </button>
                        )
                      )}
                    </div>
                  )}
                  <div className="field-row">
                    <div className="field-label-row">
                      <span className="field-label">Size / Depth</span>
                      <span className="field-value">
                        {activeMarkerDia.toFixed(1)} × {activeMarkerDepth.toFixed(1)} mm
                      </span>
                    </div>
                    <input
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
                  {markers.length > 0 && (
                    <div className="marker-list">
                      {markers.map((m, idx) => (
                        <div
                          key={m.id}
                          className={`marker-list-item ${m.id === selectedMarkerId ? 'active' : ''}`}
                        >
                          <button
                            type="button"
                            className="marker-list-select"
                            onClick={() => onSelectMarker(m.id === selectedMarkerId ? null : m.id)}
                          >
                            <span className={`marker-dot style-${m.style}`} />
                            <span className="marker-list-meta">
                              <span className="marker-list-title">
                                {m.label?.trim() || `Marker ${idx + 1}`}
                              </span>
                              <span className="marker-list-sub">
                                {MARKER_STYLE_META[m.style].shortLabel} · {m.diameterMm.toFixed(1)} mm
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={() => onRemoveMarker(m.id)}
                            title="Remove marker"
                          >
                            <Trash2 size={13} strokeWidth={1.6} />
                          </button>
                        </div>
                      ))}
                      {markers.length > 1 && (
                        <button
                          type="button"
                          className="secondary-btn"
                          style={{ width: '100%', height: 26, fontSize: 11.5 }}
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
          </div>
        )}

        {/* STEP 3: BOTTOM LABEL */}
        {currentStep.id === 'label' && (
          <div className="guided-step-content">
            <div className="toggle-row">
              <div className="toggle-label-group">
                <span className="field-label">Engraved label plaque</span>
                <span className="field-hint">Flat raised or recessed strip at bottom</span>
              </div>
              <button
                type="button"
                id="guided-toggle-label"
                role="switch"
                aria-checked={settings.labelEnabled}
                className={`toggle-switch ${settings.labelEnabled ? 'on' : ''}`}
                onClick={() => onSettingsChange({ labelEnabled: !settings.labelEnabled })}
              >
                <span className="toggle-knob" />
              </button>
            </div>

            {settings.labelEnabled ? (
              <>
                <div className="field-row">
                  <label htmlFor="guided-label-text" className="field-label">
                    Label text
                  </label>
                  <input
                    id="guided-label-text"
                    type="text"
                    className="text-input"
                    maxLength={36}
                    placeholder="e.g. Mount Rundle"
                    value={settings.labelText}
                    onChange={(e) => onSettingsChange({ labelText: e.target.value })}
                  />
                </div>

                <div className="field-row">
                  <span className="field-label">Font</span>
                  <div className="source-grid">
                    {(Object.keys(LABEL_FONTS) as LabelFontId[]).map((fontId) => (
                      <button
                        key={fontId}
                        type="button"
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
                    <label htmlFor="guided-label-size" className="field-label">
                      Text size
                    </label>
                    <span className="field-value">{settings.labelFontSizeMm.toFixed(1)} mm</span>
                  </div>
                  <input
                    id="guided-label-size"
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
                    <label htmlFor="guided-label-height" className="field-label">
                      Plaque height
                    </label>
                    <span className="field-value">{settings.labelPlateHeightMm.toFixed(1)} mm</span>
                  </div>
                  <input
                    id="guided-label-height"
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
                    <label htmlFor="guided-label-depth" className="field-label">
                      Engrave depth
                    </label>
                    <span className="field-value">{settings.labelEngraveDepthMm.toFixed(1)} mm</span>
                  </div>
                  <input
                    id="guided-label-depth"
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
            ) : (
              <div className="guided-tip-box">
                Prefer pure edge-to-edge terrain? Leave this off and click <strong>Skip</strong> or <strong>Next</strong>.
              </div>
            )}
          </div>
        )}

        {/* STEP 4: WOOD & FRAME */}
        {currentStep.id === 'wood' && (
          <div className="guided-step-content">
            <div className="field-row">
              <div className="field-label-row">
                <span className="field-label">Wood species</span>
                <span className="field-value">{WOOD_PALETTES[woodSpecies].label}</span>
              </div>
              <div className="wood-swatch-grid">
                {WOOD_SWATCHES.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    id={`guided-wood-${w.id}`}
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
                <span className="field-hint">High-contrast matte view without wood grain</span>
              </div>
              <button
                type="button"
                id="guided-toggle-neutral"
                role="switch"
                aria-checked={isNeutral}
                className={`toggle-switch ${isNeutral ? 'on' : ''}`}
                onClick={() => onMaterialModeChange(isNeutral ? woodSpecies : 'neutral')}
              >
                <span className="toggle-knob" />
              </button>
            </div>

            <div className="toggle-row">
              <div className="toggle-label-group">
                <span className="field-label">Black shadowbox frame</span>
                <span className="field-hint">Float-mounted on white mat, ready to hang</span>
              </div>
              <button
                type="button"
                id="guided-toggle-frame"
                role="switch"
                aria-checked={settings.shadowboxFrame}
                className={`toggle-switch ${settings.shadowboxFrame ? 'on' : ''}`}
                onClick={() => onSettingsChange({ shadowboxFrame: !settings.shadowboxFrame })}
              >
                <span className="toggle-knob" />
              </button>
            </div>

            {savedPresets.length >= 2 ? (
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
                  {stockDims.widthMm} × {stockDims.depthMm} mm solid hardwood
                </span>
              </div>
            )}
          </div>
        )}

        {/* STEP 5: GENERATE DETAILED MODEL */}
        {currentStep.id === 'detailed' && (
          <div className="guided-step-content">
            <div className="guided-summary-card">
              <div className="guided-summary-row">
                <span>Location</span>
                <strong>{locationLabel}</strong>
              </div>
              <div className="guided-summary-row">
                <span>GPX Route</span>
                <strong>
                  {visibleTracks.length > 0
                    ? `${visibleTracks.length} route${visibleTracks.length === 1 ? '' : 's'} (${
                        settings.gpxGrooveEnabled ? 'Paint groove' : 'Rounded'
                      })`
                    : 'Terrain only'}
                </strong>
              </div>
              <div className="guided-summary-row">
                <span>Relief &amp; Scale</span>
                <strong>
                  {stats
                    ? `${stats.actualReliefMm.toFixed(1)} mm · ${currentExag.toFixed(2)}×`
                    : `${currentExag.toFixed(2)}×`}
                </strong>
              </div>
              {markers.length > 0 && (
                <div className="guided-summary-row">
                  <span>Map Markers</span>
                  <strong>
                    {markers.length} {markers.length === 1 ? 'pin' : 'pins'}
                  </strong>
                </div>
              )}
              <div className="guided-summary-row">
                <span>Bottom Label</span>
                <strong>
                  {settings.labelEnabled && settings.labelText.trim()
                    ? `"${settings.labelText.trim()}"`
                    : 'None'}
                </strong>
              </div>
              <div className="guided-summary-row">
                <span>Wood &amp; Frame</span>
                <strong>
                  {WOOD_PALETTES[woodSpecies].label} ·{' '}
                  {settings.shadowboxFrame ? 'Black Shadowbox' : 'Unframed'}
                </strong>
              </div>
              <div className="guided-summary-row">
                <span>Stock Size</span>
                <strong>
                  {stockDims.widthMm} × {stockDims.depthMm} mm
                </strong>
              </div>
            </div>

            <div className="guided-tip-box">
              Next, we&apos;ll load high-resolution <strong>1 m LiDAR</strong> detail (where available) so you can inspect the carving up close, touch up any blemishes, and finalize your design.
            </div>
          </div>
        )}
      </div>

      {/* Sticky Guided Footer */}
      <div className="sidebar-footer guided-footer">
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

        {isLast ? (
          <div className="guided-nav-row">
            <button
              type="button"
              id="guided-back-btn"
              className="secondary-btn"
              onClick={() => onStepChange(clampedIdx - 1)}
            >
              <ArrowLeft size={14} strokeWidth={1.7} />
              <span>Back</span>
            </button>
            <button
              type="button"
              id="guided-generate-detailed-btn"
              className="primary-btn"
              style={{ flex: 1 }}
              disabled={!canAct}
              onClick={onGenerateDetailed}
            >
              <Box size={15} strokeWidth={1.7} />
              <span>Generate detailed model</span>
            </button>
          </div>
        ) : (
          <div className="guided-nav-row">
            {!isFirst && (
              <button
                type="button"
                id="guided-back-btn"
                className="secondary-btn"
                onClick={() => onStepChange(clampedIdx - 1)}
              >
                <ArrowLeft size={14} strokeWidth={1.7} />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              id="guided-skip-btn"
              className="secondary-btn"
              onClick={() => onStepChange(clampedIdx + 1)}
              title="Skip this step"
            >
              <SkipForward size={13} strokeWidth={1.7} />
              <span>Skip</span>
            </button>
            <button
              type="button"
              id="guided-next-btn"
              className="primary-btn"
              style={{ flex: 1 }}
              onClick={() => onStepChange(clampedIdx + 1)}
            >
              <span>Next: {GUIDED_STEPS[clampedIdx + 1].shortLabel}</span>
              <ArrowRight size={14} strokeWidth={1.8} />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
