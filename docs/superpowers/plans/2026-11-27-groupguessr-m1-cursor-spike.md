# GroupGuessr Milestone 1 (Cursor Spike) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two or more browsers join one game by link, start at the same Street View panorama, move freely, and see each other's oversized cursors drawn in 3D (distance-scaled, ground ring and dashed line for distant players), deployed to GitHub Pages.

**Architecture:** Vite + strict TypeScript single page, no framework. Networking sits behind a `Transport` interface with three implementations (PeerJS for real use, BroadcastChannel for multi-tab dev, in-memory for tests). The host's browser runs an authoritative `Hub`; every player (host included) runs a `GameClient` that receives hub messages. All maths (screen ↔ direction, world → screen, cursor sizing, lat/lng → metres) is pure and unit-tested; the Street View wrapper and overlay are thin DOM layers on top.

**Tech Stack:** Vite, TypeScript (strict), Vitest, PeerJS 1.5, `@googlemaps/js-api-loader` 2.x, `@types/google.maps`, GitHub Actions + Pages.

Spec: `docs/superpowers/specs/2026-11-27-groupguessr-design.md`. Visual reference: `mock/cursor-mock.html`.
Milestones 2 (game loop) and 3 (polish) get their own plan after milestone 1 has been tested in the office.

---

## Conventions

- Coordinates. World frame is local ENU metres around *my* panorama: `x` east, `y` north, `z` up. Heading is degrees clockwise from north (Street View convention); pitch is degrees up from horizontal.
- Eye height `EYE = 2.5` m for every player. A cursor is the point `pos + (0,0,EYE) + 10 m * dir(aim)`.
- Messages are plain JSON objects with a `t` discriminator, validated on receipt by `parseMessage`.
- Player id = the player's `clientId` (random, kept in `sessionStorage`, so a refresh rejoins as the same player but separate tabs on one machine are separate players; the spec said `localStorage`, which would make every local dev tab the same player).
- Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## File map

| File | Responsibility |
|---|---|
| `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html` | Tooling. Vite `base: '/groupguessr/'`. Vitest in node env. |
| `src/geo/calibration.ts` | The one place the zoom → FOV relation and its tuning factor live. |
| `src/geo/projection.ts` | Pure: camera basis, screen → `{heading,pitch}`, world point → screen, direction → screen. |
| `src/geo/geo.ts` | Pure: lat/lng → local metres, haversine, angle helpers. |
| `src/geo/cursor-model.ts` | Pure: given my view and another player's state, compute cursor screen position, size, label distance, ground ring polygon and dashed line segment. Smoothing helpers. |
| `src/net/transport.ts` | `Transport` interface + `TransportError`. |
| `src/net/memory-transport.ts` | In-memory star network for tests. |
| `src/net/local-transport.ts` | `BroadcastChannel` transport for multi-tab dev (`?local`). |
| `src/net/peerjs-transport.ts` | PeerJS transport (host id `gg-` + 8 chars). |
| `src/net/connect.ts` | Picks a transport from the URL; `hostGame()` / `joinGame(hostId)`. |
| `src/game/protocol.ts` | Message types and `parseMessage` validation. |
| `src/game/palette.ts` | 10 player colours (fill + ink), first-free assignment. |
| `src/game/hub.ts` | Host-authoritative state: roster, colours, latest player states, start pano; relays state. |
| `src/game/client.ts` | A player's local view of the game, fed by hub messages. |
| `src/game/starts.ts` | M1 only: a dozen hand-picked start spots for "New spot". |
| `src/util/ids.ts`, `src/util/dom.ts` | Random ids, clientId storage, tiny element helper. |
| `src/maps/load.ts` | Loads the Maps JS API with the pasted key. |
| `src/ui/landing.ts` | Name, key, Host / Join screens and error states. |
| `src/ui/streetview.ts` | Owns the single `StreetViewPanorama`; exposes view + events. |
| `src/ui/self-aim.ts` | Tracks my mouse → aim, sends throttled `state` (≤15 Hz). |
| `src/ui/cursor-overlay.ts` | Canvas (rings, lines) + DOM cursors, updated every frame. |
| `src/ui/hud.ts` | Brand chip, join-link copy, roster, compass, zoom, hint. |
| `src/ui/debug-overlay.ts` | `?debug`: compass markers on the horizon, drop-a-marker, live FOV tuning. |
| `src/main.ts`, `src/styles.css` | Boot and styles. |
| `.github/workflows/deploy.yml` | Test, build, deploy to Pages. |

---

### Task 1: Scaffold

