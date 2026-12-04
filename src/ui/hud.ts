/**
 * In-game heads-up display:
 * compass + zoom under the persistent top-left banner, big round clock top-centre,
 * hint bottom-centre, toasts below the clock. (AppBar, roster, guess map and
 * persistent chat are their own components.)
 */
import { el } from '../util/dom';

export interface HudOptions {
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
  readonly clock: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private flashTimerId: ReturnType<typeof setTimeout> | undefined;

  constructor(stage: HTMLElement, opts: HudOptions) {
    // The round clock: big and dead centre at the top, because it's the thing everyone needs.
    this.roundEl = el('div', { class: 'rc-round' });
    this.timerEl = el('div', { class: 'rc-time', role: 'timer', 'aria-live': 'off' });
    this.lockedEl = el('div', { class: 'rc-locked' });
    this.clock = el('div', { class: 'hud chip round-clock' }, this.roundEl, this.timerEl, this.lockedEl);

    this.needle = el('div', { class: 'needle' });
    this.needle.innerHTML =
      '<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 2.5 18 14h-8z" fill="#e5484d"/><path d="M14 25.5 10 14h8z" fill="currentColor" opacity=".45"/><circle cx="14" cy="14" r="1.6" fill="currentColor"/></svg>';
    const compass = el('button', { class: 'chip compass', type: 'button', title: 'Face north', 'aria-label': 'Face north' }, this.needle);
    compass.addEventListener('click', () => opts.onNorth());
    const zin = el('button', { type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in', text: '+' });
    const zout = el('button', { type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out', text: '−' });
    zin.addEventListener('click', () => opts.onZoom(1));
    zout.addEventListener('click', () => opts.onZoom(-1));
    const ctl = el('div', { class: 'hud ctl' }, compass, el('div', { class: 'chip zoom' }, zin, zout));
    const hint = el(
      'div',
      { class: 'hud chip hint game-hint' },
      el('span', { text: 'Drag to look · click the road to move · click a name tag to jump to them' }),
    );

    this.toastEl = el('div', { class: 'hud chip toast', role: 'status', 'aria-live': 'polite' });
    this.toastEl.hidden = true;
    stage.append(this.clock, ctl, hint, this.toastEl);
  }

  setHeading(heading: number): void {
    this.needle.style.transform = `rotate(${-heading}deg)`;
  }

  setRound(text: string): void {
    if (this.roundEl.textContent !== text) this.roundEl.textContent = text;
  }

  setTimer(remainingMs: number | null, urgent = false): void {
    const text = remainingMs === null ? 'No limit' : formatClock(remainingMs);
    if (this.timerEl.textContent !== text) this.timerEl.textContent = text;
    this.clock.classList.toggle('no-limit', remainingMs === null);
    this.clock.classList.toggle('urgent', urgent);
  }

  /** Trigger a brief visual highlight flash on the round clock (e.g. every 30 s). */
  flashTimer(): void {
    this.clock.classList.remove('ping-flash');
    void this.clock.offsetWidth;
    this.clock.classList.add('ping-flash');
    clearTimeout(this.flashTimerId);
    this.flashTimerId = setTimeout(() => this.clock.classList.remove('ping-flash'), 750);
  }

  setLocked(n: number, of: number, hurry = false): void {
    const text = `${n} of ${of} locked in${hurry ? ' · Hurry!' : ''}`;
    if (this.lockedEl.textContent !== text) this.lockedEl.textContent = text;
    this.clock.classList.toggle('needs-pin', hurry);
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
