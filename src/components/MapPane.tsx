import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapIcon, RotateCcw, RotateCw } from 'lucide-react';
import {
  boundsDimensionsMeters,
  clampLat,
  createBoundsFromCenter,
  formatDistance,
  normalizeLon,
} from '../core/geo';
import { FACTORY_BASEMAP, type SavedFeatureDefaults } from '../core/defaults';
import {
  getBoundsMetrics,
  getRotatedBoxCorners,
  localMetersToGeo,
  projectGeoToLocalUV,
} from '../core/geoRotation';
import type { AppMode, BasemapId, GeoBounds, GpxTrack, MapMarker } from '../core/types';
import { SaveDefaultButton } from './SaveDefaultButton';

// Critical for MapLibre GL v6 + Vite bundling: point directly to the emitted worker bundle
maplibregl.setWorkerUrl(maplibreWorkerUrl);

interface MapPaneProps {
  bounds: GeoBounds;
  lockedAspect: number | null;
  rotationDeg: number;
  labelEnabled: boolean;
  basemap: BasemapId;
  tracks: GpxTrack[];
  markers: MapMarker[];
  selectedMarkerId: string | null;
  placingMarker: boolean;
  fitRequestVersion: number;
  visible: boolean;
  appMode?: AppMode;
  savedDefaults?: SavedFeatureDefaults;
  savingDefaultKey?: string | null;
  recentlySavedKey?: string | null;
  onSaveDefault?: (featureKey: string, patch: SavedFeatureDefaults) => void;
  onBasemapChange: (basemap: BasemapId) => void;
  onBoundsLiveChange: (bounds: GeoBounds) => void;
  onBoundsCommit: (bounds: GeoBounds) => void;
  onRotationChange: (deg: number) => void;
  onPlaceMarkerAt: (lat: number, lon: number) => void;
  onSelectMarker: (id: string) => void;
  onMoveMarker: (id: string, lat: number, lon: number) => void;
  onCancelPlaceMarker: () => void;
}

const BASEMAP_CONFIGS: Record<
  BasemapId,
  { label: string; tiles: string[]; attribution: string; maxzoom: number }
> = {
  'esri-topo': {
    label: 'Topo',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Tiles © Esri',
    maxzoom: 18,
  },
  'open-topo': {
    label: 'Contours',
    tiles: [
      'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
    ],
    attribution: '© OpenTopoMap (CC-BY-SA)',
    maxzoom: 17,
  },
  'osm-street': {
    label: 'Street',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors',
    maxzoom: 19,
  },
  'esri-satellite': {
    label: 'Satellite',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Imagery © Esri',
    maxzoom: 18,
  },
};

function createHandleEl(className: string, cursor: string, html = ''): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.style.cursor = cursor;
  if (html) el.innerHTML = html;
  return el;
}

/**
 * Resize a rotated selection box from a corner or edge in its rotated local metric frame.
 */
function resizeRotatedBox(
  sb: GeoBounds,
  rotationDeg: number,
  dragLat: number,
  dragLon: number,
  sideX: -1 | 0 | 1,
  sideY: -1 | 0 | 1,
  lockedAspect: number | null
): GeoBounds {
  const { widthMeters, heightMeters } = getBoundsMetrics(sb);
  const { u, v } = projectGeoToLocalUV(dragLat, dragLon, sb, rotationDeg);
  const dragX = (u - 0.5) * widthMeters;
  const dragY = (v - 0.5) * heightMeters;

  const minSide = 250;
  let minX = -widthMeters * 0.5;
  let maxX = widthMeters * 0.5;
  let minY = -heightMeters * 0.5;
  let maxY = heightMeters * 0.5;

  if (sideX === -1) minX = Math.min(maxX - minSide, dragX);
  if (sideX === 1) maxX = Math.max(minX + minSide, dragX);
  if (sideY === -1) minY = Math.min(maxY - minSide, dragY);
  if (sideY === 1) maxY = Math.max(minY + minSide, dragY);

  let newW = Math.max(minSide, maxX - minX);
  let newH = Math.max(minSide, maxY - minY);

  if (lockedAspect !== null && Number.isFinite(lockedAspect) && lockedAspect > 0) {
    const aspect = Math.max(0.05, Math.min(20, lockedAspect));
    let targetW: number;
    let targetH: number;
    if (sideX !== 0 && sideY !== 0) {
      targetW = Math.max(minSide, (newW + newH * aspect) * 0.5);
      targetH = targetW / aspect;
      if (targetH < minSide) {
        targetH = minSide;
        targetW = targetH * aspect;
      }
    } else if (sideX !== 0) {
      targetW = Math.max(minSide, newW);
      targetH = targetW / aspect;
      if (targetH < minSide) {
        targetH = minSide;
        targetW = targetH * aspect;
      }
    } else {
      targetH = Math.max(minSide, newH);
      targetW = targetH * aspect;
      if (targetW < minSide) {
        targetW = minSide;
        targetH = targetW / aspect;
      }
    }

    if (sideX === -1) minX = maxX - targetW;
    else if (sideX === 1) maxX = minX + targetW;
    else {
      minX = -targetW * 0.5;
      maxX = targetW * 0.5;
    }
    if (sideY === -1) minY = maxY - targetH;
    else if (sideY === 1) maxY = minY + targetH;
    else {
      minY = -targetH * 0.5;
      maxY = targetH * 0.5;
    }
    newW = targetW;
    newH = targetH;
  }

  const shiftX = (minX + maxX) * 0.5;
  const shiftY = (minY + maxY) * 0.5;
  const newCenter = localMetersToGeo(shiftX, shiftY, sb, rotationDeg);

  return createBoundsFromCenter(
    clampLat(newCenter.lat),
    normalizeLon(newCenter.lon),
    newW,
    newH
  );
}

