import { focalLength, type ScreenPoint, type View } from '../geo/projection';
import { clamp } from '../util/dom';
import type { Place, Viewer } from '../ui/viewer';

const D2R = Math.PI / 180;
const TAU = 2 * Math.PI;
const EYE = 2.5;
const NEAR = 0.3;
const STEP = 12;
const ROAD_END = 192;
const CROSS_Z = 48;
const METRES_PER_DEGREE = 111195;
const MIN_FOV = 25;
const MAX_FOV = 105;
const ZOOM_STEP = 1.45;

type Point = readonly [x: number, y: number, z: number];
type Color = readonly [red: number, green: number, blue: number];

interface Node {
  x: number;
  z: number;
}

interface Camera extends Node {
  yaw: number;
  pitch: number;
  fov: number;
}

interface Building {
  kind: 'building';
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  height: number;
  floors: number;
  color: Color;
  shop: boolean;
  awning: Color;
  seed: number;
}

interface Tree extends Node {
  kind: 'tree';
  scale: number;
}

interface Lamp extends Node {
  kind: 'lamp';
}

interface Car extends Node {
  kind: 'car';
  axis: 'x' | 'z';
  color: Color;
}

interface Sign extends Node {
  kind: 'sign';
  style: 'direction' | 'warning';
  pole: number;
  height: number;
}

type StreetObject = Building | Tree | Lamp | Car | Sign;

const WALLS: [Color, ...Color[]] = [
  [226, 210, 184], [205, 170, 140], [186, 198, 182], [232, 224, 206],
  [172, 186, 204], [214, 172, 150], [200, 182, 158], [164, 180, 170],
  [228, 200, 148], [190, 168, 170], [208, 212, 216], [176, 150, 130],
];
const AWNINGS: [Color, ...Color[]] = [
  [200, 85, 61], [47, 111, 115], [217, 164, 65], [81, 96, 122], [122, 62, 96],
];
const CAR_COLORS: [Color, ...Color[]] = [
  [196, 62, 58], [240, 240, 236], [52, 84, 128], [40, 44, 50], [226, 178, 60], [120, 150, 140],
];
const FOG: Color = [214, 224, 232];
const GLASS: Color = [52, 66, 84];
const GLASS_SKY: Color = [146, 178, 204];
const DOOR: Color = [70, 58, 52];
const LEAF: Color = [74, 124, 78];
const LEAF_LIGHT: Color = [108, 156, 98];
const TRUNK: Color = [92, 72, 56];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const ease = (t: number): number => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
const heading = (yaw: number): number => ((yaw / D2R) % 360 + 360) % 360;

function yawDelta(from: number, to: number): number {
  const delta = (to - from) % TAU;
  if (delta > Math.PI) return delta - TAU;
  if (delta < -Math.PI) return delta + TAU;
  return delta;
}

function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createStreet() {
  const random = seededRandom(20261127);
  const objects: StreetObject[] = [];
  const pick = (colors: [Color, ...Color[]]) => colors[Math.floor(random() * colors.length)] ?? colors[0];
  const addBuilding = (x0: number, x1: number, z0: number, z1: number) => {
    const floors = 2 + Math.floor(random() * 4);
    objects.push({
      kind: 'building', x0, x1, z0, z1, height: 3.3 + (floors - 1) * 3.1 + 0.7,
      floors, color: pick(WALLS), shop: random() < 0.5, awning: pick(AWNINGS), seed: Math.floor(random() * 1e6),
    });
  };

  const southEdge = CROSS_Z - 6.3;
  const northEdge = CROSS_Z + 6.3;
  for (const side of [-1, 1]) {
    let z = -300;
    while (z < 300) {
      let width = 8 + random() * 9;
      if (z < northEdge && z + width > southEdge) {
        if (southEdge - z < 6) {
          z = northEdge;
          continue;
        }
        width = southEdge - z;
      }
      if (random() < 0.1) {
        z += 5;
        continue;
      }
      const depth = 10 + random() * 2;
      const x = side > 0 ? 6.3 : -6.3 - depth;
      // Keep the street-facing edge at exactly 6.3 m on either side.
      addBuilding(x, side > 0 ? 6.3 + depth : -6.3, z, z + width - 0.25);
      z += width;
    }
  }
  for (const north of [-1, 1]) {
    for (const east of [-1, 1]) {
      let x = 18.8;
      while (x < 300) {
        const width = 8 + random() * 9;
        if (random() < 0.1) {
          x += 5;
          continue;
        }
        const depth = 10 + random() * 2;
        const farX = x + width - 0.25;
        addBuilding(
          east > 0 ? x : -farX, east > 0 ? farX : -x,
          north > 0 ? northEdge : southEdge - depth, north > 0 ? northEdge + depth : southEdge,
        );
        x += width;
      }
    }
  }
  for (let z = -282; z <= 290; z += 24) {
    if (Math.abs(z - CROSS_Z) < 11) continue;
    for (const side of [-1, 1]) {
      objects.push({ kind: 'tree', x: side * 4.9, z: z + (random() * 5 - 2.5), scale: 0.85 + random() * 0.4 });
    }
  }
  for (let x = 30; x <= 280; x += 24) {
    for (const east of [-1, 1]) {
      for (const north of [-1, 1]) {
        objects.push({
          kind: 'tree', x: east * (x + random() * 5 - 2.5), z: CROSS_Z + north * 4.9, scale: 0.85 + random() * 0.4,
        });
      }
    }
  }
  for (let z = -276, i = 0; z <= 276; z += 36, i++) {
    if (Math.abs(z - CROSS_Z) < 8) continue;
    objects.push({ kind: 'lamp', x: (i % 2 ? 1 : -1) * 3.95, z });
  }

  const northCars: readonly (readonly [number, number])[] = [
    [2.55, 9], [-2.55, -8], [2.55, 30], [-2.55, 25], [2.55, -24],
    [-2.55, 68], [2.55, 86], [-2.55, -50], [2.55, -70], [-2.55, 110],
  ];
  const crossCars: readonly (readonly [number, number])[] = [
    [26, CROSS_Z + 2.55], [-34, CROSS_Z - 2.55], [58, CROSS_Z - 2.55],
  ];
  const cars: Car[] = northCars.map(([x, z], i) => ({
    kind: 'car', x, z, axis: 'z', color: CAR_COLORS[i % CAR_COLORS.length] ?? CAR_COLORS[0],
  }));
  crossCars.forEach(([x, z], i) => cars.push({
    kind: 'car', x, z, axis: 'x', color: CAR_COLORS[(i + 3) % CAR_COLORS.length] ?? CAR_COLORS[0],
  }));
  objects.push(...cars,
    { kind: 'sign', style: 'direction', x: 4.5, z: 18, pole: 3.05, height: 3.7 },
    { kind: 'sign', style: 'warning', x: -4.5, z: -14, pole: 2.1, height: 2.6 },
  );

  const clouds = Array.from({ length: 11 }, () => ({
    yaw: random() * TAU, elevation: (9 + random() * 30) * D2R, size: (3 + random() * 4) * D2R,
  }));
  return { objects, cars, clouds };
}

