import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Map as MapIcon, SlidersHorizontal } from 'lucide-react';
import { ControlSidebar } from './components/ControlSidebar';
import { ExamplePhotoModal } from './components/ExamplePhotoModal';
import { HeaderBar } from './components/HeaderBar';
import { MapPane } from './components/MapPane';
import { OrderModal } from './components/OrderModal';
import { OrdersDrawer } from './components/OrdersDrawer';
import { Preview3DPane } from './components/Preview3DPane';
import { ShopAuthModal } from './components/ShopAuthModal';
import { compositeElevationProvider } from './core/elevation/CompositeElevationProvider';
import { FAMOUS_PLACES, makeBoundsSquare, mergeBounds, padBounds } from './core/geo';
import { parseGpxText } from './core/gpx/parseGpx';
import { SAMPLE_RUNDLE_GPX } from './core/gpx/sampleGpx';
import type { SolidTerrainModel } from './core/mesh/buildSolidMesh';
import { buildTerrainInWorker } from './core/mesh/meshWorkerClient';
import {
  decodeDesignFromHash,
  downloadOrderConfig,
  encodeDesignUrl,
} from './core/orders/orderConfig';
import { generateOrderId, orderStore } from './core/orders/orderStore';
import type {
  AppMode,
  BasemapId,
  CustomerOrder,
  ElevationGrid,
  ElevationSourcePreference,
  GeoBounds,
  GpxTrack,
  ModelSettings,
  OrderStatus,
  PreviewMaterialMode,
  PreviewQuality,
  ViewMode,
  WoodSpeciesId,
} from './core/types';

const FAST_PREVIEW_SAMPLES = 120;
const FULL_PREVIEW_SAMPLES = 350;
const PRODUCTION_STL_SAMPLES = 400;

const INITIAL_SETTINGS: ModelSettings = {
  outputSizeMm: 135,
  baseThicknessMm: 6,
  maxReliefMm: 15.5,
  verticalExaggeration: 1.8,
  meshResolution: PRODUCTION_STL_SAMPLES,
  smoothingPasses: 0,
  lockSquare: true,
  gpxStyle: 'raised',
  gpxWidthMm: 2.0,
  gpxDepthMm: 2.0,
  shadowboxFrame: true,
  frameEnabled: false,
  frameWidthMm: 9,
  frameHeightMm: 15.5,
  flattenWater: false,
  waterLevelM: 0,
  waterDropMm: 0.8,
  contourLines: false,
  contourIntervalM: 100,
  contourHeightMm: 0.5,
};

type MobileStep = 'map' | 'customize' | 'preview';

