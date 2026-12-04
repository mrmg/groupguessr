/**
 * Synthesised Web Audio API sound effects for GroupGuessr.
 * Zero external audio assets; unlocks automatically on the first user gesture
 * and degrades silently when Web Audio isn't available.
 */

const MUTED_KEY = 'gg.muted';

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(muted: boolean): void {
  try {
    if (muted) localStorage.setItem(MUTED_KEY, '1');
    else localStorage.removeItem(MUTED_KEY);
  } catch {
    /* private mode */
  }
}

export interface HurryUpState {
  /** Whether the local player has already locked in their guess. */
  locked: boolean;
  /** Whether fewer than 5 seconds remain. */
  finalSeconds: boolean;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private _muted = readMuted();
  private listeners = new Set<(muted: boolean) => void>();

  // Hurry-up music loop state
  private hurryTimer: ReturnType<typeof setInterval> | null = null;
  private hurryBus: GainNode | null = null;
  private hurryStep = 0;
  private hurryLocked = false;
  private hurryFinal = false;

  constructor() {
    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.ensureContext();
        if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  setMuted(muted: boolean): void {
    if (this._muted === muted) return;
    this._muted = muted;
    writeMuted(muted);
    if (muted) this.stopHurryUp();
    for (const cb of this.listeners) cb(muted);
  }

  toggleMuted(): boolean {
    this.setMuted(!this._muted);
    return this._muted;
  }

  onMuteChange(cb: (muted: boolean) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Tactile flagpole-into-ground thud + crisp flutter when you place or move your pin. */
  playPinPlant(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.flagPlant(ctx, t, 0.82);
  }

  /** Firm flagpole plant + confirmation accent when someone locks in their marker. */
  playPinLock(isSelf: boolean): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.flagPlant(ctx, t, isSelf ? 1.0 : 0.78);
    // Crisp pole-click / marimba confirmation right after the flag lands.
    if (isSelf) {
      this.tone(ctx, t + 0.045, 784, 0.14, 'triangle', 0.14); // G5
      this.tone(ctx, t + 0.105, 987.77, 0.22, 'triangle', 0.15); // B5
    } else {
      this.tone(ctx, t + 0.05, 587.33, 0.13, 'triangle', 0.11); // D5
      this.tone(ctx, t + 0.105, 739.99, 0.18, 'triangle', 0.11); // F#5
    }
  }

  /** Soft downward pop when undoing a locked guess. */
  playPinUnlock(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(290, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  /** Clean, pleasant bell ping every 30 seconds alongside the timer flash. */
  playTimerPing(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 880, 0.42, 'sine', 0.16); // A5
    this.tone(ctx, t, 1760, 0.24, 'sine', 0.06); // A6 shimmer
    this.tone(ctx, t + 0.06, 1318.5, 0.34, 'sine', 0.08); // E6 fifth
  }

  /** Bright ascending chime when a new round starts so everyone knows it's live. */
  playRoundStart(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    notes.forEach((freq, i) => {
      const at = t + i * 0.075;
      const dur = i === notes.length - 1 ? 0.42 : 0.18;
      this.tone(ctx, at, freq, dur, 'triangle', 0.16);
      this.tone(ctx, at, freq * 2, dur * 0.6, 'sine', 0.045);
    });
  }

  /** Warm resolving chime when a round finishes and the reveal opens. */
  playRoundEnd(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 880, 0.16, 'triangle', 0.14); // A5
    this.tone(ctx, t + 0.09, 739.99, 0.16, 'triangle', 0.14); // F#5
    this.tone(ctx, t + 0.18, 587.33, 0.48, 'triangle', 0.16); // D5
    this.tone(ctx, t + 0.18, 293.66, 0.5, 'sine', 0.11); // D4 root
    this.tone(ctx, t + 0.18, 440, 0.46, 'sine', 0.08); // A4 fifth
  }

  /** Celebratory chord fanfare for the final standings screen. */
  playFinalResults(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    const lead = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    lead.forEach((f, i) => this.tone(ctx, t + i * 0.09, f, i === 3 ? 0.72 : 0.2, 'triangle', 0.15));
    // Warm final C major chord bloom
    const chordAt = t + 0.27;
    this.tone(ctx, chordAt, 261.63, 0.78, 'sine', 0.11); // C4
    this.tone(ctx, chordAt, 392.0, 0.74, 'sine', 0.09); // G4
    this.tone(ctx, chordAt, 659.25, 0.7, 'sine', 0.08); // E5
  }

  /** Sparkling golden chime when the local player unlocks one or more achievements. */
  playAchievement(count = 1): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = count > 1 ? [659.25, 830.61, 987.77, 1318.51, 1661.22] : [659.25, 830.61, 987.77, 1318.51];
    notes.forEach((freq, i) => {
      const at = t + i * 0.062;
      const last = i === notes.length - 1;
      const dur = last ? 0.56 : 0.22;
      this.tone(ctx, at, freq, dur, 'triangle', last ? 0.16 : 0.13);
      // Crystalline high bell sparkle
      this.tone(ctx, at, freq * 2, dur * 0.72, 'sine', last ? 0.065 : 0.04);
    });
    // Warm supporting chord bloom under the peak note
    const peakAt = t + (notes.length - 1) * 0.062;
    this.tone(ctx, peakAt, 329.63, 0.52, 'sine', 0.08); // E4
    this.tone(ctx, peakAt, 493.88, 0.48, 'sine', 0.07); // B4
  }

