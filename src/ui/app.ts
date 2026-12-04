/**
 * Switches screens with the game phase: lobby street → Street View round →
 * reveal → … → final results → lobby. Street View and the map are created the
 * first time they're needed and then reused for the rest of the session.
 * The top-left GroupGuessr + Achievements bar, bottom-left chat, and sound
 * engine live here so they carry seamlessly across every screen.
 */
import { SoundEngine } from '../audio/sounds';
import { GAME_ONLY_ACHIEVEMENTS, type AchievementId } from '../game/achievements';
import type { GameClient } from '../game/client';
import type { Phase } from '../game/protocol';
import { el } from '../util/dom';
import { achievementPopover } from './achievement-popover';
import { AppBar } from './app-bar';
import { ChatBox } from './chat-box';
import { GameScreen } from './game-screen';
import { LobbyScreen, type LobbyHostControls } from './lobby-screen';
import { ResultsOverlay } from './results';
import { WorldMap } from './world-map';

export interface AppOptions {
  client: GameClient;
  debug: boolean;
  /** Present for the host only. */
  host: (LobbyHostControls & { next: () => Promise<void>; toLobby: () => void }) | null;
  sounds?: SoundEngine;
}

export class App {
  readonly sounds: SoundEngine;
  readonly appBar: AppBar;
  readonly chat: ChatBox;
  private lobby: LobbyScreen;
  private game: GameScreen | null = null;
  private map: WorldMap | null = null;
  private results: ResultsOverlay;
  private ended = false;
  private shownRound: string | null = null;
  private lastPhase: Phase;
  private knownLocked: Set<string>;
  private achievementSoundTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private root: HTMLElement,
    private opts: AppOptions,
  ) {
    root.replaceChildren();
    const { client, host } = opts;
    this.sounds = opts.sounds ?? new SoundEngine();
    this.lastPhase = client.phase;
    this.knownLocked = new Set(client.locked);

    this.lobby = new LobbyScreen(root, client, host);
    this.results = new ResultsOverlay(root, {
      client,
      isHost: !!host,
      map: () => this.worldMap(),
      onNext: host?.next,
      onLobby: host?.toLobby,
    });
    this.appBar = new AppBar(root, {
      client,
      inviteLink: host?.inviteLink ?? null,
    });
    this.chat = new ChatBox(client, { className: 'hud chip app-chat', sounds: this.sounds });
    root.append(this.chat.root);

    client.on('welcome', () => {
      this.knownLocked = new Set(client.locked);
      this.lastPhase = client.phase;
    });
    client.on('locked', () => this.onLockedChanged());
    client.on('phase', () => this.sync(true));
    this.sync(false);
  }

  private worldMap(): WorldMap {
    return (this.map ??= new WorldMap());
  }

  private gameScreen(): GameScreen {
    return (this.game ??= new GameScreen(this.root, {
      client: this.opts.client,
      debug: this.opts.debug,
      map: this.worldMap(),
      sounds: this.sounds,
    }));
  }

  private onLockedChanged(): void {
    const c = this.opts.client;
    if (c.phase !== 'round') {
      this.knownLocked = new Set(c.locked);
      return;
    }
    const added = [...c.locked].filter((id) => !this.knownLocked.has(id));
    const selfUnlocked = c.you !== null && this.knownLocked.has(c.you) && !c.locked.has(c.you);
    this.knownLocked = new Set(c.locked);

    if (added.length > 0) {
      const selfLocked = c.you !== null && added.includes(c.you);
      this.sounds.playPinLock(selfLocked);
    } else if (selfUnlocked) {
      this.sounds.playPinUnlock();
    }
  }

  /** Pulse the top-left achievements badge and play the unlock chime when you earn awards. */
  notifyPersonalUnlocks(ids: readonly AchievementId[], playSound: boolean, soundDelayMs = 280): void {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    this.appBar.pulseUnlock(unique);
    if (playSound) {
      clearTimeout(this.achievementSoundTimer);
      this.achievementSoundTimer = setTimeout(() => {
        if (!this.ended) this.sounds.playAchievement(unique.length);
      }, soundDelayMs);
    }
  }

  private sync(announce: boolean) {
    if (this.ended) return;
    const c = this.opts.client;
    const prevPhase = this.lastPhase;
    this.lastPhase = c.phase;

    switch (c.phase) {
      case 'lobby':
        this.sounds.stopHurryUp();
        clearTimeout(this.achievementSoundTimer);
        achievementPopover.close(true);
        this.knownLocked.clear();
        this.results.hide();
        this.game?.hide();
        this.shownRound = null;
        this.lobby.show();
        break;
      case 'round': {
        clearTimeout(this.achievementSoundTimer);
        achievementPopover.close(true);
        this.appBar.setOpen(false);
        this.lobby.hide();
        this.results.hide();
        const g = this.gameScreen();
        const key = c.round ? `${c.round.index}:${c.round.panoId}` : null;
        if (key !== this.shownRound) {
          this.shownRound = key;
          this.knownLocked = new Set(c.locked);
          this.sounds.stopHurryUp();
          if (announce) this.sounds.playRoundStart();
          g.startRound();
        }
        g.show(true);
        break;
      }
      case 'reveal': {
        this.sounds.stopHurryUp();
        const freshReveal = announce && prevPhase === 'round';
        if (freshReveal) this.sounds.playRoundEnd();
        this.lobby.hide();
        // Late joiners arriving mid-reveal have no Street View yet; the map alone is enough.
        this.game?.show(false);
        if (c.reveal) {
          this.results.showReveal(c.reveal, freshReveal);
          if (freshReveal && c.you) {
            const mine = c.reveal.earned.filter((e) => e.player === c.you).map((e) => e.id);
            this.notifyPersonalUnlocks(mine, true, 280);
          }
        }
        break;
      }
      case 'final': {
        this.sounds.stopHurryUp();
        const freshFinal = announce && prevPhase !== 'final';
        if (freshFinal) this.sounds.playFinalResults();
        this.lobby.hide();
        this.game?.show(false);
        if (c.final) {
          this.results.showFinal(c.final, freshFinal);
          if (freshFinal && c.you) {
            const myGameAwards = c.final.earned
              .filter((e) => e.player === c.you && GAME_ONLY_ACHIEVEMENTS.has(e.id))
              .map((e) => e.id);
            this.notifyPersonalUnlocks(myGameAwards, true, 340);
          }
        }
        break;
      }
    }
  }

  /** Stop and show a full-screen message. */
  end(message: string): void {
    if (this.ended) return;
    this.ended = true;
    this.sounds.stopHurryUp();
    clearTimeout(this.achievementSoundTimer);
    achievementPopover.close(true);
    this.appBar.setVisible(false);
    this.chat.setVisible(false);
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