**Files:** Create `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `src/styles.css`, `.gitignore`, `public/icon.svg` (copy of `assets/icon.svg`).

- [ ] Step 1: `npm init -y`; install dev deps `vite typescript vitest @types/google.maps`, deps `peerjs @googlemaps/js-api-loader`.
- [ ] Step 2: `tsconfig.json` with `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, `module: ESNext`, `moduleResolution: bundler`, `target: ES2022`, `lib: [ES2022, DOM, DOM.Iterable]`, `types: [google.maps, vite/client]`, `noEmit`.
- [ ] Step 3: `vite.config.ts`:

```ts
import { defineConfig } from 'vitest/config';
export default defineConfig({
  base: '/groupguessr/',
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
```

- [ ] Step 4: scripts: `dev: vite`, `build: tsc && vite build`, `test: vitest run`, `preview: vite preview`.
- [ ] Step 5: `npm run build` succeeds on a stub `main.ts`. Commit `chore: scaffold Vite + TypeScript + Vitest`.

### Task 2: Calibration + projection (TDD)

**Files:** Create `src/geo/calibration.ts`, `src/geo/projection.ts`, `src/geo/projection.test.ts`.

API:

```ts
// calibration.ts
export const BASE_FOV_AT_ZOOM0 = 180;            // deg; spec's approximation
export function fovForZoom(zoom: number, scale = 1): number; // clamp(180 / 2^zoom * scale, 1, 170)

// projection.ts
export interface View { heading: number; pitch: number; fov: number; width: number; height: number }
export type Vec3 = readonly [number, number, number];
export function dirToVec(heading: number, pitch: number): Vec3;
export function vecToDir(v: Vec3): { heading: number; pitch: number };   // heading in [0,360)
export function focalLength(view: View): number;                          // (W/2)/tan(fov/2)
export function screenToDir(view: View, mx: number, my: number): { heading: number; pitch: number };
export function cameraSpace(view: View, d: Vec3): Vec3;   // [right, up, forward]
export function worldToScreen(view: View, d: Vec3, near?: number): { x: number; y: number; depth: number } | null;
export function dirToScreen(view: View, heading: number, pitch: number): { x: number; y: number } | null;
```

Basis for heading H, pitch P: forward `F = (sinH cosP, cosH cosP, sinP)`, right `R = (cosH, -sinH, 0)`, up `U = (-sinH sinP, -cosH sinP, cosP)`. Screen ray `R*(mx-W/2) + U*(H/2-my) + F*f`. Projection `x = W/2 + f*(d·R)/(d·F)`, `y = H/2 - f*(d·U)/(d·F)`, `null` when `d·F < near` (default 0.05).

Tests (write first, see them fail, then implement):
- centre of screen → exactly the view's heading/pitch (several views, including pitch ±60 and heading wrap 350°).
- with fov 90 and W=1000, the right edge at mid-height → heading +45°, pitch 0.
- with pitch 0, fov 90, W=1000, H=600, the top-centre → pitch `atan(300/500)` ≈ 30.96°.
- round trip: for 200 pseudo-random views and screen points, `dirToScreen(screenToDir(p)) ≈ p` within 1e-6 px.
- direction behind the camera → `null`.
- `fovForZoom(0)=180→clamped 170`, `fovForZoom(1)=90`, `fovForZoom(2)=45`, scale applies.

Commit `feat: pure Street View projection with tunable zoom→FOV`.

### Task 3: Geo helpers (TDD)

**Files:** Create `src/geo/geo.ts`, `src/geo/geo.test.ts`.

```ts
export interface LatLng { lat: number; lng: number }
export const EARTH_RADIUS_M = 6_371_008.8;
export function toLocalMetres(origin: LatLng, p: LatLng): { x: number; y: number }; // equirectangular
export function haversineKm(a: LatLng, b: LatLng): number;
export function angleDiffDeg(from: number, to: number): number; // shortest signed, (-180,180]
export function normHeading(h: number): number;                 // [0,360)
```

Tests: 0.001° north at the equator ≈ 111.2 m in `y`; 0.001° east at 60°N ≈ 55.6 m in `x`; London (51.5074,-0.1278) → Paris (48.8566,2.3522) ≈ 343.5 km ±1; `angleDiffDeg(350,10)=20`, `(10,350)=-20`; `normHeading(-30)=330`.

Commit `feat: geo helpers`.

### Task 4: Cursor model (TDD)

**Files:** Create `src/geo/cursor-model.ts`, `src/geo/cursor-model.test.ts`.

