import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import type { AudioAnalysisFrame } from '../../types';
import { Listener, pulse } from '../listen';
import type { Moment } from '../songScan';

// Feed one 20 ms frame at a time, with no synthetic "drop" or "build" labels.
const levels = (bass: number, overall: number, treble: number): AudioAnalysisFrame => ({
  ...EMPTY_AUDIO_ANALYSIS,
  active: true,
  bass,
  overall,
  treble,
  bands5: [bass, bass, overall, overall, treble],
});
const silence = levels(0, 0, 0);
function pump(t: number) {
  const hit = Math.exp(-6 * (t % 0.5));
  return levels(0.19 + 0.75 * hit, 0.34 + 0.34 * hit, 0.26 + 0.08 * hit);
}
function phrase(t: number, gap = true) {
  if (t < 8 || t >= 14) return pump(t);
  if (gap && t >= 13.68) return silence;
  const progress = (t - 8) / 6;
  return levels(0.06, 0.33 + 0.12 * progress, 0.25 + 0.65 * progress);
}
function spectrum(a: AudioAnalysisFrame): number[] {
  const bins = Array<number>(256).fill(0);
  bins.fill(Math.round(255 * (a.bass / 1.72 + 0.12)), 1, 3);
  bins.fill(Math.round(255 * a.overall * 0.41), 3, 15);
  bins.fill(Math.round((255 * a.treble) / 2.65), 15, 92);
  return bins;
}

type Input = (time: number) => AudioAnalysisFrame;
function listen(source: Input, seconds: number, raw?: (a: AudioAnalysisFrame) => number[], repeated = false) {
  const listener = new Listener(),
    events: Moment[] = [];
  for (let i = 0; i < seconds * 50; i++) {
    const t = i / 50,
      a = source(t),
      bins = raw?.(a);
    const event = listener.update(a, t, bins);
    if (event) events.push(event);
    if (repeated) {
      const echo = listener.update(a, t + 0.007, bins);
      if (echo) events.push(echo);
    }
  }
  const drops = events.filter((e) => e.scene === 'drop' || e.scene === 'finale');
  return { listener, events, drops };
}

describe('live pulse estimation', () => {
  it.each([82, 98, 120, 128, 136, 164])('recovers %i BPM through jitter and occasional missing attacks', (bpm) => {
    const onsets = Array.from({ length: 20 }, (_, i) => (i * 60) / bpm + 0.006 * Math.sin(i * 3.86)).filter(
      (_, i) => i % 7 !== 3,
    );
    expect(Math.abs(pulse(onsets) - bpm)).toBeLessThanOrEqual(1);
    expect(Math.abs(pulse(onsets.flatMap((t) => [t, t + 0.008])) - bpm)).toBeLessThanOrEqual(1);
  });

  it('withholds a tempo for short, coincident, and irregular unmetered input', () => {
    expect(pulse([])).toBe(0);
    expect(pulse([0, 0.5, 1])).toBe(0);
    expect(pulse(Array(10).fill(2))).toBe(0);
    // Fixed irregular gaps. No repeatable beat grid.
    expect(
      pulse([
        0.242, 0.738, 1.763, 2.416, 2.939, 3.598, 3.995, 5.092, 6.198, 6.763, 7.522, 8.632, 9.555, 10.557, 11.096,
        11.551, 12.478, 12.89, 13.647,
      ]),
    ).toBe(0);
  });
});

