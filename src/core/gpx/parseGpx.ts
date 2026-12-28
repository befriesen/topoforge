import { haversineMeters } from '../geo';
import type { GeoBounds, GpxPoint, GpxTrack } from '../types';

const TRACK_PALETTE = [
  '#c85a32', // terracotta
  '#1d6f8a', // alpine teal
  '#b45309', // amber ochre
  '#2d6a4f', // pine green
  '#9b2c4e', // crimson berry
  '#4c51bf', // slate indigo
];

let trackCounter = 0;

function extractPointsFromElements(elements: HTMLCollectionOf<Element> | Element[]): GpxPoint[] {
  const pts: GpxPoint[] = [];
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const latStr = el.getAttribute('lat');
    const lonStr = el.getAttribute('lon');
    if (latStr == null || lonStr == null) continue;
    const lat = Number.parseFloat(latStr);
    const lon = Number.parseFloat(lonStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const eleEl = el.getElementsByTagName('ele')[0];
    const eleVal = eleEl?.textContent ? Number.parseFloat(eleEl.textContent) : Number.NaN;
    pts.push(Number.isFinite(eleVal) ? { lat, lon, ele: eleVal } : { lat, lon });
  }
  return pts;
}

/**
 * Parse a GPX XML string into a structured GpxTrack.
 * Supports <trk>/<trkseg>/<trkpt>, <rte>/<rtept>, and <wpt> fallbacks.
 */
export function parseGpxText(xmlText: string, fileName: string, colorIndex?: number): GpxTrack {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parserError = doc.getElementsByTagName('parsererror')[0];
  if (parserError) {
    throw new Error(`Invalid GPX XML in "${fileName}"`);
  }

  const segments: GpxPoint[][] = [];

  // 1. Track segments (<trkseg>)
  const trkSegs = doc.getElementsByTagName('trkseg');
  for (let i = 0; i < trkSegs.length; i++) {
    const pts = extractPointsFromElements(trkSegs[i].getElementsByTagName('trkpt'));
    if (pts.length >= 2) segments.push(pts);
  }

  // 2. Fallback to routes (<rte>)
  if (segments.length === 0) {
    const rtes = doc.getElementsByTagName('rte');
    for (let i = 0; i < rtes.length; i++) {
      const pts = extractPointsFromElements(rtes[i].getElementsByTagName('rtept'));
      if (pts.length >= 2) segments.push(pts);
    }
  }

  // 3. Fallback to waypoints (<wpt>)
  if (segments.length === 0) {
    const wpts = extractPointsFromElements(doc.getElementsByTagName('wpt'));
    if (wpts.length >= 2) segments.push(wpts);
  }

  if (segments.length === 0) {
    throw new Error(`No usable track or route points found in "${fileName}"`);
  }

  // Name extraction
  const trkName =
    doc.querySelector('trk > name')?.textContent?.trim() ||
    doc.querySelector('rte > name')?.textContent?.trim() ||
    doc.querySelector('metadata > name')?.textContent?.trim() ||
    fileName.replace(/\.gpx$/i, '');

  // Stats and bounding box
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  let pointCount = 0;
  let totalMeters = 0;
  let gainMeters = 0;
  let hasElev = false;

  for (const seg of segments) {
    for (let i = 0; i < seg.length; i++) {
      const pt = seg[i];
      pointCount++;
      if (pt.lat > north) north = pt.lat;
      if (pt.lat < south) south = pt.lat;
      if (pt.lon > east) east = pt.lon;
      if (pt.lon < west) west = pt.lon;

      if (i > 0) {
        const prev = seg[i - 1];
        totalMeters += haversineMeters(prev.lat, prev.lon, pt.lat, pt.lon);
        if (prev.ele !== undefined && pt.ele !== undefined) {
          hasElev = true;
          const delta = pt.ele - prev.ele;
          if (delta > 0) gainMeters += delta;
        }
      }
    }
  }

  const bounds: GeoBounds = { north, south, east, west };
  const idx = colorIndex ?? trackCounter;
  trackCounter++;

  return {
    id: `gpx-${Date.now()}-${trackCounter}`,
    name: trkName,
    fileName,
    color: TRACK_PALETTE[idx % TRACK_PALETTE.length],
    visible: true,
    segments,
    pointCount,
    distanceKm: totalMeters / 1000,
    elevationGainM: hasElev ? Math.round(gainMeters) : null,
    bounds,
    rawXml: xmlText,
  };
}