```ts
export const EYE = 2.5, CURSOR_REACH = 10, NEAR_SAME_PANO_M = 2.5;
export interface Aim { heading: number; pitch: number }
export interface Observer { view: View; latLng: LatLng; pano: string }
export interface Subject { latLng: LatLng; pano: string; aim: Aim | null }
export interface CursorLayout {
  standDistance: number;                 // metres along the ground, 0 when same pano
  cursor: { x: number; y: number; size: number; distance: number } | null; // null if aim null or behind
  ring: { x: number; y: number }[] | null;  // projected ground ring, null if same spot or behind
  line: [number, number, number, number] | null; // dashed line ring→cursor, near-clipped
}
export function cursorSize(distance: number, focal: number, focalRef: number): number;
// clamp(62 * min(1, 10/d)^0.7 * (focal/focalRef)^0.3, 12, 84)
export function layoutCursor(me: Observer, other: Subject): CursorLayout;
export function smoothAim(cur: Aim, target: Aim, dt: number, rate?: number): Aim; // exp smoothing, heading wraps
export function smoothLatLng(cur: LatLng, target: LatLng, dt: number, rate?: number): LatLng;
```

`focalRef` is the focal length at 90° for the same width (so zooming in grows cursors a little, as in the mock). Ring = 18-point circle radius 0.85 m at z=0.04 around the subject, near-clipped; if any point is behind the camera the ring is `null` (simple and good enough). Line from `(subject, z=0.1)` to cursor point, clipped at the near plane.

Tests:
- same pano, subject aims where I look → cursor at screen centre, `size` = 62 at fov 90, `standDistance` 0, `ring` null, `line` null.
- same pano, subject aims 20° right → cursor x matches `dirToScreen(view, h+20, p)`.
- subject 36 m north, aiming north, I look north → cursor above-centre line? (no: same height, further away → at horizon centre), `distance ≈ 46`, size < 62 and ≥ 12; label distance 36.
- subject behind me → `cursor` null.
- aim null → `cursor` null, ring still present when distant.
- `cursorSize` clamps to 12 and 84.
- `smoothAim` from 350 to 10 moves through 0, not through 180.

Commit `feat: 3D cursor model`.

### Task 5: Protocol + palette (TDD)

**Files:** Create `src/game/protocol.ts`, `src/game/protocol.test.ts`, `src/game/palette.ts`, `src/game/palette.test.ts`.

```ts
export type Mode = 'street' | 'map';
export interface PlayerState { pano: string; latLng: LatLng; aim: Aim | null; mode: Mode }
export interface RosterEntry { id: string; name: string; color: string; ink: string; connected: boolean; host: boolean }
export interface StartSpot { panoId: string; latLng: LatLng }
export type ToHost =
  | { t: 'hello'; name: string; clientId: string }
  | { t: 'state'; state: PlayerState };
export type FromHost =
  | { t: 'welcome'; you: string; mapsKey: string; roster: RosterEntry[]; start: StartSpot | null; states: Record<string, PlayerState> }
  | { t: 'roster'; roster: RosterEntry[] }
  | { t: 'start'; start: StartSpot }
  | { t: 'state'; id: string; state: PlayerState }
  | { t: 'ended'; reason: string };
export function parseToHost(raw: unknown): ToHost | null;
export function parseFromHost(raw: unknown): FromHost | null;
export const MAX_NAME = 20;
export function cleanName(s: string): string; // trim, collapse spaces, cap length, fallback 'Player'
```

Validation rejects wrong types, non-finite numbers, lat outside ±90, lng outside ±180, names over 40 chars raw, unknown `t`. Palette: 10 `{fill, ink}` colours; `pickColour(used: string[])` returns first free, cycling when all used.

Commit `feat: message protocol and colour palette`.

### Task 6: Transports

**Files:** Create `src/net/transport.ts`, `src/net/memory-transport.ts`, `src/net/local-transport.ts`, `src/net/local-transport.test.ts`, `src/net/peerjs-transport.ts`, `src/net/connect.ts`.

```ts
export interface Transport {
  readonly selfId: string;
  readonly hostId: string;            // equals selfId on the host
  readonly isHost: boolean;
  send(to: string, msg: unknown): void;     // host → one joiner, or joiner → host
  broadcast(msg: unknown, except?: string): void; // host → all joiners; joiner → host
  onMessage(cb: (from: string, msg: unknown) => void): () => void;
  onPeerJoin(cb: (peer: string) => void): () => void;   // host only
  onPeerLeave(cb: (peer: string) => void): () => void;  // on joiner: fires with hostId when host goes
  close(): void;
}
export class TransportError extends Error { constructor(public kind: 'broker' | 'host-not-found' | 'network' | 'timeout', message: string) }
```

