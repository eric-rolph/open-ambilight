import { describe, expect, it } from 'vitest';
import { measure, type Visual } from '../referenceMetrics';
import { pickShots, shotChanges } from '../referenceShots';

// Exercise real camera-space measurements, including the tensor, hue bins,
// and aliasing as a narrow light crosses the 6 × 4 cell boundaries.
function picture(color: (x: number) => number[]) {
  const w = 120,
    h = 24;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...color(i % w), 255], i * 4);
  return measure(data, w, h);
}
function beam(start: number, rgb = [240, 160, 80], offset = 0) {
  return picture((x) => rgb.map((value) => offset + (x >= start && x < start + 16 ? value : 0)));
}
function scan(frames: Visual[], hz = 2) {
  return frames.map((visual, i) => ({ visual, time: 42 + i / hz }));
}
const left = beam(0),
  right = beam(100),
  blue = beam(100, [20, 100, 240]);
const dark = picture(() => [0, 0, 0]);
const flash = picture(() => [255, 255, 255]);
const cuts = (samples: ReturnType<typeof scan>) =>
  shotChanges(samples)
    .filter((c) => c.cut)
    .map((c) => c.index);

describe('Evidence of shot changes', () => {
  it('reports one indexed, bounded, explained observation per sample without changing the input', () => {
    expect(shotChanges([])).toEqual([]);
    const samples = scan([left, left, right, right, dark, flash]);
    const before = structuredClone(samples);
    const result = shotChanges(samples);
    expect(result).toHaveLength(samples.length);
    expect(result[0]).toMatchObject({ index: 0, cut: false, confidence: 0 });
    for (const [i, change] of result.entries()) {
      expect(change.index).toBe(i);
      expect(change.confidence).toBeGreaterThanOrEqual(0);
      expect(change.confidence).toBeLessThanOrEqual(1);
      expect(change.reason.trim().length).toBeGreaterThan(0);
    }
    expect(samples).toEqual(before);
  });

  it('locates sustained abrupt reframing even when neither brightness nor palette changes', () => {
    for (const hz of [1, 2, 8, 24, 60]) {
      const count = Math.max(2, hz / 2);
      const run = (v: Visual) => Array<Visual>(count).fill(v);
      const samples = scan([...run(left), ...run(right), ...run(beam(0, [40, 40, 180]))], hz);
      expect(cuts(samples)).toEqual([count, count * 2]);
      expect(shotChanges(samples)[count].confidence).toBeGreaterThan(0.7);
    }
  });

  it('rejects hue changes, gain, black-level shifts and blackouts with no new composition', () => {
    const ramp = [0, 10, 50, 100, 180, 255, 130, 50, 20, 0].map((v) => beam(0, [v, v, v]));
    expect(cuts(scan([...ramp, left, beam(0, [40, 80, 200], 32), beam(0, [20, 50, 100]), left]))).toEqual([]);
    expect(cuts(scan([left, left, flash, flash, right, right, dark, blue, blue]))).toEqual([]);
  });

  it('rejects a gradual dissolve between two otherwise dissimilar compositions', () => {
    const fade = Array.from({ length: 9 }, (_, i) =>
      picture((x) => {
        const ratio = x < 16 ? 1 - i / 8 : x >= 100 ? i / 8 : 0;
        return [240 * ratio, 160 * ratio, 80 * ratio];
      }),
    );
    expect(cuts(scan([left, ...fade, right], 8))).toEqual([]);
  });

  it('protects both sides of a one-sample flash and brief multi-frame bursts at higher rates', () => {
    for (const hz of [1, 2, 24, 60]) {
      const burst = Array<Visual>(Math.max(1, Math.round(0.08 * hz))).fill(blue);
      const samples = scan([left, left, ...burst, left, left], hz);
      expect(cuts(samples)).toEqual([]);
      expect(shotChanges(samples)[2].reason).toMatch(/return/i);
    }
  });

  it('distinguishes a steady sweep from edits across cell boundaries, including irregular sample times', () => {
    for (const step of [5, 10, 20, 25, 50]) {
      const sweep = Array.from({ length: 100 / step + 1 }, (_, i) => beam(step * i));
      expect(cuts(scan([left, ...sweep, right]))).toEqual([]);
    }
    const varying = [0, 13, 37, 60, 67, 100].map((x) => ({ time: 5 + x / 25, visual: beam(x) }));
    expect(cuts(varying)).toEqual([]);
  });

  it('requires an ordered nearby observation to confirm a new shot', () => {
    expect(cuts(scan([left, left, right]))).toEqual([]);
    expect(cuts(scan([left, left, right, right], 0.2))).toEqual([]);
    for (const times of [
      [1, 2, 2, 3],
      [1, 2, 5, 6],
      [1, 2, 3, 6],
      [1, 2, 3, 2],
    ]) {
      const samples = scan([left, left, right, right]);
      times.forEach((time, i) => (samples[i].time = time));
      expect(cuts(samples)).toEqual([]);
    }
  });

  it('does not confirm an apparent change during the last or first few milliseconds of a scan', () => {
    const hold = Array<Visual>(15).fill(right);
    expect(cuts(scan([left, left, ...hold], 60))).toEqual([]);
    expect(cuts(scan([...hold, left, left], 60))).toEqual([]);
    expect(cuts(scan([...hold, left, left], 2))).toEqual([hold.length]);
  });
});