function buildSelectionGeoJson(b: GeoBounds, rot: number, labelEnabled: boolean) {
  const [nwC, neC, seC, swC] = getRotatedBoxCorners(b, rot);
  const ring: [number, number][] = [
    [nwC.lon, nwC.lat],
    [neC.lon, neC.lat],
    [seC.lon, seC.lat],
    [swC.lon, swC.lat],
    [nwC.lon, nwC.lat],
  ];

  // Local ±10° exterior ring avoids GeoJSON 360° antimeridian wrap/inversion bugs in MapLibre
  const cLat = (b.north + b.south) * 0.5;
  const cLon = (b.east + b.west) * 0.5;
  const padLat = Math.max(8, (b.north - b.south) * 18);
  const padLon = Math.max(10, (b.east - b.west) * 18);
  const oWest = Math.max(-179.5, cLon - padLon);
  const oEast = Math.min(179.5, cLon + padLon);
  const oSouth = Math.max(-84, cLat - padLat);
  const oNorth = Math.min(84, cLat + padLat);

  // RFC 7946 winding: CCW outer ring, CW interior hole
  const outerRing: [number, number][] = [
    [oWest, oSouth],
    [oEast, oSouth],
    [oEast, oNorth],
    [oWest, oNorth],
    [oWest, oSouth],
  ];
  const holeRing: [number, number][] = [
    [nwC.lon, nwC.lat],
    [neC.lon, neC.lat],
    [seC.lon, seC.lat],
    [swC.lon, swC.lat],
    [nwC.lon, nwC.lat],
  ];

  const { widthMeters, heightMeters } = getBoundsMetrics(b);
  const hw = widthMeters * 0.5;
  const hh = heightMeters * 0.5;
  const stripFrac = labelEnabled ? 0.14 : 0.035;
  const stripTopY = -hh + heightMeters * stripFrac;
  const stripTL = localMetersToGeo(-hw, stripTopY, b, rot);
  const stripTR = localMetersToGeo(hw, stripTopY, b, rot);

  return {
    corners: [nwC, neC, seC, swC] as const,
    mask: {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'Polygon' as const,
        coordinates: [outerRing, holeRing],
      },
    },
    border: {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'LineString' as const,
        coordinates: ring,
      },
    },
    bottomStrip: {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [stripTL.lon, stripTL.lat],
            [stripTR.lon, stripTR.lat],
            [seC.lon, seC.lat],
            [swC.lon, swC.lat],
            [stripTL.lon, stripTL.lat],
          ],
        ],
      },
    },
  };
}

function buildGpxGeoJson(tracks: GpxTrack[]) {
  const features: Array<{
    type: 'Feature';
    properties: { color: string };
    geometry: { type: 'LineString'; coordinates: [number, number][] };
  }> = [];
  for (const track of tracks) {
    if (!track.visible) continue;
    for (const seg of track.segments) {
      if (seg.length < 2) continue;
      features.push({
        type: 'Feature',
        properties: { color: track.color },
        geometry: {
          type: 'LineString',
          coordinates: seg.map((p) => [p.lon, p.lat]),
        },
      });
    }
  }
  return {
    type: 'FeatureCollection' as const,
    features,
  };
}