describe('causal live direction', () => {
  it('locks beat phase to the live pickup and releases stale beat estimates', () => {
    const source = (t: number) => pump(t + 0.3);
    const { listener } = listen(source, 12);
    expect(listener.bpm).toBe(120);
    expect(Math.cos(listener.beatAt(12.2)! * Math.PI * 2)).toBeGreaterThan(0.92);
    expect(listener.beatAt(28)).toBeUndefined();
  });
  it('evolves sustained melodic passages without inserting bass returns', () => {
    const { events, drops } = listen((t) => levels(0.02, 0.35, t < 14 ? 0.21 : 0.32), 44);
    expect(events.filter((e) => e.scene === 'breakdown').length).toBeGreaterThanOrEqual(3);
    expect(drops).toHaveLength(0);
  });
  it('lets an established steady pump trade phrases without inventing drops', () => {
    const { listener, events, drops } = listen(pump, 45);
    expect(drops).toHaveLength(0);
    expect(events.some((e) => e.scene === 'build' || e.scene === 'suspense')).toBe(false);
    expect(events.filter((e) => e.scene === 'groove').length).toBeGreaterThanOrEqual(2);
    expect(listener.bpm).toBe(120);
  });

  it('keeps a regular kick under bright percussion out of the drop detector', () => {
    // A short kick with a gated tail leaves a real gap before every new onset.
    // Tension from syncopated upper percussion alone cannot make that gap a drop.
    const loop: Input = (t) => {
      const age = t % 0.5;
      const hit = age < 0.22 ? Math.exp(-5 * age) : 0;
      const a = levels(0.025 + 0.92 * hit, 0.045 + 0.73 * hit, 0.18 + 0.35 * Math.exp(-16 * (t % 0.25)));
      a.buildTension = t % 8 > 3 ? 0.85 : 0.2;
      return a;
    };
    const { events, drops } = listen(loop, 32);
    expect(drops).toHaveLength(0);
    expect(events.filter((m) => m.scene === 'suspense' || m.scene === 'build')).toHaveLength(0);
  });

  it('does not interpret missing frames from a throttled tab as a musical break', () => {
    const listener = new Listener();
    const events = [];
    for (let t = 0; t < 24; t++) {
      const level = t % 2 ? levels(0.05, 0.18, 0.18) : levels(0.96, 0.7, 0.2);
      const result = listener.update(level, t);
      if (result) events.push(result.scene);
    }
    expect(events).not.toContain('drop');
    expect(events).not.toContain('finale');
  });

  it('recognizes a pitched riser over exposed midrange before the kick returns', () => {
    const source = (t: number) =>
      t < 8 || t >= 14
        ? { ...pump(t), treble: 0.01 }
        : t >= 13.55
          ? silence
          : levels(0.01, 0.16, 0.035 + 0.014 * (t - 8));
    const { events, drops } = listen(source, 18);
    expect(events.some((m) => m.scene === 'build' && m.time > 8 && m.time < 13.55)).toBe(true);
    expect(drops.map((m) => m.time)).toEqual([14]);
  });

  it('never promotes regular, widely separated kick tails into drop cues', () => {
    const sparse: Input = (t) =>
      levels(
        0.06 + 0.91 * Math.exp(-18 * (t % 0.5)),
        0.18 + 0.52 * Math.exp(-14 * (t % 0.5)),
        0.18 + 0.06 * Math.exp(-3 * (t % 0.25)),
      );
    const { listener, drops } = listen(sparse, 36);
    expect(listener.bpm).toBe(120);
    expect(drops).toHaveLength(0);
  });

  it.each([false, true])('releases a real rise on the first returning bass attack (gap = %s)', (gap) => {
    const { listener, events, drops } = listen((t) => phrase(t, gap), 14);
    expect(drops).toHaveLength(0);
    expect(events.some((e) => e.scene === 'build' && e.time >= 8 && e.time < 13.68)).toBe(true);
    if (gap) {
      expect(listener.scene.scene).toBe('suspense');
      expect(listener.scene.time).toBeGreaterThanOrEqual(13.68);
    }
    const release = listener.update(pump(14), 14);
    expect(release).toMatchObject({ scene: 'drop', time: 14 });
    expect(listener.impact).toBe(1);
    for (let i = 1; i <= 200; i++) {
      const t = 14 + i / 50;
      const next = listener.update(pump(t), t);
      if (next && ['drop', 'finale'].includes(next.scene)) drops.push(next);
    }
    expect(drops).toHaveLength(0);
    expect(listener.impact).toBeLessThan(0.01);
  });

  it('does not count near-duplicate reads as new attacks or move the gap boundary', () => {
    const normal = listen(phrase, 21, spectrum);
    const repeated = listen(phrase, 21, spectrum, true);
    expect(normal.drops.map((e) => e.time)).toEqual([14]);
    expect(normal.events.map((e) => e.scene)).toContain('suspense');
    expect(repeated.events).toEqual(normal.events);
    expect(repeated.listener.bpm).toBe(normal.listener.bpm);
  });

  it('keeps a low input floor quiet even when normalized levels look loud', () => {
    const floor = Array<number>(256).fill(2);
    const { events, listener } = listen(phrase, 20, () => floor);
    expect(events.some((e) => ['build', 'suspense', 'drop', 'finale'].includes(e.scene))).toBe(false);
    expect(listener.bpm).toBe(0);
    expect(listener.energy).toBeLessThan(0.02);
    expect(listen(() => levels(0.04, 0.03, 0.045), 20).drops).toHaveLength(0);
  });

  it('settles on one outro in sustained silence', () => {
    const { events, listener } = listen(() => silence, 20);
    expect(events.map((e) => e.scene)).toEqual(['outro']);
    expect(listener.bpm).toBe(0);
    expect(listener.impact).toBeCloseTo(0, 6);
  });

  it('restarts after an outro without mistaking the quiet history for a new build', () => {
    const { events } = listen((t) => (t > 6 && t < 9 ? silence : pump(t)), 14);
    const resumed = events.filter((e) => e.time >= 9);
    expect(resumed[0]?.scene).toBe('intro');
    expect(resumed.some((e) => ['build', 'suspense', 'drop', 'finale'].includes(e.scene))).toBe(false);
  });

  it('clears a pending build when a long pause becomes an outro', () => {
    const { events } = listen((t) => (t < 13.68 ? phrase(t) : t < 16 ? silence : pump(t)), 21);
    expect(events.some((e) => e.scene === 'outro' && e.time < 16)).toBe(true);
    expect(events.find((e) => e.time >= 16)?.scene).toBe('intro');
    expect(events.some((e) => e.scene === 'drop' || e.scene === 'finale')).toBe(false);
  });
});
