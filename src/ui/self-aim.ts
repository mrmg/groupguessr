/**
 * Tracks where my mouse points in the scene and sends my state to the host,
 * at most 15 times a second and only when something changed.
 */
import type { Aim } from '../geo/cursor-model';
import { angleDiffDeg, type LatLng } from '../geo/geo';
import { screenToDir } from '../geo/projection';
import type { PlayerState } from '../game/protocol';
import type { Viewer } from './viewer';

const MIN_INTERVAL_MS = 1000 / 15;
const AIM_EPS_DEG = 0.05;

function sameState(a: PlayerState | null, b: PlayerState): boolean {
  if (!a || a.pano !== b.pano || a.mode !== b.mode) return false;
  if (a.latLng.lat !== b.latLng.lat || a.latLng.lng !== b.latLng.lng) return false;
  if (a.mapCursor?.lat !== b.mapCursor?.lat || a.mapCursor?.lng !== b.mapCursor?.lng) return false;
  if (!a.aim || !b.aim) return a.aim === b.aim;
  return Math.abs(angleDiffDeg(a.aim.heading, b.aim.heading)) < AIM_EPS_DEG && Math.abs(a.aim.pitch - b.aim.pitch) < AIM_EPS_DEG;
}

export class SelfAim {
  /** Mouse position relative to the panorama element, or null when not over the scene. */
  mouse: { x: number; y: number } | null = null;
  /** True while my mouse is over the guess map. */
  onMap = false;
  /** Where my mouse is on the guess map; only shared in team games. */
  mapCursor: LatLng | null = null;
  /** Only the scene on screen sends state. */
  enabled = true;
  private lastSent: PlayerState | null = null;
  private lastSentAt = -Infinity;
  private trailing: ReturnType<typeof setTimeout> | undefined;
  private latest: PlayerState | null = null;

  constructor(
    stage: HTMLElement,
    private sv: Viewer,
    private send: (s: PlayerState) => void,
  ) {
    stage.addEventListener(
      'pointermove',
      (e) => {
        if ((e.target as Element | null)?.closest?.('.hud')) {
          this.mouse = null;
          return;
        }
        const r = sv.el.getBoundingClientRect();
        this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
      },
      { capture: true },
    );
    stage.addEventListener('pointerleave', () => (this.mouse = null));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.mouse = null;
        this.tick();
      }
    });
  }

  aim(): Aim | null {
    if (!this.mouse) return null;
    const v = this.sv.view();
    if (v.width <= 0 || v.height <= 0) return null;
    return screenToDir(v, this.mouse.x, this.mouse.y);
  }

  /** Call once per animation frame (and whenever something may have changed). */
  tick(): void {
    if (!this.enabled) return;
    const place = this.sv.place();
    if (!place) return;
    const onMap = this.onMap;
    const state: PlayerState = {
      pano: place.pano,
      latLng: place.latLng,
      aim: onMap ? null : this.aim(),
      mode: onMap ? 'map' : 'street',
      mapCursor: onMap ? this.mapCursor : null,
    };
    if (sameState(this.latest ?? this.lastSent, state)) return;
    this.latest = state;
    const wait = this.lastSentAt + MIN_INTERVAL_MS - performance.now();
    if (wait <= 0) this.flush();
    else if (this.trailing === undefined) this.trailing = setTimeout(() => this.flush(), wait);
  }

  /** Forget what was sent, so the next tick sends a fresh state (others clear states between phases). */
  reset(): void {
    clearTimeout(this.trailing);
    this.trailing = undefined;
    this.lastSent = null;
    this.latest = null;
  }

  private flush() {
    clearTimeout(this.trailing);
    this.trailing = undefined;
    if (!this.enabled) {
      this.latest = null;
      return;
    }
    if (!this.latest) return;
    this.lastSent = this.latest;
    this.latest = null;
    this.lastSentAt = performance.now();
    this.send(this.lastSent);
  }
}
