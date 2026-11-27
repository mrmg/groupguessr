/**
 * A player's local view of the game, fed by messages from the host.
 * The host's own client gets the same messages in-process.
 */
import type { FromHost, PlayerState, RosterEntry, StartSpot, ToHost } from './protocol';

export type ClientEvent = 'welcome' | 'roster' | 'start' | 'state' | 'ended';

export class GameClient {
  you: string | null = null;
  mapsKey: string | null = null;
  start: StartSpot | null = null;
  roster: RosterEntry[] = [];
  /** Latest state of every other connected player, by player id. */
  states = new Map<string, PlayerState>();
  endedReason: string | null = null;
  private listeners = new Map<ClientEvent, Set<() => void>>();

  constructor(private send: (m: ToHost) => void) {}

  hello(name: string, clientId: string): void {
    this.send({ t: 'hello', name, clientId });
  }

  sendState(state: PlayerState): void {
    this.send({ t: 'state', state });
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

  receive(m: FromHost): void {
    switch (m.t) {
      case 'welcome':
        this.you = m.you;
        this.mapsKey = m.mapsKey;
        this.start = m.start;
        this.roster = m.roster;
        this.states = new Map(Object.entries(m.states).filter(([id]) => id !== m.you));
        this.emit('welcome');
        this.emit('roster');
        break;
      case 'roster':
        this.roster = m.roster;
        for (const r of m.roster) if (!r.connected) this.states.delete(r.id);
        this.emit('roster');
        break;
      case 'start':
        this.start = m.start;
        this.emit('start');
        break;
      case 'state':
        if (m.id === this.you) return;
        this.states.set(m.id, m.state);
        this.emit('state');
        break;
      case 'ended':
        this.endedReason = m.reason;
        this.emit('ended');
        break;
    }
  }

  private emit(e: ClientEvent) {
    for (const cb of [...(this.listeners.get(e) ?? [])]) cb();
  }
}
