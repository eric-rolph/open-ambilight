import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { CueStack } from '../cueStack';
import type { Cue, CueTrigger } from '../model';

const timed = (value: number): CueTrigger => ({ kind: 'time', value });
const follow = (value: number): CueTrigger => ({ kind: 'follow', value });
const beats = (value: number): CueTrigger => ({ kind: 'beats', value });
const kick: CueTrigger = { kind: 'hit', signal: 'kick', value: 50 };
const frame = (kickOnset: number, active = true) => ({ ...EMPTY_AUDIO_ANALYSIS, active, kickOnset });
function cues(...triggers: (CueTrigger | undefined)[]): Cue[] {
  return triggers.map((trigger, i) => ({
    id: String(i),
    name: 'Cue ' + (i + 1),
    time: i * 60,
    notes: '',
    focus: {},
    layers: [],
    fade: 0,
    trigger,
  }));
}

describe('Live stack operator commands', () => {
  it('holds the existing cue on entry and stages any index without recalling it', () => {
    const source = cues(timed(1), follow(0), timed(1), timed(1));
    const before = structuredClone(source);
    const s = new CueStack(source, 1);
    expect(s).toMatchObject({
      current: 1,
      next: 1,
      previous: -1,
      mix: 1,
      started: false,
      automatic: false,
      remaining: null,
    });
    expect(s.tick(20000, 120)).toBe(false);
    s.pause();
    s.resume(30000);
    expect(s.load(2)).toBe(true);
    expect(s.tick(40000, 120)).toBe(false);
    expect(s).toMatchObject({ current: 1, next: 2, age: 0, time: 0, started: false });
    expect(s.go(40000)).toBe(true);
    expect(s).toMatchObject({ current: 2, next: 3, started: true, automatic: true, remaining: 1 });
    expect(s.tick(41000, 120)).toBe(true);
    expect(s.current).toBe(3);
    expect(source).toStrictEqual(before);
  });

  it('cancels an automatic trigger when loading without disturbing an ongoing fade', () => {
    const source = cues(undefined, timed(0.2), follow(0));
    source[0].fade = 2;
    const s = new CueStack(source);
    s.go(0);
    s.tick(100, 120);
    expect(s.load(2)).toBe(true);
    expect(s.automatic).toBe(false);
    expect(s.tick(1000, 120)).toBe(false);
    expect(s).toMatchObject({ mix: 0.5, current: 0, next: 2 });
    expect(s.go(1000)).toBe(true);
    expect(s).toMatchObject({ current: 2, next: -1, mix: 1, previous: -1, status: 'End of stack' });
    expect(s.go(2000)).toBe(false);
    expect(s.tick(3000, 120)).toBe(false);
    expect(s.current).toBe(2);
  });

  it('allows an immediate manual override and tracks each outgoing cue age across fades', () => {
    const source = cues(undefined, timed(1), undefined);
    source[2].fade = 1;
    const s = new CueStack(source);
    s.go(100);
    s.tick(500, 120);
    expect(s.go(600, 2)).toBe(true);
    expect(s).toMatchObject({ current: 2, previous: 0, age: 0, previousAge: 0.5, time: 0.5, mix: 0 });
    s.tick(1100, 120);
    expect(s).toMatchObject({ current: 2, previous: 0, age: 0.5, previousAge: 1, time: 1, mix: 0.5 });
    s.tick(1600, 120);
    expect(s).toMatchObject({ mix: 1, previous: -1, time: 1.5 });
  });

  it('holds automatic cues after Back and never wraps either end', () => {
    const s = new CueStack(cues(timed(1), timed(0.1), timed(0.1)));
    s.go(0);
    expect(s.back(5)).toBe(false);
    expect(s.tick(100, 120)).toBe(true);
    expect(s.back(120)).toBe(true);
    expect(s).toMatchObject({ current: 0, next: 1, automatic: false });
    expect(s.tick(500, 120)).toBe(false);
    expect(s.go(500)).toBe(true);
    expect(s.tick(600, 120)).toBe(true);
    expect(s.go(700)).toBe(false);
    expect(s.go(700, 0)).toBe(true);
  });

  it('makes Hold a one-shot cancellation without freezing animations or arming the next manual cue', () => {
    const s = new CueStack(cues(undefined, timed(0.5), undefined, follow(0)));
    s.go(0);
    expect(s.hold()).toBe(true);
    expect(s.hold()).toBe(false);
    expect(s.tick(2000, 120)).toBe(false);
    expect(s).toMatchObject({ current: 0, next: 1, time: 2, remaining: null, automatic: false });
    s.go(2000);
    expect(s.tick(4000, 120)).toBe(false);
    expect(s.status).toContain('Manual');
    s.go(4000);
    expect(s.tick(4001, 120)).toBe(true);
  });

  it('rejects invalid targets and timestamps without losing a valid standby', () => {
    const s = new CueStack(cues(undefined, timed(1)));
    s.go(1000);
    for (const index of [-1, 2, 0.5, NaN]) {
      expect(s.load(index)).toBe(false);
      expect(s.go(1500, index)).toBe(false);
    }
    for (const at of [990, NaN, Infinity]) {
      expect(s.go(at, 1)).toBe(false);
      expect(s.tick(at, 120)).toBe(false);
    }
    expect(s.tick(2000, 120)).toBe(true);
  });
});

