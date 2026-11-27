# GroupGuessr Milestone 2 (Game Loop + Lobby) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the cursor spike into a full game: lobby (roster, chat, settings, walkable 3D street with live cursors), rounds starting on roads, a guess map with shared map cursors and private pins, timer, reveal, scoring, final results, and back to the lobby.

**Architecture:** The host's `Hub` becomes a phase state machine (`lobby → round → reveal → … → final → lobby`) with an injected clock, timer and location picker so it stays unit-testable. Pure `scoring.ts` computes distances, points, team midpoint and standings. The UI switches between a persistent lobby stage and a persistent game stage (one `StreetViewPanorama` and one `google.maps.Map` per session, reused). The lobby street and Street View both implement `Viewer`, so the existing cursor overlay works in both.

**Tech stack:** as milestone 1, plus `google.maps.Map`, `OverlayView`, `Polyline`.

User requests folded in (2026-11-27, after the office test of milestone 1): start on roads not plazas; click a name tag in the scene to jump to that player; lobby with chat and settings (rounds, round time); a "miles away, lowest wins" scoring option; return everyone to the lobby after the final results; stretch: walkable 3D lobby street with cursors (ported from the mock).

## Decisions

- Settings (host, lobby only): rounds 1–10 (default 5); round time off / 1 / 2 / 3 / 5 min (default 2); scoring `points` (5000·e^(−km/2000), highest total wins), `miles` (total miles away, lowest wins; no pin counts as 12,450 miles, half way round the world), `team` (the midpoint of everyone's pins is scored with points; individual distances still shown).
- Distances in the UI are miles (UK team).
- Round location: random seed from `src/data/seeds.json`, jittered up to 20 km, `getPanorama({radius: 5000, sources: [GOOGLE, OUTDOOR], preference: NEAREST})`. Accept only panoramas that look like roads: at least 2 links and at least one link with a road description. Up to 12 tries; if nothing passes the road check, use the first valid panorama. Start heading = first link's heading.
- Pins go to the host only. The host broadcasts who has locked in (ids), never pins, until the reveal.
- Round ends when every connected player has locked in, or at the deadline (host checks on a 500 ms interval and on every incoming message, so a throttled background tab still ends rounds). Unlocked pins count; no pin scores 0 / 12,450 miles.
- Timer: host sends `remainingMs`; clients set a local deadline, so clock skew doesn't matter.
- Late joiners can join at any phase; the welcome carries the phase snapshot and they play the current round.
- Chat: lobby and results screens; host keeps the last 50 lines for late joiners; 200 characters per line.
- Clicking a cursor's name tag jumps to that player's spot (Street View: their pano id, falling back to the nearest pano to their position; lobby: nearest street node). Roster click still turns to face them.
- Billing: one `StreetViewPanorama` and one `google.maps.Map` per player per session, both reused across rounds (README updated).

## Tasks

1. **Scoring (TDD)** `src/game/scoring.ts`: `kmToMiles`, `pointsForKm`, `geoMidpoint`, `scoreRound(answer, pins, mode)`, `standings(rounds, mode)`.
2. **Protocol v2 (TDD)**: `Settings`, `Phase`, `RoundInfo`, `RoundResult`, `RevealInfo`, `FinalInfo`, `ChatLine`; `PlayerState.mapCursor`; ToHost `pin`, `chat`; FromHost `settings`, `lobby`, `round`, `locked`, `reveal`, `final`, `chat`; welcome carries the phase snapshot.
3. **Hub phases (TDD)** with fake clock/timer/picker: settings, start, pins privacy, lock-in end, deadline end, disconnect re-check, reveal contents, next round, final, back to lobby, late joiner snapshot, chat history cap.
4. **Client v2**: phase, settings, round with local deadline, locked ids, reveal, final, chat, events.
5. **Location picker** `src/game/locations.ts` (+ pure jitter/road-check helpers with tests) and the seed list (delegated to Mistral, verified).
6. **Lobby scene** `src/lobby/street-scene.ts` (delegated to Codex, verified against the projection).
7. **UI**: screen controller; lobby screen (scene, roster, chat, settings, invite, start); round HUD (round x/y, timer); guess map (grow on hover, pin, guess/lock/undo, others' map cursors); reveal overlay (map, answer, pins, lines, table, host Next); final overlay (standings, host Back to lobby); clickable name tags.
8. **Browser checks** with the Maps stub extended (Map, OverlayView, Polyline), local + PeerJS.
9. **Independent review** (Codex/Muse) of hub/scoring/protocol changes; fix confirmed findings.
10. **Docs + deploy**: README (how to play, scoring, billing note), push, watch the Pages run, live check.
