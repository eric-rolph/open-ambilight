import { it, expect } from 'vitest';
import { mapped, route, type Lane, type ReadingSet } from './routes';
import {
  GestureRecorder,
  blankGesture,
  decodeGesture,
  editGesture,
  encodeGesture,
  keyAt,
  maxGestureBytes,
  maxGestureKeys,
  nearestKey,
  sampleGesture,
  span,
  type GestureClock,
  type GestureKey,
} from './gestures';

const clock = (time: number, playing = true, duration = 180): GestureClock => ({ time, playing, duration });
const row = (lane: Lane, value: number, mix = 1) => ({
  lane,
  reading: { raw: 0, shaped: 0, value, mix, present: !!mix },
});
const gain = route('cc', 'gain', { zone: 'truss' });
const direct = (value = 55, mix = 1) => [row(gain, value, mix)];

it('starts on the playing song clock, ignores repeated ticks, retains the final partial frame and decimates linear ramps', () => {
  const r = new GestureRecorder('stage');
  expect(r.push(clock(0, false), direct())).toBeUndefined();
  expect(r.armed).toBe(true);
  const reading = direct();
  for (let i = 0; i <= 961; i++) {
    reading[0].reading.value = i / 10;
    reading[0].reading.mix = i / 1000;
    const c = clock(2 + i / 60);
    r.push(c, reading);
    r.push(c, direct(22));
  }
  expect(r.push(clock(20, false), reading)).toBe('pause');
  const take = r.finish()!;
  expect(span(take)).toEqual([2, 18.016667]);
  expect(take.tracks[0].keys.length).toBeLessThan(8);
  expect(sampleGesture(take, 10)[0].reading).toMatchObject({
    mix: expect.closeTo(0.48, 5),
    value: expect.closeTo(48, 5),
  });
  expect(sampleGesture(take, 18.016667)[0].reading).toMatchObject({ value: 96.1, mix: 0.961 });
  expect(sampleGesture(take, 1.99)).toEqual([]);
  expect(sampleGesture(take, 19)).toEqual([]);
  expect(r.finish()).toEqual(take);
});

it('preserves one-frame gates, true zeros, release influence, inactive groups and last-lane ownership', () => {
  const r = new GestureRecorder('stage');
  for (let i = 0; i < 12; i++) {
    r.push(clock(i / 120), [
      row(route('bass', 'gain'), 80),
      row(gain, 0, i === 1 ? 1 : i === 2 ? 0.25 : 0),
      row({ ...gain, on: false }, 90),
    ]);
  }
  const take = r.finish()!;
  for (const [time, expected] of [
    [0, 0.8],
    [0.008333, 0],
    [0.016667, 0.6],
    [0.025, 0.8],
  ]) {
    const sample = sampleGesture(take, time);
    expect(mapped(sample, 'truss', 'gain', 1)).toBeCloseTo(expected, 5);
    expect(mapped(sample, 'wings', 'gain', 1)).toBeCloseTo(0.8);
    expect(sample[2].reading.mix).toBe(0);
  }
  expect(sampleGesture(take, 0)[1].reading.present).toBe(false);
  expect(sampleGesture(take, 0.008333)[1].reading.present).toBe(true);
});

it('preserves the chosen pattern pair and finalizes when either pattern changes', () => {
  const lane = route('x', 'composition', { patternA: 4, patternB: 7 });
  for (const change of [{ patternA: 2 }, { patternB: 2 }]) {
    const r = new GestureRecorder('wall');
    r.push(clock(2), [row(lane, 0)]);
    r.push(clock(2.2), [row(lane, 100)]);
    expect(r.push(clock(2.3), [row({ ...lane, ...change }, 12)])).toBe('routes');
    const t = decodeGesture(encodeGesture(r.finish()!), 'wall');
    expect(sampleGesture(t, 2.1)[0]).toMatchObject({ lane, reading: { value: expect.closeTo(50) } });
    expect(() => decodeGesture(encodeGesture(t), 'stage')).toThrow();
  }
});

