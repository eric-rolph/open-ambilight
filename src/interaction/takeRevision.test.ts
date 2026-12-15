import { expect, it } from 'vitest';
import { route } from './routes';
import { blankGesture, decodeGesture, encodeGesture, type GestureKey } from './gestures';
import { offlineEdits, revisionRequest, revisedTake, unchanged, validateEdits } from './takeRevision';

const grid = { bpm: 120, beatOffset: 0.03 };
function example() {
  const t = blankGesture('stage', 12, [route('x', 'pan'), route('y', 'hue')], 2, 5);
  t.tracks[0].keys = [30, 75, 30].map((value, i) => ({
    value,
    time: 2 + i * 0.1,
    ease: 'linear',
    mix: 0.75,
  }));
  t.tracks[1].keys.forEach((k) => {
    k.value = 178;
    k.mix = 0.9;
  });
  return t;
}
it('sends bounded statistics only for checked tracks', () => {
  const t = example();
  expect(revisionRequest(t, ' lift ', [1], 120)).toEqual({
    task: 'gesture_revision',
    surface: 'stage',
    brief: 'lift',
    bpm: 120,
    tracks: [{ index: 1, target: 'hue', zone: 'all', keys: 2, min: 178, max: 178, meanMix: 90, seconds: 3 }],
  });
  expect(() => revisionRequest(t, ' ', [0], 120)).toThrow();
  expect(() => revisionRequest(t, 'louder', [0, 0], 120)).toThrow();
});
it('rejects duplicate, foreign, missing, extra or invalid AI edits', () => {
  const edit = unchanged(0);
  for (const edits of [
    [],
    [edit, edit],
    [{ ...edit, index: 2 }],
    [{ ...edit, shift: 1200 }],
    [{ ...edit, offset: 2.1 }],
    [{ ...edit, smooth: NaN }],
    [{ ...edit, source: 'cc' }],
    [{}],
  ]) {
    expect(() => validateEdits({ edits }, [0])).toThrow();
  }
  expect(() => validateEdits({ edits: [edit, edit] }, [0, 1])).toThrow();
  expect(() => validateEdits({ edits: [edit], extra: true }, [0])).toThrow();
});
it('keeps explicit offline timing, influence and subdivisions independent', () => {
  const t = example();
  expect(offlineEdits('Smooth this 60% and shift it 80 ms earlier', t, [0])).toEqual([
    { ...unchanged(0), smooth: 60, shift: -80 },
  ]);
  expect(offlineEdits('25% softer and snap 75% then delay 120ms', t, [1])).toEqual([
    { ...unchanged(1), strength: 75, snap: 75, shift: 120 },
  ]);
  expect(offlineEdits('offset +15 degrees', t, [0, 1])).toEqual([
    unchanged(0),
    { ...unchanged(1), offset: 15 },
  ]);
  expect(() => offlineEdits('snap 110%', t, [0])).toThrow();
  expect(() => offlineEdits('do something great', t, [0])).toThrow();
});
it('revises without mutating the original or disturbing untouched tracks', () => {
  const t = example(),
    copy = structuredClone(t);
  const r = revisedTake(t, [{ ...unchanged(0), smooth: 100, strength: 50, shift: -100 }], grid);
  expect(t).toEqual(copy);
  expect(r.tracks[0].keys[1]).toEqual({ time: 2, value: 39, mix: 0.375, ease: 'linear' });
  expect(r.tracks[1]).toBe(t.tracks[1]);
  expect(revisedTake(t, [unchanged(0)], grid)).toEqual(t);
  expect(decodeGesture(encodeGesture(r), 'stage', ['all'])).toEqual(r);
});
it('respects hold boundaries, silent intervals and split phases', () => {
  for (const change of [{ mix: 0 }, { ease: 'hold' as const }]) {
    const t = example();
    Object.assign(t.tracks[0].keys[0], change);
    expect(revisedTake(t, [{ ...unchanged(0), smooth: 100 }], grid)).toEqual(t);
  }
  const t = example();
  t.tracks[0].keys[0].phase = [0.1, 0.9];
  expect(revisedTake(t, [{ ...unchanged(0), shift: 40 }], grid).tracks[0].keys[0].phase).toEqual([0.1, 0.9]);
});
it('does not treat a time offset as degrees or intensity', () => {
  expect(offlineEdits('offset 80 ms', example(), [0, 1])).toEqual(
    [0, 1].map((i) => ({ ...unchanged(i), shift: 80 })),
  );
});
it('retimes full-length performances with a proportional taper at the boundary', () => {
  const t = example();
  t.tracks[0].keys = [0, 0.02, 4, 11.98, 12].map((time) => ({ time, mix: 0.8, value: 50, ease: 'linear' }));
  for (const shift of [-80, 80]) {
    const r = revisedTake(t, [{ ...unchanged(0), shift }], grid);
    expect(r.tracks[0].keys[2].time).toBe(4 + shift / 1000);
    expect(decodeGesture(encodeGesture(r), 'stage', ['all'])).toEqual(r);
  }
});
it('wraps hue, caps influence and constrains normalized outputs', () => {
  const t = example();
  const r = revisedTake(
    t,
    [0, 1].map((i) => ({ ...unchanged(i), offset: 50, strength: 150 })),
    grid,
  );
  expect(r.tracks[0].keys[1].value).toBe(100);
  expect(r.tracks[1].keys[0]).toMatchObject({ value: -132, mix: 1 });
});
it('snaps on the song offset and retains dense keys at timeline boundaries', () => {
  const t = example(),
    edit = { ...unchanged(1), snap: 100 };
  expect(revisedTake(t, [edit], grid).tracks[1].keys[0].time).toBe(2.03);
  for (const shift of [-1000, 0, 1000]) {
    t.tracks[1].keys = [0, 0.000001, 0.000002, 1.23, 1.24, 1.25, 11.999999, 12].map(
      (time, i): GestureKey => ({ time, mix: 1, value: i, ease: 'smooth' }),
    );
    const r = revisedTake(t, [{ ...edit, shift }], grid);
    expect(r.tracks[1].keys.map((k) => k.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(decodeGesture(encodeGesture(r), 'stage', ['all'])).toEqual(r);
  }
});
