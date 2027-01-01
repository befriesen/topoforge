# Topo by Friesen Gear — Agent Instructions (`AGENTS.md`)

Topo by Friesen Gear (repo `befriesen/topoforge`) is a browser-based CNC wood terrain & GPX-to-STL configurator with a 3-way split storefront/admin architecture.
- **Repository:** `https://github.com/befriesen/topoforge`
- **Live static preview:** `https://befriesen.github.io/topoforge/` (Shop/Admin view: `#shop`; configure `ADMIN_PASSWORD` / `VITE_SHOP_PASSCODE_HASH` in prod)

---

## 1. Hard Invariants (Never Violate)

1. **Zero Customer STL Access:** Customers must **never** be able to download or access raw STL buffers. Production STL generation (`includeStlBuffers: true`) and binary export (`src/core/mesh/exportStl.ts`) are strictly gated behind `appMode === 'shop'` and `IS_ADMIN_SITE || IS_STATIC_SITE`. Customers export/submit order configs (`.topoforge.json` or API payloads) containing bounds, settings, heal strokes, and raw GPX XML.
2. **Etsy Policy Isolation (`SITE_MODE=etsy`):** `dist-etsy` must contain **zero** pricing, checkout buttons, Stripe references, or links to the direct storefront (`IS_ETSY_SITE` only generates a `TF-XXXX` personalization code).
3. **CNC Stock & Machining Specs:**
   - Stock footprint: default `135 × 135 mm` hardwood (`walnut`, `maple`, `cherry`, `oak`), adjustable via numeric inputs (square or non-square `50–2000 mm` / up to `2 m`) in admin mode with saveable defaults and selectable size presets for shop & design modes; `6 mm` base thickness, **`15.5 mm` max carved relief cap**.
   - Tooling reference: `1/8"` (`3.175 mm`) roughing end mill + `0.3 mm` `30°` V-bit finishing/engraving tool.
   - Vertical exaggeration: **uncapped** except by `maxPossibleExaggeration` (the maximum exaggeration that fits within `maxReliefMm`, default `15.5 mm`); defaults to **`1.5×`** unless `1.5×` exceeds `maxPossibleExaggeration`, in which case it uses `maxPossibleExaggeration` (applied on initial load, search/preset selection, and GPX upload/auto-frame — **never** overwrite exaggeration when the user manually drags/resizes/rotates the selection box).
   - Defaults: **Neutral** matte high-contrast preview (`materialMode = 'neutral'`), DEM smoothing `Off` (`0`), Auto-despike `Off`, Black shadowbox frame `On`, GPX raised ridge `2.0 mm` wide (`1.5 mm` min) × `2.0 mm` high with rounded crown & bottom fillet (plus optional center **paint-pen groove** profile, `1.0 mm` wide × `0.5 mm` deep defaults), GPX route smoothing **`1`** (`Off–10`).
   - Direct shop pricing: default **`100 USD`** (`FIXED_PRICE_CENTS=10000`, `CURRENCY=USD`) with **free shipping in the USA and Canada** (`SHIPPING_US_CENTS=0`, `SHIPPING_CA_CENTS=0`).
   - Bottom label plaque: **true vector Bezier geometry** (never rasterized heightfields) — CAM software handles V-carving directly from clean vector walls and flat floors. Plaque width fits text width + margin (`5.0 mm` min cap height).
   - Exported STL meshes must remain **100% watertight 2-manifold** solids (0 unmatched edges, 0 duplicate directed half-edges).

---

## 2. Workflow & Token-Efficiency Rules

- **Version badge on every app push:** Whenever pushing an app/UI/code update, increment `"version"` in `package.json` (injected via `__APP_VERSION__` in `vite.config.ts` into the bottom-right `.app-version-badge`), deploy to `gh-pages`, and **always state the new version number in your response**.
- **Skip routine browser inspections:** Do **not** spin up a local preview server or browser subagent to verify routine UI/code changes unless explicitly asked or debugging an elusive WebGL/MapLibre bug. Build, push, and let the user test live on GitHub Pages.
- **Build command discipline:**
  - During rapid iteration for GitHub Pages: run `npm run build` (`tsc -b && vite build` → `dist/`) to save time and log tokens.
  - Before major milestones or Hostinger VPS deployment: run `npm run build:all` (`dist-etsy`, `dist-direct`, `dist-admin`).