describe('Live stack clocks', () => {
  it('uses seconds after GO, even during a longer fade, with no music running', () => {
    const source = cues(undefined, timed(1));
    source[0].fade = 4;
    source[1].fade = 2;
    const s = new CueStack(source);
    s.go(0);
    expect(s.tick(500, 0)).toBe(false);
    expect(s).toMatchObject({ age: 0.5, mix: 0.125, remaining: 0.5, progress: 0.5 });
    expect(s.tick(1000, 0)).toBe(true);
    expect(s).toMatchObject({ current: 1, age: 0, previousAge: 1, mix: 0, previous: 0 });
  });

  it('times follow from the actual fade end including an early Finish', () => {
    const source = cues(undefined, follow(0.5), follow(1));
    source[0].fade = 1;
    source[1].fade = 3;
    const s = new CueStack(source);
    s.go(0);
    expect(s.remaining).toBe(1.5);
    expect(s.tick(1100, 120)).toBe(false);
    expect(s.finish()).toBe(false);
    expect(s.tick(1500, 120)).toBe(true);
    s.tick(1750, 120);
    expect(s.finish()).toBe(true);
    expect(s).toMatchObject({ mix: 1, age: 0.25, remaining: 1, previous: -1 });
    expect(s.tick(2749, 120)).toBe(false);
    expect(s.tick(2750, 120)).toBe(true);
  });

  it('integrates beat fractions across tempo changes and ignores missing tempo without guessing it', () => {
    const s = new CueStack(cues(undefined, beats(3)));
    s.go(0);
    s.tick(500, 120);
    expect(s.progress).toBeCloseTo(1 / 3);
    expect(s.remaining).toBe(1);
    s.tick(1000, 60);
    expect(s.progress).toBe(0.5);
    expect(s.remaining).toBe(1.5);
    s.tick(1500, NaN);
    expect(s.progress).toBe(0.5);
    expect(s.remaining).toBeNull();
    expect(s.tick(1999, 180)).toBe(false);
    expect(s.tick(2000, 180)).toBe(true);
  });

  it('scales fades, elapsed time, beat countdown and follow delay from 25% through 400%', () => {
    const source = cues(undefined, beats(4), follow(0.5));
    source[0].fade = 4;
    source[1].fade = 1;
    const s = new CueStack(source);
    s.go(0);
    s.setRate(0);
    expect(s.rate).toBe(0.25);
    s.tick(2000, 120);
    expect(s).toMatchObject({ mix: 0.125, remaining: 6, progress: 0.25, time: 0.5 });
    s.setRate(10);
    s.setRate(NaN);
    expect(s).toMatchObject({ mix: 0.125, remaining: 0.375, progress: 0.25, rate: 4 });
    expect(s.finish()).toBe(true);
    expect(s.remaining).toBe(0.375);
    expect(s.tick(2375, 120)).toBe(true);
    expect(s).toMatchObject({ current: 1, time: 2, remaining: 0.375 });
    expect(s.tick(2750, 120)).toBe(true);
  });

  it('freezes fades, animation and pending advances on pause until explicit resume or GO', () => {
    const source = cues(undefined, follow(1), timed(0.1));
    source[0].fade = 1;
    const s = new CueStack(source);
    s.go(1000);
    s.tick(1500, 120);
    s.pause();
    s.tick(90000, 120);
    expect(s).toMatchObject({ time: 0.5, age: 0.5, mix: 0.5, paused: true, remaining: 1.5 });
    s.resume(100000);
    expect(s.tick(101499, 120)).toBe(false);
    expect(s.tick(101500, 120)).toBe(true);
    s.pause();
    expect(s.go(201500)).toBe(true);
    expect(s).toMatchObject({ paused: false, current: 2, time: 2, age: 0 });
  });

  it('recalls only once per delayed frame and drops overshoot including zero-delay chains', () => {
    const s = new CueStack(cues(undefined, timed(0.05), timed(0.05), follow(0), follow(0)));
    s.go(0);
    expect(s.tick(2300, 120)).toBe(true);
    expect(s).toMatchObject({ current: 1, age: 0, remaining: 0.05 });
    expect(s.tick(2349, 120)).toBe(false);
    expect(s.tick(2350, 120)).toBe(true);
    expect(s.tick(2350, 120)).toBe(false);
    expect(s.tick(2351, 120)).toBe(true);
    expect(s.current).toBe(3);
    expect(s.tick(2352, 120)).toBe(true);
  });

  it('suspends after an unobserved long gap and never releases a late automatic GO', () => {
    const s = new CueStack(cues(undefined, timed(1)));
    s.go(0);
    s.tick(250, 120);
    expect(s.tick(12250, 120)).toBe(false);
    expect(s.tick(15000, 120)).toBe(false);
    expect(s).toMatchObject({ paused: true, current: 0, time: 0.25, remaining: 0.75 });
    s.resume(15000);
    expect(s.tick(15749, 120)).toBe(false);
    expect(s.tick(15750, 120)).toBe(true);
  });

  it('lands a two-hour timer on the exact deadline after fractional 30 Hz frames', () => {
    const s = new CueStack(cues(undefined, timed(7200)));
    s.go(0);
    const frames = 7200 * 30;
    for (let i = 1; i < frames; i++) s.tick((i * 1000) / 30, 120);
    expect(s.current).toBe(0);
    expect(s.tick(7200000, 120)).toBe(true);
  });

  it('validates the stack and snapshots timing metadata at entry', () => {
    expect(() => new CueStack([])).toThrow();
    expect(() => new CueStack(cues(undefined), 1)).toThrow();
    expect(() => new CueStack(cues(undefined, beats(0.124)))).toThrow();
    const source = cues(undefined, timed(2));
    const s = new CueStack(source);
    source[1].trigger!.value = 0.05;
    source[0].fade = -1;
    expect(() => new CueStack(source)).toThrow();
    s.go(0);
    expect(s.tick(100, 120)).toBe(false);
    expect(s.tick(2000, 120)).toBe(true);
  });
});

