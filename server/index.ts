import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import Stripe from 'stripe';
import {
  clearAdminSessionCookie,
  isAdminAuthenticated,
  requireAdmin,
  setAdminSessionCookie,
  verifyAdminPassword,
} from './auth.ts';
import {
  clearAppDefaults,
  deleteAppDefault,
  deleteOrder,
  generateShortCode,
  getAppDefaults,
  getOrderById,
  insertOrder,
  listOrders,
  type BackendOrderStatus,
  type StoredOrderRecord,
  updateOrder,
  upsertAppDefaults,
} from './db.ts';
import { sanitizeDefaultsPatch } from './defaults.ts';

import {
  isEmailConfigured,
  notifyShopOfOrder,
  sendCustomerOrderConfirmation,
} from './email.ts';

const PORT = Number(process.env.PORT || 3000);
const BRAND_NAME = process.env.BRAND_NAME || 'Topo by Friesen Gear';
const ETSY_LISTING_URL = process.env.ETSY_LISTING_URL?.trim() || '';
const NOTIFY_ON_ETSY_DESIGN = process.env.NOTIFY_ON_ETSY_DESIGN === 'true';
const FIXED_PRICE_CENTS = Number(process.env.FIXED_PRICE_CENTS || 10000);
const CURRENCY = (process.env.CURRENCY || 'USD').toUpperCase();
const SHIPPING_NOTE =
  process.env.SHIPPING_NOTE || 'Free shipping in the USA & Canada · Ships in 5–7 business days';
const SHIPPING_CA_CENTS =
  process.env.SHIPPING_CA_CENTS !== undefined && process.env.SHIPPING_CA_CENTS !== ''
    ? Number(process.env.SHIPPING_CA_CENTS)
    : 0;
const SHIPPING_US_CENTS =
  process.env.SHIPPING_US_CENTS !== undefined && process.env.SHIPPING_US_CENTS !== ''
    ? Number(process.env.SHIPPING_US_CENTS)
    : 0;
const STRIPE_AUTOMATIC_TAX = process.env.STRIPE_AUTOMATIC_TAX === 'true';

const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
const stripe = stripeKey ? new Stripe(stripeKey) : null;
const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

const app = express();
app.set('trust proxy', 1);

// Strict per-subdomain API isolation in production (mirrors Caddyfile rules for managed Node.js hosts)
const ETSY_DOMAIN = (process.env.ETSY_DOMAIN || '').trim().toLowerCase();
const DIRECT_DOMAIN = (process.env.DIRECT_DOMAIN || '').trim().toLowerCase();
const ADMIN_DOMAIN = (process.env.ADMIN_DOMAIN || '').trim().toLowerCase();
const ETSY_HOST_PREFIX = (process.env.ETSY_HOST || 'design.').toLowerCase();
const ADMIN_HOST_PREFIX = (process.env.ADMIN_HOST || 'admin.').toLowerCase();
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  Boolean(ETSY_DOMAIN || DIRECT_DOMAIN || ADMIN_DOMAIN);

app.use((req, res, next) => {
  if (!IS_PROD || !req.path.startsWith('/api/')) {
    next();
    return;
  }
  const host = (req.hostname || '').toLowerCase();
  const isAdminHost = (ADMIN_DOMAIN && host === ADMIN_DOMAIN) || host.startsWith(ADMIN_HOST_PREFIX);
  if (isAdminHost) {
    next();
    return;
  }
  const isEtsyHost = (ETSY_DOMAIN && host === ETSY_DOMAIN) || host.startsWith(ETSY_HOST_PREFIX);
  if (isEtsyHost) {
    const allowed =
      req.path === '/api/designs' ||
      req.path === '/api/etsy-config' ||
      (req.path === '/api/defaults' && req.method === 'GET') ||
      req.path === '/api/health';
    if (!allowed) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    next();
    return;
  }
  // Direct storefront host (or default)
  const isDirectAllowed =
    req.path === '/api/store-config' ||
    (req.path === '/api/defaults' && req.method === 'GET') ||
    req.path === '/api/checkout' ||
    req.path === '/api/webhooks/stripe' ||
    req.path === '/api/health' ||
    (req.path.startsWith('/api/orders/') && req.path.endsWith('/status'));
  if (!isDirectAllowed && (DIRECT_DOMAIN ? host === DIRECT_DOMAIN : true)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  next();
});

// Simple in-memory IP rate limiter for public write endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMinute: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const bucket = rateBuckets.get(ip);
    if (!bucket || bucket.resetAt < now) {
      rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    bucket.count++;
    if (bucket.count > maxPerMinute) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }
    next();
  };
}

