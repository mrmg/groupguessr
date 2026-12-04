/**
 * Dev-only UI state preview harness (never bundled into dist/).
 * Open `/groupguessr/mock/ui-preview.html?state=<name>` while running `npm run dev`
 * to render any GroupGuessr screen or interactive state without a live Google Maps key.
 */
import '../src/styles.css';
import { SoundEngine } from '../src/audio/sounds';
import { GameClient } from '../src/game/client';
import type { ChatLine, FinalInfo, FromHost, PlayerState, RevealInfo, RosterEntry, Settings } from '../src/game/protocol';
import type { Topology } from '../src/geo/countries';
import type { LatLng } from '../src/geo/geo';
import { LobbyScene } from '../src/lobby/street-scene';
import { App } from '../src/ui/app';
import { showLanding, showStatus } from '../src/ui/landing';

// ---------- Natural Earth country polygons for the mock WorldMap ----------

type Ring = [number, number][];
let worldPolygons: Ring[][] = [];

async function loadWorldPolygons(): Promise<void> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/countries-50m.json`);
  const topo = (await res.json()) as Topology;
  const t = topo.transform;
  const arcs: Ring[] = topo.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]): [number, number] => {
      if (!t) return [dx, dy];
      x += dx;
      y += dy;
      return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]];
    });
  });
  const ringFrom = (indexes: number[]): Ring => {
    const out: Ring = [];
    for (const i of indexes) {
      const arc = i >= 0 ? arcs[i]! : [...arcs[~i]!].reverse();
      out.push(...(out.length ? arc.slice(1) : arc));
    }
    return out;
  };
  const polys: Ring[][] = [];
  for (const g of topo.objects.countries.geometries) {
    if (!g.type || !g.arcs) continue;
    const raw = g.type === 'Polygon' ? [g.arcs as number[][]] : (g.arcs as number[][][]);
    for (const p of raw) polys.push(p.map(ringFrom));
  }
  worldPolygons = polys;
}

// ---------- Mercator projection helpers matching Google Maps ----------

const MAX_LAT = 85.05112878;
const clampLat = (lat: number) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));

function projectWorld(lat: number, lng: number): { x: number; y: number } {
  const sin = Math.sin((clampLat(lat) * Math.PI) / 180);
  const x = (lng + 180) / 360;
  const y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
  return { x, y };
}

function unprojectWorld(x: number, y: number): LatLng {
  const lng = x * 360 - 180;
  const n = Math.PI - 2 * Math.PI * y;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

// ---------- Lightweight Google Maps API shim ----------

interface MockIconSeq {
  icon?: {
    strokeColor?: string;
    strokeOpacity?: number;
    strokeWeight?: number;
  };
  repeat?: string;
}

interface MockPolyline {
  path: LatLng[];
  strokeColor: string;
  strokeOpacity: number;
  strokeWeight: number;
  icons?: MockIconSeq[] | null;
  zIndex: number;
  map: MockMap | null;
  setMap(m: MockMap | null): void;
}

class MockLatLngBounds {
  minLat = Infinity;
  maxLat = -Infinity;
  minLng = Infinity;
  maxLng = -Infinity;
  extend(p: LatLng) {
    this.minLat = Math.min(this.minLat, p.lat);
    this.maxLat = Math.max(this.maxLat, p.lat);
    this.minLng = Math.min(this.minLng, p.lng);
    this.maxLng = Math.max(this.maxLng, p.lng);
  }
}

class MockMap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private floatPane: HTMLDivElement;
  private center: LatLng;
  private zoom: number;
  private overlays = new Set<MockOverlayView>();
  private polylines = new Set<MockPolyline>();
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor(
    private container: HTMLElement,
    opts: { center?: LatLng; zoom?: number },
  ) {
    this.center = opts.center ?? { lat: 20, lng: 0 };
    this.zoom = opts.zoom ?? 1;
    container.style.overflow = 'hidden';

    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    this.floatPane = document.createElement('div');
    this.floatPane.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    container.append(this.canvas, this.floatPane);
    this.ctx = this.canvas.getContext('2d')!;

    new ResizeObserver(() => this.redraw()).observe(container);
    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const ll = this.pixelToLatLng(e.clientX - rect.left, e.clientY - rect.top);
      this.emit('click', { latLng: { lat: () => ll.lat, lng: () => ll.lng } });
    });
    this.redraw();
  }

  addListener(event: string, cb: (...args: unknown[]) => void) {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(cb);
    return { remove: () => set.delete(cb) };
  }

  private emit(event: string, ...args: unknown[]) {
    for (const cb of this.listeners.get(event) ?? []) cb(...args);
  }

  setCenter(ll: LatLng) {
    this.center = { ...ll };
    this.redraw();
  }

  setZoom(z: number) {
    this.zoom = z;
    this.redraw();
  }

  fitBounds(bounds: MockLatLngBounds, padding: number | { top?: number; right?: number; bottom?: number; left?: number } = 60) {
    const pad =
      typeof padding === 'number'
        ? { top: padding, right: padding, bottom: padding, left: padding }
        : { top: padding.top ?? 60, right: padding.right ?? 60, bottom: padding.bottom ?? 60, left: padding.left ?? 60 };
    const w = Math.max(200, this.container.clientWidth || 800);
    const h = Math.max(150, this.container.clientHeight || 600);
    const availW = Math.max(60, w - pad.left - pad.right);
    const availH = Math.max(60, h - pad.top - pad.bottom);

    const p1 = projectWorld(bounds.maxLat, bounds.minLng);
    const p2 = projectWorld(bounds.minLat, bounds.maxLng);
    const dx = Math.max(0.002, Math.abs(p2.x - p1.x));
    const dy = Math.max(0.002, Math.abs(p2.y - p1.y));
    const scaleX = availW / (dx * 256);
    const scaleY = availH / (dy * 256);
    const z = Math.max(1.2, Math.min(7, Math.log2(Math.min(scaleX, scaleY))));
    this.zoom = z;

    const cx = (p1.x + p2.x) / 2;
    const cy = (p1.y + p2.y) / 2;
    const worldSize = 256 * 2 ** z;
    const offsetX = (pad.right - pad.left) / (2 * worldSize);
    const offsetY = (pad.bottom - pad.top) / (2 * worldSize);
    this.center = unprojectWorld(cx + offsetX, cy + offsetY);
    this.redraw();
  }

  addOverlay(o: MockOverlayView) {
    this.overlays.add(o);
    o._attach(this, this.floatPane);
    this.redraw();
  }

  removeOverlay(o: MockOverlayView) {
    this.overlays.delete(o);
    o.onRemove();
  }

  addPolyline(p: MockPolyline) {
    this.polylines.add(p);
    this.redraw();
  }

  removePolyline(p: MockPolyline) {
    this.polylines.delete(p);
    this.redraw();
  }

  latLngToPixel(ll: LatLng): { x: number; y: number } {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const worldSize = 256 * 2 ** this.zoom;
    const c = projectWorld(this.center.lat, this.center.lng);
    const p = projectWorld(ll.lat, ll.lng);
    let dx = p.x - c.x;
    if (dx > 0.5) dx -= 1;
    if (dx < -0.5) dx += 1;
    return { x: w / 2 + dx * worldSize, y: h / 2 + (p.y - c.y) * worldSize };
  }

  private pixelToLatLng(px: number, py: number): LatLng {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const worldSize = 256 * 2 ** this.zoom;
    const c = projectWorld(this.center.lat, this.center.lng);
    return unprojectWorld(c.x + (px - w / 2) / worldSize, c.y + (py - h / 2) / worldSize);
  }

  redraw() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#a3ccff';
    ctx.fillRect(0, 0, w, h);

    const worldSize = 256 * 2 ** this.zoom;
    const c = projectWorld(this.center.lat, this.center.lng);
    const toPx = (lat: number, lng: number, wrapOffset = 0) => {
      const p = projectWorld(lat, lng);
      return {
        x: w / 2 + (p.x - c.x + wrapOffset) * worldSize,
        y: h / 2 + (p.y - c.y) * worldSize,
      };
    };

    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    for (const lat of [-60, -30, 0, 30, 60]) {
      const y = toPx(lat, 0).y;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    ctx.fillStyle = '#ecefe8';
    ctx.strokeStyle = '#c5cec2';
    ctx.lineWidth = Math.max(0.75, Math.min(1.5, this.zoom * 0.35));
    for (const wrap of [-1, 0, 1]) {
      for (const poly of worldPolygons) {
        ctx.beginPath();
        for (const ring of poly) {
          let prevLng: number | null = null;
          let started = false;
          for (const [lng, lat] of ring) {
            if (prevLng !== null && Math.abs(lng - prevLng) > 180) started = false;
            const pt = toPx(lat, lng, wrap);
            if (!started) {
              ctx.moveTo(pt.x, pt.y);
              started = true;
            } else {
              ctx.lineTo(pt.x, pt.y);
            }
            prevLng = lng;
          }
          ctx.closePath();
        }
        ctx.fill('evenodd');
        ctx.stroke();
      }
    }

    const labels: [string, number, number][] = [
      ['EUROPE', 50, 13],
      ['ASIA', 44, 92],
      ['AFRICA', 8, 20],
      ['NORTH AMERICA', 44, -100],
      ['SOUTH AMERICA', -16, -60],
      ['AUSTRALIA', -25, 134],
      ['JAPAN', 36.2, 138.2],
      ['FRANCE', 46.8, 2.2],
      ['UK', 54.0, -2.5],
      ['GERMANY', 51.2, 10.4],
      ['ITALY', 42.8, 12.6],
      ['SPAIN', 40.3, -3.7],
    ];
    ctx.fillStyle = '#6b7785';
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const [text, lat, lng] of labels) {
      if (this.zoom < 2.2 && text.length < 8 && text !== 'ASIA' && text !== 'EUROPE') continue;
      if (this.zoom >= 3.2 && ['EUROPE', 'ASIA', 'AFRICA', 'NORTH AMERICA', 'SOUTH AMERICA'].includes(text)) continue;
      const pt = this.latLngToPixel({ lat, lng });
      if (pt.x > 20 && pt.x < w - 20 && pt.y > 14 && pt.y < h - 14) {
        ctx.fillText(text, pt.x, pt.y);
      }
    }

    const sortedLines = [...this.polylines].sort((a, b) => a.zIndex - b.zIndex);
    for (const line of sortedLines) {
      if (line.path.length < 2) continue;
      const a = this.latLngToPixel(line.path[0]!);
      const b = this.latLngToPixel(line.path[1]!);
      const icon = line.icons?.[0]?.icon;
      ctx.save();
      ctx.lineCap = 'round';
      if (icon) {
        ctx.strokeStyle = icon.strokeColor ?? line.strokeColor;
        ctx.globalAlpha = icon.strokeOpacity ?? 0.7;
        ctx.lineWidth = icon.strokeWeight ?? 2;
        ctx.setLineDash([6, 6]);
      } else {
        ctx.strokeStyle = line.strokeColor;
        ctx.globalAlpha = line.strokeOpacity;
        ctx.lineWidth = line.strokeWeight;
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    for (const o of this.overlays) o.draw();
  }
}

class MockOverlayView {
  private map: MockMap | null = null;
  private pane: HTMLElement | null = null;

  setMap(map: MockMap | null) {
    if (this.map && this.map !== map) this.map.removeOverlay(this);
    this.map = map;
    if (map) map.addOverlay(this);
  }
  _attach(map: MockMap, pane: HTMLElement) {
    this.map = map;
    this.pane = pane;
    this.onAdd();
  }
  getPanes() {
    return this.pane ? { floatPane: this.pane } : null;
  }
  getProjection() {
    if (!this.map) return null;
    const map = this.map;
    return { fromLatLngToDivPixel: (ll: LatLng) => map.latLngToPixel(ll) };
  }
  onAdd() {}
  onRemove() {}
  draw() {}
}

class MockStreetViewPanorama {
  private scene: LobbyScene;
  private panoId = 'mock-round-pano';
  private latLng: LatLng = { lat: 35.6812, lng: 139.7671 };
  private zoomLevel = 1;

  constructor(el: HTMLElement) {
    this.scene = new LobbyScene(el);
    this.scene.start();
    this.scene.setPov(14, -4);
  }

  setPano(id: string) {
    this.panoId = id;
  }
  setPov(pov: { heading: number; pitch: number }) {
    this.scene.setPov(pov.heading, pov.pitch);
  }
  setZoom(z: number) {
    this.zoomLevel = z;
  }
  getPov() {
    const v = this.scene.view();
    return { heading: v.heading, pitch: v.pitch };
  }
  getZoom() {
    return this.zoomLevel;
  }
  getPano() {
    return this.panoId;
  }
  getPosition() {
    return { lat: () => this.latLng.lat, lng: () => this.latLng.lng };
  }
  getStatus() {
    return 'OK';
  }
  addListener() {
    return { remove() {} };
  }
  setLocation(ll: LatLng) {
    this.latLng = ll;
  }
}

function installGoogleMapsShim() {
  (window as unknown as Record<string, unknown>).google = {
    maps: {
      Map: MockMap,
      OverlayView: MockOverlayView,
      LatLngBounds: MockLatLngBounds,
      Polyline: class {
        path: LatLng[];
        strokeColor: string;
        strokeOpacity: number;
        strokeWeight: number;
        icons: MockIconSeq[] | null;
        zIndex: number;
        map: MockMap | null;
        constructor(opts: {
          map?: MockMap | null;
          path: LatLng[];
          strokeColor?: string;
          strokeOpacity?: number;
          strokeWeight?: number;
          icons?: MockIconSeq[] | null;
          zIndex?: number;
        }) {
          this.path = opts.path;
          this.strokeColor = opts.strokeColor ?? '#000';
          this.strokeOpacity = opts.strokeOpacity ?? 0.85;
          this.strokeWeight = opts.strokeWeight ?? 2.5;
          this.icons = opts.icons ?? null;
          this.zIndex = opts.zIndex ?? 0;
          this.map = opts.map ?? null;
          if (this.map) this.map.addPolyline(this);
        }
        setMap(m: MockMap | null) {
          if (this.map) this.map.removePolyline(this);
          this.map = m;
          if (m) m.addPolyline(this);
        }
      },
      StreetViewPanorama: MockStreetViewPanorama,
      event: {
        trigger(target: unknown, evt: string) {
          if (evt === 'resize' && target instanceof MockMap) {
            requestAnimationFrame(() => target.redraw());
          }
        },
      },
    },
  };
}

// ---------- Sample data with rich achievement earn details ----------

const ROSTER: RosterEntry[] = [
  {
    id: 'p1',
    name: 'Priya',
    color: '#0b7fe0',
    ink: '#fff',
    connected: true,
    host: true,
    badges: [
      { id: 'passport', n: 2, detail: 'Pinned Japan — the right country' },
      { id: 'best', n: 1, detail: 'Closest guess of Round 2 at 40 miles away' },
    ],
  },
  {
    id: 'p2',
    name: 'Sam',
    color: '#e5484d',
    ink: '#fff',
    connected: true,
    host: false,
    badges: [{ id: 'quickdraw', n: 1, detail: 'Locked in after just 11 s' }],
  },
  {
    id: 'p3',
    name: 'Hannah',
    color: '#d97706',
    ink: '#fff',
    connected: true,
    host: false,
    badges: [{ id: 'local', n: 1, detail: 'Pinned 31 miles from the spot' }],
  },
  {
    id: 'p4',
    name: 'Marcus',
    color: '#7c3aed',
    ink: '#fff',
    connected: true,
    host: false,
    badges: [{ id: 'greatminds', n: 1, detail: 'Pinned 18 miles from Hannah' }],
  },
];

const CHAT_COMPETITIVE: ChatLine[] = [
  { id: 'p2', name: 'Sam', color: '#e5484d', text: 'Look at the bollards on the left!', at: 1 },
  { id: 'p3', name: 'Hannah', color: '#d97706', text: 'Definitely driving on the left, feels like Japan?', at: 2 },
  { id: 'p4', name: 'Marcus', color: '#7c3aed', text: 'Wait those vending machines look super Kyoto', at: 3 },
  { id: 'p1', name: 'Priya', color: '#0b7fe0', text: 'Haha nice catch, locking mine in!', at: 4 },
];

const CHAT_TEAM: ChatLine[] = [
  { id: 'p2', name: 'Sam', color: '#e5484d', text: 'See that yellow highway shield? A7 near Lyon!', at: 1 },
  { id: 'p3', name: 'Hannah', color: '#d97706', text: 'Hovering near Lyon on the map, does south side look right?', at: 2 },
  { id: 'p4', name: 'Marcus', color: '#7c3aed', text: 'Yeah! Let’s cluster around there for a tight midpoint', at: 3 },
];

const LOBBY_CHAT: ChatLine[] = [
  { id: 'p2', name: 'Sam', color: '#e5484d', text: 'Morning everyone! Ready for 5 rounds?', at: 1 },
  { id: 'p3', name: 'Hannah', color: '#d97706', text: 'Just grabbing coffee, good to go!', at: 2 },
  { id: 'p4', name: 'Marcus', color: '#7c3aed', text: 'Let’s do 2 mins per round 👍', at: 3 },
];

const M_PER_DEG = 111_195;

const LOBBY_STATES: Record<string, PlayerState> = {
  p2: { pano: 'lobby:0:12', latLng: { lat: 12 / M_PER_DEG, lng: 0 }, aim: { heading: 12, pitch: 2 }, mode: 'street', mapCursor: null },
  p3: { pano: 'lobby:0:24', latLng: { lat: 24 / M_PER_DEG, lng: 0 }, aim: { heading: 350, pitch: -4 }, mode: 'street', mapCursor: null },
  p4: { pano: 'lobby:0:36', latLng: { lat: 36 / M_PER_DEG, lng: 0 }, aim: { heading: 25, pitch: 6 }, mode: 'street', mapCursor: null },
};

const ROUND_ANSWER_JAPAN: LatLng = { lat: 35.0116, lng: 135.7681 };
const ROUND_ANSWER_FRANCE: LatLng = { lat: 45.764, lng: 4.8357 };

function gameStates(base: LatLng, team: boolean): Record<string, PlayerState> {
  return {
    p2: { pano: 'round-pano-1', latLng: base, aim: { heading: 356, pitch: 1 }, mode: 'street', mapCursor: null },
    p3: {
      pano: 'round-pano-2',
      latLng: { lat: base.lat + 16 / M_PER_DEG, lng: base.lng + 6 / M_PER_DEG },
      aim: { heading: 6, pitch: 5 },
      mode: 'map',
      mapCursor: team ? { lat: 44.85, lng: 3.1 } : null,
    },
    p4: {
      pano: 'round-pano-3',
      latLng: { lat: base.lat - 12 / M_PER_DEG, lng: base.lng - 14 / M_PER_DEG },
      aim: { heading: 118, pitch: 0 },
      mode: team ? 'map' : 'street',
      mapCursor: team ? { lat: 46.9, lng: 6.45 } : null,
    },
  };
}

const REVEAL_POINTS: RevealInfo = {
  index: 2,
  total: 5,
  answerCountry: 'Japan',
  score: {
    answer: ROUND_ANSWER_JAPAN,
    team: null,
    results: [
      { id: 'p1', pin: { lat: 35.18, lng: 136.45 }, km: 64.9, miles: 40.3, points: 4840 },
      { id: 'p3', pin: { lat: 35.68, lng: 139.76 }, km: 369, miles: 229, points: 4158 },
      { id: 'p2', pin: { lat: 34.39, lng: 132.45 }, km: 309, miles: 192, points: 4284 },
      { id: 'p4', pin: { lat: 37.56, lng: 126.98 }, km: 842, miles: 523, points: 3282 },
    ],
  },
  earned: [
    { player: 'p1', id: 'local', detail: 'Pinned 40 miles from the spot' },
    { player: 'p1', id: 'best', detail: 'Closest guess of Round 2 at 40 miles away' },
    { player: 'p1', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p2', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p3', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p2', id: 'quickdraw', detail: 'Locked in after just 11 s' },
  ],
};

const REVEAL_TEAM: RevealInfo = {
  index: 5,
  total: 5,
  answerCountry: 'France',
  score: {
    answer: ROUND_ANSWER_FRANCE,
    team: { midpoint: { lat: 46.15, lng: 4.45 }, km: 52.3, miles: 32.5, points: 4871 },
    results: [
      { id: 'p1', pin: { lat: 45.95, lng: 5.85 }, km: 81.2, miles: 50.5, points: 4801 },
      { id: 'p3', pin: { lat: 44.85, lng: 3.35 }, km: 153.8, miles: 95.6, points: 4630 },
      { id: 'p2', pin: { lat: 47.25, lng: 5.05 }, km: 166.1, miles: 103, points: 4602 },
      { id: 'p4', pin: { lat: 46.55, lng: 3.55 }, km: 132.4, miles: 82.3, points: 4680 },
    ],
  },
  earned: [
    { player: 'p1', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p2', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p3', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p4', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p1', id: 'best', detail: 'Closest guess of Round 5 at 51 miles away' },
    { player: 'p1', id: 'passport', detail: 'Pinned France — the right country' },
    { player: 'p2', id: 'passport', detail: 'Pinned France — the right country' },
    { player: 'p3', id: 'passport', detail: 'Pinned France — the right country' },
    { player: 'p4', id: 'passport', detail: 'Pinned France — the right country' },
  ],
};

const FINAL_POINTS: FinalInfo = {
  scoring: 'points',
  standings: {
    team: null,
    players: [
      { id: 'p1', rank: 1, points: 22410, miles: 482 },
      { id: 'p2', rank: 2, points: 20185, miles: 1124 },
      { id: 'p3', rank: 3, points: 18940, miles: 1850 },
      { id: 'p4', rank: 4, points: 15620, miles: 3910 },
    ],
  },
  earned: [
    { player: 'p1', id: 'champions', detail: 'Finished 1st overall with 22,410 pts' },
    { player: 'p1', id: 'neighbourhood', detail: 'Pinned 6.2 miles from the spot' },
    { player: 'p1', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p1', id: 'passport', detail: 'Pinned France — the right country' },
    { player: 'p2', id: 'quickdraw', detail: 'Locked in after just 11 s' },
    { player: 'p3', id: 'walkthisway', detail: 'Explored 19 Street View spots in one round' },
    { player: 'p4', id: 'countdown', detail: 'Locked in with 4 s left on the clock' },
  ],
};

const FINAL_TEAM: FinalInfo = {
  scoring: 'team',
  standings: {
    team: { points: 23480, miles: 312 },
    players: [
      { id: 'p1', rank: 1, points: 23100, miles: 380 },
      { id: 'p3', rank: 2, points: 22640, miles: 510 },
      { id: 'p2', rank: 3, points: 21950, miles: 690 },
      { id: 'p4', rank: 4, points: 21410, miles: 840 },
    ],
  },
  earned: [
    { player: 'p1', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p2', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p3', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p4', id: 'hivemind', detail: 'Team midpoint landed 33 miles from the answer' },
    { player: 'p2', id: 'greatminds', detail: 'Pinned 18 miles from Marcus' },
    { player: 'p4', id: 'greatminds', detail: 'Pinned 18 miles from Sam' },
  ],
};

const ROSTER_LONG: RosterEntry[] = [
  ...ROSTER,
  { id: 'p5', name: 'Devon', color: '#0d9488', ink: '#fff', connected: true, host: false, badges: [{ id: 'walkthisway', n: 1, detail: 'Explored 17 Street View spots in one round' }] },
  { id: 'p6', name: 'Amina', color: '#db2777', ink: '#fff', connected: true, host: false, badges: [{ id: 'armchair', n: 1, detail: 'Never moved from the start · 142 miles away' }] },
];

const REVEAL_POINTS_LONG: RevealInfo = {
  index: 2,
  total: 5,
  answerCountry: 'Japan',
  score: {
    answer: ROUND_ANSWER_JAPAN,
    team: null,
    results: [
      { id: 'p1', pin: { lat: 35.18, lng: 136.45 }, km: 64.9, miles: 40.3, points: 4840 },
      { id: 'p6', pin: { lat: 35.55, lng: 137.9 }, km: 204, miles: 127, points: 4514 },
      { id: 'p2', pin: { lat: 34.39, lng: 132.45 }, km: 309, miles: 192, points: 4284 },
      { id: 'p3', pin: { lat: 35.68, lng: 139.76 }, km: 369, miles: 229, points: 4158 },
      { id: 'p5', pin: { lat: 38.26, lng: 140.87 }, km: 583, miles: 362, points: 3735 },
      { id: 'p4', pin: { lat: 37.56, lng: 126.98 }, km: 842, miles: 523, points: 3282 },
    ],
  },
  earned: [
    { player: 'p1', id: 'local', detail: 'Pinned 40 miles from the spot' },
    { player: 'p1', id: 'best', detail: 'Closest guess of Round 2 at 40 miles away' },
    { player: 'p1', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p2', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p3', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p5', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p6', id: 'passport', detail: 'Pinned Japan — the right country' },
    { player: 'p2', id: 'quickdraw', detail: 'Locked in after just 11 s' },
    { player: 'p5', id: 'walkthisway', detail: 'Explored 17 Street View spots in one round' },
    { player: 'p6', id: 'armchair', detail: 'Never moved from the start · 127 miles away' },
  ],
};

function makeApp(opts: {
  isHost: boolean;
  settings: Settings;
  phase: 'lobby' | 'round' | 'reveal' | 'final';
  remainingMs?: number | null;
  locked?: string[];
  myPin?: { latLng: LatLng; locked: boolean } | null;
  states?: Record<string, PlayerState>;
  chat?: ChatLine[];
  reveal?: RevealInfo | null;
  final?: FinalInfo | null;
  muted?: boolean;
  roster?: RosterEntry[];
}) {
  const root = document.getElementById('app')!;
  const fixedNow = 10_000_000;
  const client = new GameClient(() => undefined, () => fixedNow);
  const sounds = new SoundEngine();
  sounds.setMuted(!!opts.muted);

  const answer = opts.settings.scoring === 'team' ? ROUND_ANSWER_FRANCE : ROUND_ANSWER_JAPAN;
  const welcome: FromHost = {
    t: 'welcome',
    you: opts.isHost ? 'p1' : 'p2',
    mapsKey: 'PREVIEW',
    roster: opts.roster ?? ROSTER,
    states: opts.states ?? {},
    phase: opts.phase,
    settings: opts.settings,
    round:
      opts.phase === 'round'
        ? {
            index: 2,
            total: opts.settings.rounds,
            panoId: 'round-pano-1',
            latLng: answer,
            heading: 14,
            remainingMs: opts.remainingMs === undefined ? 102_000 : opts.remainingMs,
          }
        : null,
    locked: opts.locked ?? [],
    yourPin: opts.myPin ?? null,
    reveal: opts.reveal ?? null,
    final: opts.final ?? null,
    chat: opts.chat ?? CHAT_COMPETITIVE,
  };
  client.receive(welcome);

  const app = new App(root, {
    client,
    debug: false,
    sounds,
    host: opts.isHost
      ? {
          inviteLink: 'https://mrmg.github.io/groupguessr/#join=demo1234',
          setSettings: () => undefined,
          start: async () => undefined,
          next: async () => undefined,
          toLobby: () => undefined,
        }
      : null,
  });

  if (opts.phase === 'round') {
    const sv = (app as unknown as { game?: { sv: { panorama: MockStreetViewPanorama } } }).game?.sv.panorama;
    sv?.setLocation(answer);
  }

  return { app, client, sounds, root };
}

async function run() {
  installGoogleMapsShim();
  await loadWorldPolygons();
  const root = document.getElementById('app')!;
  const state = new URLSearchParams(location.search).get('state') ?? 'achievements-reveal-unlocked';

  switch (state) {
    case 'landing-host':
      localStorage.setItem('gg.name', 'Priya');
      localStorage.setItem('gg.mapsKey', 'DEMO-MAPS-KEY-PREVIEW');
      void showLanding(root, { joinId: null });
      break;

    case 'landing-join':
      localStorage.removeItem('gg.name');
      void showLanding(root, { joinId: 'demo-room-42' });
      break;

    case 'status-connecting':
      showStatus(root, 'Loading Google Maps…');
      break;

    case 'lobby-competitive-host':
      makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'lobby',
        states: LOBBY_STATES,
        chat: LOBBY_CHAT,
      });
      break;

    case 'gameplay-competitive-default':
      makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'round',
        remainingMs: 102_000,
        locked: ['p2'],
        states: gameStates(ROUND_ANSWER_JAPAN, false),
        chat: CHAT_COMPETITIVE,
      });
      break;

    case 'achievements-roster-popover': {
      makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'round',
        remainingMs: 92_000,
        locked: ['p2'],
        states: gameStates(ROUND_ANSWER_JAPAN, false),
        chat: CHAT_COMPETITIVE,
      });
      // Click Sam's Quick Draw badge in the roster once the first frame populates it.
      setTimeout(() => {
        const samBadge = root.querySelectorAll<HTMLButtonElement>('.roster-row .badge')[2];
        samBadge?.click();
      }, 320);
      break;
    }

    case 'appbar-achievements-drawer': {
      const { app } = makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'round',
        remainingMs: 92_000,
        locked: ['p2'],
        states: gameStates(ROUND_ANSWER_JAPAN, false),
        chat: CHAT_COMPETITIVE,
        roster: [
          {
            ...ROSTER[0]!,
            badges: [
              { id: 'local', n: 1, detail: 'Pinned 40 miles from the spot' },
              { id: 'passport', n: 2, detail: 'Pinned Japan — the right country' },
              { id: 'best', n: 1, detail: 'Closest guess of Round 2 at 40 miles away' },
            ],
          },
          ...ROSTER.slice(1),
        ],
      });
      app.notifyPersonalUnlocks(['local', 'best'], false);
      setTimeout(() => app.appBar.setOpen(true), 120);
      break;
    }

    case 'achievements-reveal-unlocked': {
      const { app } = makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'reveal',
        reveal: REVEAL_POINTS_LONG,
        chat: CHAT_COMPETITIVE,
        roster: [
          {
            ...ROSTER_LONG[0]!,
            badges: [
              { id: 'local', n: 1, detail: 'Pinned 40 miles from the spot' },
              { id: 'best', n: 1, detail: 'Closest guess of Round 2 at 40 miles away' },
              { id: 'passport', n: 2, detail: 'Pinned Japan — the right country' },
            ],
          },
          ...ROSTER_LONG.slice(1),
        ],
      });
      // Re-render reveal with celebrateNew=true so the in-place cards shine, and pulse the top-left badge.
      (app as unknown as { results: { showReveal: (r: RevealInfo, c: boolean) => void } }).results.showReveal(REVEAL_POINTS_LONG, true);
      app.notifyPersonalUnlocks(['local', 'best', 'passport'], false);
      break;
    }

    case 'team-reveal': {
      const { app } = makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'team' },
        phase: 'reveal',
        reveal: REVEAL_TEAM,
        chat: CHAT_TEAM,
      });
      (app as unknown as { results: { showReveal: (r: RevealInfo, c: boolean) => void } }).results.showReveal(REVEAL_TEAM, true);
      app.notifyPersonalUnlocks(['hivemind', 'best', 'passport'], false);
      break;
    }

    case 'achievements-reveal-popover': {
      makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'team' },
        phase: 'reveal',
        reveal: REVEAL_TEAM,
        chat: CHAT_TEAM,
      });
      setTimeout(() => {
        const firstCard = root.querySelector<HTMLButtonElement>('.earned-card');
        firstCard?.click();
      }, 260);
      break;
    }

    case 'achievements-final-champion': {
      const { app } = makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'final',
        final: FINAL_POINTS,
        chat: CHAT_COMPETITIVE,
        roster: [
          {
            ...ROSTER[0]!,
            badges: [
              { id: 'champions', n: 1, detail: 'Finished 1st overall with 22,410 pts' },
              { id: 'neighbourhood', n: 1, detail: 'Pinned 6.2 miles from the spot' },
              { id: 'passport', n: 2, detail: 'Pinned France — the right country' },
            ],
          },
          ...ROSTER.slice(1),
        ],
      });
      (app as unknown as { results: { showFinal: (f: FinalInfo, c: boolean) => void } }).results.showFinal(FINAL_POINTS, true);
      app.notifyPersonalUnlocks(['champions'], false);
      break;
    }

    case 'achievements-final-team': {
      makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'team' },
        phase: 'final',
        final: FINAL_TEAM,
        chat: CHAT_TEAM,
      });
      break;
    }

    case 'achievements-mobile-unlocked': {
      const { app } = makeApp({
        isHost: true,
        settings: { rounds: 5, roundSeconds: 120, scoring: 'points' },
        phase: 'reveal',
        reveal: REVEAL_POINTS_LONG,
        chat: CHAT_COMPETITIVE,
        roster: ROSTER_LONG,
      });
      (app as unknown as { results: { showReveal: (r: RevealInfo, c: boolean) => void } }).results.showReveal(REVEAL_POINTS_LONG, true);
      app.notifyPersonalUnlocks(['local', 'best', 'passport'], false);
      break;
    }
  }

  setTimeout(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        document.body.dataset.ready = state;
      }),
    );
  }, 520);
}

void run();
