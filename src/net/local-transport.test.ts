import { afterEach, describe, expect, it } from 'vitest';
import { hostLocal, joinLocal } from './local-transport';
import { TransportError, type Transport } from './transport';

const open: Transport[] = [];
const track = <T extends Transport>(t: T) => (open.push(t), t);
afterEach(() => {
  for (const t of open.splice(0)) t.close();
});

/** Wait until `pred` is true or fail after a short while. */
async function until(pred: () => boolean, ms = 1000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

let n = 0;
const gameId = () => `gg-test${n++}`;

describe('local transport', () => {
  it('joins, then carries messages both ways', async () => {
    const id = gameId();
    const host = track(await hostLocal(id));
    const joined: string[] = [];
    const atHost: [string, unknown][] = [];
    host.onPeerJoin((p) => joined.push(p));
    host.onMessage((f, m) => atHost.push([f, m]));

    const a = track(await joinLocal(id, 'a'));
    expect(a.isHost).toBe(false);
    await until(() => joined.length === 1);
    expect(joined).toEqual(['a']);

    const atA: unknown[] = [];
    a.onMessage((_f, m) => atA.push(m));
    a.send(id, { hi: 1 });
    host.send('a', { yo: 2 });
    await until(() => atHost.length === 1 && atA.length === 1);
    expect(atHost[0]).toEqual(['a', { hi: 1 }]);
    expect(atA[0]).toEqual({ yo: 2 });
  });

  it('broadcasts to joiners, honouring except, and keeps direct messages private', async () => {
    const id = gameId();
    const host = track(await hostLocal(id));
    const a = track(await joinLocal(id, 'a'));
    const b = track(await joinLocal(id, 'b'));
    const atA: unknown[] = [];
    const atB: unknown[] = [];
    a.onMessage((_f, m) => atA.push(m));
    b.onMessage((_f, m) => atB.push(m));

    host.broadcast({ all: true });
    host.broadcast({ notA: true }, 'a');
    host.send('b', { justB: true });
    await until(() => atB.length === 3 && atA.length === 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(atA).toEqual([{ all: true }]);
    expect(atB).toEqual([{ all: true }, { notA: true }, { justB: true }]);
  });

  it('reports joiners leaving, and the host leaving', async () => {
    const id = gameId();
    const host = track(await hostLocal(id));
    const left: string[] = [];
    host.onPeerLeave((p) => left.push(p));
    const a = await joinLocal(id, 'a');
    const b = track(await joinLocal(id, 'b'));
    a.close();
    await until(() => left.length === 1);
    expect(left).toEqual(['a']);

    const bLeft: string[] = [];
    b.onPeerLeave((p) => bLeft.push(p));
    host.close();
    await until(() => bLeft.length === 1);
    expect(bLeft).toEqual([id]);
  });

  it('reports a joiner once even if its join is repeated', async () => {
    const id = gameId();
    const host = track(await hostLocal(id));
    const joined: string[] = [];
    host.onPeerJoin((p) => joined.push(p));
    track(await joinLocal(id, 'a'));
    await new Promise((r) => setTimeout(r, 700));
    expect(joined).toEqual(['a']);
  });

  it('rejects when there is no host', async () => {
    const err = await joinLocal(gameId(), 'x', 100).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TransportError);
    expect((err as TransportError).kind).toBe('host-not-found');
  });
});
