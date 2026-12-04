/**
 * The round screen: full-bleed Street View with cursors, HUD, roster and guess map.
 * Created once per session (one StreetViewPanorama), shown during rounds and
 * underneath the reveal, hidden in the lobby.
 */
import type { SoundEngine } from '../audio/sounds';
import { directionTo } from '../geo/cursor-model';
import type { GameClient } from '../game/client';
import { TimerCueTracker } from '../game/timer-cues';
import { el } from '../util/dom';
import { CursorOverlay } from './cursor-overlay';
import { DebugOverlay } from './debug-overlay';
import { GuessPanel } from './guess-panel';
import { Hud } from './hud';
import { RosterPanel } from './roster-panel';
import { SelfAim } from './self-aim';
import { StreetView } from './streetview';
import type { WorldMap } from './world-map';

export interface GameScreenOptions {
  client: GameClient;
  debug: boolean;
  map: WorldMap;
  sounds?: SoundEngine;
}

const isLobby = (pano: string) => pano.startsWith('lobby:');

export class GameScreen {
  readonly root: HTMLDivElement;
  readonly sv: StreetView;
  readonly hud: Hud;
  readonly guess: GuessPanel;
  private overlay: CursorOverlay;
  private aim: SelfAim;
  private roster: RosterPanel;
  private debug: DebugOverlay | null = null;
  private timerCues = new TimerCueTracker();
  private hurryActive = false;
  private raf = 0;
  private last = performance.now();
  private lastRoster = 0;
  private running = false;
  /** After jumping to someone, face where they're pointing once we arrive. */
  private faceOnArrival: string | null = null;

  constructor(
    parent: HTMLElement,
    private opts: GameScreenOptions,
  ) {
    const { client } = opts;
    const svEl = el('div', { class: 'sv' });
    this.root = el('div', { class: 'stage game-stage' }, svEl);
    this.root.hidden = true;
    parent.append(this.root);

    this.sv = new StreetView(svEl);
    this.overlay = new CursorOverlay(this.root, this.sv, client, {
      accepts: (s) => !isLobby(s.pano),
      onTagClick: (id) => this.goTo(id),
      // Below the round clock at the top, above the guess map and controls at the bottom.
      edgeInsets: { top: 116, bottom: 40 },
    });
    this.aim = new SelfAim(this.root, this.sv, (s) => client.sendState(s));
    this.aim.enabled = false;
    if (opts.debug) this.debug = new DebugOverlay(this.root, this.sv, this.aim);

    this.hud = new Hud(this.root, {
      onZoom: (d) => this.sv.zoomBy(d),
      onNorth: () => this.sv.setPov(0, 0),
    });
    this.roster = new RosterPanel(this.root, client, (id) => this.face(id));
    this.guess = new GuessPanel(
      this.root,
      opts.map,
      client,
      (open, ll) => {
        this.aim.onMap = open;
        // Only team games share where you're pointing on the map; otherwise others just see it's open.
        this.aim.mapCursor = open && client.settings.scoring === 'team' ? ll : null;
        this.aim.tick();
      },
      () => opts.sounds?.playPinPlant(),
    );

    this.sv.onStatus((status) => {
      if (status !== 'OK') this.hud.toast('Street View could not load this spot.');
    });
    this.sv.onMoved(() => {
      this.aim.tick();
      if (this.faceOnArrival) {
        const id = this.faceOnArrival;
        this.faceOnArrival = null;
        // Wait a moment for the new panorama's position to settle.
        setTimeout(() => this.face(id), 150);
      }
    });
  }

  /** A new round: jump to its panorama and reset the guess map. */
  startRound(): void {
    const c = this.opts.client;
    const r = c.round;
    if (!r) return;
    this.stopHurry();
    this.timerCues.reset(c.settings.roundSeconds);
    this.sv.setPano(r.panoId, r.heading);
    this.overlay.clear();
    this.aim.reset();
    this.guess.startRound();
    this.hud.setRound(`Round ${r.index} / ${r.total}`);
    const remaining = c.remainingMs();
    const cue = this.timerCues.update(remaining);
    this.hud.setTimer(remaining, cue.urgent);
  }

  /** Show and run (round or reveal). Sending my state only happens during rounds. */
  show(sendState: boolean): void {
    this.root.hidden = false;
    // Stop the guess map first so a final "off the map" state still goes out.
    if (!sendState) {
      this.guess.stop();
      this.stopHurry();
    }
    this.aim.enabled = sendState;
    if (!this.running) {
      this.running = true;
      this.last = performance.now();
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }
  }

  hide(): void {
    this.root.hidden = true;
    this.aim.enabled = false;
    this.guess.stop();
    this.stopHurry();
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private stopHurry(): void {
    if (this.hurryActive) {
      this.hurryActive = false;
      this.opts.sounds?.stopHurryUp();
    }
  }

  private face(id: string) {
    const place = this.sv.place();
    const subject = this.overlay.subject(id);
    if (!place || !subject) return;
    const d = directionTo(place, subject);
    this.sv.setPov(d.heading, Math.max(-60, Math.min(60, d.pitch)));
  }

  private goTo(id: string) {
    const s = this.opts.client.states.get(id);
    const here = this.sv.place();
    if (!s || isLobby(s.pano)) return;
    if (here?.pano === s.pano) return this.face(id);
    this.faceOnArrival = id;
    this.sv.goTo({ pano: s.pano, latLng: s.latLng });
  }

  private frame(now: number) {
    if (!this.running) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const c = this.opts.client;
    this.aim.tick();
    this.overlay.frame(dt);
    this.guess.frame();
    this.debug?.frame();
    this.hud.setHeading(this.sv.view().heading);
    if (c.round) this.hud.setRound(`Round ${c.round.index} / ${c.round.total}`);
    if (c.phase === 'round') {
      const remaining = c.remainingMs();
      const cue = this.timerCues.update(remaining);
      const here = c.roster.filter((r) => r.connected);
      const lockedCount = here.filter((r) => c.locked.has(r.id)).length;
      const selfLocked = c.you !== null && c.locked.has(c.you);

      this.hud.setTimer(remaining, cue.urgent);
      this.hud.setLocked(lockedCount, here.length, cue.urgent && !selfLocked);

      if (cue.ping) {
        this.hud.flashTimer();
        this.opts.sounds?.playTimerPing();
      }
      if (cue.enteredUrgent) {
        this.hud.flashTimer();
      }
      if (cue.urgent) {
        this.hurryActive = true;
        this.opts.sounds?.startHurryUp();
        this.opts.sounds?.setHurryUpState({ locked: selfLocked, finalSeconds: cue.finalSeconds });
      } else {
        this.stopHurry();
      }
    } else {
      this.stopHurry();
    }
    if (now - this.lastRoster > 250) {
      this.lastRoster = now;
      this.roster.update(this.overlay.distances);
    }
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }
}
