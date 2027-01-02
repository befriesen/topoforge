import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type OrderChannel = 'etsy' | 'direct';
export type BackendOrderStatus =
  | 'design_saved'
  | 'pending_payment'
  | 'paid'
  | 'milling'
  | 'shipped'
  | 'completed';

export interface StoredOrderRecord {
  id: string;
  channel: OrderChannel;
  status: BackendOrderStatus;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  shippingAddress?: Record<string, string | null> | null;
  engravingText?: string;
  notes?: string;
  woodSpecies: string;
  locationLabel: string;
  bounds: { north: number; south: number; east: number; west: number };
  settings: Record<string, unknown>;
  tracks: unknown[];
  healStrokes?: unknown[];
  markers?: unknown[];
  previewDataUrl?: string;
  stripeSessionId?: string;
  amountCents?: number;
  currency?: string;
}

const DB_PATH = process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'topoforge.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    customer_name TEXT NOT NULL DEFAULT '',
    customer_email TEXT NOT NULL DEFAULT '',
    customer_phone TEXT,
    shipping_address_json TEXT,
    engraving_text TEXT,
    notes TEXT,
    wood_species TEXT NOT NULL,
    location_label TEXT NOT NULL,
    bounds_json TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    tracks_json TEXT NOT NULL DEFAULT '[]',
    heal_strokes_json TEXT,
    markers_json TEXT,
    preview_data_url TEXT,
    stripe_session_id TEXT,
    amount_cents INTEGER,
    currency TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_orders_channel ON orders(channel);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
  CREATE TABLE IF NOT EXISTS app_defaults (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

// Safe migrations for existing SQLite databases
try {
  db.exec('ALTER TABLE orders ADD COLUMN heal_strokes_json TEXT');
} catch {
  // Column already exists
}
try {
  db.exec('ALTER TABLE orders ADD COLUMN markers_json TEXT');
} catch {
  // Column already exists
}

// Unambiguous uppercase alphanumeric alphabet (no 0/O, 1/I/L) for easy Etsy Personalization typing
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateShortCode(prefix: 'TF' | 'ORD'): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = '';
    const bytes = crypto.randomBytes(5);
    for (let i = 0; i < 4; i++) {
      suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    const candidate = `${prefix}-${suffix}`;
    const existing = db.prepare('SELECT id FROM orders WHERE id = ?').get(candidate);
    if (!existing) return candidate;
  }
  return `${prefix}-${Date.now().toString(36).slice(-5).toUpperCase()}`;
}

interface RawRow {
  id: string;
  channel: OrderChannel;
  status: BackendOrderStatus;
  created_at: string;
  updated_at: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  shipping_address_json: string | null;
  engraving_text: string | null;
  notes: string | null;
  wood_species: string;
  location_label: string;
  bounds_json: string;
  settings_json: string;
  tracks_json: string;
  heal_strokes_json: string | null;
  markers_json: string | null;
  preview_data_url: string | null;
  stripe_session_id: string | null;
  amount_cents: number | null;
  currency: string | null;
}

function hydrateRow(row: RawRow): StoredOrderRecord {
  return {
    id: row.id,
    channel: row.channel,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone || undefined,
    shippingAddress: row.shipping_address_json ? JSON.parse(row.shipping_address_json) : null,
    engravingText: row.engraving_text || undefined,
    notes: row.notes || undefined,
    woodSpecies: row.wood_species,
    locationLabel: row.location_label,
    bounds: JSON.parse(row.bounds_json),
    settings: JSON.parse(row.settings_json),
    tracks: JSON.parse(row.tracks_json),
    healStrokes: row.heal_strokes_json ? JSON.parse(row.heal_strokes_json) : undefined,
    markers: row.markers_json ? JSON.parse(row.markers_json) : undefined,
    previewDataUrl: row.preview_data_url || undefined,
    stripeSessionId: row.stripe_session_id || undefined,
    amountCents: row.amount_cents ?? undefined,
    currency: row.currency || undefined,
  };
}

