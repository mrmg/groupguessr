/**
 * PeerJS transport. The free public PeerJS broker is only used for the handshake;
 * game traffic flows over WebRTC data channels. Star topology: joiners connect to the host.
 */
import { Peer, type DataConnection, type PeerError } from 'peerjs';
import { randomId } from '../util/ids';
import { Listeners, TransportError, type Transport } from './transport';

// Generous: on locked-down networks WebRTC may need the relay (TURN) server, which can take a while.
const JOIN_TIMEOUT_MS = 45_000;
const HOST_OPEN_TIMEOUT_MS = 15_000;
/** How long an ICE "disconnected" state may last before we treat the player as gone. */
const ICE_GRACE_MS = 8_000;

type PeerErr = PeerError<string>;

function brokerError(e: PeerErr): TransportError {
  switch (e.type) {
    case 'peer-unavailable':
      return new TransportError('host-not-found', 'That game is not running any more.');
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return new TransportError('broker', 'Could not reach the connection service.');
    default:
      return new TransportError('network', e.message || String(e.type));
  }
}

/** Close a connection that sits in ICE "disconnected" for too long; PeerJS already handles "failed". */
function watchIce(conn: DataConnection) {
  const pc = conn.peerConnection as RTCPeerConnection | undefined;
  if (!pc) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  pc.addEventListener('iceconnectionstatechange', () => {
    clearTimeout(timer);
    if (pc.iceConnectionState === 'disconnected') timer = setTimeout(() => conn.close(), ICE_GRACE_MS);
    else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') conn.close();
  });
}

abstract class PeerJsBase implements Transport {
  protected msg = new Listeners<[string, unknown]>();
  protected join = new Listeners<[string]>();
  protected leave = new Listeners<[string]>();
  protected closed = false;

  constructor(
    protected peer: Peer,
    readonly selfId: string,
    readonly hostId: string,
  ) {}

  abstract get isHost(): boolean;
  abstract send(to: string, msg: unknown): void;
  abstract broadcast(msg: unknown, except?: string): void;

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
    this.closed = true;
    this.peer.destroy();
    this.msg.clear();
    this.join.clear();
    this.leave.clear();
  }
}

class PeerJsHost extends PeerJsBase {
  private conns = new Map<string, DataConnection>();
  private reconnectDelay = 1000;

  constructor(peer: Peer) {
    super(peer, peer.id, peer.id);
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => this.reconnectBroker());
    peer.on('open', () => (this.reconnectDelay = 1000));
    peer.on('error', (e) => console.warn('[peerjs host]', e.type, e.message));
  }

  get isHost() {
    return true;
  }

  /** Keep the broker registration alive so later joiners can still find us. Existing links are unaffected. */
  private reconnectBroker() {
    if (this.closed || this.peer.destroyed) return;
    setTimeout(() => {
      if (!this.closed && this.peer.disconnected && !this.peer.destroyed) this.peer.reconnect();
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30_000);
  }

  private accept(conn: DataConnection) {
    conn.on('open', () => {
      if (this.closed) return conn.close();
      const old = this.conns.get(conn.peer);
      if (old && old !== conn) old.close();
      this.conns.set(conn.peer, conn);
      watchIce(conn);
      this.join.emit(conn.peer);
    });
    conn.on('data', (d) => {
      if (this.conns.get(conn.peer) === conn) this.msg.emit(conn.peer, d);
    });
    const drop = () => {
      if (this.conns.get(conn.peer) !== conn) return;
      this.conns.delete(conn.peer);
      this.leave.emit(conn.peer);
    };
    conn.on('close', drop);
    conn.on('error', (e) => {
      console.warn('[peerjs host] connection error', conn.peer, e);
      drop();
      conn.close();
    });
  }

  send(to: string, msg: unknown) {
    const c = this.conns.get(to);
    if (c?.open) void c.send(msg);
  }

  broadcast(msg: unknown, except?: string) {
    for (const [id, c] of this.conns) if (id !== except && c.open) void c.send(msg);
  }

  override close() {
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
    super.close();
  }
}

class PeerJsJoiner extends PeerJsBase {
  constructor(
    peer: Peer,
    hostId: string,
    private conn: DataConnection,
  ) {
    super(peer, peer.id, hostId);
    conn.on('data', (d) => this.msg.emit(hostId, d));
    const gone = () => {
      if (this.closed) return;
      this.leave.emit(hostId);
      this.close();
    };
    conn.on('close', gone);
    conn.on('error', gone);
    peer.on('error', (e) => console.warn('[peerjs joiner]', e.type, e.message));
    watchIce(conn);
  }

  get isHost() {
    return false;
  }

  send(_to: string, msg: unknown) {
    if (this.conn.open) void this.conn.send(msg);
  }

  broadcast(msg: unknown) {
    this.send(this.hostId, msg);
  }
}

function openPeer(id: string | undefined, timeoutMs: number): Promise<Peer> {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, { debug: 1 }) : new Peer({ debug: 1 });
    const timer = setTimeout(() => {
      peer.destroy();
      reject(new TransportError('timeout', 'The connection service did not answer.'));
    }, timeoutMs);
    peer.once('open', () => {
      clearTimeout(timer);
      peer.off('error', onErr);
      resolve(peer);
    });
    const onErr = (e: PeerErr) => {
      clearTimeout(timer);
      peer.destroy();
      reject(e.type === 'unavailable-id' ? e : brokerError(e));
    };
    peer.on('error', onErr);
  });
}

export async function hostPeerJs(makeId: () => string): Promise<Transport> {
  for (let attempt = 0; ; attempt++) {
    try {
      return new PeerJsHost(await openPeer(makeId(), HOST_OPEN_TIMEOUT_MS));
    } catch (e) {
      const taken = (e as PeerErr | undefined)?.type === 'unavailable-id';
      if (!taken || attempt >= 3) throw taken ? new TransportError('broker', 'Could not get a game id.') : e;
    }
  }
}

export function joinPeerJs(hostId: string): Promise<Transport> {
  return new Promise((resolve, reject) => {
    let peer: Peer | null = null;
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      peer?.destroy();
      reject(err instanceof TransportError ? err : brokerError(err as PeerErr));
    };
    const timer = setTimeout(
      () => fail(new TransportError('timeout', 'Timed out connecting to the host.')),
      JOIN_TIMEOUT_MS,
    );
    // An explicit id means PeerJS opens its broker socket straight away, so destroy() always cleans up.
    openPeer(`gg-j-${randomId(12)}`, JOIN_TIMEOUT_MS).then((p) => {
      peer = p;
      if (settled) return p.destroy();
      p.on('error', (e) => fail(brokerError(e)));
      let conn: DataConnection | undefined;
      try {
        conn = p.connect(hostId, { reliable: true, serialization: 'json' });
      } catch (e) {
        return fail(new TransportError('network', `Could not start a peer-to-peer connection: ${String(e)}`));
      }
      if (!conn) return fail(new TransportError('broker', 'Lost the connection service before connecting.'));
      const c = conn;
      c.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        p.removeAllListeners('error');
        resolve(new PeerJsJoiner(p, hostId, c));
      });
      c.on('error', (e) => fail(new TransportError('network', String(e))));
    }, fail);
  });
}
