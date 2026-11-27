export interface LatLng {
  lat: number;
  lng: number;
}

export const EARTH_RADIUS_M = 6_371_008.8;
const D2R = Math.PI / 180;

/** Equirectangular offset of `p` from `origin` in metres (x east, y north). Fine at street scale. */
export function toLocalMetres(origin: LatLng, p: LatLng): { x: number; y: number } {
  let dLng = p.lng - origin.lng;
  if (dLng > 180) dLng -= 360;
  else if (dLng < -180) dLng += 360;
  const midLat = ((origin.lat + p.lat) / 2) * D2R;
  return {
    x: dLng * D2R * Math.cos(midLat) * EARTH_RADIUS_M,
    y: (p.lat - origin.lat) * D2R * EARTH_RADIUS_M,
  };
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * D2R;
  const dLng = (b.lng - a.lng) * D2R;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLng / 2) ** 2;
  return (2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)))) / 1000;
}

/** Shortest signed turn from `from` to `to`, in (-180, 180]. */
export function angleDiffDeg(from: number, to: number): number {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}

export function normHeading(h: number): number {
  const n = h % 360;
  return n < 0 ? n + 360 : n === 360 ? 0 : n + 0;
}