const street = createStreet();

function tint(color: Color, light: number, distance: number): string {
  const fog = Math.min(0.86, 1 - Math.exp(-distance / 250));
  const channel = (value: number, haze: number) => Math.floor(lerp(Math.min(255, value * light), haze, fog));
  return `rgb(${channel(color[0], FOG[0])},${channel(color[1], FOG[1])},${channel(color[2], FOG[2])})`;
}

function rectXZ(x0: number, x1: number, z0: number, z1: number, y = 0): Point[] {
  return [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]];
}

function carBounds(car: Car): [number, number, number, number] {
  const halfX = car.axis === 'z' ? 0.9 : 2.15;
  const halfZ = car.axis === 'z' ? 2.15 : 0.9;
  return [car.x - halfX, car.x + halfX, car.z - halfZ, car.z + halfZ];
}

const NORTH: Node = { x: 0, z: 1 };
const SOUTH: Node = { x: 0, z: -1 };
const EAST: Node = { x: 1, z: 0 };
const WEST: Node = { x: -1, z: 0 };
const ARROW_Y = 0.03;

function links(node: Node): Node[] {
  const next: Node[] = [];
  if (node.x === 0) {
    if (node.z < ROAD_END) next.push(NORTH);
    if (node.z > -ROAD_END) next.push(SOUTH);
  }
  if (node.z === CROSS_Z) {
    if (node.x < ROAD_END) next.push(EAST);
    if (node.x > -ROAD_END) next.push(WEST);
  }
  return next;
}

function nearestNode(x: number, z: number): Node {
  const snap = (value: number) => clamp(Math.round(value / STEP) * STEP, -ROAD_END, ROAD_END) || 0;
  const east = snap(x);
  const north = snap(z);
  return Math.hypot(x - east, z - CROSS_Z) < Math.hypot(x, z - north)
    ? { x: east, z: CROSS_Z }
    : { x: 0, z: north };
}

function clipNear(points: Point[]): Point[] {
  const clipped: Point[] = [];
  let from = points.at(-1);
  if (!from) return clipped;
  for (const to of points) {
    const fromInside = from[2] >= NEAR;
    const toInside = to[2] >= NEAR;
    if (fromInside !== toInside) {
      const t = (NEAR - from[2]) / (to[2] - from[2]);
      clipped.push([lerp(from[0], to[0], t), lerp(from[1], to[1], t), NEAR]);
    }
    if (toInside) clipped.push(to);
    from = to;
  }
  return clipped;
}

class StreetRenderer {
  private width = 0;
  private height = 0;
  private centerX = 0;
  private centerY = 0;
  focal = 1;
  private sinYaw = 0;
  private cosYaw = 1;
  private sinPitch = 0;
  private cosPitch = 1;

  constructor(private readonly ctx: CanvasRenderingContext2D, private readonly camera: Camera) {}

  prepare(view: View): void {
    this.width = view.width;
    this.height = view.height;
    this.centerX = view.width / 2;
    this.centerY = view.height / 2;
    this.focal = focalLength(view);
    this.sinYaw = Math.sin(this.camera.yaw);
    this.cosYaw = Math.cos(this.camera.yaw);
    this.sinPitch = Math.sin(this.camera.pitch);
    this.cosPitch = Math.cos(this.camera.pitch);
  }

  // Street axes are east/up/north. Camera axes match geo/projection's right/up/forward.
  private toCamera(x: number, y: number, z: number): Point {
    return this.rotate(x - this.camera.x, y - EYE, z - this.camera.z);
  }

