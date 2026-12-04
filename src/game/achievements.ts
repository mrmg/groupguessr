/**
 * Achievements: little awards for things that happen in a round or a game.
 * The host works them out (pure functions here) and keeps a tally per player for the
 * whole session, shown as badges next to names. Nothing is stored after the host leaves.
 */
import { haversineKm } from '../geo/geo';
import { kmToMiles, type RoundScore, type ScoringMode, type Standings } from './scoring';

export type AchievementCategory = 'Accuracy' | 'Geography' | 'Speed' | 'Exploration' | 'Social' | 'Game Award';

export interface AchievementDef {
  icon: string;
  name: string;
  category: AchievementCategory;
  /** Short one-line summary shown inline. */
  description: string;
  /** Fuller explanation shown in tooltips and detail popovers. */
  howTo: string;
}

export const ACHIEVEMENTS = {
  pinpoint: {
    icon: '📍',
    name: 'Pinpoint',
    category: 'Accuracy',
    description: 'Within 1 mile of the spot.',
    howTo: 'Place your guess pin less than 1 mile from the exact Street View location.',
  },
  neighbourhood: {
    icon: '🏡',
    name: 'Neighbourhood Watch',
    category: 'Accuracy',
    description: 'Within 10 miles of the spot.',
    howTo: 'Place your guess pin within 10 miles of the exact Street View location.',
  },
  local: {
    icon: '🧭',
    name: 'Local Knowledge',
    category: 'Accuracy',
    description: 'Within 50 miles of the spot.',
    howTo: 'Place your guess pin within 50 miles of the exact Street View location.',
  },
  passport: {
    icon: '🛂',
    name: 'Passport Stamp',
    category: 'Geography',
    description: 'Pinned the right country.',
    howTo: 'Drop your guess pin inside the same country as the Street View location.',
  },
  border: {
    icon: '🚧',
    name: 'Across the Border',
    category: 'Geography',
    description: 'Pinned a country next door to the right one.',
    howTo: 'Drop your guess pin in a country that shares a land border with the correct country.',
  },
  walk500: {
    icon: '🎸',
    name: 'I Would Walk 500 Miles',
    category: 'Accuracy',
    description: 'Between 490 and 510 miles off. Da da da da!',
    howTo: 'Land your guess between 490 and 510 miles away from the answer — right on 500 miles.',
  },
  walk1000: {
    icon: '🥁',
    name: '…And I Would Walk 500 More',
    category: 'Accuracy',
    description: 'Between 990 and 1,010 miles off.',
    howTo: 'Land your guess between 990 and 1,010 miles away from the answer — right on 1,000 miles.',
  },
  otherside: {
    icon: '🌏',
    name: 'Other Side of the World',
    category: 'Geography',
    description: 'More than 10,000 miles off in one guess.',
    howTo: 'Place a single guess more than 10,000 miles away from the actual location.',
  },
  globetrotter: {
    icon: '🌍',
    name: 'Globetrotter',
    category: 'Game Award',
    description: 'Your guesses in one game added up to more than the Earth’s circumference (24,901 miles).',
    howTo: 'Have the combined distance of all your placed guesses in a game exceed 24,901 miles (once around the Earth).',
  },
  quickdraw: {
    icon: '⚡',
    name: 'Quick Draw',
    category: 'Speed',
    description: 'Locked in within 20 seconds.',
    howTo: 'Place your pin and click Guess within the first 20 seconds of a round.',
  },
  countdown: {
    icon: '⏳',
    name: 'The Final Countdown',
    category: 'Speed',
    description: 'Locked in during the last 10 seconds.',
    howTo: 'Lock in your guess with 10 seconds or less left on a timed round clock.',
  },
  best: {
    icon: '🥇',
    name: 'Simply the Best',
    category: 'Accuracy',
    description: 'Closest guess of the round.',
    howTo: 'Finish with the closest pin to the answer in a round where at least two players guessed.',
  },
  champions: {
    icon: '🏆',
    name: 'We Are the Champions',
    category: 'Game Award',
    description: 'Won a game.',
    howTo: 'Finish 1st on the final leaderboard in a competitive game (Points or Miles away).',
  },
  walkthisway: {
    icon: '👟',
    name: 'Walk This Way',
    category: 'Exploration',
    description: 'Visited 15 or more spots in one round.',
    howTo: 'Explore Street View by moving across 15 or more different street panoramas in a single round.',
  },
  armchair: {
    icon: '🛋️',
    name: 'Armchair Traveller',
    category: 'Exploration',
    description: 'Never moved from the start and still got within 500 miles.',
    howTo: 'Stay at the starting panorama without walking down the road and still pin within 500 miles.',
  },
  greatminds: {
    icon: '🤝',
    name: 'Great Minds',
    category: 'Social',
    description: 'Pinned within 50 miles of someone else.',
    howTo: 'Place your pin within 50 miles of another player’s pin in the same round.',
  },
  hivemind: {
    icon: '🐝',
    name: 'Hive Mind',
    category: 'Social',
    description: 'Team game: the team guess was within 100 miles.',
    howTo: 'In Team mode, combine everyone’s pins so the averaged team midpoint lands within 100 miles of the answer.',
  },
} as const satisfies Record<string, AchievementDef>;

