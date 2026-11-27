import { describe, expect, it } from 'vitest';
import { cleanName, parseFromHost, parseToHost, type PlayerState } from './protocol';

const state: PlayerState = {
  pano: 'abc',
  latLng: { lat: 51.5, lng: -0.1 },
  aim: { heading: 10, pitch: -5 },
  mode: 'street',
};

describe('parseToHost', () => {
  it('accepts hello and state', () => {
    expect(parseToHost({ t: 'hello', name: 'Ann', clientId: 'c1' })).toEqual({ t: 'hello', name: 'Ann', clientId: 'c1' });
    expect(parseToHost({ t: 'state', state })).toEqual({ t: 'state', state });
    expect(parseToHost({ t: 'state', state: { ...state, aim: null } })).not.toBeNull();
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
      { t: 'welcome' },
    ];
    for (const b of bad) expect(parseToHost(b), JSON.stringify(b)).toBeNull();
  });
});

describe('parseFromHost', () => {
  const roster = [{ id: 'h', name: 'Host', color: '#e11d5f', ink: '#fff', connected: true, host: true }];
  it('accepts every host message', () => {
    const msgs = [
      { t: 'welcome', you: 'c1', mapsKey: 'k', roster, start: null, states: { h: state } },
      { t: 'welcome', you: 'c1', mapsKey: 'k', roster, start: { panoId: 'p', latLng: { lat: 1, lng: 2 } }, states: {} },
      { t: 'roster', roster },
      { t: 'start', start: { panoId: 'p', latLng: { lat: 1, lng: 2 } } },
      { t: 'state', id: 'h', state },
      { t: 'ended', reason: 'bye' },
    ];
    for (const m of msgs) expect(parseFromHost(m), JSON.stringify(m)).toEqual(m);
  });
  it('rejects malformed host messages', () => {
    const bad: unknown[] = [
      { t: 'roster', roster: [{ id: 'h' }] },
      { t: 'start', start: { panoId: 'p' } },
      { t: 'state', id: 3, state },
      { t: 'welcome', you: 'c1', mapsKey: 'k', roster, start: null, states: { h: { pano: 1 } } },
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
