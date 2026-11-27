# GroupGuessr design

Date: 2026-11-27. Status: approved stack, ready to plan.

## Goal

A Street View guessing game for one office team (5 to 10 people) where everyone plays on their own laptop and can **see each other's oversized mouse cursors inside the Street View scene**, so the group feels like it is looking around together. Today one person drives GeoGuessr on a shared screen and everyone else watches.

Success: on a Friday, a colleague shares a link, everyone joins in under a minute, plays five rounds, and the cursors make it feel like a shared trip.

Out of scope: accounts, persistence between sessions, public matchmaking, mobile-first UI, anti-cheat, more than ~12 players.

## Stack (decided)

| Piece | Choice |
|---|---|
| Hosting | Public GitHub repo `mrmg/groupguessr`, deployed to GitHub Pages by an Actions workflow. Vite `base: '/groupguessr/'`. |
| Front end | Vite + plain TypeScript (strict), no UI framework. Google Maps JavaScript API loaded at runtime with `@googlemaps/js-api-loader`. |
| Live sync | Peer-to-peer WebRTC data channels via PeerJS, using the free public PeerJS broker for the handshake only. Star topology: **the host's browser is the hub**. |
| Maps key | **Pasted by the host at game start.** No key in the repo, build, or secrets. Stored in the host's `localStorage`; sent to joiners over the data channel when they join; joiners keep it in memory only. |
| Tests | Vitest for pure logic. Manual multi-tab testing with a local transport. |

Firebase Realtime Database is the documented fallback if the office network blocks WebRTC or the PeerJS broker is down. It must be a drop-in `Transport` implementation, not a rewrite.

### Maps key guidance (goes in README)

The host creates a key in Google Cloud with:
- Application restriction: websites `https://mrmg.github.io/*` and `http://localhost:*/*`.
- API restriction: Maps JavaScript API only.
- A daily quota cap on Dynamic Street View (e.g. 300/day).

Billing context: Dynamic Street View is billed per panorama viewer created (5,000 free/month, then about $14 per 1,000). Each player creates one viewer per session and reuses it across rounds via `setPano`. `StreetViewService` lookups are not billed under that SKU. Verify in the billing console after the first session that walking between panoramas does not add charges.

## Game flow

1. **Landing page.** Two actions: *Host a game* and, if the URL has `#join=<hostId>`, *Join game*. Everyone enters a display name; a colour is assigned (host picks from a fixed 10-colour palette, first free).
2. **Host setup.** Host pastes the Maps key (prefilled from localStorage, with a link to the README key guide), chooses rounds (default 5), round time (default 2:00, or off), and scoring mode (Individual or Team midpoint). Host gets a copyable join link.
3. **Lobby.** Roster with names and colours. Host clicks Start when ready. Late joiners can join between rounds.
4. **Round.** Everyone starts at the same panorama. Free movement. Each player sees everyone else's cursor in the scene (rules below) and the guess map in the corner. Each player places a pin and locks in. The round ends when all players have locked in, or the timer expires (unlocked pins count; players with no pin score 0).
5. **Reveal.** Full-screen map: the true location, every player's pin in their colour, lines to the answer, distances and points. In Team midpoint mode also show the midpoint pin and team score. Host clicks Next round.
6. **Final results.** Leaderboard (Individual) or team total (Team midpoint). Host can start a new game with the same players.

The host is also a player. If the host leaves, the game ends for everyone with a clear message.

## Street View cursors (the core feature)

### Shared state per player

Each player broadcasts at up to 15 Hz while something changes:
- `pano`: current panorama id and its `latLng`.
- `aim`: the direction of their mouse in the scene as `{heading, pitch}` in degrees, or `null` when the mouse is outside the Street View or they are on the map.
- `mode`: `street` or `map`.

### Screen to direction

The Street View POV gives `heading`, `pitch`, `zoom`. Horizontal field of view is approximately `fov = 180 / 2^zoom` degrees. Use a perspective model: for a mouse at `(mx, my)` in a viewport `W x H`, with focal length `f = (W/2) / tan(fov/2)`, build the camera-space ray `(mx - W/2, -(my - H/2), f)`, rotate by pitch then heading, and convert to `{heading, pitch}`. The inverse projects a world direction back to screen coordinates.

This mapping must be a pure, unit-tested module. It needs a **calibration check** against real Street View: put a marker on a fixed feature, pan and zoom, confirm it stays put. If the approximation drifts, add an empirical correction factor in one place.

### Drawing other players

Use the same model as the mock (`mock/cursor-mock.html`):
- Convert lat/lng to local metres (equirectangular around my position is fine at street scale).
- A player's cursor is a 3D point **10 m from their position in their aim direction**, at their eye height.
- Project that point from my camera onto my screen.
- Size: about 62 px when at my exact panorama, shrinking with distance (`62 * (10/d)^0.7`, clamped 12 to 84 px).
- When they are elsewhere, also draw a ground ring where they stand and a dashed line from there to their cursor. The label shows name and distance, e.g. `Tom · 36 m`.
- Cursors show through buildings (Street View has no depth).
- A player with `mode: map` has a faded cursor labelled `on map`.
- Clicking a name in the roster turns my view to face that player's cursor.

