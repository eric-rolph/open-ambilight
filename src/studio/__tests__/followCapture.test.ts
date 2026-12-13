import { expect, it } from 'vitest';
import { FollowCapture, pathJSON, recordPoint } from '../followCapture';
import { sampleFocusPath, validateFocusPath } from '../focusPath';
import { setupDefault, solveFocus } from '../followRoute';
import type { Track } from '../followMath';

const venue = { width: 20, height: 8, depth: 12 };
const performer = (id: number, x: number): Track => ({
  id,
  x,
  y: 0.4,
  confidence: 1,
  gain: 1,
  status: 'active',
});
const point = (x: number) => ({ x, y: 0.85, depth: 0.35 });

it('records an individual or a complete group only while visible and selected', () => {
  const tracks = [performer(1, 0.2), performer(2, 0.8)];
  const read = (t: Track[], mode: 'single' | 'split' | 'group', ids: number[], level = 1) =>
    recordPoint(mode, false, ids, t, solveFocus(venue, t, ids, { ...setupDefault, level, mode }));
  expect(read(tracks, 'group', [1, 2])!.x).toBeCloseTo(0.5);
  expect(read(tracks, 'single', [2])!.x).toBeCloseTo(0.8);
  expect(read(tracks, 'split', [1])).toBeUndefined();
  expect(read(tracks, 'group', [1, 2], 0)).toBeUndefined();
  expect(read(tracks, 'group', [1, 3])).toBeUndefined();
  expect(read([tracks[0], performer(2, 0.01)], 'group', [1, 2])).toBeUndefined();
  expect(read([tracks[0], { ...tracks[1], status: 'held' }], 'group', [1, 2])).toBeUndefined();
  expect(read([{ ...tracks[0], status: 'held' }], 'single', [1])).toBeUndefined();
  const solo = solveFocus(venue, tracks, [1], { ...setupDefault, mode: 'single' });
  expect(recordPoint('single', false, [2], tracks, solo)).toBeUndefined();
  expect(recordPoint('single', true, [1], tracks, solo)).toBeUndefined();
  const hand = solveFocus(venue, [performer(0, 0.7)], [0], setupDefault);
  expect(recordPoint('split', true, [1, 2], tracks, hand)!.x).toBeCloseTo(0.7);
});

it('retains timed pauses, reversals, heights and exact stop time at irregular frame rates', () => {
  const x = (time: number) => 0.1 + 0.65 * Math.min(time / 2, 1, (6 - time) / 2);
  const p = (t: number) => ({ x: x(t), depth: 0.1 + 0.1 * t, y: 0.7 + 0.2 * Math.sin(t) });
  const r = new FollowCapture(venue, 132, p(0));
  for (let i = 1; i < 6 * 90; i++) if (i % 9 !== 0) r.add(132 + i / 90, p(i / 90));
  r.add(138, p(6));
  const take = r.finish();
  validateFocusPath(take.path);
  expect(take.path.keys[0]).toMatchObject({ ...p(0), time: 0 });
  expect(take.path.keys.at(-1)).toMatchObject({ ...p(6), time: 6 });
  expect(take.path.keys.length).toBeLessThan(60);
  expect(take.maxError).toBeLessThan(0.2);
  for (const t of [0.5, 1.5, 2.25, 3.2, 3.8, 4.9, 5.6]) {
    const key = sampleFocusPath(take.path, t);
    expect(key.x).toBeCloseTo(p(t).x, 2);
    expect(key.depth).toBeCloseTo(p(t).depth, 2);
    expect(key.y).toBeCloseTo(p(t).y, 2);
  }
});

it('smooths stationary hand jitter and exports position data only', () => {
  const raw = { ...point(0.5), ids: [123], confidence: 0.9, live: true, extra: 'private' };
  const r = new FollowCapture(venue, 1, raw);
  for (let i = 1; i < 150; i++) r.add(1 + i * 0.04, point(0.5 + (i % 2 ? 0.002 : -0.002)));
  r.add(7.004, raw);
  const take = r.finish();
  expect(take.path.keys).toHaveLength(2);
  expect(take.path.keys[1].time).toBe(6.004);
  expect(take.maxError).toBeCloseTo(0.04, 4);
  const payload = JSON.parse(pathJSON(take));
  expect(payload).toEqual({
    format: 'open-ambilight/focus-path/1',
    path: {
      active: true,
      keys: [0, 6.004].map((time) => ({ time, ...point(0.5), curve: 'smooth' })),
    },
  });
});

it('rejects broken clocks, dropouts and invalid points without joining across a gap', () => {
  const r = new FollowCapture(venue, 10, point(0.1));
  r.add(10.2, point(0.2));
  expect(() => r.finish()).toThrow(/quarter/);
  r.add(10.4, point(0.4));
  expect(() => r.add(10.72, point(0.55))).toThrow(/Gap/);
  expect(() => r.add(10.3, point(0.32))).toThrow(/clock/);
  expect(() => r.add(NaN, point(0.4))).toThrow();
  expect(() => r.add(10.45, point(1.9))).toThrow();
  expect(() => r.add(10.45, point(NaN))).toThrow();
  expect(r.finish().path.keys.at(-1)).toMatchObject({ time: 0.4, x: 0.4 });
});

it('keeps complex captures inside the key limit and reports the measured fit', () => {
  const p = (t: number) => point(0.5 + 0.42 * Math.sin(t * 5));
  const r = new FollowCapture(venue, 0, p(0));
  for (let i = 1; i <= 3000; i++) r.add(i * 0.04, p(i * 0.04));
  const take = r.finish();
  validateFocusPath(take.path);
  expect(take.path.keys).toHaveLength(128);
  const errors = Array.from(
    { length: 3001 },
    (_, i) => Math.abs(p(i * 0.04).x - sampleFocusPath(take.path, i * 0.04).x) * venue.width,
  );
  expect(take.maxError).toBeCloseTo(Math.max(...errors), 6);
});
