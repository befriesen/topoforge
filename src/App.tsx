import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, CheckCircle2, Map as MapIcon, SlidersHorizontal, X } from 'lucide-react';
import { ControlSidebar, type MarkerDraftPreset } from './components/ControlSidebar';
import { DetailedModelView } from './components/DetailedModelView';
import { ExamplePhotoModal } from './components/ExamplePhotoModal';
import { GuidedSidebar } from './components/GuidedSidebar';
import { HeaderBar } from './components/HeaderBar';
import { LandingPage } from './components/LandingPage';
import { MapPane } from './components/MapPane';
import { OrderModal } from './components/OrderModal';
import { OrdersDrawer } from './components/OrdersDrawer';
import { Preview3DPane } from './components/Preview3DPane';
import { ShopAuthModal } from './components/ShopAuthModal';
import {
  adminCheckSession,
  adminDeleteOrder,
  adminImportOrder,
  adminListOrders,
  adminLogout,
  adminResetDefaults,
  adminSaveDefaults,
  adminUpdateOrder,
  fetchEtsyConfig,
  fetchFeatureDefaults,
  fetchPublicOrderStatus,
  fetchStoreConfig,
  submitDirectCheckout,
  submitEtsyDesign,
} from './core/api/client';
import {
  clearStaticDefaults,
  computePrintDimsMm,
  FACTORY_MODEL_SETTINGS,
  getEffectiveDefaults,
  getStockDimsMm,
  loadStaticDefaults,
  saveStaticDefaultsPatch,
  type SavedFeatureDefaults,
} from './core/defaults';
import { compositeElevationProvider } from './core/elevation/CompositeElevationProvider';
import {
  boundsDimensionsMeters,
  FAMOUS_PLACES,
  fitBoundsToAspect,
  mergeBounds,
  padBounds,
} from './core/geo';
import { getCircumscribedBounds, resampleRotatedGrid } from './core/geoRotation';
import { parseGpxText } from './core/gpx/parseGpx';
import { SAMPLE_RUNDLE_GPX } from './core/gpx/sampleGpx';
import type { SolidTerrainModel } from './core/mesh/buildSolidMesh';
import { buildTerrainInWorker } from './core/mesh/meshWorkerClient';
import { buildVectorLabelData } from './core/mesh/labelVector';
import {
  decodeDesignFromHash,
  downloadOrderConfig,
  encodeDesignUrl,
} from './core/orders/orderConfig';
import { generateOrderId, orderStore } from './core/orders/orderStore';
import {
  IS_ADMIN_SITE,
  IS_DIRECT_SITE,
  IS_ETSY_SITE,
  IS_STATIC_SITE,
} from './core/siteMode';
import type {
  AppMode,
  BasemapId,
  CustomerOrder,
  DemHealStroke,
  ElevationGrid,
  ElevationSourcePreference,
  GeoBounds,
  GpxTrack,
  MapMarker,
  ModelSettings,
  OrderStatus,
  PreviewMaterialMode,
  PreviewQuality,
  StoreConfig,
  ViewMode,
  WoodSpeciesId,
} from './core/types';

const FAST_PREVIEW_SAMPLES = 120;
const FULL_PREVIEW_SAMPLES = 350;

type MobileStep = 'map' | 'customize' | 'preview';

function boundsKey(b: GeoBounds): string {
  return `${b.north.toFixed(6)},${b.south.toFixed(6)},${b.east.toFixed(6)},${b.west.toFixed(6)}`;
}

