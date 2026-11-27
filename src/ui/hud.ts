/**
 * Heads-up display, following the mock's layout:
 * brand chip top-left, roster top-right, compass + zoom + hint bottom-left.
 */
import type { RosterEntry } from '../game/protocol';
import { el } from '../util/dom';
import { formatDistance } from './cursor-overlay';
import { NEAR_SAME_PANO_M } from '../geo/cursor-model';

export interface HudOptions {
  isHost: boolean;
  inviteLink: string | null;
  onNewSpot?: () => void;
  onFace: (id: string) => void;
  onZoom: (delta: number) => void;
  onNorth: () => void;
}

export class Hud {
  private rosterEl: HTMLDivElement;
  private needle: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private rows = new Map<string, { btn: HTMLButtonElement; dot: HTMLSpanElement; name: HTMLSpanElement; st: HTMLSpanElement }>();
  private newSpotBtn: HTMLButtonElement | null = null;

  constructor(
    stage: HTMLElement,
    private opts: HudOptions,
  ) {
    const brand = el('div', { class: 'hud chip brand' }, el('b', { text: 'GroupGuessr' }), el('i'));
    if (opts.isHost && opts.inviteLink) {
      const link = opts.inviteLink;
      const copy = el('button', { class: 'btn', type: 'button', text: 'Copy invite link', title: link });
      copy.addEventListener('click', () => void this.copy(link));
      brand.append(copy);
      if (opts.onNewSpot) {
        const ns = el('button', { class: 'btn', type: 'button', text: 'New spot', title: 'Move everyone to a new place' });
        ns.addEventListener('click', () => opts.onNewSpot?.());
        brand.append(ns);
        this.newSpotBtn = ns;
      }
    } else {
      brand.append(el('span', { class: 'dim', text: 'Practice street' }));
    }

    this.rosterEl = el('div', { class: 'hud chip roster', role: 'list', 'aria-label': 'Players' });

    this.needle = el('div', { class: 'needle' });
    this.needle.innerHTML =
      '<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 2.5 18 14h-8z" fill="#e5484d"/><path d="M14 25.5 10 14h8z" fill="currentColor" opacity=".45"/><circle cx="14" cy="14" r="1.6" fill="currentColor"/></svg>';
    const compass = el('button', { class: 'chip compass', type: 'button', title: 'Face north', 'aria-label': 'Face north' }, this.needle);
    compass.addEventListener('click', () => opts.onNorth());
    const zin = el('button', { type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in', text: '+' });
    const zout = el('button', { type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out', text: '−' });
    zin.addEventListener('click', () => opts.onZoom(1));
    zout.addEventListener('click', () => opts.onZoom(-1));
    const hint = el(
      'div',
      { class: 'chip hint' },
      el('span', { text: 'Drag to look · click the road to move · click a name to find them' }),
    );
    const ctl = el('div', { class: 'hud ctl' }, compass, el('div', { class: 'chip zoom' }, zin, zout), hint);

    this.toastEl = el('div', { class: 'hud chip toast', role: 'status', 'aria-live': 'polite' });
    this.toastEl.hidden = true;

    stage.append(brand, this.rosterEl, ctl, this.toastEl);
  }

  setHeading(heading: number): void {
    this.needle.style.transform = `rotate(${-heading}deg)`;
  }

  setBusy(busy: boolean): void {
    if (this.newSpotBtn) this.newSpotBtn.disabled = busy;
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.hidden = true), ms);
  }

  updateRoster(roster: RosterEntry[], you: string | null, distances: ReadonlyMap<string, number>, hasState: (id: string) => boolean): void {
    const ids = new Set(roster.map((r) => r.id));
    for (const [id, row] of this.rows) {
      if (!ids.has(id)) {
        row.btn.remove();
        this.rows.delete(id);
      }
    }
    for (const r of roster) {
      let row = this.rows.get(r.id);
      if (!row) {
        const dot = el('span', { class: 'dot' });
        const name = el('span', { class: 'nm' });
        const st = el('span', { class: 'st dim' });
        const btn = el('button', { type: 'button', role: 'listitem' }, dot, name, st);
        const id = r.id;
        btn.addEventListener('click', () => this.opts.onFace(id));
        row = { btn, dot, name, st };
        this.rows.set(r.id, row);
      }
      this.rosterEl.append(row.btn); // keeps roster order
      row.dot.style.background = r.color;
      const nameText = r.id === you ? `${r.name} (you)` : r.name;
      if (row.name.textContent !== nameText) row.name.textContent = nameText;
      const d = distances.get(r.id);
      const status =
        r.id === you
          ? r.host
            ? 'host'
            : ''
          : !r.connected
            ? 'away'
            : d === undefined
              ? hasState(r.id)
                ? ''
                : 'joining…'
              : d <= NEAR_SAME_PANO_M
                ? 'with you'
                : formatDistance(d);
      if (row.st.textContent !== status) row.st.textContent = status;
      row.btn.classList.toggle('away', !r.connected);
      row.btn.disabled = r.id === you || !r.connected;
      row.btn.title = r.id === you ? 'This is you' : `Turn to face ${r.name}’s cursor`;
    }
  }

  private async copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      this.toast('Invite link copied. Paste it to your colleagues.');
    } catch {
      window.prompt('Copy this invite link:', link);
    }
  }
}
