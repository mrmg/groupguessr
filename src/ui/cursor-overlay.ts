/**
 * Draws everyone else's cursors over the panorama: a canvas for ground rings and
 * dashed lines, and one DOM element per cursor (arrow + name tag), as in the mock.
 * Street View has no depth, so cursors show through buildings by design.
 */
import { layoutCursor, NEAR_SAME_PANO_M, smoothAim, smoothLatLng, type Aim, type EdgeInsets, type Subject } from '../geo/cursor-model';
import { haversineKm, type LatLng } from '../geo/geo';
import type { GameClient } from '../game/client';
import type { Mode, PlayerState } from '../game/protocol';
import { arrowSvg, clamp, el } from '../util/dom';
import type { Viewer } from './viewer';

interface Track {
  id: string;
  /** Off-screen indicator on the screen edge. */
  edge: HTMLDivElement;
  edgeArrow: HTMLDivElement;
  edgeTag: HTMLSpanElement;
  edgeLabel: string;
  root: HTMLDivElement;
  svg: SVGSVGElement;
  tag: HTMLSpanElement;
  label: string;
  aim: Aim | null;
  latLng: LatLng;
  pano: string;
  mode: Mode;
}

const SNAP_KM = 0.3;
/** Players further away than this are somewhere else entirely (or still in the other scene). */
const MAX_SHOW_M = 2000;

export interface OverlayOptions {
  /** Which player states belong in this scene (lobby street vs Street View). */
  accepts: (s: PlayerState) => boolean;
  /** Clicking a cursor's name tag. */
  onTagClick?: (id: string) => void;
  /** Keep off-screen arrows clear of HUD pieces (e.g. the round clock at the top). */
  edgeInsets?: EdgeInsets;
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

export class CursorOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private layer: HTMLDivElement;
  private tracks = new Map<string, Track>();
  /** Ground distance to each visible player, for the roster. */
  readonly distances = new Map<string, number>();

  constructor(
    stage: HTMLElement,
    private sv: Viewer,
    private client: GameClient,
    private opts: OverlayOptions,
  ) {
    this.canvas = el('canvas', { class: 'overlay-canvas', 'aria-hidden': 'true' });
    this.layer = el('div', { class: 'cursors', 'aria-hidden': 'true' });
    stage.append(this.canvas, this.layer);
    this.ctx = this.canvas.getContext('2d')!;
  }

  /** Forget everyone's smoothed positions (new round: nobody should glide in from last round's spot). */
  clear(): void {
    for (const t of this.tracks.values()) {
      t.root.remove();
      t.edge.remove();
    }
    this.tracks.clear();
    this.distances.clear();
  }

  /** Current smoothed state of a player, for "turn to face". */
  subject(id: string): Subject | null {
    const t = this.tracks.get(id);
    return t ? { latLng: t.latLng, pano: t.pano, aim: t.aim } : null;
  }

