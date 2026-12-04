import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryNetwork } from '../net/memory-transport';
import type { Transport } from '../net/transport';
import { GameClient } from './client';
import { CHAT_HISTORY, Hub, LOCAL_PEER, MAX_PLAYERS, type PickedLocation } from './hub';
import { parseFromHost, type FromHost, type PlayerState } from './protocol';
import { NO_GUESS_MILES } from './scoring';

const st = (lat: number, heading = 0): PlayerState => ({
  pano: `p${lat}`,
  latLng: { lat, lng: 0 },
  aim: { heading, pitch: 0 },
  mode: 'street',
  mapCursor: null,
});
const PARIS = { lat: 48.8566, lng: 2.3522 };
const LONDON = { lat: 51.5074, lng: -0.1278 };
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Fake clock + timers so deadlines are testable. */
function fakeTime() {
  let now = 1_000_000;
  let timers: { at: number; fn: () => void; live: boolean }[] = [];
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const t = { at: now + ms, fn, live: true };
      timers.push(t);
      return () => (t.live = false);
    },
    /** Move the clock without firing timers, like a throttled background tab. */
    skip(ms: number) {
      now += ms;
    },
    advance(ms: number) {
      now += ms;
      const due = timers.filter((t) => t.live && t.at <= now);
      timers = timers.filter((t) => !due.includes(t));
      for (const t of due) t.fn();
    },
  };
}

/** Wires a joiner's transport to a GameClient, as main.ts does. */
function joiner(net: MemoryNetwork, peerId: string, name: string, clientId = `cid-${peerId}`, now?: () => number) {
  const t: Transport = net.join('host', peerId);
  const client = new GameClient((m) => t.send('host', m), now);
  const received: FromHost[] = [];
  t.onMessage((_f, raw) => {
    const m = parseFromHost(raw);
    if (m) {
      received.push(m);
      client.receive(m);
    }
  });
  client.hello(name, clientId);
  return { t, client, received };
}