  private rotate(east: number, up: number, north: number): Point {
    const right = east * this.cosYaw - north * this.sinYaw;
    const forward = east * this.sinYaw + north * this.cosYaw;
    return [right, up * this.cosPitch - forward * this.sinPitch, up * this.sinPitch + forward * this.cosPitch];
  }

  private toScreen([right, up, depth]: Point): ScreenPoint {
    return {
      x: this.centerX + this.focal * right / depth,
      y: this.centerY - this.focal * up / depth,
      depth,
    };
  }

  project(x: number, y: number, z: number, near = NEAR): ScreenPoint | null {
    const point = this.toCamera(x, y, z);
    return point[2] < near ? null : this.toScreen(point);
  }

  private projectDirection(yaw: number, elevation: number): ScreenPoint | null {
    const flat = Math.cos(elevation);
    const point = this.rotate(Math.sin(yaw) * flat, Math.sin(elevation), Math.cos(yaw) * flat);
    return point[2] < 0.001 ? null : this.toScreen(point);
  }

  private polygon(points: Point[]): boolean {
    let front = 0;
    const transformed = points.map(([x, y, z]) => {
      const point = this.toCamera(x, y, z);
      if (point[2] >= NEAR) front++;
      return point;
    });
    if (front === 0) return false;
    const visible = front === transformed.length ? transformed : clipNear(transformed);
    if (visible.length < 3) return false;

    const { ctx } = this;
    ctx.beginPath();
    let first = true;
    for (const point of visible) {
      const { x, y } = this.toScreen(point);
      if (first) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      first = false;
    }
    ctx.closePath();
    return true;
  }

  private fill(points: Point[], color: string): void {
    if (!this.polygon(points)) return;
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  private circle(x: number, y: number, radius: number): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
  }

