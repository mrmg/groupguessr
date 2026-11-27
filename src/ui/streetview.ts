/**
 * Owns the one StreetViewPanorama this player creates per session.
 * Billing: Dynamic Street View is charged per panorama viewer created, so we
 * create it once and move it with setPano() from then on.
 */
import { currentFovScale, fovForZoom } from '../geo/calibration';
import type { View } from '../geo/projection';
import type { Place, Viewer } from './viewer';

export class StreetView implements Viewer {
  readonly panorama: google.maps.StreetViewPanorama;

  constructor(readonly el: HTMLElement) {
    this.panorama = new google.maps.StreetViewPanorama(el, {
      // Hide anything that gives the place away.
      addressControl: false,
      showRoadLabels: false,
      imageDateControl: false,
      fullscreenControl: false,
      motionTracking: false,
      motionTrackingControl: false,
      enableCloseButton: false,
      // We draw our own compass and zoom buttons.
      panControl: false,
      zoomControl: false,
      // Keep movement.
      linksControl: true,
      clickToGo: true,
      scrollwheel: true,
      disableDoubleClickZoom: false,
      visible: true,
      pov: { heading: 0, pitch: 0 },
      zoom: 1,
    });
  }

  setPano(panoId: string, heading?: number): void {
    this.panorama.setPano(panoId);
    if (heading !== undefined) this.panorama.setPov({ heading, pitch: 0 });
    this.panorama.setZoom(1);
  }

  /** The live camera, read fresh each call so the overlay follows animations. */
  view(): View {
    const pov = this.panorama.getPov();
    const zoom = this.panorama.getZoom() ?? 1;
    return {
      heading: pov.heading,
      pitch: pov.pitch,
      fov: fovForZoom(zoom, currentFovScale()),
      width: this.el.clientWidth,
      height: this.el.clientHeight,
    };
  }

  zoom(): number {
    return this.panorama.getZoom() ?? 1;
  }

  place(): Place | null {
    const pano = this.panorama.getPano();
    const pos = this.panorama.getPosition();
    if (!pano || !pos) return null;
    return { pano, latLng: { lat: pos.lat(), lng: pos.lng() } };
  }

  setPov(heading: number, pitch: number): void {
    this.panorama.setPov({ heading, pitch });
  }

  /** Jump to someone's panorama; if that id doesn't load here, find the nearest one to their position. */
  private pendingJump: google.maps.MapsEventListener | null = null;

  goTo(place: Place): void {
    if (place.pano === this.panorama.getPano()) return;
    this.pendingJump?.remove();
    const fallback = () => {
      new google.maps.StreetViewService()
        .getPanorama({ location: place.latLng, radius: 30, preference: google.maps.StreetViewPreference.NEAREST })
        .then(({ data }) => data.location?.pano && this.panorama.setPano(data.location.pano))
        .catch(() => undefined);
    };
    const l = (this.pendingJump = this.panorama.addListener('status_changed', () => {
      l.remove();
      if (this.pendingJump === l) this.pendingJump = null;
      if (this.panorama.getStatus() !== 'OK') fallback();
    }));
    this.panorama.setPano(place.pano);
  }

  zoomBy(delta: number): void {
    const z = Math.round(this.zoom() + delta);
    this.panorama.setZoom(Math.min(4, Math.max(0, z)));
  }

  onMoved(cb: () => void): void {
    this.panorama.addListener('position_changed', cb);
  }

  onStatus(cb: (status: string) => void): void {
    this.panorama.addListener('status_changed', () => cb(this.panorama.getStatus()));
  }
}
