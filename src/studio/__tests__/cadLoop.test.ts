import { describe, expect, it } from 'vitest';
import { cueLoop, loopSeek, markLoop } from '../cadLoop';
import { cadTimeline } from '../cadTimeline';
import { createShow } from '../presets';

describe('cue rehearsal loop', () => {
  it('starts disabled, holds marks through a seek and resets on a new cue or duration', () => {
    const whole = cueLoop(0, 3);
    expect(loopSeek(whole, 2.99, true)).toBeUndefined();
    const marked = markLoop(markLoop(whole, 'start', 1.15), 'end', 2.85);
    expect(cueLoop(0, 3, marked)).toBe(marked);
    expect(cueLoop(1, 3, marked)).toEqual({ ...whole, index: 1 });
    expect(cueLoop(0, 2, marked)).toEqual({ ...whole, duration: 2, end: 2 });
    expect(cueLoop(0, 3)).toEqual(whole);
    expect(() => cueLoop(1, Infinity)).toThrow(/timed cue/);
    expect(() => cueLoop(0, 0)).toThrow(/timed cue/);
  });

  it('resumes inside the marks or seeks exactly to in when scrubbed outside', () => {
    const loop = markLoop(markLoop(cueLoop(8, 200), 'end', 2.85), 'start', 1.15627);
    expect(loop.enabled).toBe(true);
    expect(loopSeek(loop, 1, false)).toBe(1.15627 / 200);
    expect(loopSeek(loop, 1.15627, false)).toBeUndefined();
    expect(loopSeek(loop, 2.84, false)).toBeUndefined();
    expect(loopSeek(loop, 2.85, false)).toBe(1.15627 / 200);
    expect(loopSeek(loop, 3, false)).toBe(1.15627 / 200);
    expect(loopSeek({ ...loop, enabled: false }, 3, true)).toBeUndefined();
  });

  it('wraps on the first tick reaching or crossing out, including sub-frame cues', () => {
    const short = { ...cueLoop(7, 0.009), enabled: true };
    expect(loopSeek(short, 0, false)).toBeUndefined();
    expect(loopSeek(short, 0, true)).toBe(0);
    expect(markLoop(short, 'end', 0.008)).toBe(short);
    const loop = markLoop(cueLoop(0, 4), 'end', 0.1);
    expect(loopSeek(loop, 0.07499, true)).toBeUndefined();
    expect(loopSeek(loop, 0.07499999999999, true)).toBe(0);
    expect(loopSeek(loop, 0.09, true)).toBe(0);
    expect(loopSeek(loop, -1e-12, true)).toBeUndefined();
  });

  it('rejects crossed marks and invalid times without displacing the opposite mark', () => {
    const loop = markLoop(markLoop(cueLoop(2, 100), 'start', 95), 'end', 95.025);
    expect(loop).toMatchObject({ start: 95, end: 95.025 });
    for (const age of [NaN, Infinity, -1, 101]) {
      expect(markLoop(loop, 'start', age)).toBe(loop);
      expect(markLoop(loop, 'end', age)).toBe(loop);
    }
    expect(markLoop(loop, 'start', 95.001)).toBe(loop);
    expect(markLoop(loop, 'end', 95.024)).toBe(loop);
    expect(markLoop(loop, 'start', 96)).toBe(loop);
    expect(markLoop(loop, 'end', 90)).toBe(loop);
    expect(loopSeek(loop, 95, true)).toBe(0.95);
  });

  it('repeats identical ticks of a non-grid fade in the actual synchronized timeline', () => {
    const a = createShow('strip120');
    const b = structuredClone(a);
    b.master = 0;
    const length = a.cues[2].time - a.cues[1].time;
    const loop = markLoop(markLoop(cueLoop(1, length), 'start', 0.133), 'end', 0.208);
    const run = (at: number) => cadTimeline(a, b, 1, { audio: 'clock', sensitivity: 1 }, at);
    let timeline = run(loopSeek(loop, 0, false)!);
    const frames = [];
    for (let i = 0; i < 9; i++) {
      const { age, delta } = timeline.current;
      frames.push({ age, delta });
      const wrap = loopSeek(loop, age, true);
      if (wrap === undefined) timeline.next();
      else timeline = run(wrap);
    }
    expect(frames.slice(0, 3).map(row => row.age.toFixed(3))).toEqual(['0.133', '0.158', '0.183']);
    expect(frames.slice(0, 3)).toEqual(frames.slice(3, 6));
    expect(frames.slice(0, 3)).toEqual(frames.slice(6));
  });
});
