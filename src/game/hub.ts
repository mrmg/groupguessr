/**
 * The host's authoritative game state. Runs only in the host's browser.
 *
 * Phases: lobby → round → reveal → round → … → final → lobby.
 * Owns the roster, colours, settings, chat, latest player states, each round's
 * private pins and the scores, and relays each player's state to everyone else.
 */
import type { CountryIndex } from '../geo/countries';
import type { LatLng } from '../geo/geo';
import { gameAchievements, roundAchievements, type AchievementId, type Earned } from './achievements';
import type { Transport } from '../net/transport';
import { pickColour } from './palette';
import {
  cleanName,
  DEFAULT_SETTINGS,
  ROUND_CHOICES,
  SCORING_CHOICES,
  TIME_CHOICES,
  type ChatLine,
  type FinalInfo,
  type FromHost,
  type MyPin,
  type Phase,
  type PlayerState,
  type RevealInfo,
  type RosterEntry,
  type RoundInfo,
  type Settings,
  type ToHost,
} from './protocol';
import { parseToHost } from './protocol';
import { scoreRound, standings, type RoundScore } from './scoring';

/** Peer id used for the host's own in-process client. */
export const LOCAL_PEER = '@local';
/** Most players a game holds, connected or remembered (well under the protocol's roster limit). */
export const MAX_PLAYERS = 16;
export const CHAT_HISTORY = 50;

export interface PickedLocation {
  panoId: string;
  latLng: LatLng;
  heading: number;
}

interface Player {
  entry: RosterEntry;
  peer: string | null;
  state: PlayerState | null;
}

interface Pin {
  latLng: LatLng | null;
  locked: boolean;
}

interface CurrentRound {
  base: Omit<RoundInfo, 'remainingMs'>;
  startedAt: number;
  deadline: number | null;
  pins: Map<string, Pin>;
  /** When each player last locked in (ms after the start). */
  lockedAt: Map<string, number>;
  /** Spots each player has stood on this round. */
  spots: Map<string, Set<string>>;
}

/** Country lookups count a pin up to this far off a coarse coastline as on land. */
const COAST_TOLERANCE_KM = 25;
const MAX_SPOTS_TRACKED = 100;

export interface HubOptions {
  transport: Transport;
  mapsKey: string;
  host: { name: string; clientId: string };
  /** Delivers host messages to the host's own GameClient. */
  deliverLocal: (m: FromHost) => void;
  /** Finds the next round's location (Street View lookups). */
  pickLocation: () => Promise<PickedLocation>;
  now?: () => number;
  /** Schedule `fn` after `ms`; returns a cancel function. */
  setTimer?: (fn: () => void, ms: number) => () => void;
  /** Country borders for the country achievements, once loaded (null until then or if unavailable). */
  countries?: () => CountryIndex | null;
}

const defaultTimer = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

export class Hub {
  private players = new Map<string, Player>();
  private peers = new Map<string, string>();
  private readonly hostId: string;
  private readonly unsubs: (() => void)[] = [];
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => () => void;

  private _phase: Phase = 'lobby';
  private _settings: Settings = { ...DEFAULT_SETTINGS };
  private round: CurrentRound | null = null;
  private cancelTimer: (() => void) | null = null;
  private scores: RoundScore[] = [];
  private reveal: RevealInfo | null = null;
  private final: FinalInfo | null = null;
  private chat: ChatLine[] = [];
  /** Achievement tallies (count + most recent earn detail) for the whole session, by player. */
  private badges = new Map<string, Map<AchievementId, { n: number; detail?: string }>>();
  /** Everything earned in the current game, for the final screen. */
  private gameEarned: Earned[] = [];
  private _busy = false;
  private closed = false;
  /** Bumped when the game moves on, so a slow location lookup can't deal a stale round. */
  private generation = 0;

  constructor(private opts: HubOptions) {
    this.now = opts.now ?? Date.now;
    this.setTimer = opts.setTimer ?? defaultTimer;
    this.hostId = opts.host.clientId;
    const c = pickColour([]);
    this.players.set(this.hostId, {
      entry: { id: this.hostId, name: cleanName(opts.host.name), color: c.fill, ink: c.ink, connected: true, host: true, badges: [] },
      peer: LOCAL_PEER,
      state: null,
    });
    this.unsubs.push(
      opts.transport.onMessage((from, raw) => {
        const m = parseToHost(raw);
        if (m) this.receive(from, m);
      }),
      opts.transport.onPeerLeave((peer) => this.peerLeft(peer)),
    );
    opts.deliverLocal(this.welcomeFor(this.hostId));
  }

