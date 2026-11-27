/**
 * The host's authoritative game state. Runs only in the host's browser.
 * Owns the roster, colours, latest player states and the start panorama,
 * and relays each player's state to everyone else.
 */
import type { Transport } from '../net/transport';
import { pickColour } from './palette';
import {
  cleanName,
  parseToHost,
  type FromHost,
  type PlayerState,
  type RosterEntry,
  type StartSpot,
  type ToHost,
} from './protocol';

/** Peer id used for the host's own in-process client. */
export const LOCAL_PEER = '@local';
/** Most players a game holds, connected or remembered (well under the protocol's roster limit). */
export const MAX_PLAYERS = 16;

interface Player {
  entry: RosterEntry;
  peer: string | null;
  state: PlayerState | null;
}

export interface HubOptions {
  transport: Transport;
  mapsKey: string;
  host: { name: string; clientId: string };
  /** Delivers host messages to the host's own GameClient. */
  deliverLocal: (m: FromHost) => void;
}

export class Hub {
  private players = new Map<string, Player>();
  private peers = new Map<string, string>();
  private start: StartSpot | null = null;
  private readonly hostId: string;
  private readonly unsubs: (() => void)[] = [];

  constructor(private opts: HubOptions) {
    this.hostId = opts.host.clientId;
    const c = pickColour([]);
    this.players.set(this.hostId, {
      entry: { id: this.hostId, name: cleanName(opts.host.name), color: c.fill, ink: c.ink, connected: true, host: true },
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
    return [...this.players.values()].map((p) => ({ ...p.entry }));
  }

  receive(peer: string, msg: ToHost): void {
    if (msg.t === 'hello') return this.hello(peer, msg.name, msg.clientId);
    const id = peer === LOCAL_PEER ? this.hostId : this.peers.get(peer);
    const player = id ? this.players.get(id) : undefined;
    if (!id || !player) return;
    player.state = msg.state;
    const out: FromHost = { t: 'state', id, state: msg.state };
    for (const p of this.players.values()) {
      if (p.peer && p.peer !== peer && p.peer !== LOCAL_PEER) this.opts.transport.send(p.peer, out);
    }
    if (peer !== LOCAL_PEER) this.opts.deliverLocal(out);
  }

  setStart(start: StartSpot): void {
    this.start = start;
    this.sendAll({ t: 'start', start });
  }

  close(reason: string): void {
    this.sendAll({ t: 'ended', reason });
    for (const u of this.unsubs.splice(0)) u();
  }

  private hello(peer: string, name: string, clientId: string) {
    if (peer === LOCAL_PEER || clientId === this.hostId) return;
    let player = this.players.get(clientId);
    if (player) {
      if (player.peer && player.peer !== peer) this.peers.delete(player.peer);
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
        entry: { id: clientId, name, ...this.freeColour(), connected: true, host: false },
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
      const gone = [...this.players.entries()].find(([, p]) => !p.entry.connected);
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
  }

  private welcomeFor(id: string): FromHost {
    const states: Record<string, PlayerState> = Object.create(null);
    for (const [pid, p] of this.players) if (pid !== id && p.state && p.entry.connected) states[pid] = p.state;
    return { t: 'welcome', you: id, mapsKey: this.opts.mapsKey, roster: this.roster, start: this.start, states };
  }

  private sendRoster() {
    this.sendAll({ t: 'roster', roster: this.roster });
  }

  private sendAll(m: FromHost) {
    for (const p of this.players.values()) if (p.peer && p.peer !== LOCAL_PEER) this.opts.transport.send(p.peer, m);
    this.opts.deliverLocal(m);
  }
}
