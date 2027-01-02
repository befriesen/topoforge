import type { SavedFeatureDefaults } from '../defaults';
import type {
  CustomerOrder,
  DemHealStroke,
  GeoBounds,
  GpxTrack,
  MapMarker,
  ModelSettings,
  OrderStatus,
  StoreConfig,
  WoodSpeciesId,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

// ==================== SHARED FEATURE DEFAULTS (READ-ONLY PUBLIC) ====================
export async function fetchFeatureDefaults(): Promise<{ defaults: SavedFeatureDefaults }> {
  return apiJson('/api/defaults', { cache: 'no-store' });
}

// ==================== ETSY DESIGN CODE API ====================
export async function fetchEtsyConfig(): Promise<{ etsyListingUrl: string; brandName: string }> {
  return apiJson('/api/etsy-config');
}

export async function submitEtsyDesign(payload: {
  customerName?: string;
  engravingText?: string;
  notes?: string;
  honeypot?: string;
  woodSpecies: WoodSpeciesId;
  locationLabel: string;
  bounds: GeoBounds;
  settings: ModelSettings;
  tracks: GpxTrack[];
  healStrokes?: DemHealStroke[];
  markers?: MapMarker[];
  previewDataUrl?: string;
}): Promise<{ id: string; createdAt: string }> {
  return apiJson('/api/designs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ==================== DIRECT STOREFRONT & STRIPE API ====================
export async function fetchStoreConfig(): Promise<StoreConfig> {
  return apiJson('/api/store-config');
}

export async function submitDirectCheckout(payload: {
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  engravingText?: string;
  notes?: string;
  honeypot?: string;
  woodSpecies: WoodSpeciesId;
  locationLabel: string;
  bounds: GeoBounds;
  settings: ModelSettings;
  tracks: GpxTrack[];
  healStrokes?: DemHealStroke[];
  markers?: MapMarker[];
  previewDataUrl?: string;
}): Promise<{ orderId: string; checkoutUrl: string | null; stripeLive: boolean }> {
  return apiJson('/api/checkout', {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      returnOrigin: window.location.origin,
    }),
  });
}

export async function fetchPublicOrderStatus(orderId: string): Promise<{
  id: string;
  channel: string;
  status: OrderStatus;
  locationLabel: string;
  woodSpecies: WoodSpeciesId;
  shadowboxFrame: boolean;
  createdAt: string;
}> {
  return apiJson(`/api/orders/${encodeURIComponent(orderId)}/status`);
}

// ==================== PRIVATE ADMIN API ====================
export async function adminCheckSession(): Promise<{ authenticated: boolean }> {
  return apiJson('/api/admin/me');
}

export async function adminLogin(password: string): Promise<{ authenticated: boolean }> {
  return apiJson('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function adminLogout(): Promise<void> {
  await apiJson('/api/admin/logout', { method: 'POST' });
}

export async function adminListOrders(filters?: {
  q?: string;
  channel?: string;
  status?: string;
}): Promise<{ orders: CustomerOrder[] }> {
  const params = new URLSearchParams();
  if (filters?.q) params.set('q', filters.q);
  if (filters?.channel && filters.channel !== 'all') params.set('channel', filters.channel);
  if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
  const qs = params.toString();
  return apiJson(`/api/admin/orders${qs ? `?${qs}` : ''}`);
}

export async function adminUpdateOrder(
  id: string,
  patch: { status?: OrderStatus; notes?: string }
): Promise<{ order: CustomerOrder }> {
  return apiJson(`/api/admin/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function adminDeleteOrder(id: string): Promise<void> {
  await apiJson(`/api/admin/orders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function adminImportOrder(order: CustomerOrder): Promise<{ order: CustomerOrder }> {
  return apiJson('/api/admin/orders/import', {
    method: 'POST',
    body: JSON.stringify(order),
  });
}

export async function adminSaveDefaults(
  patch: SavedFeatureDefaults
): Promise<{ defaults: SavedFeatureDefaults }> {
  return apiJson('/api/admin/defaults', {
    method: 'PATCH',
    body: JSON.stringify({ patch }),
  });
}

export async function adminResetDefaults(): Promise<{ defaults: SavedFeatureDefaults }> {
  return apiJson('/api/admin/defaults', {
    method: 'DELETE',
  });
}
