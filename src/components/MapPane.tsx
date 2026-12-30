import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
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
  { label: string; url: string; attribution: string; maxZoom: number }
> = {
  'esri-topo': {
    label: 'Topo',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri',
    maxZoom: 18,
  },
  'open-topo': {
    label: 'Contours',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenTopoMap (CC-BY-SA)',
    maxZoom: 17,
  },
  'osm-street': {
    label: 'Street',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
  },
  'esri-satellite': {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery © Esri',
    maxZoom: 18,
  },
};

const WORLD_OUTER_RING: L.LatLngExpression[] = [
  [-89.9, -180],
  [-89.9, 180],
  [89.9, 180],
  [89.9, -180],
];


function createCornerIcon(cursor: string): L.DivIcon {
  return L.divIcon({
    className: 'selection-handle',
    iconSize: [14, 14],
    iconAnchor: [7, 7],
    html: `<div style="width:100%;height:100%;cursor:${cursor};"></div>`,
  });
}

function createEdgeIcon(horizontal: boolean): L.DivIcon {
  return L.divIcon({
    className: 'selection-handle-edge',
    iconSize: horizontal ? [20, 8] : [8, 20],
    iconAnchor: horizontal ? [10, 4] : [4, 10],
    html: `<div style="width:100%;height:100%;cursor:${horizontal ? 'ns-resize' : 'ew-resize'};"></div>`,
  });
}

