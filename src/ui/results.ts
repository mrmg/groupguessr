/** Full-screen reveal after each round, and the final standings after the last. */
import type { LatLng } from '../geo/geo';
import type { GameClient } from '../game/client';
import type { FinalInfo, RevealInfo, RosterEntry } from '../game/protocol';
import type { ScoringMode } from '../game/scoring';
import { ACHIEVEMENTS, GAME_ONLY_ACHIEVEMENTS, type AchievementId, type Earned } from '../game/achievements';
import { el } from '../util/dom';
import { achievementPopover, bindAchievementTrigger, type AchievementEarner } from './achievement-popover';
import { flagEl, pinEl, teamPinEl, type Layer, type MapMarker, type WorldMap } from './world-map';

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

interface GroupedEarner {
  playerId: string;
  count: number;
  detail?: string;
}

export class ResultsOverlay {
  readonly root: HTMLDivElement;
  private layer: Layer | null = null;

  constructor(
    parent: HTMLElement,
    private opts: ResultsOptions,
  ) {
    this.root = el('div', { class: 'results' });
    this.root.hidden = true;
    parent.append(this.root);
  }

  hide(): void {
    achievementPopover.close(true);
    this.root.hidden = true;
    this.layer?.setMarkers([]);
    this.root.replaceChildren();
  }

  private who(id: string): RosterEntry {
    return this.opts.client.player(id) ?? { id, name: 'Someone', color: '#64748b', ink: '#fff', connected: false, host: false, badges: [] };
  }

  /**
   * Interactive achievement cards showing who earned each award, why, and a rich
   * hover/click popover. Cards in `celebrateIds` earned by you get a golden
   * unlock sheen and emblem pop right in place (no duplicate banner).
   */
  private earnedList(
    earned: Earned[],
    title: string,
    contextLabel: string,
    celebrateIds?: ReadonlySet<AchievementId>,
  ): HTMLElement | null {
    if (earned.length === 0) return null;
    const you = this.opts.client.you;

    const byId = new Map<AchievementId, Map<string, GroupedEarner>>();
    for (const e of earned) {
      let players = byId.get(e.id);
      if (!players) byId.set(e.id, (players = new Map()));
      const prev = players.get(e.player);
      players.set(e.player, {
        playerId: e.player,
        count: (prev?.count ?? 0) + 1,
        detail: e.detail ?? prev?.detail,
      });
    }

    // Surface achievements YOU earned first so your awards stand out immediately.
    const groups = [...byId.entries()].sort(([, a], [, b]) => {
      const aYou = you && a.has(you) ? 1 : 0;
      const bYou = you && b.has(you) ? 1 : 0;
      return bYou - aYou;
    });

    const list = el('div', { class: 'earned-cards', role: 'list' });
    groups.forEach(([id, playerMap], idx) => {
      const a = ACHIEVEMENTS[id];
      const entries = [...playerMap.values()];
      const yourEntry = you ? playerMap.get(you) : undefined;
      const youEarned = Boolean(yourEntry);
      const celebrate = youEarned && (!celebrateIds || celebrateIds.has(id));

      const sortedEntries = [...entries].sort((x, y) => Number(y.playerId === you) - Number(x.playerId === you));
      const earners: AchievementEarner[] = sortedEntries.map((entry) => {
        const p = this.who(entry.playerId);
        return {
          name: p.name,
          color: p.color,
          isYou: entry.playerId === you,
          count: entry.count,
          detail: entry.detail,
        };
      });

      const uniqueDetails = new Set(entries.map((e) => e.detail).filter((d): d is string => Boolean(d)));
      let inlineWhy: string;
      if (yourEntry?.detail) {
        inlineWhy = entries.length > 1 && uniqueDetails.size > 1 ? `You: ${yourEntry.detail}` : yourEntry.detail;
      } else if (entries.length === 1 && entries[0]?.detail) {
        inlineWhy = entries[0].detail;
      } else if (uniqueDetails.size === 1) {
        inlineWhy = [...uniqueDetails][0]!;
      } else {
        inlineWhy = a.description;
      }

      const whoLine = el('span', { class: 'earned-who' });
      sortedEntries.forEach((entry, i) => {
        const p = this.who(entry.playerId);
        const label = entry.playerId === you ? `${p.name} (you)` : p.name;
        const n = el('span', { class: 'who', text: entry.count > 1 ? `${label} ×${entry.count}` : label });
        n.style.color = p.color;
        whoLine.append(...(i ? [', ', n] : [n]));
      });

      const classes = ['earned-card'];
      if (youEarned) classes.push('earned-yours');
      if (celebrate) classes.push('earned-celebrate');

      const card = el(
        'button',
        {
          type: 'button',
          role: 'listitem',
          class: classes.join(' '),
          'aria-label': `${a.name}: ${inlineWhy}. Click for details.`,
        },
        celebrate ? el('span', { class: 'earned-sheen', 'aria-hidden': 'true' }) : null,
        el('span', { class: 'earned-icon', 'aria-hidden': 'true', text: a.icon }),
        el(
          'span',
          { class: 'earned-copy' },
          el(
            'span',
            { class: 'earned-head' },
            el('b', { text: a.name }),
            youEarned ? el('span', { class: 'earned-you-pill', text: celebrate ? '★ You' : 'You' }) : null,
          ),
          whoLine,
          el('span', { class: 'earned-why', text: inlineWhy }),
        ),
        el('span', { class: 'earned-info-hint', 'aria-hidden': 'true', text: 'i' }),
      );
      card.style.setProperty('--stagger', `${Math.min(idx * 45, 225)}ms`);

      bindAchievementTrigger(card, () => ({
        id,
        context: contextLabel,
        earners,
      }));
      list.append(card);
    });

    return el(
      'div',
      { class: 'earned-box' },
      el(
        'div',
        { class: 'earned-box-head' },
        el('h3', { text: title }),
        el('span', { class: 'earned-tip dim', text: 'Hover or click for details' }),
      ),
      list,
    );
  }

