/**
 * In-game heads-up display, following the mock's layout:
 * brand/round/timer chip top-left, compass + zoom + hint bottom-left, toasts top-centre.
 * (The roster and guess map are their own components.)
 */
import { el } from '../util/dom';

export interface HudOptions {
  inviteLink: string | null;
  onZoom: (delta: number) => void;
  onNorth: () => void;
}

export function formatClock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class Hud {
  private needle: HTMLDivElement;
  private roundEl: HTMLDivElement;
  private timerEl: HTMLDivElement;
  private lockedEl: HTMLDivElement;
  private clock: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(stage: HTMLElement, opts: HudOptions) {
    // The round clock: big and dead centre at the top, because it's the thing everyone needs.
    this.roundEl = el('div', { class: 'rc-round' });
    this.timerEl = el('div', { class: 'rc-time', role: 'timer', 'aria-live': 'off' });
    this.lockedEl = el('div', { class: 'rc-locked' });
    this.clock = el('div', { class: 'hud chip round-clock' }, this.roundEl, this.timerEl, this.lockedEl);
    const brand = el('div', { class: 'hud chip brand' }, el('b', { text: 'GroupGuessr' }));
    if (opts.inviteLink) {
      const link = opts.inviteLink;
      const copy = el('button', { class: 'btn', type: 'button', text: 'Invite', title: `Copy the invite link: ${link}` });
      copy.addEventListener('click', () => void copyInvite(link, (m) => this.toast(m)));
      brand.append(copy);
    }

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
      el('span', { text: 'Drag to look · click the road to move · click a name tag to jump to them' }),
    );
    const ctl = el('div', { class: 'hud ctl' }, compass, el('div', { class: 'chip zoom' }, zin, zout), hint);

    this.toastEl = el('div', { class: 'hud chip toast', role: 'status', 'aria-live': 'polite' });
    this.toastEl.hidden = true;
    stage.append(brand, this.clock, ctl, this.toastEl);
  }

  setHeading(heading: number): void {
    this.needle.style.transform = `rotate(${-heading}deg)`;
  }

  setRound(text: string): void {
    if (this.roundEl.textContent !== text) this.roundEl.textContent = text;
  }

  setTimer(remainingMs: number | null): void {
    const text = remainingMs === null ? 'No limit' : formatClock(remainingMs);
    if (this.timerEl.textContent !== text) this.timerEl.textContent = text;
    this.clock.classList.toggle('no-limit', remainingMs === null);
    this.clock.classList.toggle('urgent', remainingMs !== null && remainingMs <= 10_000);
  }

  setLocked(n: number, of: number): void {
    const text = `${n} of ${of} locked in`;
    if (this.lockedEl.textContent !== text) this.lockedEl.textContent = text;
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.hidden = true), ms);
  }
}

export async function copyInvite(link: string, toast: (m: string) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(link);
    toast('Invite link copied. Paste it to your colleagues.');
  } catch {
    window.prompt('Copy this invite link:', link);
  }
}
