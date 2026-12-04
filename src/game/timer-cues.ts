/**
 * Pure timer cue logic: determines the urgent hurry-up threshold for any round
 * length (~10–16%, exactly 15 s for a 2-minute round) and detects 30-second
 * milestone pings and urgent-zone entry without depending on audio or DOM APIs.
 */

export interface TimerCueUpdate {
  /** True while the clock is inside the red hurry-up window. */
  urgent: boolean;
  /** True on the exact tick the clock enters the urgent window. */
  enteredUrgent: boolean;
  /** True when the clock crosses a 30-second milestone (outside the urgent window). */
  ping: boolean;
  /** True during the final 5 seconds for extra hurry-up intensity. */
  finalSeconds: boolean;
}

/**
 * Hurry-up countdown length in milliseconds for a given round duration.
 * Scales smoothly with round length (~12%, rounded to 5 s, clamped to 10–30 s):
 *   60 s → 10 s · 120 s → 15 s · 180 s → 20 s · 300 s → 30 s.
 * Returns 0 when there is no time limit.
 */
export function urgentThresholdMs(roundSeconds: number): number {
  if (roundSeconds <= 0) return 0;
  const rounded = Math.round((roundSeconds * 0.12) / 5) * 5;
  const clamped = Math.min(30, Math.max(10, rounded));
  const secs = Math.min(Math.floor(roundSeconds / 2), clamped);
  return Math.max(0, secs) * 1000;
}

export class TimerCueTracker {
  private roundSeconds = 0;
  private thresholdMs = 0;
  private lastSecond: number | null = null;
  private wasUrgent = false;

  /** Start tracking a fresh round with the given time limit (0 = no limit). */
  reset(roundSeconds: number): void {
    this.roundSeconds = Math.max(0, roundSeconds);
    this.thresholdMs = urgentThresholdMs(this.roundSeconds);
    this.lastSecond = null;
    this.wasUrgent = false;
  }

  /** Advance with the current remaining milliseconds and report which cues should fire. */
  update(remainingMs: number | null): TimerCueUpdate {
    if (remainingMs === null || this.roundSeconds <= 0) {
      this.wasUrgent = false;
      this.lastSecond = null;
      return { urgent: false, enteredUrgent: false, ping: false, finalSeconds: false };
    }

    const sec = Math.ceil(remainingMs / 1000);
    const urgent = remainingMs > 0 && remainingMs <= this.thresholdMs;
    const finalSeconds = remainingMs > 0 && remainingMs <= 5_000;
    const enteredUrgent = urgent && !this.wasUrgent;

    let ping = false;
    if (this.lastSecond !== null && sec < this.lastSecond && !urgent && sec > 0) {
      // Check if we crossed or landed on any 30-second boundary between lastSecond-1 and sec
      // (excluding the very start of the round and anything inside the urgent threshold).
      const thresholdSec = Math.ceil(this.thresholdMs / 1000);
      const upper = Math.min(this.lastSecond - 1, this.roundSeconds - 1);
      const lower = Math.max(sec, thresholdSec + 1);
      if (lower <= upper) {
        const boundary = Math.floor(upper / 30) * 30;
        if (boundary >= lower && boundary > 0) ping = true;
      }
    }

    this.lastSecond = sec;
    this.wasUrgent = urgent;
    return { urgent, enteredUrgent, ping, finalSeconds };
  }
}
