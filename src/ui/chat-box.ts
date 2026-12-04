/**
 * Persistent collapsible chat dock shown across every screen (lobby, round,
 * between-rounds reveal, and final standings), with an unread counter when
 * minimised and an inline sound mute toggle.
 */
import type { SoundEngine } from '../audio/sounds';
import type { GameClient } from '../game/client';
import { MAX_CHAT, type ChatLine } from '../game/protocol';
import { el } from '../util/dom';

const SPEAKER_ON_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 7.5h3.2l4.1-3.5v12l-4.1-3.5H3.5z" fill="currentColor"/><path d="M13.6 7a4.2 4.2 0 0 1 0 6M15.8 4.8a7.2 7.2 0 0 1 0 10.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

const SPEAKER_OFF_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 7.5h3.2l4.1-3.5v12l-4.1-3.5H3.5z" fill="currentColor" opacity="0.55"/><path d="M13.5 7.2l4 5.6m0-5.6-4 5.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

const MINIMISE_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

const EXPAND_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9M8 3.5v9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

export interface ChatBoxOptions {
  className?: string;
  sounds?: SoundEngine;
}

export class ChatBox {
  readonly root: HTMLElement;
  private body: HTMLDivElement;
  private log: HTMLOListElement;
  private input: HTMLInputElement;
  private unreadEl: HTMLSpanElement;
  private toggleBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement | null = null;
  private lastLine: ChatLine | null = null;
  private collapsed = false;
  private unread = 0;

  constructor(
    private client: GameClient,
    opts: ChatBoxOptions | string = {},
  ) {
    const { className = '', sounds } = typeof opts === 'string' ? { className: opts, sounds: undefined } : opts;

    this.unreadEl = el('span', { class: 'chat-unread', 'aria-live': 'polite' });
    this.unreadEl.hidden = true;

    this.toggleBtn = el('button', {
      class: 'chat-icon-btn',
      type: 'button',
      title: 'Minimise chat',
      'aria-label': 'Minimise chat',
      'aria-expanded': 'true',
    });
    this.toggleBtn.innerHTML = MINIMISE_SVG;
    this.toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setCollapsed(!this.collapsed);
    });

    const actions = el('div', { class: 'chat-actions' });
    if (sounds) {
      this.muteBtn = el('button', { class: 'chat-icon-btn sound-btn', type: 'button' });
      const syncMute = (muted: boolean) => {
        if (!this.muteBtn) return;
        this.muteBtn.innerHTML = muted ? SPEAKER_OFF_SVG : SPEAKER_ON_SVG;
        this.muteBtn.classList.toggle('muted', muted);
        this.muteBtn.setAttribute('aria-pressed', String(muted));
        this.muteBtn.setAttribute('aria-label', muted ? 'Unmute game sounds' : 'Mute game sounds');
        this.muteBtn.title = muted ? 'Sound off (click to unmute)' : 'Sound on (click to mute)';
      };
      syncMute(sounds.muted);
      sounds.onMuteChange(syncMute);
      this.muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sounds.toggleMuted();
      });
      actions.append(this.muteBtn);
    }
    actions.append(this.toggleBtn);

    const head = el(
      'div',
      { class: 'chat-head' },
      el('span', { class: 'chat-title' }, 'Chat', this.unreadEl),
      actions,
    );
    head.addEventListener('click', () => {
      if (this.collapsed) {
        this.setCollapsed(false);
        this.input.focus();
      }
    });

    this.log = el('ol', { class: 'chat-log', 'aria-live': 'polite' });
    this.input = el('input', {
      type: 'text',
      maxlength: String(MAX_CHAT),
      placeholder: 'Say something…',
      'aria-label': 'Chat message',
      autocomplete: 'off',
    });
    // Prevent typing in chat from triggering Street View or debug key shortcuts.
    for (const evt of ['keydown', 'keyup', 'keypress'] as const) {
      this.input.addEventListener(evt, (e) => e.stopPropagation());
    }
    const form = el('form', { class: 'chat-form' }, this.input, el('button', { class: 'btn', type: 'submit', text: 'Send' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text) return;
      client.sendChat(text);
      this.input.value = '';
    });

    this.body = el('div', { class: 'chat-body' }, this.log, form);
    this.root = el('section', { class: `chat ${className}`.trim(), 'aria-label': 'Chat' }, head, this.body);
    // Keep clicks inside the chat panel from dragging or clicking through to the scene.
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());

    client.on('chat', () => this.render(true, sounds));
    client.on('welcome', () => this.render(false));
    this.render(false);
    // Start compact on narrow phones so chat doesn't cover the map or results sheet; tap to open anytime.
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches) {
      this.setCollapsed(true);
    }
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.body.hidden = collapsed;
    this.root.classList.toggle('collapsed', collapsed);
    this.toggleBtn.innerHTML = collapsed ? EXPAND_SVG : MINIMISE_SVG;
    this.toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    this.toggleBtn.setAttribute('aria-label', collapsed ? 'Open chat' : 'Minimise chat');
    this.toggleBtn.title = collapsed ? 'Open chat' : 'Minimise chat';
    if (!collapsed) {
      this.unread = 0;
      this.syncUnread();
      this.log.scrollTop = this.log.scrollHeight;
    }
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  private syncUnread(): void {
    if (this.unread <= 0) {
      this.unreadEl.hidden = true;
      this.unreadEl.textContent = '';
    } else {
      this.unreadEl.hidden = false;
      this.unreadEl.textContent = this.unread > 99 ? '99+' : String(this.unread);
    }
  }

  private render(live: boolean, sounds?: SoundEngine) {
    const lines = this.client.chat;
    const from = this.lastLine ? lines.indexOf(this.lastLine) + 1 : 0;
    if (from === 0) this.log.replaceChildren();
    const added = lines.slice(from);
    for (const line of added) {
      const name = el('b', { text: `${line.name}: ` });
      name.style.color = line.color;
      this.log.append(el('li', {}, name, line.text));
    }
    this.lastLine = lines[lines.length - 1] ?? null;
    while (this.log.children.length > 100) this.log.firstElementChild?.remove();
    if (!this.collapsed) {
      this.log.scrollTop = this.log.scrollHeight;
    }
    if (live && added.length > 0) {
      const fromOthers = added.filter((l) => l.id !== this.client.you);
      if (fromOthers.length > 0) {
        sounds?.playChatMessage();
        if (this.collapsed) {
          this.unread += fromOthers.length;
          this.syncUnread();
        }
      }
    }
  }
}
