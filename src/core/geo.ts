import type { FamousPlace, GeoBounds } from './types';

const EARTH_RADIUS_M = 6378137;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MAX_MERCATOR_LAT = 85.05112878;

export function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export function normalizeLon(lon: number): number {
  return Math.max(-180, Math.min(180, lon));
}

/** Convert geographic lat/lon to Web Mercator fractional tile coordinates at zoom z */
export function latLonToTileFrac(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const n = 2 ** zoom;
  const clampedLat = clampLat(lat);
  const latRad = clampedLat * DEG_TO_RAD;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

/** Haversine distance between two geographic points in meters */
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Real-world width (east-west) and height (north-south) of a GeoBounds box in meters */
export function boundsDimensionsMeters(bounds: GeoBounds): {
  widthMeters: number;
  heightMeters: number;
  areaKm2: number;
} {
  const centerLat = (bounds.north + bounds.south) / 2;
  const heightMeters = Math.max(1, haversineMeters(bounds.south, bounds.west, bounds.north, bounds.west));
  const widthMeters = Math.max(1, haversineMeters(centerLat, bounds.west, centerLat, bounds.east));
  const areaKm2 = (widthMeters * heightMeters) / 1_000_000;
  return { widthMeters, heightMeters, areaKm2 };
}

/** Create a GeoBounds centered at (lat, lon) with given width and height in meters */
export function createBoundsFromCenter(
  centerLat: number,
  centerLon: number,
  widthMeters: number,
  heightMeters: number
): GeoBounds {
  const latSpan = (heightMeters / EARTH_RADIUS_M) * RAD_TO_DEG;
  const cosLat = Math.max(0.05, Math.cos(centerLat * DEG_TO_RAD));
  const lonSpan = (widthMeters / (EARTH_RADIUS_M * cosLat)) * RAD_TO_DEG;

  return {
    north: clampLat(centerLat + latSpan / 2),
    south: clampLat(centerLat - latSpan / 2),
    east: normalizeLon(centerLon + lonSpan / 2),
    west: normalizeLon(centerLon - lonSpan / 2),
  };
}

/** Adjust a bounds box so its ground aspect ratio is 1:1 (square in meters), preserving center */
export function makeBoundsSquare(bounds: GeoBounds): GeoBounds {
  const { widthMeters, heightMeters } = boundsDimensionsMeters(bounds);
  const side = (widthMeters + heightMeters) / 2;
  const centerLat = (bounds.north + bounds.south) / 2;
  const centerLon = (bounds.east + bounds.west) / 2;
  return createBoundsFromCenter(centerLat, centerLon, side, side);
}

/** Adjust a bounds box so its ground aspect ratio matches targetAspect (width/height), preserving center and geometric mean area */
export function fitBoundsToAspect(bounds: GeoBounds, aspect: number): GeoBounds {
  const { widthMeters, heightMeters } = boundsDimensionsMeters(bounds);
  const clampedAspect = Math.max(0.05, Math.min(20, Number.isFinite(aspect) && aspect > 0 ? aspect : 1));
  const geoMean = Math.max(250, Math.sqrt(widthMeters * heightMeters));
  const targetW = geoMean * Math.sqrt(clampedAspect);
  const targetH = geoMean / Math.sqrt(clampedAspect);
  const centerLat = (bounds.north + bounds.south) / 2;
  const centerLon = (bounds.east + bounds.west) / 2;
  return createBoundsFromCenter(centerLat, centerLon, targetW, targetH);
}

/** Expand a bounds box by a relative padding ratio (e.g. 0.18 = 18% margin on each side) */
export function padBounds(
  bounds: GeoBounds,
  padRatio: number,
  lockAspect: boolean | number = false
): GeoBounds {
  const { widthMeters, heightMeters } = boundsDimensionsMeters(bounds);
  const minSpan = 600; // at least 600m across for single-point or tiny tracks
  const paddedW = Math.max(minSpan, widthMeters * (1 + padRatio * 2));
  const paddedH = Math.max(minSpan, heightMeters * (1 + padRatio * 2));
  const centerLat = (bounds.north + bounds.south) / 2;
  const centerLon = (bounds.east + bounds.west) / 2;

  if (lockAspect) {
    const rawAspect = typeof lockAspect === 'number' ? lockAspect : 1;
    const targetAspect = Math.max(0.05, Math.min(20, Number.isFinite(rawAspect) && rawAspect > 0 ? rawAspect : 1));
    if (paddedW / paddedH >= targetAspect) {
      return createBoundsFromCenter(centerLat, centerLon, paddedW, paddedW / targetAspect);
    }
    return createBoundsFromCenter(centerLat, centerLon, paddedH * targetAspect, paddedH);
  }
  return createBoundsFromCenter(centerLat, centerLon, paddedW, paddedH);
}

/** Merge multiple GeoBounds into a single bounding box */
export function mergeBounds(list: GeoBounds[]): GeoBounds | null {
  if (list.length === 0) return null;
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const b of list) {
    if (b.north > north) north = b.north;
    if (b.south < south) south = b.south;
    if (b.east > east) east = b.east;
    if (b.west < west) west = b.west;
  }
  return { north, south, east, west };
}

/** Format distance cleanly in m or km */
export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    const km = meters / 1000;
    return km >= 100 ? `${km.toFixed(0)} km` : `${km.toFixed(2)} km`;
  }
  return `${Math.round(meters)} m`;
}

export const FAMOUS_PLACES: FamousPlace[] = [
  {
    name: 'Mount Rundle, Banff',
    region: 'Alberta, Canada',
    bounds: createBoundsFromCenter(51.127, -115.468, 12500, 12500),
  },
  {
    name: 'Mount Rainier',
    region: 'Washington, USA',
    bounds: createBoundsFromCenter(46.8523, -121.7603, 18000, 18000),
  },
  {
    name: 'Matterhorn',
    region: 'Valais, Switzerland',
    bounds: createBoundsFromCenter(45.9763, 7.6586, 10000, 10000),
  },
  {
    name: 'Yosemite Valley',
    region: 'California, USA',
    bounds: createBoundsFromCenter(37.7456, -119.575, 16000, 12000),
  },
  {
    name: 'Grand Canyon',
    region: 'Arizona, USA',
    bounds: createBoundsFromCenter(36.0998, -112.1125, 18000, 14000),
  },
  {
    name: 'Mount Fuji',
    region: 'Honshu, Japan',
    bounds: createBoundsFromCenter(35.3606, 138.7274, 22000, 22000),
  },
];
