/**
 * The 3D cursor model from mock/cursor-mock.html, applied to Street View.
 *
 * A player's cursor is the point CURSOR_REACH metres from where they stand,
 * at eye height, in the direction they are pointing. We project that point
 * from our own camera, so a colleague on our panorama appears exactly where
 * they point, and a colleague down the street appears smaller and further off.
 */
import { angleDiffDeg, normHeading, toLocalMetres, type LatLng } from './geo';
import { cameraSpace, dirToVec, focalLength, vecToDir, type Direction, type Vec3, type View } from './projection';

export const EYE = 2.5;
export const CURSOR_REACH = 10;
/** Below this ground distance we treat two players as standing together. */
export const NEAR_SAME_PANO_M = 2.5;
export const RING_RADIUS = 0.85;
export const RING_POINTS = 18;
const CURSOR_NEAR = 0.5;
const RING_NEAR = 0.3;
const LINE_NEAR = 0.3;
/** How far in from the screen edge off-screen indicators sit, in px. */
export const EDGE_MARGIN = 28;

export interface Aim {
  heading: number;
  pitch: number;
}

export interface Observer {
  view: View;
  latLng: LatLng;
  pano: string;
}

export interface Subject {
  latLng: LatLng;
  pano: string;
  aim: Aim | null;
}

export interface CursorLayout {
  /** Ground distance between us in metres; 0 when on the same panorama. */
  standDistance: number;
  cursor: { x: number; y: number; size: number; distance: number } | null;
  ring: { x: number; y: number }[] | null;
  line: [number, number, number, number] | null;
  /**
   * Where to put an off-screen indicator (on the screen edge, towards their cursor),
   * or null when the cursor is on screen. `angle` is the screen direction in radians
   * (0 = right, π/2 = down). `pointing` is false when it shows where they stand instead.
   */
  edge: { x: number; y: number; angle: number; pointing: boolean } | null;
}

/** Space to keep clear at each screen edge for indicators (e.g. under the round clock). */
export interface EdgeInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/** The point on the screen edge (inset) in the direction of a camera-space target. */
export function edgePoint(view: View, target: Vec3, insets: EdgeInsets = {}): { x: number; y: number; angle: number } {
  const fl = focalLength(view);
  let dx: number;
  let dy: number;
  if (target[2] > 1e-3) {
    // In front but off screen: head for its projected position.
    const p = project(view, fl, target);
    dx = p.x - view.width / 2;
    dy = p.y - view.height / 2;
  } else {
    // Behind: which way to turn, as relative yaw and pitch (radians). Mostly sideways,
    // because turning round is what you need; dead behind means "turn right".
    const yaw = Math.atan2(target[0], target[2]);
    const pitch = Math.atan2(target[1], Math.hypot(target[0], target[2]));
    dx = Math.abs(yaw) > Math.PI - 1e-3 ? Math.PI : yaw;
    dy = -pitch;
  }
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 1e-9) {
    dx = 1;
    dy = 0;
  }
  const top = insets.top ?? EDGE_MARGIN;
  const bottom = insets.bottom ?? EDGE_MARGIN;
  const left = insets.left ?? EDGE_MARGIN;
  const right = insets.right ?? EDGE_MARGIN;
  // Rays leave from the centre of the usable area.
  const cx = (left + view.width - right) / 2;
  const cy = (top + view.height - bottom) / 2;
  const hw = Math.max(1, (view.width - left - right) / 2);
  const hh = Math.max(1, (view.height - top - bottom) / 2);
  const t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  return { x: cx + dx * t, y: cy + dy * t, angle: Math.atan2(dy, dx) };
}

/** Spec: 62 * (10/d)^0.7, clamped 12..84 px; grows a little when zoomed in, as in the mock. */
export function cursorSize(distance: number, focal: number, focalRef: number): number {
  const s = Math.min(1, CURSOR_REACH / Math.max(distance, 1e-6));
  const size = 62 * s ** 0.7 * (focal / focalRef) ** 0.3;
  return Math.min(84, Math.max(12, size));
}

function project(view: View, fl: number, c: Vec3) {
  return { x: view.width / 2 + (fl * c[0]) / c[2], y: view.height / 2 - (fl * c[1]) / c[2] };
}