  frame(dt: number): void {
    const { ctx, canvas } = this;
    const view = this.sv.view();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.round(view.width * dpr);
    const ch = Math.round(view.height * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);

    const place = this.sv.place();
    const seen = new Set<string>();
    this.distances.clear();

    for (const [id, state] of this.client.states) {
      const entry = this.client.player(id);
      if (!entry?.connected || !this.opts.accepts(state)) continue;
      seen.add(id);
      const t = this.track(id, entry.color, entry.ink, state.latLng);

      // Smooth toward the latest sample so 15 Hz updates look fluid.
      t.aim = t.aim && state.aim ? smoothAim(t.aim, state.aim, dt) : state.aim;
      const far = haversineKm(t.latLng, state.latLng) > SNAP_KM;
      t.latLng = far ? state.latLng : smoothLatLng(t.latLng, state.latLng, dt);
      t.pano = state.pano;
      t.mode = state.mode;

      if (!place) {
        t.root.hidden = true;
        t.edge.hidden = true;
        continue;
      }
      // Only trust "same pano" once the glide has arrived, so moves look continuous.
      const arrived = haversineKm(t.latLng, state.latLng) * 1000 < 1;
      const subject: Subject = { latLng: t.latLng, pano: arrived ? t.pano : `~${t.pano}`, aim: t.aim };
      const l = layoutCursor({ view, latLng: place.latLng, pano: place.pano }, subject, this.opts.edgeInsets);
      if (l.standDistance > MAX_SHOW_M) {
        t.root.hidden = true;
        t.edge.hidden = true;
        continue;
      }
      this.distances.set(id, l.standDistance);

      // Off-screen: an arrow on the edge pointing the way to turn.
      if (l.edge) {
        const e = l.edge;
        t.edge.hidden = false;
        t.edge.style.transform = `translate(${e.x.toFixed(1)}px,${e.y.toFixed(1)}px)`;
        t.edgeArrow.style.transform = `translate(-50%,-50%) rotate(${e.angle.toFixed(3)}rad)`;
        // Name sits just inside the arrow, towards the middle of the screen.
        const ix = -Math.cos(e.angle) * 30;
        const iy = -Math.sin(e.angle) * 22;
        t.edgeTag.style.transform = `translate(calc(-50% + ${ix.toFixed(1)}px), calc(-50% + ${iy.toFixed(1)}px))`;
        t.edge.classList.toggle('standing', !e.pointing);
        const label = entry.name + (l.standDistance > NEAR_SAME_PANO_M ? ` · ${formatDistance(l.standDistance)}` : '');
        if (label !== t.edgeLabel) t.edgeTag.textContent = t.edgeLabel = label;
      } else {
        t.edge.hidden = true;
      }

      ctx.globalAlpha = 1;
      if (l.ring) {
        ctx.beginPath();
        l.ring.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = entry.color;
        ctx.globalAlpha = 0.4;
        ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = entry.color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (l.line) {
        ctx.globalAlpha = 0.6;
        ctx.strokeStyle = entry.color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(l.line[0], l.line[1]);
        ctx.lineTo(l.line[2], l.line[3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;

      const c = l.cursor;
      if (!c || c.x < -90 || c.x > view.width + 90 || c.y < -90 || c.y > view.height + 90) {
        t.root.hidden = true;
        continue;
      }
      t.root.hidden = false;
      const size = c.size;
      t.root.style.transform = `translate(${(c.x - size * 0.125).toFixed(1)}px,${(c.y - size * 0.083).toFixed(1)}px)`;
      t.root.style.zIndex = String(Math.max(1, Math.round(2000 - c.distance * 4)));
      t.root.style.opacity = clamp(1.2 - c.distance / 380, 0.62, 1).toFixed(2);
      t.svg.style.width = t.svg.style.height = `${size.toFixed(1)}px`;
      t.tag.style.left = `${(size * 0.6).toFixed(1)}px`;
      t.tag.style.top = `${(size * 0.86).toFixed(1)}px`;
      t.tag.style.fontSize = `${clamp(8.5 + size * 0.1, 10, 14.5).toFixed(1)}px`;
      const label =
        entry.name +
        (l.standDistance > NEAR_SAME_PANO_M ? ` · ${formatDistance(l.standDistance)}` : '') +
        (t.mode === 'map' ? ' · on map' : '');
      if (label !== t.label) t.tag.textContent = t.label = label;
      t.root.classList.toggle('onmap', t.mode === 'map');
    }

    for (const [id, t] of this.tracks) {
      if (!seen.has(id)) {
        t.root.remove();
        t.edge.remove();
        this.tracks.delete(id);
      }
    }
  }

  private track(id: string, color: string, ink: string, latLng: LatLng): Track {
    let t = this.tracks.get(id);
    if (!t) {
      const svg = arrowSvg();
      const tag = el('span', { class: 'tag' });
      const root = el('div', { class: 'cur' }, svg, tag);
      if (this.opts.onTagClick) {
        const click = this.opts.onTagClick;
        tag.classList.add('clickable');
        tag.title = 'Go to where they are standing';
        tag.addEventListener('click', (e) => {
          e.stopPropagation();
          click(id);
        });
        // Don't let a press on the tag start dragging the scene.
        tag.addEventListener('pointerdown', (e) => e.stopPropagation());
      }
      root.hidden = true;
      this.layer.append(root);
      const edgeArrow = el('div', { class: 'edge-arrow' });
      edgeArrow.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12 6 20.5 9.5 12 6 3.5Z"/></svg>';
      const edgeTag = el('span', { class: 'tag' });
      const edge = el('div', { class: 'edge' }, edgeArrow, edgeTag);
      edge.hidden = true;
      if (this.opts.onTagClick) {
        const click = this.opts.onTagClick;
        edgeTag.classList.add('clickable');
        edgeTag.title = 'Go to where they are standing';
        edgeTag.addEventListener('click', (e) => {
          e.stopPropagation();
          click(id);
        });
        edgeTag.addEventListener('pointerdown', (e) => e.stopPropagation());
      }
      this.layer.append(edge);
      t = { id, edge, edgeArrow, edgeTag, edgeLabel: '', root, svg, tag, label: '', aim: null, latLng, pano: '', mode: 'street' };
      this.tracks.set(id, t);
    }
    t.root.style.setProperty('--c', color);
    t.root.style.setProperty('--ink', ink);
    t.edge.style.setProperty('--c', color);
    t.edge.style.setProperty('--ink', ink);
    return t;
  }
}