type HandleKey = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w' | 'center';

export function MapPane({
  bounds,
  lockedAspect,
  rotationDeg,
  labelEnabled,
  basemap,
  tracks,
  markers,
  selectedMarkerId,
  placingMarker,
  fitRequestVersion,
  visible,
  appMode = 'customer',
  savedDefaults,
  savingDefaultKey = null,
  recentlySavedKey = null,
  onSaveDefault,
  onBasemapChange,
  onBoundsLiveChange,
  onBoundsCommit,
  onRotationChange,
  onPlaceMarkerAt,
  onSelectMarker,
  onMoveMarker,
  onCancelPlaceMarker,
}: MapPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const [tilted3D, setTilted3D] = useState(true);
  const tilted3DRef = useRef(true);
  tilted3DRef.current = tilted3D;

  const handlesRef = useRef<Record<HandleKey, maplibregl.Marker> | null>(null);
  const markerPinsRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const placingMarkerRef = useRef(placingMarker);
  placingMarkerRef.current = placingMarker;

  // Latest props in refs for MapLibre drag callbacks
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const lockedAspectRef = useRef(lockedAspect);
  lockedAspectRef.current = lockedAspect;
  const rotationRef = useRef(rotationDeg);
  rotationRef.current = rotationDeg;
  const labelEnabledRef = useRef(labelEnabled);
  labelEnabledRef.current = labelEnabled;
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const callbacksRef = useRef({
    onBoundsLiveChange,
    onBoundsCommit,
    onPlaceMarkerAt,
    onSelectMarker,
    onMoveMarker,
    onCancelPlaceMarker,
  });
  callbacksRef.current = {
    onBoundsLiveChange,
    onBoundsCommit,
    onPlaceMarkerAt,
    onSelectMarker,
    onMoveMarker,
    onCancelPlaceMarker,
  };

  const draggingRef = useRef(false);
  const dragStartRef = useRef<{
    startBounds: GeoBounds;
    startLngLat: maplibregl.LngLat;
  } | null>(null);

  /** Fit the rotated selection cleanly in view with comfortable margins for 3D perspective & HUDs */
  const fitSelectionInView = (b: GeoBounds, rot: number, animate: boolean) => {
    const map = mapRef.current;
    if (!map) return;
    const corners = getRotatedBoxCorners(b, rot);
    const lons = corners.map((c) => c.lon);
    const lats = corners.map((c) => c.lat);
    const west = Math.min(...lons);
    const east = Math.max(...lons);
    const south = Math.min(...lats);
    const north = Math.max(...lats);

    // Extra padding when tilted in 3D so foreground south corners never clip off-screen
    const is3D = tilted3DRef.current;
    const cam = map.cameraForBounds(
      [
        [west, south],
        [east, north],
      ],
      {
        padding: is3D
          ? { top: 115, bottom: 115, left: 82, right: 82 }
          : { top: 96, bottom: 88, left: 60, right: 60 },
      }
    );
    if (!cam) return;

    const targetZoom = Math.max(2, (cam.zoom ?? 10) - (is3D ? 0.55 : 0));
    const opts = {
      center: cam.center,
      zoom: targetZoom,
      pitch: is3D ? 50 : 0,
      bearing: 0,
    };
    if (animate) {
      map.easeTo({ ...opts, duration: 550 });
    } else {
      map.jumpTo(opts);
    }
  };

  const syncSelectionGeometry = (
    b: GeoBounds,
    rot = rotationRef.current,
    skipHandle?: HandleKey
  ) => {
    const map = mapRef.current;
    const { corners, mask, border, bottomStrip } = buildSelectionGeoJson(
      b,
      rot,
      labelEnabledRef.current
    );
    const [nwC, neC, seC, swC] = corners;

    if (map && styleReadyRef.current) {
      (map.getSource('selection-mask') as maplibregl.GeoJSONSource | undefined)?.setData(mask);
      (map.getSource('selection-border') as maplibregl.GeoJSONSource | undefined)?.setData(border);
      (map.getSource('selection-bottom') as maplibregl.GeoJSONSource | undefined)?.setData(
        bottomStrip
      );
      if (map.getLayer('selection-bottom-fill')) {
        map.setPaintProperty(
          'selection-bottom-fill',
          'fill-opacity',
          labelEnabledRef.current ? 0.28 : 0.46
        );
      }
    }

    const h = handlesRef.current;
    if (!h) return;
    const midLat = (b.north + b.south) / 2;
    const midLon = (b.east + b.west) / 2;

    const coords: Record<HandleKey, [number, number]> = {
      nw: [nwC.lon, nwC.lat],
      ne: [neC.lon, neC.lat],
      sw: [swC.lon, swC.lat],
      se: [seC.lon, seC.lat],
      n: [(nwC.lon + neC.lon) / 2, (nwC.lat + neC.lat) / 2],
      s: [(swC.lon + seC.lon) / 2, (swC.lat + seC.lat) / 2],
      e: [(neC.lon + seC.lon) / 2, (neC.lat + seC.lat) / 2],
      w: [(nwC.lon + swC.lon) / 2, (nwC.lat + swC.lat) / 2],
      center: [midLon, midLat],
    };

    for (const key of Object.keys(coords) as HandleKey[]) {
      if (key !== skipHandle) {
        h[key].setLngLat(coords[key]);
      }
    }
  };

  // Initialize MapLibre GL JS 3D terrain map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initial = boundsRef.current;
    const initialCfg = BASEMAP_CONFIGS[basemapRef.current];
    const initialGeo = buildSelectionGeoJson(
      initial,
      rotationRef.current,
      labelEnabledRef.current
    );

    const map = new maplibregl.Map({
      container: containerRef.current,
      attributionControl: false,
      pitch: 50,
      bearing: 0,
      maxPitch: 72,
      center: [(initial.east + initial.west) / 2, (initial.north + initial.south) / 2],
      zoom: 10.5,
      style: {
        version: 8,
        sky: {
          'sky-color': '#dce6f0',
          'horizon-color': '#f4f4f2',
          'fog-color': '#ededeb',
          'sky-horizon-blend': 0.5,
          'horizon-fog-blend': 0.6,
          'fog-ground-blend': 0.8,
        },
        sources: {
          basemap: {
            type: 'raster',
            tiles: initialCfg.tiles,
            tileSize: 256,
            maxzoom: initialCfg.maxzoom,
            attribution: initialCfg.attribution,
          },
          // Separate raster-dem sources for 3D terrain vs hillshade per MapLibre spec
          'terrain-dem': {
            type: 'raster-dem',
            tiles: [
              'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
            ],
            tileSize: 256,
            encoding: 'terrarium',
            maxzoom: 14,
          },
          'hillshade-dem': {
            type: 'raster-dem',
            tiles: [
              'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
            ],
            tileSize: 256,
            encoding: 'terrarium',
            maxzoom: 14,
          },
          'selection-mask': {
            type: 'geojson',
            data: initialGeo.mask,
          },
          'selection-bottom': {
            type: 'geojson',
            data: initialGeo.bottomStrip,
          },
          'selection-border': {
            type: 'geojson',
            data: initialGeo.border,
          },
          'gpx-tracks': {
            type: 'geojson',
            data: buildGpxGeoJson(tracksRef.current),
          },
        },
        terrain: {
          source: 'terrain-dem',
          exaggeration: 1.85,
        },
        layers: [
          {
            id: 'basemap-layer',
            type: 'raster',
            source: 'basemap',
          },
          {
            id: 'terrain-hillshade',
            type: 'hillshade',
            source: 'hillshade-dem',
            paint: {
              'hillshade-exaggeration': 0.42,
              'hillshade-shadow-color': '#18181b',
              'hillshade-highlight-color': '#ffffff',
              'hillshade-accent-color': '#52525b',
            },
          },
          {
            id: 'selection-mask-fill',
            type: 'fill',
            source: 'selection-mask',
            paint: {
              'fill-color': '#14191f',
              'fill-opacity': 0.28,
            },
          },
          {
            id: 'selection-bottom-fill',
            type: 'fill',
            source: 'selection-bottom',
            paint: {
              'fill-color': '#1b4d3e',
              'fill-opacity': labelEnabledRef.current ? 0.28 : 0.46,
            },
          },
          {
            id: 'selection-border-casing',
            type: 'line',
            source: 'selection-border',
            paint: {
              'line-color': '#ffffff',
              'line-width': 4.5,
              'line-opacity': 0.8,
            },
          },
          {
            id: 'selection-border-line',
            type: 'line',
            source: 'selection-border',
            paint: {
              'line-color': '#1b4d3e',
              'line-width': 2.5,
            },
          },
          {
            id: 'gpx-casing',
            type: 'line',
            source: 'gpx-tracks',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#ffffff',
              'line-width': 5.5,
              'line-opacity': 0.9,
            },
          },
          {
            id: 'gpx-line',
            type: 'line',
            source: 'gpx-tracks',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': ['get', 'color'],
              'line-width': 3.2,
              'line-opacity': 0.96,
            },
          },
        ],
      },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
    mapRef.current = map;

    map.on('style.load', () => {
      styleReadyRef.current = true;
      if (tilted3DRef.current) {
        map.setTerrain({ source: 'terrain-dem', exaggeration: 1.85 });
      }
      fitSelectionInView(boundsRef.current, rotationRef.current, false);
      syncSelectionGeometry(boundsRef.current, rotationRef.current);
    });

    // Create 9 interactive draggable handles
    const [nw0, ne0, se0, sw0] = initialGeo.corners;
    const midLat = (initial.north + initial.south) / 2;
    const midLon = (initial.east + initial.west) / 2;

    const nw = new maplibregl.Marker({
      element: createHandleEl('selection-handle', 'nwse-resize'),
      draggable: true,
    })
      .setLngLat([nw0.lon, nw0.lat])
      .addTo(map);
    const ne = new maplibregl.Marker({
      element: createHandleEl('selection-handle', 'nesw-resize'),
      draggable: true,
    })
      .setLngLat([ne0.lon, ne0.lat])
      .addTo(map);
    const sw = new maplibregl.Marker({
      element: createHandleEl('selection-handle', 'nesw-resize'),
      draggable: true,
    })
      .setLngLat([sw0.lon, sw0.lat])
      .addTo(map);
    const se = new maplibregl.Marker({
      element: createHandleEl('selection-handle', 'nwse-resize'),
      draggable: true,
    })
      .setLngLat([se0.lon, se0.lat])
      .addTo(map);

    const n = new maplibregl.Marker({
      element: createHandleEl('selection-handle-edge', 'ns-resize'),
      draggable: true,
    })
      .setLngLat([(nw0.lon + ne0.lon) / 2, (nw0.lat + ne0.lat) / 2])
      .addTo(map);
    const s = new maplibregl.Marker({
      element: createHandleEl('selection-handle-edge', 'ns-resize'),
      draggable: true,
    })
      .setLngLat([(sw0.lon + se0.lon) / 2, (sw0.lat + se0.lat) / 2])
      .addTo(map);
    const e = new maplibregl.Marker({
      element: createHandleEl('selection-handle-edge', 'ew-resize'),
      draggable: true,
    })
      .setLngLat([(ne0.lon + se0.lon) / 2, (ne0.lat + se0.lat) / 2])
      .addTo(map);
    const w = new maplibregl.Marker({
      element: createHandleEl('selection-handle-edge', 'ew-resize'),
      draggable: true,
    })
      .setLngLat([(nw0.lon + sw0.lon) / 2, (nw0.lat + sw0.lat) / 2])
      .addTo(map);

    const centerEl = createHandleEl(
      'selection-handle-center',
      'grab',
      `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`
    );
    centerEl.title = 'Drag to move selection area';
    const center = new maplibregl.Marker({
      element: centerEl,
      draggable: true,
    })
      .setLngLat([midLon, midLat])
      .addTo(map);

    handlesRef.current = { nw, ne, sw, se, n, s, e, w, center };

    const bindHandle = (
      key: HandleKey,
      marker: maplibregl.Marker,
      computeNext: (
        lngLat: maplibregl.LngLat,
        startBounds: GeoBounds,
        startLngLat: maplibregl.LngLat
      ) => GeoBounds
    ) => {
      marker.on('dragstart', () => {
        draggingRef.current = true;
        map.dragPan.disable();
        dragStartRef.current = {
          startBounds: { ...boundsRef.current },
          startLngLat: marker.getLngLat(),
        };
      });

      marker.on('drag', () => {
        if (!dragStartRef.current) return;
        const next = computeNext(
          marker.getLngLat(),
          dragStartRef.current.startBounds,
          dragStartRef.current.startLngLat
        );
        boundsRef.current = next;
        // Skip overwriting the actively dragged marker so MapLibre pointer tracking stays silky
        syncSelectionGeometry(next, rotationRef.current, key);
        callbacksRef.current.onBoundsLiveChange(next);
      });

      marker.on('dragend', () => {
        draggingRef.current = false;
        dragStartRef.current = null;
        map.dragPan.enable();
        // Snap all 9 handles cleanly onto exact final corners/edges
        syncSelectionGeometry(boundsRef.current, rotationRef.current);
        callbacksRef.current.onBoundsCommit({ ...boundsRef.current });
      });
    };

    // Corner handles (rotation-aware)
    bindHandle('nw', nw, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, -1, 1, lockedAspectRef.current)
    );
    bindHandle('ne', ne, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 1, 1, lockedAspectRef.current)
    );
    bindHandle('sw', sw, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, -1, -1, lockedAspectRef.current)
    );
    bindHandle('se', se, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 1, -1, lockedAspectRef.current)
    );

    // Edge handles (rotation-aware)
    bindHandle('n', n, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 0, 1, lockedAspectRef.current)
    );
    bindHandle('s', s, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 0, -1, lockedAspectRef.current)
    );
    bindHandle('e', e, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 1, 0, lockedAspectRef.current)
    );
    bindHandle('w', w, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, -1, 0, lockedAspectRef.current)
    );

    // Center pan handle
    bindHandle('center', center, (ll, sb, startLl) => {
      const dLat = ll.lat - startLl.lat;
      const dLon = ll.lng - startLl.lng;
      const newCenterLat = clampLat((sb.north + sb.south) / 2 + dLat);
      const newCenterLon = normalizeLon((sb.east + sb.west) / 2 + dLon);
      const { widthMeters, heightMeters } = boundsDimensionsMeters(sb);
      return createBoundsFromCenter(newCenterLat, newCenterLon, widthMeters, heightMeters);
    });

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      styleReadyRef.current = false;
      handlesRef.current = null;
    };
  }, []);

  // Switch basemap tiles cleanly without disturbing 3D terrain or overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const cfg = BASEMAP_CONFIGS[basemap];
    if (map.getLayer('basemap-layer')) map.removeLayer('basemap-layer');
    if (map.getSource('basemap')) map.removeSource('basemap');
    map.addSource('basemap', {
      type: 'raster',
      tiles: cfg.tiles,
      tileSize: 256,
      maxzoom: cfg.maxzoom,
      attribution: cfg.attribution,
    });
    map.addLayer(
      {
        id: 'basemap-layer',
        type: 'raster',
        source: 'basemap',
      },
      'terrain-hillshade'
    );
  }, [basemap]);

  // Sync external bounds, rotation, or label updates
  useEffect(() => {
    if (!draggingRef.current) {
      syncSelectionGeometry(bounds, rotationDeg);
    }
  }, [bounds, rotationDeg, labelEnabled]);

  // Fit viewport smoothly on explicit search / preset / auto-frame actions
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || fitRequestVersion === 0) return;
    fitSelectionInView(bounds, rotationDeg, true);
  }, [fitRequestVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resize MapLibre when pane visibility toggles
  useEffect(() => {
    if (visible && mapRef.current) {
      const id = window.setTimeout(() => mapRef.current?.resize(), 50);
      return () => window.clearTimeout(id);
    }
  }, [visible]);

  // Render GPX tracks on the 3D terrain map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    (map.getSource('gpx-tracks') as maplibregl.GeoJSONSource | undefined)?.setData(
      buildGpxGeoJson(tracks)
    );
  }, [tracks]);

  // Helper: if a screen point is within ~18px of a visible GPX track segment, snap cleanly onto the trail
  const snapToGpxIfClose = (
    map: maplibregl.Map,
    rawLngLat: maplibregl.LngLat
  ): { lat: number; lon: number } => {
    const visibleTracks = tracksRef.current.filter((t) => t.visible);
    if (visibleTracks.length === 0) {
      return { lat: clampLat(rawLngLat.lat), lon: normalizeLon(rawLngLat.lng) };
    }
    const clickPt = map.project(rawLngLat);
    const snapPxSq = 18 * 18;
    let bestDistSq = snapPxSq;
    let bestLat = rawLngLat.lat;
    let bestLon = rawLngLat.lng;

    for (const track of visibleTracks) {
      for (const seg of track.segments) {
        if (seg.length < 2) continue;
        // Subsample dense tracks slightly for fast O(N) screen-space distance check
        const stride = Math.max(1, Math.floor(seg.length / 600));
        for (let i = 0; i < seg.length - 1; i += stride) {
          const p0 = seg[i];
          const p1 = seg[Math.min(seg.length - 1, i + stride)];
          const s0 = map.project([p0.lon, p0.lat]);
          const s1 = map.project([p1.lon, p1.lat]);
          const dx = s1.x - s0.x;
          const dy = s1.y - s0.y;
          const lenSq = dx * dx + dy * dy;
          const t =
            lenSq > 1e-6
              ? Math.max(0, Math.min(1, ((clickPt.x - s0.x) * dx + (clickPt.y - s0.y) * dy) / lenSq))
              : 0;
          const px = s0.x + t * dx;
          const py = s0.y + t * dy;
          const dSq = (clickPt.x - px) * (clickPt.x - px) + (clickPt.y - py) * (clickPt.y - py);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestLat = p0.lat + (p1.lat - p0.lat) * t;
            bestLon = p0.lon + (p1.lon - p0.lon) * t;
          }
        }
      }
    }

    return { lat: clampLat(bestLat), lon: normalizeLon(bestLon) };
  };

  // Render draggable physical map markers on the MapLibre map.
  // IMPORTANT: Never overwrite the root element's className or animate its transform,
  // because MapLibre positions markers via `.maplibregl-marker` + inline `style.transform`.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const existing = markerPinsRef.current;
    const nextIds = new Set(markers.map((m) => m.id));

    for (const [id, pin] of existing.entries()) {
      if (!nextIds.has(id)) {
        pin.remove();
        existing.delete(id);
      }
    }

    const styleSymbols: Record<MapMarker['style'], string> = {
      socket: '●',
      hole: '◎',
      emboss: '▲',
      deboss: '▽',
    };
    const shapeSymbols: Record<MapMarker['shape'], string> = {
      circle: '●',
      star: '★',
      triangle: '▲',
      diamond: '◆',
      heart: '♥',
      cross: '✕',
    };

    markers.forEach((m, idx) => {
      const isSelected = m.id === selectedMarkerId;
      const symbol =
        m.style === 'emboss' || m.style === 'deboss'
          ? shapeSymbols[m.shape]
          : styleSymbols[m.style];
      const existingPin = existing.get(m.id);

      if (existingPin) {
        const ll = existingPin.getLngLat();
        if (Math.abs(ll.lat - m.lat) > 1e-6 || Math.abs(ll.lng - m.lon) > 1e-6) {
          existingPin.setLngLat([m.lon, m.lat]);
        }
        const inner = existingPin.getElement().firstElementChild as HTMLElement | null;
        if (inner) {
          inner.className = `map-user-marker style-${m.style}${isSelected ? ' selected' : ''}`;
          inner.textContent = symbol;
          inner.title = m.label?.trim() || `Marker ${idx + 1} (drag to move)`;
        }
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'map-user-marker-wrap';
        const inner = document.createElement('div');
        inner.className = `map-user-marker style-${m.style}${isSelected ? ' selected' : ''}`;
        inner.textContent = symbol;
        inner.title = m.label?.trim() || `Marker ${idx + 1} (drag to move)`;
        wrap.appendChild(inner);

        wrap.addEventListener('click', (ev) => {
          ev.stopPropagation();
          callbacksRef.current.onSelectMarker(m.id);
        });

        const pin = new maplibregl.Marker({
          element: wrap,
          anchor: 'center',
          draggable: true,
        })
          .setLngLat([m.lon, m.lat])
          .addTo(map);
        pin.on('dragstart', () => {
          callbacksRef.current.onSelectMarker(m.id);
        });
        pin.on('dragend', () => {
          const snapped = snapToGpxIfClose(map, pin.getLngLat());
          pin.setLngLat([snapped.lon, snapped.lat]);
          callbacksRef.current.onMoveMarker(m.id, snapped.lat, snapped.lon);
        });
        existing.set(m.id, pin);
      }
    });
  }, [markers, selectedMarkerId]);

  // Cleanup marker pins on unmount
  useEffect(() => {
    const pins = markerPinsRef.current;
    return () => {
      for (const pin of pins.values()) {
        pin.remove();
      }
      pins.clear();
    };
  }, []);

  // Click-to-place marker mode on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const canvas = map.getCanvas();
    canvas.style.cursor = placingMarker ? 'crosshair' : '';

    if (!placingMarker) return;

    const onMapClick = (e: maplibregl.MapMouseEvent) => {
      if (!placingMarkerRef.current) return;
      const snapped = snapToGpxIfClose(map, e.lngLat);
      callbacksRef.current.onPlaceMarkerAt(snapped.lat, snapped.lon);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        callbacksRef.current.onCancelPlaceMarker();
      }
    };

    map.on('click', onMapClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      map.off('click', onMapClick);
      window.removeEventListener('keydown', onKeyDown);
      canvas.style.cursor = '';
    };
  }, [placingMarker]);

  const handleToggle3DTilt = () => {
    const next = !tilted3D;
    setTilted3D(next);
    tilted3DRef.current = next;
    const map = mapRef.current;
    if (!map) return;
    map.setTerrain(next ? { source: 'terrain-dem', exaggeration: 1.85 } : null);
    fitSelectionInView(boundsRef.current, rotationRef.current, true);
  };

  const dims = boundsDimensionsMeters(bounds);
  const centerLat = (bounds.north + bounds.south) / 2;
  const centerLon = (bounds.east + bounds.west) / 2;

  return (
    <section
      className={`stage-pane map-pane ${visible ? '' : 'hidden'}`}
      aria-label="Interactive Map Region Selector"
    >
      <div className="pane-toolbar">
        <div className="pane-badge">
          <MapIcon size={14} />
          <span>Region Selection</span>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="floating-group" aria-label="Map camera tilt">
            <button
              type="button"
              id="toggle-map-tilt"
              className={`floating-btn ${tilted3D ? 'active' : ''}`}
              onClick={handleToggle3DTilt}
              title={tilted3D ? 'Switch to top-down 2D view' : 'Switch to angled 3D terrain view'}
            >
              {tilted3D ? '3D Tilt' : '2D Flat'}
            </button>
          </div>

          <div className="floating-group" role="radiogroup" aria-label="Basemap style">
            {(Object.keys(BASEMAP_CONFIGS) as BasemapId[]).map((id) => (
              <button
                key={id}
                type="button"
                id={`basemap-${id}`}
                className={`floating-btn ${basemap === id ? 'active' : ''}`}
                onClick={() => onBasemapChange(id)}
              >
                {BASEMAP_CONFIGS[id].label}
              </button>
            ))}
            {appMode === 'shop' && onSaveDefault && (
              <SaveDefaultButton
                featureKey="basemap"
                featureLabel="basemap style"
                compact
                isCurrentDefault={basemap === (savedDefaults?.basemap ?? FACTORY_BASEMAP)}
                isCustomSaved={savedDefaults?.basemap !== undefined}
                saving={savingDefaultKey === 'basemap'}
                justSaved={recentlySavedKey === 'basemap'}
                onSave={() => onSaveDefault('basemap', { basemap })}
              />
            )}
          </div>
        </div>
      </div>

      {placingMarker && (
        <div className="map-place-banner" role="status">
          <span>Click anywhere on the map to drop a marker</span>
          <button
            type="button"
            className="map-place-done-btn"
            onClick={onCancelPlaceMarker}
          >
            Done
          </button>
        </div>
      )}

      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

      <div className="pane-hud-bottom">
        <div className="hud-pill">
          <span>
            <strong>{formatDistance(dims.widthMeters)}</strong> ×{' '}
            <strong>{formatDistance(dims.heightMeters)}</strong>
          </span>
          <span>
            {dims.areaKm2 >= 100
              ? `${dims.areaKm2.toFixed(0)} km²`
              : `${dims.areaKm2.toFixed(2)} km²`}
          </span>
          <span>
            {centerLat.toFixed(4)}°, {centerLon.toFixed(4)}°
          </span>
        </div>

        <div className="floating-group" aria-label="Rotate map selection">
          <button
            type="button"
            className="floating-btn"
            title="Rotate counter-clockwise 15°"
            onClick={() => {
              const next = ((((rotationDeg - 15) + 180) % 360) + 360) % 360 - 180;
              onRotationChange(next === -180 ? 180 : next);
            }}
          >
            <RotateCcw size={13} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className={`floating-btn ${rotationDeg !== 0 ? 'active' : ''}`}
            title="Reset rotation to 0°"
            onClick={() => onRotationChange(0)}
          >
            {Math.round(rotationDeg)}°
          </button>
          <button
            type="button"
            className="floating-btn"
            title="Rotate clockwise 15°"
            onClick={() => {
              const next = ((((rotationDeg + 15) + 180) % 360) + 360) % 360 - 180;
              onRotationChange(next === -180 ? 180 : next);
            }}
          >
            <RotateCw size={13} strokeWidth={1.7} />
          </button>
        </div>
      </div>
    </section>
  );
}
