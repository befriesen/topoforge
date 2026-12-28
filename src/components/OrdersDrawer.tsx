import { useRef, useState } from 'react';
import { Download, FileText, FolderOpen, Package, Trash2, Upload, X } from 'lucide-react';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import { downloadJobSheet, parseOrderConfigText } from '../core/orders/orderConfig';
import type { CustomerOrder, OrderStatus } from '../core/types';

interface OrdersDrawerProps {
  open: boolean;
  orders: CustomerOrder[];
  activeOrderId: string | null;
  onClose: () => void;
  onImportOrder: (order: CustomerOrder) => void;
  onLoadOrder: (order: CustomerOrder) => void;
  onDownloadOrderStl: (order: CustomerOrder) => void;
  onStatusChange: (id: string, status: OrderStatus) => void;
  onDeleteOrder: (id: string) => void;
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'New',
  reviewed: 'Reviewed',
  milling: 'Milling',
  completed: 'Completed',
};

export function OrdersDrawer({
  open,
  orders,
  activeOrderId,
  onClose,
  onImportOrder,
  onLoadOrder,
  onDownloadOrderStl,
  onStatusChange,
  onDeleteOrder,
}: OrdersDrawerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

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

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Shop Orders Queue">
      <div className="drawer-panel">
        <div className="drawer-header">
          <div>
            <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Package size={17} style={{ color: 'var(--accent-primary)' }} />
              <span>Workshop Orders ({orders.length})</span>
            </h2>
            <p className="modal-subtitle">
              Import a customer's .topoforge.json config to restore their exact map &amp; GPX and export production STLs.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close orders">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          {/* Import Customer Config Dropzone */}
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
            <Upload size={17} style={{ color: 'var(--accent-primary)' }} />
            <p className="gpx-dropzone-title">Drop customer .topoforge.json config here</p>
            <p className="gpx-dropzone-sub">Restores exact bounds, settings, wood, frame &amp; GPX tracks</p>
          </div>

          {importError && <div className="error-banner">{importError}</div>}

          {orders.length === 0 ? (
            <div className="empty-orders">
              <Package size={28} style={{ color: 'var(--text-muted)' }} />
              <p style={{ fontWeight: 600, margin: '8px 0 4px' }}>No orders loaded yet</p>
              <p className="field-hint">
                Drop a customer's .topoforge.json file above to inspect and export its production STL.
              </p>
            </div>
          ) : (
            orders.map((order) => {
              const isLoaded = activeOrderId === order.id;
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
                    <div>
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
                      <div className="order-queue-customer">
                        {order.customerName} · <span>{order.customerEmail}</span>
                      </div>
                      <div className="order-queue-location">{order.locationLabel}</div>
                      <div className="order-queue-specs">
                        {WOOD_PALETTES[order.woodSpecies].label} · {order.settings.outputSizeMm}×
                        {order.settings.outputSizeMm}mm ·{' '}
                        {order.settings.shadowboxFrame ? 'Black Shadowbox' : 'Unframed'} ·{' '}
                        {order.tracks.length > 0
                          ? `${order.tracks.length} GPX (${
                              order.settings.gpxStyle === 'v-groove' ? 'V-Groove' : 'Raised'
                            })`
                          : 'No GPX'}
                      </div>
                      {order.engravingText && (
                        <div className="order-queue-note">
                          <strong>Engraving:</strong> {order.engravingText}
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
