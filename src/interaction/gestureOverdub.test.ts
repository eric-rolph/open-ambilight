import { expect, it } from 'vitest';
import { GesturePass, mergePass, snapTime, type PassSpec } from './gestureOverdub';
import {
  blankGesture,
  decodeGesture,
  encodeGesture,
  sampleGesture,
  type GestureKey,
  type GestureClock,
} from './gestures';
import { route, mapped, type Lane } from './routes';

const hue = route('x', 'hue', { zone: 'truss' });
const gain = route('y', 'gain', { zone: 'wings' });
const punch: PassSpec = { mode: 'punch', track: 0, input: 0, start: 2, end: 3 };
const dub: PassSpec = { mode: 'overdub', track: 0, start: 2, end: 3 };
function base(ease: GestureKey['ease'] = 'smooth') {
  const t = blankGesture('stage', 12, [hue, gain]);
  t.tracks[0].keys = [
    { time: 0, value: 170, mix: 0.95, ease },
    { time: 12, value: -160, mix: 0.3, ease: 'linear' },
  ];
  t.tracks[1].keys = [
    { time: 0, value: 53, mix: 1, ease: 'hold' },
    { time: 12, value: 12, mix: 1, ease: 'linear' },
  ];
  return t;
}
const reading = (lane: Lane, value: number, mix = 1) => ({
  lane,
  reading: { mix, value, present: mix > 0, raw: 0, shaped: 0 },
});
const live = (value: number) => [reading(hue, value), reading(gain, 0, 0)];
const clock = (time: number, playing = true): GestureClock => ({
  time,
  playing,
  duration: 12,
  bpm: 120,
  beatOffset: 0.15,
});

it.each(['linear', 'in', 'out', 'smooth', 'hold', 'arc'] as const)(
  'punch keeps both sides of the original %s easing accurate after multiple edits',
  (ease) => {
    const original = base(ease),
      before = structuredClone(original);
    let take = original;
    for (const start of [2, 7, 4, 1]) {
      const end = start + 1;
      const capture = blankGesture('stage', 12, [hue], start, end);
      capture.tracks[0].keys = capture.tracks[0].keys.map((k) => ({ ...k, value: 39, mix: 0.66 }));
      const pass = mergePass(take, capture, { ...punch, start, end });
      expect(pass.tracks[1]).toBe(take.tracks[1]);
      expect(pass.tracks[0].lane).toBe(take.tracks[0].lane);
      for (let frame = 0; frame <= 480; frame++) {
        const time = frame / 40;
        const want =
          time >= start && time < end ? { value: 39, mix: 0.66 } : sampleGesture(take, time)[0].reading;
        const got = sampleGesture(pass, time)[0].reading;
        expect(got.value).toBeCloseTo(want.value, 8);
        expect(got.mix).toBeCloseTo(want.mix, 8);
      }
      take = decodeGesture(encodeGesture(pass), 'stage');
    }
    expect(original).toEqual(before);
  },
);

it('blends a punch from and back to the original even for a constant capture', () => {
  const t = base(),
    spec = { ...punch, blend: 0.26 },
    pass = new GesturePass(t, spec);
  const sample = (time: number) => sampleGesture(t, time)[0].reading;
  const monitor = pass.monitor(live(20), 2.13)[0].reading;
  for (const time of [2, 2.33, 2.66, 3]) pass.push(clock(time), live(20));
  const take = pass.finish()!;
  expect(sampleGesture(take, 2)[0].reading).toMatchObject({ value: sample(2).value, mix: sample(2).mix });
  expect(sampleGesture(take, 2.5)[0].reading.value).toBe(20);
  expect(sampleGesture(take, 2.13)[0].reading.value).toBeCloseTo(monitor.value, 7);
  expect(sampleGesture(take, 2.13)[0].reading.mix).toBeCloseTo(monitor.mix, 7);
  for (const time of [1.5, 1.99, 3, 3.5])
    expect(sampleGesture(take, time)[0].reading.value).toBeCloseTo(sample(time).value, 6);
  expect(decodeGesture(encodeGesture(take), 'stage')).toEqual(take);
});
it('fades an overdub via mix and caps long blends at half the interval', () => {
  const t = base(),
    pass = new GesturePass(t, { ...dub, input: 0, blend: 2 });
  const input = live(75);
  expect(pass.monitor(input, 2.25).at(-1)!.reading.mix).toBe(0.5);
  expect(input[0].reading.mix).toBe(1);
  for (const time of [2, 2.33, 2.66, 3]) pass.push(clock(time), input);
  const take = pass.finish()!;
  for (const [time, mix] of [
    [2, 0],
    [2.25, 0.5],
    [2.5, 1],
    [2.75, 0.5],
    [3, 0],
  ]) {
    expect(sampleGesture(take, time).at(-1)!.reading.mix).toBeCloseTo(mix, 6);
  }
  expect(take.tracks.slice(0, 2)).toEqual(t.tracks);
  for (const blend of [-1, 3, NaN]) expect(() => new GesturePass(t, { ...dub, blend })).toThrow('blend');
});
it('monitors the original during count-in and restores it at out, recording only one scoped input', () => {
  const s = base(),
    p = new GesturePass(s, punch);
  for (const t of [1, 1.4, 1.8]) {
    expect(p.push(clock(t), live(-64))).toBeUndefined();
    expect(p.monitor(live(27), t)).toEqual(sampleGesture(s, t));
    expect(p.recorder.armed).toBe(true);
  }
  for (const t of [2.006, 2.4, 2.7]) {
    expect(p.push(clock(t), live(67))).toBeUndefined();
    expect(p.monitor(live(67), t)[0].reading.value).toBe(67);
    expect(p.monitor(live(67), t)[1].reading.value).toBe(53);
  }
  expect(p.push(clock(3.02), live(-102))).toBe('Pass complete');
  const next = p.finish()!;
  expect(sampleGesture(next, 2)[0].reading.value).toBe(67);
  expect(sampleGesture(next, 2.99)[0].reading.value).toBe(67);
  expect(sampleGesture(next, 3)).toEqual(sampleGesture(s, 3));
  expect(next.tracks[1]).toBe(s.tracks[1]);
});