it('records normalized pan, tilt, zoom, iris and frost scoped to the correct group', () => {
  const targets = ['pan', 'tilt', 'zoom', 'iris', 'frost'] as const;
  const set = targets.map((t, i) => row(route('cc', t, { zone: 'floor' }), 25 * i, 0.62));
  const r = new GestureRecorder('stage', ['floor']);
  r.push(clock(0), set);
  r.push(clock(0.125), set);
  const t = decodeGesture(encodeGesture(r.finish()!), 'stage', ['all', 'floor']);
  const out = sampleGesture(t, 0.06);
  for (const [i, rec] of out.entries()) {
    expect(rec.lane.target).toBe(targets[i]);
    expect(rec.lane.zone).toBe('floor');
    expect(rec.reading).toMatchObject({ mix: 0.62, value: 25 * i });
  }
});

it('preserves mapped wall output across arbitrary seeks and a full second bank', () => {
  const r = new GestureRecorder('wall');
  const set: ReadingSet = Array.from({ length: 16 }, (_, i) => row(route('osc', 'detail'), i * 5, 0.5));
  r.push(clock(2), set);
  r.push(clock(2.1), set);
  const t = r.finish()!;
  const copy = decodeGesture(encodeGesture(t), 'wall', ['all']);
  expect(copy).toEqual(t);
  const expected = mapped(set, 'all', 'detail', 96);
  set[0].lane.on = false;
  set[15].reading.value = 0;
  for (const time of [2.08, 2, 2.05, 2.1, 2.08]) {
    const out = sampleGesture(t, time);
    expect(mapped(out, 'all', 'detail', 96)).toBeCloseTo(expected);
    out[15].lane.on = false;
    out[14].reading.mix = 0;
  }
  expect(() => decodeGesture(encodeGesture(t), 'stage')).toThrow();
});

it.each([
  ['pause', clock(2.1, false), direct()],
  ['seek', clock(0), direct()],
  ['seek', clock(3), direct()],
  ['seek', clock(2.12, true, 170), direct()],
  ['routes', clock(2.12), [row({ ...gain, on: false }, 22)]],
  ['routes', clock(2.12), [row({ ...gain, zone: 'all' }, 22)]],
  ['routes', clock(2.12), []],
  ['invalid', clock(2.12), direct(900)],
  ['invalid', clock(NaN), direct()],
] as const)('ends the pass at the previous good frame on %s', (reason, c, set) => {
  const r = new GestureRecorder('stage');
  r.push(clock(2), direct());
  r.push(clock(2.05), direct());
  expect(r.push(c, [...set])).toBe(reason);
  expect(r.push(clock(2.3), direct())).toBe(reason);
  expect(span(r.finish()!)).toEqual([2, 2.05]);
});

it('finishes on the last frame, never creates an empty recording or runs disallowed routes', () => {
  const r = new GestureRecorder('stage');
  expect(r.finish()).toBeUndefined();
  const one = new GestureRecorder('stage');
  one.push(clock(0), direct());
  expect(one.finish()).toBeUndefined();
  const last = new GestureRecorder('stage');
  last.push(clock(179.975), direct());
  expect(last.push(clock(180), direct())).toBe('end');
  expect(span(last.finish()!)).toEqual([179.975, 180]);
  expect(() => new GestureRecorder('wall').push(clock(0), direct())).toThrow();
  expect(() => new GestureRecorder('stage', ['floor']).push(clock(0), direct())).toThrow();
});

it('keeps all eased segments seekable, holds through a cut and explicitly wraps a hue arc', () => {
  for (const [ease, value] of [
    ['linear', 25],
    ['smooth', 15.625],
    ['in', 6.25],
    ['out', 43.75],
    ['hold', 0],
  ] as const) {
    const keys: GestureKey[] = [
      { time: 1, value: 0, mix: 1, ease },
      { time: 2, value: 100, mix: 0, ease },
    ];
    expect(keyAt(keys, 1.25).value).toBeCloseTo(value);
    expect(keyAt(keys, 1.25).mix).toBeCloseTo(1 - value / 100);
    expect(keyAt(keys, 2)).toEqual(keys[1]);
  }
  const keys: GestureKey[] = [
    { time: 1, value: 170, mix: 1, ease: 'arc' },
    { time: 2, value: -170, mix: 1, ease: 'linear' },
  ];
  expect(keyAt(keys, 1.25).value).toBe(175);
  expect(keyAt(keys, 1.75).value).toBe(-175);
  keys[0].ease = 'linear';
  expect(keyAt(keys, 1.5).value).toBe(0);
});

