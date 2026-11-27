import { describe, expect, it } from 'vitest';
import { MAX_NAME } from '../game/protocol';
import { randomName } from './names';

describe('randomName', () => {
  it('makes two-word names that fit the name limit', () => {
    for (let i = 0; i < 200; i++) {
      const n = randomName();
      expect(n).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
      expect(n.length).toBeLessThanOrEqual(MAX_NAME);
    }
  });
  it('varies', () => {
    expect(new Set(Array.from({ length: 50 }, () => randomName())).size).toBeGreaterThan(10);
  });
});