- Memory: `createMemoryNetwork()` → `{ host(id), join(hostId, id), drop(id) }`; synchronous delivery; used by hub tests.
- Local: channel name `groupguessr:<hostId>`. Envelope `{k:'join'|'ack'|'msg'|'leave', from, to, data}`. Joiner posts `join`, resolves on `ack` from host, rejects with `host-not-found` after 2.5 s. `leave` on `close()` and `pagehide`. Test with Node's global `BroadcastChannel`: join/ack, both directions, broadcast reaches all joiners but not host-addressed traffic to other joiners, leave fires `onPeerLeave`, join to a missing host rejects.
- PeerJS: host `new Peer(id, {debug:1})`, resolve on `open`, retry new id on `unavailable-id`, map `network|server-error|socket-error|socket-closed` to `broker`. Joiner `new Peer()` then `peer.connect(hostId, {reliable:true, serialization:'json'})`; resolve on conn `open`; `peer-unavailable` → `host-not-found`; 15 s timeout. Host `peer.on('disconnected', () => peer.reconnect())` so later joiners can still reach the broker. Treat conn `close`/`error` and `iceConnectionState` `failed|closed|disconnected(>8 s)` as leave.
- `connect.ts`: `transportKind()` returns `'local'` if URL has `?local`, else `'peerjs'`. `hostGame()` and `joinGame(hostId)` choose accordingly. `makeHostId()` = `gg-` + 8 chars of `[a-z0-9]`. `joinLink(hostId)` = current origin + base + (`?local` when local) + `#join=<id>`.

Commit `feat: transport interface with PeerJS, BroadcastChannel and memory implementations`.

### Task 7: Hub + client (TDD with memory transport)

**Files:** Create `src/game/hub.ts`, `src/game/hub.test.ts`, `src/game/client.ts`, `src/game/client.test.ts`.

```ts
export const LOCAL_PEER = '@local';
export class Hub {
  constructor(opts: { transport: Transport; mapsKey: string; host: { name: string; clientId: string } ; deliverLocal: (m: FromHost) => void });
  receive(peer: string, msg: ToHost): void;  // LOCAL_PEER for the host's own client
  setStart(start: StartSpot): void;
  close(reason: string): void;
  readonly roster: RosterEntry[];
}
export class GameClient {
  constructor(send: (m: ToHost) => void);
  receive(m: FromHost): void;
  sendState(s: PlayerState): void;
  readonly you: string | null; readonly mapsKey: string | null; readonly start: StartSpot | null;
  roster: RosterEntry[]; states: Map<string, PlayerState>; endedReason: string | null;
  on(event: 'welcome' | 'roster' | 'start' | 'ended', cb: () => void): () => void;
}
```

Hub rules: host is a roster entry from construction (colour 0, `host: true`). `hello` from a peer → if `clientId` known, reattach (keep colour, `connected: true`), else add with first free colour; reply `welcome` (with `states` snapshot of connected players); broadcast `roster`. `state` → store; relay `{t:'state', id, state}` to all other peers and to `deliverLocal` unless it came from local. Peer leave → `connected:false`, delete state, broadcast `roster`. Messages from a peer that has not said hello are ignored. `setStart` stores and broadcasts `start` (and delivers locally). `close` broadcasts `ended`.

Client: `welcome` sets everything; `state` updates map (ignores own id); `roster` replaces roster and drops states of disconnected players.

Tests: welcome carries key and distinct colours; state relayed to others but not echoed; local host state reaches joiners; leave greys out and removes state; rejoin keeps colour; late joiner gets existing states and start; unknown peers ignored; `setStart` reaches everyone.

Commit `feat: host hub and game client`.

### Task 8: Maps loading, Street View wrapper, start spots

**Files:** Create `src/maps/load.ts`, `src/ui/streetview.ts`, `src/game/starts.ts`.

- `loadMaps(key)`: `setOptions({ key, v: 'weekly' })` then `importLibrary('streetView')`; reject with a friendly message on `gm_authFailure` (global callback Google calls for bad keys).
- `StreetView` class: constructs exactly one `google.maps.StreetViewPanorama` with `addressControl:false, showRoadLabels:false, fullscreenControl:false, motionTracking:false, motionTrackingControl:false, panControl:false, zoomControl:false, enableCloseButton:false, linksControl:true, clickToGo:true, disableDefaultUI:false, imageDateControl:false`. Methods: `setPano(id, heading?)`, `view()` → `{heading,pitch,fov,width,height}` from live `getPov()`, `getZoom()` and element size, `position()` → `{pano, latLng}`, `setPov`, `zoomBy(d)`; events `onMoved(cb)` (position_changed), `onPov(cb)`.
- `starts.ts`: 12 well-covered urban spots (lat/lng); `findStart(sv)` uses `StreetViewService.getPanorama({location, radius: 1000, sources:[GOOGLE], preference: NEAREST})`, tries up to 5 random spots.