describe('Live audio trigger edges', () => {
  it.each([
    ['kick', 'kickOnset'],
    ['snare', 'snareOnset'],
    ['hat', 'hihatOnset'],
    ['bass', 'bass'],
  ] as const)('listens to %s only and requires a fresh rise even on consecutive hits', (signal, channel) => {
    const trigger: CueTrigger = { kind: 'hit', signal, value: 64 };
    const s = new CueStack(cues(undefined, trigger, trigger));
    const sample = (level: number) => ({
      ...frame(1),
      bass: 1,
      snareOnset: 1,
      hihatOnset: 1,
      [channel]: level,
    });
    s.go(0);
    expect(s.tick(16, 120, sample(1))).toBe(false);
    expect(s).toMatchObject({ listening: false, signalLevel: 1, remaining: null });
    expect(s.tick(32, 120, sample(0.32))).toBe(false);
    expect(s).toMatchObject({ listening: true, signalLevel: 0.32, progress: 0.5 });
    expect(s.tick(48, 120, sample(0.639))).toBe(false);
    expect(s.tick(64, 120, sample(0.64))).toBe(true);
    expect(s).toMatchObject({ current: 1, listening: false, signalLevel: 0 });
    expect(s.tick(80, 120, sample(0.99))).toBe(false);
    expect(s.tick(96, 120, sample(0))).toBe(false);
    expect(s.tick(112, 120, sample(1))).toBe(true);
  });

  it('disarms during an input loss, malformed sample, manual hold and pause', () => {
    const s = new CueStack(cues(undefined, kick));
    let t = 0;
    s.go(t);
    for (const lost of [frame(0, false), undefined, frame(NaN), frame(1.1)]) {
      s.tick(++t, 120, frame(0));
      expect(s.listening).toBe(true);
      expect(s.tick(++t, 120, lost)).toBe(false);
      expect(s.listening).toBe(false);
      expect(s.tick(++t, 120, frame(1))).toBe(false);
    }
    s.tick(++t, 120, frame(0));
    s.pause();
    s.tick(++t, 120, frame(1));
    s.resume(++t);
    expect(s.tick(++t, 120, frame(1))).toBe(false);
    s.tick(++t, 120, frame(0));
    expect(s.hold()).toBe(true);
    expect(s.listening).toBe(false);
    expect(s.tick(++t, 120, frame(1))).toBe(false);
    expect(s.go(++t)).toBe(true);
  });
});
