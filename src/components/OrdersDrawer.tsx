import { useRef, useState } from 'react';
import {
  Download,
  FileText,
  FolderOpen,
  Package,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getStockDimsMm } from '../core/defaults';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import { downloadJobSheet, parseOrderConfigText } from '../core/orders/orderConfig';
import type { CustomerOrder, OrderStatus } from '../core/types';

interface OrdersDrawerProps {
  open: boolean;
  orders: CustomerOrder[];
  activeOrderId: string | null;
  loading?: boolean;
  onClose: () => void;
  onRefresh?: () => void;
  onImportOrder: (order: CustomerOrder) => void;
  onLoadOrder: (order: CustomerOrder) => void;
  onDownloadOrderStl: (order: CustomerOrder) => void;
  onStatusChange: (id: string, status: OrderStatus) => void;
  onDeleteOrder: (id: string) => void;
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  design_saved: 'Design Saved (Etsy)',
  pending_payment: 'Pending Payment',
  paid: 'Paid',
  new: 'New',
  reviewed: 'Reviewed',
  milling: 'Milling',
  shipped: 'Shipped',
  completed: 'Completed',
};

export function OrdersDrawer({
  open,
  orders,
  activeOrderId,
  loading = false,
  onClose,
  onRefresh,
  onImportOrder,
  onLoadOrder,
  onDownloadOrderStl,
  onStatusChange,
  onDeleteOrder,
}: OrdersDrawerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | 'etsy' | 'direct'>('all');

  if (!open) return null;

  const handleFiles = async (files: FileList | File[]) => {
    setImportError(null);
    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        const order = parseOrderConfigText(text);
        onImportOrder(order);
      } catch (err) {
        setImportError((err as Error).message || `Could not import ${file.name}`);
      }
    }
  };

  const filteredOrders = orders.filter((o) => {
    if (channelFilter !== 'all' && (o.channel || 'etsy') !== channelFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (
      o.id.toLowerCase().includes(q) ||
      o.customerName.toLowerCase().includes(q) ||
      o.customerEmail.toLowerCase().includes(q) ||
      o.locationLabel.toLowerCase().includes(q) ||
      (o.engravingText || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Workshop Orders Queue">
      <div className="drawer-panel">
        <div className="drawer-header">
          <div>
            <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Package size={17} style={{ color: 'var(--accent-primary)' }} />
              <span>Workshop Orders ({orders.length})</span>
            </h2>
            <p className="modal-subtitle">
              Look up any Etsy Design Code (TF-…) or Direct Order (ORD-…) to load and export its 400×400 STL.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            {onRefresh && (
              <button
                type="button"
                className="icon-btn"
                onClick={onRefresh}
                title="Refresh orders from database"
              >
                <RefreshCw size={15} className={loading ? 'spin' : ''} />
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close orders">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {/* Search & Channel Filter */}
          <div className="field-row">
            <div className="search-input-wrap" style={{ height: 34 }}>
              <Search size={14} className="search-icon" />
              <input
                id="admin-order-search"
                type="text"
                className="search-input"
                placeholder="Search code (TF-… / ORD-…), name, or peak…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="chip-row" style={{ marginTop: 4 }}>
              {(
                [
                  ['all', `All (${orders.length})`],
                  ['etsy', `Etsy (${orders.filter((o) => (o.channel || 'etsy') === 'etsy').length})`],
                  ['direct', `Direct (${orders.filter((o) => o.channel === 'direct').length})`],
                ] as const
              ).map(([ch, label]) => (
                <button
                  key={ch}
                  type="button"
                  className={`chip-btn ${channelFilter === ch ? 'active' : ''}`}
                  style={{ flex: 1, textAlign: 'center', padding: '4px 6px' }}
                  onClick={() => setChannelFilter(ch)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Optional .topoforge.json Dropzone */}
          <input
            ref={fileInputRef}
            id="import-order-config-input"
            type="file"
            accept=".json,.topoforge.json,application/json"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                handleFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <div
            className={`gpx-dropzone ${dragging ? 'dragging' : ''}`}
            style={{ padding: '10px 10px' }}
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files.length > 0) handleFiles(e.dataTransfer.files);
            }}
          >
            <Upload size={14} style={{ color: 'var(--accent-primary)', verticalAlign: -2, marginRight: 6 }} />
            <span style={{ fontSize: 12, fontWeight: 600 }}>Import .topoforge.json config file</span>
          </div>

          {importError && <div className="error-banner">{importError}</div>}

          {filteredOrders.length === 0 ? (
            <div className="empty-orders">
              <Package size={28} style={{ color: 'var(--text-muted)' }} />
              <p style={{ fontWeight: 600, margin: '8px 0 4px' }}>No matching orders</p>
              <p className="field-hint">
                Etsy Design Codes and Direct Stripe orders appear here automatically.
              </p>
            </div>
          ) : (
            filteredOrders.map((order) => {
              const isLoaded = activeOrderId === order.id;
              const isDirect = order.channel === 'direct';
              const dateStr = new Date(order.createdAt).toLocaleString(undefined, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              });

              return (
                <article
                  key={order.id}
                  className={`order-queue-card ${isLoaded ? 'active' : ''}`}
                >
                  <div className="order-queue-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={`channel-badge ${isDirect ? 'direct' : 'etsy'}`}>
                        {isDirect ? 'Direct' : 'Etsy'}
                      </span>
                      <span className="order-queue-id">{order.id}</span>
                      <span className="order-queue-date">{dateStr}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <select
                        className="status-select"
                        aria-label={`Order ${order.id} status`}
                        value={order.status}
                        onChange={(e) => onStatusChange(order.id, e.target.value as OrderStatus)}
                      >
                        {(Object.keys(STATUS_LABELS) as OrderStatus[]).map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Delete order"
                        onClick={() => onDeleteOrder(order.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="order-queue-mid">
                    {order.previewDataUrl && (
                      <img
                        src={order.previewDataUrl}
                        alt={order.locationLabel}
                        className="order-queue-thumb"
                      />
                    )}
                    <div className="order-queue-info">
                      {(order.customerName || order.customerEmail) && (
                        <div className="order-queue-customer">
                          {order.customerName || 'Customer'}
                          {order.customerEmail ? <span> · {order.customerEmail}</span> : null}
                        </div>
                      )}
                      <div className="order-queue-location">{order.locationLabel}</div>
                      <div className="order-queue-specs">
                        {WOOD_PALETTES[order.woodSpecies]?.label || order.woodSpecies} ·{' '}
                        {(() => {
                          const d = getStockDimsMm(order.settings);
                          return `${d.widthMm}×${d.depthMm}mm`;
                        })()}{' '}
                        · {order.settings.shadowboxFrame ? 'Black Shadowbox' : 'Unframed'} ·{' '}
                        {typeof order.settings.verticalExaggeration === 'number'
                          ? `${order.settings.verticalExaggeration.toFixed(2)}×`
                          : '1.50×'}{' '}
                        ·{' '}
                        {order.tracks.length > 0
                          ? `${order.tracks.length} GPX (${
                              order.settings.gpxGrooveEnabled ? 'Paint groove' : 'Raised ridge'
                            })`
                          : 'No GPX'}
                        {order.markers && order.markers.length > 0
                          ? ` · ${order.markers.length} marker${order.markers.length === 1 ? '' : 's'}`
                          : ''}
                        {order.healStrokes && order.healStrokes.length > 0
                          ? ` · ${order.healStrokes.length} heal${order.healStrokes.length === 1 ? '' : 's'}`
                          : ''}
                      </div>
                      {order.engravingText && (
                        <div className="order-queue-note">
                          <strong>Engraving:</strong> {order.engravingText}
                        </div>
                      )}
                      {order.shippingAddress?.city && (
                        <div className="order-queue-note">
                          <strong>Ship to:</strong>{' '}
                          {[
                            order.shippingAddress.line1,
                            order.shippingAddress.city,
                            order.shippingAddress.state,
                            order.shippingAddress.postal_code,
                            order.shippingAddress.country,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </div>
                      )}
                      {order.notes && (
                        <div className="order-queue-note">
                          <strong>Notes:</strong> {order.notes}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="order-queue-actions" style={{ gridTemplateColumns: '1fr 1fr auto' }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => onLoadOrder(order)}
                    >
                      <FolderOpen size={13} />
                      {isLoaded ? 'Loaded' : 'Load'}
                    </button>
                    <button
                      type="button"
                      className="primary-btn"
                      style={{ height: 32, fontSize: 12, padding: '0 10px' }}
                      onClick={() => onDownloadOrderStl(order)}
                    >
                      <Download size={13} />
                      Export STL
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      title="Download printable Shop Job Sheet (.txt)"
                      style={{ padding: '0 8px' }}
                      onClick={() => downloadJobSheet(order)}
                    >
                      <FileText size={13} />
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
