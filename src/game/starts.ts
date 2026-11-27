/**
 * Milestone 1 only: a handful of well-covered streets for the "New spot" button.
 * Milestone 2 replaces this with the curated seed list and round picking.
 */
import type { LatLng } from '../geo/geo';
import type { StartSpot } from './protocol';

export const SPIKE_SPOTS: readonly LatLng[] = [
  { lat: 48.85837, lng: 2.29448 }, // Paris
  { lat: 41.89021, lng: 12.49223 }, // Rome
  { lat: 40.758, lng: -73.9855 }, // New York
  { lat: 35.65952, lng: 139.70055 }, // Tokyo
  { lat: 52.37302, lng: 4.89258 }, // Amsterdam
  { lat: -33.85678, lng: 151.21528 }, // Sydney
  { lat: 55.94861, lng: -3.19995 }, // Edinburgh
  { lat: 38.71065, lng: -9.13627 }, // Lisbon
  { lat: 59.32932, lng: 18.06858 }, // Stockholm
  { lat: 19.43261, lng: -99.13321 }, // Mexico City
  { lat: -34.60372, lng: -58.38159 }, // Buenos Aires
  { lat: 1.28437, lng: 103.85094 }, // Singapore
  { lat: 43.65348, lng: -79.38393 }, // Toronto
  { lat: -33.92487, lng: 18.42406 }, // Cape Town
];

/** Find an outdoor Google-captured panorama near a random spot. Lookups are not billed as Dynamic Street View. */
export async function findStart(tries = 5): Promise<StartSpot> {
  const svc = new google.maps.StreetViewService();
  for (let i = 0; i < tries; i++) {
    const spot = SPIKE_SPOTS[Math.floor(Math.random() * SPIKE_SPOTS.length)]!;
    try {
      const { data } = await svc.getPanorama({
        location: spot,
        radius: 1000,
        sources: [google.maps.StreetViewSource.GOOGLE, google.maps.StreetViewSource.OUTDOOR],
        preference: google.maps.StreetViewPreference.NEAREST,
      });
      const loc = data.location;
      if (loc?.pano && loc.latLng) return { panoId: loc.pano, latLng: { lat: loc.latLng.lat(), lng: loc.latLng.lng() } };
    } catch {
      /* try another spot */
    }
  }
  throw new Error('Could not find a Street View spot. Check that the key allows the Maps JavaScript API.');
}