  /** Very soft bubble pop when another player posts a chat message. */
  playChatMessage(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(740, t + 0.055);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.075);
  }

  /** Start the upbeat hurry-up countdown music loop for the final stretch of a round. */
  startHurryUp(): void {
    if (this._muted || this.hurryTimer !== null) return;
    const ctx = this.ready();
    if (!ctx) return;

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, ctx.currentTime);
    bus.gain.linearRampToValueAtTime(this.hurryTargetGain(), ctx.currentTime + 0.08);
    bus.connect(ctx.destination);
    this.hurryBus = bus;
    this.hurryStep = 0;

    // 16-step (2-bar) lively countdown groove at ~154 BPM (195 ms per 8th note).
    const bassNotes = [146.83, 0, 146.83, 0, 174.61, 0, 196.0, 0, 146.83, 0, 146.83, 0, 110.0, 0, 130.81, 0];
    const leadNotes = [
      587.33, 698.46, 880.0, 698.46, 783.99, 932.33, 880.0, 783.99,
      587.33, 698.46, 880.0, 1046.5, 932.33, 880.0, 783.99, 659.25,
    ];

    const stepTick = () => {
      if (this._muted || !this.ctx || !this.hurryBus) return;
      if (this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const idx = this.hurryStep % 16;
      // Lift up a whole tone in the final 5 seconds for extra "hurry!" urgency.
      const shift = this.hurryFinal ? 1.12246 : 1.0;

      const bass = bassNotes[idx]!;
      if (bass > 0) {
        this.busTone(this.ctx, this.hurryBus, now, bass * shift, 0.16, 'triangle', 0.42);
      }

      const lead = leadNotes[idx]!;
      this.busTone(this.ctx, this.hurryBus, now, lead * shift, 0.11, 'triangle', idx % 2 === 0 ? 0.24 : 0.15);

      // Clockwork woodblock tick on every beat (and every 8th note in the final 5 s).
      if (idx % 2 === 0 || this.hurryFinal) {
        const tickFreq = idx % 4 === 0 ? 1320 : 980;
        this.busTone(this.ctx, this.hurryBus, now, tickFreq * shift, 0.032, 'sine', idx % 4 === 0 ? 0.22 : 0.14);
      }

      this.hurryStep++;
    };

    stepTick();
    this.hurryTimer = setInterval(stepTick, 195);
  }

  /** Adjust hurry-up intensity (ducks gently if you already locked in; intensifies in final 5 s). */
  setHurryUpState(state: HurryUpState): void {
    const changed = this.hurryLocked !== state.locked || this.hurryFinal !== state.finalSeconds;
    this.hurryLocked = state.locked;
    this.hurryFinal = state.finalSeconds;
    if (changed && this.hurryBus && this.ctx) {
      this.hurryBus.gain.setTargetAtTime(this.hurryTargetGain(), this.ctx.currentTime, 0.08);
    }
  }

  /** Stop the hurry-up countdown music loop cleanly. */
  stopHurryUp(): void {
    if (this.hurryTimer !== null) {
      clearInterval(this.hurryTimer);
      this.hurryTimer = null;
    }
    if (this.hurryBus && this.ctx) {
      const bus = this.hurryBus;
      const now = this.ctx.currentTime;
      try {
        bus.gain.cancelScheduledValues(now);
        bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), now);
        bus.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
        setTimeout(() => bus.disconnect(), 90);
      } catch {
        bus.disconnect();
      }
    }
    this.hurryBus = null;
    this.hurryLocked = false;
    this.hurryFinal = false;
  }

  // ---------- synthesis helpers ----------

  private hurryTargetGain(): number {
    return this.hurryLocked ? 0.1 : 0.26;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private ready(): AudioContext | null {
    if (this._muted) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return ctx;
  }

  private whiteNoise(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) return this.noiseBuf;
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    return buf;
  }

  /** Synthesises driving a flagpole into turf: low earth thud + grit crunch + flag flutter. */
  private flagPlant(ctx: AudioContext, t: number, scale: number): void {
    // 1. Low woody / earth thud
    const thud = ctx.createOscillator();
    const thudG = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(175, t);
    thud.frequency.exponentialRampToValueAtTime(48, t + 0.09);
    thudG.gain.setValueAtTime(0.0001, t);
    thudG.gain.linearRampToValueAtTime(0.32 * scale, t + 0.004);
    thudG.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    thud.connect(thudG).connect(ctx.destination);
    thud.start(t);
    thud.stop(t + 0.12);

    // 2. Crisp turf / soil impact transient (bandpass-filtered noise)
    const grit = ctx.createBufferSource();
    grit.buffer = this.whiteNoise(ctx);
    const gritFilter = ctx.createBiquadFilter();
    gritFilter.type = 'bandpass';
    gritFilter.frequency.setValueAtTime(1150, t);
    gritFilter.Q.setValueAtTime(1.3, t);
    const gritG = ctx.createGain();
    gritG.gain.setValueAtTime(0.0001, t);
    gritG.gain.linearRampToValueAtTime(0.24 * scale, t + 0.003);
    gritG.gain.exponentialRampToValueAtTime(0.0001, t + 0.052);
    grit.connect(gritFilter).connect(gritG).connect(ctx.destination);
    grit.start(t);
    grit.stop(t + 0.06);

    // 3. Subtle cloth flutter / pole settle right after planting
    const flap = ctx.createBufferSource();
    flap.buffer = this.whiteNoise(ctx);
    const flapFilter = ctx.createBiquadFilter();
    flapFilter.type = 'bandpass';
    flapFilter.frequency.setValueAtTime(2200, t + 0.025);
    flapFilter.frequency.exponentialRampToValueAtTime(1400, t + 0.09);
    flapFilter.Q.setValueAtTime(2.0, t + 0.025);
    const flapG = ctx.createGain();
    flapG.gain.setValueAtTime(0.0001, t + 0.025);
    flapG.gain.linearRampToValueAtTime(0.08 * scale, t + 0.042);
    flapG.gain.exponentialRampToValueAtTime(0.0001, t + 0.095);
    flap.connect(flapFilter).connect(flapG).connect(ctx.destination);
    flap.start(t + 0.025);
    flap.stop(t + 0.105);
  }

  private tone(ctx: AudioContext, at: number, freq: number, dur: number, type: OscillatorType, gain: number): void {
    this.busTone(ctx, ctx.destination, at, freq, dur, type, gain);
  }

  private busTone(
    ctx: AudioContext,
    dest: AudioNode,
    at: number,
    freq: number,
    dur: number,
    type: OscillatorType,
    gain: number,
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(g).connect(dest);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }
}
