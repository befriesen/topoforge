import { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  CreditCard,
  ExternalLink,
  FileDown,
  Link2,
  Loader2,
  Send,
  Tag,
  X,
} from 'lucide-react';
import { getStockDimsMm } from '../core/defaults';
import { WOOD_PALETTES } from '../core/mesh/buildSolidMesh';
import { downloadOrderConfig } from '../core/orders/orderConfig';
import { IS_DIRECT_SITE, IS_ETSY_SITE } from '../core/siteMode';
import type {
  CustomerOrder,
  GpxTrack,
  MapMarker,
  MeshStats,
  ModelSettings,
  StoreConfig,
  WoodSpeciesId,
} from '../core/types';

interface OrderModalProps {
  open: boolean;
  locationLabel: string;
  woodSpecies: WoodSpeciesId;
  settings: ModelSettings;
  tracks: GpxTrack[];
  markers: MapMarker[];
  stats: MeshStats | null;
  storeConfig: StoreConfig | null;
  etsyListingUrl?: string;
  previewDataUrl?: string;
  submittedOrder: CustomerOrder | null;
  submitting: boolean;
  submitError: string | null;
  shareUrl: string;
  onClose: () => void;
  onSubmitOrder: (payload: {
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    engravingText: string;
    notes: string;
    honeypot: string;
  }) => void;
}

