import { describe, expect, it } from 'vitest';
import { cleanName, DEFAULT_SETTINGS, parseFromHost, parseToHost, type PlayerState } from './protocol';
import { scoreRound, standings } from './scoring';

const state: PlayerState = {
  pano: 'abc',
  latLng: { lat: 51.5, lng: -0.1 },
  aim: { heading: 10, pitch: -5 },
  mode: 'street',
  mapCursor: null,
};
const roster = [{ id: 'h', name: 'Host', color: '#e11d5f', ink: '#fff', connected: true, host: true, badges: [{ id: 'pinpoint' as const, n: 2 }] }];
const round = { index: 1, total: 5, panoId: 'p', latLng: { lat: 1, lng: 2 }, heading: 90, remainingMs: 120000 };
const score = scoreRound({ lat: 1, lng: 2 }, [{ id: 'h', pin: { lat: 1.1, lng: 2 } }, { id: 'a', pin: null }], 'team');
const reveal = { index: 1, total: 5, score, answerCountry: 'France', earned: [{ player: 'h', id: 'passport' as const }] };
const final = { scoring: 'points' as const, standings: standings([score], 'points'), earned: [{ player: 'h', id: 'champions' as const }] };
const chatLine = { id: 'h', name: 'Host', color: '#e11d5f', text: 'hi all', at: 1700000000000 };
const welcome = {
  t: 'welcome',
  you: 'c1',
  mapsKey: 'k',
  roster,
  states: { h: state },
  phase: 'lobby',
  settings: DEFAULT_SETTINGS,
  round: null,
  locked: [],
  yourPin: null,
  reveal: null,
  final: null,
  chat: [chatLine],
};

describe('parseToHost', () => {
  it('accepts every joiner message', () => {
    expect(parseToHost({ t: 'hello', name: 'Ann', clientId: 'c1' })).toEqual({ t: 'hello', name: 'Ann', clientId: 'c1' });
    expect(parseToHost({ t: 'state', state })).toEqual({ t: 'state', state });
    expect(parseToHost({ t: 'state', state: { ...state, aim: null, mode: 'map', mapCursor: { lat: 3, lng: 4 } } })).not.toBeNull();
    expect(parseToHost({ t: 'pin', latLng: { lat: 1, lng: 2 }, locked: true })).toEqual({ t: 'pin', latLng: { lat: 1, lng: 2 }, locked: true });
    expect(parseToHost({ t: 'pin', latLng: null, locked: false })).toEqual({ t: 'pin', latLng: null, locked: false });
    expect(parseToHost({ t: 'chat', text: '  hello   there ' })).toEqual({ t: 'chat', text: 'hello there' });
  });
  it('treats a missing map cursor as none', () => {
    const { mapCursor: _drop, ...old } = state;
    expect(parseToHost({ t: 'state', state: old })).toEqual({ t: 'state', state });
  });
  it('cannot lock in without a pin', () => {
    expect(parseToHost({ t: 'pin', latLng: null, locked: true })).toEqual({ t: 'pin', latLng: null, locked: false });
  });
  it('cleans names on hello', () => {
    expect(parseToHost({ t: 'hello', name: '  Ann   Lee ', clientId: 'c1' })).toEqual({ t: 'hello', name: 'Ann Lee', clientId: 'c1' });
  });
  it('rejects junk', () => {
    const bad: unknown[] = [
      null,
      42,
      'hello',
      {},
      { t: 'nope' },
      { t: 'hello', name: 3, clientId: 'c' },
      { t: 'hello', name: 'a', clientId: '' },
      { t: 'hello', name: 'x'.repeat(41), clientId: 'c' },
      { t: 'state', state: { ...state, latLng: { lat: 91, lng: 0 } } },
      { t: 'state', state: { ...state, latLng: { lat: 0, lng: 181 } } },
      { t: 'state', state: { ...state, aim: { heading: NaN, pitch: 0 } } },
      { t: 'state', state: { ...state, aim: { heading: 0, pitch: 91 } } },
      { t: 'state', state: { ...state, mode: 'flying' } },
      { t: 'state', state: { ...state, pano: 7 } },
      { t: 'state', state: { ...state, pano: '' } },
      { t: 'state', state: { ...state, mapCursor: { lat: 200, lng: 0 } } },
      { t: 'pin', latLng: { lat: 1 }, locked: true },
      { t: 'pin', latLng: null, locked: 'yes' },
      { t: 'chat', text: '   ' },
      { t: 'chat', text: 'x'.repeat(401) },
      { t: 'welcome' },
    ];
    for (const b of bad) expect(parseToHost(b), JSON.stringify(b)).toBeNull();
  });
});