// 1. Stripe Webhook MUST receive raw Buffer body before express.json()
app.post(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  (req, res) => {
    if (!stripe || !stripeWebhookSecret) {
      res.status(400).send('Stripe webhook is not configured.');
      return;
    }
    const sig = req.headers['stripe-signature'];
    if (typeof sig !== 'string') {
      res.status(400).send('Missing stripe-signature header');
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body as Buffer, sig, stripeWebhookSecret);
    } catch (err) {
      res.status(400).send(`Webhook signature verification failed: ${(err as Error).message}`);
      return;
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.orderId;
      if (orderId) {
        const details = session.customer_details;
        const shippingDetails = (
          session as unknown as {
            collected_information?: { shipping_details?: { address?: Stripe.Address | null } };
            shipping_details?: { address?: Stripe.Address | null };
          }
        );
        const addr =
          shippingDetails.collected_information?.shipping_details?.address ??
          shippingDetails.shipping_details?.address ??
          details?.address;
        const updated = updateOrder(orderId, {
          status: 'paid',
          stripeSessionId: session.id,
          customerEmail: details?.email || undefined,
          customerName: details?.name || undefined,
          shippingAddress: addr
            ? {
                line1: addr.line1,
                line2: addr.line2,
                city: addr.city,
                state: addr.state,
                postal_code: addr.postal_code,
                country: addr.country,
              }
            : undefined,
        });
        if (updated) {
          void notifyShopOfOrder(updated);
          void sendCustomerOrderConfirmation(updated);
        }
      }
    }

    res.json({ received: true });
  }
);

// JSON body parser for all other API routes (allow up to 8MB for multi-GPX + preview snapshot)
app.use(express.json({ limit: '8mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    stripeConfigured: Boolean(stripe),
    emailConfigured: isEmailConfigured(),
    currency: CURRENCY,
  });
});

// Public read-only feature defaults (used by shop, design, and admin modes)
app.get('/api/defaults', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ defaults: sanitizeDefaultsPatch(getAppDefaults()) });
});

// ==================== ETSY DESIGN CODE ENDPOINT (NO PAYMENT / NO PRICING) ====================
app.get('/api/etsy-config', (_req, res) => {
  res.json({
    etsyListingUrl: ETSY_LISTING_URL,
    brandName: BRAND_NAME,
  });
});

function sanitizeHealStrokes(raw: unknown): unknown[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cleaned = raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 500)
    .map((item, idx) => ({
      id: typeof item.id === 'string' ? item.id.slice(0, 64) : `heal-${idx}`,
      lat: Number(item.lat),
      lon: Number(item.lon),
      radiusMm: Number(item.radiusMm),
    }))
    .filter(
      (s) =>
        Number.isFinite(s.lat) &&
        Number.isFinite(s.lon) &&
        Number.isFinite(s.radiusMm) &&
        s.radiusMm > 0 &&
        s.radiusMm <= 50
    );
  return cleaned.length > 0 ? cleaned : undefined;
}

const VALID_MARKER_STYLES = new Set(['emboss', 'deboss', 'socket', 'hole']);
const VALID_MARKER_SHAPES = new Set(['circle', 'star', 'triangle', 'diamond', 'heart', 'cross']);