- **GitHub Pages deploy one-liner** (from repo root after `npm run build`):
  ```bash
  TMPDIR=$(mktemp -d) && cp -r dist/. "$TMPDIR"/ && touch "$TMPDIR/.nojekyll" && git -C "$TMPDIR" init -b gh-pages && git -C "$TMPDIR" add -A && git -C "$TMPDIR" commit -m "Deploy TopoForge vX.Y.Z to GitHub Pages" && git -C "$TMPDIR" remote add origin "$(git remote get-url origin)" && git -C "$TMPDIR" push --force origin gh-pages && rm -rf "$TMPDIR"
  ```

---

## 3. Architecture & File Map

- **Two-stage user flow:**
  1. **Framing workspace (`App.tsx`):** 3D tilted MapLibre region selector (`MapPane.tsx`) + fast `120×120` 30 m AWS Terrarium preview (`Preview3DPane.tsx`) + left `ControlSidebar.tsx` (section order: *Wood & frame* → *GPX trail* → *Terrain & relief* → *Bottom label* → shop-only *CNC stock & mesh*). Primary CTA is **Generate detailed model** (no direct Submit Order on the fast preview screen).
  2. **Detailed Model & Touchups (`DetailedModelView.tsx`):** Full-screen high-res (`350×350` customer / `400×400` shop, 1 m LiDAR where available) 3D viewport with **Auto-despike**, **Spot healing brush** (`DemHealStroke[]` raycast-painted on the mesh and saved with orders), finish/relief/route/label fine-tuning, and the **Submit custom order** / **Save design for Etsy** / **Order & pay** (or shop **Export binary STL**) CTA.
- **Elevation pipeline (`src/core/elevation/`):**
  - `CompositeElevationProvider.ts`: fast preview forces `terrarium`; detailed/production auto-selects **Canada 1 m NRCan HRDEM** (`NrcanHrdemElevationProvider.ts`) or **US 1 m USGS 3DEP** (`Usgs3depElevationProvider.ts`) with global **AWS Terrarium** (`TerrariumElevationProvider.ts`) fallback.
  - `src/core/geoRotation.ts`: fetches `√2` circumscribed bounds so rotation resampling (`-180°..180°`) runs in memory in `< 4 ms`.
- **Mesh & Web Worker pipeline (`src/core/mesh/`):**
  - `demRepair.ts`: 2-pass median-outlier Auto-Despike + geographic Spot Healing Brush.
  - `terrainProcessor.ts`: relief scaling, water flattening, 3-sided beveled plaque cutout, GPX ribbon trigger.
  - `gpxRibbon.ts`: Catmull-Rom / Chaikin spline-swept 15-point cross-section watertight GPX ridge shell.
  - `labelVectorCore.ts` & `labelVector.ts`: `opentype.js` + `polygon-clipping` Bezier glyph extraction (`0.012 mm` high-res chord tolerance) using bundled TTFs in `src/assets/fonts/` (`inter-700.ttf`, `playfair-display-700.ttf`, `arvo-700.ttf`, `jetbrains-mono-700.ttf`).
  - `plaqueVectorMesh.ts`: `earcut` triangulation (with oblique hole-bridge rotation + 2 µm pinch-vertex separation + conformal 4-corner border fans) for 100% 2-manifold engraved text.
  - `buildSolidMesh.ts`, `meshWorker.ts`, `meshWorkerClient.ts`, `exportStl.ts`.
- **Split-site modes & backend (`src/core/siteMode.ts`, `server/`, `Caddyfile`, `DEPLOYMENT.md`):**
  - `VITE_SITE_MODE`: `static` (GitHub Pages), `etsy` (`design.yourdomain.com`), `direct` (`shop.yourdomain.com` w/ Stripe Checkout), `admin` (`admin.yourdomain.com` w/ SQLite orders queue + `400×400` STL export).

---

## 4. Known Technical Gotchas

- **MapLibre GL v6 + Vite worker:** `maplibre-gl` v6 requires explicit worker URL wiring (`import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'; maplibregl.setWorkerUrl(maplibreWorkerUrl);` in `MapPane.tsx`) and `map.on('style.load', ...)` — without this, 3D terrain and GeoJSON selection layers silently fail.
- **MapLibre CSS specificity:** Keep `.map-pane .maplibregl-ctrl-top-left` scoped under `.map-pane` in `src/styles/app.css` so LightningCSS production minification preserves the `top: 96px` offset below the basemap pill bar.
- **Dual `Preview3DPane` snapshot refs:** The main workspace `Preview3DPane` stays mounted underneath `DetailedModelView`. Keep `snapshotCaptureRef` and `detailedSnapshotRef` separate in `App.tsx` so closing `DetailedModelView` does not null out the main viewport's snapshot callback.
