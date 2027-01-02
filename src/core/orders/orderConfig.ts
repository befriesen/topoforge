import { getStockDimsMm } from '../defaults';
import type { CustomerOrder, GeoBounds, GpxStyle, ModelSettings, WoodSpeciesId } from '../types';

export interface OrderConfigFile {
  schemaVersion: 1;
  app: 'TopoForge';
  order: CustomerOrder;
}

/** Serialize a CustomerOrder (including all settings & embedded GPX tracks) to a downloadable .topoforge.json file */
export function downloadOrderConfig(order: CustomerOrder): void {
  const payload: OrderConfigFile = {
    schemaVersion: 1,
    app: 'TopoForge',
    order,
  };
  const json = JSON.stringify(payload, null, 2);
  const slug =
    order.locationLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'custom-map';
  const fileName = `${order.id}-${slug}.topoforge.json`;

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Parse and validate an imported .topoforge.json customer order config file (used in private #shop mode) */
export function parseOrderConfigText(text: string): CustomerOrder {
  const parsed = JSON.parse(text) as Partial<OrderConfigFile> & Partial<CustomerOrder>;
  const candidate = parsed.order ?? (parsed as Partial<CustomerOrder>);

  if (!candidate || !candidate.bounds || !candidate.settings || !candidate.woodSpecies) {
    throw new Error('Invalid .topoforge.json order config file.');
  }

  return {
    id: candidate.id || `TF-IMP-${Date.now().toString(36).toUpperCase()}`,
    createdAt: candidate.createdAt || new Date().toISOString(),
    status: candidate.status || 'new',
    customerName: candidate.customerName || 'Imported Customer',
    customerEmail: candidate.customerEmail || '',
    customerPhone: candidate.customerPhone,
    engravingText: candidate.engravingText,
    notes: candidate.notes,
    woodSpecies: candidate.woodSpecies,
    locationLabel: candidate.locationLabel || 'Custom Region',
    bounds: candidate.bounds,
    settings: candidate.settings,
    tracks: Array.isArray(candidate.tracks) ? candidate.tracks : [],
    healStrokes: Array.isArray(candidate.healStrokes) ? candidate.healStrokes : undefined,
    markers: Array.isArray(candidate.markers) ? candidate.markers : undefined,
    previewDataUrl: candidate.previewDataUrl,
  };
}

/** Generate a clean, printable CNC shop job sheet (.txt) for a customer order */
export function downloadJobSheet(order: CustomerOrder, scaleDenominator?: number, actualReliefMm?: number): void {
  const stockDims = getStockDimsMm(order.settings);
  const lines = [
    `================================================`,
    `TOPO BY FRIESEN GEAR — CNC SHOP JOB SHEET`,
    `================================================`,
    `Order ID:        ${order.id}`,
    `Submitted:       ${new Date(order.createdAt).toLocaleString()}`,
    `Status:          ${order.status.toUpperCase()}`,
    ``,
    `CUSTOMER`,
    `  Name:          ${order.customerName}`,
    `  Email:         ${order.customerEmail || '—'}`,
    `  Phone:         ${order.customerPhone || '—'}`,
    `  Back Engraving:${order.engravingText ? ` "${order.engravingText}"` : ' None'}`,
    `  Notes:         ${order.notes || 'None'}`,
    ``,
    `STOCK & MILLING SPECS`,
    `  Location:      ${order.locationLabel}`,
    `  Wood Species:  ${order.woodSpecies.toUpperCase()}`,
    `  Display Frame: ${order.settings.shadowboxFrame ? 'YES — Black Shadowbox Frame (white mat)' : 'NO — Unframed wood block'}`,
    `  Stock Size:    ${stockDims.widthMm} x ${stockDims.depthMm} mm`,
    `  Base Thickness:${order.settings.baseThicknessMm} mm`,
    `  Max Relief Cap:${order.settings.maxReliefMm} mm`,
    ...(actualReliefMm !== undefined ? [`  Actual Relief: ${actualReliefMm.toFixed(1)} mm`] : []),
    `  Exaggeration:  ${order.settings.verticalExaggeration.toFixed(2)}x`,
    ...(scaleDenominator ? [`  Map Scale:     1:${scaleDenominator.toLocaleString()}`] : []),
    `  DEM Smoothing: ${order.settings.smoothingPasses}x`,
    `  Auto-Despike:  ${order.settings.autoDespike ? 'Yes' : 'No'}`,
    `  Spot Heals:    ${order.healStrokes?.length ?? 0} brush stroke(s)`,
    `  Water Flatten: ${order.settings.flattenWater ? `Yes (${order.settings.waterLevelM}m, ${order.settings.waterDropMm}mm step)` : 'No'}`,
    ``,
    `GPX TRACKS (${order.tracks.length})`,
    ...(order.tracks.length === 0
      ? ['  None (terrain only)']
      : [
          `  Carve Style:   ${
            order.settings.gpxGrooveEnabled
              ? `Raised Ridge with Paint-Pen Groove (${(order.settings.gpxGrooveWidthMm ?? 1.0).toFixed(1)} mm wide x ${(order.settings.gpxGrooveDepthMm ?? 0.5).toFixed(1)} mm deep, ${(order.settings.gpxGrooveLipMm ?? 0.6).toFixed(1)} mm lip)`
              : 'Raised Ridge (Rounded)'
          }`,
          `  Width / Height:${order.settings.gpxWidthMm.toFixed(1)} mm wide x ${order.settings.gpxDepthMm.toFixed(1)} mm high`,
          `  GPX Smoothing: ${order.settings.gpxSmoothing ? `${order.settings.gpxSmoothing}/10` : 'Off'}`,
          ...order.tracks.map(
            (t, i) => `  ${i + 1}. ${t.name} (${t.distanceKm.toFixed(1)} km, ${t.pointCount} pts)`
          ),
        ]),
    ...(order.markers && order.markers.length > 0
      ? [
          ``,
          `MAP MARKERS (${order.markers.length})`,
          ...order.markers.map((m, i) => {
            const kind =
              m.style === 'socket'
                ? '3mm Ball Socket (Hemisphere)'
                : m.style === 'hole'
                  ? 'Peg Hole (Cylindrical)'
                  : `${m.style === 'emboss' ? 'Embossed' : 'Debossed'} ${m.shape}`;
            const labelPart = m.label?.trim() ? ` "${m.label.trim()}"` : '';
            return `  ${i + 1}.${labelPart} ${kind} — ${m.diameterMm.toFixed(1)} mm dia x ${m.depthMm.toFixed(1)} mm (${m.lat.toFixed(5)}, ${m.lon.toFixed(5)})`;
          }),
        ]
      : []),
    ``,
    `MAP BOUNDS (WGS84)`,
    `  North:    ${order.bounds.north.toFixed(6)}`,
    `  South:    ${order.bounds.south.toFixed(6)}`,
    `  East:     ${order.bounds.east.toFixed(6)}`,
    `  West:     ${order.bounds.west.toFixed(6)}`,
    `  Rotation: ${order.settings.rotationDeg ?? 0} deg`,
    ...(order.settings.labelEnabled && order.settings.labelText?.trim()
      ? [
          ``,
          `BOTTOM LABEL PLAQUE`,
          `  Text:         ${order.settings.labelText.trim()}`,
          `  Font / Size:  ${order.settings.labelFont} · ${order.settings.labelFontSizeMm.toFixed(1)} mm`,
          `  Plaque Z:     ${order.settings.labelPlateHeightMm.toFixed(1)} mm above base`,
          `  Engrave:      ${order.settings.labelEngraveDepthMm.toFixed(1)} mm deep`,
        ]
      : []),
    `================================================`,
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${order.id}-job-sheet.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Compact shareable draft link payload stored in URL hash (#design=...) */
export interface SharedDesignDraft {
  l: string; // locationLabel
  b: [number, number, number, number]; // [n, s, e, w]
  w: WoodSpeciesId;
  f: boolean; // shadowboxFrame
  e: number; // verticalExaggeration
  gs: GpxStyle;
  gw: number;
  gd: number;
  gsm?: number;
  gg?: boolean; // gpxGrooveEnabled
  ggw?: number; // gpxGrooveWidthMm
  ggd?: number; // gpxGrooveDepthMm
  ggl?: number; // gpxGrooveLipMm
  rot?: number;
  sw?: number; // stock width mm
  sd?: number; // stock depth mm
  le?: boolean;
  lt?: string;
  lf?: 'sans' | 'serif' | 'slab' | 'mono';
  ls?: number;
  lh?: number;
  ld?: number;
}

export function encodeDesignUrl(
  locationLabel: string,
  bounds: GeoBounds,
  woodSpecies: WoodSpeciesId,
  settings: ModelSettings
): string {
  const stockDims = getStockDimsMm(settings);
  const draft: SharedDesignDraft = {
    l: locationLabel,
    b: [
      Number(bounds.north.toFixed(5)),
      Number(bounds.south.toFixed(5)),
      Number(bounds.east.toFixed(5)),
      Number(bounds.west.toFixed(5)),
    ],
    w: woodSpecies,
    f: settings.shadowboxFrame,
    e: Number(settings.verticalExaggeration.toFixed(3)),
    gs: settings.gpxStyle,
    gw: Number(settings.gpxWidthMm.toFixed(1)),
    gd: Number(settings.gpxDepthMm.toFixed(1)),
    gsm: settings.gpxSmoothing,
    ...(settings.gpxGrooveEnabled
      ? {
          gg: true,
          ggw: Number((settings.gpxGrooveWidthMm ?? 1.0).toFixed(1)),
          ggd: Number((settings.gpxGrooveDepthMm ?? 0.5).toFixed(1)),
          ggl: Number((settings.gpxGrooveLipMm ?? 0.6).toFixed(1)),
        }
      : {}),
    ...(settings.rotationDeg ? { rot: Math.round(settings.rotationDeg) } : {}),
    ...(stockDims.widthMm !== 135 || stockDims.depthMm !== 135
      ? { sw: stockDims.widthMm, sd: stockDims.depthMm }
      : {}),
    ...(settings.labelEnabled
      ? {
          le: true,
          lt: settings.labelText,
          lf: settings.labelFont,
          ls: Number(settings.labelFontSizeMm.toFixed(1)),
          lh: Number(settings.labelPlateHeightMm.toFixed(1)),
          ld: Number(settings.labelEngraveDepthMm.toFixed(1)),
        }
      : {}),
  };
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(draft))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#design=${encoded}`;
}

export function decodeDesignFromHash(hash: string): SharedDesignDraft | null {
  if (!hash.startsWith('#design=')) return null;
  try {
    const raw = hash.slice('#design='.length).replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(escape(atob(raw)));
    const parsed = JSON.parse(json) as Partial<SharedDesignDraft>;
    if (!parsed.b || parsed.b.length !== 4) return null;
    return parsed as SharedDesignDraft;
  } catch {
    return null;
  }
}
