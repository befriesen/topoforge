import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Check,
  Columns2,
  Download,
  Image as ImageIcon,
  Link2,
  Loader2,
  LogOut,
  Map as MapIcon,
  MapPin,
  Mountain,
  Package,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { createBoundsFromCenter, FAMOUS_PLACES, fitBoundsToAspect } from '../core/geo';
import { BRAND_NAME } from '../core/siteMode';
import type { AppMode, FamousPlace, GeoBounds, MeshStats, StoreConfig, ViewMode } from '../core/types';

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  boundingbox?: [string, string, string, string];
}

interface HeaderBarProps {
  appMode: AppMode;
  viewMode: ViewMode;
  guidedMode?: boolean;
  stats: MeshStats | null;
  storeConfig: StoreConfig | null;
  lockSquare: boolean;
  stockAspect: number;
  canAct: boolean;
  orderCount: number;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleGuidedMode?: () => void;
  onOpenLanding?: () => void;
  onSelectLocation: (bounds: GeoBounds, label: string) => void;
  onOpenExamplePhoto: () => void;
  onCopyShareLink: () => void;
  onOpenOrderModal: () => void;
  onOpenOrdersDrawer: () => void;
  onDownloadStl: () => void;
  onExitShop: () => void;
}

export function HeaderBar({
  appMode,
  viewMode,
  guidedMode = false,
  stats,
  lockSquare,
  stockAspect,
  canAct,
  orderCount,
  onViewModeChange,
  onToggleGuidedMode,
  onOpenLanding,
  onSelectLocation,
  onOpenExamplePhoto,
  onCopyShareLink,
  onOpenOrderModal,
  onOpenOrdersDrawer,
  onDownloadStl,
  onExitShop,
}: HeaderBarProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(
          trimmed
        )}`;
        const resp = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!resp.ok) throw new Error('Search failed');
        const json = (await resp.json()) as NominatimResult[];
        setResults(json);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setResults([]);
        }
      } finally {
        setSearching(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const handlePickResult = (item: NominatimResult) => {
    const lat = Number.parseFloat(item.lat);
    const lon = Number.parseFloat(item.lon);
    let targetBounds: GeoBounds;

    if (item.boundingbox) {
      const south = Number.parseFloat(item.boundingbox[0]);
      const north = Number.parseFloat(item.boundingbox[1]);
      const west = Number.parseFloat(item.boundingbox[2]);
      const east = Number.parseFloat(item.boundingbox[3]);
      const latSpan = north - south;
      const lonSpan = east - west;
      if (latSpan > 0.01 && latSpan < 0.45 && lonSpan > 0.01 && lonSpan < 0.6) {
        targetBounds = { north, south, east, west };
      } else {
        targetBounds = createBoundsFromCenter(lat, lon, 12000, 12000);
      }
    } else {
      targetBounds = createBoundsFromCenter(lat, lon, 12000, 12000);
    }

    if (lockSquare) {
      const cLat = (targetBounds.north + targetBounds.south) / 2;
      const cLon = (targetBounds.east + targetBounds.west) / 2;
      const approxSideM = Math.max(
        3000,
        Math.min(35000, (targetBounds.north - targetBounds.south) * 111_000)
      );
      targetBounds = fitBoundsToAspect(
        createBoundsFromCenter(cLat, cLon, approxSideM, approxSideM),
        stockAspect
      );
    }

    const shortLabel = item.display_name.split(',')[0].trim();
    setQuery(shortLabel);
    setOpen(false);
    onSelectLocation(targetBounds, shortLabel);
  };

  const handlePickFamous = (place: FamousPlace) => {
    setQuery(place.name);
    setOpen(false);
    const nextBounds = lockSquare ? fitBoundsToAspect(place.bounds, stockAspect) : place.bounds;
    onSelectLocation(nextBounds, place.name);
  };

  const handleShareClick = () => {
    onCopyShareLink();
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const sizeMb = stats ? (stats.stlByteSize / (1024 * 1024)).toFixed(1) : null;

  return (
    <header className="header-bar">
      {appMode === 'customer' && onOpenLanding ? (
        <button
          type="button"
          className="brand-group brand-group-btn"
          onClick={onOpenLanding}
          title="Back to overview"
        >
          <div className="brand-mark" aria-hidden="true">
            <Mountain size={18} strokeWidth={2.2} />
          </div>
          <div style={{ textAlign: 'left' }}>
            <h1 className="brand-title">{BRAND_NAME}</h1>
            <span className="brand-subtitle">Carved wood terrain maps</span>
          </div>
        </button>
      ) : (
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <Mountain size={18} strokeWidth={2.2} />
          </div>
          <div>
            <h1 className="brand-title">
              {BRAND_NAME}
              {appMode === 'shop' && <span className="shop-mode-pill">Shop</span>}
            </h1>
            <span className="brand-subtitle">Carved wood terrain maps</span>
          </div>
        </div>
      )}

      <div className="search-container" ref={wrapRef}>
        <div className="search-input-wrap">
          {searching ? (
            <Loader2 size={15} strokeWidth={1.6} className="search-icon spin" />
          ) : (
            <Search size={15} strokeWidth={1.6} className="search-icon" />
          )}
          <input
            id="location-search-input"
            type="text"
            className="search-input"
            placeholder="Search location"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
          />
          {query && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => {
                setQuery('');
                setResults([]);
              }}
              aria-label="Clear search"
            >
              <X size={14} strokeWidth={1.6} />
            </button>
          )}
        </div>

        {open && (
          <div className="search-dropdown" role="listbox">
            {results.length > 0 && (
              <>
                <div className="search-section-label">Search results</div>
                {results.map((r) => {
                  const parts = r.display_name.split(',');
                  return (
                    <button
                      key={r.place_id}
                      type="button"
                      className="search-item"
                      onClick={() => handlePickResult(r)}
                    >
                      <MapPin
                        size={15}
                        strokeWidth={1.6}
                        style={{ marginTop: 2, color: 'var(--text-muted)', flexShrink: 0 }}
                      />
                      <span>
                        <span className="search-item-title">{parts[0]}</span>
                        <span className="search-item-sub">{parts.slice(1, 4).join(',')}</span>
                      </span>
                    </button>
                  );
                })}
              </>
            )}

            <div className="search-section-label">Featured places</div>
            {FAMOUS_PLACES.map((place) => (
              <button
                key={place.name}
                type="button"
                className="search-item"
                onClick={() => handlePickFamous(place)}
              >
                <Mountain
                  size={15}
                  strokeWidth={1.6}
                  style={{ marginTop: 2, color: 'var(--text-muted)', flexShrink: 0 }}
                />
                <span>
                  <span className="search-item-title">{place.name}</span>
                  <span className="search-item-sub">{place.region}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="header-actions">
        {appMode === 'customer' && (
          <>
            {onToggleGuidedMode && (
              <button
                type="button"
                id="header-toggle-guided-btn"
                className={`secondary-btn ${guidedMode ? 'active' : ''}`}
                style={{ height: 34, padding: '0 10px' }}
                onClick={onToggleGuidedMode}
                title={guidedMode ? 'Switch to full studio controls' : 'Switch to step-by-step guided mode'}
              >
                {guidedMode ? (
                  <>
                    <SlidersHorizontal size={14} strokeWidth={1.6} />
                    <span>Studio</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={14} strokeWidth={1.6} />
                    <span>Guided</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              id="example-photo-btn"
              className="secondary-btn desktop-only-btn"
              style={{ height: 34, padding: '0 10px' }}
              onClick={onOpenExamplePhoto}
              title="See a real finished wood carving"
            >
              <ImageIcon size={15} strokeWidth={1.6} />
              <span>Example</span>
            </button>

            <button
              type="button"
              id="share-link-btn"
              className="secondary-btn desktop-only-btn"
              style={{ height: 34, padding: '0 10px' }}
              onClick={handleShareClick}
              title="Copy shareable link to this map design"
            >
              {copiedLink ? <Check size={15} strokeWidth={1.6} /> : <Link2 size={15} strokeWidth={1.6} />}
              <span>{copiedLink ? 'Copied' : 'Share'}</span>
            </button>
          </>
        )}

        {/* Desktop Viewport Switcher */}
        <div className="segmented-group desktop-only-group" role="tablist" aria-label="Workspace view">
          <button
            type="button"
            id="view-split"
            className={`segmented-btn ${viewMode === 'split' ? 'active' : ''}`}
            onClick={() => onViewModeChange('split')}
          >
            <Columns2 size={14} />
            Split
          </button>
          <button
            type="button"
            id="view-map"
            className={`segmented-btn ${viewMode === 'map' ? 'active' : ''}`}
            onClick={() => onViewModeChange('map')}
          >
            <MapIcon size={14} />
            Map
          </button>
          <button
            type="button"
            id="view-preview"
            className={`segmented-btn ${viewMode === 'preview' ? 'active' : ''}`}
            onClick={() => onViewModeChange('preview')}
          >
            <Box size={14} />
            3D
          </button>
        </div>

        {appMode === 'customer' ? (
          <button
            type="button"
            id="header-generate-detailed-btn"
            className="primary-btn"
            disabled={!canAct}
            onClick={onOpenOrderModal}
          >
            <Box size={15} strokeWidth={1.6} />
            <span>Generate detailed model</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              id="header-generate-detailed-btn"
              className="secondary-btn"
              style={{ height: 36, padding: '0 11px' }}
              disabled={!canAct}
              onClick={onOpenOrderModal}
              title="Open full-screen high-res 1m LiDAR preview and touchup tools"
            >
              <Box size={14} strokeWidth={1.6} />
              <span>Detailed model</span>
            </button>
            <button
              type="button"
              id="open-orders-btn"
              className="secondary-btn"
              style={{ height: 36, padding: '0 11px' }}
              onClick={onOpenOrdersDrawer}
            >
              <Package size={14} />
              <span>Orders / Import</span>
              {orderCount > 0 && <span className="section-count-badge">{orderCount}</span>}
            </button>
            <button
              type="button"
              id="download-stl-btn"
              className="primary-btn"
              disabled={!canAct}
              onClick={onDownloadStl}
            >
              <Download size={15} />
              <span>Export STL</span>
              {sizeMb && <span className="btn-size-badge">{sizeMb} MB</span>}
            </button>
            <button
              type="button"
              id="exit-shop-btn"
              className="icon-btn"
              title="Lock & Exit Shop Mode"
              onClick={onExitShop}
            >
              <LogOut size={16} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