describe('parseFromHost', () => {
  it('accepts every host message', () => {
    const msgs = [
      welcome,
      { ...welcome, phase: 'round', round, locked: ['h'], yourPin: { latLng: { lat: 1, lng: 2 }, locked: true } },
      { ...welcome, phase: 'reveal', reveal },
      { ...welcome, phase: 'final', final },
      { t: 'roster', roster },
      { t: 'state', id: 'h', state },
      { t: 'settings', settings: { rounds: 3, roundSeconds: 0, scoring: 'miles' } },
      { t: 'lobby', settings: DEFAULT_SETTINGS },
      { t: 'round', round },
      { t: 'round', round: { ...round, remainingMs: null } },
      { t: 'locked', ids: ['h', 'a'] },
      { t: 'reveal', reveal },
      { t: 'final', final },
      { t: 'chat', line: chatLine },
      { t: 'ended', reason: 'bye' },
    ];
    for (const m of msgs) expect(parseFromHost(JSON.parse(JSON.stringify(m))), JSON.stringify(m)).toEqual(m);
  });
  it('accepts final standings for a long session with lots of comings and goings', () => {
    const players = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, rank: i + 1, points: 0, miles: 0 }));
    const big = { t: 'final', final: { scoring: 'points', standings: { players, team: null }, earned: [] } };
    expect(parseFromHost(big)).not.toBeNull();
  });
  it('preserves optional achievement detail strings and rejects overly long ones', () => {
    const withDetail = {
      t: 'reveal' as const,
      reveal: { ...reveal, earned: [{ player: 'h', id: 'passport' as const, detail: 'Pinned France — the right country' }] },
    };
    expect(parseFromHost(JSON.parse(JSON.stringify(withDetail)))).toEqual(withDetail);
    const rosterDetail = {
      t: 'roster' as const,
      roster: [{ ...roster[0], badges: [{ id: 'pinpoint' as const, n: 1, detail: 'Pinned 0.4 miles from the spot' }] }],
    };
    expect(parseFromHost(JSON.parse(JSON.stringify(rosterDetail)))).toEqual(rosterDetail);
    expect(
      parseFromHost({ t: 'reveal', reveal: { ...reveal, earned: [{ player: 'h', id: 'passport', detail: 'x'.repeat(201) }] } }),
    ).toBeNull();
  });
  it('rejects malformed host messages', () => {
    const bad: unknown[] = [
      { t: 'roster', roster: [{ id: 'h' }] },
      { t: 'roster', roster: [{ ...roster[0], badges: [{ id: 'made-up', n: 1 }] }] },
      { t: 'reveal', reveal: { ...reveal, earned: [{ player: 'h', id: 'nope' }] } },
      { t: 'reveal', reveal: { ...reveal, earned: [{ player: 'h', id: 'constructor' }] } },
      { t: 'state', id: 3, state },
      { ...welcome, states: { h: { pano: 1 } } },
      { ...welcome, phase: 'party' },
      { ...welcome, yourPin: { latLng: { lat: 1, lng: 2 } } },
      { ...welcome, round: { index: 1 } },
      { t: 'settings', settings: { rounds: 11, roundSeconds: 60, scoring: 'points' } },
      { t: 'settings', settings: { rounds: 2, roundSeconds: 60, scoring: 'golf' } },
      { t: 'round', round: { ...round, remainingMs: -1 } },
      { t: 'reveal', reveal: { ...reveal, score: { ...score, results: [{ id: 'x', points: 9000, pin: null, km: null, miles: null }] } } },
      { t: 'final', final: { scoring: 'points', standings: { players: [{ id: 'x' }], team: null } } },
      { t: 'chat', line: { ...chatLine, text: 'x'.repeat(201) } },
      { t: 'hello', name: 'a', clientId: 'b' },
    ];
    for (const b of bad) expect(parseFromHost(b), JSON.stringify(b)).toBeNull();
  });
});

describe('cleanName', () => {
  it('trims, collapses and caps', () => {
    expect(cleanName('  a   b  ')).toBe('a b');
    expect(cleanName('x'.repeat(30))).toHaveLength(20);
    expect(cleanName('   ')).toBe('Player');
  });
});
