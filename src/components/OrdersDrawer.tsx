import { Download, FolderOpen, Package, Trash2, X } from 'lucide-react';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import type { CustomerOrder, OrderStatus } from '../core/types';

interface OrdersDrawerProps {
  open: boolean;
  orders: CustomerOrder[];
  activeOrderId: string | null;
  onClose: () => void;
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
  onLoadOrder,
  onDownloadOrderStl,
  onStatusChange,
  onDeleteOrder,
}: OrdersDrawerProps) {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Shop Orders Queue">
      <div className="drawer-panel">
        <div className="drawer-header">
          <div>
            <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Package size={17} style={{ color: 'var(--accent-primary)' }} />
              <span>Customer Orders ({orders.length})</span>
            </h2>
            <p className="modal-subtitle">
              Load any customer order into the studio to inspect or export its exact 135×135 mm STL.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close orders">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          {orders.length === 0 ? (
            <div className="empty-orders">
              <Package size={28} style={{ color: 'var(--text-muted)' }} />
              <p style={{ fontWeight: 600, margin: '8px 0 4px' }}>No submitted orders yet</p>
              <p className="field-hint">
                Switch to Customer mode and click Submit Order to test the order submission workflow.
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
                        {order.settings.frameEnabled
                          ? `Frame ${order.settings.frameWidthMm}mm`
                          : 'Frameless'}{' '}
                        ·{' '}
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

                  <div className="order-queue-actions">
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => onLoadOrder(order)}
                    >
                      <FolderOpen size={13} />
                      {isLoaded ? 'Loaded in Studio' : 'Load in Studio'}
                    </button>
                    <button
                      type="button"
                      className="primary-btn"
                      style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                      onClick={() => onDownloadOrderStl(order)}
                    >
                      <Download size={13} />
                      {isLoaded ? 'Download STL' : 'Load & Export STL'}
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
