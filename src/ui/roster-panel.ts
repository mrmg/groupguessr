/** Top-right list of players with status and interactive achievement badges; click a name to turn and face them. */
import { ACHIEVEMENTS, type AchievementId } from '../game/achievements';
import type { Badge } from '../game/protocol';
import { NEAR_SAME_PANO_M } from '../geo/cursor-model';
import type { GameClient } from '../game/client';
import { el } from '../util/dom';
import { bindAchievementTrigger } from './achievement-popover';
import { formatDistance } from './cursor-overlay';

interface Row {
  root: HTMLDivElement;
  main: HTMLButtonElement;
  dot: HTMLSpanElement;
  name: HTMLSpanElement;
  badges: HTMLSpanElement;
  badgeKey: string;
  badgeCounts: Map<AchievementId, number>;
  st: HTMLSpanElement;
}

export interface BadgeOwner {
  name: string;
  color: string;
  isYou: boolean;
}

/** Interactive badge buttons with rich hover/click popovers showing what each achievement was earned for. */
export function badgeEls(
  badges: readonly Badge[],
  owner: BadgeOwner,
  prevCounts?: ReadonlyMap<AchievementId, number>,
): HTMLElement[] {
  return badges.map((b) => {
    const a = ACHIEVEMENTS[b.id];
    const isNew = prevCounts !== undefined && b.n > (prevCounts.get(b.id) ?? 0);
    const btn = el('button', {
      type: 'button',
      class: isNew ? 'badge badge-new' : 'badge',
      'aria-label': `${owner.name}: ${a.name}${b.n > 1 ? ` ×${b.n}` : ''} — ${b.detail ?? a.description}`,
    });
    btn.append(a.icon);
    if (b.n > 1) btn.append(el('sup', { text: String(b.n) }));
    bindAchievementTrigger(btn, () => ({
      id: b.id,
      context: b.n > 1 ? `Earned ×${b.n} this session` : 'Earned this session',
      earners: [
        {
          name: owner.name,
          color: owner.color,
          isYou: owner.isYou,
          count: b.n,
          detail: b.detail,
        },
      ],
    }));
    return btn;
  });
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

  /** `distances`: ground distance to players I can see. */
  update(distances: ReadonlyMap<string, number>): void {
    const { roster, you } = this.client;
    const ids = new Set(roster.map((r) => r.id));
    for (const [id, row] of this.rows) {
      if (!ids.has(id)) {
        row.root.remove();
        this.rows.delete(id);
      }
    }
    const inRound = this.client.phase === 'round';
    for (const r of roster) {
      let row = this.rows.get(r.id);
      if (!row) {
        const dot = el('span', { class: 'dot' });
        const name = el('span', { class: 'nm' });
        const main = el('button', { type: 'button', class: 'roster-main' }, dot, name);
        const badges = el('span', { class: 'badges' });
        const st = el('span', { class: 'st dim' });
        const root = el('div', { class: 'roster-row', role: 'listitem' }, main, badges, st);
        const id = r.id;
        const face = () => {
          if (main.getAttribute('aria-disabled') !== 'true') this.onFace(id);
        };
        main.addEventListener('click', face);
        st.addEventListener('click', face);
        row = {
          root,
          main,
          dot,
          name,
          badges,
          badgeKey: '',
          badgeCounts: new Map(r.badges.map((b) => [b.id, b.n])),
          st,
        };
        this.rows.set(r.id, row);
      }
      this.root.append(row.root); // keeps roster order
      row.dot.style.background = r.color;
      const isYou = r.id === you;
      const nameText = isYou ? `${r.name} (you)` : r.name;
      if (row.name.textContent !== nameText) row.name.textContent = nameText;
      const d = distances.get(r.id);
      const tick = inRound && this.client.locked.has(r.id) ? '✓ ' : '';
      const where = isYou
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

      const badgeKey = r.badges.map((b) => `${b.id}:${b.n}:${b.detail ?? ''}`).join('|') + `|${r.name}|${r.color}`;
      if (badgeKey !== row.badgeKey) {
        const prevCounts = row.badgeKey === '' ? undefined : row.badgeCounts;
        row.badgeKey = badgeKey;
        row.badges.replaceChildren(...badgeEls(r.badges, { name: r.name, color: r.color, isYou }, prevCounts));
        row.badgeCounts = new Map(r.badges.map((b) => [b.id, b.n]));
      }
      row.root.classList.toggle('away', !r.connected);
      const disabled = isYou || !r.connected;
      row.root.classList.toggle('clickable', !disabled);
      row.main.setAttribute('aria-disabled', String(disabled));
      row.main.title = isYou ? 'This is you' : `Turn to face ${r.name}’s cursor`;
    }
  }
}