export type AchievementId = keyof typeof ACHIEVEMENTS;
export const ACHIEVEMENT_IDS = Object.keys(ACHIEVEMENTS) as AchievementId[];
export const isAchievementId = (v: unknown): v is AchievementId => typeof v === 'string' && Object.hasOwn(ACHIEVEMENTS, v);
export const GAME_ONLY_ACHIEVEMENTS: ReadonlySet<AchievementId> = new Set(['champions', 'globetrotter']);

export interface Earned {
  player: string;
  id: AchievementId;
  /** Specific reason this player earned the achievement (e.g. "Pinned 3.2 miles from the spot"). */
  detail?: string;
}

export const EARTH_CIRCUMFERENCE_MILES = 24_901;

export interface RoundFacts {
  score: RoundScore;
  /** Country id of the answer, or null if unknown (country awards are skipped). */
  answerCountry: string | null;
  /** Human-readable name of the answer country (for richer earn details). */
  answerCountryName?: string | null;
  neighbours: ReadonlySet<string>;
  /** Country id each player's pin landed in (null at sea or unknown). */
  pinCountry: ReadonlyMap<string, string | null>;
  /** Optional human-readable country name for each player's pin. */
  pinCountryName?: ReadonlyMap<string, string | null>;
  /** Optional display names by player id (for richer Great Minds details). */
  playerNames?: ReadonlyMap<string, string>;
  /** Optional 1-based round number for richer round context. */
  roundIndex?: number;
  /** When each player last locked in, in ms after the round started (only players locked in at the end). */
  lockedAtMs: ReadonlyMap<string, number>;
  /** The round's time limit in ms, or null with no limit. */
  roundMs: number | null;
  /** How many different spots each player stood on during the round (1 = never moved). */
  moves: ReadonlyMap<string, number>;
}

const nf = new Intl.NumberFormat('en-GB');

function fmtMiles(miles: number): string {
  if (miles < 0.1) return 'under 0.1 miles';
  return miles < 10 ? `${miles.toFixed(1)} miles` : `${nf.format(Math.round(miles))} miles`;
}

