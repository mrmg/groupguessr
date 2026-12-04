import { describe, expect, it } from 'vitest';
import { TimerCueTracker, urgentThresholdMs } from './timer-cues';

describe('urgentThresholdMs', () => {
  it('returns 0 when there is no time limit', () => {
    expect(urgentThresholdMs(0)).toBe(0);
    expect(urgentThresholdMs(-10)).toBe(0);
  });

  it('scales cleanly across all round time choices (~10–16%, 15 s for 2 min)', () => {
    expect(urgentThresholdMs(60)).toBe(10_000);
    expect(urgentThresholdMs(120)).toBe(15_000);
    expect(urgentThresholdMs(180)).toBe(20_000);
    expect(urgentThresholdMs(300)).toBe(30_000);
  });

  it('never exceeds half of a very short custom round', () => {
    expect(urgentThresholdMs(12)).toBe(6_000);
  });
});

describe('TimerCueTracker', () => {
  it('pings every 30 s and enters urgent mode at 15 s in a 2-minute round', () => {
    const tracker = new TimerCueTracker();
    tracker.reset(120);

    // Initial tick at 2:00 should not ping.
    expect(tracker.update(120_000)).toEqual({ urgent: false, enteredUrgent: false, ping: false, finalSeconds: false });
    expect(tracker.update(90_500)).toEqual({ urgent: false, enteredUrgent: false, ping: false, finalSeconds: false });

    // Crossing 1:30 triggers a ping once.
    expect(tracker.update(90_000)).toEqual({ urgent: false, enteredUrgent: false, ping: true, finalSeconds: false });
    expect(tracker.update(89_200)).toEqual({ urgent: false, enteredUrgent: false, ping: false, finalSeconds: false });

    // Crossing 1:00 and 0:30 trigger pings even if frames step over exact seconds.
    expect(tracker.update(59_500)).toEqual({ urgent: false, enteredUrgent: false, ping: true, finalSeconds: false });
    expect(tracker.update(29_800)).toEqual({ urgent: false, enteredUrgent: false, ping: true, finalSeconds: false });

    // Entering the final 15 s triggers urgent + enteredUrgent once.
    expect(tracker.update(15_100)).toEqual({ urgent: false, enteredUrgent: false, ping: false, finalSeconds: false });
    expect(tracker.update(15_000)).toEqual({ urgent: true, enteredUrgent: true, ping: false, finalSeconds: false });
    expect(tracker.update(14_000)).toEqual({ urgent: true, enteredUrgent: false, ping: false, finalSeconds: false });

    // Final 5 s flag turns on cleanly.
    expect(tracker.update(5_000)).toEqual({ urgent: true, enteredUrgent: false, ping: false, finalSeconds: true });

    // Time up clears urgent so hurry-up stops cleanly.
    expect(tracker.update(0)).toEqual({ urgent: false, enteredUrgent: false, ping: false, finalSeconds: false });
  });

  it('does not ping at 0:30 in a 5-minute round because urgent mode starts at 0:30', () => {
    const tracker = new TimerCueTracker();
    tracker.reset(300);
    tracker.update(300_000);
    expect(tracker.update(60_000).ping).toBe(true);
    const at30 = tracker.update(30_000);
    expect(at30.urgent).toBe(true);
    expect(at30.enteredUrgent).toBe(true);
    expect(at30.ping).toBe(false);
  });

  it('stays quiet when there is no time limit', () => {
    const tracker = new TimerCueTracker();
    tracker.reset(0);
    expect(tracker.update(null)).toEqual({ urgent: false, enteredUrgent: false, ping: false, finalSeconds: false });
  });
});