  private hostName(): string {
    return this.opts.client.roster.find((r) => r.host)?.name ?? 'the host';
  }

  /**
   * Team-first score block used on both between-rounds reveal and final standings
   * in Team mode: leads with the shared team score & distance, and nests each
   * teammate's individual distance quietly underneath.
   */
  private teamScoreCard(opts: {
    eyebrow: string;
    pill?: string;
    points: number;
    distanceText: string;
    breakdownTitle: string;
    members: { id: string; distance: string; missing?: boolean }[];
    final?: boolean;
  }): HTMLElement {
    const you = this.opts.client.you;
    const hero = el(
      'div',
      { class: 'team-score-hero' },
      el(
        'div',
        { class: 'team-score-eyebrow' },
        el('span', { class: 'dot team', 'aria-hidden': 'true' }),
        el('span', { class: 'team-score-label', text: opts.eyebrow }),
        opts.pill ? el('span', { class: 'team-score-pill', text: opts.pill }) : null,
      ),
      el(
        'div',
        { class: 'team-score-primary' },
        el(
          'div',
          { class: 'team-score-pts' },
          el('span', { class: 'team-score-num', text: nf.format(opts.points) }),
          el('span', { class: 'team-score-unit', text: 'pts' }),
        ),
        el('span', { class: 'team-score-dist', text: opts.distanceText }),
      ),
    );

    const membersList = el('ul', { class: 'team-members-list' });
    for (const m of opts.members) {
      const p = this.who(m.id);
      const dot = el('span', { class: 'dot' });
      dot.style.background = p.color;
      membersList.append(
        el(
          'li',
          { class: m.missing ? 'team-member-row missing' : 'team-member-row' },
          dot,
          el('span', { class: 'nm', text: p.id === you ? `${p.name} (you)` : p.name }),
          el('span', { class: 'dist', text: m.distance }),
        ),
      );
    }

    const chev = el('span', { class: 'team-chev', 'aria-hidden': 'true' });
    chev.innerHTML =
      '<svg viewBox="0 0 12 12"><path d="M4 2.5 8 6 4 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    const summary = el(
      'summary',
      { class: 'team-members-summary' },
      chev,
      el('span', { text: opts.breakdownTitle }),
      el('span', { class: 'team-members-count', text: String(opts.members.length) }),
    );
    const breakdown = el('details', { class: 'team-members', open: '' }, summary, membersList);

