/** Pure scoring: distances, points, the team midpoint and final standings. */
import { haversineKm, type LatLng } from '../geo/geo';

export type ScoringMode = 'points' | 'miles' | 'team';

export const KM_PER_MILE = 1.609344;
/** A round with no pin counts as half way round the world. */
export const NO_GUESS_MILES = 12_450;
export const MAX_POINTS = 5000;

export const kmToMiles = (km: number) => km / KM_PER_MILE;

export function pointsForKm(km: number): number {
  return Math.round(MAX_POINTS * Math.exp(-km / 2000));
}

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** Geographic midpoint: the average of unit vectors on the sphere. Null when empty or the pins cancel out. */
export function geoMidpoint(points: readonly LatLng[]): LatLng | null {
  if (points.length === 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    const lat = p.lat * D2R;
    const lng = p.lng * D2R;
    x += Math.cos(lat) * Math.cos(lng);
    y += Math.cos(lat) * Math.sin(lng);
    z += Math.sin(lat);
  }
  const len = Math.hypot(x, y, z);
  if (len < 1e-9 * points.length) return null;
  return { lat: Math.asin(z / len) * R2D, lng: Math.atan2(y, x) * R2D };
}

export interface Guess {
  id: string;
  pin: LatLng | null;
}

export interface PlayerRoundResult {
  id: string;
  pin: LatLng | null;
  km: number | null;
  miles: number | null;
  points: number;
}

export interface TeamRoundResult {
  midpoint: LatLng;
  km: number;
  miles: number;
  points: number;
}

export interface RoundScore {
  answer: LatLng;
  results: PlayerRoundResult[];
  team: TeamRoundResult | null;
}

export function scoreRound(answer: LatLng, guesses: readonly Guess[], mode: ScoringMode): RoundScore {
  const results = guesses.map((g): PlayerRoundResult => {
    if (!g.pin) return { id: g.id, pin: null, km: null, miles: null, points: 0 };
    const km = haversineKm(g.pin, answer);
    return { id: g.id, pin: g.pin, km, miles: kmToMiles(km), points: pointsForKm(km) };
  });
  let team: TeamRoundResult | null = null;
  if (mode === 'team') {
    const midpoint = geoMidpoint(guesses.flatMap((g) => (g.pin ? [g.pin] : [])));
    if (midpoint) {
      const km = haversineKm(midpoint, answer);
      team = { midpoint, km, miles: kmToMiles(km), points: pointsForKm(km) };
    }
  }
  return { answer, results, team };
}

export interface Standing {
  id: string;
  rank: number;
  points: number;
  /** Total miles away, counting NO_GUESS_MILES for each round without a pin. */
  miles: number;
}

export interface Standings {
  players: Standing[];
  team: { points: number; miles: number } | null;
}

export function standings(rounds: readonly RoundScore[], mode: ScoringMode): Standings {
  // Everyone who played any round is ranked over every round: a round you missed
  // scores no points and counts as a no-guess in miles, so leaving never helps.
  const ids = new Set(rounds.flatMap((r) => r.results.map((x) => x.id)));
  const totals = new Map<string, { points: number; miles: number }>();
  for (const id of ids) totals.set(id, { points: 0, miles: 0 });
  for (const r of rounds) {
    const byId = new Map(r.results.map((x) => [x.id, x]));
    for (const id of ids) {
      const res = byId.get(id);
      const t = totals.get(id)!;
      t.points += res?.points ?? 0;
      t.miles += res?.miles ?? NO_GUESS_MILES;
    }
  }
  const byMiles = mode === 'miles';
  const players = [...totals.entries()]
    .map(([id, t]) => ({ id, rank: 0, ...t }))
    .sort((a, b) => (byMiles ? a.miles - b.miles : b.points - a.points));
  players.forEach((p, i) => {
    const prev = players[i - 1];
    const same = prev && (byMiles ? prev.miles === p.miles : prev.points === p.points);
    p.rank = same ? prev.rank : i + 1;
  });
  const team =
    mode === 'team'
      ? rounds.reduce(
          (acc, r) => ({ points: acc.points + (r.team?.points ?? 0), miles: acc.miles + (r.team?.miles ?? NO_GUESS_MILES) }),
          { points: 0, miles: 0 },
        )
      : null;
  return { players, team };
}
