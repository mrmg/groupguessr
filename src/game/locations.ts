/**
 * Picks each round's location: a random seed from the curated list, moved up
 * to 20 km, then the nearest outdoor Google-captured panorama that looks like
 * a road (not a plaza, park path or indoor space).
 */
import { EARTH_RADIUS_M, type LatLng } from '../geo/geo';
import seeds from '../data/seeds.json';
import type { PickedLocation } from './hub';

export interface Seed {
  lat: number;
  lng: number;
  country: string;
  note: string;
}

export const SEEDS: readonly Seed[] = seeds;
const JITTER_KM = 20;
const SEARCH_RADIUS_M = 5000;
const MAX_TRIES = 12;

/** A uniformly random point within `km` of `c`. */
export function jitter(c: LatLng, km: number, rand: () => number = Math.random): LatLng {
  const d = (km * 1000 * Math.sqrt(rand())) / EARTH_RADIUS_M; // angular distance
  const bearing = rand() * 2 * Math.PI;
  const lat1 = (c.lat * Math.PI) / 180;
  const lng1 = (c.lng * Math.PI) / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing));
  const lng2 = lng1 + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  let lng = (lng2 * 180) / Math.PI;
  if (lng > 180) lng -= 360;
  else if (lng < -180) lng += 360;
  return { lat: (lat2 * 180) / Math.PI, lng };
}

export interface LinkLike {
  heading?: number | null;
  description?: string | null;
}

/**
 * Car-captured road panoramas link to neighbours along the road and the links
 * carry the road's name. Plazas, footpaths and walking tours usually don't.
 */
export function looksLikeRoad(links: readonly (LinkLike | null)[] | null | undefined): boolean {
  if (!links || links.length < 2) return false;
  return links.some((l) => !!l?.description?.trim());
}

/** Start facing along the road; any direction if there are no links. */
export function roadHeading(links: readonly (LinkLike | null)[] | null | undefined, rand: () => number = Math.random): number {
  const h = links?.find((l) => typeof l?.heading === 'number')?.heading;
  return typeof h === 'number' ? h : rand() * 360;
}

/** Look up a round location with the Maps API. Panorama metadata lookups are not billed as Dynamic Street View. */
export async function pickRoundLocation(rand: () => number = Math.random): Promise<PickedLocation> {
  const svc = new google.maps.StreetViewService();
  let fallback: PickedLocation | null = null;
  for (let i = 0; i < MAX_TRIES; i++) {
    const seed = SEEDS[Math.floor(rand() * SEEDS.length)]!;
    try {
      const { data } = await svc.getPanorama({
        location: jitter(seed, JITTER_KM, rand),
        radius: SEARCH_RADIUS_M,
        sources: [google.maps.StreetViewSource.GOOGLE, google.maps.StreetViewSource.OUTDOOR],
        preference: google.maps.StreetViewPreference.NEAREST,
      });
      const loc = data.location;
      if (!loc?.pano || !loc.latLng) continue;
      const picked = {
        panoId: loc.pano,
        latLng: { lat: loc.latLng.lat(), lng: loc.latLng.lng() },
        heading: roadHeading(data.links, rand),
      };
      if (looksLikeRoad(data.links)) return picked;
      fallback ??= picked;
    } catch {
      /* no panorama near this seed: try another */
    }
  }
  if (fallback) return fallback;
  throw new Error('Couldn’t find a Street View spot. Check the Maps key allows the Maps JavaScript API, then try again.');
}