    return el(
      'section',
      { class: opts.final ? 'team-score-card team-score-final' : 'team-score-card' },
      hero,
      opts.members.length > 0 ? breakdown : null,
    );
  }

  showReveal(r: RevealInfo, celebrateNew = false): void {
    achievementPopover.close(true);
    const { client } = this.opts;
    const mode = client.settings.scoring;
    const map = this.opts.map();
    const mapBox = el('div', { class: 'results-map' });
    const last = r.index >= r.total;

    const rows = [...r.score.results].sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
    let scoreBlock: HTMLElement;
    if (mode === 'team') {
      const pinnedCount = rows.filter((x) => x.pin !== null).length;
      const pinWord = pinnedCount === 1 ? '1 pin' : `${pinnedCount} pins`;
      scoreBlock = this.teamScoreCard({
        eyebrow: 'Team score',
        pill: r.score.team ? `Midpoint of ${pinWord}` : 'No pins placed',
        points: r.score.team?.points ?? 0,
        distanceText: r.score.team ? `${formatMiles(r.score.team.miles)} from answer` : 'No guess',
        breakdownTitle: 'Individual distances',
        members: rows.map((res) => ({
          id: res.id,
          distance: res.miles === null ? 'No guess' : formatMiles(res.miles),
          missing: res.miles === null,
        })),
      });
    } else {
      const list = el('ol', { class: 'results-list' });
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
      scoreBlock = list;
    }

    const note = el('p', { class: 'small dim results-note' });
    note.hidden = true;
    const action = this.opts.isHost
      ? this.button(last ? 'See final results' : 'Next round', async (b) => {
          b.disabled = true;
          b.textContent = last ? 'One moment…' : 'Finding a spot…';
          note.hidden = true;
          try {
            await this.opts.onNext?.();
          } catch (e) {
            b.disabled = false;
            b.textContent = 'Try again';
            note.textContent = e instanceof Error ? e.message : 'Something went wrong.';
            note.hidden = false;
          }
        })
      : el('p', { class: 'dim small waiting-foot', text: `Waiting for ${this.hostName()} to carry on…` });

    const scrollBody = el(
      'div',
      { class: 'results-side-scroll' },
      el('h2', { text: `Round ${r.index} of ${r.total}` }),
      el('p', { class: 'dim small', text: SCORING_LABEL[mode] }),
      r.answerCountry ? el('p', { class: 'answer-country' }, 'The answer was in ', el('b', { text: r.answerCountry }), '.') : null,
      scoreBlock,
      this.earnedList(r.earned, 'Achievements this round', `Round ${r.index} of ${r.total}`, celebrateNew ? undefined : new Set()),
    );
    const footer = el('div', { class: 'results-side-foot' }, action, note);

    this.root.replaceChildren(
      el(
        'div',
        { class: 'results-reveal' },
        mapBox,
        el('aside', { class: 'card results-side' }, scrollBody, footer),
      ),
    );
    this.root.hidden = false;

    map.mountIn(mapBox);
    map.clearLines();
    this.layer ??= map.layer();
    const markers: MapMarker[] = [{ key: 'answer', latLng: r.score.answer, el: flagEl() }];
    const points: LatLng[] = [r.score.answer];
    const team = r.score.team;
    for (const res of r.score.results) {
      if (!res.pin) continue;
      const p = this.who(res.id);
      markers.push({ key: res.id, latLng: res.pin, el: pinEl(p.color, p.name, p.ink) });
      if (team) {
        // In Team mode, each player's pin converges onto the shared team midpoint.
        map.line(res.pin, team.midpoint, p.color, { dashed: true, weight: 2, opacity: 0.68, zIndex: 1 });
      } else {
        map.line(res.pin, r.score.answer, p.color);
      }
      points.push(res.pin);
    }
    if (team) {
      markers.push({ key: 'team', latLng: team.midpoint, el: teamPinEl('Team') });
      // Crisp white halo + bold dark solid line so the measured team distance stands out immediately.
      map.line(team.midpoint, r.score.answer, '#ffffff', { weight: 6.5, opacity: 0.92, zIndex: 2 });
      map.line(team.midpoint, r.score.answer, '#111827', { weight: 3.5, opacity: 1, zIndex: 3 });
      points.push(team.midpoint);
    }
    this.layer.setMarkers(markers);
    map.fit(points, { top: 72, right: 60, bottom: 90, left: 60 });
  }

  showFinal(f: FinalInfo, celebrateGameAwards = false): void {
    achievementPopover.close(true);
    const { client } = this.opts;
    this.layer?.setMarkers([]);
    const isTeam = f.scoring === 'team';
    const byMiles = f.scoring === 'miles';
    const team = f.standings.team;

    let bodyBlock: HTMLElement;
    if (isTeam) {
      const sortedByDist = [...f.standings.players].sort((a, b) => a.miles - b.miles);
      bodyBlock = this.teamScoreCard({
        eyebrow: 'Final team score',
        points: team?.points ?? 0,
        distanceText: team ? `${formatMiles(team.miles)} total distance` : 'No guesses',
        breakdownTitle: 'Individual total distances',
        members: sortedByDist.map((s) => ({
          id: s.id,
          distance: formatMiles(s.miles),
        })),
        final: true,
      });
    } else {
      const table = el('ol', { class: 'standings' });
      for (const s of f.standings.players) {
        const p = this.who(s.id);
        const dot = el('span', { class: 'dot' });
        dot.style.background = p.color;
        table.append(
          el(
            'li',
            { class: s.rank === 1 ? 'winner' : '' },
            el('span', { class: 'rank', text: String(s.rank) }),
            dot,
            el('span', { class: 'nm', text: p.id === client.you ? `${p.name} (you)` : p.name }),
            el('span', { class: 'pts', text: byMiles ? formatMiles(s.miles) : `${nf.format(s.points)} pts` }),
          ),
        );
      }
      bodyBlock = table;
    }

    const action = this.opts.isHost
      ? this.button('Back to the lobby', () => this.opts.onLobby?.())
      : el('p', {
          class: 'dim small waiting-foot',
          text: `${this.hostName()} will take everyone back to the lobby. You can also just close this tab.`,
        });

    const scrollBody = el(
      'div',
      { class: 'results-final-scroll' },
      el('h2', { text: 'Final results' }),
      isTeam ? null : el('p', { class: 'lead', text: `${this.who(f.standings.players[0]?.id ?? '').name} wins!` }),
      el('p', { class: 'dim small', text: SCORING_LABEL[f.scoring] }),
      bodyBlock,
      this.earnedList(
        f.earned,
        'Achievements this game',
        'Earned during this game',
        celebrateGameAwards ? GAME_ONLY_ACHIEVEMENTS : new Set(),
      ),
    );
    const footer = el('div', { class: 'results-side-foot' }, action);

    this.root.replaceChildren(
      el('div', { class: 'results-final' }, el('div', { class: 'card results-final-card' }, scrollBody, footer)),
    );
    this.root.hidden = false;
  }

  private button(text: string, onClick: (b: HTMLButtonElement) => unknown): HTMLButtonElement {
    const b = el('button', { class: 'primary', type: 'button', text });
    b.addEventListener('click', () => void onClick(b));
    return b;
  }
}
