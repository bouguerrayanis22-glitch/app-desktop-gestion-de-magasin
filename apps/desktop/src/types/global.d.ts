import type { MagasinApi } from '../../electron/preload'

declare global {
  interface Window {
    magasin: MagasinApi
  }
}

export {}