Overlay is a DOM layer above the panorama with `pointer-events: none`, updated every animation frame. Other players' cursor positions are smoothed (interpolate toward the latest sample) so 15 Hz updates look fluid.

### Street View options

Hide anything that gives the location away: `addressControl: false`, `showRoadLabels: false`, no fullscreen, no motion tracking, no Street View links to Google Maps. Keep movement arrows, click-to-go, and zoom. Disable the default `StreetViewPanorama` UI elements that reveal place names.

## Guess map

- Corner map that grows on hover (as in the mock), using a Google Map with a plain style and no labels at low zoom. Players pan and zoom it freely.
- While a player has their map open (pointer over it), they broadcast their map cursor as a lat/lng. Others see it on **their own** map in that player's colour, if it is within their viewport. This is visible deliberately: you can watch and bluff.
- A player's **pin is never broadcast to other players before the reveal.** Pins are sent only to the host. The host holds them privately and includes them in the reveal message.
- Guess button: *Place your pin* (disabled) → *Guess* → *Locked in · undo* (as in the mock). Unlocking is allowed until the round ends.

## Scoring

- Distance: haversine in km.
- Points per guess: `round(5000 * exp(-km / 2000))`, max 5000.
- **Team midpoint mode:** the team guess is the geographic midpoint of all locked pins (average of unit vectors on the sphere). Score that once for the team. Individual distances are still shown.

## Location picking

The host picks each round's location:
- A curated seed list of ~150 lat/lng points spread across countries with good Street View coverage, stored in the repo as JSON.
- Pick a random seed, jitter it by up to 20 km, call `StreetViewService.getPanorama({location, radius: 5000, source: OUTDOOR, preference: NEAREST})`. Retry with another seed on failure (max 10 tries).
- Reject indoor and user-uploaded panoramas; prefer Google-captured.
- Broadcast the chosen pano id and lat/lng to everyone. The answer lat/lng is sent to everyone at round start (needed to place them); clients must not display it before the reveal. (Determined colleagues could read it in devtools. That is acceptable.)

## Architecture

Small modules with one job each:

- `net/transport.ts`: `Transport` interface: `send(to, msg)`, `broadcast(msg)`, `onMessage`, `onPeerJoin`, `onPeerLeave`, `close`.
- `net/peerjs-transport.ts`: PeerJS implementation. Host registers with a random id (`gg-` + 8 chars). Joiners connect to it. Host relays.
- `net/local-transport.ts`: `BroadcastChannel` implementation for dev, so several tabs on localhost can play without PeerJS.
- `game/protocol.ts`: typed message union and validation.
- `game/host.ts`: authoritative state machine (lobby, round, reveal, final). Owns roster, rounds, pins, timer, scores.
- `game/client.ts`: local view of the game; applies host messages.
- `geo/projection.ts`: screen ↔ heading/pitch, world point → screen. Pure.
- `geo/geo.ts`: lat/lng ↔ local metres, haversine, midpoint. Pure.
- `game/scoring.ts`: pure.
- `ui/streetview.ts`: owns the `StreetViewPanorama`, reports POV and pano changes.
- `ui/cursor-overlay.ts`: draws other players' cursors, rings and lines.
- `ui/guess-map.ts`, `ui/reveal.ts`, `ui/lobby.ts`, `ui/hud.ts`.
- `data/seeds.json`.

### Messages (host is authoritative)

- Joiner → host: `hello {name, clientId}`, `state {pano, latLng, aim, mode, mapCursor}`, `pin {latLng, locked}`.
- Host → all: `welcome {you, mapsKey, roster, phase}`, `roster [...]`, `round {index, total, panoId, latLng, endsAt}`, `state` relayed for each player, `lockedCount {n, of}`, `reveal {answer, pins, scores, midpoint?}`, `final {...}`, `ended {reason}`.

`clientId` is persisted in localStorage so a refresh rejoins as the same player.

### Reliability

- If the PeerJS broker is unreachable or the connection fails, show a clear error with a "Try again" button and a note that the office network may be blocking peer-to-peer.
- If a joiner drops, they show as greyed-out in the roster and their cursor disappears; rejoining restores them.
- Host tab in the background: relay on message events (not timers) so throttled timers don't stall the game.

## Milestones

1. **Cursor spike (test this in the office first).** Host pastes key, others join by link, everyone sees the same panorama, moves freely, and sees each other's cursors with distance scaling. No map, no rounds. Includes projection tests, both transports, and the Pages deploy. **Success check:** two or more laptops on the office network connect and cursors stay glued to scenery while panning and zooming.
2. **Game loop.** Guess map with shared map cursors, private pins, lock-in, timer, reveal, scoring, multiple rounds, final results.
3. **Polish.** Team midpoint mode, roster click-to-face, host settings, join-between-rounds, README with key setup.

## Visual direction

Follow the mock's layout: full-bleed Street View, top-left brand/round/timer chip, top-right roster, bottom-left compass and zoom, bottom-right growing map with guess button. Our own look, not GeoGuessr's branding or styling.
