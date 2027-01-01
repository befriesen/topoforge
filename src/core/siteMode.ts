export type SiteMode = 'etsy' | 'direct' | 'admin' | 'static';

const rawMode = (import.meta.env.VITE_SITE_MODE as string | undefined) || 'static';

export const SITE_MODE: SiteMode =
  rawMode === 'etsy' || rawMode === 'direct' || rawMode === 'admin' ? rawMode : 'static';

/** True ONLY on the Etsy companion build (zero pricing, zero checkout, zero STL, zero links to direct store) */
export const IS_ETSY_SITE = SITE_MODE === 'etsy';

/** True ONLY on the Direct Storefront build (Stripe Checkout, zero STL, zero admin routes) */
export const IS_DIRECT_SITE = SITE_MODE === 'direct';

/** True ONLY on the Private Admin Workshop build (authenticated Orders queue + 400x400 STL export) */
export const IS_ADMIN_SITE = SITE_MODE === 'admin';

/** True on standalone static preview builds (e.g., GitHub Pages) */
export const IS_STATIC_SITE = SITE_MODE === 'static';

/** Customizable storefront brand name (override via VITE_BRAND_NAME) */
export const BRAND_NAME =
  (import.meta.env.VITE_BRAND_NAME as string | undefined) || 'Topo by Friesen Gear';