export function App() {
  // Private #shop route & passcode gate (never exposed in customer UI)
  const [shopUnlocked, setShopUnlocked] = useState<boolean>(
    () => sessionStorage.getItem('topoforge_shop_unlocked') === '1'
  );
  const [shopRequested, setShopRequested] = useState<boolean>(
    () => window.location.hash === '#shop'
  );
  const appMode: AppMode = shopRequested && shopUnlocked ? 'shop' : 'customer';

  const [liveBounds, setLiveBounds] = useState<GeoBounds>(FAMOUS_PLACES[0].bounds);
  const [committedBounds, setCommittedBounds] = useState<GeoBounds>(FAMOUS_PLACES[0].bounds);
  const [locationLabel, setLocationLabel] = useState<string>(FAMOUS_PLACES[0].name);
  const [fitRequestVersion, setFitRequestVersion] = useState(0);

  const [settings, setSettings] = useState<ModelSettings>(INITIAL_SETTINGS);
  const [woodSpecies, setWoodSpecies] = useState<WoodSpeciesId>('walnut');
  const [materialMode, setMaterialMode] = useState<PreviewMaterialMode>('walnut');
  const [previewQuality, setPreviewQuality] = useState<PreviewQuality>('fast');
  const [elevationPref, setElevationPref] = useState<ElevationSourcePreference>('auto');
  const [basemap, setBasemap] = useState<BasemapId>('esri-topo');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [mobileStep, setMobileStep] = useState<MobileStep>('map');

  const [tracks, setTracks] = useState<GpxTrack[]>([]);
  const [gpxError, setGpxError] = useState<string | null>(null);

  const [elevationGrid, setElevationGrid] = useState<ElevationGrid | null>(null);
  const [solidModel, setSolidModel] = useState<SolidTerrainModel | null>(null);
  const [fetchingDem, setFetchingDem] = useState(false);
  const [buildingMesh, setBuildingMesh] = useState(false);
  const [exportingStl, setExportingStl] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);

  // Modals & Shop Orders
  const [orders, setOrders] = useState<CustomerOrder[]>(() => orderStore.listOrders());
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [exampleModalOpen, setExampleModalOpen] = useState(false);
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(false);
  const [pendingSnapshot, setPendingSnapshot] = useState<string | undefined>(undefined);
  const [submittedOrder, setSubmittedOrder] = useState<CustomerOrder | null>(null);
  const [pendingExportOrderId, setPendingExportOrderId] = useState<string | null>(null);

  const prevGeoRef = useRef<SolidTerrainModel['previewGeometry'] | null>(null);
  const snapshotCaptureRef = useRef<(() => string | undefined) | null>(null);

  // Listen to URL hash for #shop (private shop access) or #design=... (shared customer link)
  useEffect(() => {
    const applyHash = () => {
      const h = window.location.hash;
      if (h === '#shop') {
        setShopRequested(true);
        return;
      }
      setShopRequested(false);
      const shared = decodeDesignFromHash(h);
      if (shared) {
        const [north, south, east, west] = shared.b;
        const b: GeoBounds = { north, south, east, west };
        setLocationLabel(shared.l || 'Shared Location');
        setLiveBounds(b);
        setCommittedBounds(b);
        setWoodSpecies(shared.w);
        setMaterialMode(shared.w);
        setSettings((prev) => ({
          ...prev,
          shadowboxFrame: shared.f,
          verticalExaggeration: shared.e,
          gpxStyle: shared.gs,
          gpxWidthMm: shared.gw,
          gpxDepthMm: shared.gd,
        }));
        setFitRequestVersion((v) => v + 1);
      }
    };

    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, []);

  const handleRegisterSnapshotCapture = useCallback((fn: (() => string | undefined) | null) => {
    snapshotCaptureRef.current = fn;
  }, []);

  // Determine active sampling resolution: Fast (120) vs Full-Res (350) vs Shop override
  const activeSampleRes =
    previewQuality === 'fast'
      ? FAST_PREVIEW_SAMPLES
      : appMode === 'shop'
        ? settings.meshResolution
        : FULL_PREVIEW_SAMPLES;

  // 1. Fetch real elevation data (Auto: Canada 1m NRCan HRDEM / US 1m USGS 3DEP + 30m fallback)
  useEffect(() => {
    const controller = new AbortController();
    setFetchingDem(true);
    setDemError(null);

    const timer = window.setTimeout(async () => {
      try {
        const grid = await compositeElevationProvider.fetchElevationGrid(
          committedBounds,
          activeSampleRes,
          controller.signal,
          elevationPref
        );
        if (!controller.signal.aborted) {
          setElevationGrid(grid);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setDemError((err as Error).message || 'Failed to load elevation data');
        }
      } finally {
        if (!controller.signal.aborted) {
          setFetchingDem(false);
        }
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [committedBounds, activeSampleRes, elevationPref]);

  // 2. Rebuild watertight CNC solid mesh & 3D preview off-thread in Web Worker
  useEffect(() => {
    if (!elevationGrid) return;
    let cancelled = false;
    setBuildingMesh(true);

    const timer = window.setTimeout(async () => {
      try {
        // Customer mode NEVER receives STL buffers
        const built = await buildTerrainInWorker(
          elevationGrid,
          tracks,
          settings,
          materialMode,
          appMode === 'shop'
        );
        if (cancelled) {
          built.previewGeometry.dispose();
          return;
        }

        if (settings.verticalExaggeration > built.stats.maxPossibleExaggeration + 0.001) {
          setSettings((prev) => ({
            ...prev,
            verticalExaggeration: built.stats.maxPossibleExaggeration,
          }));
        }

        if (prevGeoRef.current) {
          prevGeoRef.current.dispose();
        }
        prevGeoRef.current = built.previewGeometry;
        setSolidModel(built);
      } catch (err) {
        if (!cancelled) {
          setDemError((err as Error).message || 'Failed to build 3D terrain');
        }
      } finally {
        if (!cancelled) setBuildingMesh(false);
      }
    }, 25);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [elevationGrid, tracks, settings, materialMode, appMode]);

  useEffect(() => {
    return () => {
      prevGeoRef.current?.dispose();
    };
  }, []);

  /**
   * Private Shop-only production STL exporter.
   * Dynamically imports exportStl.ts so customer bundles never execute or expose STL export.
   * Always builds at full production resolution (settings.meshResolution, default 400x400) if currently in Fast preview.
   */
  const handleDownloadStl = useCallback(async () => {
    if (appMode !== 'shop' || !shopUnlocked) return;
    setExportingStl(true);
    try {
      const { downloadBinaryStl, encodeBinaryStl } = await import('./core/mesh/exportStl');

      let modelForExport = solidModel;
      // If currently viewing in Fast preview (or missing STL buffers), fetch & build full production resolution
      if (
        !modelForExport ||
        modelForExport.stlIndices.length === 0 ||
        previewQuality === 'fast'
      ) {
        const prodGrid = await compositeElevationProvider.fetchElevationGrid(
          committedBounds,
          settings.meshResolution,
          undefined,
          elevationPref
        );
        const prodBuilt = await buildTerrainInWorker(
          prodGrid,
          tracks,
          settings,
          materialMode,
          true
        );
        prodBuilt.previewGeometry.dispose();
        modelForExport = prodBuilt;
      }

      const slug =
        locationLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'terrain-carving';
      const prefix = activeOrderId ? `${activeOrderId.toLowerCase()}-` : '';
      const buffer = encodeBinaryStl(
        modelForExport.stlPositions,
        modelForExport.stlIndices,
        `TopoForge CNC STL | ${locationLabel} | ${settings.outputSizeMm}mm`
      );
      downloadBinaryStl(buffer, `${prefix}${slug}-${settings.outputSizeMm}mm.stl`);
    } finally {
      setExportingStl(false);
    }
  }, [
    appMode,
    shopUnlocked,
    solidModel,
    previewQuality,
    committedBounds,
    settings,
    elevationPref,
    tracks,
    materialMode,
    locationLabel,
    activeOrderId,
  ]);

  // Trigger STL export automatically after loading an order via "Export STL" in Shop drawer
  useEffect(() => {
    if (
      appMode === 'shop' &&
      pendingExportOrderId &&
      activeOrderId === pendingExportOrderId &&
      solidModel &&
      !fetchingDem &&
      !buildingMesh &&
      !exportingStl
    ) {
      setPendingExportOrderId(null);
      void handleDownloadStl();
    }
  }, [
    appMode,
    pendingExportOrderId,
    activeOrderId,
    solidModel,
    fetchingDem,
    buildingMesh,
    exportingStl,
    handleDownloadStl,
  ]);

  const handleSettingsChange = useCallback((patch: Partial<ModelSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleWoodSpeciesChange = useCallback((species: WoodSpeciesId) => {
    setWoodSpecies(species);
    setMaterialMode(species);
  }, []);

  const handleMaterialModeChange = useCallback((mode: PreviewMaterialMode) => {
    setMaterialMode(mode);
    if (mode !== 'topo' && mode !== 'neutral') {
      setWoodSpecies(mode);
    }
  }, []);

  const handleToggleLockSquare = useCallback(
    (locked: boolean) => {
      setSettings((prev) => ({ ...prev, lockSquare: locked }));
      if (locked) {
        const squared = makeBoundsSquare(liveBounds);
        setLiveBounds(squared);
        setCommittedBounds(squared);
        setPreviewQuality('fast');
      }
    },
    [liveBounds]
  );

  const handleSelectLocation = useCallback((nextBounds: GeoBounds, label: string) => {
    setLocationLabel(label);
    setActiveOrderId(null);
    setLiveBounds(nextBounds);
    setCommittedBounds(nextBounds);
    setPreviewQuality('fast');
    setFitRequestVersion((v) => v + 1);
  }, []);

  const frameTracks = useCallback((targetTracks: GpxTrack[], square: boolean) => {
    const merged = mergeBounds(targetTracks.map((t) => t.bounds));
    if (!merged) return;
    const framed = padBounds(merged, 0.2, square);
    setLiveBounds(framed);
    setCommittedBounds(framed);
    setPreviewQuality('fast');
    setFitRequestVersion((v) => v + 1);
    if (targetTracks.length === 1) {
      setLocationLabel(targetTracks[0].name);
    }
  }, []);

  const handleAutoFrameGpx = useCallback(
    (trackId?: string) => {
      const candidates = trackId
        ? tracks.filter((t) => t.id === trackId)
        : tracks.filter((t) => t.visible);
      frameTracks(candidates, settings.lockSquare);
    },
    [tracks, settings.lockSquare, frameTracks]
  );

  const handleUploadGpxFiles = useCallback(
    async (files: FileList | File[]) => {
      setGpxError(null);
      const fileArr = Array.from(files);
      const parsed: GpxTrack[] = [];
      const errors: string[] = [];

      for (let i = 0; i < fileArr.length; i++) {
        const file = fileArr[i];
        try {
          const text = await file.text();
          parsed.push(parseGpxText(text, file.name, tracks.length + i));
        } catch (err) {
          errors.push((err as Error).message);
        }
      }

      if (errors.length > 0) setGpxError(errors.join(' '));

      if (parsed.length > 0) {
        const nextTracks = [...tracks, ...parsed];
        setTracks(nextTracks);
        frameTracks(
          nextTracks.filter((t) => t.visible),
          settings.lockSquare
        );
      }
    },
    [tracks, settings.lockSquare, frameTracks]
  );

  const handleLoadSampleGpx = useCallback(() => {
    setGpxError(null);
    const sample = parseGpxText(SAMPLE_RUNDLE_GPX, 'mount-rundle-traverse.gpx', tracks.length);
    const nextTracks = [...tracks, sample];
    setTracks(nextTracks);
    frameTracks([sample], settings.lockSquare);
  }, [tracks, settings.lockSquare, frameTracks]);

  const handleToggleTrackVisibility = useCallback((id: string) => {
    setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t)));
  }, []);

  const handleRemoveTrack = useCallback((id: string) => {
    setTracks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleOpenOrderModal = useCallback(() => {
    const snap = snapshotCaptureRef.current?.();
    setPendingSnapshot(snap);
    setSubmittedOrder(null);
    setOrderModalOpen(true);
  }, []);

  const handleSubmitOrder = useCallback(
    (payload: {
      customerName: string;
      customerEmail: string;
      customerPhone: string;
      engravingText: string;
      notes: string;
    }) => {
      const order: CustomerOrder = {
        id: generateOrderId(),
        createdAt: new Date().toISOString(),
        status: 'new',
        customerName: payload.customerName,
        customerEmail: payload.customerEmail,
        customerPhone: payload.customerPhone || undefined,
        engravingText: payload.engravingText || undefined,
        notes: payload.notes || undefined,
        woodSpecies,
        locationLabel,
        bounds: { ...committedBounds },
        settings: { ...settings },
        tracks: tracks.filter((t) => t.visible),
        previewDataUrl: pendingSnapshot,
      };
      const updated = orderStore.saveOrder(order);
      setOrders(updated);
      setSubmittedOrder(order);
      // Automatically download the customer's .topoforge.json config (never an STL!)
      downloadOrderConfig(order);
    },
    [woodSpecies, locationLabel, committedBounds, settings, tracks, pendingSnapshot]
  );

  const handleLoadOrder = useCallback((order: CustomerOrder) => {
    setActiveOrderId(order.id);
    setLocationLabel(order.locationLabel);
    setWoodSpecies(order.woodSpecies);
    setMaterialMode(order.woodSpecies);
    setSettings({ ...order.settings });
    setTracks(order.tracks);
    setLiveBounds({ ...order.bounds });
    setCommittedBounds({ ...order.bounds });
    setPreviewQuality('full');
    setFitRequestVersion((v) => v + 1);
    setOrdersDrawerOpen(false);
  }, []);

  const handleImportOrder = useCallback(
    (order: CustomerOrder) => {
      const updated = orderStore.saveOrder(order);
      setOrders(updated);
      handleLoadOrder(order);
    },
    [handleLoadOrder]
  );

  const handleDownloadOrderStl = useCallback(
    (order: CustomerOrder) => {
      if (appMode !== 'shop') return;
      if (activeOrderId === order.id && solidModel && !fetchingDem && !buildingMesh) {
        void handleDownloadStl();
        return;
      }
      handleLoadOrder(order);
      setPendingExportOrderId(order.id);
    },
    [appMode, activeOrderId, solidModel, fetchingDem, buildingMesh, handleDownloadStl, handleLoadOrder]
  );

  const handleOrderStatusChange = useCallback((id: string, status: OrderStatus) => {
    setOrders(orderStore.updateOrderStatus(id, status));
  }, []);

  const handleDeleteOrder = useCallback(
    (id: string) => {
      setOrders(orderStore.deleteOrder(id));
      if (activeOrderId === id) setActiveOrderId(null);
    },
    [activeOrderId]
  );

  const handleCopyShareLink = useCallback(() => {
    const url = encodeDesignUrl(locationLabel, committedBounds, woodSpecies, settings);
    navigator.clipboard?.writeText(url).catch(() => {});
  }, [locationLabel, committedBounds, woodSpecies, settings]);

  const handleExitShop = useCallback(() => {
    sessionStorage.removeItem('topoforge_shop_unlocked');
    setShopUnlocked(false);
    setShopRequested(false);
    setOrdersDrawerOpen(false);
    if (materialMode === 'topo') setMaterialMode(woodSpecies);
    window.history.replaceState(null, '', window.location.pathname);
  }, [materialMode, woodSpecies]);

  const isLoading = fetchingDem || buildingMesh || exportingStl;
  const statusMsg = exportingStl
    ? 'Exporting 400×400 production STL…'
    : fetchingDem
      ? previewQuality === 'full'
        ? 'Fetching full-res elevation data…'
        : 'Fetching elevation data…'
      : previewQuality === 'full'
        ? 'Building full-res 3D preview…'
        : 'Updating 3D preview…';

  const shareUrl = encodeDesignUrl(locationLabel, committedBounds, woodSpecies, settings);

  return (
    <div className={`app-shell mobile-step-${mobileStep}`}>
      <HeaderBar
        appMode={appMode}
        viewMode={viewMode}
        stats={solidModel?.stats ?? null}
        lockSquare={settings.lockSquare}
        canAct={Boolean(solidModel && !isLoading)}
        orderCount={orders.length}
        onViewModeChange={setViewMode}
        onSelectLocation={handleSelectLocation}
        onOpenExamplePhoto={() => setExampleModalOpen(true)}
        onCopyShareLink={handleCopyShareLink}
        onOpenOrderModal={handleOpenOrderModal}
        onOpenOrdersDrawer={() => setOrdersDrawerOpen(true)}
        onDownloadStl={() => void handleDownloadStl()}
        onExitShop={handleExitShop}
      />

      {/* Mobile 3-Step Wizard Bar (shown <= 820px) */}
      <nav className="mobile-step-bar" aria-label="Customization steps">
        <button
          type="button"
          className={`mobile-step-btn ${mobileStep === 'map' ? 'active' : ''}`}
          onClick={() => setMobileStep('map')}
        >
          <MapIcon size={14} />
          <span>1. Map</span>
        </button>
        <button
          type="button"
          className={`mobile-step-btn ${mobileStep === 'customize' ? 'active' : ''}`}
          onClick={() => setMobileStep('customize')}
        >
          <SlidersHorizontal size={14} />
          <span>2. Customize</span>
        </button>
        <button
          type="button"
          className={`mobile-step-btn ${mobileStep === 'preview' ? 'active' : ''}`}
          onClick={() => setMobileStep('preview')}
        >
          <Box size={14} />
          <span>3. 3D View</span>
        </button>
      </nav>

      <main className="workspace-body">
        <ControlSidebar
          appMode={appMode}
          bounds={liveBounds}
          settings={settings}
          woodSpecies={woodSpecies}
          materialMode={materialMode}
          elevationPref={elevationPref}
          tracks={tracks}
          stats={solidModel?.stats ?? null}
          gpxError={gpxError}
          canAct={Boolean(solidModel && !isLoading)}
          activeOrderId={activeOrderId}
          onSettingsChange={handleSettingsChange}
          onWoodSpeciesChange={handleWoodSpeciesChange}
          onMaterialModeChange={handleMaterialModeChange}
          onElevationPrefChange={setElevationPref}
          onToggleLockSquare={handleToggleLockSquare}
          onAutoFrameGpx={handleAutoFrameGpx}
          onUploadGpxFiles={handleUploadGpxFiles}
          onLoadSampleGpx={handleLoadSampleGpx}
          onToggleTrackVisibility={handleToggleTrackVisibility}
          onRemoveTrack={handleRemoveTrack}
          onOpenOrderModal={handleOpenOrderModal}
          onDownloadStl={() => void handleDownloadStl()}
        />

        <div className="viewport-stage">
          <MapPane
            bounds={liveBounds}
            lockSquare={settings.lockSquare}
            basemap={basemap}
            tracks={tracks}
            fitRequestVersion={fitRequestVersion}
            visible={viewMode === 'split' || viewMode === 'map'}
            onBasemapChange={setBasemap}
            onBoundsLiveChange={setLiveBounds}
            onBoundsCommit={(committed) => {
              setLiveBounds(committed);
              setCommittedBounds(committed);
              setPreviewQuality('fast');
            }}
          />

          <Preview3DPane
            geometry={solidModel?.previewGeometry ?? null}
            stats={solidModel?.stats ?? null}
            materialMode={materialMode}
            appMode={appMode}
            maxReliefMm={settings.maxReliefMm}
            shadowboxFrame={settings.shadowboxFrame}
            previewQuality={previewQuality}
            loading={isLoading}
            statusMessage={statusMsg}
            error={demError}
            visible={viewMode === 'split' || viewMode === 'preview'}
            onMaterialModeChange={handleMaterialModeChange}
            onPreviewQualityChange={setPreviewQuality}
            onRegisterSnapshotCapture={handleRegisterSnapshotCapture}
          />
        </div>
      </main>

      <OrderModal
        open={orderModalOpen}
        locationLabel={locationLabel}
        woodSpecies={woodSpecies}
        settings={settings}
        tracks={tracks}
        stats={solidModel?.stats ?? null}
        previewDataUrl={pendingSnapshot}
        submittedOrder={submittedOrder}
        shareUrl={shareUrl}
        onClose={() => setOrderModalOpen(false)}
        onSubmitOrder={handleSubmitOrder}
      />

      <ExamplePhotoModal
        open={exampleModalOpen}
        onClose={() => setExampleModalOpen(false)}
      />

      <ShopAuthModal
        open={shopRequested && !shopUnlocked}
        onUnlocked={() => setShopUnlocked(true)}
        onCancel={() => {
          setShopRequested(false);
          window.history.replaceState(null, '', window.location.pathname);
        }}
      />

      {appMode === 'shop' && (
        <OrdersDrawer
          open={ordersDrawerOpen}
          orders={orders}
          activeOrderId={activeOrderId}
          onClose={() => setOrdersDrawerOpen(false)}
          onImportOrder={handleImportOrder}
          onLoadOrder={handleLoadOrder}
          onDownloadOrderStl={handleDownloadOrderStl}
          onStatusChange={handleOrderStatusChange}
          onDeleteOrder={handleDeleteOrder}
        />
      )}
    </div>
  );
}

export default App;