describe('Selecting lighting moments across edits', () => {
  it('retains the clip origin, bounds the count and never fills spare slots with identical frames', () => {
    expect(pickShots([], [], 3)).toEqual([]);
    expect(pickShots(scan([left]), [], 2)).toEqual([0]);
    expect(pickShots(scan([left, right]), [], 0)).toEqual([]);
    expect(pickShots(scan([left, right]), [], 1)).toEqual([0]);
    expect(pickShots(scan([left, left, left, left]), [], 4)).toEqual([0]);
  });

  it('ignores new camera angles alone while respecting a manual choice to keep within-shot movement', () => {
    const clip = scan([left, left, right, right, right]);
    const flags = shotChanges(clip).map((c) => c.cut);
    expect(flags[2]).toBe(true);
    expect(pickShots(clip, flags, 4)).toEqual([0]);
    flags[2] = false;
    expect(pickShots(clip, flags, 4)).toEqual([0, 2]);
  });

  it('avoids fast cutaways and waits for the incoming shot to settle at different rates', () => {
    for (const hz of [10, 60]) {
      const run = (v: Visual, seconds: number) => Array<Visual>(Math.round(hz * seconds)).fill(v);
      const clip = scan([...run(left, 1), ...run(flash, 0.3), ...run(blue, 1)], hz);
      const flags = clip.map((_, i) => i === hz || i === Math.round(hz * 1.3));
      const picks = pickShots(clip, flags, 4);
      expect(picks).toHaveLength(2);
      expect(picks[0]).toBe(0);
      expect(picks[1]).toBeGreaterThanOrEqual(Math.round(hz * 1.4));
      expect(clip[picks[1]].visual).toBe(blue);
    }
  });

  it('retains a real lighting pulse and its return without creating movement at the next camera edit', () => {
    const clip = scan([left, left, flash, left, left, right, right, right]);
    expect(
      pickShots(
        clip,
        clip.map((_, i) => i === 5),
        6,
      ),
    ).toEqual([0, 2, 3]);
    expect(pickShots(clip, [], 2)).toEqual([0, 2]);
  });

  it('returns distinct chronological indices within the requested cue budget on a full scan', () => {
    const clip = scan(
      Array.from({ length: 900 }, (_, i) => [left, flash, right, blue, dark][i % 5]),
      60,
    );
    const flags = clip.map((_, i) => i % 90 === 0);
    const indices = pickShots(clip, flags, 16);
    expect(indices).toHaveLength(16);
    expect(indices[0]).toBe(0);
    expect(indices).toEqual([...new Set(indices)].sort((a, b) => a - b));
    expect(indices.slice(1).every((i) => !flags[i] && i < clip.length)).toBe(true);
  });
});
