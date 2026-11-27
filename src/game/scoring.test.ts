import { describe, expect, it } from 'vitest';
import { haversineKm } from '../geo/geo';
import { NO_GUESS_MILES, geoMidpoint, kmToMiles, pointsForKm, scoreRound, standings } from './scoring';

const LONDON = { lat: 51.5074, lng: -0.1278 };
const PARIS = { lat: 48.8566, lng: 2.3522 };
const NYC = { lat: 40.7128, lng: -74.006 };

describe('basics', () => {
  it('converts km to miles', () => {
    expect(kmToMiles(1.609344)).toBeCloseTo(1);
    expect(kmToMiles(100)).toBeCloseTo(62.137, 3);
  });
  it('gives 5000 points for a perfect guess, decaying with distance', () => {
    expect(pointsForKm(0)).toBe(5000);
    expect(pointsForKm(2000)).toBe(Math.round(5000 / Math.E));
    expect(pointsForKm(20_000)).toBe(0);
    expect(pointsForKm(343)).toBeGreaterThan(4200);
  });
});

describe('geoMidpoint', () => {
  it('returns the point itself for one pin', () => {
    const m = geoMidpoint([PARIS])!;
    expect(m.lat).toBeCloseTo(PARIS.lat, 9);
    expect(m.lng).toBeCloseTo(PARIS.lng, 9);
  });
  it('is equidistant between two points', () => {
    const m = geoMidpoint([LONDON, PARIS])!;
    expect(haversineKm(m, LONDON)).toBeCloseTo(haversineKm(m, PARIS), 6);
  });
  it('averages across the antimeridian sensibly', () => {
    const m = geoMidpoint([
      { lat: 0, lng: 179 },
      { lat: 0, lng: -179 },
    ])!;
    expect(Math.abs(m.lng)).toBeCloseTo(180, 6);
  });
  it('returns null for no pins or pins that cancel out', () => {
    expect(geoMidpoint([])).toBeNull();
    expect(geoMidpoint([{ lat: 0, lng: 0 }, { lat: 0, lng: 180 }])).toBeNull();
  });
});

describe('scoreRound', () => {
  it('scores each guess and treats a missing pin as no score', () => {
    const r = scoreRound(LONDON, [
      { id: 'a', pin: PARIS },
      { id: 'b', pin: null },
    ], 'points');
    const a = r.results.find((x) => x.id === 'a')!;
    const b = r.results.find((x) => x.id === 'b')!;
    expect(a.km).toBeCloseTo(343.5, 0);
    expect(a.miles).toBeCloseTo(213.4, 0);
    expect(a.points).toBe(pointsForKm(a.km!));
    expect(b).toMatchObject({ km: null, miles: null, points: 0 });
    expect(r.team).toBeNull();
  });
  it('adds a team guess at the midpoint in team mode', () => {
    const r = scoreRound(PARIS, [
      { id: 'a', pin: LONDON },
      { id: 'b', pin: PARIS },
      { id: 'c', pin: null },
    ], 'team');
    expect(r.team).not.toBeNull();
    const mid = geoMidpoint([LONDON, PARIS])!;
    expect(r.team!.midpoint.lat).toBeCloseTo(mid.lat, 9);
    expect(r.team!.points).toBe(pointsForKm(haversineKm(mid, PARIS)));
  });
  it('has a zero-point team when nobody pinned', () => {
    const r = scoreRound(PARIS, [{ id: 'a', pin: null }], 'team');
    expect(r.team).toBeNull();
  });
});

describe('standings', () => {
  const rounds = [
    scoreRound(LONDON, [
      { id: 'near', pin: PARIS },
      { id: 'far', pin: NYC },
      { id: 'none', pin: null },
    ], 'points'),
    scoreRound(PARIS, [
      { id: 'near', pin: PARIS },
      { id: 'far', pin: LONDON },
      { id: 'none', pin: null },
    ], 'points'),
  ];

  it('ranks by total points, highest first', () => {
    const s = standings(rounds, 'points');
    expect(s.players.map((p) => p.id)).toEqual(['near', 'far', 'none']);
    expect(s.players[0]!.points).toBe(rounds[0]!.results[0]!.points + 5000);
    expect(s.players.map((p) => p.rank)).toEqual([1, 2, 3]);
    expect(s.team).toBeNull();
  });

  it('ranks by total miles, lowest first, with a penalty for no guess', () => {
    const s = standings(rounds, 'miles');
    expect(s.players.map((p) => p.id)).toEqual(['near', 'far', 'none']);
    expect(s.players[2]!.miles).toBeCloseTo(2 * NO_GUESS_MILES);
    expect(s.players[0]!.miles).toBeCloseTo(kmToMiles(haversineKm(LONDON, PARIS)), 6);
  });

  it('shares ranks on ties', () => {
    const tie = [scoreRound(LONDON, [{ id: 'x', pin: PARIS }, { id: 'y', pin: PARIS }, { id: 'z', pin: null }], 'points')];
    expect(standings(tie, 'points').players.map((p) => p.rank)).toEqual([1, 1, 3]);
  });

  it('totals the team score in team mode', () => {
    const t = [
      scoreRound(PARIS, [{ id: 'a', pin: PARIS }], 'team'),
      scoreRound(PARIS, [{ id: 'a', pin: null }], 'team'),
    ];
    const s = standings(t, 'team');
    expect(s.team).toEqual({ points: 5000, miles: 0 + NO_GUESS_MILES });
  });

  it('charges rounds a player missed as no guess in miles mode', () => {
    const r = [
      scoreRound(PARIS, [{ id: 'stay', pin: LONDON }, { id: 'leave', pin: LONDON }], 'miles'),
      scoreRound(PARIS, [{ id: 'stay', pin: LONDON }], 'miles'),
    ];
    const s = standings(r, 'miles');
    expect(s.players.map((p) => p.id)).toEqual(['stay', 'leave']);
    expect(s.players[1]!.miles).toBeCloseTo(kmToMiles(haversineKm(LONDON, PARIS)) + NO_GUESS_MILES, 6);
  });

  it('includes players who only took part in some rounds', () => {
    const s = standings([...rounds, scoreRound(PARIS, [{ id: 'late', pin: PARIS }], 'points')], 'points');
    expect(s.players.find((p) => p.id === 'late')!.points).toBe(5000);
  });
});
