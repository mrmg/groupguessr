# GroupGuessr — AI Agent Guidelines & Architecture

## Mandatory Rule: Screenshot Every UI Update

Whenever you make **any visual, layout, CSS, or interactive UI change** in GroupGuessr:

1. **Always capture and embed screenshots of the final output** in your response so the user can visually review the result and request tweaks.
2. Cover every affected screen and state — including **both Competitive (`points` / `miles`) and Collaborative (`team`) modes** when relevant, plus any interactive states introduced or modified (popovers, banners, expanded map, urgent timer, mobile viewport, etc.).
3. **Inspect every screenshot yourself before replying** to catch overlaps, clipping, contrast issues, or layout regressions and fix them right away.

### How to Capture Screenshots Without a Live Google Maps API Key

Use the dev-only UI preview harness at `mock/ui-preview.html` (backed by `mock/ui-preview.ts`, which renders the **real** production components and `src/styles.css` with a lightweight Natural Earth map + 3D street shim; Vite only bundles `index.html` into `dist/`, so `mock/` adds 0 bytes to production builds):

1. Add or update `?state=<name>` entries in `mock/ui-preview.ts` for any new UI states you want to showcase.
2. Start the dev server in the background: `npx vite --port 5173 --strictPort`
3. Open `/groupguessr/mock/ui-preview.html?state=<name>` in the browser preview (`preview_open` / `preview_navigate`), wait for `body[data-ready="<name>"]`, and capture with `preview_snapshot(save=true)`.
4. Embed the saved PNG paths in your final response using Markdown image syntax: `![Short label](/abs/path/to/screenshot.png)`.
5. Before replying, **close all preview tabs you opened** and **stop the temporary dev server**.

---

## Project Overview & Commands

- **Stack:** Vanilla TypeScript (strict), Vite (`base: '/groupguessr/'`), PeerJS WebRTC star topology (host browser is authoritative `Hub`), Google Maps JavaScript API loaded at runtime via host-supplied API key (never stored in the repo or build).
- **Commands:**
  - `npm test` — Vitest unit tests (`src/**/*.test.ts`)
  - `npm run build` — `tsc && vite build` (always verify both pass before finishing)
  - `npm run dev` — local dev server at `http://localhost:5173/groupguessr/`

---

## Key UI & Game Systems

### Persistent Shell (`src/ui/app.ts`)
- `App` manages screen transitions (`lobby` → `round` → `reveal` → `final` → `lobby`) and owns session-wide chrome so it never unmounts between screens:
  - **Persistent Top-Left Banner (`src/ui/app-bar.ts`):** Single top-left GroupGuessr bar (`z-index: 12`) carried across every screen with the logo, clickable **Achievements (`X/17`)** button (which pulses with a golden `+N` badge when you earn awards and opens the session-scoped **Your achievements** drawer showing unlocked awards with your earn reasons + remaining awards and how to earn them), and the host **Invite** button. Achievements are session-only (reset next session).
  - **Persistent Chat (`src/ui/chat-box.ts`):** Single bottom-left collapsible dock (`z-index: 9`) shared across every screen, with unread badge when minimised, inline sound mute toggle (`gg.muted`), and keyboard isolation so typing never triggers Street View shortcuts. Starts collapsed on narrow phones (`<= 640px`).
  - **Sound Engine (`src/audio/sounds.ts`):** Synthesised Web Audio API effects (zero external audio files):
    - Flagpole-into-ground marker plant (`playPinPlant`) & lock-in (`playPinLock`) + soft undo (`playPinUnlock`).
    - 30-second milestone bell ping (`playTimerPing`) paired with a clock highlight flash (`Hud.flashTimer`).
    - Dynamic red hurry-up countdown & upbeat hurry-up music (`src/game/timer-cues.ts`: ~12% rounded to 5 s, clamped 10–30 s — `10 s / 15 s / 20 s / 30 s` for `1 / 2 / 3 / 5 min`), ducking gently once you lock in.
    - Round start chime (`playRoundStart`), round end chord (`playRoundEnd`), final standings fanfare (`playFinalResults`), personal achievement unlock chime (`playAchievement`), and subtle incoming chat pop (`playChatMessage`).

### Achievements (`src/game/achievements.ts`, `src/ui/app-bar.ts`, `src/ui/achievement-popover.ts`)
- **Definitions & Earn Context:** All 17 achievements define `icon`, `name`, `category`, concise `description`, and fuller `howTo`. When `Hub` awards achievements via `roundAchievements()` / `gameAchievements()`, each `Earned` item (and each session `Badge` on the roster) carries a specific human-readable `detail` explaining *exactly why* that player earned it (e.g. distance, country name, lock-in time, spots explored, teammate name).
- **No Duplicate Banners on Reveal / Final:** Between-rounds reveal (`ResultsOverlay.showReveal`) and Final Results (`ResultsOverlay.showFinal`) show achievements once in the scrollable body (with **Next round** / **See final results** / **Back to the lobby** pinned firmly to the bottom footer so you never scroll to reach the primary action). Newly earned personal cards celebrate in place with a golden sheen sweep, emblem pop, top-left trophy counter pulse, and `playAchievement()` chime.
- **Session Achievements Drawer (`AppBar`):** Accessible from the persistent top-left banner on every screen; lists every award unlocked this session (with your exact earn details) and all remaining locked achievements with full `howTo` rules, plus a clear note that achievements are session-only.
- **Rich Hover & Click Popovers (`achievementPopover`):** Never use native HTML `title` + `cursor: help` for achievements. Every badge in `RosterPanel` (independent `<button class="badge">` triggers, separate from the face-player button) and every `.earned-card` on `ResultsOverlay` opens a viewport-aware animated popover on hover (with instant switching across adjacent badges) and pins open on click/tap (`Esc` or outside click closes). Shared details deduplicate into compact coloured player chips.

### Team Mode Results (`src/ui/results.ts`, `src/ui/world-map.ts`)
- **Converging Midpoint Lines:** On Team mode round reveals, each player's pin connects via a dashed coloured spoke to the shared **Team midpoint** (`teamPinEl`), and a bold white-haloed solid measurement line connects the Team midpoint to the answer flag — visually clarifying that the team's averaged point is what is measured. Head-to-head modes (`points` / `miles`) keep direct player-to-answer lines.
- **Team-First Score Hierarchy:** Both Between-Rounds Reveal and Final Results in Team mode lead with a prominent **Team Score Card** (team points + team distance) and nest individual teammates' distances quietly underneath inside a collapsible breakdown (no individual points or 1st/2nd/3rd rankings). Head-to-head modes keep equal-footing player rows and ranked standings.

### UI & Animation Conventions
- Animate only GPU-composited properties (`transform`, `opacity`) plus light state feedback (`color`, `background-color`, `border-color`); never animate layout properties (`width`, `height`, `top`, `left`) or use `transition: all`.
- Use asymmetric timing (`cubic-bezier(0.22, 1, 0.36, 1)` on enter, faster `ease-out` on exit), gate hover transforms behind `@media (hover: hover) and (pointer: fine)`, and honour `@media (prefers-reduced-motion: reduce)`.
- Never hardcode or commit a Google Maps API key.
