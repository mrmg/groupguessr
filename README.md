<img src="assets/icon.svg" width="64" height="64" alt="">

# GroupGuessr

A Street View guessing game for a small team. Everyone plays on their own laptop and sees each other's oversized mouse cursors inside the Street View scene, so it feels like looking around together.

**Play:** https://mrmg.github.io/groupguessr/

## How to play

1. The host opens the site, enters a name, pastes a Google Maps key (see below) and clicks **Host a game**.
2. Everyone lands in the **lobby**: a drawn street you can walk around while you wait, with everyone's cursors, a player list and a chat box. The host clicks **Copy invite link** and sends it to colleagues, who open it, enter a name and click **Join game**.
3. The host picks the number of rounds, the time per round and the scoring, then clicks **Start game**.
4. Each round, everyone starts on the same road somewhere in the world. The big clock at the top shows the round, the time left and how many people have locked in. Drag to look, click the road to move, scroll to zoom. Anyone whose cursor is off screen gets an arrow on the edge of your screen pointing the way to turn. Click a name in the top-right list to turn towards that person's cursor; click a name tag (in the scene or on an edge arrow) to jump to where they're standing.
5. Hover the map in the bottom-right corner to make it bigger, click to place your pin, then **Guess** to lock in (you can undo until the round ends). Pins stay hidden until the reveal. While someone has their map open, your map gets a ring in their colour; in **Team** games you see their map cursor instead.
6. The round ends when everyone has locked in or time runs out. The reveal shows the answer, everyone's pins and how far away they were. After the last round you get the final results, and the host takes everyone back to the lobby to play again.

The host's browser runs the game, so the host should keep their tab open. If the host leaves, the game ends for everyone.

Everyone gets a random name to start with (🎲 for another); type your own and it's remembered.

### Achievements

