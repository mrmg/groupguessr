/** Top-right list of players with a status each; click a name to turn and face them. */
import { NEAR_SAME_PANO_M } from '../geo/cursor-model';
import type { GameClient } from '../game/client';
import { el } from '../util/dom';
import { formatDistance } from './cursor-overlay';

interface Row {
  btn: HTMLButtonElement;
  dot: HTMLSpanElement;
  name: HTMLSpanElement;
  st: HTMLSpanElement;
}

export class RosterPanel {
  readonly root: HTMLDivElement;
  private rows = new Map<string, Row>();

  constructor(
    parent: HTMLElement,
    private client: GameClient,
    private onFace: (id: string) => void,
  ) {
    this.root = el('div', { class: 'hud chip roster', role: 'list', 'aria-label': 'Players' });
    parent.append(this.root);
  }

  /** `distances`: ground distance to players I can see; `extra`: optional per-player status override. */
  update(distances: ReadonlyMap<string, number>): void {
    const { roster, you } = this.client;
    const ids = new Set(roster.map((r) => r.id));
    for (const [id, row] of this.rows) {
      if (!ids.has(id)) {
        row.btn.remove();
        this.rows.delete(id);
      }
    }
    const inRound = this.client.phase === 'round';
    for (const r of roster) {
      let row = this.rows.get(r.id);
      if (!row) {
        const dot = el('span', { class: 'dot' });
        const name = el('span', { class: 'nm' });
        const st = el('span', { class: 'st dim' });
        const btn = el('button', { type: 'button', role: 'listitem' }, dot, name, st);
        const id = r.id;
        btn.addEventListener('click', () => this.onFace(id));
        row = { btn, dot, name, st };
        this.rows.set(r.id, row);
      }
      this.root.append(row.btn); // keeps roster order
      row.dot.style.background = r.color;
      const nameText = r.id === you ? `${r.name} (you)` : r.name;
      if (row.name.textContent !== nameText) row.name.textContent = nameText;
      const d = distances.get(r.id);
      const tick = inRound && this.client.locked.has(r.id) ? '✓ ' : '';
      const where =
        r.id === you
          ? r.host
            ? 'host'
            : ''
          : !r.connected
            ? 'away'
            : this.client.states.get(r.id)?.mode === 'map'
              ? 'on map'
              : d === undefined
                ? ''
                : d <= NEAR_SAME_PANO_M
                  ? 'with you'
                  : formatDistance(d);
      const status = tick + where;
      if (row.st.textContent !== status) row.st.textContent = status;
      row.btn.classList.toggle('away', !r.connected);
      row.btn.disabled = r.id === you || !r.connected;
      row.btn.title = r.id === you ? 'This is you' : `Turn to face ${r.name}’s cursor`;
    }
  }
}
