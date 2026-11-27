import { describe, expect, it } from 'vitest';
import { cursorSize, directionTo, layoutCursor, smoothAim, smoothLatLng, type Observer } from './cursor-model';
import { dirToScreen, screenToDir, type View } from './projection';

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

describe('near-plane edge cases', () => {
  it('clips a ring that straddles the camera plane instead of dropping it', () => {
    const wide: Observer = { ...me, view: { ...view, heading: 90, fov: 170 } };
    // 2.6 m east and 0.4 m north: part of the ring is behind the camera plane.
    const subject = { latLng: { lat: here.lat + 0.4 / 111_195, lng: here.lng + 2.6 / (111_195 * Math.cos((here.lat * Math.PI) / 180)) }, pano: 'P9', aim: null };
    const l = layoutCursor(wide, subject);
    expect(l.ring).not.toBeNull();
    expect(l.ring!.length).toBeGreaterThanOrEqual(3);
    for (const p of l.ring!) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });
  it('shows a same-pano cursor aimed at the very edge of a wide view', () => {
    const v: View = { heading: 0, pitch: 0, fov: 170, width: 400, height: 800 };
    const aim = screenToDir(v, 390, 790);
    const l = layoutCursor({ view: v, latLng: here, pano: 'P0' }, { latLng: here, pano: 'P0', aim });
    expect(l.cursor).not.toBeNull();
    expect(l.cursor!.x).toBeCloseTo(390, 4);
    expect(l.cursor!.y).toBeCloseTo(790, 4);
  });
});

describe('smoothing', () => {
  it('keeps longitude in range across the antimeridian', () => {
    let p = { lat: 0, lng: 179.9 };
    for (let i = 0; i < 50; i++) {
      p = smoothLatLng(p, { lat: 0, lng: -179.9 }, 1 / 30);
      expect(p.lng).toBeGreaterThanOrEqual(-180);
      expect(p.lng).toBeLessThanOrEqual(180);
    }
    expect(p.lng).toBeCloseTo(-179.9, 3);
  });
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

describe('directionTo', () => {
  it('looks where a same-pano player points', () => {
    const d = directionTo(me, { latLng: here, pano: 'P0', aim: { heading: 123, pitch: 7 } });
    expect(d.heading).toBeCloseTo(123);
    expect(d.pitch).toBeCloseTo(7);
  });
  it('looks at a distant cursor, which then lands at screen centre', () => {
    const other = { latLng: north(30), pano: 'P9', aim: { heading: 90, pitch: 0 } };
    const d = directionTo(me, other);
    const l = layoutCursor({ ...me, view: { ...view, ...d } }, other);
    expect(l.cursor!.x).toBeCloseTo(500, 6);
    expect(l.cursor!.y).toBeCloseTo(300, 6);
  });
  it('looks down at where they stand when they are not pointing', () => {
    const d = directionTo(me, { latLng: north(30), pano: 'P9', aim: null });
    expect(d.heading).toBeCloseTo(0);
    expect(d.pitch).toBeLessThan(0);
  });
});

describe('edge indicators', () => {
  const M = 28; // EDGE_MARGIN
  it('has none while the cursor is on screen', () => {
    const l = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 10, pitch: 0 } });
    expect(l.edge).toBeNull();
  });
  it('points right for a cursor behind me to the right, and left for behind-left', () => {
    const r = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 120, pitch: 0 } }).edge!;
    expect(r.x).toBeCloseTo(1000 - M, 6);
    expect(Math.abs(r.angle)).toBeLessThan(Math.PI / 4);
    const l = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 240, pitch: 0 } }).edge!;
    expect(l.x).toBeCloseTo(M, 6);
    expect(r.pointing).toBe(true);
  });
  it('points sideways, not down, at a cursor directly behind me', () => {
    for (const pitch of [0, -20, -60]) {
      const v: Observer = { ...me, view: { ...view, pitch } };
      const e = layoutCursor(v, { latLng: here, pano: 'P0', aim: { heading: 180, pitch: 0 } }).edge!;
      expect(Math.abs(Math.cos(e.angle))).toBeGreaterThan(0.7);
    }
  });
  it('keeps edge arrows clear of a top inset (the round clock)', () => {
    const e = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 0, pitch: 80 } }, { top: 110 }).edge!;
    expect(e.y).toBeCloseTo(110, 6);
  });
  it('points up at a cursor high overhead', () => {
    const e = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 0, pitch: 80 } }).edge!;
    expect(e.y).toBeCloseTo(M, 6);
    expect(e.x).toBeCloseTo(500, 3);
  });
  it('points at someone off to the side in front, along the line to their cursor', () => {
    const e = layoutCursor(me, { latLng: here, pano: 'P0', aim: { heading: 60, pitch: 10 } }).edge!;
    const p = dirToScreen(view, 60, 10)!;
    expect(e.x).toBeCloseTo(1000 - M, 6);
    // Same direction from the centre as the true (off-screen) position.
    expect(Math.atan2(e.y - 300, e.x - 500)).toBeCloseTo(Math.atan2(p.y - 300, p.x - 500), 6);
  });
  it('shows where a distant player stands when they are not pointing', () => {
    const e = layoutCursor(me, { latLng: north(-40), pano: 'P9', aim: null }).edge!;
    expect(e).not.toBeNull();
    expect(e.pointing).toBe(false);
  });
  it('shows nothing for someone beside me who is not pointing', () => {
    expect(layoutCursor(me, { latLng: here, pano: 'P0', aim: null }).edge).toBeNull();
  });
});
