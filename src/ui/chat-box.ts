/** A chat log with a message box. Used in the lobby and on the reveal and results screens. */
import type { GameClient } from '../game/client';
import { MAX_CHAT, type ChatLine } from '../game/protocol';
import { el } from '../util/dom';

export class ChatBox {
  readonly root: HTMLElement;
  private log: HTMLOListElement;
  private lastLine: ChatLine | null = null;

  constructor(
    private client: GameClient,
    className = '',
  ) {
    this.log = el('ol', { class: 'chat-log', 'aria-live': 'polite' });
    const input = el('input', { type: 'text', maxlength: String(MAX_CHAT), placeholder: 'Say something…', 'aria-label': 'Chat message', autocomplete: 'off' });
    const form = el('form', { class: 'chat-form' }, input, el('button', { class: 'btn', type: 'submit', text: 'Send' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      client.sendChat(text);
      input.value = '';
    });
    this.root = el('section', { class: `chat ${className}`.trim(), 'aria-label': 'Chat' }, this.log, form);
    client.on('chat', () => this.render());
    client.on('welcome', () => this.render());
    this.render();
  }

  private render() {
    const lines = this.client.chat;
    const from = this.lastLine ? lines.indexOf(this.lastLine) + 1 : 0;
    if (from === 0) this.log.replaceChildren();
    for (const line of lines.slice(from)) {
      const name = el('b', { text: `${line.name}: ` });
      name.style.color = line.color;
      this.log.append(el('li', {}, name, line.text));
    }
    this.lastLine = lines[lines.length - 1] ?? null;
    while (this.log.children.length > 100) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }
}
