/**
 * Pure perspective maths for the Street View camera.
 *
 * World frame: x = east, y = north, z = up (metres or unit directions).
 * Heading: degrees clockwise from north. Pitch: degrees above the horizon.
 * Screen: pixels from the top-left of the panorama element.
 */

export interface View {
  heading: number;
  pitch: number;
  /** Horizontal field of view in degrees. */
  fov: number;
  width: number;
  height: number;
}

export type Vec3 = readonly [number, number, number];

export interface Direction {
  heading: number;
  pitch: number;
}

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function dirToVec(heading: number, pitch: number): Vec3 {
  const h = heading * D2R;
  const p = pitch * D2R;
  const cp = Math.cos(p);
  return [Math.sin(h) * cp, Math.cos(h) * cp, Math.sin(p)];
}

export function vecToDir(v: Vec3): Direction {
  const [x, y, z] = v;
  const horiz = Math.hypot(x, y);
  let heading = Math.atan2(x, y) * R2D;
  if (heading < 0) heading += 360;
  if (heading >= 360) heading -= 360;
  return { heading, pitch: Math.atan2(z, horiz) * R2D };
}

export function focalLength(view: View): number {
  return view.width / 2 / Math.tan((view.fov * D2R) / 2);
}

interface Basis {
  r: Vec3;
  u: Vec3;
  f: Vec3;
}

function basis(view: View): Basis {
  const h = view.heading * D2R;
  const p = view.pitch * D2R;
  const sh = Math.sin(h);
  const ch = Math.cos(h);
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  return {
    r: [ch, -sh, 0],
    u: [-sh * sp, -ch * sp, cp],
    f: [sh * cp, ch * cp, sp],
  };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Camera-space coordinates of a world offset: [right, up, forward]. */
export function cameraSpace(view: View, d: Vec3): Vec3 {
  const b = basis(view);
  return [dot(d, b.r), dot(d, b.u), dot(d, b.f)];
}

/** Direction of the ray through screen pixel (mx, my). */
export function screenToDir(view: View, mx: number, my: number): Direction {
  const { r, u, f } = basis(view);
  const fl = focalLength(view);
  const a = mx - view.width / 2;
  const b = view.height / 2 - my;
  const v: Vec3 = [
    r[0] * a + u[0] * b + f[0] * fl,
    r[1] * a + u[1] * b + f[1] * fl,
    r[2] * a + u[2] * b + f[2] * fl,
  ];
  return vecToDir(v);
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** Distance along the view axis (same units as the input). */
  depth: number;
}

/**
 * Project a world offset (relative to the camera) onto the screen.
 * Returns null when the point is behind, or too close to, the camera plane.
 */
export function worldToScreen(view: View, d: Vec3, near = 0.05): ScreenPoint | null {
  const [cx, cy, cz] = cameraSpace(view, d);
  if (cz < near) return null;
  const fl = focalLength(view);
  return { x: view.width / 2 + (fl * cx) / cz, y: view.height / 2 - (fl * cy) / cz, depth: cz };
}

/** Project a direction (a point at infinity) onto the screen. */
export function dirToScreen(view: View, heading: number, pitch: number): { x: number; y: number } | null {
  const p = worldToScreen(view, dirToVec(heading, pitch), 1e-6);
  return p && { x: p.x, y: p.y };
}