export function App() {
  // Initial defaults: static builds read synchronously from localStorage; hosted builds start
  // with factory defaults and hydrate saved admin overrides from GET /api/defaults.
  const [initialBundle] = useState(() => {
    const saved = IS_STATIC_SITE ? loadStaticDefaults() : {};
    const eff = getEffectiveDefaults(saved);
    const stock = getStockDimsMm(eff.settings);
    const startBounds =
      eff.settings.lockSquare && stock.widthMm !== stock.depthMm
        ? fitBoundsToAspect(FAMOUS_PLACES[0].bounds, stock.widthMm / stock.depthMm)
        : FAMOUS_PLACES[0].bounds;
    return { saved, eff, startBounds };
  });

  // Admin authentication state:
  // - On ADMIN build: verified via server HttpOnly session cookie (/api/admin/me)
  // - On STATIC build (GitHub Pages): unlocked via #shop hash + passcode
  // - On ETSY & DIRECT builds: NEVER enters shop/admin mode under any circumstances!
  const [adminAuthenticated, setAdminAuthenticated] = useState<boolean>(() =>
    IS_STATIC_SITE ? sessionStorage.getItem('topoforge_shop_unlocked') === '1' : false
  );
  const [adminChecking, setAdminChecking] = useState<boolean>(IS_ADMIN_SITE);
  const [staticShopRequested, setStaticShopRequested] = useState<boolean>(
    () => IS_STATIC_SITE && window.location.hash === '#shop'
  );

  const appMode: AppMode = IS_ADMIN_SITE
    ? adminAuthenticated
      ? 'shop'
      : 'customer'
    : IS_STATIC_SITE && staticShopRequested && adminAuthenticated
      ? 'shop'
      : 'customer';

  const [savedDefaults, setSavedDefaults] = useState<SavedFeatureDefaults>(initialBundle.saved);
  const [savingDefaultKey, setSavingDefaultKey] = useState<string | null>(null);
  const [recentlySavedKey, setRecentlySavedKey] = useState<string | null>(null);
  const [defaultsError, setDefaultsError] = useState<string | null>(null);

  const [liveBounds, setLiveBounds] = useState<GeoBounds>(initialBundle.startBounds);
  const [committedBounds, setCommittedBounds] = useState<GeoBounds>(initialBundle.startBounds);
  const [locationLabel, setLocationLabel] = useState<string>(FAMOUS_PLACES[0].name);
  const [fitRequestVersion, setFitRequestVersion] = useState(0);

  const [settings, setSettings] = useState<ModelSettings>(initialBundle.eff.settings);
  const [woodSpecies, setWoodSpecies] = useState<WoodSpeciesId>(initialBundle.eff.woodSpecies);
  const [materialMode, setMaterialMode] = useState<PreviewMaterialMode>(
    initialBundle.eff.materialMode
  );
  const [previewQuality, setPreviewQuality] = useState<PreviewQuality>('fast');
  const [elevationPref, setElevationPref] = useState<ElevationSourcePreference>(
    initialBundle.eff.elevationPref
  );
  const [basemap, setBasemap] = useState<BasemapId>(initialBundle.eff.basemap);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [mobileStep, setMobileStep] = useState<MobileStep>('map');

  // Landing page & 5-step guided creation mode (shown on shop, design, and static customer builds; never in admin)
  const [showLanding, setShowLanding] = useState<boolean>(() => {
    if (IS_ADMIN_SITE) return false;
    const h = window.location.hash;
    if (h === '#shop' || h.startsWith('#design=')) return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('order') && (params.get('paid') === '1' || params.get('canceled') === '1')) {
      return false;
    }
    return true;
  });
  const [guidedMode, setGuidedMode] = useState<boolean>(false);
  const [guidedStep, setGuidedStep] = useState<number>(0);

  const [tracks, setTracks] = useState<GpxTrack[]>([]);
  const [pendingGpxTracks, setPendingGpxTracks] = useState<GpxTrack[] | null>(null);
  const [gpxError, setGpxError] = useState<string | null>(null);

  const [markers, setMarkers] = useState<MapMarker[]>([]);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [placingMarker, setPlacingMarker] = useState(false);
  const [markerPreset, setMarkerPreset] = useState<MarkerDraftPreset>({
    style: 'socket',
    shape: 'star',
    diameterMm: 3.0,
    depthMm: 1.5,
  });

  const [paddedGrid, setPaddedGrid] = useState<{
    grid: ElevationGrid;
    forBounds: GeoBounds;
    forBoundsKey: string;
    sampleRes: number;
  } | null>(null);
  const [healStrokes, setHealStrokes] = useState<DemHealStroke[]>([]);
  const [solidModel, setSolidModel] = useState<SolidTerrainModel | null>(null);
  const [solidModelMeta, setSolidModelMeta] = useState<{
    boundsKey: string;
    orderId: string | null;
    quality: PreviewQuality;
  } | null>(null);
  const [fetchingDem, setFetchingDem] = useState(false);
  const [buildingMesh, setBuildingMesh] = useState(false);
  const [exportingStl, setExportingStl] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);

  // Direct storefront config & Stripe return banner
  const [storeConfig, setStoreConfig] = useState<StoreConfig | null>(null);
  const [etsyListingUrl, setEtsyListingUrl] = useState<string>('');
  const [showEtsyGuide, setShowEtsyGuide] = useState<boolean>(IS_ETSY_SITE);
  const [returnBanner, setReturnBanner] = useState<{
    orderId: string;
    paid: boolean;
    locationLabel?: string;
  } | null>(null);

  // Modals & Orders
  const [orders, setOrders] = useState<CustomerOrder[]>(() =>
    IS_STATIC_SITE ? orderStore.listOrders() : []
  );
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [detailedViewOpen, setDetailedViewOpen] = useState(false);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [exampleModalOpen, setExampleModalOpen] = useState(false);
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(false);
  const [pendingSnapshot, setPendingSnapshot] = useState<string | undefined>(undefined);
  const [submittedOrder, setSubmittedOrder] = useState<CustomerOrder | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingExportOrderId, setPendingExportOrderId] = useState<string | null>(null);

  const prevGeoRef = useRef<SolidTerrainModel['previewGeometry'] | null>(null);
  const snapshotCaptureRef = useRef<(() => string | undefined) | null>(null);
  const detailedSnapshotRef = useRef<(() => string | undefined) | null>(null);
  /** Defaults to 1.5x (or max possible if 1.5x exceeds maxReliefMm) unless a saved default exaggeration exists */
  const autoApplyExagRef = useRef<boolean>(!initialBundle.eff.hasSavedVerticalExaggeration);
  /** Tracks keys edited by the user, shared link, or loaded order so async default hydration never overwrites them */
  const userDirtyKeysRef = useRef<Set<string>>(new Set());
  const recentlySavedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (recentlySavedTimerRef.current !== null) {
        window.clearTimeout(recentlySavedTimerRef.current);
      }
    };
  }, []);

  // Hydrate saved admin defaults on hosted builds (design, shop, and admin)
  useEffect(() => {
    if (IS_STATIC_SITE) return;
    let cancelled = false;
    fetchFeatureDefaults()
      .then((res) => {
        if (cancelled) return;
        const incoming = res.defaults || {};
        setSavedDefaults(incoming);
        const eff = getEffectiveDefaults(incoming);
        const dirty = userDirtyKeysRef.current;

        if (!dirty.has('woodSpecies') && incoming.woodSpecies !== undefined) {
          setWoodSpecies(eff.woodSpecies);
        }
        if (
          !dirty.has('materialMode') &&
          (incoming.neutralPreview !== undefined || incoming.woodSpecies !== undefined)
        ) {
          const targetNeutral =
            dirty.has('neutralPreview') ? undefined : eff.neutralPreview;
          if (targetNeutral !== undefined) {
            setMaterialMode(targetNeutral ? 'neutral' : eff.woodSpecies);
          }
        }
        if (!dirty.has('elevationPref') && incoming.elevationPref !== undefined) {
          setElevationPref(eff.elevationPref);
        }
        if (!dirty.has('basemap') && incoming.basemap !== undefined) {
          setBasemap(eff.basemap);
        }

        if (incoming.verticalExaggeration !== undefined && !dirty.has('verticalExaggeration')) {
          autoApplyExagRef.current = false;
        }

        const settingsPatch: Partial<ModelSettings> = {};
        const hasPresetOverride =
          incoming.stockSizePresets !== undefined && incoming.stockSizePresets.length > 0;
        if (!dirty.has('outputSizeMm') && (incoming.outputSizeMm !== undefined || hasPresetOverride)) {
          settingsPatch.outputSizeMm = eff.settings.outputSizeMm;
          if (!dirty.has('outputDepthMm')) {
            settingsPatch.outputDepthMm = eff.settings.outputDepthMm;
          }
        }
        if (!dirty.has('outputDepthMm') && (incoming.outputDepthMm !== undefined || hasPresetOverride)) {
          settingsPatch.outputDepthMm = eff.settings.outputDepthMm;
        }
        const scalarKeys: Array<keyof SavedFeatureDefaults & keyof ModelSettings> = [
          'baseThicknessMm',
          'maxReliefMm',
          'verticalExaggeration',
          'meshResolution',
          'smoothingPasses',
          'autoDespike',
          'lockSquare',
          'rotationDeg',
          'gpxWidthMm',
          'gpxDepthMm',
          'gpxSmoothing',
          'gpxGrooveEnabled',
          'gpxGrooveWidthMm',
          'gpxGrooveDepthMm',
          'gpxGrooveLipMm',
          'labelEnabled',
          'labelText',
          'labelFont',
          'labelFontSizeMm',
          'labelPlateHeightMm',
          'labelEngraveDepthMm',
          'shadowboxFrame',
          'flattenWater',
          'waterLevelM',
          'waterDropMm',
        ];
        for (const k of scalarKeys) {
          if (!dirty.has(k) && incoming[k] !== undefined) {
            (settingsPatch as Record<string, unknown>)[k] = eff.settings[k];
          }
        }

        if (Object.keys(settingsPatch).length > 0) {
          setSettings((prev) => ({ ...prev, ...settingsPatch }));
        }

        if (
          !dirty.has('bounds') &&
          !dirty.has('lockSquare') &&
          (incoming.outputSizeMm !== undefined ||
            incoming.outputDepthMm !== undefined ||
            hasPresetOverride ||
            incoming.lockSquare !== undefined)
        ) {
          const effStock = getStockDimsMm(eff.settings);
          if (eff.settings.lockSquare && effStock.widthMm !== effStock.depthMm) {
            const fitted = fitBoundsToAspect(
              FAMOUS_PLACES[0].bounds,
              effStock.widthMm / effStock.depthMm
            );
            setLiveBounds(fitted);
            setCommittedBounds(fitted);
          }
        }
      })
      .catch(() => {
        // Ignore offline/network errors; fall back to factory defaults
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshAdminOrders = useCallback(async () => {
    if (!IS_ADMIN_SITE) return;
    setLoadingOrders(true);
    try {
      const res = await adminListOrders();
      setOrders(res.orders);
    } catch {
      // ignore if session expired
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  // Check server admin session on Admin build
  useEffect(() => {
    if (!IS_ADMIN_SITE) return;
    setAdminChecking(true);
    adminCheckSession()
      .then((res) => {
        setAdminAuthenticated(res.authenticated);
        if (res.authenticated) {
          void refreshAdminOrders();
        }
      })
      .catch(() => setAdminAuthenticated(false))
      .finally(() => setAdminChecking(false));
  }, [refreshAdminOrders]);

  // Fetch optional Etsy listing return link on Etsy build
  useEffect(() => {
    if (!IS_ETSY_SITE) return;
    fetchEtsyConfig()
      .then((cfg) => {
        if (cfg.etsyListingUrl) setEtsyListingUrl(cfg.etsyListingUrl);
      })
      .catch(() => {});
  }, []);

  // Fetch fixed price & shipping note on Direct Storefront build (NEVER called on Etsy build!)
  useEffect(() => {
    if (!IS_DIRECT_SITE) return;
    fetchStoreConfig()
      .then((cfg) => setStoreConfig(cfg))
      .catch(() => {});

    // Check Stripe Checkout return query params (?order=ORD-...&paid=1 or &canceled=1)
    const params = new URLSearchParams(window.location.search);
    const returnedOrder = params.get('order');
    const isPaid = params.get('paid') === '1';
    const isCanceled = params.get('canceled') === '1';
    if (returnedOrder && (isPaid || isCanceled)) {
      fetchPublicOrderStatus(returnedOrder)
        .then((info) => {
          setReturnBanner({
            orderId: info.id,
            paid: isPaid || info.status === 'paid',
            locationLabel: info.locationLabel,
          });
        })
        .catch(() => {
          setReturnBanner({ orderId: returnedOrder, paid: isPaid });
        });
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  // Listen to URL hash for #design=... share links (and #shop on static builds only)
  useEffect(() => {
    const applyHash = () => {
      const h = window.location.hash;
      if (IS_STATIC_SITE && h === '#shop') {
        setShowLanding(false);
        setStaticShopRequested(true);
        return;
      }
      if (IS_STATIC_SITE) {
        setStaticShopRequested(false);
      }
      const shared = decodeDesignFromHash(h);
      if (shared) {
        setShowLanding(false);
        autoApplyExagRef.current = false;
        const dirty = userDirtyKeysRef.current;
        dirty.add('bounds');
        dirty.add('woodSpecies');
        dirty.add('materialMode');
        dirty.add('neutralPreview');
        dirty.add('shadowboxFrame');
        dirty.add('verticalExaggeration');
        dirty.add('gpxWidthMm');
        dirty.add('gpxDepthMm');
        if (shared.gsm !== undefined) dirty.add('gpxSmoothing');
        if (shared.gg !== undefined) dirty.add('gpxGrooveEnabled');
        if (shared.ggw !== undefined) dirty.add('gpxGrooveWidthMm');
        if (shared.ggd !== undefined) dirty.add('gpxGrooveDepthMm');
        if (shared.ggl !== undefined) dirty.add('gpxGrooveLipMm');
        if (shared.rot !== undefined) dirty.add('rotationDeg');
        if (shared.sw !== undefined) dirty.add('outputSizeMm');
        if (shared.sd !== undefined) dirty.add('outputDepthMm');
        if (shared.le !== undefined) dirty.add('labelEnabled');
        if (shared.lt !== undefined) dirty.add('labelText');
        if (shared.lf !== undefined) dirty.add('labelFont');
        if (shared.ls !== undefined) dirty.add('labelFontSizeMm');
        if (shared.lh !== undefined) dirty.add('labelPlateHeightMm');
        if (shared.ld !== undefined) dirty.add('labelEngraveDepthMm');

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
          ...(shared.gsm !== undefined ? { gpxSmoothing: shared.gsm } : {}),
          ...(shared.gg !== undefined ? { gpxGrooveEnabled: shared.gg } : {}),
          ...(shared.ggw !== undefined ? { gpxGrooveWidthMm: shared.ggw } : {}),
          ...(shared.ggd !== undefined ? { gpxGrooveDepthMm: shared.ggd } : {}),
          ...(shared.ggl !== undefined ? { gpxGrooveLipMm: shared.ggl } : {}),
          ...(shared.rot !== undefined ? { rotationDeg: shared.rot } : {}),
          ...(shared.sw !== undefined
            ? { outputSizeMm: shared.sw, outputDepthMm: shared.sd ?? shared.sw }
            : shared.sd !== undefined
              ? { outputDepthMm: shared.sd }
              : {}),
          ...(shared.le !== undefined ? { labelEnabled: shared.le } : {}),
          ...(shared.lt !== undefined ? { labelText: shared.lt } : {}),
          ...(shared.lf !== undefined ? { labelFont: shared.lf } : {}),
          ...(shared.ls !== undefined ? { labelFontSizeMm: shared.ls } : {}),
          ...(shared.lh !== undefined ? { labelPlateHeightMm: shared.lh } : {}),
          ...(shared.ld !== undefined ? { labelEngraveDepthMm: shared.ld } : {}),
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

  const handleRegisterDetailedSnapshotCapture = useCallback(
    (fn: (() => string | undefined) | null) => {
      detailedSnapshotRef.current = fn;
    },
    []
  );

  const activeSampleRes =
    previewQuality === 'fast'
      ? FAST_PREVIEW_SAMPLES
      : appMode === 'shop'
        ? settings.meshResolution
        : FULL_PREVIEW_SAMPLES;

  // 1. Two-stage elevation fetch:
  //    - Fast preview: always uses cached global AWS Terrarium tiles (~30m) for instant framing & rotation
  //    - Detailed model: fetches 1m LiDAR (NRCan HRDEM / USGS 3DEP) on demand when user clicks "Generate detailed model"
  const effectiveElevationPref: ElevationSourcePreference =
    previewQuality === 'fast' ? 'terrarium' : elevationPref;

  const committedBoundsKey = boundsKey(committedBounds);
  const landingActive = showLanding && appMode === 'customer' && !IS_ADMIN_SITE && !staticShopRequested;

  useEffect(() => {
    if (landingActive) return;
    const controller = new AbortController();
    setFetchingDem(true);
    setDemError(null);

    const debounceMs = previewQuality === 'fast' ? 40 : 80;
    const timer = window.setTimeout(async () => {
      try {
        const circumscribed = getCircumscribedBounds(committedBounds);
        const paddedSamples = Math.min(540, Math.ceil(activeSampleRes * 1.42));
        const grid = await compositeElevationProvider.fetchElevationGrid(
          circumscribed,
          paddedSamples,
          controller.signal,
          effectiveElevationPref,
          0
        );
        if (!controller.signal.aborted) {
          setPaddedGrid({
            grid,
            forBounds: committedBounds,
            forBoundsKey: boundsKey(committedBounds),
            sampleRes: activeSampleRes,
          });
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
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [committedBounds, activeSampleRes, effectiveElevationPref, previewQuality, landingActive]);

  // Instant in-memory rotation resampling (< 4ms) so terrain & GPX rotate together in real time.
  // Returns null while paddedGrid is stale for a newly selected/loaded region so we never
  // rebuild or clamp verticalExaggeration against the previous location's elevation range.
  const elevationGrid = useMemo(() => {
    if (!paddedGrid || paddedGrid.forBoundsKey !== committedBoundsKey) return null;
    return resampleRotatedGrid(
      paddedGrid.grid,
      paddedGrid.forBounds,
      settings.rotationDeg,
      paddedGrid.sampleRes
    );
  }, [paddedGrid, committedBoundsKey, settings.rotationDeg]);

  // 2. Rebuild watertight CNC solid mesh & 3D preview off-thread in Web Worker
  useEffect(() => {
    if (!elevationGrid) return;
    let cancelled = false;
    setBuildingMesh(true);

    const timer = window.setTimeout(async () => {
      try {
        const stockDims = getStockDimsMm(settings);
        const { printWidthMm } = computePrintDimsMm(
          elevationGrid.widthMeters,
          elevationGrid.heightMeters,
          stockDims.widthMm,
          stockDims.depthMm
        );
        const labelData = settings.labelEnabled
          ? await buildVectorLabelData({
              text: settings.labelText,
              font: settings.labelFont,
              fontSizeMm: settings.labelFontSizeMm,
              printWidthMm,
              highRes: previewQuality === 'full',
            })
          : null;
        if (cancelled) return;

        const built = await buildTerrainInWorker(
          elevationGrid,
          tracks,
          settings,
          materialMode,
          appMode === 'shop',
          labelData,
          healStrokes,
          markers
        );
        if (cancelled) {
          built.previewGeometry.dispose();
          return;
        }

        if (autoApplyExagRef.current) {
          autoApplyExagRef.current = false;
          if (Math.abs(settings.verticalExaggeration - built.stats.recommendedExaggeration) > 0.005) {
            setSettings((prev) => ({
              ...prev,
              verticalExaggeration: built.stats.recommendedExaggeration,
            }));
          }
        } else if (settings.verticalExaggeration > built.stats.maxPossibleExaggeration + 0.001) {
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
        setSolidModelMeta({
          boundsKey: committedBoundsKey,
          orderId: activeOrderId,
          quality: previewQuality,
        });
      } catch (err) {
        if (!cancelled) {
          setDemError((err as Error).message || 'Failed to build 3D terrain');
        }
      } finally {
        if (!cancelled) setBuildingMesh(false);
      }
    }, 16);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    elevationGrid,
    tracks,
    settings,
    materialMode,
    appMode,
    previewQuality,
    healStrokes,
    markers,
    committedBoundsKey,
    activeOrderId,
  ]);

  useEffect(() => {
    return () => {
      prevGeoRef.current?.dispose();
    };
  }, []);

  /**
   * Private Admin-only production STL exporter.
   * Strictly dead-code-eliminated from Etsy and Direct builds via compile-time IS_ADMIN_SITE / IS_STATIC_SITE guard.
   */
  const handleDownloadStl = useCallback(async () => {
    if ((!IS_ADMIN_SITE && !IS_STATIC_SITE) || appMode !== 'shop' || !adminAuthenticated) return;
    setExportingStl(true);
    try {
      const { downloadBinaryStl, encodeBinaryStl } = await import('./core/mesh/exportStl');
      const stockDims = getStockDimsMm(settings);
      const stockLabel =
        stockDims.widthMm === stockDims.depthMm
          ? `${stockDims.widthMm}mm`
          : `${stockDims.widthMm}x${stockDims.depthMm}mm`;

      let modelForExport = solidModel;
      if (
        !modelForExport ||
        modelForExport.stlIndices.length === 0 ||
        previewQuality === 'fast'
      ) {
        const prodGrid = await compositeElevationProvider.fetchElevationGrid(
          committedBounds,
          settings.meshResolution,
          undefined,
          elevationPref,
          settings.rotationDeg
        );
        const boundDims = boundsDimensionsMeters(committedBounds);
        const { printWidthMm } = computePrintDimsMm(
          boundDims.widthMeters,
          boundDims.heightMeters,
          stockDims.widthMm,
          stockDims.depthMm
        );
        const prodLabelData = settings.labelEnabled
          ? await buildVectorLabelData({
              text: settings.labelText,
              font: settings.labelFont,
              fontSizeMm: settings.labelFontSizeMm,
              printWidthMm,
              highRes: true,
            })
          : null;
        const prodBuilt = await buildTerrainInWorker(
          prodGrid,
          tracks,
          settings,
          materialMode,
          true,
          prodLabelData,
          healStrokes,
          markers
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
        `Topo by Friesen Gear CNC STL | ${locationLabel} | ${stockLabel}`
      );
      downloadBinaryStl(buffer, `${prefix}${slug}-${stockLabel}.stl`);
    } finally {
      setExportingStl(false);
    }
  }, [
    appMode,
    adminAuthenticated,
    solidModel,
    previewQuality,
    committedBounds,
    settings,
    elevationPref,
    tracks,
    materialMode,
    locationLabel,
    activeOrderId,
    healStrokes,
    markers,
  ]);

  useEffect(() => {
    if (
      appMode === 'shop' &&
      pendingExportOrderId &&
      activeOrderId === pendingExportOrderId &&
      solidModel &&
      solidModelMeta &&
      solidModelMeta.orderId === pendingExportOrderId &&
      solidModelMeta.boundsKey === committedBoundsKey &&
      solidModelMeta.quality === 'full' &&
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
    solidModelMeta,
    committedBoundsKey,
    fetchingDem,
    buildingMesh,
    exportingStl,
    handleDownloadStl,
  ]);

  const handleSettingsChange = useCallback(
    (patch: Partial<ModelSettings>) => {
      for (const k of Object.keys(patch)) {
        userDirtyKeysRef.current.add(k);
      }
      if (patch.verticalExaggeration !== undefined) {
        autoApplyExagRef.current = false;
      }
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (patch.labelEnabled && !next.labelText.trim() && locationLabel) {
          next.labelText = locationLabel.slice(0, 36);
        }
        return next;
      });
    },
    [locationLabel]
  );

  const handleStockSizeChange = useCallback(
    (widthMm: number, depthMm: number) => {
      userDirtyKeysRef.current.add('outputSizeMm');
      userDirtyKeysRef.current.add('outputDepthMm');
      setSettings((prev) => ({
        ...prev,
        outputSizeMm: widthMm,
        outputDepthMm: depthMm,
      }));
      if (settings.lockSquare && depthMm > 0) {
        userDirtyKeysRef.current.add('bounds');
        const fitted = fitBoundsToAspect(liveBounds, widthMm / depthMm);
        setLiveBounds(fitted);
        setCommittedBounds(fitted);
        if (!detailedViewOpen) {
          setPreviewQuality('fast');
        }
      }
    },
    [settings.lockSquare, liveBounds, detailedViewOpen]
  );

  const handleSaveDefault = useCallback(
    async (featureKey: string, patch: SavedFeatureDefaults) => {
      if ((!IS_ADMIN_SITE && !IS_STATIC_SITE) || appMode !== 'shop') return;
      setSavingDefaultKey(featureKey);
      setDefaultsError(null);
      try {
        if (IS_ADMIN_SITE) {
          const res = await adminSaveDefaults(patch);
          setSavedDefaults(res.defaults);
        } else if (IS_STATIC_SITE) {
          const next = saveStaticDefaultsPatch(patch);
          setSavedDefaults(next);
        }
        setRecentlySavedKey(featureKey);
        if (recentlySavedTimerRef.current !== null) {
          window.clearTimeout(recentlySavedTimerRef.current);
        }
        recentlySavedTimerRef.current = window.setTimeout(() => {
          setRecentlySavedKey((prev) => (prev === featureKey ? null : prev));
        }, 1600);
      } catch (err) {
        setDefaultsError((err as Error).message || 'Could not save default.');
      } finally {
        setSavingDefaultKey(null);
      }
    },
    [appMode]
  );

  const handleResetDefaults = useCallback(async () => {
    if ((!IS_ADMIN_SITE && !IS_STATIC_SITE) || appMode !== 'shop') return;
    setSavingDefaultKey('__reset__');
    setDefaultsError(null);
    try {
      if (IS_ADMIN_SITE) {
        await adminResetDefaults();
      } else if (IS_STATIC_SITE) {
        clearStaticDefaults();
      }
      setSavedDefaults({});
      if (!activeOrderId) {
        const factory = getEffectiveDefaults({});
        setSettings(factory.settings);
        setWoodSpecies(factory.woodSpecies);
        setMaterialMode(factory.materialMode);
        setElevationPref(factory.elevationPref);
        setBasemap(factory.basemap);
        autoApplyExagRef.current = true;
        if (factory.settings.lockSquare) {
          const squared = fitBoundsToAspect(liveBounds, 1);
          setLiveBounds(squared);
          setCommittedBounds(squared);
        }
      }
    } catch (err) {
      setDefaultsError((err as Error).message || 'Could not reset defaults.');
    } finally {
      setSavingDefaultKey(null);
    }
  }, [appMode, activeOrderId, liveBounds]);

  const handleWoodSpeciesChange = useCallback((species: WoodSpeciesId) => {
    userDirtyKeysRef.current.add('woodSpecies');
    userDirtyKeysRef.current.add('materialMode');
    userDirtyKeysRef.current.add('neutralPreview');
    setWoodSpecies(species);
    setMaterialMode(species);
  }, []);

  const handleMaterialModeChange = useCallback((mode: PreviewMaterialMode) => {
    userDirtyKeysRef.current.add('materialMode');
    userDirtyKeysRef.current.add('neutralPreview');
    setMaterialMode(mode);
    if (mode !== 'topo' && mode !== 'neutral') {
      userDirtyKeysRef.current.add('woodSpecies');
      setWoodSpecies(mode);
    }
  }, []);

  const handleElevationPrefChange = useCallback((pref: ElevationSourcePreference) => {
    userDirtyKeysRef.current.add('elevationPref');
    setElevationPref(pref);
  }, []);

  const handleBasemapChange = useCallback((nextBasemap: BasemapId) => {
    userDirtyKeysRef.current.add('basemap');
    setBasemap(nextBasemap);
  }, []);

  const activeStockDims = getStockDimsMm(settings);
  const stockAspect = activeStockDims.widthMm / activeStockDims.depthMm;

  const handleToggleLockSquare = useCallback(
    (locked: boolean) => {
      userDirtyKeysRef.current.add('lockSquare');
      setSettings((prev) => ({ ...prev, lockSquare: locked }));
      if (locked) {
        userDirtyKeysRef.current.add('bounds');
        const fitted = fitBoundsToAspect(liveBounds, stockAspect);
        setLiveBounds(fitted);
        setCommittedBounds(fitted);
        setPreviewQuality('fast');
      }
    },
    [liveBounds, stockAspect]
  );

  const handleSelectLocation = useCallback((nextBounds: GeoBounds, label: string) => {
    userDirtyKeysRef.current.add('bounds');
    autoApplyExagRef.current = true;
    setLocationLabel(label);
    setActiveOrderId(null);
    setLiveBounds(nextBounds);
    setCommittedBounds(nextBounds);
    setPreviewQuality('fast');
    setFitRequestVersion((v) => v + 1);
  }, []);

  const frameTracks = useCallback(
    (targetTracks: GpxTrack[], lockRatio: boolean) => {
      const merged = mergeBounds(targetTracks.map((t) => t.bounds));
      if (!merged) return;
      userDirtyKeysRef.current.add('bounds');
      autoApplyExagRef.current = true;
      const framed = padBounds(merged, 0.2, lockRatio ? stockAspect : false);
      setLiveBounds(framed);
      setCommittedBounds(framed);
      setPreviewQuality('fast');
      setFitRequestVersion((v) => v + 1);
      if (targetTracks.length === 1) {
        setLocationLabel(targetTracks[0].name);
      }
    },
    [stockAspect]
  );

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
        if (tracks.length > 0) {
          setPendingGpxTracks(parsed);
        } else {
          setTracks(parsed);
          frameTracks(
            parsed.filter((t) => t.visible),
            settings.lockSquare
          );
        }
      }
    },
    [tracks, settings.lockSquare, frameTracks]
  );

  const handleLoadSampleGpx = useCallback(() => {
    setGpxError(null);
    const sample = parseGpxText(SAMPLE_RUNDLE_GPX, 'mount-rundle-traverse.gpx', tracks.length);
    if (tracks.length > 0) {
      setPendingGpxTracks([sample]);
    } else {
      setTracks([sample]);
      frameTracks([sample], settings.lockSquare);
    }
  }, [tracks, settings.lockSquare, frameTracks]);

  const handleResolvePendingGpx = useCallback(
    (mode: 'keep' | 'discard') => {
      if (!pendingGpxTracks) return;
      const nextTracks = mode === 'keep' ? [...tracks, ...pendingGpxTracks] : pendingGpxTracks;
      setTracks(nextTracks);
      setPendingGpxTracks(null);
      frameTracks(
        nextTracks.filter((t) => t.visible),
        settings.lockSquare
      );
    },
    [pendingGpxTracks, tracks, settings.lockSquare, frameTracks]
  );

  const handleToggleTrackVisibility = useCallback((id: string) => {
    setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t)));
  }, []);

  const handleRemoveTrack = useCallback((id: string) => {
    setTracks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handlePlaceMarkerAt = useCallback(
    (lat: number, lon: number) => {
      const id = `mk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const next: MapMarker = {
        id,
        lat,
        lon,
        style: markerPreset.style,
        shape: markerPreset.shape,
        diameterMm: markerPreset.diameterMm,
        depthMm: markerPreset.depthMm,
      };
      setMarkers((prev) => [...prev, next]);
      setSelectedMarkerId(id);
    },
    [markerPreset]
  );

  const handleAddMarkerAtCenter = useCallback(() => {
    const cLat = (liveBounds.north + liveBounds.south) * 0.5;
    const cLon = (liveBounds.east + liveBounds.west) * 0.5;
    handlePlaceMarkerAt(cLat, cLon);
  }, [liveBounds, handlePlaceMarkerAt]);

  const handleUpdateMarker = useCallback((id: string, patch: Partial<MapMarker>) => {
    setMarkers((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, []);

  const handleMoveMarker = useCallback((id: string, lat: number, lon: number) => {
    setMarkers((prev) => prev.map((m) => (m.id === id ? { ...m, lat, lon } : m)));
  }, []);

  const handleRemoveMarker = useCallback((id: string) => {
    setMarkers((prev) => prev.filter((m) => m.id !== id));
    setSelectedMarkerId((prev) => (prev === id ? null : prev));
  }, []);

  const handleClearMarkers = useCallback(() => {
    setMarkers([]);
    setSelectedMarkerId(null);
    setPlacingMarker(false);
  }, []);

  const handleOpenDetailedView = useCallback(() => {
    setPlacingMarker(false);
    setPreviewQuality('full');
    setDetailedViewOpen(true);
  }, []);

  const handleCloseDetailedView = useCallback(() => {
    setDetailedViewOpen(false);
    setPreviewQuality('fast');
  }, []);

  const handleOpenOrderModal = useCallback(() => {
    const snap =
      (detailedViewOpen ? detailedSnapshotRef.current?.() : undefined) ??
      snapshotCaptureRef.current?.();
    setPendingSnapshot(snap);
    setSubmittedOrder(null);
    setSubmitError(null);
    setOrderModalOpen(true);
  }, [detailedViewOpen]);

  const handleSubmitOrder = useCallback(
    async (payload: {
      customerName: string;
      customerEmail: string;
      customerPhone: string;
      engravingText: string;
      notes: string;
      honeypot: string;
    }) => {
      setSubmittingOrder(true);
      setSubmitError(null);
      const visibleTracks = tracks.filter((t) => t.visible);
      const savedHealStrokes = healStrokes.length > 0 ? healStrokes : undefined;
      const savedMarkers = markers.length > 0 ? markers : undefined;

      try {
        if (IS_ETSY_SITE) {
          const res = await submitEtsyDesign({
            customerName: payload.customerName,
            engravingText: payload.engravingText,
            notes: payload.notes,
            honeypot: payload.honeypot,
            woodSpecies,
            locationLabel,
            bounds: { ...committedBounds },
            settings: { ...settings },
            tracks: visibleTracks,
            healStrokes: savedHealStrokes,
            markers: savedMarkers,
            previewDataUrl: pendingSnapshot,
          });
          setSubmittedOrder({
            id: res.id,
            channel: 'etsy',
            createdAt: res.createdAt,
            status: 'design_saved',
            customerName: payload.customerName,
            customerEmail: '',
            engravingText: payload.engravingText || undefined,
            notes: payload.notes || undefined,
            woodSpecies,
            locationLabel,
            bounds: { ...committedBounds },
            settings: { ...settings },
            tracks: visibleTracks,
            healStrokes: savedHealStrokes,
            markers: savedMarkers,
            previewDataUrl: pendingSnapshot,
          });
          return;
        }

        if (IS_DIRECT_SITE) {
          const res = await submitDirectCheckout({
            customerName: payload.customerName,
            customerEmail: payload.customerEmail,
            customerPhone: payload.customerPhone || undefined,
            engravingText: payload.engravingText || undefined,
            notes: payload.notes || undefined,
            honeypot: payload.honeypot,
            woodSpecies,
            locationLabel,
            bounds: { ...committedBounds },
            settings: { ...settings },
            tracks: visibleTracks,
            healStrokes: savedHealStrokes,
            markers: savedMarkers,
            previewDataUrl: pendingSnapshot,
          });

          // Redirect straight to Stripe Hosted Checkout when live!
          if (res.checkoutUrl) {
            window.location.href = res.checkoutUrl;
            return;
          }

          // Demo mode fallback (when STRIPE_SECRET_KEY is not yet configured in .env)
          setSubmittedOrder({
            id: res.orderId,
            channel: 'direct',
            createdAt: new Date().toISOString(),
            status: 'paid',
            customerName: payload.customerName,
            customerEmail: payload.customerEmail,
            customerPhone: payload.customerPhone || undefined,
            engravingText: payload.engravingText || undefined,
            notes: payload.notes || undefined,
            woodSpecies,
            locationLabel,
            bounds: { ...committedBounds },
            settings: { ...settings },
            tracks: visibleTracks,
            healStrokes: savedHealStrokes,
            markers: savedMarkers,
            previewDataUrl: pendingSnapshot,
          });
          return;
        }

        // Static mode (GitHub Pages fallback): save locally & download .topoforge.json config
        const order: CustomerOrder = {
          id: generateOrderId(),
          channel: 'etsy',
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
          tracks: visibleTracks,
          healStrokes: savedHealStrokes,
          markers: savedMarkers,
          previewDataUrl: pendingSnapshot,
        };
        const updated = orderStore.saveOrder(order);
        setOrders(updated);
        setSubmittedOrder(order);
        downloadOrderConfig(order);
      } catch (err) {
        setSubmitError((err as Error).message || 'Could not submit order. Please try again.');
      } finally {
        setSubmittingOrder(false);
      }
    },
    [
      woodSpecies,
      locationLabel,
      committedBounds,
      settings,
      tracks,
      healStrokes,
      markers,
      pendingSnapshot,
    ]
  );

  const handleLoadOrder = useCallback((order: CustomerOrder) => {
    autoApplyExagRef.current = false;
    setPlacingMarker(false);
    const dirty = userDirtyKeysRef.current;
    dirty.add('bounds');
    dirty.add('woodSpecies');
    dirty.add('materialMode');
    dirty.add('neutralPreview');
    for (const k of Object.keys(FACTORY_MODEL_SETTINGS)) {
      dirty.add(k);
    }
    for (const k of Object.keys(order.settings)) {
      dirty.add(k);
    }
    const od = getStockDimsMm(order.settings);
    dirty.add('outputSizeMm');
    dirty.add('outputDepthMm');
    setActiveOrderId(order.id);
    setLocationLabel(order.locationLabel);
    setWoodSpecies(order.woodSpecies);
    setMaterialMode(order.woodSpecies);
    setSettings({
      ...FACTORY_MODEL_SETTINGS,
      ...order.settings,
      outputSizeMm: od.widthMm,
      outputDepthMm: od.depthMm,
      gpxGrooveEnabled: order.settings.gpxGrooveEnabled ?? false,
      gpxGrooveWidthMm: order.settings.gpxGrooveWidthMm ?? 1.0,
      gpxGrooveDepthMm: order.settings.gpxGrooveDepthMm ?? 0.5,
      gpxGrooveLipMm: order.settings.gpxGrooveLipMm ?? 0.6,
    });
    setTracks(order.tracks);
    setHealStrokes(order.healStrokes ?? []);
    setMarkers(order.markers ?? []);
    setSelectedMarkerId(null);
    setLiveBounds({ ...order.bounds });
    setCommittedBounds({ ...order.bounds });
    setPreviewQuality('full');
    setFitRequestVersion((v) => v + 1);
    setOrdersDrawerOpen(false);
  }, []);

  const handleImportOrder = useCallback(
    async (order: CustomerOrder) => {
      if (IS_ADMIN_SITE) {
        const res = await adminImportOrder(order);
        await refreshAdminOrders();
        handleLoadOrder(res.order);
      } else {
        const updated = orderStore.saveOrder(order);
        setOrders(updated);
        handleLoadOrder(order);
      }
    },
    [handleLoadOrder, refreshAdminOrders]
  );

  const handleDownloadOrderStl = useCallback(
    (order: CustomerOrder) => {
      if (appMode !== 'shop') return;
      if (
        activeOrderId === order.id &&
        solidModel &&
        solidModelMeta &&
        solidModelMeta.orderId === order.id &&
        solidModelMeta.boundsKey === boundsKey(order.bounds) &&
        solidModelMeta.quality === 'full' &&
        !fetchingDem &&
        !buildingMesh
      ) {
        void handleDownloadStl();
        return;
      }
      handleLoadOrder(order);
      setPendingExportOrderId(order.id);
    },
    [
      appMode,
      activeOrderId,
      solidModel,
      solidModelMeta,
      fetchingDem,
      buildingMesh,
      handleDownloadStl,
      handleLoadOrder,
    ]
  );

  const handleOrderStatusChange = useCallback(
    async (id: string, status: OrderStatus) => {
      if (IS_ADMIN_SITE) {
        await adminUpdateOrder(id, { status });
        setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status } : o)));
      } else {
        setOrders(orderStore.updateOrderStatus(id, status));
      }
    },
    []
  );

  const handleDeleteOrder = useCallback(
    async (id: string) => {
      if (IS_ADMIN_SITE) {
        await adminDeleteOrder(id);
        setOrders((prev) => prev.filter((o) => o.id !== id));
      } else {
        setOrders(orderStore.deleteOrder(id));
      }
      if (activeOrderId === id) setActiveOrderId(null);
    },
    [activeOrderId]
  );

  const handleCopyShareLink = useCallback(() => {
    const url = encodeDesignUrl(locationLabel, committedBounds, woodSpecies, settings);
    navigator.clipboard?.writeText(url).catch(() => {});
  }, [locationLabel, committedBounds, woodSpecies, settings]);

  const handleExitShop = useCallback(async () => {
    if (IS_ADMIN_SITE) {
      await adminLogout().catch(() => {});
      setAdminAuthenticated(false);
      setOrders([]);
      setOrdersDrawerOpen(false);
    } else {
      sessionStorage.removeItem('topoforge_shop_unlocked');
      setAdminAuthenticated(false);
      setStaticShopRequested(false);
      setOrdersDrawerOpen(false);
      if (materialMode === 'topo') setMaterialMode(woodSpecies);
      window.history.replaceState(null, '', window.location.pathname);
    }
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
  const showAdminGate =
    (IS_ADMIN_SITE && !adminChecking && !adminAuthenticated) ||
    (IS_STATIC_SITE && staticShopRequested && !adminAuthenticated);

  if (landingActive) {
    return (
      <>
        <LandingPage
          storeConfig={storeConfig}
          onStartGuided={() => {
            setGuidedMode(true);
            setGuidedStep(0);
            setMobileStep('customize');
            setShowLanding(false);
          }}
          onStartStudio={() => {
            setGuidedMode(false);
            setShowLanding(false);
          }}
        />
        <div className="app-version-badge" aria-label={`Version ${__APP_VERSION__}`}>
          v{__APP_VERSION__}
        </div>
      </>
    );
  }

  const isGuidedActive = appMode === 'customer' && guidedMode;

  return (
    <div className={`app-shell mobile-step-${mobileStep}${appMode === 'shop' ? ' admin-mode' : ''}`}>
      <HeaderBar
        appMode={appMode}
        viewMode={viewMode}
        guidedMode={isGuidedActive}
        stats={solidModel?.stats ?? null}
        storeConfig={storeConfig}
        lockSquare={settings.lockSquare}
        stockAspect={stockAspect}
        canAct={Boolean(solidModel && !isLoading)}
        orderCount={orders.length}
        onViewModeChange={setViewMode}
        onToggleGuidedMode={() => {
          setPlacingMarker(false);
          setGuidedMode((v) => !v);
        }}
        onOpenLanding={() => {
          setPlacingMarker(false);
          setShowLanding(true);
        }}
        onSelectLocation={handleSelectLocation}
        onOpenExamplePhoto={() => setExampleModalOpen(true)}
        onCopyShareLink={handleCopyShareLink}
        onOpenOrderModal={handleOpenDetailedView}
        onOpenOrdersDrawer={() => {
          setOrdersDrawerOpen(true);
          if (IS_ADMIN_SITE) void refreshAdminOrders();
        }}
        onDownloadStl={() => void handleDownloadStl()}
        onExitShop={() => void handleExitShop()}
      />

      {IS_ETSY_SITE && showEtsyGuide && !isGuidedActive && (
        <div className="return-banner" style={{ background: '#f7f5ef', color: 'var(--text-secondary)' }}>
          <span>
            <strong>How it works:</strong> 1. Frame your peak or upload a GPX route → 2. Click{' '}
            <strong>Generate detailed model</strong> to inspect high-res terrain &amp; touchups → 3.
            Save your <code>TF-XXXX</code> code and paste it into Etsy Personalization.
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowEtsyGuide(false)}
            aria-label="Dismiss guide"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {returnBanner && (
        <div className={`return-banner ${returnBanner.paid ? 'paid' : 'canceled'}`} role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={16} />
            <span>
              {returnBanner.paid
                ? `Payment confirmed! Order ${returnBanner.orderId}${
                    returnBanner.locationLabel ? ` (${returnBanner.locationLabel})` : ''
                  } is queued for carving.`
                : `Checkout canceled for order ${returnBanner.orderId}. Your design is still ready whenever you'd like to complete it.`}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setReturnBanner(null)}
            aria-label="Dismiss notice"
          >
            <X size={15} />
          </button>
        </div>
      )}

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
        {isGuidedActive ? (
          <GuidedSidebar
            stepIndex={guidedStep}
            locationLabel={locationLabel}
            bounds={liveBounds}
            settings={settings}
            woodSpecies={woodSpecies}
            materialMode={materialMode}
            tracks={tracks}
            markers={markers}
            selectedMarkerId={selectedMarkerId}
            placingMarker={placingMarker}
            markerPreset={markerPreset}
            stats={solidModel?.stats ?? null}
            gpxError={gpxError}
            canAct={Boolean(solidModel && !isLoading)}
            savedDefaults={savedDefaults}
            onStepChange={(nextIdx) => {
              setPlacingMarker(false);
              setGuidedStep(nextIdx);
            }}
            onSwitchToStudio={() => {
              setPlacingMarker(false);
              setGuidedMode(false);
            }}
            onSelectLocation={handleSelectLocation}
            onStockSizeChange={handleStockSizeChange}
            onSettingsChange={handleSettingsChange}
            onWoodSpeciesChange={handleWoodSpeciesChange}
            onMaterialModeChange={handleMaterialModeChange}
            onAutoFrameGpx={handleAutoFrameGpx}
            onUploadGpxFiles={handleUploadGpxFiles}
            onLoadSampleGpx={handleLoadSampleGpx}
            onToggleTrackVisibility={handleToggleTrackVisibility}
            onRemoveTrack={handleRemoveTrack}
            onTogglePlacingMarker={() => setPlacingMarker((v) => !v)}
            onAddMarkerAtCenter={handleAddMarkerAtCenter}
            onMarkerPresetChange={(patch) => setMarkerPreset((prev) => ({ ...prev, ...patch }))}
            onSelectMarker={setSelectedMarkerId}
            onUpdateMarker={handleUpdateMarker}
            onRemoveMarker={handleRemoveMarker}
            onClearMarkers={handleClearMarkers}
            onGenerateDetailed={handleOpenDetailedView}
          />
        ) : (
          <ControlSidebar
            appMode={appMode}
            bounds={liveBounds}
            settings={settings}
            woodSpecies={woodSpecies}
            materialMode={materialMode}
            elevationPref={elevationPref}
            tracks={tracks}
            markers={markers}
            selectedMarkerId={selectedMarkerId}
            placingMarker={placingMarker}
            markerPreset={markerPreset}
            stats={solidModel?.stats ?? null}
            gpxError={gpxError}
            canAct={Boolean(solidModel && !isLoading)}
            activeOrderId={activeOrderId}
            savedDefaults={savedDefaults}
            savingDefaultKey={savingDefaultKey}
            recentlySavedKey={recentlySavedKey}
            defaultsError={defaultsError}
            onSaveDefault={(key, patch) => void handleSaveDefault(key, patch)}
            onResetDefaults={() => void handleResetDefaults()}
            onStockSizeChange={handleStockSizeChange}
            onSettingsChange={handleSettingsChange}
            onWoodSpeciesChange={handleWoodSpeciesChange}
            onMaterialModeChange={handleMaterialModeChange}
            onElevationPrefChange={handleElevationPrefChange}
            onToggleLockSquare={handleToggleLockSquare}
            onAutoFrameGpx={handleAutoFrameGpx}
            onUploadGpxFiles={handleUploadGpxFiles}
            onLoadSampleGpx={handleLoadSampleGpx}
            onToggleTrackVisibility={handleToggleTrackVisibility}
            onRemoveTrack={handleRemoveTrack}
            onTogglePlacingMarker={() => setPlacingMarker((v) => !v)}
            onAddMarkerAtCenter={handleAddMarkerAtCenter}
            onMarkerPresetChange={(patch) => setMarkerPreset((prev) => ({ ...prev, ...patch }))}
            onSelectMarker={setSelectedMarkerId}
            onUpdateMarker={handleUpdateMarker}
            onRemoveMarker={handleRemoveMarker}
            onClearMarkers={handleClearMarkers}
            onOpenOrderModal={handleOpenDetailedView}
            onDownloadStl={() => void handleDownloadStl()}
          />
        )}

        <div className="viewport-stage">
          <MapPane
            bounds={liveBounds}
            lockedAspect={settings.lockSquare ? stockAspect : null}
            rotationDeg={settings.rotationDeg}
            labelEnabled={settings.labelEnabled}
            basemap={basemap}
            tracks={tracks}
            markers={markers}
            selectedMarkerId={selectedMarkerId}
            placingMarker={placingMarker}
            fitRequestVersion={fitRequestVersion}
            visible={viewMode === 'split' || viewMode === 'map'}
            appMode={appMode}
            savedDefaults={savedDefaults}
            savingDefaultKey={savingDefaultKey}
            recentlySavedKey={recentlySavedKey}
            onSaveDefault={(key, patch) => void handleSaveDefault(key, patch)}
            onBasemapChange={handleBasemapChange}
            onBoundsLiveChange={setLiveBounds}
            onBoundsCommit={(committed) => {
              userDirtyKeysRef.current.add('bounds');
              setLiveBounds(committed);
              setCommittedBounds(committed);
              setPreviewQuality('fast');
            }}
            onRotationChange={(deg) => handleSettingsChange({ rotationDeg: deg })}
            onPlaceMarkerAt={handlePlaceMarkerAt}
            onSelectMarker={setSelectedMarkerId}
            onMoveMarker={handleMoveMarker}
            onCancelPlaceMarker={() => setPlacingMarker(false)}
          />

          <Preview3DPane
            geometry={solidModel?.previewGeometry ?? null}
            stats={solidModel?.stats ?? null}
            bounds={committedBounds}
            rotationDeg={settings.rotationDeg}
            materialMode={materialMode}
            appMode={appMode}
            maxReliefMm={settings.maxReliefMm}
            shadowboxFrame={settings.shadowboxFrame}
            previewQuality={previewQuality}
            autoDespike={settings.autoDespike}
            healStrokeCount={healStrokes.length}
            allowTouchup={appMode === 'shop'}
            loading={isLoading}
            statusMessage={statusMsg}
            error={demError}
            visible={!detailedViewOpen && (viewMode === 'split' || viewMode === 'preview')}
            onMaterialModeChange={handleMaterialModeChange}
            onPreviewQualityChange={setPreviewQuality}
            onToggleAutoDespike={() =>
              handleSettingsChange({ autoDespike: !settings.autoDespike })
            }
            onAddHealStroke={(stroke) => setHealStrokes((prev) => [...prev, stroke])}
            onUndoHealStroke={() => setHealStrokes((prev) => prev.slice(0, -1))}
            onClearHealStrokes={() => setHealStrokes([])}
            onRegisterSnapshotCapture={handleRegisterSnapshotCapture}
          />
        </div>
      </main>

      <DetailedModelView
        open={detailedViewOpen}
        locationLabel={locationLabel}
        appMode={appMode}
        geometry={solidModel?.previewGeometry ?? null}
        stats={solidModel?.stats ?? null}
        bounds={committedBounds}
        settings={settings}
        tracks={tracks}
        woodSpecies={woodSpecies}
        materialMode={materialMode}
        storeConfig={storeConfig}
        healStrokeCount={healStrokes.length}
        loading={isLoading}
        statusMessage={statusMsg}
        error={demError}
        savedDefaults={savedDefaults}
        savingDefaultKey={savingDefaultKey}
        recentlySavedKey={recentlySavedKey}
        onSaveDefault={(key, patch) => void handleSaveDefault(key, patch)}
        onStockSizeChange={handleStockSizeChange}
        onBackToMap={handleCloseDetailedView}
        onSettingsChange={handleSettingsChange}
        onWoodSpeciesChange={handleWoodSpeciesChange}
        onMaterialModeChange={handleMaterialModeChange}
        onAddHealStroke={(stroke) => setHealStrokes((prev) => [...prev, stroke])}
        onUndoHealStroke={() => setHealStrokes((prev) => prev.slice(0, -1))}
        onClearHealStrokes={() => setHealStrokes([])}
        onOpenOrderModal={handleOpenOrderModal}
        onDownloadStl={() => void handleDownloadStl()}
        onRegisterSnapshotCapture={handleRegisterDetailedSnapshotCapture}
      />

      <OrderModal
        open={orderModalOpen}
        locationLabel={locationLabel}
        woodSpecies={woodSpecies}
        settings={settings}
        tracks={tracks}
        markers={markers}
        stats={solidModel?.stats ?? null}
        storeConfig={storeConfig}
        etsyListingUrl={etsyListingUrl}
        previewDataUrl={pendingSnapshot}
        submittedOrder={submittedOrder}
        submitting={submittingOrder}
        submitError={submitError}
        shareUrl={shareUrl}
        onClose={() => setOrderModalOpen(false)}
        onSubmitOrder={(payload) => void handleSubmitOrder(payload)}
      />

      <ExamplePhotoModal open={exampleModalOpen} onClose={() => setExampleModalOpen(false)} />

      {pendingGpxTracks && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Keep or discard previous GPX"
          onClick={() => setPendingGpxTracks(null)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>Replace existing GPX route?</h2>
            </div>
            <div className="modal-body" style={{ padding: '16px 20px' }}>
              <p className="field-hint" style={{ fontSize: 13, margin: 0 }}>
                You already have {tracks.length}{' '}
                {tracks.length === 1 ? 'GPX route' : 'GPX routes'} loaded. Keep{' '}
                {tracks.length === 1 ? 'it' : 'them'} alongside{' '}
                <strong>{pendingGpxTracks.map((t) => t.name).join(', ')}</strong>, or discard the
                previous {tracks.length === 1 ? 'route' : 'routes'}?
              </p>
              <div className="btn-row" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  id="gpx-discard-previous"
                  className="primary-btn"
                  onClick={() => handleResolvePendingGpx('discard')}
                >
                  Discard previous
                </button>
                <button
                  type="button"
                  id="gpx-keep-previous"
                  className="secondary-btn"
                  onClick={() => handleResolvePendingGpx('keep')}
                >
                  Keep both
                </button>
              </div>
              <button
                type="button"
                className="secondary-btn"
                style={{ width: '100%', marginTop: 8 }}
                onClick={() => setPendingGpxTracks(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {(IS_ADMIN_SITE || IS_STATIC_SITE) && (
        <ShopAuthModal
          open={showAdminGate}
          allowCancel={!IS_ADMIN_SITE}
          onUnlocked={() => {
            setAdminAuthenticated(true);
            if (IS_ADMIN_SITE) void refreshAdminOrders();
          }}
          onCancel={() => {
            setStaticShopRequested(false);
            window.history.replaceState(null, '', window.location.pathname);
          }}
        />
      )}

      {(IS_ADMIN_SITE || IS_STATIC_SITE) && appMode === 'shop' && (
        <OrdersDrawer
          open={ordersDrawerOpen}
          orders={orders}
          activeOrderId={activeOrderId}
          loading={loadingOrders}
          onClose={() => setOrdersDrawerOpen(false)}
          onRefresh={IS_ADMIN_SITE ? () => void refreshAdminOrders() : undefined}
          onImportOrder={(order) => void handleImportOrder(order)}
          onLoadOrder={handleLoadOrder}
          onDownloadOrderStl={handleDownloadOrderStl}
          onStatusChange={(id, status) => void handleOrderStatusChange(id, status)}
          onDeleteOrder={(id) => void handleDeleteOrder(id)}
        />
      )}
      <div className="app-version-badge" aria-label={`Version ${__APP_VERSION__}`}>
        v{__APP_VERSION__}
      </div>
    </div>
  );
}

export default App;
