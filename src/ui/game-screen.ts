/** The in-game screen: full-bleed Street View with the cursor overlay and HUD on top. */
import { directionTo } from '../geo/cursor-model';
import type { GameClient } from '../game/client';
import { el } from '../util/dom';
import { CursorOverlay } from './cursor-overlay';
import { DebugOverlay } from './debug-overlay';
import { Hud } from './hud';
import { SelfAim } from './self-aim';
import { StreetView } from './streetview';

export interface GameScreenOptions {
  client: GameClient;
  isHost: boolean;
  inviteLink: string | null;
  debug: boolean;
  onNewSpot?: () => Promise<void>;
}

export class GameScreen {
  readonly sv: StreetView;
  readonly hud: Hud;
  private overlay: CursorOverlay;
  private aim: SelfAim;
  private debug: DebugOverlay | null = null;
  private stage: HTMLDivElement;
  private raf = 0;
  private last = performance.now();
  private lastRoster = 0;
  private ended = false;

  constructor(
    root: HTMLElement,
    private opts: GameScreenOptions,
  ) {
    const { client } = opts;
    root.replaceChildren();
    const svEl = el('div', { class: 'sv' });
    this.stage = el('div', { class: 'stage' }, svEl);
    root.append(this.stage);

    this.sv = new StreetView(svEl);
    this.overlay = new CursorOverlay(this.stage, this.sv, client);
    this.aim = new SelfAim(this.stage, this.sv, (s) => client.sendState(s));
    if (opts.debug) this.debug = new DebugOverlay(this.stage, this.sv, this.aim);

    this.hud = new Hud(this.stage, {
      isHost: opts.isHost,
      inviteLink: opts.inviteLink,
      onNewSpot: opts.onNewSpot && (() => void this.newSpot()),
      onFace: (id) => this.face(id),
      onZoom: (d) => this.sv.zoomBy(d),
      onNorth: () => this.sv.setPov(0, 0),
    });

    this.sv.onStatus((status) => {
      if (status !== 'OK') this.hud.toast('Street View could not load this spot.');
    });
    this.sv.onMoved(() => this.aim.tick());

    const goToStart = () => {
      if (client.start) this.sv.setPano(client.start.panoId, 0);
    };
    client.on('start', goToStart);
    goToStart();

    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private async newSpot() {
    this.hud.setBusy(true);
    try {
      await this.opts.onNewSpot?.();
    } catch (e) {
      this.hud.toast(e instanceof Error ? e.message : 'Could not find a new spot.');
    } finally {
      this.hud.setBusy(false);
    }
  }

  private face(id: string) {
    const place = this.sv.place();
    const subject = this.overlay.subject(id);
    if (!place || !subject) return;
    const d = directionTo(place, subject);
    this.sv.setPov(d.heading, Math.max(-60, Math.min(60, d.pitch)));
  }

  private frame(now: number) {
    if (this.ended) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.aim.tick();
    this.overlay.frame(dt);
    this.debug?.frame();
    this.hud.setHeading(this.sv.view().heading);
    if (now - this.lastRoster > 250) {
      this.lastRoster = now;
      const c = this.opts.client;
      this.hud.updateRoster(c.roster, c.you, this.overlay.distances, (id) => c.states.has(id));
    }
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Stop the game and show a full-screen message. */
  end(message: string): void {
    if (this.ended) return;
    this.ended = true;
    cancelAnimationFrame(this.raf);
    const again = el('button', { class: 'primary', type: 'button', text: 'Back to the start' });
    again.addEventListener('click', () => {
      location.hash = '';
      location.reload();
    });
    this.stage.append(el('div', { class: 'ended' }, el('div', { class: 'card' }, el('p', { text: message }), again)));
  }
}
