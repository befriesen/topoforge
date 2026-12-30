/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

declare module 'maplibre-gl/dist/maplibre-gl-worker.mjs?url' {
  const src: string;
  export default src;
}
