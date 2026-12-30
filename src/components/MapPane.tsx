import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapIcon, RotateCcw, RotateCw } from 'lucide-react';
import {
  boundsDimensionsMeters,
  clampLat,
  createBoundsFromCenter,
  formatDistance,
  normalizeLon,
} from '../core/geo';
import {
  getBoundsMetrics,
  getRotatedBoxCorners,
  localMetersToGeo,
  projectGeoToLocalUV,
} from '../core/geoRotation';
import type { BasemapId, GeoBounds, GpxTrack } from '../core/types';

interface MapPaneProps {
  bounds: GeoBounds;
  lockSquare: boolean;
  rotationDeg: number;
  labelEnabled: boolean;
  basemap: BasemapId;
  tracks: GpxTrack[];
  fitRequestVersion: number;
  visible: boolean;
  onBasemapChange: (basemap: BasemapId) => void;
  onBoundsLiveChange: (bounds: GeoBounds) => void;
  onBoundsCommit: (bounds: GeoBounds) => void;
  onRotationChange: (deg: number) => void;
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

const WORLD_OUTER_RING: [number, number][] = [
  [-180, -85],
  [180, -85],
  [180, 85],
  [-180, 85],
  [-180, -85],
];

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
  lockSquare: boolean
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

  if (lockSquare) {
    const side =
      sideX !== 0 && sideY !== 0 ? (newW + newH) * 0.5 : sideX !== 0 ? newW : newH;
    if (sideX === -1) minX = maxX - side;
    else if (sideX === 1) maxX = minX + side;
    else {
      minX = -side * 0.5;
      maxX = side * 0.5;
    }
    if (sideY === -1) minY = maxY - side;
    else if (sideY === 1) maxY = minY + side;
    else {
      minY = -side * 0.5;
      maxY = side * 0.5;
    }
    newW = side;
    newH = side;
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
  const hole: [number, number][] = [
    [nwC.lon, nwC.lat],
    [swC.lon, swC.lat],
    [seC.lon, seC.lat],
    [neC.lon, neC.lat],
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
        coordinates: [WORLD_OUTER_RING, hole],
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

export function MapPane({
  bounds,
  lockSquare,
  rotationDeg,
  labelEnabled,
  basemap,
  tracks,
  fitRequestVersion,
  visible,
  onBasemapChange,
  onBoundsLiveChange,
  onBoundsCommit,
  onRotationChange,
}: MapPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const [tilted3D, setTilted3D] = useState(true);
  const tilted3DRef = useRef(true);
  tilted3DRef.current = tilted3D;

  const handlesRef = useRef<{
    nw: maplibregl.Marker;
    ne: maplibregl.Marker;
    sw: maplibregl.Marker;
    se: maplibregl.Marker;
    n: maplibregl.Marker;
    s: maplibregl.Marker;
    e: maplibregl.Marker;
    w: maplibregl.Marker;
    center: maplibregl.Marker;
  } | null>(null);

  // Latest props in refs for MapLibre drag callbacks
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const lockSquareRef = useRef(lockSquare);
  lockSquareRef.current = lockSquare;
  const rotationRef = useRef(rotationDeg);
  rotationRef.current = rotationDeg;
  const labelEnabledRef = useRef(labelEnabled);
  labelEnabledRef.current = labelEnabled;
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const callbacksRef = useRef({ onBoundsLiveChange, onBoundsCommit });
  callbacksRef.current = { onBoundsLiveChange, onBoundsCommit };

  const draggingRef = useRef(false);
  const dragStartRef = useRef<{
    startBounds: GeoBounds;
    startLngLat: maplibregl.LngLat;
  } | null>(null);

  const syncSelectionGeometry = (b: GeoBounds, rot = rotationRef.current) => {
    const map = mapRef.current;
    const { corners, mask, border, bottomStrip } = buildSelectionGeoJson(
      b,
      rot,
      labelEnabledRef.current
    );
    const [nwC, neC, seC, swC] = corners;

    if (map && mapLoadedRef.current) {
      (map.getSource('selection-mask') as maplibregl.GeoJSONSource | undefined)?.setData(mask);
      (map.getSource('selection-border') as maplibregl.GeoJSONSource | undefined)?.setData(border);
      (map.getSource('selection-bottom') as maplibregl.GeoJSONSource | undefined)?.setData(
        bottomStrip
      );
      if (map.getLayer('selection-bottom-fill')) {
        map.setPaintProperty(
          'selection-bottom-fill',
          'fill-opacity',
          labelEnabledRef.current ? 0.26 : 0.44
        );
      }
    }

    const h = handlesRef.current;
    if (!h) return;
    const midLat = (b.north + b.south) / 2;
    const midLon = (b.east + b.west) / 2;
    h.nw.setLngLat([nwC.lon, nwC.lat]);
    h.ne.setLngLat([neC.lon, neC.lat]);
    h.sw.setLngLat([swC.lon, swC.lat]);
    h.se.setLngLat([seC.lon, seC.lat]);
    h.n.setLngLat([(nwC.lon + neC.lon) / 2, (nwC.lat + neC.lat) / 2]);
    h.s.setLngLat([(swC.lon + seC.lon) / 2, (swC.lat + seC.lat) / 2]);
    h.e.setLngLat([(neC.lon + seC.lon) / 2, (neC.lat + seC.lat) / 2]);
    h.w.setLngLat([(nwC.lon + swC.lon) / 2, (nwC.lat + swC.lat) / 2]);
    h.center.setLngLat([midLon, midLat]);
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
      pitch: 55,
      bearing: 0,
      maxPitch: 75,
      center: [(initial.east + initial.west) / 2, (initial.north + initial.south) / 2],
      zoom: 11.5,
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
          // MapLibre requires separate raster-dem sources for 3D terrain vs hillshade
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
          exaggeration: 2.0,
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
              'hillshade-exaggeration': 0.45,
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
              'fill-opacity': 0.3,
            },
          },
          {
            id: 'selection-bottom-fill',
            type: 'fill',
            source: 'selection-bottom',
            paint: {
              'fill-color': '#1b4d3e',
              'fill-opacity': labelEnabledRef.current ? 0.26 : 0.44,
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
    mapRef.current = map;

    map.on('load', () => {
      mapLoadedRef.current = true;
      map.setTerrain({ source: 'terrain-dem', exaggeration: 2.0 });
      map.fitBounds(
        [
          [initial.west, initial.south],
          [initial.east, initial.north],
        ],
        { padding: 72, pitch: 55, duration: 0 }
      );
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
        syncSelectionGeometry(next, rotationRef.current);
        callbacksRef.current.onBoundsLiveChange(next);
      });

      marker.on('dragend', () => {
        draggingRef.current = false;
        dragStartRef.current = null;
        map.dragPan.enable();
        callbacksRef.current.onBoundsCommit({ ...boundsRef.current });
      });
    };

    // Corner handles (rotation-aware)
    bindHandle(nw, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, -1, 1, lockSquareRef.current)
    );
    bindHandle(ne, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 1, 1, lockSquareRef.current)
    );
    bindHandle(sw, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, -1, -1, lockSquareRef.current)
    );
    bindHandle(se, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 1, -1, lockSquareRef.current)
    );

    // Edge handles (rotation-aware)
    bindHandle(n, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 0, 1, lockSquareRef.current)
    );
    bindHandle(s, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 0, -1, lockSquareRef.current)
    );
    bindHandle(e, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, 1, 0, lockSquareRef.current)
    );
    bindHandle(w, (ll, sb) =>
      resizeRotatedBox(sb, rotationRef.current, ll.lat, ll.lng, -1, 0, lockSquareRef.current)
    );

    // Center pan handle
    bindHandle(center, (ll, sb, startLl) => {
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
      mapLoadedRef.current = false;
      handlesRef.current = null;
    };
  }, []);

  // Switch basemap tiles cleanly without disturbing 3D terrain or overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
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
    if (!map || !mapLoadedRef.current || fitRequestVersion === 0) return;
    map.fitBounds(
      [
        [bounds.west, bounds.south],
        [bounds.east, bounds.north],
      ],
      { padding: 72, pitch: tilted3DRef.current ? 55 : 0, duration: 550 }
    );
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
    if (!map || !mapLoadedRef.current) return;
    (map.getSource('gpx-tracks') as maplibregl.GeoJSONSource | undefined)?.setData(
      buildGpxGeoJson(tracks)
    );
  }, [tracks]);

  const handleToggle3DTilt = () => {
    const next = !tilted3D;
    setTilted3D(next);
    const map = mapRef.current;
    if (!map) return;
    map.setTerrain(next ? { source: 'terrain-dem', exaggeration: 2.0 } : null);
    map.easeTo({
      pitch: next ? 55 : 0,
      duration: 380,
    });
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
          </div>
        </div>
      </div>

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