function sanitizeMarkers(raw: unknown): unknown[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cleaned = raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 100)
    .map((item, idx) => {
      const style =
        typeof item.style === 'string' && VALID_MARKER_STYLES.has(item.style)
          ? item.style
          : 'socket';
      const shape =
        typeof item.shape === 'string' && VALID_MARKER_SHAPES.has(item.shape)
          ? item.shape
          : 'circle';
      const label = typeof item.label === 'string' ? item.label.trim().slice(0, 40) : undefined;
      return {
        id: typeof item.id === 'string' ? item.id.slice(0, 64) : `marker-${idx}`,
        ...(label ? { label } : {}),
        lat: Number(item.lat),
        lon: Number(item.lon),
        style,
        shape,
        diameterMm: Math.max(1.5, Math.min(20, Number(item.diameterMm) || 3.0)),
        depthMm: Math.max(0.2, Math.min(10, Number(item.depthMm) || 1.5)),
      };
    })
    .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon));
  return cleaned.length > 0 ? cleaned : undefined;
}

app.post('/api/designs', rateLimit(20), (req, res) => {
  const body = req.body as Partial<StoredOrderRecord> & { honeypot?: string };
  if (body.honeypot && String(body.honeypot).trim() !== '') {
    res.json({ id: 'TF-0000', createdAt: new Date().toISOString() });
    return;
  }

  if (!body.bounds || !body.settings || !body.woodSpecies) {
    res.status(400).json({ error: 'Missing required map bounds, settings, or wood species.' });
    return;
  }

  const now = new Date().toISOString();
  const id = generateShortCode('TF');

  const record: StoredOrderRecord = {
    id,
    channel: 'etsy',
    status: 'design_saved',
    createdAt: now,
    updatedAt: now,
    customerName: (body.customerName || '').slice(0, 120),
    customerEmail: (body.customerEmail || '').slice(0, 160),
    engravingText: body.engravingText ? String(body.engravingText).slice(0, 140) : undefined,
    notes: body.notes ? String(body.notes).slice(0, 1000) : undefined,
    woodSpecies: String(body.woodSpecies),
    locationLabel: String(body.locationLabel || 'Custom Map').slice(0, 140),
    bounds: body.bounds,
    settings: body.settings,
    tracks: Array.isArray(body.tracks) ? body.tracks : [],
    healStrokes: sanitizeHealStrokes(body.healStrokes),
    markers: sanitizeMarkers(body.markers),
    previewDataUrl:
      typeof body.previewDataUrl === 'string' && body.previewDataUrl.startsWith('data:image/')
        ? body.previewDataUrl.slice(0, 600_000)
        : undefined,
  };

  insertOrder(record);
  if (NOTIFY_ON_ETSY_DESIGN) {
    void notifyShopOfOrder(record);
  }
  res.status(201).json({ id: record.id, createdAt: record.createdAt });
});

// ==================== DIRECT STOREFRONT & STRIPE CHECKOUT ENDPOINTS ====================
app.get('/api/store-config', (_req, res) => {
  res.json({
    fixedPriceCents: FIXED_PRICE_CENTS,
    currency: CURRENCY,
    shippingNote: SHIPPING_NOTE,
    stripeLive: Boolean(stripe),
  });
});