function createCenterIcon(): L.DivIcon {
  return L.divIcon({
    className: 'selection-handle-center',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`,
  });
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
      sideX !== 0 && sideY !== 0
        ? (newW + newH) * 0.5
        : sideX !== 0
          ? newW
          : newH;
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
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const maskPolygonRef = useRef<L.Polygon | null>(null);
  const rectRef = useRef<L.Polygon | null>(null);
  const bottomStripRef = useRef<L.Polygon | null>(null);
  const gpxLayerGroupRef = useRef<L.LayerGroup | null>(null);

  const handlesRef = useRef<{
    nw: L.Marker;
    ne: L.Marker;
    sw: L.Marker;
    se: L.Marker;
    n: L.Marker;
    s: L.Marker;
    e: L.Marker;
    w: L.Marker;
    center: L.Marker;
  } | null>(null);

  // Latest props in refs for Leaflet drag callbacks
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const lockSquareRef = useRef(lockSquare);
  lockSquareRef.current = lockSquare;
  const rotationRef = useRef(rotationDeg);
  rotationRef.current = rotationDeg;
  const labelEnabledRef = useRef(labelEnabled);
  labelEnabledRef.current = labelEnabled;
  const callbacksRef = useRef({ onBoundsLiveChange, onBoundsCommit });
  callbacksRef.current = { onBoundsLiveChange, onBoundsCommit };

  const draggingRef = useRef(false);
  const dragStartRef = useRef<{ startBounds: GeoBounds; startLatLng: L.LatLng } | null>(null);

  // Sync visual geometry of mask, rotated polygon, bottom indicator, and all 9 handles
  const syncSelectionGeometry = (b: GeoBounds, rot = rotationRef.current) => {
    const [nwC, neC, seC, swC] = getRotatedBoxCorners(b, rot);
    const ring: L.LatLngExpression[] = [
      [nwC.lat, nwC.lon],
      [neC.lat, neC.lon],
      [seC.lat, seC.lon],
      [swC.lat, swC.lon],
    ];
    maskPolygonRef.current?.setLatLngs([WORLD_OUTER_RING, [ring[3], ring[0], ring[1], ring[2]]]);
    rectRef.current?.setLatLngs(ring);

    // Highlight bottom edge (or bottom 13% strip when engraved label plaque is active)
    const { widthMeters, heightMeters } = getBoundsMetrics(b);
    const hw = widthMeters * 0.5;
    const hh = heightMeters * 0.5;
    const stripFrac = labelEnabledRef.current ? 0.14 : 0.035;
    const stripTopY = -hh + heightMeters * stripFrac;
    const stripTL = localMetersToGeo(-hw, stripTopY, b, rot);
    const stripTR = localMetersToGeo(hw, stripTopY, b, rot);
    bottomStripRef.current?.setLatLngs([
      [stripTL.lat, stripTL.lon],
      [stripTR.lat, stripTR.lon],
      [seC.lat, seC.lon],
      [swC.lat, swC.lon],
    ]);
    bottomStripRef.current?.setStyle({
      fillOpacity: labelEnabledRef.current ? 0.24 : 0.42,
    });

    const h = handlesRef.current;
    if (!h) return;
    const midLat = (b.north + b.south) / 2;
    const midLon = (b.east + b.west) / 2;
    h.nw.setLatLng([nwC.lat, nwC.lon]);
    h.ne.setLatLng([neC.lat, neC.lon]);
    h.sw.setLatLng([swC.lat, swC.lon]);
    h.se.setLatLng([seC.lat, seC.lon]);
    h.n.setLatLng([(nwC.lat + neC.lat) / 2, (nwC.lon + neC.lon) / 2]);
    h.s.setLatLng([(swC.lat + seC.lat) / 2, (swC.lon + seC.lon) / 2]);
    h.e.setLatLng([(neC.lat + seC.lat) / 2, (neC.lon + seC.lon) / 2]);
    h.w.setLatLng([(nwC.lat + swC.lat) / 2, (nwC.lon + swC.lon) / 2]);
    h.center.setLatLng([midLat, midLon]);
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
      preferCanvas: true,
    });
    mapRef.current = map;

    const initial = boundsRef.current;
    map.fitBounds(
      [
        [initial.south, initial.west],
        [initial.north, initial.east],
      ],
      { padding: [64, 64] }
    );

    const [nw0, ne0, se0, sw0] = getRotatedBoxCorners(initial, rotationRef.current);
    const initialRing: L.LatLngExpression[] = [
      [nw0.lat, nw0.lon],
      [ne0.lat, ne0.lon],
      [se0.lat, se0.lon],
      [sw0.lat, sw0.lon],
    ];

    // Exterior darkened mask polygon
    const mask = L.polygon([WORLD_OUTER_RING, [initialRing[3], initialRing[0], initialRing[1], initialRing[2]]], {
      color: 'transparent',
      fillColor: '#14191f',
      fillOpacity: 0.32,
      interactive: false,
    }).addTo(map);
    maskPolygonRef.current = mask;

    // Bottom edge / label plaque orientation indicator
    const bottomStrip = L.polygon(initialRing, {
      color: 'transparent',
      fillColor: '#1b4d3e',
      fillOpacity: 0.24,
      interactive: false,
    }).addTo(map);
    bottomStripRef.current = bottomStrip;

    // Crisp selection polygon border
    const rect = L.polygon(initialRing, {
      color: '#1b4d3e',
      weight: 2,
      fill: false,
      interactive: false,
    }).addTo(map);
    rectRef.current = rect;

    // GPX overlay layer group
    const gpxGroup = L.layerGroup().addTo(map);
    gpxLayerGroupRef.current = gpxGroup;

    // Create 9 interactive handles
    const midLat = (initial.north + initial.south) / 2;
    const midLon = (initial.east + initial.west) / 2;

    const nw = L.marker([nw0.lat, nw0.lon], {
      draggable: true,
      icon: createCornerIcon('nwse-resize'),
      zIndexOffset: 300,
    }).addTo(map);
    const ne = L.marker([ne0.lat, ne0.lon], {
      draggable: true,
      icon: createCornerIcon('nesw-resize'),
      zIndexOffset: 300,
    }).addTo(map);
    const sw = L.marker([sw0.lat, sw0.lon], {
      draggable: true,
      icon: createCornerIcon('nesw-resize'),
      zIndexOffset: 300,
    }).addTo(map);
    const se = L.marker([se0.lat, se0.lon], {
      draggable: true,
      icon: createCornerIcon('nwse-resize'),
      zIndexOffset: 300,
    }).addTo(map);

    const n = L.marker([(nw0.lat + ne0.lat) / 2, (nw0.lon + ne0.lon) / 2], {
      draggable: true,
      icon: createEdgeIcon(true),
      zIndexOffset: 250,
    }).addTo(map);
    const s = L.marker([(sw0.lat + se0.lat) / 2, (sw0.lon + se0.lon) / 2], {
      draggable: true,
      icon: createEdgeIcon(true),
      zIndexOffset: 250,
    }).addTo(map);
    const e = L.marker([(ne0.lat + se0.lat) / 2, (ne0.lon + se0.lon) / 2], {
      draggable: true,
      icon: createEdgeIcon(false),
      zIndexOffset: 250,
    }).addTo(map);
    const w = L.marker([(nw0.lat + sw0.lat) / 2, (nw0.lon + sw0.lon) / 2], {
      draggable: true,
      icon: createEdgeIcon(false),
      zIndexOffset: 250,
    }).addTo(map);

    const center = L.marker([midLat, midLon], {
      draggable: true,
      icon: createCenterIcon(),
      zIndexOffset: 350,
      title: 'Drag to move selection area',
    }).addTo(map);

    handlesRef.current = { nw, ne, sw, se, n, s, e, w, center };
    syncSelectionGeometry(initial, rotationRef.current);

    const bindHandle = (
      marker: L.Marker,
      computeNext: (latLng: L.LatLng, startBounds: GeoBounds, startLatLng: L.LatLng) => GeoBounds
    ) => {
      marker.on('dragstart', () => {
        draggingRef.current = true;
        dragStartRef.current = {
          startBounds: { ...boundsRef.current },
          startLatLng: marker.getLatLng(),
        };
      });

      marker.on('drag', () => {
        if (!dragStartRef.current) return;
        const next = computeNext(
          marker.getLatLng(),
          dragStartRef.current.startBounds,
          dragStartRef.current.startLatLng
        );
        boundsRef.current = next;
        syncSelectionGeometry(next, rotationRef.current);
        callbacksRef.current.onBoundsLiveChange(next);
      });

      marker.on('dragend', () => {
        draggingRef.current = false;
        dragStartRef.current = null;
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

    // Center pan handle (preserves ground width/height in meters cleanly across latitudes)
    bindHandle(center, (ll, sb, startLl) => {
      const dLat = ll.lat - startLl.lat;
      const dLon = ll.lng - startLl.lng;
      const newCenterLat = clampLat((sb.north + sb.south) / 2 + dLat);
      const newCenterLon = normalizeLon((sb.east + sb.west) / 2 + dLon);
      const { widthMeters, heightMeters } = boundsDimensionsMeters(sb);
      return createBoundsFromCenter(newCenterLat, newCenterLon, widthMeters, heightMeters);
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      handlesRef.current = null;
    };
  }, []);

  // Switch basemap tiles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = BASEMAP_CONFIGS[basemap];
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;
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
    if (!map || fitRequestVersion === 0) return;
    map.fitBounds(
      [
        [bounds.south, bounds.west],
        [bounds.north, bounds.east],
      ],
      { padding: [64, 64], animate: true, duration: 0.55 }
    );
  }, [fitRequestVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Invalidate Leaflet layout when pane becomes visible in split/map toggle
  useEffect(() => {
    if (visible && mapRef.current) {
      requestAnimationFrame(() => mapRef.current?.invalidateSize({ animate: false }));
    }
  }, [visible]);

  // Render GPX tracks on the 2D map
  useEffect(() => {
    const group = gpxLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    for (const track of tracks) {
      if (!track.visible) continue;
      for (const seg of track.segments) {
        const latLngs: L.LatLngExpression[] = seg.map((pt) => [pt.lat, pt.lon]);
        // Crisp white casing underneath for legibility on topo & satellite tiles
        L.polyline(latLngs, {
          color: '#ffffff',
          weight: 5.5,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);

        L.polyline(latLngs, {
          color: track.color,
          weight: 3.2,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);

        const first = seg[0];
        const last = seg[seg.length - 1];
        if (first) {
          L.circleMarker([first.lat, first.lon], {
            radius: 4.5,
            color: '#ffffff',
            weight: 1.5,
            fillColor: track.color,
            fillOpacity: 1,
            interactive: false,
          }).addTo(group);
        }
        if (last && seg.length > 1) {
          L.circleMarker([last.lat, last.lon], {
            radius: 4.5,
            color: track.color,
            weight: 2,
            fillColor: '#ffffff',
            fillOpacity: 1,
            interactive: false,
          }).addTo(group);
        }
      }
    }
  }, [tracks]);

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
