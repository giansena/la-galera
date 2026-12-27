/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** Base de la API; por defecto `/api` (mismo origen). */
  readonly VITE_API_BASE?: string
}