export function roundAchievements(f: RoundFacts): Earned[] {
  const out: Earned[] = [];
  const give = (player: string, id: AchievementId, detail: string) => out.push({ player, id, detail });
  const guessed = f.score.results.filter((r) => r.pin && r.miles !== null);

  for (const r of guessed) {
    const miles = r.miles!;
    const dist = fmtMiles(miles);
    if (miles < 1) give(r.id, 'pinpoint', `Pinned just ${dist} from the spot`);
    if (miles < 10) give(r.id, 'neighbourhood', `Pinned ${dist} from the spot`);
    if (miles < 50) give(r.id, 'local', `Pinned ${dist} from the spot`);
    if (miles >= 490 && miles <= 510) give(r.id, 'walk500', `Landed ${dist} away — right on 500 miles!`);
    if (miles >= 990 && miles <= 1010) give(r.id, 'walk1000', `Landed ${dist} away — right on 1,000 miles!`);
    if (miles > 10_000) give(r.id, 'otherside', `Pinned ${dist} from the answer`);

    const c = f.pinCountry.get(r.id);
    if (f.answerCountry && c) {
      if (c === f.answerCountry) {
        give(r.id, 'passport', f.answerCountryName ? `Pinned ${f.answerCountryName} — the right country` : 'Pinned the right country');
      } else if (f.neighbours.has(c)) {
        const pinnedName = f.pinCountryName?.get(r.id);
        give(
          r.id,
          'border',
          pinnedName && f.answerCountryName
            ? `Pinned ${pinnedName}, bordering ${f.answerCountryName}`
            : 'Pinned a country bordering the answer',
        );
      }
    }

    const locked = f.lockedAtMs.get(r.id);
    if (locked !== undefined) {
      if (locked <= 20_000) {
        const secs = Math.max(1, Math.round(locked / 1000));
        give(r.id, 'quickdraw', `Locked in after just ${secs} s`);
      }
      if (f.roundMs !== null && locked >= f.roundMs - 10_000) {
        const left = Math.max(1, Math.ceil((f.roundMs - locked) / 1000));
        give(r.id, 'countdown', `Locked in with ${left} s left on the clock`);
      }
    }

    if ((f.moves.get(r.id) ?? 1) <= 1 && miles < 500) {
      give(r.id, 'armchair', `Never moved from the start · ${dist} away`);
    }
  }

  // Exploring counts even if you never pinned.
  for (const r of f.score.results) {
    const spots = f.moves.get(r.id) ?? 0;
    if (spots >= 15) give(r.id, 'walkthisway', `Explored ${spots} Street View spots in one round`);
  }

  if (guessed.length >= 2) {
    const best = Math.min(...guessed.map((r) => r.miles!));
    for (const r of guessed) {
      if (r.miles === best) {
        const roundLabel = f.roundIndex ? `Round ${f.roundIndex}` : 'the round';
        give(r.id, 'best', `Closest guess of ${roundLabel} at ${fmtMiles(r.miles!)} away`);
      }
    }
  }

  for (const a of guessed) {
    let closestPeer: { id: string; miles: number } | null = null;
    for (const b of guessed) {
      if (b === a) continue;
      const d = kmToMiles(haversineKm(a.pin!, b.pin!));
      if (d <= 50 && (!closestPeer || d < closestPeer.miles)) closestPeer = { id: b.id, miles: d };
    }
    if (closestPeer) {
      const peerName = f.playerNames?.get(closestPeer.id);
      give(
        a.id,
        'greatminds',
        peerName
          ? `Pinned ${fmtMiles(closestPeer.miles)} from ${peerName}`
          : `Pinned ${fmtMiles(closestPeer.miles)} from another player`,
      );
    }
  }

  if (f.score.team && f.score.team.miles <= 100) {
    const detail = `Team midpoint landed ${fmtMiles(f.score.team.miles)} from the answer`;
    for (const r of f.score.results) give(r.id, 'hivemind', detail);
  }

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
    if (top) {
      for (const p of eligible) {
        if (mode === 'miles' ? p.miles === top.miles : p.points === top.points) {
          const detail =
            mode === 'miles'
              ? `Finished 1st overall with ${fmtMiles(p.miles)} total`
              : `Finished 1st overall with ${nf.format(p.points)} pts`;
          out.push({ player: p.id, id: 'champions', detail });
        }
      }
    }
  }
  for (const [player, miles] of travelled) {
    if (miles > EARTH_CIRCUMFERENCE_MILES) {
      out.push({ player, id: 'globetrotter', detail: `Guesses totalled ${fmtMiles(miles)} across the game` });
    }
  }
  return out;
}
