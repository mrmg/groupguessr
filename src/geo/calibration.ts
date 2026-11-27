/**
 * The single place where Street View zoom is turned into a field of view.
 *
 * Google documents zoom 0 as a 180° field of view, halving with each zoom level,
 * so the starting assumption is: horizontal fov = 180 / 2^zoom.
 *
 * If the calibration check (open the game with `?debug`) shows markers drifting
 * across the scenery while zooming, tune it here: either change BASE_FOV_AT_ZOOM0
 * or the default scale. The debug overlay lets you try a scale live with [ and ]
 * and stores it in localStorage under FOV_SCALE_KEY.
 */
export const BASE_FOV_AT_ZOOM0 = 180;
export const DEFAULT_FOV_SCALE = 1;
export const MIN_FOV = 1;
export const MAX_FOV = 170;
export const FOV_SCALE_KEY = 'gg.fovScale';

export function fovForZoom(zoom: number, scale = DEFAULT_FOV_SCALE): number {
  const fov = (BASE_FOV_AT_ZOOM0 / 2 ** zoom) * scale;
  return Math.min(MAX_FOV, Math.max(MIN_FOV, fov));
}

let cachedScale: number | null = null;

/** Scale chosen in the debug overlay, if any. Safe outside the browser. */
export function currentFovScale(): number {
  if (cachedScale === null) cachedScale = loadFovScale();
  return cachedScale;
}

function loadFovScale(): number {
  try {
    const raw = globalThis.localStorage?.getItem(FOV_SCALE_KEY);
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0.2 && n < 5 ? n : DEFAULT_FOV_SCALE;
  } catch {
    return DEFAULT_FOV_SCALE;
  }
}

export function saveFovScale(scale: number | null): void {
  cachedScale = scale ?? DEFAULT_FOV_SCALE;
  try {
    if (scale == null) globalThis.localStorage?.removeItem(FOV_SCALE_KEY);
    else globalThis.localStorage?.setItem(FOV_SCALE_KEY, String(scale));
  } catch {
    /* storage blocked: the scale just won't persist */
  }
}
