import type { CustomerOrder, OrderStatus } from '../types';

const STORAGE_KEY = 'topoforge_cnc_orders_v1';

/**
 * Modular OrderStore interface.
 * Uses localStorage in the client-side prototype; swap in a REST/Firestore
 * implementation when moving to a hosted customer-facing backend.
 */
export interface OrderStore {
  listOrders(): CustomerOrder[];
  saveOrder(order: CustomerOrder): CustomerOrder[];
  updateOrderStatus(id: string, status: OrderStatus): CustomerOrder[];
  deleteOrder(id: string): CustomerOrder[];
}

export function generateOrderId(): string {
  const now = new Date();
  const yr = now.getFullYear().toString().slice(-2);
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `TF-${yr}${mo}${day}-${rand}`;
}

export class LocalOrderStore implements OrderStore {
  listOrders(): CustomerOrder[] {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as CustomerOrder[]) : [];
    } catch {
      return [];
    }
  }

  private persist(orders: CustomerOrder[]): CustomerOrder[] {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(orders));
    } catch {
      // If quota exceeded due to preview images, strip oldest preview images and retry
      const trimmed = orders.map((o, i) => (i > 4 ? { ...o, previewDataUrl: undefined } : o));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      return trimmed;
    }
    return orders;
  }

  saveOrder(order: CustomerOrder): CustomerOrder[] {
    const next = [order, ...this.listOrders()];
    return this.persist(next);
  }

  updateOrderStatus(id: string, status: OrderStatus): CustomerOrder[] {
    const next = this.listOrders().map((o) => (o.id === id ? { ...o, status } : o));
    return this.persist(next);
  }

  deleteOrder(id: string): CustomerOrder[] {
    const next = this.listOrders().filter((o) => o.id !== id);
    return this.persist(next);
  }
}

export const orderStore: OrderStore = new LocalOrderStore();
