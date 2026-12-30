import type { ElevationGrid, GeoBounds } from './types';

const METERS_PER_DEG_LAT = 111320;

export interface LatLon {
  lat: number;
  lon: number;
}

export function getBoundsMetrics(bounds: GeoBounds): {
  centerLat: number;
  centerLon: number;
  metersPerDegLon: number;
  widthMeters: number;
  heightMeters: number;
} {
  const centerLat = (bounds.north + bounds.south) * 0.5;
  const centerLon = (bounds.east + bounds.west) * 0.5;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((centerLat * Math.PI) / 180));
  const widthMeters = Math.max(10, (bounds.east - bounds.west) * metersPerDegLon);
  const heightMeters = Math.max(10, (bounds.north - bounds.south) * METERS_PER_DEG_LAT);
  return { centerLat, centerLon, metersPerDegLon, widthMeters, heightMeters };
}

/**
 * Convert local centered coordinates (localX = left->right, localY = bottom->top) in meters
 * rotated clockwise by `rotationDeg` into geographic (lat, lon).
 */
export function localMetersToGeo(
  localX: number,
  localY: number,
  bounds: GeoBounds,
  rotationDeg: number
): LatLon {
  const { centerLat, centerLon, metersPerDegLon } = getBoundsMetrics(bounds);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Clockwise rotation: east = x*cos + y*sin, north = -x*sin + y*cos
  const eastM = localX * cos + localY * sin;
  const northM = -localX * sin + localY * cos;

  return {
    lat: centerLat + northM / METERS_PER_DEG_LAT,
    lon: centerLon + eastM / metersPerDegLon,
  };
}

/**
 * Exact inverse: project a geographic (lat, lon) into normalized local coordinates
 * u in [0..1] (left -> right) and v in [0..1] (bottom -> top) of the rotated selection box.
 */
export function projectGeoToLocalUV(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  rotationDeg: number
): { u: number; v: number } {
  const { centerLat, centerLon, metersPerDegLon, widthMeters, heightMeters } =
    getBoundsMetrics(bounds);
  const eastM = (lon - centerLon) * metersPerDegLon;
  const northM = (lat - centerLat) * METERS_PER_DEG_LAT;

  if (!rotationDeg || Math.abs(rotationDeg) < 1e-6) {
    return {
      u: eastM / widthMeters + 0.5,
      v: northM / heightMeters + 0.5,
    };
  }

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Inverse of clockwise rotation
  const localX = eastM * cos - northM * sin;
  const localY = eastM * sin + northM * cos;

  return {
    u: localX / widthMeters + 0.5,
    v: localY / heightMeters + 0.5,
  };
}

/**
 * Returns the 4 corners of the rotated selection box in order:
 * [topLeft (NW), topRight (NE), bottomRight (SE), bottomLeft (SW)].
 * Note: bottomLeft -> bottomRight is the bottom edge where the label plaque sits.
 */
export function getRotatedBoxCorners(
  bounds: GeoBounds,
  rotationDeg: number
): [LatLon, LatLon, LatLon, LatLon] {
  const { widthMeters, heightMeters } = getBoundsMetrics(bounds);
  const hw = widthMeters * 0.5;
  const hh = heightMeters * 0.5;
  return [
    localMetersToGeo(-hw, hh, bounds, rotationDeg), // top-left
    localMetersToGeo(hw, hh, bounds, rotationDeg), // top-right
    localMetersToGeo(hw, -hh, bounds, rotationDeg), // bottom-right
    localMetersToGeo(-hw, -hh, bounds, rotationDeg), // bottom-left
  ];
}

/**
 * Returns the axis-aligned geographic bounding box (AABB) enclosing the rotated selection.
 */
export function getRotatedBoundingBox(bounds: GeoBounds, rotationDeg: number): GeoBounds {
  if (!rotationDeg || Math.abs(rotationDeg) < 1e-6) return bounds;
  const corners = getRotatedBoxCorners(bounds, rotationDeg);
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const c of corners) {
    if (c.lat > north) north = c.lat;
    if (c.lat < south) south = c.lat;
    if (c.lon > east) east = c.lon;
    if (c.lon < west) west = c.lon;
  }
  return { north, south, east, west };
}