app.post('/api/checkout', rateLimit(15), async (req, res) => {
  const body = req.body as Partial<StoredOrderRecord> & { honeypot?: string; returnOrigin?: string };
  if (body.honeypot && String(body.honeypot).trim() !== '') {
    res.json({ orderId: 'ORD-0000', demoMode: true });
    return;
  }

  if (!body.bounds || !body.settings || !body.woodSpecies) {
    res.status(400).json({ error: 'Missing required map configuration.' });
    return;
  }
  if (!body.customerName?.trim() || !body.customerEmail?.includes('@')) {
    res.status(400).json({ error: 'Please enter a valid name and email address.' });
    return;
  }

  const now = new Date().toISOString();
  const orderId = generateShortCode('ORD');
  const record: StoredOrderRecord = {
    id: orderId,
    channel: 'direct',
    status: stripe ? 'pending_payment' : 'paid',
    createdAt: now,
    updatedAt: now,
    customerName: body.customerName.trim().slice(0, 120),
    customerEmail: body.customerEmail.trim().slice(0, 160),
    customerPhone: body.customerPhone ? String(body.customerPhone).slice(0, 40) : undefined,
    engravingText: body.engravingText ? String(body.engravingText).slice(0, 140) : undefined,
    notes: body.notes ? String(body.notes).slice(0, 1000) : undefined,
    woodSpecies: String(body.woodSpecies),
    locationLabel: String(body.locationLabel || 'Custom Map').slice(0, 140),
    bounds: body.bounds,
    settings: body.settings,
    tracks: Array.isArray(body.tracks) ? body.tracks : [],
    healStrokes: sanitizeHealStrokes(body.healStrokes),
    markers: sanitizeMarkers(body.markers),
    previewDataUrl:
      typeof body.previewDataUrl === 'string' && body.previewDataUrl.startsWith('data:image/')
        ? body.previewDataUrl.slice(0, 600_000)
        : undefined,
    amountCents: FIXED_PRICE_CENTS,
    currency: CURRENCY,
  };

  insertOrder(record);

  // If Stripe Secret Key is configured, create a real Stripe Checkout Session
  if (stripe) {
    try {
      const origin =
        process.env.DIRECT_PUBLIC_URL ||
        (body.returnOrigin && body.returnOrigin.startsWith('http')
          ? body.returnOrigin
          : `${req.protocol}://${req.get('host')}`);

      const framed = Boolean((body.settings as { shadowboxFrame?: boolean }).shadowboxFrame);
      const rawStockW = Number((body.settings as { outputSizeMm?: number }).outputSizeMm);
      const stockW = Number.isFinite(rawStockW) && rawStockW > 0 ? Math.round(rawStockW) : 135;
      const rawStockD = (body.settings as { outputDepthMm?: number }).outputDepthMm;
      const stockD =
        rawStockD !== undefined && Number.isFinite(Number(rawStockD)) && Number(rawStockD) > 0
          ? Math.round(Number(rawStockD))
          : stockW;
      const description = `${record.locationLabel} · ${stockW}×${stockD} mm ${record.woodSpecies} · ${
        framed ? 'Black Shadowbox Frame' : 'Unframed'
      }`;

      const shippingOptions: Stripe.Checkout.SessionCreateParams.ShippingOption[] = [];
      if (SHIPPING_CA_CENTS !== null && Number.isFinite(SHIPPING_CA_CENTS)) {
        shippingOptions.push({
          shipping_rate_data: {
            type: 'fixed_amount',
            fixed_amount: { amount: Math.max(0, SHIPPING_CA_CENTS), currency: CURRENCY.toLowerCase() },
            display_name: SHIPPING_CA_CENTS === 0 ? 'Free Tracked Shipping (Canada)' : 'Canada Tracked Shipping',
            delivery_estimate: {
              minimum: { unit: 'business_day', value: 5 },
              maximum: { unit: 'business_day', value: 9 },
            },
          },
        });
      }
      if (SHIPPING_US_CENTS !== null && Number.isFinite(SHIPPING_US_CENTS)) {
        shippingOptions.push({
          shipping_rate_data: {
            type: 'fixed_amount',
            fixed_amount: { amount: Math.max(0, SHIPPING_US_CENTS), currency: CURRENCY.toLowerCase() },
            display_name: SHIPPING_US_CENTS === 0 ? 'Free Tracked Shipping (USA)' : 'USA Tracked Shipping',
            delivery_estimate: {
              minimum: { unit: 'business_day', value: 7 },
              maximum: { unit: 'business_day', value: 12 },
            },
          },
        });
      }

      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        customer_email: record.customerEmail,
        shipping_address_collection: {
          allowed_countries: ['CA', 'US'],
        },
        ...(shippingOptions.length > 0 ? { shipping_options: shippingOptions } : {}),
        ...(STRIPE_AUTOMATIC_TAX ? { automatic_tax: { enabled: true } } : {}),
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: CURRENCY.toLowerCase(),
              unit_amount: FIXED_PRICE_CENTS,
              product_data: {
                name: `Custom Carved 3D Wood Terrain Map (${stockW}×${stockD} mm)`,
                description,
              },
            },
          },
        ],
        metadata: {
          orderId,
          woodSpecies: record.woodSpecies,
          locationLabel: record.locationLabel,
        },
        success_url: `${origin}/?order=${encodeURIComponent(orderId)}&paid=1`,
        cancel_url: `${origin}/?order=${encodeURIComponent(orderId)}&canceled=1`,
      });

      updateOrder(orderId, { stripeSessionId: session.id });
      res.status(201).json({ orderId, checkoutUrl: session.url, stripeLive: true });
      return;
    } catch (err) {
      res.status(502).json({ error: `Stripe checkout error: ${(err as Error).message}` });
      return;
    }
  }

  // Test/Demo fallback when STRIPE_SECRET_KEY is not yet set in .env
  void notifyShopOfOrder(record);
  void sendCustomerOrderConfirmation(record);
  res.status(201).json({ orderId, checkoutUrl: null, stripeLive: false });
});

