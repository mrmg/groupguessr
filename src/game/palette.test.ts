import { describe, expect, it } from 'vitest';
import { PALETTE, pickColour } from './palette';

describe('pickColour', () => {
  it('picks the first free colour', () => {
    expect(pickColour([])).toBe(PALETTE[0]);
    expect(pickColour([PALETTE[0]!.fill, PALETTE[2]!.fill])).toBe(PALETTE[1]);
  });
  it('cycles when everything is taken', () => {
    const all = PALETTE.map((c) => c.fill);
    expect(PALETTE).toContain(pickColour(all));
  });
  it('has ten distinct colours', () => {
    expect(new Set(PALETTE.map((c) => c.fill)).size).toBe(10);
  });
});
