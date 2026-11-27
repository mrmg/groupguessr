/**
 * Switches screens with the game phase: lobby street → Street View round →
 * reveal → … → final results → lobby. Street View and the map are created the
 * first time they're needed and then reused for the rest of the session.
 */
import type { GameClient } from '../game/client';
import { el } from '../util/dom';
import { GameScreen } from './game-screen';
import { LobbyScreen, type LobbyHostControls } from './lobby-screen';
import { ResultsOverlay } from './results';
import { WorldMap } from './world-map';

export interface AppOptions {
  client: GameClient;
  debug: boolean;
  /** Present for the host only. */
  host: (LobbyHostControls & { next: () => Promise<void>; toLobby: () => void }) | null;
}

export class App {
  private lobby: LobbyScreen;
  private game: GameScreen | null = null;
  private map: WorldMap | null = null;
  private results: ResultsOverlay;
  private ended = false;
  private shownRound: string | null = null;

  constructor(
    private root: HTMLElement,
    private opts: AppOptions,
  ) {
    root.replaceChildren();
    const { client, host } = opts;
    this.lobby = new LobbyScreen(root, client, host);
    this.results = new ResultsOverlay(root, {
      client,
      isHost: !!host,
      map: () => this.worldMap(),
      onNext: host?.next,
      onLobby: host?.toLobby,
    });
    client.on('phase', () => this.sync());
    this.sync();
  }

  private worldMap(): WorldMap {
    return (this.map ??= new WorldMap());
  }

  private gameScreen(): GameScreen {
    return (this.game ??= new GameScreen(this.root, {
      client: this.opts.client,
      inviteLink: this.opts.host?.inviteLink ?? null,
      debug: this.opts.debug,
      map: this.worldMap(),
    }));
  }

  private sync() {
    if (this.ended) return;
    const c = this.opts.client;
    switch (c.phase) {
      case 'lobby':
        this.results.hide();
        this.game?.hide();
        this.shownRound = null;
        this.lobby.show();
        break;
      case 'round': {
        this.lobby.hide();
        this.results.hide();
        const g = this.gameScreen();
        const key = c.round ? `${c.round.index}:${c.round.panoId}` : null;
        if (key !== this.shownRound) {
          this.shownRound = key;
          g.startRound();
        }
        g.show(true);
        break;
      }
      case 'reveal':
        this.lobby.hide();
        // Late joiners arriving mid-reveal have no Street View yet; the map alone is enough.
        this.game?.show(false);
        if (c.reveal) this.results.showReveal(c.reveal);
        break;
      case 'final':
        this.lobby.hide();
        this.game?.show(false);
        if (c.final) this.results.showFinal(c.final);
        break;
    }
  }

  /** Stop and show a full-screen message. */
  end(message: string): void {
    if (this.ended) return;
    this.ended = true;
    this.lobby.hide();
    this.game?.hide();
    const again = el('button', { class: 'primary', type: 'button', text: 'Back to the start' });
    again.addEventListener('click', () => {
      location.hash = '';
      location.reload();
    });
    this.root.append(el('div', { class: 'ended' }, el('div', { class: 'card' }, el('p', { text: message }), again)));
  }
}