  get roster(): RosterEntry[] {
    return [...this.players.values()].map((p) => ({
      ...p.entry,
      badges: [...(this.badges.get(p.entry.id) ?? [])].map(([id, b]) => (b.detail ? { id, n: b.n, detail: b.detail } : { id, n: b.n })),
    }));
  }
  get phase(): Phase {
    return this._phase;
  }
  get settings(): Settings {
    return { ...this._settings };
  }
  /** True while the next location is being looked up. */
  get busy(): boolean {
    return this._busy;
  }

  receive(peer: string, msg: ToHost): void {
    if (this.closed) return;
    // Rounds also end on incoming traffic, so a throttled background host tab can't stall them.
    this.tick();
    if (msg.t === 'hello') return this.hello(peer, msg.name, msg.clientId);
    const id = peer === LOCAL_PEER ? this.hostId : this.peers.get(peer);
    const player = id ? this.players.get(id) : undefined;
    if (!id || !player) return;
    switch (msg.t) {
      case 'state': {
        // Map cursors are only shared in team games; otherwise others just see that you're on the map.
        const state = this._settings.scoring === 'team' ? msg.state : { ...msg.state, mapCursor: null };
        player.state = state;
        const r = this.round;
        if (this._phase === 'round' && r) {
          // Start counting once they're at this round's start, so stray states from before don't count as moves.
          let spots = r.spots.get(id);
          if (!spots && state.pano === r.base.panoId) r.spots.set(id, (spots = new Set()));
          if (spots && spots.size < MAX_SPOTS_TRACKED) spots.add(state.pano);
        }
        const out: FromHost = { t: 'state', id, state };
        for (const p of this.players.values()) {
          if (p.peer && p.peer !== peer && p.peer !== LOCAL_PEER) this.opts.transport.send(p.peer, out);
        }
        if (peer !== LOCAL_PEER) this.opts.deliverLocal(out);
        return;
      }
      case 'pin':
        return this.pin(id, msg.latLng, msg.locked);
      case 'chat': {
        const line: ChatLine = { id, name: player.entry.name, color: player.entry.color, text: msg.text, at: this.now() };
        this.chat.push(line);
        if (this.chat.length > CHAT_HISTORY) this.chat.splice(0, this.chat.length - CHAT_HISTORY);
        this.sendAll({ t: 'chat', line });
        return;
      }
    }
  }

  /** Host only, in the lobby (or on the results screen before going back). */
  setSettings(s: Partial<Settings>): void {
    if (this._phase === 'round' || this._phase === 'reveal') return;
    const next = { ...this._settings, ...s };
    if (!(ROUND_CHOICES as readonly number[]).includes(next.rounds)) next.rounds = this._settings.rounds;
    if (!(TIME_CHOICES as readonly number[]).includes(next.roundSeconds)) next.roundSeconds = this._settings.roundSeconds;
    if (!SCORING_CHOICES.includes(next.scoring)) next.scoring = this._settings.scoring;
    // Leaving team mode: forget any map cursors we were holding.
    if (next.scoring !== 'team') for (const p of this.players.values()) if (p.state) p.state = { ...p.state, mapCursor: null };
    this._settings = next;
    this.sendAll({ t: 'settings', settings: this.settings });
  }

  async startGame(): Promise<void> {
    if (this._phase === 'round' || this._phase === 'reveal' || this._busy) return;
    await this.startRound(1);
  }

  /** From the reveal: the next round, or the final results after the last one. */
  async nextRound(): Promise<void> {
    if (this._phase !== 'reveal' || !this.reveal || this._busy) return;
    if (this.reveal.index >= this.reveal.total) return this.showFinal();
    await this.startRound(this.reveal.index + 1);
  }

  /** Everyone back to the lobby. */
  toLobby(): void {
    this.generation++;
    this.stopTimer();
    this._phase = 'lobby';
    this.round = null;
    this.reveal = null;
    this.final = null;
    this.clearStates();
    this.sendAll({ t: 'lobby', settings: this.settings });
  }

  /** End the round early if everyone has locked in or time is up. Safe to call often. */
  tick(): void {
    const r = this.round;
    if (this._phase !== 'round' || !r) return;
    const timeUp = r.deadline !== null && this.now() >= r.deadline;
    const connected = [...this.players.values()].filter((p) => p.entry.connected);
    const allLocked = connected.length > 0 && connected.every((p) => r.pins.get(p.entry.id)?.locked);
    if (timeUp || allLocked) this.endRound();
  }

  close(reason: string): void {
    this.generation++;
    this.sendAll({ t: 'ended', reason });
    this.stopTimer();
    this.closed = true;
    for (const u of this.unsubs.splice(0)) u();
  }

