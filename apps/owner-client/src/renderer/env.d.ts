import type { OwnerApi } from '../shared/api.ts';

declare global {
  interface Window {
    /** The preload's narrow API (src/preload/index.ts); nothing else reaches the main process */
    owner: OwnerApi;
  }
}