Commit `feat: Street View wrapper and start spots`.

### Task 9: Self aim + overlay + HUD + debug overlay

**Files:** Create `src/ui/self-aim.ts`, `src/ui/cursor-overlay.ts`, `src/ui/hud.ts`, `src/ui/debug-overlay.ts`, `src/util/dom.ts`.

- `SelfAim`: capture-phase `pointermove` on the street container → keeps last mouse position; `pointerleave` → `null`. On every animation frame computes aim from the live view; if pano, position or aim changed beyond 0.05°, sends state, throttled to one per 66 ms (trailing send guaranteed).
- `CursorOverlay`: one canvas (DPR aware) for rings and dashed lines; one absolutely positioned `div.cur` per player (SVG arrow + name tag, as in the mock). Per frame: smooth each player's aim/latLng toward the latest sample (`rate` 12/s), `layoutCursor`, apply transform/size/z-index/opacity, label `Name · 36 m` when `standDistance > 2.5`.
- `Hud`: brand chip (`GroupGuessr`, host-only "Copy join link" and "New spot" buttons), roster (dot, name, status `with you` / `36 m` / `away`; click turns to face their cursor), compass (needle rotates `-heading`), zoom +/− buttons, hint chip.
- `DebugOverlay` (`?debug`): draws N/E/S/W and 30° ticks on the horizon plus a pitch ±30° ring via `dirToScreen`; key `M` drops a marker at the mouse direction; keys `[` / `]` scale FOV by 0.98 / 1.02, `0` resets; panel shows heading, pitch, zoom, fov, scale. Scale stored in `localStorage['gg.fovScale']` and read by `fovForZoom` callers through `currentFovScale()`.

Commit `feat: cursor overlay, HUD and calibration debug overlay`.

### Task 10: Landing + boot wiring

**Files:** Create `src/ui/landing.ts`; modify `src/main.ts`, `src/styles.css`, `index.html`.

Flow: read `#join=` → Join screen (name only) else Host screen (name, Maps key prefilled from `localStorage['gg.mapsKey']`, link to README key guide). Name saved in `localStorage['gg.name']`.
- Host: `hostGame()` → `Hub` + local `GameClient` → `loadMaps(key)` (fail → back to landing with message, transport closed) → game screen → `findStart` → `hub.setStart`.
- Join: `joinGame(hostId)` → client sends `hello` → on `welcome` load maps with received key → game screen → `setPano(start)`. On `start` message → `setPano`. On transport leave of host or `ended` → full-screen "The host has left" message.
- Errors: `broker`/`network`/`timeout` → "Couldn't reach the other players. The office network may be blocking peer-to-peer connections." + Try again; `host-not-found` → "That game isn't running any more. Ask the host for a fresh link."
- Host tab warns on `beforeunload`.

Verify locally: `npm run dev`, open `/groupguessr/?local` in two tabs (host + join link) with a real key. Commit `feat: landing screen and game wiring`.

### Task 11: Deploy workflow + README

**Files:** Create `.github/workflows/deploy.yml`; modify `README.md`.

Workflow on push to `main` + manual: checkout → setup-node 22 with npm cache → `npm ci` → `npm test` → `npm run build` → `actions/configure-pages` → `actions/upload-pages-artifact` (`dist`) → `actions/deploy-pages`. Permissions `pages: write`, `id-token: write`, `contents: read`; concurrency group `pages`.

README: what it is, how to play, the Maps key guide from the spec, local dev (`npm run dev`, `?local`, `?debug`), calibration instructions.

Enable Pages: `gh api -X POST repos/mrmg/groupguessr/pages -f build_type=workflow`. Push, watch the run, open the live URL.

Commit `ci: deploy to GitHub Pages`.

### Task 12: Independent review + verification

- Delegate an independent review of `src/geo/*` and `src/net/*` + `src/game/hub.ts` (Codex), fix confirmed findings.
- `npm test` and `npm run build` green; deployed site loads; two-tab PeerJS session on localhost connects (manual by user with key).
- Report: live URL, what to check in the office, calibration procedure.
