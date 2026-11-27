/** Full-screen reveal after each round, and the final standings after the last. */
import type { LatLng } from '../geo/geo';
import type { GameClient } from '../game/client';
import type { FinalInfo, RevealInfo, RosterEntry } from '../game/protocol';
import type { ScoringMode } from '../game/scoring';
import { ACHIEVEMENTS, type Earned } from '../game/achievements';
import { el } from '../util/dom';
import { ChatBox } from './chat-box';
import { flagEl, pinEl, type Layer, type MapMarker, type WorldMap } from './world-map';

const nf = new Intl.NumberFormat('en-GB');

export function formatMiles(miles: number): string {
  if (miles < 10) return `${miles.toFixed(1)} miles`;
  return `${nf.format(Math.round(miles))} miles`;
}

const SCORING_LABEL: Record<ScoringMode, string> = {
  points: 'Points: closest scores most',
  miles: 'Miles: lowest total wins',
  team: 'Team: everyone’s pins averaged',
};

export interface ResultsOptions {
  client: GameClient;
  map: () => WorldMap;
  isHost: boolean;
  onNext?: () => Promise<void>;
  onLobby?: () => void;
}

export class ResultsOverlay {
  readonly root: HTMLDivElement;
  private layer: Layer | null = null;
  private chat: ChatBox;

  constructor(
    parent: HTMLElement,
    private opts: ResultsOptions,
  ) {
    this.root = el('div', { class: 'results' });
    this.root.hidden = true;
    parent.append(this.root);
    this.chat = new ChatBox(opts.client, 'results-chat');
  }

  hide(): void {
    this.root.hidden = true;
    this.layer?.setMarkers([]);
    this.root.replaceChildren();
  }

  private who(id: string): RosterEntry {
    return this.opts.client.player(id) ?? { id, name: 'Someone', color: '#64748b', ink: '#fff', connected: false, host: false, badges: [] };
  }

  /** "📍 Ann · Pinpoint" list, grouped by achievement. */
  private earnedList(earned: Earned[], title: string): HTMLElement | null {
    if (earned.length === 0) return null;
    // Group by achievement; dedupe by player id (two people can share a name).
    const byId = new Map<string, Set<string>>();
    for (const e of earned) byId.set(e.id, (byId.get(e.id) ?? new Set()).add(e.player));
    const list = el('ul', { class: 'earned' });
    for (const [id, players] of byId) {
      const a = ACHIEVEMENTS[id as keyof typeof ACHIEVEMENTS];
      const who = el('span', {}, el('b', { text: a.name }), ' · ');
      [...players].forEach((pid, i) => {
        const p = this.who(pid);
        const n = el('span', { class: 'who', text: p.name });
        n.style.color = p.color;
        who.append(...(i ? [', ', n] : [n]));
      });
      list.append(el('li', { title: a.description }, el('span', { class: 'icon', 'aria-hidden': 'true', text: a.icon }), who));
    }
    return el('div', { class: 'earned-box' }, el('h3', { text: title }), list);
  }

  private hostName(): string {
    return this.opts.client.roster.find((r) => r.host)?.name ?? 'the host';
  }