export function layoutCursor(me: Observer, other: Subject, insets: EdgeInsets = {}): CursorLayout {
  const { view } = me;
  const fl = focalLength(view);
  const off = other.pano === me.pano ? { x: 0, y: 0 } : toLocalMetres(me.latLng, other.latLng);
  const standDistance = Math.hypot(off.x, off.y);
  const apart = standDistance > NEAR_SAME_PANO_M;

  // Everything below is relative to my camera at (0, 0, EYE).
  let cursor: CursorLayout['cursor'] = null;
  let cursorCam: Vec3 | null = null;
  if (other.aim) {
    const d = dirToVec(other.aim.heading, other.aim.pitch);
    const rel: Vec3 = [off.x + d[0] * CURSOR_REACH, off.y + d[1] * CURSOR_REACH, d[2] * CURSOR_REACH];
    cursorCam = cameraSpace(view, rel);
    // On the same spot the cursor is exactly their pointing direction, so any point in front will do.
    if (cursorCam[2] >= (apart ? CURSOR_NEAR : 1e-6)) {
      const p = project(view, fl, cursorCam);
      const distance = Math.hypot(rel[0], rel[1], rel[2]);
      cursor = { x: p.x, y: p.y, distance, size: cursorSize(distance, fl, view.width / 2) };
    }
  }

  let ring: CursorLayout['ring'] = null;
  if (apart) {
    const cam: Vec3[] = [];
    for (let i = 0; i < RING_POINTS; i++) {
      const a = (i / RING_POINTS) * Math.PI * 2;
      cam.push(cameraSpace(view, [off.x + Math.cos(a) * RING_RADIUS, off.y + Math.sin(a) * RING_RADIUS, 0.04 - EYE]));
    }
    const clipped = clipPolygon(cam, RING_NEAR);
    ring = clipped.length >= 3 ? clipped.map((c) => project(view, fl, c)) : null;
  }

  let line: CursorLayout['line'] = null;
  if (apart && cursorCam) {
    let a = cameraSpace(view, [off.x, off.y, 0.1 - EYE]);
    let b = cursorCam;
    if (a[2] >= LINE_NEAR || b[2] >= LINE_NEAR) {
      if (a[2] < LINE_NEAR) a = clip(a, b);
      else if (b[2] < LINE_NEAR) b = clip(b, a);
      const pa = project(view, fl, a);
      const pb = project(view, fl, b);
      line = [pa.x, pa.y, pb.x, pb.y];
    }
  }

  let edge: CursorLayout['edge'] = null;
  const onScreen = cursor && cursor.x >= 0 && cursor.x <= view.width && cursor.y >= 0 && cursor.y <= view.height;
  if (!onScreen && view.width > 0 && view.height > 0) {
    if (cursorCam) edge = { ...edgePoint(view, cursorCam, insets), pointing: true };
    else if (apart) {
      const stand = cameraSpace(view, [off.x, off.y, 0]);
      const p = stand[2] > 1e-3 ? project(view, fl, stand) : null;
      const standVisible = p && p.x >= 0 && p.x <= view.width && p.y >= 0 && p.y <= view.height;
      if (!standVisible) edge = { ...edgePoint(view, stand, insets), pointing: false };
    }
  }

  return { standDistance, cursor, ring, line, edge };
}

/** The direction I need to look in to see `other`'s cursor (or where they stand, if not pointing). */
export function directionTo(me: { latLng: LatLng; pano: string }, other: Subject): Direction {
  const off = other.pano === me.pano ? { x: 0, y: 0 } : toLocalMetres(me.latLng, other.latLng);
  if (!other.aim) return vecToDir([off.x, off.y, -EYE]);
  const d = dirToVec(other.aim.heading, other.aim.pitch);
  return vecToDir([off.x + d[0] * CURSOR_REACH, off.y + d[1] * CURSOR_REACH, d[2] * CURSOR_REACH]);
}

/** Move `behind` toward `front` until it sits on the near plane. */
function clip(behind: Vec3, front: Vec3, near = LINE_NEAR): Vec3 {
  const t = (near - behind[2]) / (front[2] - behind[2]);
  return [behind[0] + (front[0] - behind[0]) * t, behind[1] + (front[1] - behind[1]) * t, near];
}

/** Sutherland–Hodgman clip of a camera-space polygon against the plane z = near. */
function clipPolygon(pts: Vec3[], near: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const aIn = a[2] >= near;
    const bIn = b[2] >= near;
    if (aIn) out.push(a);
    if (aIn !== bIn) out.push(aIn ? clip(b, a, near) : clip(a, b, near));
  }
  return out;
}

const factor = (dt: number, rate: number) => 1 - Math.exp(-Math.max(0, dt) * rate);

export function smoothAim(cur: Aim, target: Aim, dt: number, rate = 12): Aim {
  const k = factor(dt, rate);
  return {
    heading: normHeading(cur.heading + angleDiffDeg(cur.heading, target.heading) * k),
    pitch: cur.pitch + (target.pitch - cur.pitch) * k,
  };
}

export function smoothLatLng(cur: LatLng, target: LatLng, dt: number, rate = 8): LatLng {
  const k = factor(dt, rate);
  let lng = cur.lng + angleDiffDeg(cur.lng, target.lng) * k;
  if (lng > 180) lng -= 360;
  else if (lng < -180) lng += 360;
  return { lat: cur.lat + (target.lat - cur.lat) * k, lng };
}