function formatPrice(cents: number, currency: string): string {
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)} ${currency.toUpperCase()}`;
}

export function OrderModal({
  open,
  locationLabel,
  woodSpecies,
  settings,
  tracks,
  markers,
  stats,
  storeConfig,
  etsyListingUrl,
  previewDataUrl,
  submittedOrder,
  submitting,
  submitError,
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
    if (!IS_ETSY_SITE) {
      if (!customerName.trim()) {
        setFormError('Please enter your name.');
        return;
      }
      if (!customerEmail.trim() || !customerEmail.includes('@')) {
        setFormError('Please enter a valid email address so we can send your confirmation.');
        return;
      }
    }
    setFormError(null);
    onSubmitOrder({
      customerName: customerName.trim(),
      customerEmail: customerEmail.trim(),
      customerPhone: customerPhone.trim(),
      engravingText: engravingText.trim(),
      notes: notes.trim(),
      honeypot,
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

  const modalTitle = submittedOrder
    ? IS_ETSY_SITE
      ? 'Your Etsy Design Code is Ready'
      : IS_DIRECT_SITE
        ? 'Order Confirmed'
        : 'Order Config Ready'
    : IS_ETSY_SITE
      ? 'Save Design for Etsy'
      : IS_DIRECT_SITE
        ? 'Order Your Custom Wood Map'
        : 'Submit Custom Carving Order';

  const modalSubtitle = submittedOrder
    ? IS_ETSY_SITE
      ? 'Copy this code and paste it into the Personalization box on our Etsy listing.'
      : IS_DIRECT_SITE
        ? 'Your custom terrain carving order has been recorded.'
        : 'Your .topoforge.json order config (with all settings & GPX tracks) has been downloaded.'
    : IS_ETSY_SITE
      ? 'Generate a short design code linking your exact map, wood choice, and GPX route to your Etsy order.'
      : IS_DIRECT_SITE
        ? storeConfig?.shippingNote || 'Free shipping in the USA & Canada · Secure checkout via Stripe.'
        : 'Fixed-price custom wood carving. Payment and shipping/pickup are arranged separately.';

  const displayError = formError || submitError;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="order-modal-title">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="order-modal-title" className="modal-title">
              {modalTitle}
            </h2>
            <p className="modal-subtitle">{modalSubtitle}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {submittedOrder ? (
          <div className="modal-body">
            <div className="confirmation-box">
              <CheckCircle2 size={28} style={{ color: 'var(--status-ok)', flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <div className="confirmation-heading">
                  {IS_ETSY_SITE ? 'Etsy Personalization Design Code' : 'Order Reference'}
                </div>
                <div className="confirmation-id-row">
                  <span className="confirmation-id" id="generated-order-code">
                    {submittedOrder.id}
                  </span>
                  <button
                    type="button"
                    id="copy-order-code-btn"
                    className="primary-btn"
                    style={{ height: 30, padding: '0 11px', fontSize: 12 }}
                    onClick={() => handleCopyId(submittedOrder.id)}
                  >
                    {copiedId ? <ClipboardCheck size={13} /> : <Copy size={13} />}
                    {copiedId ? 'Copied' : IS_ETSY_SITE ? 'Copy code for Etsy' : 'Copy ID'}
                  </button>
                </div>

                {IS_ETSY_SITE ? (
                  <ol className="etsy-steps-list">
                    <li>
                      Click <strong>Copy code for Etsy</strong> above (<code>{submittedOrder.id}</code>)
                    </li>
                    <li>
                      Return to the Etsy listing and paste <strong>{submittedOrder.id}</strong> into
                      the <strong>Personalization</strong> box before checkout
                    </li>
                  </ol>
                ) : (
                  <p className="field-hint" style={{ marginTop: 6 }}>
                    Saved your map bounds,{' '}
                    <strong>{WOOD_PALETTES[submittedOrder.woodSpecies].label}</strong> wood,{' '}
                    {submittedOrder.settings.shadowboxFrame
                      ? 'black shadowbox frame'
                      : 'unframed block'}
                    , and {submittedOrder.tracks.length} GPX route(s)
                  </p>
                )}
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
              {IS_ETSY_SITE && etsyListingUrl && (
                <a
                  href={etsyListingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="primary-btn"
                  style={{ height: 36, textDecoration: 'none', gridColumn: 'span 2' }}
                >
                  <ExternalLink size={14} strokeWidth={1.6} />
                  <span>Return to Etsy listing</span>
                </a>
              )}
              {!IS_ETSY_SITE && !IS_DIRECT_SITE && (
                <button
                  type="button"
                  id="redownload-config-btn"
                  className="primary-btn"
                  style={{ height: 36 }}
                  onClick={() => downloadOrderConfig(submittedOrder)}
                >
                  <FileDown size={15} strokeWidth={1.6} />
                  <span>Download order config</span>
                </button>
              )}
              <button
                type="button"
                className="secondary-btn"
                style={{
                  height: 36,
                  gridColumn: IS_ETSY_SITE || IS_DIRECT_SITE ? 'span 2' : undefined,
                }}
                onClick={handleCopyShareLink}
              >
                <Link2 size={14} strokeWidth={1.6} />
                <span>{copiedLink ? 'Preview link copied' : 'Copy shareable preview link'}</span>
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
                    <strong>Stock:</strong> {(() => {
                      const d = getStockDimsMm(settings);
                      return `${d.widthMm} × ${d.depthMm} mm solid hardwood`;
                    })()}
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
                          settings.gpxGrooveEnabled
                            ? `Paint groove ${(settings.gpxGrooveWidthMm ?? 1.0).toFixed(1)}×${(settings.gpxGrooveDepthMm ?? 0.5).toFixed(1)} mm`
                            : 'Raised ridge'
                        })`
                      : 'None (terrain only)'}
                  </span>
                  {markers.length > 0 && (
                    <span>
                      <strong>Markers:</strong> {markers.length}{' '}
                      {markers.length === 1 ? 'pin' : 'pins'} (
                      {markers
                        .map((m) =>
                          m.style === 'socket'
                            ? `${m.diameterMm.toFixed(1)}mm ball socket`
                            : m.style === 'hole'
                              ? `${m.diameterMm.toFixed(1)}mm peg hole`
                              : `${m.style} ${m.shape}`
                        )
                        .slice(0, 3)
                        .join(', ')}
                      {markers.length > 3 ? ` +${markers.length - 3} more` : ''})
                    </span>
                  )}
                  {stats && (
                    <span>
                      <strong>Relief Depth:</strong> {stats.actualReliefMm.toFixed(1)} mm · Scale 1:
                      {stats.scaleDenominator.toLocaleString()}
                    </span>
                  )}
                  {IS_DIRECT_SITE && storeConfig && (
                    <span className="price-summary-line">
                      <strong>Price:</strong>{' '}
                      {formatPrice(storeConfig.fixedPriceCents, storeConfig.currency)} · Free USA &amp; Canada shipping
                    </span>
                  )}
                </div>
              </div>
            </div>

            {IS_ETSY_SITE ? (
              <div className="form-grid-2">
                <div className="field-row">
                  <label htmlFor="order-name" className="field-label">
                    Your Name / Etsy Name (optional)
                  </label>
                  <input
                    id="order-name"
                    type="text"
                    className="text-input"
                    placeholder="Helps match your Etsy order"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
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
            ) : (
              <>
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
              </>
            )}

            <div className="field-row">
              <label htmlFor="order-notes" className="field-label">
                Notes or Special Requests (optional)
              </label>
              <textarea
                id="order-notes"
                className="text-area"
                rows={2}
                placeholder="Any notes on orientation, finish, or gift message…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            {displayError && <div className="error-banner">{displayError}</div>}

            <div className="modal-footer">
              <button type="button" className="secondary-btn" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button
                type="submit"
                id="confirm-submit-order-btn"
                className="primary-btn"
                disabled={submitting}
              >
                {submitting ? (
                  <Loader2 size={14} className="spin" />
                ) : IS_ETSY_SITE ? (
                  <Tag size={14} />
                ) : IS_DIRECT_SITE ? (
                  <CreditCard size={14} />
                ) : (
                  <Send size={14} />
                )}
                <span>
                  {submitting
                    ? 'Saving…'
                    : IS_ETSY_SITE
                      ? 'Generate Etsy Design Code'
                      : IS_DIRECT_SITE
                        ? storeConfig?.stripeLive
                          ? `Continue to Checkout (${formatPrice(
                              storeConfig.fixedPriceCents,
                              storeConfig.currency
                            )})`
                          : 'Place Order'
                        : 'Generate Order Config'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