Earn badges as you play. They sit next to your name for the whole session (hover one to see what it's for) and are announced on the reveal and results screens. They aren't saved once the host closes the game.

📍 Pinpoint (within 1 mile) · 🏡 Neighbourhood Watch (10 miles) · 🧭 Local Knowledge (50 miles) · 🛂 Passport Stamp (right country) · 🚧 Across the Border (a country next door) · 🎸 I Would Walk 500 Miles (490–510 miles off) · 🥁 …And I Would Walk 500 More (990–1,010) · 🌏 Other Side of the World (over 10,000 miles off) · 🌍 Globetrotter (a game's guesses add up to more than the Earth's circumference) · ⚡ Quick Draw (locked in within 20 s) · ⏳ The Final Countdown (locked in in the last 10 s) · 🥇 Simply the Best (closest guess of the round) · 🏆 We Are the Champions (won a game) · 👟 Walk This Way (15+ spots in a round) · 🛋️ Armchair Traveller (never moved, still within 500 miles) · 🤝 Great Minds (within 50 miles of someone else's pin) · 🐝 Hive Mind (team guess within 100 miles).

Country achievements use the Natural Earth 1:50m borders bundled in `public/data/` (from [world-atlas](https://github.com/topojson/world-atlas); no geocoding API or extra cost). Points just off a coastline count for the nearest country within 25 km.

### Scoring

| Mode | How it works |
|---|---|
| **Points** | Each guess scores up to 5,000 points: `5000 × e^(−km / 2000)`. Highest total wins. |
| **Miles away** | Your score is how many miles you were off, added up. Lowest total wins. No pin (or a round you missed) counts as 12,450 miles, half way round the world. |
| **Team** | Co-op: everyone's pins are averaged into one team guess, which scores points. You can see each other's cursors on the map. Individual distances are still shown. |

## Getting a Google Maps key

The host needs a Maps JavaScript API key. It is pasted into the page at game start, kept in the host's browser (`localStorage`) and passed to players over the game connection. It is never stored in this repository, the build or a server.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable billing (Google requires it, even within the free allowance).
2. Enable the **Maps JavaScript API** (APIs & Services → Library).
3. Create an API key (APIs & Services → Credentials → Create credentials → API key).
4. Restrict the key:
   - **Application restrictions:** Websites. Add `https://mrmg.github.io/*` and `http://localhost:*/*`.
   - **API restrictions:** Restrict key → Maps JavaScript API only.
5. Set a daily cap: APIs & Services → Maps JavaScript API → Quotas → **Dynamic Street View** requests per day, e.g. 300.

**Cost.** Each player creates one Street View viewer and one map per session and reuses them for every round, so a session of 10 players uses about 10 of each:

- Dynamic Street View: billed per viewer created; 5,000 free per month, then about $14 per 1,000.
- Dynamic Maps: billed per map load; 10,000 free per month, then about $7 per 1,000.
- Finding each round's location (`StreetViewService` lookups) is not billed as Dynamic Street View.

After your first session, check the billing console to confirm walking around and playing several rounds does not add charges.

## Network

Players connect peer to peer with WebRTC ([PeerJS](https://peerjs.com/)). The free public PeerJS service is only used to introduce players to each other; game traffic then flows directly between browsers (or through PeerJS's relay server when a direct path isn't possible). If an office network blocks this, you'll see a message saying so.

## Development

```sh
npm install
npm run dev        # http://localhost:5173/groupguessr/
npm test           # unit tests (Vitest)
npm run build      # production build in dist/
```

URL options:

| Option | What it does |
|---|---|
| `?local` | Uses a `BroadcastChannel` instead of PeerJS, so several tabs in one browser can play together without the network. The invite link keeps the flag. |
| `?debug` | Shows the calibration overlay (see below). |
| `?bots=3` | Host only: adds up to 6 practice players. They stand on and around your spot, wave their cursors about, and pin a guess a few seconds into each round. |

For example, open `http://localhost:5173/groupguessr/?local&bots=2` in one tab, host, then open the invite link in a second tab.

Round locations come from `src/data/seeds.json` (about 150 ordinary roads in countries with good Street View coverage). Each round picks a seed, moves it up to 20 km, and takes the nearest Google-captured outdoor panorama that looks like a road (it links to neighbours and the links carry a road name), so you start on a street rather than in a plaza or park.

Pushing to `main` runs the tests, builds and deploys to GitHub Pages (`.github/workflows/deploy.yml`).

### Code map

- `src/geo/` pure maths: `projection.ts` (screen ↔ direction ↔ world), `cursor-model.ts` (where and how big to draw a cursor), `geo.ts`, `calibration.ts` (zoom → field of view).
- `src/net/` the `Transport` interface and its PeerJS, BroadcastChannel and in-memory versions.
- `src/game/` `protocol.ts` (validated messages), `hub.ts` (the host's authoritative game: lobby, rounds, pins, timer, scores), `client.ts` (each player's view of it), `scoring.ts`, `locations.ts`.
- `src/lobby/street-scene.ts` the drawn lobby street.
- `src/ui/` the app's screens: lobby, Street View round, guess map, reveal and results, plus the cursor overlay, HUD and debug overlay.

## Calibrating the cursor projection

Cursors are positioned with a perspective model that assumes Street View's horizontal field of view is `180 / 2^zoom` degrees. This needs checking against real Street View once:

1. Host a game with `?debug` added to the URL (for example `https://mrmg.github.io/groupguessr/?debug`).
2. Yellow ticks mark compass directions on the horizon; blue dots mark 30° above and below it.
3. Point at a sharp feature (a window corner, a sign) and press **M** to drop a red marker there. Drop two or three, some near the edges of the screen.
4. Drag to pan left, right, up and down. The markers should stay on their features.
5. Zoom in and out (scroll or +/−). The markers should still stay put.
6. If the markers slide away from the centre when you zoom in (or towards it), press **[** or **]** to shrink or grow the field-of-view scale until they hold still at every zoom level, then note the `scale` value in the panel. **0** resets it, **C** clears markers.

If a scale other than 1.000 is needed, set `DEFAULT_FOV_SCALE` in `src/geo/calibration.ts` to that value. If no single value works across zoom levels, the zoom → FOV formula itself needs changing in that file.
