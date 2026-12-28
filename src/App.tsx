import { useCallback, useEffect, useRef, useState } from 'react';
import { ControlSidebar } from './components/ControlSidebar';
import { HeaderBar } from './components/HeaderBar';
import { MapPane } from './components/MapPane';
import { OrderModal } from './components/OrderModal';
import { OrdersDrawer } from './components/OrdersDrawer';
import { Preview3DPane } from './components/Preview3DPane';
import { compositeElevationProvider } from './core/elevation/CompositeElevationProvider';
import { FAMOUS_PLACES, makeBoundsSquare, mergeBounds, padBounds } from './core/geo';
import { parseGpxText } from './core/gpx/parseGpx';
import { SAMPLE_RUNDLE_GPX } from './core/gpx/sampleGpx';
import { buildSolidTerrainModel, type SolidTerrainModel } from './core/mesh/buildSolidMesh';
import { downloadBinaryStl, encodeBinaryStl } from './core/mesh/exportStl';
import { processTerrain } from './core/mesh/terrainProcessor';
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
  ViewMode,
  WoodSpeciesId,
} from './core/types';

const INITIAL_SETTINGS: ModelSettings = {
  outputSizeMm: 135,
  baseThicknessMm: 6,
  maxReliefMm: 15.5,
  verticalExaggeration: 1.8,
  meshResolution: 250,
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

export function App() {
  const [appMode, setAppMode] = useState<AppMode>('customer');
  const [liveBounds, setLiveBounds] = useState<GeoBounds>(FAMOUS_PLACES[0].bounds);
  const [committedBounds, setCommittedBounds] = useState<GeoBounds>(FAMOUS_PLACES[0].bounds);
  const [locationLabel, setLocationLabel] = useState<string>(FAMOUS_PLACES[0].name);
  const [fitRequestVersion, setFitRequestVersion] = useState(0);

  const [settings, setSettings] = useState<ModelSettings>(INITIAL_SETTINGS);
  const [woodSpecies, setWoodSpecies] = useState<WoodSpeciesId>('walnut');
  const [materialMode, setMaterialMode] = useState<PreviewMaterialMode>('walnut');
  const [elevationPref, setElevationPref] = useState<ElevationSourcePreference>('auto');
  const [basemap, setBasemap] = useState<BasemapId>('esri-topo');
  const [viewMode, setViewMode] = useState<ViewMode>('split');

  const [tracks, setTracks] = useState<GpxTrack[]>([]);
  const [gpxError, setGpxError] = useState<string | null>(null);

  const [elevationGrid, setElevationGrid] = useState<ElevationGrid | null>(null);
  const [solidModel, setSolidModel] = useState<SolidTerrainModel | null>(null);
  const [fetchingDem, setFetchingDem] = useState(false);
  const [buildingMesh, setBuildingMesh] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);

  // Orders state
  const [orders, setOrders] = useState<CustomerOrder[]>(() => orderStore.listOrders());
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(false);
  const [pendingSnapshot, setPendingSnapshot] = useState<string | undefined>(undefined);
  const [submittedOrder, setSubmittedOrder] = useState<CustomerOrder | null>(null);
  const [pendingExportOrderId, setPendingExportOrderId] = useState<string | null>(null);

  const prevGeoRef = useRef<SolidTerrainModel['previewGeometry'] | null>(null);
  const snapshotCaptureRef = useRef<(() => string | undefined) | null>(null);

  const handleRegisterSnapshotCapture = useCallback((fn: (() => string | undefined) | null) => {
    snapshotCaptureRef.current = fn;
  }, []);

  // 1. Fetch real elevation data (Auto: Canada 1m NRCan HRDEM / US 1m USGS 3DEP + 30m fallback)
  useEffect(() => {
    const controller = new AbortController();
    setFetchingDem(true);
    setDemError(null);

    const timer = window.setTimeout(async () => {
      try {
        const grid = await compositeElevationProvider.fetchElevationGrid(
          committedBounds,
          settings.meshResolution,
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
    }, 140);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [committedBounds, settings.meshResolution, elevationPref]);

  // 2. Rebuild watertight CNC solid mesh & 3D preview
  useEffect(() => {
    if (!elevationGrid) return;
    setBuildingMesh(true);

    const timer = window.setTimeout(() => {
      try {
        const processed = processTerrain(elevationGrid, tracks, settings);
        const built = buildSolidTerrainModel(processed, tracks, materialMode);

        // If current verticalExaggeration exceeds the terrain's exact max possible, clamp it cleanly
        if (settings.verticalExaggeration > processed.maxPossibleExaggeration + 0.001) {
          setSettings((prev) => ({
            ...prev,
            verticalExaggeration: processed.maxPossibleExaggeration,
          }));
        }

        if (prevGeoRef.current) {
          prevGeoRef.current.dispose();
        }
        prevGeoRef.current = built.previewGeometry;
        setSolidModel(built);
      } finally {
        setBuildingMesh(false);
      }
    }, 35);

    return () => window.clearTimeout(timer);
  }, [elevationGrid, tracks, settings, materialMode]);

  useEffect(() => {
    return () => {
      prevGeoRef.current?.dispose();
    };
  }, []);

  const triggerStlDownload = useCallback(
    (model: SolidTerrainModel, label: string, orderId?: string | null) => {
      const slug =
        label
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'terrain-carving';
      const prefix = orderId ? `${orderId.toLowerCase()}-` : '';
      const buffer = encodeBinaryStl(
        model.stlPositions,
        model.stlIndices,
        `TopoForge CNC STL | ${label} | ${settings.outputSizeMm}mm`
      );
      downloadBinaryStl(buffer, `${prefix}${slug}-${settings.outputSizeMm}mm.stl`);
    },
    [settings.outputSizeMm]
  );

  // If Shop Mode clicked "Load & Export STL" on an order, export automatically once rebuilt
  useEffect(() => {
    if (
      pendingExportOrderId &&
      activeOrderId === pendingExportOrderId &&
      solidModel &&
      !fetchingDem &&
      !buildingMesh
    ) {
      triggerStlDownload(solidModel, locationLabel, activeOrderId);
      setPendingExportOrderId(null);
    }
  }, [
    pendingExportOrderId,
    activeOrderId,
    solidModel,
    fetchingDem,
    buildingMesh,
    locationLabel,
    triggerStlDownload,
  ]);

  const handleAppModeChange = useCallback(
    (mode: AppMode) => {
      setAppMode(mode);
      if (mode === 'customer') {
        if (materialMode === 'topo') setMaterialMode(woodSpecies);
        setSettings((prev) => ({
          ...prev,
          outputSizeMm: 135,
          maxReliefMm: 15.5,
          lockSquare: true,
        }));
        const squared = makeBoundsSquare(liveBounds);
        setLiveBounds(squared);
        setCommittedBounds(squared);
        setOrdersDrawerOpen(false);
      }
    },
    [materialMode, woodSpecies, liveBounds]
  );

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
      }
    },
    [liveBounds]
  );

  const handleSelectLocation = useCallback((nextBounds: GeoBounds, label: string) => {
    setLocationLabel(label);
    setActiveOrderId(null);
    setLiveBounds(nextBounds);
    setCommittedBounds(nextBounds);
    setFitRequestVersion((v) => v + 1);
  }, []);

  const frameTracks = useCallback((targetTracks: GpxTrack[], square: boolean) => {
    const merged = mergeBounds(targetTracks.map((t) => t.bounds));
    if (!merged) return;
    const framed = padBounds(merged, 0.2, square);
    setLiveBounds(framed);
    setCommittedBounds(framed);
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
    setFitRequestVersion((v) => v + 1);
    setOrdersDrawerOpen(false);
  }, []);

  const handleDownloadOrderStl = useCallback(
    (order: CustomerOrder) => {
      if (activeOrderId === order.id && solidModel && !fetchingDem && !buildingMesh) {
        triggerStlDownload(solidModel, order.locationLabel, order.id);
        return;
      }
      handleLoadOrder(order);
      setPendingExportOrderId(order.id);
    },
    [activeOrderId, solidModel, fetchingDem, buildingMesh, triggerStlDownload, handleLoadOrder]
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

  const handleDownloadStl = useCallback(() => {
    if (!solidModel) return;
    triggerStlDownload(solidModel, locationLabel, activeOrderId);
  }, [solidModel, locationLabel, activeOrderId, triggerStlDownload]);

  const isLoading = fetchingDem || buildingMesh;
  const statusMsg = fetchingDem ? 'Fetching elevation tiles…' : 'Carving 3D wood preview…';

  return (
    <div className="app-shell">
      <HeaderBar
        appMode={appMode}
        viewMode={viewMode}
        stats={solidModel?.stats ?? null}
        lockSquare={settings.lockSquare}
        canAct={Boolean(solidModel && !isLoading)}
        orderCount={orders.length}
        onAppModeChange={handleAppModeChange}
        onViewModeChange={setViewMode}
        onSelectLocation={handleSelectLocation}
        onOpenOrderModal={handleOpenOrderModal}
        onOpenOrdersDrawer={() => setOrdersDrawerOpen(true)}
        onDownloadStl={handleDownloadStl}
      />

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
          onDownloadStl={handleDownloadStl}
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
            }}
          />

          <Preview3DPane
            geometry={solidModel?.previewGeometry ?? null}
            stats={solidModel?.stats ?? null}
            materialMode={materialMode}
            appMode={appMode}
            maxReliefMm={settings.maxReliefMm}
            shadowboxFrame={settings.shadowboxFrame}
            loading={isLoading}
            statusMessage={statusMsg}
            error={demError}
            visible={viewMode === 'split' || viewMode === 'preview'}
            onMaterialModeChange={handleMaterialModeChange}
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
        onClose={() => setOrderModalOpen(false)}
        onSubmitOrder={handleSubmitOrder}
      />

      <OrdersDrawer
        open={ordersDrawerOpen}
        orders={orders}
        activeOrderId={activeOrderId}
        onClose={() => setOrdersDrawerOpen(false)}
        onLoadOrder={handleLoadOrder}
        onDownloadOrderStl={handleDownloadOrderStl}
        onStatusChange={handleOrderStatusChange}
        onDeleteOrder={handleDeleteOrder}
      />
    </div>
  );
}

export default App;
