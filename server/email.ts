import nodemailer from 'nodemailer';
import type { StoredOrderRecord } from './db.ts';

const BRAND_NAME = process.env.BRAND_NAME || 'Topo by Friesen Gear';
const EMAIL_FROM = process.env.EMAIL_FROM || process.env.SMTP_USER || 'orders@example.com';
const SHOP_NOTIFY_EMAIL = process.env.SHOP_NOTIFY_EMAIL?.trim() || '';
const ADMIN_PUBLIC_URL =
  process.env.ADMIN_PUBLIC_URL ||
  (process.env.ADMIN_DOMAIN ? `https://${process.env.ADMIN_DOMAIN}` : '');
const SHIPPING_NOTE =
  process.env.SHIPPING_NOTE || 'Free shipping in the USA & Canada · Ships in 5–7 business days';

const RESEND_API_KEY = process.env.RESEND_API_KEY?.trim() || '';
const SMTP_HOST = process.env.SMTP_HOST?.trim() || '';
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_USER = process.env.SMTP_USER?.trim() || '';
const SMTP_PASS = process.env.SMTP_PASS?.trim() || '';

let smtpTransport: nodemailer.Transporter | null = null;
if (!RESEND_API_KEY && SMTP_HOST && SMTP_USER && SMTP_PASS) {
  smtpTransport = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
}

export function isEmailConfigured(): boolean {
  return Boolean(RESEND_API_KEY || smtpTransport);
}