  // ---------- rounds ----------

  private async startRound(index: number) {
    this._busy = true;
    const gen = this.generation;
    let loc: PickedLocation;
    try {
      loc = await this.opts.pickLocation();
    } finally {
      this._busy = false;
    }
    if (this.closed || gen !== this.generation) return;
    if (index === 1) {
      // A new game: only forget the last one once the first round is definitely starting.
      this.scores = [];
      this.final = null;
    }
    this.stopTimer();
    const total = this._settings.rounds;
    const ms = this._settings.roundSeconds * 1000;
    if (index === 1) this.gameEarned = [];
    this.round = {
      base: { index, total, panoId: loc.panoId, latLng: loc.latLng, heading: loc.heading },
      startedAt: this.now(),
      deadline: ms > 0 ? this.now() + ms : null,
      pins: new Map(),
      lockedAt: new Map(),
      spots: new Map(),
    };
    this.reveal = null;
    this._phase = 'round';
    this.clearStates();
    if (ms > 0) this.cancelTimer = this.setTimer(() => this.tick(), ms + 50);
    this.sendAll({ t: 'round', round: this.roundInfo()! });
  }

  private roundInfo(): RoundInfo | null {
    const r = this.round;
    if (!r) return null;
    return { ...r.base, remainingMs: r.deadline === null ? null : Math.max(0, r.deadline - this.now()) };
  }

  private lockedIds(): string[] {
    return this.round ? [...this.round.pins.entries()].filter(([, p]) => p.locked).map(([id]) => id) : [];
  }

  private pin(id: string, latLng: LatLng | null, locked: boolean) {
    const r = this.round;
    if (this._phase !== 'round' || !r) return;
    const before = r.pins.get(id)?.locked ?? false;
    const nowLocked = locked && latLng !== null;
    r.pins.set(id, { latLng, locked: nowLocked });
    if (nowLocked && !before) r.lockedAt.set(id, this.now() - r.startedAt);
    else if (!nowLocked) r.lockedAt.delete(id);
    if (before !== (locked && latLng !== null)) this.sendAll({ t: 'locked', ids: this.lockedIds() });
    this.tick();
  }

  private endRound() {
    const r = this.round;
    if (!r) return;
    this.stopTimer();
    // Everyone still here takes part; anyone who left but had pinned still counts.
    const ids = new Set([...this.players.values()].filter((p) => p.entry.connected).map((p) => p.entry.id));
    for (const [id, pin] of r.pins) if (pin.latLng) ids.add(id);
    const score = scoreRound(
      r.base.latLng,
      [...ids].map((id) => ({ id, pin: r.pins.get(id)?.latLng ?? null })),
      this._settings.scoring,
    );
    this.scores.push(score);

    const countries = this.opts.countries?.() ?? null;
    const answerCountry = countries?.lookup(r.base.latLng, COAST_TOLERANCE_KM) ?? null;
    const pinCountry = new Map<string, string | null>();
    const pinCountryName = new Map<string, string | null>();
    if (countries) {
      for (const res of score.results) {
        if (!res.pin) continue;
        const found = countries.lookup(res.pin, COAST_TOLERANCE_KM);
        pinCountry.set(res.id, found?.id ?? null);
        pinCountryName.set(res.id, found?.name ?? null);
      }
    }
    const playerNames = new Map<string, string>([...this.players.values()].map((p) => [p.entry.id, p.entry.name]));
    const lockedAtMs = new Map([...r.lockedAt].filter(([id]) => r.pins.get(id)?.locked));
    const earned = roundAchievements({
      score,
      answerCountry: answerCountry?.id ?? null,
      answerCountryName: answerCountry?.name ?? null,
      neighbours: answerCountry && countries ? countries.neighbours(answerCountry.id) : new Set(),
      pinCountry,
      pinCountryName,
      playerNames,
      roundIndex: r.base.index,
      lockedAtMs,
      roundMs: r.deadline === null ? null : r.deadline - r.startedAt,
      moves: new Map([...r.spots].map(([id, set]) => [id, set.size])),
    });
    this.award(earned);

    this.reveal = { index: r.base.index, total: r.base.total, score, answerCountry: answerCountry?.name ?? null, earned };
    this._phase = 'reveal';
    this.sendAll({ t: 'reveal', reveal: this.reveal });
    if (earned.length) this.sendRoster();
  }

  private showFinal() {
    const mode = this._settings.scoring;
    const s = standings(this.scores, mode);
    const earned = gameAchievements(this.scores, s, mode);
    this.award(earned);
    this.final = { scoring: mode, standings: s, earned: [...this.gameEarned] };
    this.round = null;
    this._phase = 'final';
    this.sendAll({ t: 'final', final: this.final });
    if (earned.length) this.sendRoster();
  }

