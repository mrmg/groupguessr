import { describe, expect, it } from 'vitest';
import { cursorSize, layoutCursor, smoothAim, smoothLatLng, type Observer } from './cursor-model';
import { dirToScreen, type View } from './projection';

const view: View = { heading: 0, pitch: 0, fov: 90, width: 1000, height: 600 };
const here = { lat: 51.5, lng: -0.12 };
const me: Observer = { view, latLng: here, pano: 'P0' };
/** A point `m` metres north of `here`. */
const north = (m: number) => ({ lat: here.lat + m / 111_195, lng: here.lng });

describe('cursorSize', () => {
  it('is 62 px at 10 m with a 90° view', () => {
    expect(cursorSize(10, 500, 500)).toBeCloseTo(62);
  });
  it('shrinks with distance and clamps', () => {
    expect(cursorSize(46, 500, 500)).toBeCloseTo(62 * (10 / 46) ** 0.7, 6);
    expect(cursorSize(100_000, 500, 500)).toBe(12);
    expect(cursorSize(10, 500 * 40, 500)).toBe(84);
  });
  it('never exceeds the 10 m size when closer than 10 m (before zoom)', () => {
    expect(cursorSize(3, 500, 500)).toBeCloseTo(62);
  });
});

describe('layoutCursor', () => {
  it('puts a same-pano cursor exactly on their aim direction', () => {
    const l = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 0, pitch: 0 } });
    expect(l.standDistance).toBe(0);
    expect(l.cursor!.x).toBeCloseTo(500);
    expect(l.cursor!.y).toBeCloseTo(300);
    expect(l.cursor!.size).toBeCloseTo(62);
    expect(l.ring).toBeNull();
    expect(l.line).toBeNull();
  });

  it('matches dirToScreen for any aim when on the same pano', () => {
    const aim = { heading: 20, pitch: 8 };
    const l = layoutCursor(me, { latLng: here, pano: 'P0', aim });
    const p = dirToScreen(view, aim.heading, aim.pitch)!;
    expect(l.cursor!.x).toBeCloseTo(p.x, 6);
    expect(l.cursor!.y).toBeCloseTo(p.y, 6);
  });

  it('treats the same pano id as zero distance even if lat/lng differ slightly', () => {
    const l = layoutCursor(me, { latLng: north(1), pano: 'P0', aim: { heading: 0, pitch: 0 } });
    expect(l.standDistance).toBe(0);
  });

  it('draws a distant player smaller, with a ring and a line', () => {
    const l = layoutCursor(me, { latLng: north(36), pano: 'P9', aim: { heading: 0, pitch: 0 } });
    expect(l.standDistance).toBeCloseTo(36, 0);
    expect(l.cursor!.x).toBeCloseTo(500, 3);
    expect(l.cursor!.y).toBeCloseTo(300, 3);
    expect(l.cursor!.distance).toBeCloseTo(46, 0);
    expect(l.cursor!.size).toBeLessThan(62);
    expect(l.cursor!.size).toBeGreaterThanOrEqual(12);
    expect(l.ring).not.toBeNull();
    expect(l.ring!.length).toBe(18);
    // ring is on the ground: below the horizon
    for (const p of l.ring!) expect(p.y).toBeGreaterThan(300);
    expect(l.line).not.toBeNull();
  });

  it('hides a cursor that is behind me', () => {
    const l = layoutCursor(me, { latLng: north(-30), pano: 'P9', aim: { heading: 180, pitch: 0 } });
    expect(l.cursor).toBeNull();
    expect(l.ring).toBeNull();
  });

  it('hides the cursor but keeps the ring when aim is null', () => {
    const l = layoutCursor(me, { latLng: north(36), pano: 'P9', aim: null });
    expect(l.cursor).toBeNull();
    expect(l.line).toBeNull();
    expect(l.ring).not.toBeNull();
  });

  it('clips the line at the camera plane when the player is behind me but aims ahead', () => {
    const l = layoutCursor(me, { latLng: north(-5), pano: 'P9', aim: { heading: 0, pitch: 0 } });
    expect(l.cursor).not.toBeNull();
    expect(l.line).not.toBeNull();
    for (const v of l.line!) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('smoothing', () => {
  it('turns the short way across north', () => {
    const a = smoothAim({ heading: 350, pitch: 0 }, { heading: 10, pitch: 10 }, 0.05);
    expect(a.heading > 350 || a.heading < 10).toBe(true);
    expect(a.pitch).toBeGreaterThan(0);
    expect(a.pitch).toBeLessThan(10);
  });
  it('converges', () => {
    let a = { heading: 0, pitch: 0 };
    for (let i = 0; i < 200; i++) a = smoothAim(a, { heading: 90, pitch: -20 }, 1 / 60);
    expect(a.heading).toBeCloseTo(90, 3);
    expect(a.pitch).toBeCloseTo(-20, 3);
  });
  it('moves lat/lng toward the target', () => {
    const p = smoothLatLng({ lat: 0, lng: 0 }, { lat: 1, lng: 1 }, 0.05);
    expect(p.lat).toBeGreaterThan(0);
    expect(p.lat).toBeLessThan(1);
  });
});