async function sendMail(opts: { to: string; subject: string; text: string; html: string }): Promise<void> {
  if (!opts.to) return;

  if (RESEND_API_KEY) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${BRAND_NAME} <${EMAIL_FROM}>`,
        to: [opts.to],
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      console.error(`[email] Resend failed (${resp.status}): ${errText}`);
    }
    return;
  }

  if (smtpTransport) {
    await smtpTransport.sendMail({
      from: `"${BRAND_NAME}" <${EMAIL_FROM}>`,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      html: opts.html,
    });
    return;
  }

  // Graceful no-op when email credentials aren't configured yet
  console.log(`[email] (unconfigured) Would send "${opts.subject}" -> ${opts.to}`);
}

function formatAddress(addr?: Record<string, string | null> | null): string {
  if (!addr) return 'Not provided yet';
  return [addr.line1, addr.line2, addr.city, addr.state, addr.postal_code, addr.country]
    .filter(Boolean)
    .join(', ');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatStockDims(settings: Record<string, unknown>): string {
  const rawW = Number(settings.outputSizeMm);
  const stockW = Number.isFinite(rawW) && rawW > 0 ? Math.round(rawW) : 135;
  const rawD = settings.outputDepthMm !== undefined ? Number(settings.outputDepthMm) : stockW;
  const stockD = Number.isFinite(rawD) && rawD > 0 ? Math.round(rawD) : stockW;
  return `${stockW} × ${stockD} mm`;
}

/** Notify the shop owner about a new paid Direct order (or optional Etsy design save) */
export async function notifyShopOfOrder(order: StoredOrderRecord): Promise<void> {
  if (!SHOP_NOTIFY_EMAIL) return;

  const isEtsy = order.channel === 'etsy';
  const framed = Boolean((order.settings as { shadowboxFrame?: boolean }).shadowboxFrame);
  const stockDims = formatStockDims(order.settings);
  const gpxCount = Array.isArray(order.tracks) ? order.tracks.length : 0;
  const subject = isEtsy
    ? `[${BRAND_NAME}] New Etsy Design Saved: ${order.id} (${order.locationLabel})`
    : `[${BRAND_NAME}] New Paid Order: ${order.id} (${order.locationLabel})`;

  const lines = [
    `Order / Design ID: ${order.id}`,
    `Channel:           ${isEtsy ? 'ETSY DESIGN CODE' : 'DIRECT (PAID)'}`,
    `Location:          ${order.locationLabel}`,
    `Stock Size:        ${stockDims}`,
    `Wood Species:      ${order.woodSpecies}`,
    `Frame:             ${framed ? 'Black Shadowbox Frame' : 'Unframed Wood Block'}`,
    `GPX Tracks:        ${gpxCount}`,
    `Customer:          ${order.customerName || '—'} (${order.customerEmail || '—'})`,
    ...(order.customerPhone ? [`Phone:             ${order.customerPhone}`] : []),
    ...(order.shippingAddress ? [`Shipping Address:  ${formatAddress(order.shippingAddress)}`] : []),
    ...(order.engravingText ? [`Back Engraving:    "${order.engravingText}"`] : []),
    ...(order.notes ? [`Notes:             ${order.notes}`] : []),
    ...(ADMIN_PUBLIC_URL ? ['', `Open Workshop Admin: ${ADMIN_PUBLIC_URL}`] : []),
  ];

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;color:#1a1e23;line-height:1.5;">
      <h2 style="margin:0 0 8px;color:#1d5b4c;">${escapeHtml(subject)}</h2>
      <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:14px;">
        <tr><td style="padding:5px 0;color:#666;">Reference ID</td><td style="padding:5px 0;font-weight:700;font-family:monospace;">${escapeHtml(order.id)}</td></tr>
        <tr><td style="padding:5px 0;color:#666;">Location</td><td style="padding:5px 0;font-weight:600;">${escapeHtml(order.locationLabel)}</td></tr>
        <tr><td style="padding:5px 0;color:#666;">Stock Size</td><td style="padding:5px 0;">${escapeHtml(stockDims)}</td></tr>
        <tr><td style="padding:5px 0;color:#666;">Wood &amp; Frame</td><td style="padding:5px 0;">${escapeHtml(order.woodSpecies)} · ${framed ? 'Black Shadowbox Frame' : 'Unframed'}</td></tr>
        <tr><td style="padding:5px 0;color:#666;">GPX Routes</td><td style="padding:5px 0;">${gpxCount}</td></tr>
        <tr><td style="padding:5px 0;color:#666;">Customer</td><td style="padding:5px 0;">${escapeHtml(order.customerName || '—')} ${order.customerEmail ? `(${escapeHtml(order.customerEmail)})` : ''}</td></tr>
        ${order.shippingAddress ? `<tr><td style="padding:5px 0;color:#666;">Ship To</td><td style="padding:5px 0;">${escapeHtml(formatAddress(order.shippingAddress))}</td></tr>` : ''}
        ${order.engravingText ? `<tr><td style="padding:5px 0;color:#666;">Back Engraving</td><td style="padding:5px 0;">"${escapeHtml(order.engravingText)}"</td></tr>` : ''}
        ${order.notes ? `<tr><td style="padding:5px 0;color:#666;">Notes</td><td style="padding:5px 0;">${escapeHtml(order.notes)}</td></tr>` : ''}
      </table>
      ${ADMIN_PUBLIC_URL ? `<p><a href="${escapeHtml(ADMIN_PUBLIC_URL)}" style="display:inline-block;padding:10px 16px;background:#1d5b4c;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Open Workshop Admin →</a></p>` : ''}
    </div>
  `;

  try {
    await sendMail({ to: SHOP_NOTIFY_EMAIL, subject, text: lines.join('\n'), html });
  } catch (err) {
    console.error('[email] Failed to send shop alert:', err);
  }
}

/** Send a clean branded confirmation email to Direct Storefront customers after payment */
export async function sendCustomerOrderConfirmation(order: StoredOrderRecord): Promise<void> {
  if (!order.customerEmail || order.channel !== 'direct') return;

  const framed = Boolean((order.settings as { shadowboxFrame?: boolean }).shadowboxFrame);
  const stockDims = formatStockDims(order.settings);
  const gpxCount = Array.isArray(order.tracks) ? order.tracks.length : 0;
  const subject = `Order Confirmed: ${order.id} — Your Custom ${order.locationLabel} Wood Map`;

  const lines = [
    `Hi ${order.customerName || 'there'},`,
    ``,
    `Thank you for your order with ${BRAND_NAME}! Your custom carved wood terrain map is now in our workshop queue.`,
    ``,
    `Order Reference: ${order.id}`,
    `Location:        ${order.locationLabel}`,
    `Stock Size:      ${stockDims} solid hardwood`,
    `Wood Species:    ${order.woodSpecies}`,
    `Display Frame:   ${framed ? 'Black Shadowbox Frame (white mat)' : 'Unframed wood block'}`,
    `GPX Trail:       ${gpxCount > 0 ? `${gpxCount} route(s) included` : 'Terrain only'}`,
    ...(order.engravingText ? [`Back Engraving:  "${order.engravingText}"`] : []),
    ``,
    `${SHIPPING_NOTE}`,
    `We'll email you tracking details as soon as your piece ships. Reply to this email anytime if you have questions!`,
  ];

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;color:#1a1e23;line-height:1.55;">
      <h2 style="margin:0 0 6px;color:#1d5b4c;">Thank you for your order!</h2>
      <p style="margin:0 0 14px;color:#4e5660;">Hi ${escapeHtml(order.customerName || 'there')}, your custom carved wood map is confirmed and queued for milling.</p>
      <div style="background:#f4f2ec;border:1px solid #e2dfd6;border-radius:10px;padding:14px 16px;margin-bottom:16px;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#767e88;font-weight:600;">Order Reference</div>
        <div style="font-size:20px;font-weight:700;font-family:monospace;margin:2px 0 10px;">${escapeHtml(order.id)}</div>
        <div style="font-size:13.5px;">
          <div><strong>Location:</strong> ${escapeHtml(order.locationLabel)}</div>
          <div><strong>Stock:</strong> ${escapeHtml(stockDims)} solid ${escapeHtml(order.woodSpecies)}</div>
          <div><strong>Frame:</strong> ${framed ? 'Black Shadowbox Frame (white mat)' : 'Unframed wood block'}</div>
          <div><strong>GPX Route:</strong> ${gpxCount > 0 ? `${gpxCount} route(s) carved` : 'Terrain only'}</div>
          ${order.engravingText ? `<div><strong>Back Engraving:</strong> "${escapeHtml(order.engravingText)}"</div>` : ''}
        </div>
      </div>
      <p style="font-size:13px;color:#4e5660;">${escapeHtml(SHIPPING_NOTE)}<br/>We'll send your tracking number as soon as it ships.</p>
    </div>
  `;

  try {
    await sendMail({ to: order.customerEmail, subject, text: lines.join('\n'), html });
  } catch (err) {
    console.error('[email] Failed to send customer confirmation:', err);
  }
}
