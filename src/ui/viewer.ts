/**
 * Anything players look around in: Google Street View during rounds, or the
 * drawn lobby street while waiting. The cursor overlay, aim tracking and HUD
 * only talk to this interface, so cursors work the same in both.
 */
import type { LatLng } from '../geo/geo';
import type { View } from '../geo/projection';

export interface Place {
  /** Panorama id (Street View) or a node id (lobby street, prefixed `lobby:`). */
  pano: string;
  latLng: LatLng;
}

export interface Viewer {
  /** The element the scene is drawn in; overlays are positioned over it. */
  readonly el: HTMLElement;
  /** Current camera: heading/pitch in degrees, horizontal fov in degrees, size in CSS pixels. */
  view(): View;
  /** Where I am standing, or null before the scene has loaded. */
  place(): Place | null;
  /** Zoom level for display only (Street View style: 0 = 180°, 1 = 90°, …). */
  zoom(): number;
  setPov(heading: number, pitch: number): void;
  zoomBy(delta: number): void;
  /** Move to where someone else is standing. */
  goTo(place: Place): void;
  /** Called after I move to a new spot. */
  onMoved(cb: () => void): void;
}