// Safe public order confirmation status (returns non-PII summary only)
app.get('/api/orders/:id/status', (req, res) => {
  const order = getOrderById(req.params.id);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({
    id: order.id,
    channel: order.channel,
    status: order.status,
    locationLabel: order.locationLabel,
    woodSpecies: order.woodSpecies,
    shadowboxFrame: Boolean((order.settings as { shadowboxFrame?: boolean }).shadowboxFrame),
    createdAt: order.createdAt,
  });
});

// ==================== PRIVATE AUTHENTICATED ADMIN API ====================
app.get('/api/admin/me', (req, res) => {
  res.json({ authenticated: isAdminAuthenticated(req) });
});

app.post('/api/admin/login', rateLimit(10), (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Invalid admin password.' });
    return;
  }
  setAdminSessionCookie(res);
  res.json({ authenticated: true });
});

app.post('/api/admin/logout', (_req, res) => {
  clearAdminSessionCookie(res);
  res.json({ authenticated: false });
});

app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  const channel = typeof req.query.channel === 'string' ? req.query.channel : undefined;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  res.json({ orders: listOrders({ q, channel, status }) });
});

app.get('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const order = getOrderById(String(req.params.id));
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ order });
});

app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const status = req.body?.status as BackendOrderStatus | undefined;
  const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
  const updated = updateOrder(String(req.params.id), { status, notes });
  if (!updated) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ order: updated });
});

app.delete('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const deleted = deleteOrder(String(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/admin/orders/import', requireAdmin, (req, res) => {
  const body = req.body as Partial<StoredOrderRecord>;
  if (!body.bounds || !body.settings || !body.woodSpecies) {
    res.status(400).json({ error: 'Invalid order config payload.' });
    return;
  }
  const now = new Date().toISOString();
  const record: StoredOrderRecord = {
    id: body.id || generateShortCode('TF'),
    channel: body.channel === 'direct' ? 'direct' : 'etsy',
    status: body.status || 'design_saved',
    createdAt: body.createdAt || now,
    updatedAt: now,
    customerName: body.customerName || 'Imported Order',
    customerEmail: body.customerEmail || '',
    customerPhone: body.customerPhone,
    engravingText: body.engravingText,
    notes: body.notes,
    woodSpecies: body.woodSpecies,
    locationLabel: body.locationLabel || 'Custom Map',
    bounds: body.bounds,
    settings: body.settings,
    tracks: Array.isArray(body.tracks) ? body.tracks : [],
    healStrokes: sanitizeHealStrokes(body.healStrokes),
    markers: sanitizeMarkers(body.markers),
    previewDataUrl: body.previewDataUrl,
  };
  insertOrder(record);
  res.status(201).json({ order: record });
});