  render(node: Node, arrows: Node[], hovered: Node | null): void {
    if (this.width <= 0 || this.height <= 0) return;
    const horizon = this.centerY + this.focal * Math.tan(this.camera.pitch);
    this.drawSky(horizon);
    this.drawGround(horizon);
    this.drawArrows(node, arrows, hovered);
    this.drawObjects();

    const { ctx, centerX, centerY, width, height } = this;
    const vignette = ctx.createRadialGradient(
      centerX, centerY, Math.min(width, height) * 0.45,
      centerX, centerY, Math.hypot(width, height) * 0.62,
    );
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,.2)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  private drawSky(horizon: number): void {
    const { ctx, focal, width, height } = this;
    const sky = ctx.createLinearGradient(0, horizon - focal * 1.25, 0, horizon);
    sky.addColorStop(0, '#2f7fd0');
    sky.addColorStop(0.55, '#7fb7e6');
    sky.addColorStop(1, '#e4eef4');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    const sun = this.projectDirection(128 * D2R, 34 * D2R);
    if (sun) {
      const { x, y } = sun;
      const radius = focal * 0.3;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, 'rgba(255,250,225,.95)');
      glow.addColorStop(0.12, 'rgba(255,246,210,.6)');
      glow.addColorStop(1, 'rgba(255,246,210,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    }

    ctx.fillStyle = 'rgba(255,255,255,.8)';
    for (const cloud of street.clouds) {
      const point = this.projectDirection(cloud.yaw, cloud.elevation);
      if (!point) continue;
      const { x, y } = point;
      const r = focal * Math.tan(cloud.size);
      if (x < -r * 4 || x > width + r * 4 || y < -r * 2 || y > height + r * 2) continue;
      for (const [dx, dy, rx, ry] of [[0, 0, 2, 0.55], [-0.7, -0.3, 0.95, 0.5], [0.6, -0.38, 1.1, 0.6]] as const) {
        ctx.beginPath();
        ctx.ellipse(x + r * dx, y + r * dy, r * rx, r * ry, 0, 0, TAU);
        ctx.fill();
      }
    }

    if (Math.abs(this.camera.pitch) < 0.9) {
      this.drawHills(horizon, '#b4c6d2', h =>
        Math.max(0.3, 1.7 + 1.1 * Math.sin(h * 3 + 0.5) + 0.7 * Math.sin(h * 7 + 2.1) + 0.35 * Math.sin(h * 13 + 4)));
      this.drawHills(horizon, '#a3b8ba', h =>
        Math.max(0.2, 0.9 + 0.6 * Math.sin(h * 5 + 1) + 0.4 * Math.sin(h * 11 + 3)));
    }
  }

  private drawHills(horizon: number, color: string, elevation: (yaw: number) => number): void {
    const { ctx } = this;
    ctx.beginPath();
    let lastX: number | undefined;
    for (let offset = -100; offset <= 100; offset += 2) {
      const yaw = this.camera.yaw + offset * D2R;
      const point = this.projectDirection(yaw, elevation(yaw) * D2R);
      if (!point) continue;
      if (lastX === undefined) ctx.moveTo(point.x, horizon + 2);
      ctx.lineTo(point.x, point.y);
      lastX = point.x;
    }
    if (lastX === undefined) return;
    ctx.lineTo(lastX, horizon + 2);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  private drawGround(horizon: number): void {
    const { ctx, width, height, camera } = this;
    if (horizon < height) {
      const ground = ctx.createLinearGradient(0, horizon, 0, horizon + height * 0.9);
      ground.addColorStop(0, '#c5cfc4');
      ground.addColorStop(1, '#8ea183');
      ctx.fillStyle = ground;
      const top = Math.max(0, horizon);
      ctx.fillRect(0, top, width, height - top);
    }
    for (const [halfWidth, color] of [[6, '#c6c2ba'], [3.72, '#a09c94'], [3.5, '#5c5f65']] as const) {
      this.fill(rectXZ(-halfWidth, halfWidth, -600, 600), color);
      this.fill(rectXZ(-600, 600, CROSS_Z - halfWidth, CROSS_Z + halfWidth), color);
    }

    const dash = '#e8e2c4';
    for (let z = Math.ceil((camera.z - 150) / 9) * 9; z < camera.z + 150; z += 9) {
      if (z > CROSS_Z - 9.5 && z < CROSS_Z + 6.5) continue;
      this.fill(rectXZ(-0.09, 0.09, z, z + 3), dash);
    }
    for (let x = Math.ceil((camera.x - 150) / 9) * 9; x < camera.x + 150; x += 9) {
      if (x > -9.5 && x < 6.5) continue;
      this.fill(rectXZ(x, x + 3, CROSS_Z - 0.09, CROSS_Z + 0.09), dash);
    }
    if (Math.hypot(camera.x, camera.z - CROSS_Z) < 150) {
      const zebra = '#ecece8';
      for (let i = -3; i <= 3; i++) {
        const a = i * 0.95 - 0.28;
        const b = i * 0.95 + 0.28;
        this.fill(rectXZ(a, b, CROSS_Z - 6.1, CROSS_Z - 4.1), zebra);
        this.fill(rectXZ(a, b, CROSS_Z + 4.1, CROSS_Z + 6.1), zebra);
        this.fill(rectXZ(-6.1, -4.1, CROSS_Z + a, CROSS_Z + b), zebra);
        this.fill(rectXZ(4.1, 6.1, CROSS_Z + a, CROSS_Z + b), zebra);
      }
    }
    for (const car of street.cars) {
      if (Math.hypot(car.x - camera.x, car.z - camera.z) > 140) continue;
      const [x0, x1, z0, z1] = carBounds(car);
      this.fill(rectXZ(x0 - 0.18, x1 + 0.18, z0 - 0.18, z1 + 0.18, 0.01), 'rgba(15,18,24,.3)');
    }
    if (horizon < height && horizon > -80) {
      const hazeHeight = this.focal * EYE / 38;
      const haze = ctx.createLinearGradient(0, horizon, 0, horizon + hazeHeight);
      haze.addColorStop(0, 'rgba(214,224,232,.92)');
      haze.addColorStop(1, 'rgba(214,224,232,0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, horizon - 1, width, hazeHeight + 2);
    }
  }

  private drawArrows(node: Node, arrows: Node[], hovered: Node | null): void {
    const { ctx } = this;
    const shape = [[7.8, 0], [6, 1.5], [5.1, 1.5], [6.9, 0], [5.1, -1.5], [6, -1.5]] as const;
    for (const arrow of arrows) {
      const points = shape.map(([along, across]): Point => [
        node.x + arrow.x * along - arrow.z * across, ARROW_Y, node.z + arrow.z * along + arrow.x * across,
      ]);
      if (!this.polygon(points)) continue;
      ctx.fillStyle = arrow === hovered ? '#fff' : 'rgba(255,255,255,.8)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,24,30,.55)';
      ctx.lineWidth = 1.2;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }

  private drawObjects(): void {
    const { camera } = this;
    const visible: { object: StreetObject; distance: number }[] = [];
    for (const object of street.objects) {
      const building = object.kind === 'building';
      const x = (building ? (object.x0 + object.x1) / 2 : object.x) - camera.x;
      const z = (building ? (object.z0 + object.z1) / 2 : object.z) - camera.z;
      if (x * this.sinYaw + z * this.cosYaw < -16) continue;
      const distance = building
        ? Math.hypot(
          Math.max(object.x0 - camera.x, 0, camera.x - object.x1),
          Math.max(object.z0 - camera.z, 0, camera.z - object.z1),
        )
        : Math.hypot(x, z);
      if (distance <= 420) visible.push({ object, distance });
    }
    visible.sort((a, b) => b.distance - a.distance);
    for (const { object, distance } of visible) {
      switch (object.kind) {
        case 'building': this.drawBuilding(object, distance); break;
        case 'car': this.drawCar(object, distance); break;
        case 'tree': this.drawTree(object, distance); break;
        case 'lamp': this.drawLamp(object, distance); break;
        case 'sign': this.drawSign(object, distance); break;
      }
    }
  }

  private drawBuilding(building: Building, distance: number): void {
    const { x0, x1, z0, z1 } = building;
    if (this.camera.x < x0) this.drawFacade(building, x0, z0, x0, z1, 0.8, distance);
    if (this.camera.x > x1) this.drawFacade(building, x1, z1, x1, z0, 1, distance);
    if (this.camera.z < z0) this.drawFacade(building, x1, z0, x0, z0, 0.93, distance);
    if (this.camera.z > z1) this.drawFacade(building, x0, z1, x1, z1, 0.72, distance);
  }

  private drawFacade(
    building: Building, ax: number, az: number, bx: number, bz: number, light: number, distance: number,
  ): void {
    const { ctx } = this;
    const { height, floors, color, shop, awning, seed } = building;
    if (!this.polygon([[ax, 0, az], [bx, 0, bz], [bx, height, bz], [ax, height, az]])) return;
    const wall = tint(color, light, distance);
    ctx.fillStyle = wall;
    ctx.fill();
    ctx.strokeStyle = wall;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    if (distance > 150) return;

    const length = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / length;
    const uz = (bz - az) / length;
    const panel = (u0: number, u1: number, y0: number, y1: number, fill: string) => this.fill([
      [ax + ux * u0, y0, az + uz * u0], [ax + ux * u1, y0, az + uz * u1],
      [ax + ux * u1, y1, az + uz * u1], [ax + ux * u0, y1, az + uz * u0],
    ], fill);
    panel(0, length, height - 0.4, height, tint(color, light * 0.82, distance));

    const glassLight = light * 0.85 + 0.15;
    const glass = tint(GLASS, glassLight, distance);
    if (distance > 80) {
      for (let floor = 1; floor < floors; floor++) {
        const base = 3.3 + (floor - 1) * 3.1;
        panel(0.9, length - 0.9, base + 0.85, base + 2.25, glass);
      }
      panel(0.9, length - 0.9, 0.6, 2.4, glass);
      return;
    }
    const columns = Math.max(1, Math.floor((length - 1) / 2.6));
    const margin = (length - columns * 2.6) / 2;
    const reflection = tint(GLASS_SKY, glassLight, distance);
    for (let floor = 1; floor < floors; floor++) {
      const base = 3.3 + (floor - 1) * 3.1;
      for (let column = 0; column < columns; column++) {
        const u = margin + column * 2.6 + 0.65;
        const hash = ((seed + floor * 7919 + column * 104729) >>> 0) % 10;
        panel(u, u + 1.3, base + 0.8, base + 2.3, hash < 3 ? reflection : glass);
      }
    }
    const door = tint(DOOR, light, distance);
    if (shop && length > 6) {
      panel(0.6, length - 0.6, 0.4, 2.5, tint(GLASS, glassLight * 0.9, distance));
      panel(0.3, length - 0.3, 2.6, 3.05, tint(awning, light, distance));
      panel(length / 2 - 0.55, length / 2 + 0.55, 0, 2.5, door);
    } else {
      for (let column = 0; column < columns; column++) {
        const u = margin + column * 2.6 + 0.65;
        if (column === Math.floor(columns / 2)) panel(u + 0.1, u + 1.2, 0, 2.3, door);
        else panel(u, u + 1.3, 1, 2.4, glass);
      }
    }
  }

  private box(
    x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: Color, distance: number,
  ): void {
    if (this.camera.x < x0) {
      this.fill([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], tint(color, 0.78, distance));
    }
    if (this.camera.x > x1) {
      this.fill([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], tint(color, 1, distance));
    }
    if (this.camera.z < z0) {
      this.fill([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], tint(color, 0.92, distance));
    }
    if (this.camera.z > z1) {
      this.fill([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], tint(color, 0.7, distance));
    }
    this.fill(rectXZ(x0, x1, z0, z1, y1), tint(color, 1.08, distance));
  }

  private drawCar(car: Car, distance: number): void {
    const [x0, x1, z0, z1] = carBounds(car);
    const insetX = car.axis === 'z' ? 0.14 : 0.95;
    const insetZ = car.axis === 'z' ? 0.95 : 0.14;
    this.box(x0, x1, 0.28, 0.98, z0, z1, car.color, distance);
    this.box(x0 + insetX, x1 - insetX, 0.98, 1.5, z0 + insetZ, z1 - insetZ, [46, 56, 70], distance);
    this.fill(rectXZ(x0 + insetX, x1 - insetX, z0 + insetZ, z1 - insetZ, 1.5), tint(car.color, 1.05, distance));
  }

  private drawTree(tree: Tree, distance: number): void {
    const { ctx, focal } = this;
    const { x, z, scale } = tree;
    const base = this.project(x, 0, z, 1.2);
    const top = this.project(x, 3.4 * scale, z, 1.2);
    const crown = this.project(x, 5 * scale, z, 1.2);
    if (!base || !top || !crown) return;

    ctx.strokeStyle = tint(TRUNK, 1, distance);
    ctx.lineWidth = Math.max(1, focal * 0.32 / base.depth);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    const r = focal * 2.3 * scale / crown.depth;
    if (crown.x < -r * 2 || crown.x > this.width + r * 2) return;
    ctx.fillStyle = tint(LEAF, 0.88, distance);
    this.circle(crown.x - 0.55 * r, crown.y + 0.32 * r, 0.72 * r);
    this.circle(crown.x + 0.55 * r, crown.y + 0.36 * r, 0.68 * r);
    ctx.fillStyle = tint(LEAF, 1, distance);
    this.circle(crown.x, crown.y, r);
    ctx.fillStyle = tint(LEAF_LIGHT, 1, distance);
    this.circle(crown.x - 0.22 * r, crown.y - 0.28 * r, 0.58 * r);
  }

  private drawLamp(lamp: Lamp, distance: number): void {
    const { ctx, focal } = this;
    const { x, z } = lamp;
    const base = this.project(x, 0, z, 1);
    const top = this.project(x, 6.2, z, 1);
    const arm = this.project(x + (x > 0 ? -1.3 : 1.3), 6.35, z, 1);
    if (!base || !top || !arm) return;
    ctx.strokeStyle = tint([70, 74, 80], 1, distance);
    ctx.lineWidth = Math.max(1, focal * 0.12 / base.depth);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.lineTo(arm.x, arm.y);
    ctx.stroke();
    const scale = focal / arm.depth;
    ctx.fillStyle = tint([238, 234, 214], 1, distance);
    this.circle(arm.x, arm.y + 0.1 * scale, Math.max(1, 0.17 * scale));
  }

  private drawSign(sign: Sign, distance: number): void {
    const { ctx, focal } = this;
    const base = this.project(sign.x, 0, sign.z, 1);
    const top = this.project(sign.x, sign.pole, sign.z, 1);
    const board = this.project(sign.x, sign.height, sign.z, 1);
    if (!base || !top || !board) return;
    ctx.strokeStyle = tint([108, 112, 118], 1, distance);
    ctx.lineWidth = Math.max(1, focal * 0.1 / base.depth);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    const scale = focal / board.depth;
    if (sign.style === 'direction') this.drawDirectionSign(board.x, board.y, scale, distance);
    else this.drawWarningSign(board.x, board.y, scale, distance);
  }

  private drawDirectionSign(x: number, y: number, scale: number, distance: number): void {
    const { ctx } = this;
    const w = 2.6 * scale;
    const h = 1.3 * scale;
    const white = tint([245, 247, 250], 1, distance);
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, 0.14 * scale);
    ctx.fillStyle = tint([30, 90, 168], 1, distance);
    ctx.fill();
    ctx.strokeStyle = white;
    ctx.lineWidth = Math.max(0.8, 0.07 * scale);
    ctx.stroke();
    if (w <= 30) return;

    ctx.fillStyle = white;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.4, y);
    ctx.lineTo(x - w * 0.27, y - h * 0.26);
    ctx.lineTo(x - w * 0.27, y - h * 0.09);
    ctx.lineTo(x - w * 0.12, y - h * 0.09);
    ctx.lineTo(x - w * 0.12, y + h * 0.09);
    ctx.lineTo(x - w * 0.27, y + h * 0.09);
    ctx.lineTo(x - w * 0.27, y + h * 0.26);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(x - w * 0.02, y - h * 0.24, w * 0.4, h * 0.15);
    ctx.fillRect(x - w * 0.02, y + h * 0.06, w * 0.27, h * 0.15);
  }

  private drawWarningSign(x: number, y: number, scale: number, distance: number): void {
    const { ctx } = this;
    const s = 0.62 * scale;
    const ink = tint([30, 30, 34], 1, distance);
    ctx.beginPath();
    ctx.moveTo(x, y - s);
    ctx.lineTo(x + s, y);
    ctx.lineTo(x, y + s);
    ctx.lineTo(x - s, y);
    ctx.closePath();
    ctx.fillStyle = tint([242, 194, 48], 1, distance);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(0.8, 0.06 * scale);
    ctx.stroke();
    if (s <= 9) return;

    ctx.fillStyle = ink;
    ctx.fillRect(x - s * 0.07, y - s * 0.5, s * 0.14, s * 0.6);
    this.circle(x, y + s * 0.36, s * 0.09);
  }
}

interface Walk {
  from: Node;
  corner: Node;
  to: Node;
  firstLeg: number;
  distance: number;
  elapsed: number;
}

interface PointerSpot {
  x: number;
  y: number;
}

interface Drag extends PointerSpot {
  id: number;
  moved: number;
}

function overHud(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.hud') !== null;
}

export class LobbyScene implements Viewer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly renderer: StreetRenderer;
  private readonly observer: ResizeObserver;
  private readonly listeners = new AbortController();
  private readonly addedTabIndex: boolean;
  private readonly moved = new Set<() => void>();

  private readonly camera: Camera = { x: 0, z: 0, yaw: 0, pitch: -0.03, fov: 90 };
  private node: Node = { x: 0, z: 0 };
  private arrived: Node = this.node;
  private walk: Walk | null = null;
  private look: Pick<Camera, 'yaw' | 'pitch'> | null = null;
  private fovTarget = this.camera.fov;

  private width = 0;
  private height = 0;
  private dpr = 0;
  private dirty = true;
  private frameId: number | null = null;
  private lastFrame = 0;
  private drag: Drag | null = null;
  private pointer: PointerSpot | null = null;

  constructor(readonly el: HTMLElement) {
    this.canvas = el.ownerDocument.createElement('canvas');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('The lobby street requires a 2D canvas.');
    this.ctx = ctx;
    this.renderer = new StreetRenderer(ctx, this.camera);
    this.canvas.setAttribute('aria-hidden', 'true');
    Object.assign(this.canvas.style, {
      position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block',
      cursor: 'grab', touchAction: 'none', userSelect: 'none',
    });
    el.append(this.canvas);

    this.addedTabIndex = !el.hasAttribute('tabindex') && el.tabIndex < 0;
    if (this.addedTabIndex) el.tabIndex = 0;

    const options = { signal: this.listeners.signal };
    el.addEventListener('pointerdown', this.pointerDown, options);
    el.addEventListener('pointermove', this.pointerMove, options);
    el.addEventListener('pointerup', this.pointerUp, options);
    el.addEventListener('pointercancel', this.pointerCancel, options);
    el.addEventListener('lostpointercapture', this.pointerCancel, options);
    el.addEventListener('pointerleave', this.pointerLeave, options);
    el.addEventListener('wheel', this.wheel, { ...options, passive: false });
    el.addEventListener('keydown', this.keyDown, options);

    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(el);
    this.resize();
  }

  view(): View {
    return {
      heading: heading(this.camera.yaw),
      pitch: this.camera.pitch / D2R,
      fov: this.camera.fov,
      width: this.width,
      height: this.height,
    };
  }

  place(): Place {
    return {
      pano: `lobby:${this.node.x}:${this.node.z}`,
      latLng: { lat: this.camera.z / METRES_PER_DEGREE, lng: this.camera.x / METRES_PER_DEGREE },
    };
  }

  zoom(): number {
    return Math.log2(180 / this.camera.fov);
  }

  setPov(heading: number, pitch: number): void {
    if (!Number.isFinite(heading) || !Number.isFinite(pitch)) return;
    this.look = { yaw: (heading % 360) * D2R, pitch: clamp(pitch * D2R, -1.1, 1.1) };
  }

  zoomBy(delta: number): void {
    this.setFov(this.fovTarget / ZOOM_STEP ** delta);
  }

  goTo(place: Place): void {
    const x = place.latLng.lng * METRES_PER_DEGREE;
    const z = place.latLng.lat * METRES_PER_DEGREE;
    if (Number.isFinite(x) && Number.isFinite(z)) this.walkTo(nearestNode(x, z));
  }

  onMoved(cb: () => void): void {
    if (!this.listeners.signal.aborted) this.moved.add(cb);
  }

  start(): void {
    if (this.frameId !== null || this.listeners.signal.aborted) return;
    this.lastFrame = performance.now();
    this.frameId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    if (this.frameId === null) return;
    cancelAnimationFrame(this.frameId);
    this.frameId = null;
  }

  destroy(): void {
    this.stop();
    this.observer.disconnect();
    this.listeners.abort();
    if (this.drag && this.el.hasPointerCapture(this.drag.id)) this.el.releasePointerCapture(this.drag.id);
    this.drag = null;
    this.moved.clear();
    if (this.addedTabIndex && this.el.getAttribute('tabindex') === '0') this.el.removeAttribute('tabindex');
    this.canvas.remove();
  }

  private readonly resize = (): void => {
    const { width, height } = this.el.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (width === this.width && height === this.height && dpr === this.dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    if (width > 0 && height > 0) {
      this.ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    }
    this.dirty = true;
    this.draw();
  };

  private readonly frame = (now: number): void => {
    const dt = clamp((now - this.lastFrame) / 1000, 0, 0.05);
    this.lastFrame = now;
    this.frameId = requestAnimationFrame(this.frame);

    let arrived = false;
    if (this.walk) {
      this.dirty = true;
      arrived = this.advanceWalk(dt);
    }
    if (this.look) {
      this.dirty = true;
      const yaw = yawDelta(this.camera.yaw, this.look.yaw);
      const pitch = this.look.pitch - this.camera.pitch;
      if (Math.abs(yaw) < 0.002 && Math.abs(pitch) < 0.002) {
        this.camera.yaw = this.look.yaw;
        this.camera.pitch = this.look.pitch;
        this.look = null;
      } else {
        const amount = 1 - Math.exp(-dt * 7);
        this.camera.yaw += yaw * amount;
        this.camera.pitch += pitch * amount;
      }
    }
    if (this.camera.fov !== this.fovTarget) {
      this.dirty = true;
      this.camera.fov = Math.abs(this.camera.fov - this.fovTarget) < 0.01
        ? this.fovTarget
        : lerp(this.camera.fov, this.fovTarget, 1 - Math.exp(-dt * 9));
    }
    if (this.dpr !== Math.min(2, window.devicePixelRatio || 1)) this.resize();
    if (this.dirty) this.draw();
    if (arrived) {
      for (const callback of this.moved) callback();
    }
  };

  private draw(): void {
    this.dirty = false;
    this.renderer.prepare(this.view());
    const arrows = this.walk ? [] : links(this.node);
    const hovered = this.drag || !this.pointer ? null : this.hitArrow(this.pointer, arrows);
    this.canvas.style.cursor = this.drag ? 'grabbing' : hovered ? 'pointer' : 'grab';
    this.renderer.render(this.node, arrows, hovered);
  }

  private walkTo(to: Node): void {
    if (to.x === this.node.x && to.z === this.node.z) return;
    const from = { x: this.camera.x, z: this.camera.z };
    // Both roads meet at the intersection, so a cross-street move takes two straight legs.
    const corner = from.x === to.x || from.z === to.z ? to : { x: 0, z: CROSS_Z };
    const firstLeg = Math.hypot(from.x - corner.x, from.z - corner.z);
    const distance = firstLeg + Math.hypot(corner.x - to.x, corner.z - to.z);
    this.node = to;
    this.walk = distance > 0 ? { from, corner, to, firstLeg, distance, elapsed: 0 } : null;
    this.dirty = true;
  }

  private advanceWalk(dt: number): boolean {
    const walk = this.walk;
    if (!walk) return false;
    walk.elapsed += dt;
    const duration = 0.42 * Math.max(1, Math.sqrt(walk.distance / STEP));
    const t = Math.min(1, walk.elapsed / duration);
    if (t === 1) {
      this.camera.x = walk.to.x;
      this.camera.z = walk.to.z;
      this.walk = null;
      const changed = this.arrived.x !== walk.to.x || this.arrived.z !== walk.to.z;
      this.arrived = walk.to;
      return changed;
    }

    const travelled = ease(t) * walk.distance;
    const firstLeg = travelled < walk.firstLeg || walk.firstLeg === walk.distance;
    const from = firstLeg ? walk.from : walk.corner;
    const to = firstLeg ? walk.corner : walk.to;
    const progress = firstLeg ? travelled / walk.firstLeg : (travelled - walk.firstLeg) / (walk.distance - walk.firstLeg);
    this.camera.x = lerp(from.x, to.x, progress);
    this.camera.z = lerp(from.z, to.z, progress);
    return false;
  }

  private step(direction: Node | null): void {
    if (this.walk || !direction) return;
    this.walkTo({ x: this.node.x + direction.x * STEP, z: this.node.z + direction.z * STEP });
  }

  private hitArrow(pointer: PointerSpot, arrows: Node[]): Node | null {
    if (this.width <= 0 || this.height <= 0) return null;
    let closest: Node | null = null;
    let best = Infinity;
    for (const arrow of arrows) {
      const p = this.renderer.project(this.node.x + arrow.x * 6.5, ARROW_Y, this.node.z + arrow.z * 6.5, 0.6);
      if (!p) continue;
      const radius = clamp(this.renderer.focal * 1.9 / p.depth, 20, 70);
      const distance = Math.hypot(pointer.x - p.x, pointer.y - p.y);
      if (distance < radius && distance < best) {
        closest = arrow;
        best = distance;
      }
    }
    return closest;
  }

  private local(event: PointerEvent): PointerSpot {
    const { left, top } = this.el.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.drag || overHud(event.target)) return;
    this.el.focus({ preventScroll: true });
    this.el.setPointerCapture(event.pointerId);
    this.drag = { ...this.local(event), id: event.pointerId, moved: 0 };
    this.look = null;
    this.dirty = true;
  };

  private readonly pointerMove = (event: PointerEvent): void => {
    if (overHud(event.target)) {
      this.pointerLeave();
      return;
    }
    const { x, y } = this.local(event);
    if (this.drag) {
      if (this.drag.id !== event.pointerId) return;
      const dx = x - this.drag.x;
      const dy = y - this.drag.y;
      this.drag.x = x;
      this.drag.y = y;
      this.drag.moved += Math.abs(dx) + Math.abs(dy);
      const focal = focalLength(this.view());
      if (focal > 0) {
        this.camera.yaw = (this.camera.yaw - dx / focal) % TAU;
        this.camera.pitch = clamp(this.camera.pitch + dy / focal, -1.2, 1.2);
      }
    }
    this.pointer = event.pointerType === 'touch' ? null : { x, y };
    this.dirty = true;
  };

  private readonly pointerUp = (event: PointerEvent): void => {
    if (this.drag?.id !== event.pointerId) return;
    const position = this.local(event);
    const moved = this.drag.moved + Math.abs(position.x - this.drag.x) + Math.abs(position.y - this.drag.y);
    this.drag = null;
    // Captured pointer events target the scene, even when released over a panel.
    const target = this.el.ownerDocument.elementFromPoint(event.clientX, event.clientY);
    const overScene = this.el.contains(target) && !overHud(target) && !overHud(event.target);
    this.pointer = overScene && event.pointerType !== 'touch' ? position : null;
    if (overScene && moved < 5 && !this.walk) {
      this.renderer.prepare(this.view());
      this.step(this.hitArrow(position, links(this.node)));
    }
    this.dirty = true;
  };

  private readonly pointerCancel = (event: PointerEvent): void => {
    if (this.drag?.id !== event.pointerId) return;
    this.drag = null;
    this.pointerLeave();
  };

  private readonly pointerLeave = (): void => {
    this.pointer = null;
    this.dirty = true;
  };

  private setFov(fov: number): void {
    if (!Number.isNaN(fov)) this.fovTarget = clamp(fov, MIN_FOV, MAX_FOV);
  }

  private readonly wheel = (event: WheelEvent): void => {
    if (!(event.ctrlKey || event.metaKey) || overHud(event.target)) return;
    event.preventDefault();
    this.setFov(this.fovTarget * Math.exp(event.deltaY * 0.01));
  };

  private readonly keyDown = (event: KeyboardEvent): void => {
    const focused = this.el.ownerDocument.activeElement;
    if (focused?.matches('input, textarea, select') || (focused instanceof HTMLElement && focused.isContentEditable)) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;

    const key = event.key.toLowerCase();
    switch (key) {
      case 'arrowleft':
      case 'arrowright': {
        const yaw = this.look?.yaw ?? this.camera.yaw;
        const turn = (key === 'arrowleft' ? -20 : 20) * D2R;
        this.look = { yaw: (yaw + turn) % TAU, pitch: this.camera.pitch };
        break;
      }
      case 'arrowup':
      case 'arrowdown':
      case 'w':
      case 's': {
        const sign = key === 'arrowup' || key === 'w' ? 1 : -1;
        const east = Math.sin(this.camera.yaw) * sign;
        const north = Math.cos(this.camera.yaw) * sign;
        let best = 0.4;
        let direction: Node | null = null;
        for (const arrow of links(this.node)) {
          const alignment = arrow.x * east + arrow.z * north;
          if (alignment > best) {
            best = alignment;
            direction = arrow;
          }
        }
        this.step(direction);
        break;
      }
      case '+':
      case '=':
        this.zoomBy(1);
        break;
      case '-':
        this.zoomBy(-1);
        break;
      default:
        return;
    }
    event.preventDefault();
  };
}
