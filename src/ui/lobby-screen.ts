/**
 * The lobby: everyone walks around a drawn street with live cursors while they wait,
 * chats, and sees the game settings. The host changes settings and starts the game.
 */
import { directionTo } from '../geo/cursor-model';
import type { GameClient } from '../game/client';
import { MAX_CHAT, ROUND_CHOICES, SCORING_CHOICES, TIME_CHOICES, type ChatLine, type Settings } from '../game/protocol';
import type { ScoringMode } from '../game/scoring';
import { LobbyScene } from '../lobby/street-scene';
import { el } from '../util/dom';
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
  private chatLog: HTMLOListElement;
  private settingsBox: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private raf = 0;
  private last = performance.now();
  private lastRoster = 0;
  private running = false;
  private lastLine: ChatLine | null = null;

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
    this.chatLog = el('ol', { class: 'chat-log', 'aria-live': 'polite' });
    const input = el('input', { type: 'text', maxlength: String(MAX_CHAT), placeholder: 'Say something…', 'aria-label': 'Chat message', autocomplete: 'off' });
    const form = el('form', { class: 'chat-form' }, input, el('button', { class: 'btn', type: 'submit', text: 'Send' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      client.sendChat(text);
      input.value = '';
    });
    const chat = el('section', { class: 'hud chip chat', 'aria-label': 'Chat' }, this.chatLog, form);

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
    client.on('chat', () => this.renderChat());
    this.renderSettings();
    this.renderChat();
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

  private renderChat() {
    const lines = this.client.chat;
    const from = this.lastLine ? lines.indexOf(this.lastLine) + 1 : 0;
    if (from === 0) this.chatLog.replaceChildren();
    for (const line of lines.slice(from)) {
      const name = el('b', { text: `${line.name}: ` });
      name.style.color = line.color;
      this.chatLog.append(el('li', {}, name, line.text));
    }
    this.lastLine = lines[lines.length - 1] ?? null;
    while (this.chatLog.children.length > 100) this.chatLog.firstElementChild?.remove();
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }
}