it('finishes at song end even if media transport reports paused', () => {
  const pass = new GesturePass(base(), { ...punch, start: 11.5, end: 12 });
  pass.push(clock(11.5), live(80));
  pass.push(clock(11.8), live(90));
  expect(pass.push(clock(12, false), live(0))).toBe('Pass complete');
  expect(sampleGesture(pass.finish()!, 11.8)[0].reading.value).toBe(90);
});

it('adds active overdubs last for monitoring and playback, without capturing underlying data twice', () => {
  const s = base(),
    r = new GesturePass(s, dub);
  const set = [reading(gain, 95, 0.25), reading(hue, 45, 0)];
  for (const t of [2, 2.25, 2.5, 2.75]) r.push(clock(t), set);
  const monitored = mapped(r.monitor(set, 2.5), 'wings', 'gain', 1);
  expect(monitored).toBeCloseTo(0.635);
  set[0].reading.value = 2;
  r.push(clock(3), set);
  const next = r.finish()!;
  expect(next.tracks.length).toBe(3);
  expect(next.tracks[0]).toBe(s.tracks[0]);
  expect(next.tracks[1]).toBe(s.tracks[1]);
  expect(mapped(sampleGesture(next, 2.9), 'wings', 'gain', 1)).toBeCloseTo(monitored);
  for (const time of [1, 3, 3.1, 10])
    expect(mapped(sampleGesture(next, time), 'wings', 'gain', 1)).toBeCloseTo(0.53);
});

it('overdubs only the chosen input and ignores silent, incompatible or excessive replacement tracks', () => {
  const s = base(),
    pass = new GesturePass(s, { ...dub, input: 1 });
  const both = [reading(hue, 77), reading(gain, 0)];
  for (const t of [2, 2.35, 2.7, 3]) pass.push(clock(t), both);
  expect(pass.finish()!.tracks.map((t) => t.lane.target)).toEqual(['hue', 'gain', 'gain']);
  expect(() => new GesturePass(s, { ...punch, input: 1 }).push(clock(2), both)).toThrow(/same target/);
  const silent = blankGesture('stage', 12, [hue], 2, 3);
  expect(() => mergePass(s, silent, punch)).toThrow(/No active/);
  const full = blankGesture('stage', 12, Array(16).fill(hue));
  expect(() => new GesturePass(full, dub)).toThrow(/16 tracks/);
});

it('never leaves a partial edit on a stopped pass, playback pause, loop, forward seek or route switch', () => {
  for (const last of [clock(2.2, false), clock(1.9), clock(3.2), clock(2.25)]) {
    const s = base(),
      pass = new GesturePass(s, punch);
    pass.push(clock(2), live(20));
    pass.push(clock(2.1), live(40));
    const alt = live(70);
    alt[0].lane = { ...hue, source: 'cc' };
    expect(pass.push(last, alt)).toContain('Original take');
    expect(pass.complete).toBe(false);
    expect(pass.finish()).toBeUndefined();
    expect(s).toEqual(base());
  }
  const p = new GesturePass(base(), punch);
  p.push(clock(2.01), live(0));
  expect(p.finish()).toBeUndefined();
});

it('rejects invalid ranges and corrupt curve parameters', () => {
  for (const fields of [
    { start: -1 },
    { start: NaN },
    { end: 3.002, start: 3 },
    { end: 13 },
    { track: 5 },
    { input: undefined },
  ])
    expect(() => new GesturePass(base(), { ...punch, ...fields })).toThrow();
  for (const phase of [[0, 0], [0.4, 0.3], [-1, 0.2], [0.1, 1.2], [0, 1, 2], null]) {
    const t = base();
    Object.assign(t.tracks[0].keys[0], { phase });
    expect(() => decodeGesture(JSON.stringify(t), 'stage')).toThrow();
  }
});

it('quantizes to the song offset including thirds, and clamps at song boundaries', () => {
  expect(snapTime(1.516, clock(0), 0)).toBe(1.516);
  expect(snapTime(1.516, clock(0), 1)).toBe(1.65);
  expect(snapTime(1.516, clock(0), 2)).toBe(1.4);
  expect(snapTime(1.516, clock(0), 3)).toBe(1.483333);
  expect(snapTime(1.516, clock(0), 4)).toBe(1.525);
  expect(snapTime(11.99, clock(0), 1)).toBe(12);
  expect(snapTime(0.01, { ...clock(0), beatOffset: 0.41 }, 1)).toBe(0);
  expect(snapTime(1.516, { ...clock(0), bpm: NaN }, 1)).toBe(1.516);
});