describe('Hub', () => {
  let net: MemoryNetwork;
  let hub: Hub;
  let hostClient: GameClient;
  let time: ReturnType<typeof fakeTime>;
  let locations: PickedLocation[];

  beforeEach(() => {
    net = new MemoryNetwork();
    time = fakeTime();
    locations = [];
    const hostT = net.host('host');
    hostClient = new GameClient((m) => hub.receive(LOCAL_PEER, m), time.now);
    hub = new Hub({
      transport: hostT,
      mapsKey: 'KEY123',
      host: { name: 'Hana', clientId: 'cid-host' },
      deliverLocal: (m) => hostClient.receive(JSON.parse(JSON.stringify(m)) as FromHost),
      pickLocation: async () => locations.shift() ?? { panoId: 'pano-paris', latLng: PARIS, heading: 90 },
      now: time.now,
      setTimer: time.setTimer,
    });
  });

  describe('players', () => {
    it('starts with the host on the roster, in the lobby', () => {
      expect(hub.roster).toHaveLength(1);
      expect(hub.roster[0]).toMatchObject({ id: 'cid-host', name: 'Hana', host: true, connected: true });
      expect(hostClient.you).toBe('cid-host');
      expect(hostClient.mapsKey).toBe('KEY123');
      expect(hostClient.phase).toBe('lobby');
    });

    it('welcomes a joiner with the key, roster, settings and a distinct colour', () => {
      const a = joiner(net, 'a', 'Ann');
      expect(a.client.you).toBe('cid-a');
      expect(a.client.mapsKey).toBe('KEY123');
      expect(a.client.settings).toEqual(hub.settings);
      expect(a.client.roster.map((r) => r.name)).toEqual(['Hana', 'Ann']);
      expect(new Set(a.client.roster.map((r) => r.color)).size).toBe(2);
      expect(hostClient.roster).toHaveLength(2);
    });

    it('relays state to everyone else but does not echo it', () => {
      const a = joiner(net, 'a', 'Ann');
      const b = joiner(net, 'b', 'Bob');
      a.client.sendState(st(1));
      expect(b.client.states.get('cid-a')).toEqual(st(1));
      expect(hostClient.states.get('cid-a')).toEqual(st(1));
      expect(a.client.states.has('cid-a')).toBe(false);
      expect(a.received.filter((m) => m.t === 'state')).toHaveLength(0);
    });

    it("sends the host's own state to joiners", () => {
      const a = joiner(net, 'a', 'Ann');
      hostClient.sendState(st(2));
      expect(a.client.states.get('cid-host')).toEqual(st(2));
      expect(hostClient.states.has('cid-host')).toBe(false);
    });

    it('gives late joiners current states', () => {
      const a = joiner(net, 'a', 'Ann');
      a.client.sendState(st(3));
      hostClient.sendState(st(4));
      const b = joiner(net, 'b', 'Bob');
      expect(b.client.states.get('cid-a')).toEqual(st(3));
      expect(b.client.states.get('cid-host')).toEqual(st(4));
    });

    it('greys out a player who leaves and drops their cursor', () => {
      const a = joiner(net, 'a', 'Ann');
      const b = joiner(net, 'b', 'Bob');
      a.client.sendState(st(1));
      a.t.close();
      expect(b.client.roster.find((r) => r.id === 'cid-a')?.connected).toBe(false);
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

    it('gives a returning player a fresh colour if theirs was taken meanwhile', () => {
      const a = joiner(net, 'a', 'Ann');
      const annColour = hub.roster.find((r) => r.id === 'cid-a')!.color;
      a.t.close();
      joiner(net, 'b', 'Bob');
      expect(hub.roster.find((r) => r.id === 'cid-b')!.color).toBe(annColour);
      joiner(net, 'a2', 'Ann', 'cid-a');
      const connected = hub.roster.filter((r) => r.connected).map((r) => r.color);
      expect(new Set(connected).size).toBe(connected.length);
    });

    it('forgets the oldest departed players so the roster stays bounded', () => {
      for (let i = 0; i < 40; i++) joiner(net, `p${i}`, `P${i}`).t.close();
      const late = joiner(net, 'late', 'Late');
      expect(hub.roster.length).toBeLessThanOrEqual(MAX_PLAYERS);
      expect(late.client.you).toBe('cid-late');
    });

    it('turns away joiners when the game is full of connected players', () => {
      for (let i = 1; i < MAX_PLAYERS; i++) joiner(net, `p${i}`, `P${i}`);
      const extra = joiner(net, 'extra', 'Extra');
      expect(extra.client.you).toBeNull();
      expect(extra.client.endedReason).toMatch(/full/);
    });

    it('ignores messages from peers that have not said hello', () => {
      const t = net.join('host', 'sneaky');
      t.send('host', { t: 'state', state: st(9) });
      t.send('host', { t: 'chat', text: 'hi' });
      expect([...hostClient.states.keys()]).toEqual([]);
      expect(hostClient.chat).toEqual([]);
    });

    it('does not let a joiner claim the host id', () => {
      const t = net.join('host', 'evil');
      t.send('host', { t: 'hello', name: 'Fake', clientId: 'cid-host' });
      expect(hub.roster.filter((r) => r.id === 'cid-host')).toHaveLength(1);
      expect(hub.roster[0]!.name).toBe('Hana');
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
      hub.close('The host has left.');
      expect(a.client.endedReason).toBe('The host has left.');
    });
  });

  describe('lobby', () => {
    it('shares chat with everyone, keeps history for late joiners and caps it', () => {
      const a = joiner(net, 'a', 'Ann');
      a.client.sendChat('hello there');
      hostClient.sendChat('hi Ann');
      expect(hostClient.chat.map((l) => `${l.name}: ${l.text}`)).toEqual(['Ann: hello there', 'Hana: hi Ann']);
      expect(a.client.chat).toHaveLength(2);
      const b = joiner(net, 'b', 'Bob');
      expect(b.client.chat).toHaveLength(2);
      for (let i = 0; i < CHAT_HISTORY + 10; i++) a.client.sendChat(`m${i}`);
      expect(joiner(net, 'c', 'Cy').client.chat).toHaveLength(CHAT_HISTORY);
    });

    it('lets the host change settings, validating values', () => {
      const a = joiner(net, 'a', 'Ann');
      hub.setSettings({ rounds: 3, roundSeconds: 60, scoring: 'miles' });
      expect(a.client.settings).toEqual({ rounds: 3, roundSeconds: 60, scoring: 'miles' });
      hub.setSettings({ rounds: 42, roundSeconds: 7 });
      expect(hub.settings).toEqual({ rounds: 3, roundSeconds: 60, scoring: 'miles' });
    });
  });

  describe('rounds', () => {
    it('starts round 1 for everyone with the location and time left', async () => {
      const a = joiner(net, 'a', 'Ann', undefined, time.now);
      a.client.sendState(st(1));
      await hub.startGame();
      expect(a.client.phase).toBe('round');
      expect(a.client.round).toMatchObject({ index: 1, total: 5, panoId: 'pano-paris', heading: 90, remainingMs: 120_000 });
      expect(a.client.remainingMs()).toBe(120_000);
      expect(hostClient.phase).toBe('round');
      expect(a.client.states.size).toBe(0);
    });

    it('keeps pins private until the reveal, sharing only who has locked in', async () => {
      const a = joiner(net, 'a', 'Ann');
      const b = joiner(net, 'b', 'Bob');
      await hub.startGame();
      a.client.sendPin(LONDON, false);
      a.client.sendPin(LONDON, true);
      expect(b.client.locked).toEqual(new Set(['cid-a']));
      expect(JSON.stringify(b.received)).not.toContain(String(LONDON.lat));
      expect(hostClient.reveal).toBeNull();
    });

    it('ends the round once every connected player has locked in', async () => {
      const a = joiner(net, 'a', 'Ann');
      await hub.startGame();
      a.client.sendPin(LONDON, true);
      expect(hub.phase).toBe('round');
      hostClient.sendPin(PARIS, true);
      expect(hub.phase).toBe('reveal');
      const r = a.client.reveal!;
      expect(r.index).toBe(1);
      expect(r.score.answer).toEqual(PARIS);
      expect(r.score.results.find((x) => x.id === 'cid-host')!.points).toBe(5000);
      expect(r.score.results.find((x) => x.id === 'cid-a')!.km).toBeCloseTo(343.5, 0);
    });

    it('lets players unlock before the end', async () => {
      const a = joiner(net, 'a', 'Ann');
      await hub.startGame();
      a.client.sendPin(LONDON, true);
      a.client.sendPin(LONDON, false);
      expect(hostClient.locked.size).toBe(0);
      hostClient.sendPin(PARIS, true);
      expect(hub.phase).toBe('round');
    });

    it('ends at the deadline, counting unlocked pins and scoring no pin as zero', async () => {
      const a = joiner(net, 'a', 'Ann');
      joiner(net, 'b', 'Bob');
      await hub.startGame();
      a.client.sendPin(LONDON, false);
      time.advance(119_000);
      expect(hub.phase).toBe('round');
      time.advance(2_000);
      expect(hub.phase).toBe('reveal');
      const res = hostClient.reveal!.score.results;
      expect(res.find((x) => x.id === 'cid-a')!.pin).toEqual(LONDON);
      expect(res.find((x) => x.id === 'cid-b')).toMatchObject({ pin: null, points: 0 });
    });

    it('also ends an overdue round when any message arrives (throttled host tab)', async () => {
      const a = joiner(net, 'a', 'Ann');
      await hub.startGame();
      time.skip(121_000);
      expect(hub.phase).toBe('round');
      a.client.sendState(st(1));
      expect(hub.phase).toBe('reveal');
      expect(a.client.phase).toBe('reveal');
    });

    it('runs with no time limit until everyone locks in', async () => {
      hub.setSettings({ roundSeconds: 0 });
      await hub.startGame();
      expect(hostClient.round!.remainingMs).toBeNull();
      expect(hostClient.remainingMs()).toBeNull();
      time.advance(3_600_000);
      expect(hub.phase).toBe('round');
      hostClient.sendPin(PARIS, true);
      expect(hub.phase).toBe('reveal');
    });

    it('stops waiting for a player who disconnects mid-round', async () => {
      const a = joiner(net, 'a', 'Ann');
      await hub.startGame();
      hostClient.sendPin(PARIS, true);
      expect(hub.phase).toBe('round');
      a.t.close();
      expect(hub.phase).toBe('reveal');
    });

    it('lets a late joiner play the current round', async () => {
      await hub.startGame();
      time.advance(30_000);
      const b = joiner(net, 'b', 'Bob', undefined, time.now);
      expect(b.client.phase).toBe('round');
      expect(b.client.round!.remainingMs).toBe(90_000);
      hostClient.sendPin(PARIS, true);
      expect(hub.phase).toBe('round');
      b.client.sendPin(LONDON, true);
      expect(hub.phase).toBe('reveal');
    });

    it('plays every round, then shows the final standings, then returns to the lobby', async () => {
      hub.setSettings({ rounds: 2, scoring: 'miles' });
      const a = joiner(net, 'a', 'Ann');
      locations.push({ panoId: 'r1', latLng: PARIS, heading: 0 }, { panoId: 'r2', latLng: LONDON, heading: 0 });
      await hub.startGame();
      hostClient.sendPin(PARIS, true);
      a.client.sendPin(LONDON, true);
      expect(hostClient.reveal!.index).toBe(1);
      await hub.nextRound();
      expect(a.client.round!.index).toBe(2);
      expect(a.client.round!.panoId).toBe('r2');
      hostClient.sendPin(LONDON, true);
      a.client.sendPin(null, false);
      time.advance(121_000);
      expect(hub.phase).toBe('reveal');
      await hub.nextRound();
      expect(hub.phase).toBe('final');
      const f = a.client.final!;
      expect(f.scoring).toBe('miles');
      expect(f.standings.players.map((p) => p.id)).toEqual(['cid-host', 'cid-a']);
      expect(f.standings.players[1]!.miles).toBeGreaterThan(NO_GUESS_MILES);
      hub.toLobby();
      expect(a.client.phase).toBe('lobby');
      expect(a.client.final).toBeNull();
      // A new game starts from scratch.
      await hub.startGame();
      expect(a.client.round!.index).toBe(1);
    });

    it('restores a returning player’s own pin, privately', async () => {
      const a = joiner(net, 'a', 'Ann');
      const b = joiner(net, 'b', 'Bob');
      await hub.startGame();
      a.client.sendPin(LONDON, true);
      a.t.close();
      const again = joiner(net, 'a2', 'Ann', 'cid-a');
      expect(again.client.myPin).toEqual({ latLng: LONDON, locked: true });
      expect(b.client.myPin).toBeNull();
      expect(JSON.stringify(b.received)).not.toContain(String(LONDON.lat));
    });

    it('stops an old tab when the same player joins from a new one', () => {
      const a = joiner(net, 'a', 'Ann');
      joiner(net, 'a2', 'Ann', 'cid-a');
      expect(a.client.endedReason).toMatch(/another tab/);
    });

    it('does not deal a round if everyone went back to the lobby while a spot was being found', async () => {
      let release: (l: PickedLocation) => void = () => {};
      const slow = new Hub({
        transport: net.host('host3'),
        mapsKey: 'k',
        host: { name: 'H', clientId: 'h3' },
        deliverLocal: () => {},
        pickLocation: () => new Promise((r) => (release = r)),
      });
      const starting = slow.startGame();
      slow.toLobby();
      release({ panoId: 'late', latLng: PARIS, heading: 0 });
      await starting;
      expect(slow.phase).toBe('lobby');
    });

    it('awards achievements, shows them as roster badges and keeps them for the session', async () => {
      const a = joiner(net, 'a', 'Ann');
      hub.setSettings({ rounds: 1 });
      await hub.startGame();
      hostClient.sendPin({ lat: PARIS.lat + 0.001, lng: PARIS.lng }, true); // ~0.07 miles away
      a.client.sendPin(LONDON, true);
      const reveal = a.client.reveal!;
      expect(reveal.earned).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ player: 'cid-host', id: 'pinpoint', detail: expect.any(String) }),
          expect.objectContaining({ player: 'cid-host', id: 'best', detail: expect.any(String) }),
        ]),
      );
      const badges = (id: string) => a.client.roster.find((r) => r.id === id)!.badges;
      expect(badges('cid-host')).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'pinpoint', n: 1, detail: expect.any(String) })]));
      await hub.nextRound();
      expect(a.client.final!.earned).toEqual(
        expect.arrayContaining([expect.objectContaining({ player: 'cid-host', id: 'champions', detail: expect.any(String) })]),
      );
      hub.toLobby();
      await hub.startGame();
      expect(badges('cid-host')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'pinpoint', n: 1 }),
          expect.objectContaining({ id: 'champions', n: 1 }),
        ]),
      );
    });

    it('uses country borders for country awards when available', async () => {
      const lookups: string[] = [];
      const withCountries = new Hub({
        transport: net.host('host4'),
        mapsKey: 'k',
        host: { name: 'H', clientId: 'h4' },
        deliverLocal: (m) => m.t === 'reveal' && lookups.push(...m.reveal.earned.map((e) => e.id)),
        pickLocation: async () => ({ panoId: 'p', latLng: PARIS, heading: 0 }),
        countries: () => ({
          lookup: (p) => (p.lat > 50 ? { id: 'GB', name: 'United Kingdom' } : { id: 'FR', name: 'France' }),
          neighbours: () => new Set(),
          byId: () => undefined,
        }),
      });
      await withCountries.startGame();
      withCountries.receive(LOCAL_PEER, { t: 'pin', latLng: { lat: 45, lng: 4 }, locked: true });
      expect(lookups).toContain('passport');
    });

    it('keeps a departed player’s pin in the round even if their place is taken', async () => {
      for (let i = 1; i < MAX_PLAYERS; i++) joiner(net, `p${i}`, `P${i}`);
      await hub.startGame();
      // p1 pins and leaves; a newcomer takes the free slot.
      const p1 = hub.roster.find((r) => r.name === 'P1')!;
      hub.receive('p1', { t: 'pin', latLng: PARIS, locked: true });
      net.drop('p1');
      joiner(net, 'newbie', 'Newbie');
      time.advance(121_000);
      const res = hostClient.reveal!.score.results.find((r) => r.id === p1.id);
      expect(res?.pin).toEqual(PARIS);
    });

    it('does not count a stray state from before the round as moving', async () => {
      const a = joiner(net, 'a', 'Ann');
      await hub.startGame();
      a.client.sendState({ ...st(1), pano: 'lobby:0:12' }); // late lobby state
      a.client.sendState({ ...st(1), pano: 'pano-paris' }); // arrives at the start
      a.client.sendPin({ lat: PARIS.lat + 1, lng: PARIS.lng }, true); // ~69 miles
      hostClient.sendPin(LONDON, true);
      expect(a.client.reveal!.earned).toEqual(
        expect.arrayContaining([expect.objectContaining({ player: 'cid-a', id: 'armchair', detail: expect.any(String) })]),
      );
    });

    it('never puts a team map cursor into a welcome once scoring is competitive', async () => {
      hub.setSettings({ scoring: 'team' });
      const a = joiner(net, 'a', 'Ann');
      a.client.sendState({ ...st(1), mode: 'map', aim: null, mapCursor: LONDON });
      hub.setSettings({ scoring: 'points' });
      const b = joiner(net, 'b', 'Bob');
      expect(b.client.states.get('cid-a')?.mapCursor).toBeNull();
    });

    it('only shares map cursors in team games', async () => {
      const a = joiner(net, 'a', 'Ann');
      const b = joiner(net, 'b', 'Bob');
      await hub.startGame();
      a.client.sendState({ ...st(1), mode: 'map', aim: null, mapCursor: LONDON });
      expect(b.client.states.get('cid-a')).toMatchObject({ mode: 'map', mapCursor: null });
      hub.toLobby();
      hub.setSettings({ scoring: 'team' });
      await hub.startGame();
      a.client.sendState({ ...st(1), mode: 'map', aim: null, mapCursor: LONDON });
      expect(b.client.states.get('cid-a')).toMatchObject({ mode: 'map', mapCursor: LONDON });
    });

    it('ignores pins outside a round and settings changes during one', async () => {
      hostClient.sendPin(PARIS, true);
      expect(hostClient.locked.size).toBe(0);
      await hub.startGame();
      hub.setSettings({ rounds: 1 });
      expect(hub.settings.rounds).toBe(5);
    });

    it('stays in the lobby if no location can be found', async () => {
      const failing = new Hub({
        transport: net.host('host2'),
        mapsKey: 'k',
        host: { name: 'H', clientId: 'h2' },
        deliverLocal: () => {},
        pickLocation: () => Promise.reject(new Error('no pano')),
      });
      await expect(failing.startGame()).rejects.toThrow('no pano');
      expect(failing.phase).toBe('lobby');
      expect(failing.busy).toBe(false);
      await flush();
    });
  });
});
