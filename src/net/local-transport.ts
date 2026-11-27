/**
 * BroadcastChannel transport so several tabs on one machine can play without PeerJS.
 * Use it by adding `?local` to the URL. Same star shape as the real thing.
 */
import { Listeners, TransportError, type Transport } from './transport';

type Envelope =
  | { k: 'join'; from: string; to: string }
  | { k: 'ack'; from: string; to: string }
  | { k: 'leave'; from: string; to: string }
  | { k: 'msg'; from: string; to: string; except?: string; data: unknown };

const ALL = '*';
const channelName = (hostId: string) => `groupguessr:${hostId}`;

class LocalTransport implements Transport {
  private msg = new Listeners<[string, unknown]>();
  private join = new Listeners<[string]>();
  private leave = new Listeners<[string]>();
  private peers = new Set<string>();
  private closed = false;
  private unhook: () => void = () => {};

  constructor(
    private ch: BroadcastChannel,
    readonly selfId: string,
    readonly hostId: string,
  ) {
    ch.addEventListener('message', (e: MessageEvent<Envelope>) => this.handle(e.data));
    const g = globalThis as { addEventListener?: Window['addEventListener']; removeEventListener?: Window['removeEventListener'] };
    if (g.addEventListener && g.removeEventListener) {
      const onHide = () => this.close();
      g.addEventListener('pagehide', onHide);
      this.unhook = () => g.removeEventListener?.('pagehide', onHide);
    }
  }

  get isHost() {
    return this.selfId === this.hostId;
  }

  /** Called by joinLocal before the ack arrives. */
  ackListener?: () => void;

  private post(env: Envelope) {
    if (!this.closed) this.ch.postMessage(env);
  }

  private handle(env: Envelope) {
    if (this.closed || !env || typeof env !== 'object') return;
    const toMe = env.to === this.selfId || (env.to === ALL && !this.isHost);
    if (!toMe) return;
    if (this.isHost) {
      if (env.k === 'join') {
        this.post({ k: 'ack', from: this.selfId, to: env.from });
        if (!this.peers.has(env.from)) {
          this.peers.add(env.from);
          this.join.emit(env.from);
        }
      } else if (env.k === 'leave' && this.peers.delete(env.from)) {
        this.leave.emit(env.from);
      } else if (env.k === 'msg' && this.peers.has(env.from)) {
        this.msg.emit(env.from, env.data);
      }
      return;
    }
    if (env.from !== this.hostId) return;
    if (env.k === 'ack') this.ackListener?.();
    else if (env.k === 'msg' && env.except !== this.selfId) this.msg.emit(env.from, env.data);
    else if (env.k === 'leave') {
      this.leave.emit(this.hostId);
      this.shutdown();
    }
  }

  sendJoin() {
    this.post({ k: 'join', from: this.selfId, to: this.hostId });
  }

  send(to: string, data: unknown) {
    this.post({ k: 'msg', from: this.selfId, to, data });
  }

  broadcast(data: unknown, except?: string) {
    if (!this.isHost) return this.send(this.hostId, data);
    this.post({ k: 'msg', from: this.selfId, to: ALL, data, ...(except ? { except } : {}) });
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
    if (this.closed) return;
    this.post({ k: 'leave', from: this.selfId, to: this.isHost ? ALL : this.hostId });
    this.shutdown();
  }

  private shutdown() {
    this.closed = true;
    this.unhook();
    this.ch.close();
    this.msg.clear();
    this.join.clear();
    this.leave.clear();
  }
}

export function hostLocal(hostId: string): Promise<Transport> {
  return Promise.resolve(new LocalTransport(new BroadcastChannel(channelName(hostId)), hostId, hostId));
}

export function joinLocal(hostId: string, selfId: string, timeoutMs = 8000): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const t = new LocalTransport(new BroadcastChannel(channelName(hostId)), selfId, hostId);
    // Keep asking until the host answers: a busy host tab may be slow to reply.
    const retry = setInterval(() => t.sendJoin(), 500);
    const timer = setTimeout(() => {
      clearInterval(retry);
      t.ackListener = undefined;
      t.close();
      reject(new TransportError('host-not-found', 'No game with that link is open in this browser.'));
    }, timeoutMs);
    t.ackListener = () => {
      clearTimeout(timer);
      clearInterval(retry);
      t.ackListener = undefined;
      resolve(t);
    };
    t.sendJoin();
  });
}
