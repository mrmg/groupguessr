/** In-memory star network with synchronous delivery, for tests. */
import { Listeners, type Transport } from './transport';

class MemoryEnd implements Transport {
  readonly msg = new Listeners<[string, unknown]>();
  readonly join = new Listeners<[string]>();
  readonly leave = new Listeners<[string]>();
  closed = false;

  constructor(
    private net: MemoryNetwork,
    readonly selfId: string,
    readonly hostId: string,
  ) {}

  get isHost() {
    return this.selfId === this.hostId;
  }
  send(to: string, msg: unknown) {
    this.net.deliver(this.selfId, to, msg);
  }
  broadcast(msg: unknown, except?: string) {
    if (!this.isHost) return this.send(this.hostId, msg);
    for (const id of this.net.joinersOf(this.selfId)) if (id !== except) this.send(id, msg);
  }
  onMessage(cb: (from: string, msg: unknown) => void) {
    return this.msg.add(cb);
  }
  onPeerJoin(cb: (peer: string) => void) {
    return this.join.add(cb);
  }
  onPeerLeave(cb: (peer: string) => void) {
    return this.leave.add(cb);
  }
  close() {
    this.net.drop(this.selfId);
  }
}

export class MemoryNetwork {
  private ends = new Map<string, MemoryEnd>();
  /** Every message delivered, for assertions. */
  readonly log: { from: string; to: string; msg: unknown }[] = [];

  host(id: string): Transport {
    const end = new MemoryEnd(this, id, id);
    this.ends.set(id, end);
    return end;
  }

  join(hostId: string, id: string): Transport {
    const host = this.ends.get(hostId);
    if (!host || host.closed) throw new Error('host-not-found');
    const end = new MemoryEnd(this, id, hostId);
    this.ends.set(id, end);
    host.join.emit(id);
    return end;
  }

  joinersOf(hostId: string): string[] {
    return [...this.ends.values()].filter((e) => !e.closed && !e.isHost && e.hostId === hostId).map((e) => e.selfId);
  }

  deliver(from: string, to: string, msg: unknown) {
    const end = this.ends.get(to);
    if (!end || end.closed) return;
    // Round-trip through JSON, as a real wire would.
    const copy: unknown = JSON.parse(JSON.stringify(msg));
    this.log.push({ from, to, msg: copy });
    end.msg.emit(from, copy);
  }

  drop(id: string) {
    const end = this.ends.get(id);
    if (!end || end.closed) return;
    end.closed = true;
    if (end.isHost) {
      for (const j of this.joinersOf(id)) this.ends.get(j)?.leave.emit(id);
    } else {
      this.ends.get(end.hostId)?.leave.emit(id);
    }
  }
}
