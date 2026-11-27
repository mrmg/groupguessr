/**
 * Star-topology messaging. The host talks to every joiner; joiners only talk to the host.
 * Implementations: PeerJS (real use), BroadcastChannel (multi-tab dev), memory (tests).
 * A Firebase RTDB implementation could slot in here later without touching game code.
 */
export interface Transport {
  readonly selfId: string;
  /** The host's id. Equals selfId on the host. */
  readonly hostId: string;
  readonly isHost: boolean;
  /** Host: send to one joiner. Joiner: `to` must be the host id. */
  send(to: string, msg: unknown): void;
  /** Host: send to every connected joiner (optionally skipping one). Joiner: send to the host. */
  broadcast(msg: unknown, except?: string): void;
  onMessage(cb: (from: string, msg: unknown) => void): () => void;
  /** Host only: a joiner's channel is open. */
  onPeerJoin(cb: (peer: string) => void): () => void;
  /** Host: a joiner went away. Joiner: fires with hostId when the host goes. */
  onPeerLeave(cb: (peer: string) => void): () => void;
  close(): void;
}

export type TransportErrorKind = 'broker' | 'host-not-found' | 'network' | 'timeout';

export class TransportError extends Error {
  constructor(
    readonly kind: TransportErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

/** Tiny listener set used by the transport implementations. */
export class Listeners<A extends unknown[]> {
  private set = new Set<(...a: A) => void>();
  add(cb: (...a: A) => void): () => void {
    this.set.add(cb);
    return () => this.set.delete(cb);
  }
  emit(...a: A): void {
    for (const cb of [...this.set]) {
      try {
        cb(...a);
      } catch (e) {
        console.error(e);
      }
    }
  }
  clear(): void {
    this.set.clear();
  }
}
