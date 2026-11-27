/**
 * Loads the Google Maps JavaScript API with the key the host pasted.
 * The key never lives in the repo or the build: it arrives at runtime.
 */
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';

let loading: Promise<void> | null = null;
let loadedKey: string | null = null;
const authFailures = new Set<() => void>();

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

/** Called by Google when the key is rejected (wrong key, referrer not allowed, API not enabled, billing off). */
export function onMapsAuthFailure(cb: () => void): () => void {
  authFailures.add(cb);
  return () => authFailures.delete(cb);
}

export function loadMaps(key: string): Promise<void> {
  if (loading) {
    if (key !== loadedKey) return Promise.reject(new Error('Maps is already loaded with a different key. Reload the page to use another key.'));
    return loading;
  }
  loadedKey = key;
  window.gm_authFailure = () => {
    for (const cb of authFailures) cb();
  };
  setOptions({ key, v: 'weekly' });
  loading = Promise.all([importLibrary('core'), importLibrary('streetView'), importLibrary('maps')]).then(() => undefined);
  loading.catch(() => {
    loading = null;
    loadedKey = null;
  });
  return loading;
}