app.patch('/api/admin/defaults', requireAdmin, (req, res) => {
  const rawBody =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  const candidate =
    rawBody.patch && typeof rawBody.patch === 'object' && !Array.isArray(rawBody.patch)
      ? (rawBody.patch as Record<string, unknown>)
      : rawBody;
  const cleanPatch = sanitizeDefaultsPatch(candidate);
  if (Object.keys(cleanPatch).length === 0) {
    res.status(400).json({ error: 'No valid default settings provided.' });
    return;
  }
  const defaults = sanitizeDefaultsPatch(upsertAppDefaults(cleanPatch));
  res.json({ defaults });
});

app.delete('/api/admin/defaults', requireAdmin, (_req, res) => {
  clearAppDefaults();
  res.json({ defaults: {} });
});

app.delete('/api/admin/defaults/:key', requireAdmin, (req, res) => {
  const key = String(req.params.key || '').trim();
  const defaults = sanitizeDefaultsPatch(deleteAppDefault(key));
  res.json({ defaults });
});

// ==================== BUILT-IN STATIC SERVING BY HOSTNAME ====================
// Routes each subdomain strictly to its isolated build:
//   ETSY_DOMAIN   (e.g. design.yourdomain.com) -> dist-etsy
//   DIRECT_DOMAIN (e.g. shop.yourdomain.com)   -> dist-direct
//   ADMIN_DOMAIN  (e.g. admin.yourdomain.com)  -> dist-admin
const distEtsy = path.resolve(process.cwd(), 'dist-etsy');
const distDirect = path.resolve(process.cwd(), 'dist-direct');
const distAdmin = path.resolve(process.cwd(), 'dist-admin');

const etsyDomain = (process.env.ETSY_DOMAIN || '').trim().toLowerCase();
const adminDomain = (process.env.ADMIN_DOMAIN || '').trim().toLowerCase();
const etsyHostPrefix = (process.env.ETSY_HOST || 'design.').toLowerCase();
const adminHostPrefix = (process.env.ADMIN_HOST || 'admin.').toLowerCase();
const isProd = IS_PROD;

function resolveDistDir(req: express.Request): string | null {
  const host = (req.hostname || '').toLowerCase();
  if ((adminDomain && host === adminDomain) || host.startsWith(adminHostPrefix)) {
    return fs.existsSync(distAdmin) ? distAdmin : null;
  }
  if ((etsyDomain && host === etsyDomain) || host.startsWith(etsyHostPrefix)) {
    return fs.existsSync(distEtsy) ? distEtsy : null;
  }
  if (!isProd) {
    if (req.path.startsWith('/admin')) return fs.existsSync(distAdmin) ? distAdmin : null;
    if (req.path.startsWith('/etsy')) return fs.existsSync(distEtsy) ? distEtsy : null;
  }
  return fs.existsSync(distDirect) ? distDirect : null;
}

if (fs.existsSync(distEtsy) || fs.existsSync(distDirect) || fs.existsSync(distAdmin)) {
  // Mount explicit preview prefixes ONLY in local development (never in production)
  if (!isProd) {
    if (fs.existsSync(distEtsy)) app.use('/etsy', express.static(distEtsy));
    if (fs.existsSync(distDirect)) app.use('/direct', express.static(distDirect));
    if (fs.existsSync(distAdmin)) app.use('/admin', express.static(distAdmin));
  }

  // Hostname-based root serving (design.domain -> dist-etsy, admin.domain -> dist-admin, shop.domain -> dist-direct)
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    const dir = resolveDistDir(req);
    if (!dir) {
      next();
      return;
    }
    express.static(dir)(req, res, () => {
      res.sendFile(path.join(dir, 'index.html'));
    });
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`${BRAND_NAME} server listening on http://0.0.0.0:${PORT}`);
  console.log(`  Stripe Checkout: ${stripe ? 'LIVE/CONFIGURED' : 'DEMO MODE (set STRIPE_SECRET_KEY)'}`);
  console.log(`  Fixed Price:     ${(FIXED_PRICE_CENTS / 100).toFixed(2)} ${CURRENCY}`);
});
