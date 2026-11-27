/**
 * Achievements: little awards for things that happen in a round or a game.
 * The host works them out (pure functions here) and keeps a tally per player for the
 * whole session, shown as badges next to names. Nothing is stored after the host leaves.
 */
import { haversineKm } from '../geo/geo';
import { kmToMiles, type RoundScore, type ScoringMode, type Standings } from './scoring';

export interface AchievementDef {
  icon: string;
  name: string;
  description: string;
}

export const ACHIEVEMENTS = {
  pinpoint: { icon: '📍', name: 'Pinpoint', description: 'Within 1 mile of the spot.' },
  neighbourhood: { icon: '🏡', name: 'Neighbourhood Watch', description: 'Within 10 miles of the spot.' },
  local: { icon: '🧭', name: 'Local Knowledge', description: 'Within 50 miles of the spot.' },
  passport: { icon: '🛂', name: 'Passport Stamp', description: 'Pinned the right country.' },
  border: { icon: '🚧', name: 'Across the Border', description: 'Pinned a country next door to the right one.' },
  walk500: { icon: '🎸', name: 'I Would Walk 500 Miles', description: 'Between 490 and 510 miles off. Da da da da!' },
  walk1000: { icon: '🥁', name: '…And I Would Walk 500 More', description: 'Between 990 and 1,010 miles off.' },
  otherside: { icon: '🌏', name: 'Other Side of the World', description: 'More than 10,000 miles off in one guess.' },
  globetrotter: { icon: '🌍', name: 'Globetrotter', description: 'Your guesses in one game added up to more than the Earth’s circumference (24,901 miles).' },
  quickdraw: { icon: '⚡', name: 'Quick Draw', description: 'Locked in within 20 seconds.' },
  countdown: { icon: '⏳', name: 'The Final Countdown', description: 'Locked in during the last 10 seconds.' },
  best: { icon: '🥇', name: 'Simply the Best', description: 'Closest guess of the round.' },
  champions: { icon: '🏆', name: 'We Are the Champions', description: 'Won a game.' },
  walkthisway: { icon: '👟', name: 'Walk This Way', description: 'Visited 15 or more spots in one round.' },
  armchair: { icon: '🛋️', name: 'Armchair Traveller', description: 'Never moved from the start and still got within 500 miles.' },
  greatminds: { icon: '🤝', name: 'Great Minds', description: 'Pinned within 50 miles of someone else.' },
  hivemind: { icon: '🐝', name: 'Hive Mind', description: 'Team game: the team guess was within 100 miles.' },
} as const satisfies Record<string, AchievementDef>;

export type AchievementId = keyof typeof ACHIEVEMENTS;
export const ACHIEVEMENT_IDS = Object.keys(ACHIEVEMENTS) as AchievementId[];
export const isAchievementId = (v: unknown): v is AchievementId => typeof v === 'string' && Object.hasOwn(ACHIEVEMENTS, v);

export interface Earned {
  player: string;
  id: AchievementId;
}

export const EARTH_CIRCUMFERENCE_MILES = 24_901;

export interface RoundFacts {
  score: RoundScore;
  /** Country id of the answer, or null if unknown (country awards are skipped). */
  answerCountry: string | null;
  neighbours: ReadonlySet<string>;
  /** Country id each player's pin landed in (null at sea or unknown). */
  pinCountry: ReadonlyMap<string, string | null>;
  /** When each player last locked in, in ms after the round started (only players locked in at the end). */
  lockedAtMs: ReadonlyMap<string, number>;
  /** The round's time limit in ms, or null with no limit. */
  roundMs: number | null;
  /** How many different spots each player stood on during the round (1 = never moved). */
  moves: ReadonlyMap<string, number>;
}

export function roundAchievements(f: RoundFacts): Earned[] {
  const out: Earned[] = [];
  const give = (player: string, id: AchievementId) => out.push({ player, id });
  const guessed = f.score.results.filter((r) => r.pin && r.miles !== null);

  for (const r of guessed) {
    const miles = r.miles!;
    if (miles < 1) give(r.id, 'pinpoint');
    if (miles < 10) give(r.id, 'neighbourhood');
    if (miles < 50) give(r.id, 'local');
    if (miles >= 490 && miles <= 510) give(r.id, 'walk500');
    if (miles >= 990 && miles <= 1010) give(r.id, 'walk1000');
    if (miles > 10_000) give(r.id, 'otherside');

    const c = f.pinCountry.get(r.id);
    if (f.answerCountry && c) {
      if (c === f.answerCountry) give(r.id, 'passport');
      else if (f.neighbours.has(c)) give(r.id, 'border');
    }

    const locked = f.lockedAtMs.get(r.id);
    if (locked !== undefined) {
      if (locked <= 20_000) give(r.id, 'quickdraw');
      if (f.roundMs !== null && locked >= f.roundMs - 10_000) give(r.id, 'countdown');
    }

    if ((f.moves.get(r.id) ?? 1) <= 1 && miles < 500) give(r.id, 'armchair');
  }

  // Exploring counts even if you never pinned.
  for (const r of f.score.results) if ((f.moves.get(r.id) ?? 0) >= 15) give(r.id, 'walkthisway');

  if (guessed.length >= 2) {
    const best = Math.min(...guessed.map((r) => r.miles!));
    for (const r of guessed) if (r.miles === best) give(r.id, 'best');
  }

  for (const a of guessed) {
    const near = guessed.some((b) => b !== a && kmToMiles(haversineKm(a.pin!, b.pin!)) <= 50);
    if (near) give(a.id, 'greatminds');
  }

  if (f.score.team && f.score.team.miles <= 100) for (const r of f.score.results) give(r.id, 'hivemind');

  return out;
}

export function gameAchievements(rounds: readonly RoundScore[], s: Standings, mode: ScoringMode): Earned[] {
  const out: Earned[] = [];
  // Only real guesses count as travel; a round without a pin isn't a trip.
  const travelled = new Map<string, number>();
  for (const r of rounds) for (const res of r.results) if (res.miles !== null) travelled.set(res.id, (travelled.get(res.id) ?? 0) + res.miles);
  // Champions: the best of those who guessed at least once (ties share it).
  if (mode !== 'team') {
    const eligible = s.players.filter((p) => travelled.has(p.id));
    const top = eligible[0];
    if (top) for (const p of eligible) if (mode === 'miles' ? p.miles === top.miles : p.points === top.points) out.push({ player: p.id, id: 'champions' });
  }
  for (const [player, miles] of travelled) if (miles > EARTH_CIRCUMFERENCE_MILES) out.push({ player, id: 'globetrotter' });
  return out;
}
