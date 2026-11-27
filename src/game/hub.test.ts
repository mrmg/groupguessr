import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryNetwork } from '../net/memory-transport';
import type { Transport } from '../net/transport';
import { GameClient } from './client';
import { Hub, LOCAL_PEER, MAX_PLAYERS } from './hub';
import { parseFromHost, type PlayerState } from './protocol';

const st = (lat: number, heading = 0): PlayerState => ({
  pano: `p${lat}`,
  latLng: { lat, lng: 0 },
  aim: { heading, pitch: 0 },
  mode: 'street',
});
const START = { panoId: 'start', latLng: { lat: 51, lng: 0 } };

/** Wires a joiner's transport to a GameClient, as main.ts does. */
function joiner(net: MemoryNetwork, peerId: string, name: string, clientId = `cid-${peerId}`) {
  const t: Transport = net.join('host', peerId);
  const client = new GameClient((m) => t.send('host', m));
  t.onMessage((_f, raw) => {
    const m = parseFromHost(raw);
    if (m) client.receive(m);
  });
  client.hello(name, clientId);
  return { t, client };
}

describe('Hub + GameClient', () => {
  let net: MemoryNetwork;
  let hostT: Transport;
  let hub: Hub;
  let hostClient: GameClient;

  beforeEach(() => {
    net = new MemoryNetwork();
    hostT = net.host('host');
    hostClient = new GameClient((m) => hub.receive(LOCAL_PEER, m));
    hub = new Hub({
      transport: hostT,
      mapsKey: 'KEY123',
      host: { name: 'Hana', clientId: 'cid-host' },
      deliverLocal: (m) => hostClient.receive(m),
    });
  });

  it('starts with the host on the roster and welcomes the host locally', () => {
    expect(hub.roster).toHaveLength(1);
    expect(hub.roster[0]).toMatchObject({ id: 'cid-host', name: 'Hana', host: true, connected: true });
    expect(hostClient.you).toBe('cid-host');
    expect(hostClient.mapsKey).toBe('KEY123');
  });

  it('welcomes a joiner with the key, roster and a distinct colour', () => {
    const a = joiner(net, 'a', 'Ann');
    expect(a.client.you).toBe('cid-a');
    expect(a.client.mapsKey).toBe('KEY123');
    expect(a.client.roster.map((r) => r.name)).toEqual(['Hana', 'Ann']);
    const colours = a.client.roster.map((r) => r.color);
    expect(new Set(colours).size).toBe(2);
    expect(hostClient.roster).toHaveLength(2);
  });

  it('relays state to everyone else but does not echo it', () => {
    const a = joiner(net, 'a', 'Ann');
    const b = joiner(net, 'b', 'Bob');
    a.client.sendState(st(1));
    expect(b.client.states.get('cid-a')).toEqual(st(1));
    expect(hostClient.states.get('cid-a')).toEqual(st(1));
    expect(a.client.states.has('cid-a')).toBe(false);
    const echoes = net.log.filter((l) => l.to === 'a' && (l.msg as { t: string }).t === 'state');
    expect(echoes).toHaveLength(0);
  });

  it("sends the host's own state to joiners", () => {
    const a = joiner(net, 'a', 'Ann');
    hostClient.sendState(st(2));
    expect(a.client.states.get('cid-host')).toEqual(st(2));
    expect(hostClient.states.has('cid-host')).toBe(false);
  });

  it('gives late joiners the start spot and current states', () => {
    const a = joiner(net, 'a', 'Ann');
    hub.setStart(START);
    a.client.sendState(st(3));
    hostClient.sendState(st(4));
    const b = joiner(net, 'b', 'Bob');
    expect(b.client.start).toEqual(START);
    expect(b.client.states.get('cid-a')).toEqual(st(3));
    expect(b.client.states.get('cid-host')).toEqual(st(4));
  });

  it('broadcasts a new start spot to everyone, host included', () => {
    const a = joiner(net, 'a', 'Ann');
    let starts = 0;
    a.client.on('start', () => starts++);
    hub.setStart(START);
    expect(a.client.start).toEqual(START);
    expect(hostClient.start).toEqual(START);
    expect(starts).toBe(1);
  });

  it('greys out a player who leaves and drops their cursor', () => {
    const a = joiner(net, 'a', 'Ann');
    const b = joiner(net, 'b', 'Bob');
    a.client.sendState(st(1));
    a.t.close();
    const entry = b.client.roster.find((r) => r.id === 'cid-a');
    expect(entry?.connected).toBe(false);
    expect(b.client.states.has('cid-a')).toBe(false);
    expect(hostClient.states.has('cid-a')).toBe(false);
  });

  it('lets a player rejoin with the same id and keep their colour', () => {
    const a = joiner(net, 'a', 'Ann');
    const colour = a.client.roster.find((r) => r.id === 'cid-a')!.color;
    a.t.close();
    const again = joiner(net, 'a2', 'Ann', 'cid-a');
    const entry = again.client.roster.find((r) => r.id === 'cid-a')!;
    expect(entry.color).toBe(colour);
    expect(entry.connected).toBe(true);
    expect(again.client.roster).toHaveLength(2);
  });

  it('ignores state from peers that have not said hello', () => {
    const t = net.join('host', 'sneaky');
    t.send('host', { t: 'state', state: st(9) });
    expect([...hostClient.states.keys()]).toEqual([]);
  });

  it('does not let a joiner claim the host id', () => {
    const t = net.join('host', 'evil');
    t.send('host', { t: 'hello', name: 'Fake', clientId: 'cid-host' });
    expect(hub.roster.filter((r) => r.id === 'cid-host')).toHaveLength(1);
    expect(hub.roster[0]!.name).toBe('Hana');
  });

  it('gives a returning player a fresh colour if theirs was taken meanwhile', () => {
    const a = joiner(net, 'a', 'Ann');
    const annColour = hub.roster.find((r) => r.id === 'cid-a')!.color;
    a.t.close();
    joiner(net, 'b', 'Bob');
    const bobColour = hub.roster.find((r) => r.id === 'cid-b')!.color;
    expect(bobColour).toBe(annColour);
    joiner(net, 'a2', 'Ann', 'cid-a');
    const connected = hub.roster.filter((r) => r.connected).map((r) => r.color);
    expect(new Set(connected).size).toBe(connected.length);
  });

  it('forgets the oldest departed players so the roster stays bounded', () => {
    for (let i = 0; i < 40; i++) joiner(net, `p${i}`, `P${i}`).t.close();
    const late = joiner(net, 'late', 'Late');
    expect(hub.roster.length).toBeLessThanOrEqual(MAX_PLAYERS);
    expect(late.client.you).toBe('cid-late');
    expect(late.client.roster.length).toBe(hub.roster.length);
  });

  it('turns away joiners when the game is full of connected players', () => {
    for (let i = 1; i < MAX_PLAYERS; i++) joiner(net, `p${i}`, `P${i}`);
    const extra = joiner(net, 'extra', 'Extra');
    expect(extra.client.you).toBeNull();
    expect(extra.client.endedReason).toMatch(/full/);
  });

  it('keeps odd player ids in welcome snapshots', () => {
    const t = net.join('host', 'odd');
    t.send('host', { t: 'hello', name: 'Odd', clientId: '__proto__' });
    t.send('host', { t: 'state', state: st(5) });
    const b = joiner(net, 'b', 'Bob');
    expect(b.client.states.get('__proto__')).toEqual(st(5));
  });

  it('tells everyone when the host ends the game', () => {
    const a = joiner(net, 'a', 'Ann');
    let ended = '';
    a.client.on('ended', () => (ended = a.client.endedReason ?? ''));
    hub.close('The host has left.');
    expect(ended).toBe('The host has left.');
  });
});
