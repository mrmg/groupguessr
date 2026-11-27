/**
 * The lobby: everyone walks around a drawn street with live cursors while they wait,
 * chats, and sees the game settings. The host changes settings and starts the game.
 */
import { directionTo } from '../geo/cursor-model';
import type { GameClient } from '../game/client';
import { ROUND_CHOICES, SCORING_CHOICES, TIME_CHOICES, type Settings } from '../game/protocol';
import type { ScoringMode } from '../game/scoring';
import { LobbyScene } from '../lobby/street-scene';
import { el } from '../util/dom';
import { ChatBox } from './chat-box';
import { CursorOverlay } from './cursor-overlay';
import { copyInvite } from './hud';
import { RosterPanel } from './roster-panel';
import { SelfAim } from './self-aim';

export interface LobbyHostControls {
  inviteLink: string;
  setSettings: (s: Partial<Settings>) => void;
  start: () => Promise<void>;
}

const SCORING_NAMES: Record<ScoringMode, string> = {
  points: 'Points (closest wins most)',
  miles: 'Miles away (lowest total wins)',
  team: 'Team (average of everyone’s pins)',
};
const timeName = (s: number) => (s === 0 ? 'No time limit' : `${s / 60} min`);

export class LobbyScreen {
  readonly root: HTMLDivElement;
  private scene: LobbyScene;
  private overlay: CursorOverlay;
  private aim: SelfAim;
  private roster: RosterPanel;
  private settingsBox: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private raf = 0;
  private last = performance.now();
  private lastRoster = 0;
  private running = false;

  constructor(
    parent: HTMLElement,
    private client: GameClient,
    private host: LobbyHostControls | null,
  ) {
    const sceneEl = el('div', { class: 'sv lobby-scene' });
    this.root = el('div', { class: 'stage lobby-stage' }, sceneEl);
    parent.append(this.root);

    this.scene = new LobbyScene(sceneEl);
    this.overlay = new CursorOverlay(this.root, this.scene, client, {
      accepts: (s) => s.pano.startsWith('lobby:'),
      onTagClick: (id) => {
        const s = client.states.get(id);
        if (s) this.scene.goTo({ pano: s.pano, latLng: s.latLng });
      },
    });
    this.aim = new SelfAim(this.root, this.scene, (s) => client.sendState(s));
    this.scene.onMoved(() => this.aim.tick());
    this.roster = new RosterPanel(this.root, client, (id) => {
      const here = this.scene.place();
      const subject = this.overlay.subject(id);
      if (!here || !subject) return;
      const d = directionTo(here, subject);
      this.scene.setPov(d.heading, Math.max(-60, Math.min(60, d.pitch)));
    });

    // Top-left: title, invite, settings, start.
    this.settingsBox = el('div', { class: 'settings' });
    const panel = el(
      'section',
      { class: 'hud chip lobby-panel', 'aria-label': 'Lobby' },
      el('div', { class: 'lobby-title' }, el('span', { class: 'logo', 'aria-hidden': 'true', text: 'G' }), el('b', { text: 'GroupGuessr' }), el('span', { class: 'dim', text: 'Lobby' })),
      this.settingsBox,
    );
    if (host) {
      const invite = el('button', { class: 'btn', type: 'button', text: 'Copy invite link', title: host.inviteLink });
      invite.addEventListener('click', () => void copyInvite(host.inviteLink, (m) => this.toast(m)));
      const start = el('button', { class: 'primary', type: 'button', text: 'Start game' });
      start.addEventListener('click', async () => {
        start.disabled = true;
        start.textContent = 'Finding a spot…';
        try {
          await host.start();
        } catch (e) {
          this.toast(e instanceof Error ? e.message : 'Couldn’t start the game.', 8000);
        } finally {
          start.disabled = false;
          start.textContent = 'Start game';
        }
      });
      panel.append(el('div', { class: 'row' }, invite), start);
    } else {
      panel.append(el('p', { class: 'dim small waiting', text: '' }));
    }

    // Bottom-left: chat.
    const chat = new ChatBox(client, 'hud chip').root;

    const hint = el(
      'div',
      { class: 'hud chip hint lobby-hint' },
      el('span', { text: 'While you wait: drag to look · click the arrows on the road to walk · click a name tag to go to them' }),
    );
    this.toastEl = el('div', { class: 'hud chip toast', role: 'status', 'aria-live': 'polite' });
    this.toastEl.hidden = true;
    this.root.append(panel, chat, hint, this.toastEl);

    client.on('settings', () => this.renderSettings());
    client.on('roster', () => this.renderSettings());
    this.renderSettings();
  }

  show(): void {
    this.root.hidden = false;
    this.aim.enabled = true;
    this.aim.reset();
    if (!this.running) {
      this.running = true;
      this.scene.start();
      this.last = performance.now();
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }
  }

  hide(): void {
    this.root.hidden = true;
    this.aim.enabled = false;
    this.running = false;
    this.scene.stop();
    cancelAnimationFrame(this.raf);
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.hidden = true), ms);
  }

  private frame(now: number) {
    if (!this.running) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.aim.tick();
    this.overlay.frame(dt);
    if (now - this.lastRoster > 250) {
      this.lastRoster = now;
      this.roster.update(this.overlay.distances);
    }
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private renderSettings() {
    const s = this.client.settings;
    if (!this.host) {
      this.settingsBox.replaceChildren(
        el(
          'dl',
          {},
          el('dt', { text: 'Rounds' }),
          el('dd', { text: String(s.rounds) }),
          el('dt', { text: 'Round time' }),
          el('dd', { text: timeName(s.roundSeconds) }),
          el('dt', { text: 'Scoring' }),
          el('dd', { text: SCORING_NAMES[s.scoring] }),
        ),
      );
      const hostName = this.client.roster.find((r) => r.host)?.name ?? 'The host';
      const waiting = this.root.querySelector('.waiting');
      if (waiting) waiting.textContent = `Waiting for ${hostName} to start the game.`;
      return;
    }
    const host = this.host;
    const select = <T extends string | number>(label: string, options: readonly T[], value: T, name: (v: T) => string, set: (v: T) => void) => {
      const sel = el('select', { 'aria-label': label });
      for (const o of options) {
        const opt = el('option', { value: String(o), text: name(o) });
        if (o === value) opt.selected = true;
        sel.append(opt);
      }
      sel.addEventListener('change', () => {
        const o = options.find((x) => String(x) === sel.value);
        if (o !== undefined) set(o);
      });
      return el('label', { class: 'field' }, el('span', { text: label }), sel);
    };
    if (this.settingsBox.contains(document.activeElement)) return; // don't yank a menu the host is using
    this.settingsBox.replaceChildren(
      select('Rounds', ROUND_CHOICES, s.rounds, String, (v) => host.setSettings({ rounds: v })),
      select('Round time', TIME_CHOICES, s.roundSeconds, timeName, (v) => host.setSettings({ roundSeconds: v })),
      select('Scoring', SCORING_CHOICES, s.scoring, (v) => SCORING_NAMES[v], (v) => host.setSettings({ scoring: v })),
    );
  }
}
