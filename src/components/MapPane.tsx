import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Map as MapIcon } from 'lucide-react';
import {
  boundsDimensionsMeters,
  clampLat,
  createBoundsFromCenter,
  formatDistance,
  normalizeLon,
} from '../core/geo';
import type { BasemapId, GeoBounds, GpxTrack } from '../core/types';

interface MapPaneProps {
  bounds: GeoBounds;
  lockSquare: boolean;
  basemap: BasemapId;
  tracks: GpxTrack[];
  fitRequestVersion: number;
  visible: boolean;
  onBasemapChange: (basemap: BasemapId) => void;
  onBoundsLiveChange: (bounds: GeoBounds) => void;
  onBoundsCommit: (bounds: GeoBounds) => void;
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

const MIN_SPAN_DEG = 0.002; // ~200m minimum box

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

/** Resize bounds from an anchored corner while enforcing 1:1 ground square if lockSquare is true */
function resizeFromCorner(
  anchorLat: number,
  anchorLon: number,
  dragLat: number,
  dragLon: number,
  isNorthDrag: boolean,
  isEastDrag: boolean,
  lockSquare: boolean
): GeoBounds {
  let lat = clampLat(dragLat);
  let lon = normalizeLon(dragLon);

  if (isNorthDrag && lat < anchorLat + MIN_SPAN_DEG) lat = anchorLat + MIN_SPAN_DEG;
  if (!isNorthDrag && lat > anchorLat - MIN_SPAN_DEG) lat = anchorLat - MIN_SPAN_DEG;
  if (isEastDrag && lon < anchorLon + MIN_SPAN_DEG) lon = anchorLon + MIN_SPAN_DEG;
  if (!isEastDrag && lon > anchorLon - MIN_SPAN_DEG) lon = anchorLon - MIN_SPAN_DEG;

  if (!lockSquare) {
    return {
      north: isNorthDrag ? lat : anchorLat,
      south: isNorthDrag ? anchorLat : lat,
      east: isEastDrag ? lon : anchorLon,
      west: isEastDrag ? anchorLon : lon,
    };
  }

  // Enforce 1:1 ground square in meters anchored at (anchorLat, anchorLon)
  const rawBounds: GeoBounds = {
    north: isNorthDrag ? lat : anchorLat,
    south: isNorthDrag ? anchorLat : lat,
    east: isEastDrag ? lon : anchorLon,
    west: isEastDrag ? anchorLon : lon,
  };
  const { widthMeters, heightMeters } = boundsDimensionsMeters(rawBounds);
  const sideM = Math.max(250, (widthMeters + heightMeters) / 2);

  // Compute lat/lon span corresponding to sideM at anchor latitude
  const temp = createBoundsFromCenter(anchorLat, anchorLon, sideM, sideM);
  const latSpan = temp.north - temp.south;
  const lonSpan = temp.east - temp.west;

  return {
    north: clampLat(isNorthDrag ? anchorLat + latSpan : anchorLat),
    south: clampLat(isNorthDrag ? anchorLat : anchorLat - latSpan),
    east: normalizeLon(isEastDrag ? anchorLon + lonSpan : anchorLon),
    west: normalizeLon(isEastDrag ? anchorLon : anchorLon - lonSpan),
  };
}

export function MapPane({
  bounds,
  lockSquare,
  basemap,
  tracks,
  fitRequestVersion,
  visible,
  onBasemapChange,
  onBoundsLiveChange,
  onBoundsCommit,
}: MapPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const maskPolygonRef = useRef<L.Polygon | null>(null);
  const rectRef = useRef<L.Rectangle | null>(null);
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
  const callbacksRef = useRef({ onBoundsLiveChange, onBoundsCommit });
  callbacksRef.current = { onBoundsLiveChange, onBoundsCommit };

  const draggingRef = useRef(false);
  const dragStartRef = useRef<{ startBounds: GeoBounds; startLatLng: L.LatLng } | null>(null);

  // Sync visual geometry of mask, rectangle, and all 9 handles
  const syncSelectionGeometry = (b: GeoBounds) => {
    const innerHole: L.LatLngExpression[] = [
      [b.south, b.west],
      [b.north, b.west],
      [b.north, b.east],
      [b.south, b.east],
    ];
    maskPolygonRef.current?.setLatLngs([WORLD_OUTER_RING, innerHole]);
    rectRef.current?.setBounds([
      [b.south, b.west],
      [b.north, b.east],
    ]);

    const h = handlesRef.current;
    if (!h) return;
    const midLat = (b.north + b.south) / 2;
    const midLon = (b.east + b.west) / 2;
    h.nw.setLatLng([b.north, b.west]);
    h.ne.setLatLng([b.north, b.east]);
    h.sw.setLatLng([b.south, b.west]);
    h.se.setLatLng([b.south, b.east]);
    h.n.setLatLng([b.north, midLon]);
    h.s.setLatLng([b.south, midLon]);
    h.e.setLatLng([midLat, b.east]);
    h.w.setLatLng([midLat, b.west]);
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

    // Exterior darkened mask polygon
    const mask = L.polygon(
      [
        WORLD_OUTER_RING,
        [
          [initial.south, initial.west],
          [initial.north, initial.west],
          [initial.north, initial.east],
          [initial.south, initial.east],
        ],
      ],
      {
        color: 'transparent',
        fillColor: '#14191f',
        fillOpacity: 0.32,
        interactive: false,
      }
    ).addTo(map);
    maskPolygonRef.current = mask;

    // Crisp selection rectangle border
    const rect = L.rectangle(
      [
        [initial.south, initial.west],
        [initial.north, initial.east],
      ],
      {
        color: '#c85a32',
        weight: 2.2,
        fill: false,
        interactive: false,
      }
    ).addTo(map);
    rectRef.current = rect;

    // GPX overlay layer group
    const gpxGroup = L.layerGroup().addTo(map);
    gpxLayerGroupRef.current = gpxGroup;

    // Create 9 interactive handles
    const midLat = (initial.north + initial.south) / 2;
    const midLon = (initial.east + initial.west) / 2;

    const nw = L.marker([initial.north, initial.west], {
      draggable: true,
      icon: createCornerIcon('nwse-resize'),
      zIndexOffset: 300,
    }).addTo(map);
    const ne = L.marker([initial.north, initial.east], {
      draggable: true,
      icon: createCornerIcon('nesw-resize'),
      zIndexOffset: 300,
    }).addTo(map);
    const sw = L.marker([initial.south, initial.west], {
      draggable: true,
      icon: createCornerIcon('nesw-resize'),
      zIndexOffset: 300,
    }).addTo(map);
    const se = L.marker([initial.south, initial.east], {
      draggable: true,
      icon: createCornerIcon('nwse-resize'),
      zIndexOffset: 300,
    }).addTo(map);

    const n = L.marker([initial.north, midLon], {
      draggable: true,
      icon: createEdgeIcon(true),
      zIndexOffset: 250,
    }).addTo(map);
    const s = L.marker([initial.south, midLon], {
      draggable: true,
      icon: createEdgeIcon(true),
      zIndexOffset: 250,
    }).addTo(map);
    const e = L.marker([midLat, initial.east], {
      draggable: true,
      icon: createEdgeIcon(false),
      zIndexOffset: 250,
    }).addTo(map);
    const w = L.marker([midLat, initial.west], {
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
        syncSelectionGeometry(next);
        callbacksRef.current.onBoundsLiveChange(next);
      });

      marker.on('dragend', () => {
        draggingRef.current = false;
        dragStartRef.current = null;
        callbacksRef.current.onBoundsCommit({ ...boundsRef.current });
      });
    };

    // Corner handles
    bindHandle(nw, (ll, sb) =>
      resizeFromCorner(sb.south, sb.east, ll.lat, ll.lng, true, false, lockSquareRef.current)
    );
    bindHandle(ne, (ll, sb) =>
      resizeFromCorner(sb.south, sb.west, ll.lat, ll.lng, true, true, lockSquareRef.current)
    );
    bindHandle(sw, (ll, sb) =>
      resizeFromCorner(sb.north, sb.east, ll.lat, ll.lng, false, false, lockSquareRef.current)
    );
    bindHandle(se, (ll, sb) =>
      resizeFromCorner(sb.north, sb.west, ll.lat, ll.lng, false, true, lockSquareRef.current)
    );

    // Edge handles
    bindHandle(n, (ll, sb) => {
      const north = Math.max(sb.south + MIN_SPAN_DEG, clampLat(ll.lat));
      if (!lockSquareRef.current) return { ...sb, north };
      const { heightMeters } = boundsDimensionsMeters({ ...sb, north });
      const cLat = (north + sb.south) / 2;
      const cLon = (sb.east + sb.west) / 2;
      return createBoundsFromCenter(cLat, cLon, heightMeters, heightMeters);
    });
    bindHandle(s, (ll, sb) => {
      const south = Math.min(sb.north - MIN_SPAN_DEG, clampLat(ll.lat));
      if (!lockSquareRef.current) return { ...sb, south };
      const { heightMeters } = boundsDimensionsMeters({ ...sb, south });
      const cLat = (sb.north + south) / 2;
      const cLon = (sb.east + sb.west) / 2;
      return createBoundsFromCenter(cLat, cLon, heightMeters, heightMeters);
    });
    bindHandle(e, (ll, sb) => {
      const east = Math.max(sb.west + MIN_SPAN_DEG, normalizeLon(ll.lng));
      if (!lockSquareRef.current) return { ...sb, east };
      const { widthMeters } = boundsDimensionsMeters({ ...sb, east });
      const cLat = (sb.north + sb.south) / 2;
      const cLon = (east + sb.west) / 2;
      return createBoundsFromCenter(cLat, cLon, widthMeters, widthMeters);
    });
    bindHandle(w, (ll, sb) => {
      const west = Math.min(sb.east - MIN_SPAN_DEG, normalizeLon(ll.lng));
      if (!lockSquareRef.current) return { ...sb, west };
      const { widthMeters } = boundsDimensionsMeters({ ...sb, west });
      const cLat = (sb.north + sb.south) / 2;
      const cLon = (sb.east + west) / 2;
      return createBoundsFromCenter(cLat, cLon, widthMeters, widthMeters);
    });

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

  // Sync external bounds updates (e.g., square toggle, search, auto-frame GPX)
  useEffect(() => {
    if (!draggingRef.current) {
      syncSelectionGeometry(bounds);
    }
  }, [bounds]);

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
      </div>
    </section>
  );
}
