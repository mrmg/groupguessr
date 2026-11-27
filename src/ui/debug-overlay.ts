/**
 * Calibration overlay, shown with `?debug`.
 *
 * Draws fixed world directions (compass points on the horizon, a ±30° pitch grid)
 * using the same projection as the cursors, plus markers you drop on scene features
 * with the M key. If the projection matches Street View, every marker stays glued to
 * its feature while you pan and zoom. If markers slide outward or inward when zooming,
 * adjust the FOV scale with [ and ] until they hold still, then report the number.
 */
import { currentFovScale, saveFovScale } from '../geo/calibration';
import { dirToScreen, type Direction } from '../geo/projection';
import { el } from '../util/dom';
import type { SelfAim } from './self-aim';
import type { StreetView } from './streetview';

const NAMES: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };

export class DebugOverlay {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private panel: HTMLPreElement;
  private markers: Direction[] = [];

  constructor(
    stage: HTMLElement,
    private sv: StreetView,
    private aim: SelfAim,
  ) {
    this.canvas = el('canvas', { class: 'debug-canvas', 'aria-hidden': 'true' });
    this.panel = el('pre', { class: 'hud chip debug-panel' });
    stage.append(this.canvas, this.panel);
    this.ctx = this.canvas.getContext('2d')!;
    window.addEventListener('keydown', (e) => this.key(e), { capture: true });
  }

  private key(e: KeyboardEvent) {
    if ((e.target as Element | null)?.closest?.('input, textarea')) return;
    const scale = currentFovScale();
    if (e.key === 'm' || e.key === 'M') {
      const a = this.aim.aim();
      if (a) this.markers.push(a);
    } else if (e.key === 'c' || e.key === 'C') {
      this.markers = [];
    } else if (e.key === '[') {
      saveFovScale(+(scale * 0.98).toFixed(4));
    } else if (e.key === ']') {
      saveFovScale(+(scale * 1.02).toFixed(4));
    } else if (e.key === '0') {
      saveFovScale(null);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  frame(): void {
    const v = this.sv.view();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { canvas, ctx } = this;
    if (canvas.width !== Math.round(v.width * dpr) || canvas.height !== Math.round(v.height * dpr)) {
      canvas.width = Math.round(v.width * dpr);
      canvas.height = Math.round(v.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, v.width, v.height);
    ctx.font = '600 12px ui-monospace, monospace';
    ctx.textAlign = 'center';

    // Horizon ticks every 15°, labelled compass points.
    for (let h = 0; h < 360; h += 15) {
      const p = dirToScreen(v, h, 0);
      if (!p) continue;
      const name = NAMES[h];
      ctx.strokeStyle = name ? '#ffeb3b' : 'rgba(255,235,59,.7)';
      ctx.lineWidth = name ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - (name ? 14 : 7));
      ctx.lineTo(p.x, p.y + (name ? 14 : 7));
      ctx.stroke();
      if (name) this.label(name, p.x, p.y - 20, '#ffeb3b');
    }
    // Pitch ±30° dots every 30° of heading.
    ctx.fillStyle = 'rgba(0,229,255,.9)';
    for (let h = 0; h < 360; h += 30) {
      for (const pitch of [-30, 30]) {
        const p = dirToScreen(v, h, pitch);
        if (!p) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Markers dropped with M.
    this.markers.forEach((m, i) => {
      const p = dirToScreen(v, m.heading, m.pitch);
      if (!p) return;
      ctx.strokeStyle = '#ff1744';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
      ctx.moveTo(p.x - 15, p.y);
      ctx.lineTo(p.x + 15, p.y);
      ctx.moveTo(p.x, p.y - 15);
      ctx.lineTo(p.x, p.y + 15);
      ctx.stroke();
      this.label(String(i + 1), p.x + 16, p.y - 12, '#ff1744');
    });

    const a = this.aim.aim();
    this.panel.textContent = [
      `heading ${v.heading.toFixed(1)}°  pitch ${v.pitch.toFixed(1)}°`,
      `zoom ${this.sv.zoom().toFixed(2)}  fov ${v.fov.toFixed(1)}°  scale ${currentFovScale().toFixed(3)}`,
      `view ${v.width}×${v.height}`,
      `mouse ${a ? `${a.heading.toFixed(1)}° / ${a.pitch.toFixed(1)}°` : '—'}`,
      `M drop marker · C clear · [ ] fov scale · 0 reset`,
    ].join('\n');
  }

  private label(text: string, x: number, y: number, color: string) {
    const { ctx } = this;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,.7)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
}
