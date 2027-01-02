export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface ElevationGrid {
  /** Number of columns (west -> east) */
  cols: number;
  /** Number of rows (north -> south) */
  rows: number;
  /** Row-major elevation values in meters (row 0 = north, col 0 = west) */
  data: Float32Array;
  minElev: number;
  maxElev: number;
  bounds: GeoBounds;
  /** Real-world east-west width in meters at the center latitude */
  widthMeters: number;
  /** Real-world north-south height in meters */
  heightMeters: number;
  sourceName: string;
  zoomUsed?: number;
}

export interface GpxPoint {
  lat: number;
  lon: number;
  ele?: number;
}

export interface GpxTrack {
  id: string;
  name: string;
  fileName: string;
  color: string;
  visible: boolean;
  /** Array of polyline segments (preserves disconnected <trkseg> elements) */
  segments: GpxPoint[][];
  pointCount: number;
  distanceKm: number;
  elevationGainM: number | null;
  bounds: GeoBounds;
  /** Original raw GPX XML text so exported customer config files include the full GPX file */
  rawXml?: string;
}

export type PreviewQuality = 'fast' | 'full';

export type BasemapId = 'esri-topo' | 'open-topo' | 'osm-street' | 'esri-satellite';

export type WoodSpeciesId = 'walnut' | 'maple' | 'cherry' | 'oak';

export type PreviewMaterialMode = WoodSpeciesId | 'neutral' | 'topo';

export type ElevationSourcePreference = 'auto' | 'nrcan' | 'usgs' | 'terrarium';

export type GpxStyle = 'raised' | 'v-groove';

export type LabelFontId = 'sans' | 'serif' | 'slab' | 'mono';

/** Single clean 2D vector glyph polygon (outer CCW contour + zero or more CW counter holes) in mm */
export interface LabelVectorPolygon {
  /** Outer contour vertices [[x, y], ...] relative to plaque center (x=0 center, y=0 vertical center) */
  outer: Array<[number, number]>;
  /** Inner counter/island contours [[x, y], ...] (e.g. centers of O, A, B, R) */
  holes: Array<Array<[number, number]>>;
}

/** True vector Bezier-derived glyph outlines for crisp, non-rasterized CNC text engraving */
export interface VectorLabelData {
  /** Physical east-west width of the centered bottom plaque in mm (text width + margin) */
  plaqueWidthMm: number;
  /** Physical north-south height of the bottom plaque strip in mm */
  plaqueDepthMm: number;
  /** Cleaned, non-overlapping vector glyph polygons centered around (0, 0) in mm */
  polygons: LabelVectorPolygon[];
}

export interface DemHealStroke {
  id: string;
  lat: number;
  lon: number;
  /** Brush radius in physical print millimeters (e.g. 2.0 - 14.0 mm) */
  radiusMm: number;
}

export type MapMarkerStyle = 'emboss' | 'deboss' | 'socket' | 'hole';

export type MapMarkerShape = 'circle' | 'star' | 'triangle' | 'diamond' | 'heart' | 'cross';

export interface MapMarker {
  id: string;
  label?: string;
  lat: number;
  lon: number;
  /** Physical CNC feature: raised emboss, recessed deboss, hemispherical ball socket, or cylindrical peg hole */
  style: MapMarkerStyle;
  /** 2D shape used for emboss / deboss styles (socket and hole are always circular) */
  shape: MapMarkerShape;
  /** Physical diameter in millimeters (e.g. 3.0mm for brass ball/peg, 5.0-8.0mm for shapes) */
  diameterMm: number;
  /** Height (emboss) or cut depth (deboss/socket/hole) in millimeters */
  depthMm: number;
}

export type ViewMode = 'split' | 'map' | 'preview';

export type AppMode = 'customer' | 'shop';