  showReveal(r: RevealInfo): void {
    const { client } = this.opts;
    const mode = client.settings.scoring;
    const map = this.opts.map();
    const mapBox = el('div', { class: 'results-map' });
    const list = el('ol', { class: 'results-list' });
    const last = r.index >= r.total;

    const rows = [...r.score.results].sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
    if (r.score.team) {
      list.append(
        el(
          'li',
          { class: 'team-row' },
          el('span', { class: 'dot team' }),
          el('span', { class: 'nm', text: 'Team guess (midpoint)' }),
          el('span', { class: 'dist', text: formatMiles(r.score.team.miles) }),
          el('span', { class: 'pts', text: `${nf.format(r.score.team.points)} pts` }),
        ),
      );
    }
    for (const res of rows) {
      const p = this.who(res.id);
      const dot = el('span', { class: 'dot' });
      dot.style.background = p.color;
      list.append(
        el(
          'li',
          {},
          dot,
          el('span', { class: 'nm', text: p.id === client.you ? `${p.name} (you)` : p.name }),
          el('span', { class: 'dist', text: res.miles === null ? 'No guess' : formatMiles(res.miles) }),
          mode === 'miles' ? null : el('span', { class: 'pts', text: `${nf.format(res.points)} pts` }),
        ),
      );
    }

    const action = this.opts.isHost
      ? this.button(last ? 'See final results' : 'Next round', async (b) => {
          b.disabled = true;
          b.textContent = last ? 'One moment…' : 'Finding a spot…';
          try {
            await this.opts.onNext?.();
          } catch (e) {
            b.disabled = false;
            b.textContent = 'Try again';
            note.textContent = e instanceof Error ? e.message : 'Something went wrong.';
          }
        })
      : el('p', { class: 'dim', text: `Waiting for ${this.hostName()} to carry on…` });
    const note = el('p', { class: 'small dim' });

    this.root.replaceChildren(
      el(
        'div',
        { class: 'results-reveal' },
        mapBox,
        el(
          'aside',
          { class: 'card results-side' },
          el('h2', { text: `Round ${r.index} of ${r.total}` }),
          el('p', { class: 'dim small', text: SCORING_LABEL[mode] }),
          r.answerCountry ? el('p', { class: 'answer-country' }, 'The answer was in ', el('b', { text: r.answerCountry }), '.') : null,
          list,
          this.earnedList(r.earned, 'Achievements this round'),
          action,
          note,
          this.chat.root,
        ),
      ),
    );
    this.root.hidden = false;

    map.mountIn(mapBox);
    map.clearLines();
    this.layer ??= map.layer();
    const markers: MapMarker[] = [{ key: 'answer', latLng: r.score.answer, el: flagEl() }];
    const points: LatLng[] = [r.score.answer];
    for (const res of r.score.results) {
      if (!res.pin) continue;
      const p = this.who(res.id);
      markers.push({ key: res.id, latLng: res.pin, el: pinEl(p.color, p.name, p.ink) });
      map.line(res.pin, r.score.answer, p.color);
      points.push(res.pin);
    }
    if (r.score.team) {
      markers.push({ key: 'team', latLng: r.score.team.midpoint, el: pinEl('#111827', 'Team') });
      map.line(r.score.team.midpoint, r.score.answer, '#111827');
      points.push(r.score.team.midpoint);
    }
    this.layer.setMarkers(markers);
    map.fit(points);
  }

  showFinal(f: FinalInfo): void {
    const { client } = this.opts;
    this.layer?.setMarkers([]);
    const byMiles = f.scoring === 'miles';
    const table = el('ol', { class: 'standings' });
    for (const s of f.standings.players) {
      const p = this.who(s.id);
      const dot = el('span', { class: 'dot' });
      dot.style.background = p.color;
      table.append(
        el(
          'li',
          { class: s.rank === 1 && f.scoring !== 'team' ? 'winner' : '' },
          el('span', { class: 'rank', text: String(s.rank) }),
          dot,
          el('span', { class: 'nm', text: p.id === client.you ? `${p.name} (you)` : p.name }),
          el('span', { class: 'pts', text: byMiles ? formatMiles(s.miles) : `${nf.format(s.points)} pts` }),
        ),
      );
    }
    const team = f.standings.team;
    const title =
      f.scoring === 'team' && team
        ? `Team score: ${nf.format(team.points)} pts`
        : `${this.who(f.standings.players[0]?.id ?? '').name} wins!`;
    const action = this.opts.isHost
      ? this.button('Back to the lobby', () => this.opts.onLobby?.())
      : el('p', { class: 'dim', text: `${this.hostName()} will take everyone back to the lobby. You can also just close this tab.` });

    this.root.replaceChildren(
      el(
        'div',
        { class: 'results-final' },
        el(
          'div',
          { class: 'card' },
          el('h2', { text: 'Final results' }),
          el('p', { class: 'lead', text: title }),
          el('p', { class: 'dim small', text: SCORING_LABEL[f.scoring] }),
          table,
          this.earnedList(f.earned, 'Achievements this game'),
          action,
          this.chat.root,
        ),
      ),
    );
    this.root.hidden = false;
  }

  private button(text: string, onClick: (b: HTMLButtonElement) => unknown): HTMLButtonElement {
    const b = el('button', { class: 'primary', type: 'button', text });
    b.addEventListener('click', () => void onClick(b));
    return b;
  }
}
