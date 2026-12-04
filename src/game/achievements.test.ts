import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, gameAchievements, roundAchievements, type RoundFacts } from './achievements';
import { kmToMiles, scoreRound, standings, type Guess } from './scoring';

const ANSWER = { lat: 48.8566, lng: 2.3522 }; // Paris
/** A point `miles` due north of the answer. */
const north = (miles: number) => ({ lat: ANSWER.lat + (miles * 1.609344) / 111.195, lng: ANSWER.lng });

function facts(guesses: Guess[], extra: Partial<RoundFacts> = {}): RoundFacts {
  return {
    score: scoreRound(ANSWER, guesses, 'points'),
    answerCountry: 'FR',
    neighbours: new Set(['BE', 'DE']),
    pinCountry: new Map(),
    lockedAtMs: new Map(),
    roundMs: 120_000,
    moves: new Map(),
    ...extra,
  };
}
const ids = (earned: { player: string; id: string }[], player: string) =>
  earned.filter((e) => e.player === player).map((e) => e.id).sort();

describe('round achievements', () => {
  it('rewards closeness in tiers', () => {
    const e = roundAchievements(facts([
      { id: 'pin', pin: north(0.5) },
      { id: 'nbh', pin: north(5) },
      { id: 'loc', pin: north(30) },
      { id: 'far', pin: north(200) },
    ]));
    expect(ids(e, 'pin')).toEqual(expect.arrayContaining(['pinpoint', 'neighbourhood', 'local']));
    expect(ids(e, 'nbh')).toEqual(expect.arrayContaining(['neighbourhood', 'local']));
    expect(ids(e, 'nbh')).not.toContain('pinpoint');
    expect(ids(e, 'loc')).toContain('local');
    expect(ids(e, 'far')).not.toContain('local');
  });

  it('knows the right country and the neighbours', () => {
    const e = roundAchievements(
      facts([{ id: 'a', pin: north(300) }, { id: 'b', pin: north(250) }, { id: 'c', pin: north(400) }], {
        pinCountry: new Map([['a', 'FR'], ['b', 'BE'], ['c', 'GB']]),
      }),
    );
    expect(ids(e, 'a')).toContain('passport');
    expect(ids(e, 'b')).toContain('border');
    expect(ids(e, 'b')).not.toContain('passport');
    expect(ids(e, 'c')).not.toContain('border');
    expect(ids(e, 'c')).not.toContain('passport');
  });

  it('skips country awards when the answer country is unknown', () => {
    const e = roundAchievements(facts([{ id: 'a', pin: north(1) }], { answerCountry: null, pinCountry: new Map([['a', 'FR']]) }));
    expect(ids(e, 'a')).not.toContain('passport');
  });

  it('plays the Proclaimers', () => {
    const e = roundAchievements(facts([
      { id: 'five', pin: north(503) },
      { id: 'ten', pin: north(995) },
      { id: 'no', pin: north(520) },
    ]));
    expect(ids(e, 'five')).toContain('walk500');
    expect(ids(e, 'ten')).toContain('walk1000');
    expect(ids(e, 'no')).not.toContain('walk500');
  });

  it('notices someone on the other side of the world', () => {
    const e = roundAchievements(facts([{ id: 'a', pin: { lat: -40, lng: 175 } }]));
    expect(ids(e, 'a')).toContain('otherside');
  });

  it('times lock-ins', () => {
    const e = roundAchievements(
      facts([{ id: 'quick', pin: north(9000) }, { id: 'late', pin: north(9000) }, { id: 'mid', pin: north(9000) }], {
        lockedAtMs: new Map([['quick', 12_000], ['late', 115_000], ['mid', 60_000]]),
      }),
    );
    expect(ids(e, 'quick')).toContain('quickdraw');
    expect(ids(e, 'late')).toContain('countdown');
    expect(ids(e, 'mid')).not.toContain('quickdraw');
    expect(ids(e, 'mid')).not.toContain('countdown');
  });

  it('has no final countdown without a time limit', () => {
    const e = roundAchievements(facts([{ id: 'a', pin: north(9000) }], { lockedAtMs: new Map([['a', 999_000]]), roundMs: null }));
    expect(ids(e, 'a')).not.toContain('countdown');
  });

  it('crowns the closest guess when at least two people guessed, sharing ties', () => {
    const e = roundAchievements(facts([{ id: 'a', pin: north(100) }, { id: 'b', pin: north(100) }, { id: 'c', pin: north(900) }, { id: 'd', pin: null }]));
    expect(ids(e, 'a')).toContain('best');
    expect(ids(e, 'b')).toContain('best');
    expect(ids(e, 'c')).not.toContain('best');
    expect(roundAchievements(facts([{ id: 'solo', pin: north(1) }])).some((x) => x.id === 'best')).toBe(false);
  });

  it('rewards walking about, and staying put if it worked', () => {
    const e = roundAchievements(
      facts([{ id: 'walker', pin: north(3000) }, { id: 'sofa', pin: north(300) }, { id: 'lazy', pin: north(3000) }], {
        moves: new Map([['walker', 15], ['sofa', 1], ['lazy', 1]]),
      }),
    );
    expect(ids(e, 'walker')).toContain('walkthisway');
    expect(ids(e, 'sofa')).toContain('armchair');
    expect(ids(e, 'lazy')).not.toContain('armchair');
  });

  it('rewards walking even without a pin', () => {
    const e = roundAchievements(facts([{ id: 'walker', pin: null }], { moves: new Map([['walker', 20]]) }));
    expect(ids(e, 'walker')).toEqual(['walkthisway']);
  });

  it('spots great minds', () => {
    const e = roundAchievements(facts([{ id: 'a', pin: north(3000) }, { id: 'b', pin: north(3030) }, { id: 'c', pin: north(5000) }]));
    expect(ids(e, 'a')).toContain('greatminds');
    expect(ids(e, 'b')).toContain('greatminds');
    expect(ids(e, 'c')).not.toContain('greatminds');
  });

  it('gives the hive mind to everyone in a good team round', () => {
    const score = scoreRound(ANSWER, [{ id: 'a', pin: north(60) }, { id: 'b', pin: north(-60) }, { id: 'c', pin: null }], 'team');
    const e = roundAchievements({ ...facts([]), score });
    expect(e.filter((x) => x.id === 'hivemind').map((x) => x.player).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('game achievements', () => {
  it('crowns the winner and sends the wanderer round the world', () => {
    const rounds = [0, 1, 2].map(() =>
      scoreRound(ANSWER, [{ id: 'win', pin: north(10) }, { id: 'lost', pin: { lat: -40, lng: 175 } }], 'miles'),
    );
    const lostMiles = rounds.reduce((s, r) => s + r.results[1]!.miles!, 0);
    expect(lostMiles).toBeGreaterThan(24_901);
    const e = gameAchievements(rounds, standings(rounds, 'miles'), 'miles');
    expect(ids(e, 'win')).toEqual(['champions']);
    expect(ids(e, 'lost')).toEqual(['globetrotter']);
  });

  it('needs at least one real guess to be a champion', () => {
    const rounds = [scoreRound(ANSWER, [{ id: 'idle1', pin: null }, { id: 'idle2', pin: null }], 'points')];
    expect(gameAchievements(rounds, standings(rounds, 'points'), 'points')).toEqual([]);
  });

  it('does not count no-guess penalties as travel', () => {
    const rounds = [0, 1, 2].map(() => scoreRound(ANSWER, [{ id: 'idle', pin: null }, { id: 'x', pin: north(1) }], 'miles'));
    const e = gameAchievements(rounds, standings(rounds, 'miles'), 'miles');
    expect(ids(e, 'idle')).toEqual([]);
    expect(kmToMiles(0)).toBe(0);
  });

  it('has no single champion in team mode', () => {
    const rounds = [scoreRound(ANSWER, [{ id: 'a', pin: north(1) }], 'team')];
    expect(gameAchievements(rounds, standings(rounds, 'team'), 'team').some((x) => x.id === 'champions')).toBe(false);
  });
});

describe('definitions', () => {
  it('describes every achievement with a category and detailed howTo', () => {
    for (const [id, a] of Object.entries(ACHIEVEMENTS)) {
      expect(a.name, id).toBeTruthy();
      expect(a.icon, id).toBeTruthy();
      expect(a.category, id).toBeTruthy();
      expect(a.description, id).toBeTruthy();
      expect(a.howTo, id).toBeTruthy();
    }
  });

  it('attaches specific human-readable earn details for round and game achievements', () => {
    const e = roundAchievements(
      facts(
        [
          { id: 'a', pin: north(0.4) },
          { id: 'b', pin: north(12) },
        ],
        {
          answerCountryName: 'France',
          pinCountry: new Map([
            ['a', 'FR'],
            ['b', 'BE'],
          ]),
          pinCountryName: new Map([
            ['a', 'France'],
            ['b', 'Belgium'],
          ]),
          playerNames: new Map([
            ['a', 'Priya'],
            ['b', 'Sam'],
          ]),
          roundIndex: 2,
          lockedAtMs: new Map([['a', 11_000]]),
          moves: new Map([['b', 18]]),
        },
      ),
    );
    const by = (player: string, id: string) => e.find((x) => x.player === player && x.id === id)?.detail;
    expect(by('a', 'pinpoint')).toContain('0.4 miles');
    expect(by('a', 'passport')).toContain('France');
    expect(by('b', 'border')).toContain('Belgium');
    expect(by('a', 'quickdraw')).toContain('11 s');
    expect(by('a', 'best')).toContain('Round 2');
    expect(by('a', 'greatminds')).toContain('Sam');
    expect(by('b', 'walkthisway')).toContain('18');
  });
});
