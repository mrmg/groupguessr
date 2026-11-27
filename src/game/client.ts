/**
 * A player's local view of the game, fed by messages from the host.
 * The host's own client gets the same messages in-process.
 */
import type { LatLng } from '../geo/geo';
import {
  DEFAULT_SETTINGS,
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

export type ClientEvent = 'welcome' | 'roster' | 'state' | 'settings' | 'phase' | 'locked' | 'chat' | 'ended';

export class GameClient {
  you: string | null = null;
  mapsKey: string | null = null;
  roster: RosterEntry[] = [];
  /** Latest state of every other connected player, by player id. */
  states = new Map<string, PlayerState>();
  phase: Phase = 'lobby';
  settings: Settings = { ...DEFAULT_SETTINGS };
  round: RoundInfo | null = null;
  /** Local clock time when the round ends, or null with no limit. */
  deadline: number | null = null;
  locked = new Set<string>();
  /** My own pin as the host last had it (restored after a refresh mid-round). */
  myPin: MyPin | null = null;
  reveal: RevealInfo | null = null;
  final: FinalInfo | null = null;
  chat: ChatLine[] = [];
  endedReason: string | null = null;
  private listeners = new Map<ClientEvent, Set<() => void>>();

  constructor(
    private send: (m: ToHost) => void,
    private now: () => number = Date.now,
  ) {}

  hello(name: string, clientId: string): void {
    this.send({ t: 'hello', name, clientId });
  }

  sendState(state: PlayerState): void {
    this.send({ t: 'state', state });
  }

  sendPin(latLng: LatLng | null, locked: boolean): void {
    this.myPin = latLng ? { latLng, locked } : null;
    this.send({ t: 'pin', latLng, locked });
  }

  sendChat(text: string): void {
    this.send({ t: 'chat', text });
  }

  on(event: ClientEvent, cb: () => void): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(cb);
    return () => set.delete(cb);
  }

  player(id: string): RosterEntry | undefined {
    return this.roster.find((r) => r.id === id);
  }

  /** Milliseconds left in the round, or null with no limit. */
  remainingMs(): number | null {
    return this.deadline === null ? null : Math.max(0, this.deadline - this.now());
  }

  receive(m: FromHost): void {
    switch (m.t) {
      case 'welcome':
        this.you = m.you;
        this.mapsKey = m.mapsKey;
        this.roster = m.roster;
        this.states = new Map(Object.entries(m.states).filter(([id]) => id !== m.you));
        this.phase = m.phase;
        this.settings = m.settings;
        this.setRound(m.round);
        this.locked = new Set(m.locked);
        this.myPin = m.yourPin;
        this.reveal = m.reveal;
        this.final = m.final;
        this.chat = m.chat;
        this.emit('welcome');
        this.emit('roster');
        this.emit('phase');
        break;
      case 'roster':
        this.roster = m.roster;
        for (const r of m.roster) if (!r.connected) this.states.delete(r.id);
        this.emit('roster');
        break;
      case 'state':
        if (m.id === this.you) return;
        this.states.set(m.id, m.state);
        this.emit('state');
        break;
      case 'settings':
        this.settings = m.settings;
        this.emit('settings');
        break;
      case 'lobby':
        this.settings = m.settings;
        this.enter('lobby');
        this.setRound(null);
        this.emit('settings');
        this.emit('phase');
        break;
      case 'round':
        this.enter('round');
        this.setRound(m.round);
        this.emit('phase');
        break;
      case 'locked':
        this.locked = new Set(m.ids);
        this.emit('locked');
        break;
      case 'reveal':
        this.phase = 'reveal';
        this.reveal = m.reveal;
        this.deadline = null;
        this.emit('phase');
        break;
      case 'final':
        this.phase = 'final';
        this.final = m.final;
        this.emit('phase');
        break;
      case 'chat':
        this.chat = [...this.chat.slice(-99), m.line];
        this.emit('chat');
        break;
      case 'ended':
        this.endedReason = m.reason;
        this.emit('ended');
        break;
    }
  }

  /** Lobby and new rounds start from a clean slate. */
  private enter(phase: Phase) {
    this.phase = phase;
    this.states.clear();
    this.locked.clear();
    this.myPin = null;
    this.reveal = null;
    this.final = null;
  }

  private setRound(r: RoundInfo | null) {
    this.round = r;
    this.deadline = r && r.remainingMs !== null ? this.now() + r.remainingMs : null;
  }

  private emit(e: ClientEvent) {
    for (const cb of [...(this.listeners.get(e) ?? [])]) cb();
  }
}