/**
 * Returns a fixed axis-aligned bounding box covering the circumscribed circle (diameter = diagonal)
 * of `bounds`, so rotating the selection to ANY angle (-180°..+180°) can be resampled instantaneously
 * from a single cached elevation grid with zero network fetches.
 */
export function getCircumscribedBounds(bounds: GeoBounds): GeoBounds {
  const { centerLat, centerLon, metersPerDegLon, widthMeters, heightMeters } =
    getBoundsMetrics(bounds);
  const halfDiag = Math.hypot(widthMeters, heightMeters) * 0.51;
  const dLat = halfDiag / METERS_PER_DEG_LAT;
  const dLon = halfDiag / metersPerDegLon;
  return {
    north: Math.min(85, centerLat + dLat),
    south: Math.max(-85, centerLat - dLat),
    east: centerLon + dLon,
    west: centerLon - dLon,
  };
}

/**
 * Bilinearly resample an axis-aligned AABB elevation grid into the rotated selection's
 * local row-major grid (row 0 = rotated top edge, col 0 = rotated left edge).
 */
export function resampleRotatedGrid(
  aabbGrid: ElevationGrid,
  targetBounds: GeoBounds,
  rotationDeg: number,
  targetMaxSamples: number
): ElevationGrid {
  const { centerLat, centerLon, metersPerDegLon, widthMeters, heightMeters } =
    getBoundsMetrics(targetBounds);

  const aspect = widthMeters / heightMeters;
  const cols = Math.max(
    16,
    Math.round(aspect >= 1 ? targetMaxSamples : targetMaxSamples * aspect)
  );
  const rows = Math.max(
    16,
    Math.round(aspect >= 1 ? targetMaxSamples / aspect : targetMaxSamples)
  );

  const data = new Float32Array(cols * rows);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const aabbBounds = aabbGrid.bounds;
  const lonSpan = Math.max(1e-9, aabbBounds.east - aabbBounds.west);
  const latSpan = Math.max(1e-9, aabbBounds.north - aabbBounds.south);
  const srcCols = aabbGrid.cols;
  const srcRows = aabbGrid.rows;
  const srcData = aabbGrid.data;

  let minElev = Number.POSITIVE_INFINITY;
  let maxElev = Number.NEGATIVE_INFINITY;

  for (let r = 0; r < rows; r++) {
    // r = 0 is top (+heightMeters/2), r = rows-1 is bottom (-heightMeters/2)
    const localY = (0.5 - r / (rows - 1)) * heightMeters;
    const rowOff = r * cols;

    for (let c = 0; c < cols; c++) {
      const localX = (c / (cols - 1) - 0.5) * widthMeters;
      const eastM = localX * cos + localY * sin;
      const northM = -localX * sin + localY * cos;

      const lat = centerLat + northM / METERS_PER_DEG_LAT;
      const lon = centerLon + eastM / metersPerDegLon;

      const fx = Math.max(0, Math.min(srcCols - 1, ((lon - aabbBounds.west) / lonSpan) * (srcCols - 1)));
      const fy = Math.max(0, Math.min(srcRows - 1, ((aabbBounds.north - lat) / latSpan) * (srcRows - 1)));

      const c0 = Math.floor(fx);
      const r0 = Math.floor(fy);
      const c1 = Math.min(srcCols - 1, c0 + 1);
      const r1 = Math.min(srcRows - 1, r0 + 1);
      const tx = fx - c0;
      const ty = fy - r0;

      const v00 = srcData[r0 * srcCols + c0];
      const v10 = srcData[r0 * srcCols + c1];
      const v01 = srcData[r1 * srcCols + c0];
      const v11 = srcData[r1 * srcCols + c1];
      const top = v00 + (v10 - v00) * tx;
      const bot = v01 + (v11 - v01) * tx;
      const val = top + (bot - top) * ty;

      data[rowOff + c] = val;
      if (val < minElev) minElev = val;
      if (val > maxElev) maxElev = val;
    }
  }

  return {
    cols,
    rows,
    data,
    minElev: Number.isFinite(minElev) ? minElev : aabbGrid.minElev,
    maxElev: Number.isFinite(maxElev) ? maxElev : aabbGrid.maxElev,
    bounds: targetBounds,
    widthMeters,
    heightMeters,
    sourceName: aabbGrid.sourceName,
    zoomUsed: aabbGrid.zoomUsed,
  };
}
