import { describe, expect, it } from 'vitest';
import { fovForZoom } from './calibration';
import {
  cameraSpace,
  dirToScreen,
  dirToVec,
  focalLength,
  screenToDir,
  vecToDir,
  worldToScreen,
  type View,
} from './projection';

const view = (o: Partial<View> = {}): View => ({
  heading: 0,
  pitch: 0,
  fov: 90,
  width: 1000,
  height: 600,
  ...o,
});

/** Small deterministic PRNG so the round-trip test is repeatable. */
function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const headingClose = (a: number, b: number, eps = 1e-9) => {
  const d = ((((a - b) % 360) + 540) % 360) - 180;
  expect(Math.abs(d)).toBeLessThan(eps);
};

describe('fovForZoom', () => {
  it('follows 180 / 2^zoom', () => {
    expect(fovForZoom(1)).toBeCloseTo(90);
    expect(fovForZoom(2)).toBeCloseTo(45);
    expect(fovForZoom(1.5)).toBeCloseTo(180 / 2 ** 1.5);
  });
  it('clamps to a usable range', () => {
    expect(fovForZoom(0)).toBe(170);
    expect(fovForZoom(20)).toBe(1);
  });
  it('applies the calibration scale', () => {
    expect(fovForZoom(1, 1.1)).toBeCloseTo(99);
  });
});

describe('dirToVec / vecToDir', () => {
  it('uses Street View conventions: heading clockwise from north, pitch up', () => {
    const n = dirToVec(0, 0);
    expect(n[0]).toBeCloseTo(0);
    expect(n[1]).toBeCloseTo(1);
    const e = dirToVec(90, 0);
    expect(e[0]).toBeCloseTo(1);
    expect(e[1]).toBeCloseTo(0);
    const up = dirToVec(123, 90);
    expect(up[2]).toBeCloseTo(1);
  });
  it('round-trips', () => {
    const d = vecToDir(dirToVec(250, -20));
    headingClose(d.heading, 250);
    expect(d.pitch).toBeCloseTo(-20);
  });
  it('returns heading in [0, 360)', () => {
    expect(vecToDir(dirToVec(-30, 0)).heading).toBeCloseTo(330);
  });
});

describe('screenToDir', () => {
  it('maps the screen centre to the view direction', () => {
    for (const v of [view(), view({ heading: 350, pitch: 60 }), view({ heading: 123, pitch: -60, fov: 30 })]) {
      const d = screenToDir(v, v.width / 2, v.height / 2);
      headingClose(d.heading, v.heading);
      expect(d.pitch).toBeCloseTo(v.pitch, 9);
    }
  });
  it('maps the right edge to heading + fov/2 when level', () => {
    const d = screenToDir(view(), 1000, 300);
    headingClose(d.heading, 45);
    expect(d.pitch).toBeCloseTo(0, 9);
  });
  it('maps the top centre to the vertical half-angle when level', () => {
    const d = screenToDir(view(), 500, 0);
    headingClose(d.heading, 0);
    expect(d.pitch).toBeCloseTo((Math.atan(300 / 500) * 180) / Math.PI, 9);
  });
  it('wraps heading across north', () => {
    const d = screenToDir(view({ heading: 350 }), 1000, 300);
    headingClose(d.heading, 35);
  });
});

describe('dirToScreen / worldToScreen', () => {
  it('round-trips with screenToDir for many views and points', () => {
    const r = rng(42);
    for (let i = 0; i < 200; i++) {
      const v = view({
        heading: r() * 360,
        pitch: r() * 160 - 80,
        fov: 10 + r() * 120,
        width: 300 + r() * 1700,
        height: 200 + r() * 1000,
      });
      const mx = r() * v.width;
      const my = r() * v.height;
      const d = screenToDir(v, mx, my);
      const p = dirToScreen(v, d.heading, d.pitch);
      expect(p).not.toBeNull();
      expect(p!.x).toBeCloseTo(mx, 6);
      expect(p!.y).toBeCloseTo(my, 6);
    }
  });
  it('returns null for directions behind the camera', () => {
    expect(dirToScreen(view({ heading: 10 }), 190, 0)).toBeNull();
    expect(worldToScreen(view(), [0, -5, 0])).toBeNull();
  });
  it('reports depth along the view axis', () => {
    const p = worldToScreen(view(), [0, 7, 0]);
    expect(p?.depth).toBeCloseTo(7);
    expect(p?.x).toBeCloseTo(500);
    expect(p?.y).toBeCloseTo(300);
  });
  it('puts points above the horizon higher on screen', () => {
    const p = worldToScreen(view(), [0, 10, 2]);
    expect(p!.y).toBeLessThan(300);
  });
  it('has a sensible camera basis', () => {
    const v = view({ heading: 90 });
    const c = cameraSpace(v, [0, -1, 0]); // south is to my right when facing east
    expect(c[0]).toBeCloseTo(1);
    expect(c[2]).toBeCloseTo(0);
    expect(focalLength(view())).toBeCloseTo(500);
  });
});