export function insertOrder(record: StoredOrderRecord): StoredOrderRecord {
  db.prepare(
    `INSERT OR REPLACE INTO orders (
      id, channel, status, created_at, updated_at,
      customer_name, customer_email, customer_phone, shipping_address_json,
      engraving_text, notes, wood_species, location_label,
      bounds_json, settings_json, tracks_json, heal_strokes_json, markers_json, preview_data_url,
      stripe_session_id, amount_cents, currency
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.channel,
    record.status,
    record.createdAt,
    record.updatedAt,
    record.customerName || '',
    record.customerEmail || '',
    record.customerPhone ?? null,
    record.shippingAddress ? JSON.stringify(record.shippingAddress) : null,
    record.engravingText ?? null,
    record.notes ?? null,
    record.woodSpecies,
    record.locationLabel,
    JSON.stringify(record.bounds),
    JSON.stringify(record.settings),
    JSON.stringify(record.tracks || []),
    Array.isArray(record.healStrokes) && record.healStrokes.length > 0
      ? JSON.stringify(record.healStrokes)
      : null,
    Array.isArray(record.markers) && record.markers.length > 0
      ? JSON.stringify(record.markers)
      : null,
    record.previewDataUrl ?? null,
    record.stripeSessionId ?? null,
    record.amountCents ?? null,
    record.currency ?? null
  );
  return record;
}

export function getOrderById(id: string): StoredOrderRecord | null {
  const row = db
    .prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?)')
    .get(id.trim()) as RawRow | undefined;
  return row ? hydrateRow(row) : null;
}

export function listOrders(filters?: {
  q?: string;
  channel?: string;
  status?: string;
}): StoredOrderRecord[] {
  const where: string[] = [];
  const params: Array<string> = [];

  if (filters?.channel && (filters.channel === 'etsy' || filters.channel === 'direct')) {
    where.push('channel = ?');
    params.push(filters.channel);
  }
  if (filters?.status && filters.status !== 'all') {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters?.q && filters.q.trim()) {
    const like = `%${filters.q.trim()}%`;
    where.push(
      '(id LIKE ? OR customer_name LIKE ? OR customer_email LIKE ? OR location_label LIKE ? OR engraving_text LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const sql = `SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 200`;
  const rows = db.prepare(sql).all(...params) as unknown as RawRow[];
  return rows.map(hydrateRow);
}

export function updateOrder(
  id: string,
  patch: {
    status?: BackendOrderStatus;
    notes?: string;
    stripeSessionId?: string;
    shippingAddress?: Record<string, string | null> | null;
    customerEmail?: string;
    customerName?: string;
  }
): StoredOrderRecord | null {
  const existing = getOrderById(id);
  if (!existing) return null;

  const updated: StoredOrderRecord = {
    ...existing,
    status: patch.status ?? existing.status,
    notes: patch.notes !== undefined ? patch.notes : existing.notes,
    stripeSessionId: patch.stripeSessionId ?? existing.stripeSessionId,
    shippingAddress:
      patch.shippingAddress !== undefined ? patch.shippingAddress : existing.shippingAddress,
    customerEmail: patch.customerEmail || existing.customerEmail,
    customerName: patch.customerName || existing.customerName,
    updatedAt: new Date().toISOString(),
  };

  return insertOrder(updated);
}

export function deleteOrder(id: string): boolean {
  const res = db.prepare('DELETE FROM orders WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function getAppDefaults(): Record<string, unknown> {
  const rows = db.prepare('SELECT key, value_json FROM app_defaults').all() as unknown as Array<{
    key: string;
    value_json: string;
  }>;
  const out: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      out[row.key] = JSON.parse(row.value_json);
    } catch {
      // ignore corrupted rows
    }
  }
  return out;
}

export function upsertAppDefaults(patch: Record<string, unknown>): Record<string, unknown> {
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO app_defaults (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  );
  db.exec('BEGIN');
  try {
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        stmt.run(key, JSON.stringify(value), now);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getAppDefaults();
}

export function deleteAppDefault(key: string): Record<string, unknown> {
  db.prepare('DELETE FROM app_defaults WHERE key = ?').run(key);
  return getAppDefaults();
}

export function clearAppDefaults(): void {
  db.prepare('DELETE FROM app_defaults').run();
}