  private award(earned: Earned[]) {
    for (const e of earned) {
      let tally = this.badges.get(e.player);
      if (!tally) this.badges.set(e.player, (tally = new Map()));
      const prev = tally.get(e.id);
      tally.set(e.id, { n: (prev?.n ?? 0) + 1, detail: e.detail ?? prev?.detail });
      this.gameEarned.push(e);
    }
  }

  private stopTimer() {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private clearStates() {
    for (const p of this.players.values()) p.state = null;
  }

  // ---------- players ----------

  private hello(peer: string, name: string, clientId: string) {
    if (peer === LOCAL_PEER || clientId === this.hostId) return;
    let player = this.players.get(clientId);
    if (player) {
      if (player.peer && player.peer !== peer && player.peer !== LOCAL_PEER) {
        // Same player from a new tab (or a refresh before the old link dropped): stop the old one.
        this.opts.transport.send(player.peer, { t: 'ended', reason: 'You joined this game from another tab, so this one has stopped.' } satisfies FromHost);
        this.peers.delete(player.peer);
      }
      player.peer = peer;
      player.entry.name = name;
      // Keep their colour unless someone else picked it up while they were away.
      const clash = [...this.players.values()].some((p) => p !== player && p.entry.connected && p.entry.color === player!.entry.color);
      if (clash) Object.assign(player.entry, this.freeColour());
      player.entry.connected = true;
    } else {
      if (!this.makeRoom()) {
        this.opts.transport.send(peer, { t: 'ended', reason: 'This game is full.' } satisfies FromHost);
        return;
      }
      player = {
        entry: { id: clientId, name, ...this.freeColour(), connected: true, host: false, badges: [] },
        peer,
        state: null,
      };
      this.players.set(clientId, player);
    }
    // A transport peer can only be one player.
    const prev = this.peers.get(peer);
    if (prev && prev !== clientId) this.peerLeft(peer);
    this.peers.set(peer, clientId);
    this.opts.transport.send(peer, this.welcomeFor(clientId));
    this.sendRoster();
  }

  private freeColour(): { color: string; ink: string } {
    const c = pickColour([...this.players.values()].filter((p) => p.entry.connected).map((p) => p.entry.color));
    return { color: c.fill, ink: c.ink };
  }

  /** Forget the longest-departed players if the game is at capacity. False if everyone is connected. */
  private makeRoom(): boolean {
    while (this.players.size >= MAX_PLAYERS) {
      // Never forget someone whose pin is in the round being played.
      const gone = [...this.players.entries()].find(([id, p]) => !p.entry.connected && !this.round?.pins.get(id)?.latLng);
      if (!gone) return false;
      this.players.delete(gone[0]);
    }
    return true;
  }

  private peerLeft(peer: string) {
    const id = this.peers.get(peer);
    if (!id) return;
    this.peers.delete(peer);
    const p = this.players.get(id);
    if (!p || p.peer !== peer) return;
    p.peer = null;
    p.state = null;
    p.entry.connected = false;
    this.sendRoster();
    // The round may now be waiting only on people who have locked in.
    this.tick();
  }

  private welcomeFor(id: string): FromHost {
    const states: Record<string, PlayerState> = Object.create(null);
    const team = this._settings.scoring === 'team';
    for (const [pid, p] of this.players)
      if (pid !== id && p.state && p.entry.connected) states[pid] = team ? p.state : { ...p.state, mapCursor: null };
    return {
      t: 'welcome',
      you: id,
      mapsKey: this.opts.mapsKey,
      roster: this.roster,
      states,
      phase: this._phase,
      settings: this.settings,
      round: this._phase === 'round' ? this.roundInfo() : null,
      locked: this._phase === 'round' ? this.lockedIds() : [],
      yourPin: this.yourPin(id),
      reveal: this._phase === 'reveal' ? this.reveal : null,
      final: this._phase === 'final' ? this.final : null,
      chat: [...this.chat],
    };
  }

  private yourPin(id: string): MyPin | null {
    const pin = this._phase === 'round' ? this.round?.pins.get(id) : undefined;
    return pin?.latLng ? { latLng: pin.latLng, locked: pin.locked } : null;
  }

  private sendRoster() {
    this.sendAll({ t: 'roster', roster: this.roster });
  }

  private sendAll(m: FromHost) {
    for (const p of this.players.values()) if (p.peer && p.peer !== LOCAL_PEER) this.opts.transport.send(p.peer, m);
    this.opts.deliverLocal(m);
  }
}
