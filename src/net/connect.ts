/** Chooses a transport from the URL: `?local` uses BroadcastChannel, otherwise PeerJS. */
import { makeHostId, randomId } from '../util/ids';
import { hostLocal, joinLocal } from './local-transport';
// Imported statically on purpose: a lazily loaded chunk breaks for anyone whose tab
// was opened before a redeploy, because GitHub Pages removes the old files.
import { hostPeerJs, joinPeerJs } from './peerjs-transport';
import type { Transport } from './transport';

export type TransportKind = 'local' | 'peerjs';

export function transportKind(search = location.search): TransportKind {
  return new URLSearchParams(search).has('local') ? 'local' : 'peerjs';
}

export async function hostGame(kind = transportKind()): Promise<Transport> {
  if (kind === 'local') return hostLocal(makeHostId());
  return hostPeerJs(makeHostId);
}

export async function joinGame(hostId: string, kind = transportKind()): Promise<Transport> {
  if (kind === 'local') return joinLocal(hostId, `j-${randomId(10)}`);
  return joinPeerJs(hostId);
}

/** The link the host shares. Keeps `?local` (and `?debug`) so dev sessions stay consistent. */
export function joinLink(hostId: string, loc: Pick<Location, 'origin' | 'pathname' | 'search'> = location): string {
  const keep = new URLSearchParams();
  const cur = new URLSearchParams(loc.search);
  for (const k of ['local', 'debug']) if (cur.has(k)) keep.set(k, cur.get(k) ?? '');
  const q = keep.toString().replace(/=(&|$)/g, '$1');
  return `${loc.origin}${loc.pathname}${q ? `?${q}` : ''}#join=${hostId}`;
}

export function joinIdFromHash(hash = location.hash): string | null {
  const m = /^#join=(gg-[a-z0-9]{8})$/.exec(hash);
  return m ? m[1]! : null;
}
