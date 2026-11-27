import { describe, expect, it } from 'vitest';
import { angleDiffDeg, haversineKm, normHeading, toLocalMetres } from './geo';

describe('toLocalMetres', () => {
  it('maps 0.001° of latitude to about 111 m north', () => {
    const p = toLocalMetres({ lat: 0, lng: 0 }, { lat: 0.001, lng: 0 });
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(111.19, 1);
  });
  it('shrinks longitude by cos(latitude)', () => {
    const p = toLocalMetres({ lat: 60, lng: 10 }, { lat: 60, lng: 10.001 });
    expect(p.x).toBeCloseTo(55.6, 1);
    expect(p.y).toBeCloseTo(0, 6);
  });
  it('handles the antimeridian', () => {
    const p = toLocalMetres({ lat: 0, lng: 179.9999 }, { lat: 0, lng: -179.9999 });
    expect(p.x).toBeCloseTo(22.24, 1);
  });
});

describe('haversineKm', () => {
  it('measures London to Paris', () => {
    const km = haversineKm({ lat: 51.5074, lng: -0.1278 }, { lat: 48.8566, lng: 2.3522 });
    expect(km).toBeGreaterThan(342.5);
    expect(km).toBeLessThan(344.5);
  });
  it('is zero for the same point', () => {
    expect(haversineKm({ lat: 10, lng: 20 }, { lat: 10, lng: 20 })).toBe(0);
  });
});

describe('angles', () => {
  it('takes the short way round', () => {
    expect(angleDiffDeg(350, 10)).toBeCloseTo(20);
    expect(angleDiffDeg(10, 350)).toBeCloseTo(-20);
    expect(angleDiffDeg(0, 180)).toBeCloseTo(180);
  });
  it('normalises headings', () => {
    expect(normHeading(-30)).toBeCloseTo(330);
    expect(normHeading(720)).toBe(0);
  });
});
