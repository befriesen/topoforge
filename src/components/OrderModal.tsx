import { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileDown,
  Link2,
  Send,
  X,
} from 'lucide-react';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import { downloadOrderConfig } from '../core/orders/orderConfig';
import type { CustomerOrder, GpxTrack, MeshStats, ModelSettings, WoodSpeciesId } from '../core/types';

interface OrderModalProps {
  open: boolean;
  locationLabel: string;
  woodSpecies: WoodSpeciesId;
  settings: ModelSettings;
  tracks: GpxTrack[];
  stats: MeshStats | null;
  previewDataUrl?: string;
  submittedOrder: CustomerOrder | null;
  shareUrl: string;
  onClose: () => void;
  onSubmitOrder: (payload: {
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    engravingText: string;
    notes: string;
  }) => void;
}

export function OrderModal({
  open,
  locationLabel,
  woodSpecies,
  settings,
  tracks,
  stats,
  previewDataUrl,
  submittedOrder,
  shareUrl,
  onClose,
  onSubmitOrder,
}: OrderModalProps) {
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [engravingText, setEngravingText] = useState('');
  const [notes, setNotes] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (!open) return null;

  const visibleTracks = tracks.filter((t) => t.visible);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (honeypot.trim() !== '') {
      return; // silently block bot submission
    }
    if (!customerName.trim()) {
      setFormError('Please enter your name.');
      return;
    }
    if (!customerEmail.trim() || !customerEmail.includes('@')) {
      setFormError('Please enter a valid email address so we can follow up.');
      return;
    }
    setFormError(null);
    onSubmitOrder({
      customerName: customerName.trim(),
      customerEmail: customerEmail.trim(),
      customerPhone: customerPhone.trim(),
      engravingText: engravingText.trim(),
      notes: notes.trim(),
    });
  };

  const handleCopyId = async (orderId: string) => {
    try {
      await navigator.clipboard.writeText(orderId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="order-modal-title">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="order-modal-title" className="modal-title">
              {submittedOrder ? 'Order Config Ready' : 'Submit Custom Carving Order'}
            </h2>
            <p className="modal-subtitle">
              {submittedOrder
                ? 'Your .topoforge.json order config (with all settings & GPX tracks) has been downloaded.'
                : 'Fixed-price custom wood carving. Payment and shipping/pickup are arranged separately.'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {submittedOrder ? (
          <div className="modal-body">
            <div className="confirmation-box">
              <CheckCircle2 size={28} style={{ color: 'var(--status-ok)', flexShrink: 0 }} />
              <div>
                <div className="confirmation-heading">Order Reference</div>
                <div className="confirmation-id-row">
                  <span className="confirmation-id">{submittedOrder.id}</span>
                  <button
                    type="button"
                    className="secondary-btn"
                    style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                    onClick={() => handleCopyId(submittedOrder.id)}
                  >
                    {copiedId ? <ClipboardCheck size={12} /> : <Copy size={12} />}
                    {copiedId ? 'Copied' : 'Copy ID'}
                  </button>
                </div>
                <p className="field-hint" style={{ marginTop: 6 }}>
                  Send the downloaded <strong>.topoforge.json</strong> file to us along with your order
                  reference. It contains your exact map bounds,{' '}
                  <strong>{WOOD_PALETTES[submittedOrder.woodSpecies].label}</strong> wood choice,{' '}
                  {submittedOrder.settings.shadowboxFrame ? 'Black Shadowbox Frame' : 'unframed block'},
                  and {submittedOrder.tracks.length} embedded GPX route(s).
                </p>
              </div>
            </div>

            {submittedOrder.previewDataUrl && (
              <img
                src={submittedOrder.previewDataUrl}
                alt="Submitted 3D wood carving preview"
                className="order-preview-img"
              />
            )}

            <div className="btn-row">
              <button
                type="button"
                id="redownload-config-btn"
                className="primary-btn"
                style={{ height: 36 }}
                onClick={() => downloadOrderConfig(submittedOrder)}
              >
                <FileDown size={15} />
                <span>Download Order Config</span>
              </button>
              <button
                type="button"
                className="secondary-btn"
                style={{ height: 36 }}
                onClick={handleCopyShareLink}
              >
                <Link2 size={14} />
                <span>{copiedLink ? 'Link Copied!' : 'Copy Share Link'}</span>
              </button>
            </div>

            <div className="modal-footer">
              <button type="button" className="secondary-btn" onClick={onClose}>
                Back to Customizer
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="modal-body">
            {/* Hidden anti-spam honeypot */}
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              style={{ position: 'absolute', left: '-9999px', width: 1, height: 1 }}
            />

            <div className="order-summary-card">
              {previewDataUrl && (
                <img
                  src={previewDataUrl}
                  alt="3D carving preview"
                  className="order-summary-thumb"
                />
              )}
              <div className="order-summary-details">
                <div className="order-summary-title">{locationLabel}</div>
                <div className="order-summary-list">
                  <span>
                    <strong>Stock:</strong> {settings.outputSizeMm} × {settings.outputSizeMm} mm solid
                    hardwood
                  </span>
                  <span>
                    <strong>Wood:</strong> {WOOD_PALETTES[woodSpecies].label}
                  </span>
                  <span>
                    <strong>Frame:</strong>{' '}
                    {settings.shadowboxFrame
                      ? 'Black Shadowbox Frame (white mat)'
                      : 'Unframed wood block'}
                  </span>
                  <span>
                    <strong>GPX Route:</strong>{' '}
                    {visibleTracks.length > 0
                      ? `${visibleTracks.map((t) => t.name).join(', ')} (${
                          settings.gpxStyle === 'v-groove' ? 'V-Groove' : 'Raised Ridge'
                        })`
                      : 'None (terrain only)'}
                  </span>
                  {stats && (
                    <span>
                      <strong>Relief Depth:</strong> {stats.actualReliefMm.toFixed(1)} mm · Scale 1:
                      {stats.scaleDenominator.toLocaleString()}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field-row">
                <label htmlFor="order-name" className="field-label">
                  Full Name *
                </label>
                <input
                  id="order-name"
                  type="text"
                  className="text-input"
                  placeholder="Alex Morgan"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  required
                />
              </div>

              <div className="field-row">
                <label htmlFor="order-email" className="field-label">
                  Email Address *
                </label>
                <input
                  id="order-email"
                  type="email"
                  className="text-input"
                  placeholder="alex@example.com"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field-row">
                <label htmlFor="order-phone" className="field-label">
                  Phone (optional)
                </label>
                <input
                  id="order-phone"
                  type="tel"
                  className="text-input"
                  placeholder="(403) 555-0192"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                />
              </div>

              <div className="field-row">
                <label htmlFor="order-engraving" className="field-label">
                  Back Engraving / Title (optional)
                </label>
                <input
                  id="order-engraving"
                  type="text"
                  className="text-input"
                  placeholder="e.g. Mt. Rundle · Aug 2026"
                  value={engravingText}
                  onChange={(e) => setEngravingText(e.target.value)}
                />
              </div>
            </div>

            <div className="field-row">
              <label htmlFor="order-notes" className="field-label">
                Notes or Special Requests (optional)
              </label>
              <textarea
                id="order-notes"
                className="text-area"
                rows={2}
                placeholder="Any notes on finish, hanging hardware, or pickup/shipping preferences…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            {formError && <div className="error-banner">{formError}</div>}

            <div className="modal-footer">
              <button type="button" className="secondary-btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" id="confirm-submit-order-btn" className="primary-btn">
                <Send size={14} />
                <span>Generate Order Config</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