export interface ModelSettings {
  /** Stock horizontal (east-west) width in millimeters (default 135 mm, adjustable in admin mode) */
  outputSizeMm: number;
  /** Stock vertical (north-south) depth in millimeters; defaults to outputSizeMm when omitted */
  outputDepthMm?: number;
  /** Solid wood base thickness below lowest valley in millimeters */
  baseThicknessMm: number;
  /** Maximum carved terrain relief above the base in millimeters (15.5mm CNC cap) */
  maxReliefMm: number;
  /** Vertical Z-scale multiplier (1.0 = true scale, capped to maxPossibleExaggeration) */
  verticalExaggeration: number;
  /** Target grid samples along the longest axis (100 - 400) */
  meshResolution: number;
  /** Number of separable Gaussian smoothing passes applied to DEM (0 - 8) */
  smoothingPasses: number;
  /** Automatic median-outlier filter to remove isolated LiDAR spikes and nodata pits */
  autoDespike: boolean;
  /** Lock selection box aspect ratio to match the stock aspect ratio */
  lockSquare: boolean;
  /** Clockwise rotation of the map selection box in degrees (-180 to 180) */
  rotationDeg: number;
  /** GPX track geometry style: raised ridge or V-shaped carved groove */
  gpxStyle: GpxStyle;
  /** GPX track width on the carved piece in millimeters */
  gpxWidthMm: number;
  /** GPX raised ridge height in millimeters */
  gpxDepthMm: number;
  /** GPX path smoothing strength (0 = Off, 1–10 spline & jitter smoothing) */
  gpxSmoothing: number;
  /** Carve a center groove down the raised GPX ridge for paint-pen fill */
  gpxGrooveEnabled: boolean;
  /** Width of the center paint-pen groove in millimeters (default 1.0 mm) */
  gpxGrooveWidthMm: number;
  /** Depth of the center paint-pen groove in millimeters (default 0.5 mm) */
  gpxGrooveDepthMm: number;
  /** Width of each raised rim lip flanking the paint-pen groove in millimeters (default 0.6 mm) */
  gpxGrooveLipMm: number;
  /** Enable flat raised or lowered label plaque along bottom (south) edge */
  labelEnabled: boolean;
  /** Engraved label text on the bottom plaque */
  labelText: string;
  /** Font family for the engraved label */
  labelFont: LabelFontId;
  /** Label cap height in mm (minimum 5.0mm for clean 0.3mm 30° bit engraving) */
  labelFontSizeMm: number;
  /** Height of the flat label plaque above the base in mm (lowered or raised out of terrain) */
  labelPlateHeightMm: number;
  /** Maximum V-carve engraving depth into the plaque in mm */
  labelEngraveDepthMm: number;
  /** Display the wood carving mounted inside a black gallery shadowbox frame */
  shadowboxFrame: boolean;
  /** Optional integral machined wood border (disabled by default; kept for Shop STL flexibility) */
  frameEnabled: boolean;
  /** Frame border width on each side in millimeters */
  frameWidthMm: number;
  /** Frame rim height above the base in millimeters (up to maxReliefMm) */
  frameHeightMm: number;
  /** Flatten elevations at or below waterLevelM */
  flattenWater: boolean;
  /** Elevation threshold for water flattening in meters */
  waterLevelM: number;
  /** Crisp shoreline drop step in mm when water flattening is active */
  waterDropMm: number;
  /** Emboss raised topographic contour lines */
  contourLines: boolean;
  /** Vertical elevation interval between contour lines in meters */
  contourIntervalM: number;
  /** Height of raised contour lines in millimeters */
  contourHeightMm: number;
}

export interface PreviewMarkerInlay {
  id: string;
  style: 'socket' | 'hole';
  /** Centered physical X in mm (matches Preview3DPane meshGroup local X) */
  xMm: number;
  /** Centered physical Y in mm (matches Preview3DPane meshGroup local Y) */
  yMm: number;
  /** Terrain surface Z in mm at marker center */
  surfaceZMm: number;
  /** Pocket floor Z in mm */
  floorZMm: number;
  /** Physical radius in mm */
  radiusMm: number;
  /** Cutout depth in mm */
  depthMm: number;
}

export interface MeshStats {
  printWidthMm: number;
  printDepthMm: number;
  printHeightMm: number;
  /** Actual carved relief height above baseThicknessMm */
  actualReliefMm: number;
  /** Whether vertical exaggeration is currently at/clamped to the max possible for maxReliefMm */
  reliefCapped: boolean;
  /** Exact maximum vertical exaggeration possible before exceeding maxReliefMm */
  maxPossibleExaggeration: number;
  /** Default vertical exaggeration (1.5x, or maxPossibleExaggeration if 1.5x is not possible) */
  recommendedExaggeration: number;
  /** Effective vertical exaggeration applied to the terrain */
  effectiveExaggeration: number;
  /** Name of the elevation data source used */
  sourceName: string;
  minElevM: number;
  maxElevM: number;
  reliefM: number;
  scaleDenominator: number;
  triangleCount: number;
  vertexCount: number;
  stlByteSize: number;
  gridCols: number;
  gridRows: number;
  gpxCoverageCount: number;
  /** Preview-only 3D inlays (brass balls & colored pegs) seated in carved sockets/holes; never written to STL */
  previewMarkerInlays?: PreviewMarkerInlay[];
}

export interface FamousPlace {
  name: string;
  region: string;
  bounds: GeoBounds;
}

export type OrderChannel = 'etsy' | 'direct';

export type OrderStatus =
  | 'design_saved'
  | 'pending_payment'
  | 'paid'
  | 'new'
  | 'reviewed'
  | 'milling'
  | 'shipped'
  | 'completed';

export interface CustomerOrder {
  id: string;
  channel?: OrderChannel;
  createdAt: string;
  updatedAt?: string;
  status: OrderStatus;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  shippingAddress?: Record<string, string | null> | null;
  engravingText?: string;
  notes?: string;
  woodSpecies: WoodSpeciesId;
  locationLabel: string;
  bounds: GeoBounds;
  settings: ModelSettings;
  /** Full GPX track data so Admin Mode can regenerate the exact production STL on demand */
  tracks: GpxTrack[];
  /** Optional Spot Healing Brush touchup strokes painted on the Detailed Model screen */
  healStrokes?: DemHealStroke[];
  /** Optional physical map markers (embossed/debossed shapes, 3mm brass ball sockets, peg holes) */
  markers?: MapMarker[];
  /** Captured 3D WebGL preview snapshot data URL */
  previewDataUrl?: string;
  stripeSessionId?: string;
  amountCents?: number;
  currency?: string;
}

export interface StoreConfig {
  fixedPriceCents: number;
  currency: string;
  shippingNote: string;
  stripeLive: boolean;
}
