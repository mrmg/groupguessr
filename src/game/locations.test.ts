import { describe, expect, it } from 'vitest';
import { haversineKm } from '../geo/geo';
import { jitter, looksLikeRoad, roadHeading } from './locations';
import seeds from '../data/seeds.json';

function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('jitter', () => {
  it('stays within the radius and spreads out', () => {
    const r = rng(7);
    const c = { lat: 60, lng: 179.99 };
    let far = 0;
    for (let i = 0; i < 500; i++) {
      const p = jitter(c, 20, r);
      const d = haversineKm(c, p);
      expect(d).toBeLessThanOrEqual(20.05);
      expect(p.lng).toBeGreaterThanOrEqual(-180);
      expect(p.lng).toBeLessThanOrEqual(180);
      if (d > 10) far++;
    }
    expect(far).toBeGreaterThan(250); // uniform over the disc: ~75% beyond half the radius
  });
});

describe('looksLikeRoad', () => {
  it('wants at least two links, one with a road name', () => {
    expect(looksLikeRoad([{ heading: 0, description: 'High St' }, { heading: 180, description: 'High St' }])).toBe(true);
    expect(looksLikeRoad([{ heading: 0, description: '' }, { heading: 180, description: 'A31' }])).toBe(true);
    expect(looksLikeRoad([{ heading: 0, description: '' }, { heading: 180, description: '' }])).toBe(false);
    expect(looksLikeRoad([{ heading: 0, description: 'High St' }])).toBe(false);
    expect(looksLikeRoad([])).toBe(false);
    expect(looksLikeRoad(null)).toBe(false);
  });
});

describe('roadHeading', () => {
  it('faces along the first link with a heading', () => {
    expect(roadHeading([{ heading: null, description: '' }, { heading: 42, description: 'x' }], () => 0)).toBe(42);
    expect(roadHeading([], () => 0.5)).toBe(180);
  });
});

describe('seed list', () => {
  it('is a sensible list of points', () => {
    expect(seeds.length).toBeGreaterThanOrEqual(100);
    const countries = new Set(seeds.map((s) => s.country));
    expect(countries.size).toBeGreaterThanOrEqual(30);
    for (const s of seeds) {
      expect(s.lat).toBeGreaterThanOrEqual(-60);
      expect(s.lat).toBeLessThanOrEqual(75);
      expect(s.lng).toBeGreaterThanOrEqual(-180);
      expect(s.lng).toBeLessThanOrEqual(180);
      expect(s.country).toMatch(/^[A-Z]{2}$/);
    }
  });
});