it('edits keys immutably, retaining independent lanes and correctly reordering a retime', () => {
  const t = blankGesture('stage', 50, [gain, route()], 2, 20);
  const k: GestureKey = { time: 12, value: 42, mix: 0.9, ease: 'smooth' };
  const added = editGesture(t, 0, undefined, k);
  k.time = 16;
  expect(t.tracks[0].keys).toHaveLength(2);
  expect(added.tracks[0].keys[1].time).toBe(12);
  expect(added.tracks[1]).toBe(t.tracks[1]);
  const retimed = editGesture(added, 0, 1, { ...k, time: 1 });
  expect(retimed.tracks[0].keys.map((k) => k.time)).toEqual([1, 2, 20]);
  expect(nearestKey(retimed.tracks[0].keys, 1.9)).toBe(1);
  expect(editGesture(retimed, 0, 0)).toEqual(t);
  expect(() => editGesture(added, 0, 0, { ...k, time: 12 })).toThrow(/already/);
  expect(() => editGesture(t, 0, 0)).toThrow(/two/);
  expect(() => editGesture(t, 0, 4, k)).toThrow();
  expect(() => editGesture(t, 2, 0, k)).toThrow();
  expect(() => editGesture(t, 1, 0, { ...k, time: 60 })).toThrow();
  expect(() => editGesture(t, 0, 1, { ...k, ease: 'arc' })).toThrow();
});

it('rejects unknown fields, incompatible surfaces, out-of-range keys and forged lane metadata', () => {
  const t = blankGesture('stage', 12, [gain]);
  const track = t.tracks[0];
  const patch = (fields: object) => ({ ...t, tracks: [{ ...track, ...fields }] });
  const attempt = (obj: unknown) => () => decodeGesture(JSON.stringify(obj), 'stage');
  for (const bad of [
    { ...t, schema: 'unknown' },
    { ...t, commands: [] },
    { ...t, surface: 'wall' },
    { ...t, duration: 0 },
    { ...t, tracks: Array(17).fill(track) },
    { ...t, tracks: [] },
    patch({ lane: { ...gain, target: 'laser' } }),
    patch({ lane: { ...gain, output: true } }),
    patch({ lane: null }),
    patch({ keys: null }),
    patch({ keys: track.keys.slice(1) }),
    patch({ keys: [...track.keys].reverse() }),
    patch({ keys: [track.keys[0], track.keys[0]] }),
  ])
    expect(attempt(bad)).toThrow();
  for (const fields of [
    { time: -1 },
    { time: null },
    { mix: -0.01 },
    { mix: 1.01 },
    { value: 101 },
    { value: -1 },
    { ease: 'constructor' },
    { ease: 'arc' },
    { execute: true },
  ])
    expect(attempt(patch({ keys: [{ ...track.keys[0], ...fields }, track.keys[1]] }))).toThrow();
  expect(() => decodeGesture(encodeGesture(t), 'stage', ['all'])).toThrow();
  expect(() => decodeGesture(' '.repeat(maxGestureBytes + 1), 'wall')).toThrow();
});

it('caps a worst-case 16-lane pass without losing its last complete sample', () => {
  const r = new GestureRecorder('stage');
  let result;
  for (let i = 0; i <= 8000 && !result; i++) {
    result = r.push(
      clock(i / 30, true, 1000),
      Array.from({ length: 16 }, () => row(gain, i % 2 ? 0 : 100)),
    );
  }
  expect(result).toBe('full');
  const t = r.finish()!;
  const n = t.tracks.reduce((sum, t) => sum + t.keys.length, 0);
  expect(n).toBeLessThanOrEqual(maxGestureKeys);
  expect(n).toBeGreaterThan(maxGestureKeys - 128);
  expect(encodeGesture(t).length).toBeLessThan(maxGestureBytes);
});
