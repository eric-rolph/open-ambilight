import { expect, it } from 'vitest';
import { transitionAt, wallFrame, type Scene, type Score } from '../../walls/score';
import { nightfallRecordingShow } from '../nightfallRecording';
import { bindWall } from '../projectWall';
import { spliceWall } from '../sectionSplice';
import { wallReview, wallSource } from '../wallCommands';
import { guardWall } from '../wallEdit';

const night = nightfallRecordingShow('arena');
const original = () => wallSource(night)!;
const paint = () => ({ gain: 32, speed: 115, look: 15 });

function custom(...times: number[]): Score {
  const image = original().scenes[0];
  return {
    ...original(),
    events: [],
    scenes: times.map((time) => ({ ...image, time, inPoint: 3.75, reverse: true, laser: 'off' })),
  };
}

function compareAt(before: Score, after: Score, duration: number, t: number) {
  const sample = (s: Score) => wallFrame(s.scenes, t, s.events, duration);
  const a = sample(before), b = sample(after);
  expect(b.seconds).toBeCloseTo(a.seconds, 10);
  expect(b.beats).toBeCloseTo(a.beats, 10);
  for (const k of ['look', 'ink', 'flare', 'speed', 'amount', 'detail', 'photo', 'gain', 'stems'] as const)
    expect(b[k]).toEqual(a[k]);
}

it('changes only the first Nightfall drop and reviews its continuation without shifting later shots', () => {
  const start = night.cues[6].time, end = night.cues[7].time;
  const source = original();
  expect(source.scenes[2].time).toBe(start);
  expect(end).toBeLessThan(source.scenes[3].time);
  const result = spliceWall(source, night.duration, [{ from: start, to: end, paint }]);
  const { score } = result;
  expect(result).toMatchObject({ changed: 1, skipped: [] });
  expect(score.scenes).toHaveLength(10);
  expect(score.scenes[3]).toMatchObject({ time: end, transition: 'cut', inPoint: end - start });
  expect(score.scenes[3].pinned).toBeFalsy();
  for (const t of [start, start + 0.85, end - 1e-7])
    expect(wallFrame(score.scenes, t)).toMatchObject(paint());
  for (const t of [start - 0.25, start - 1e-7, end, end + 0.01, end + 4]) compareAt(source, score, night.duration, t);
  for (const [i, shot] of source.scenes.entries()) {
    if (i < 3) continue;
    expect(transitionAt(score.scenes[i + 1], i + 1)).toBe(transitionAt(shot, i));
    for (const offset of [-0.38, -0.19, 0, 0.08, 0.2, 0.45])
      compareAt(source, score, night.duration, shot.time + offset);
  }
  const review = wallReview(night, { ...night, wallScore: bindWall(night, score) });
  expect(review.map(r => r.cue)).toEqual([6, 7]);
  expect(review[0].fields).toContainEqual({ label: 'Generator', before: 'Vault', after: 'Crown' });
  expect(review[1].fields.map(f => f.label)).toEqual(['Shot range', 'Source in', 'Transition']);
  expect(review[1].fields.at(-1)).toMatchObject({ before: 'Continuous', after: 'cut' });
  expect(source).toEqual(original());
  expect(spliceWall(score, night.duration, [{ from: start, to: end, paint }])).toEqual({
    score, changed: 0, skipped: [],
  });
});

it('splits adjacent and disjoint requests on a common source clock and coalesces identical choices', () => {
  const source = custom(0, 10, 14);
  source.scenes[1].pinned = true;
  const before = structuredClone(source);
  const result = spliceWall(source, 22, [
    { from: 4, to: 6, paint: () => ({ gain: 20 }) },
    { from: 1, to: 2, paint },
    { from: 2, to: 4, paint },
    { from: 7, to: 8, paint: s => ({ ink: s.ink.toUpperCase() }) },
  ]);
  expect(result).toMatchObject({ changed: 2, skipped: [] });
  const { scenes } = result.score;
  expect(scenes.map(s => s.time)).toEqual([0, 1, 4, 6, 10, 14]);
  expect(scenes.slice(0, 4).map(s => s.inPoint)).toEqual([3.75, 4.75, 7.75, 9.75]);
  expect(scenes[2]).toMatchObject({ gain: 20, look: 12, reverse: true, laser: 'off' });
  for (const t of [0.3, 0.999, 6, 6.02, 9.7, 10.25, 13.7, 14, 14.25, 21.5]) compareAt(source, result.score, 22, t);
  expect(source).toStrictEqual(before);
});

it('pins exactly the chosen time even when the picture already matches and keeps it on a later pass', () => {
  const source = custom(0, 10);
  const first = spliceWall(source, 21, [{ from: 2, to: 6, paint: () => ({}), pin: true }]);
  expect(first.changed).toBe(1);
  expect(first.score.scenes.map(s => [s.time, !!s.pinned])).toEqual([
    [0, false], [2, true], [6, false], [10, false],
  ]);
  const saved: Score = JSON.parse(JSON.stringify(first.score));
  const next = spliceWall(saved, 21, [{ from: 0, to: 21, paint }]);
  expect(next.changed).toBe(3);
  expect(next.skipped.join()).toMatch(/Pinned/);
  expect(next.score.scenes[1]).toStrictEqual(saved.scenes[1]);
  expect(() => guardWall(saved, next.score, 21)).not.toThrow();
  for (const t of [2, 3.8, 5.999]) compareAt(source, next.score, 21, t);
});

it('keeps the entire preceding fade, original media and simulated specialist cues', () => {
  const source = custom(0, 5, 9, 14);
  Object.assign(source.scenes[0], { pinned: true });
  Object.assign(source.scenes[2], { slot: 1 });
  Object.assign(source.scenes[3], { laser: 'braid' });
  const result = spliceWall(source, 22, [
    { from: 0, to: 22, paint: () => ({ look: 1, flare: '#112233' }) },
  ]);
  expect(result.changed).toBe(1);
  expect(result.score.scenes[1]).toEqual({ ...source.scenes[1], flare: '#112233' });
  expect(result.score.scenes.slice(2)).toEqual(source.scenes.slice(2));
  expect(result.skipped.join()).toMatch(/Pinned.*previous fade.*Media slot.*Laser override/);
  for (const t of [4.6, 4.9, 9.03, 19.8]) compareAt(source, result.score, 22, t);
});

it('leaves constrained fragments alone, including short entrances, clipped fades and final decay', () => {
  const source = custom(0, 4, 8);
  for (const [from, to, reason] of [
    [0.05, 2, /0.1 s/],
    [0, 3.2, /fade/],
    [4.6, 7, /fade/],
    [9, 11.1, /fade/],
  ] as const) {
    const result = spliceWall(source, 16, [{ from, to, paint }]);
    expect(result.score).toBe(source);
    expect(result.skipped.join()).toMatch(reason);
  }
  const result = spliceWall(source, 16, [{ from: 9, to: 11, paint }]);
  expect(result.changed).toBe(1);
  for (const t of [8.25, 11.35, 13, 13.88, 15.93]) compareAt(source, result.score, 16, t);
  const dense = custom(...Array.from({ length: 512 }, (_, i) => 2 * i));
  expect(spliceWall(dense, 1030, [{ from: 0, to: 1, paint }]).skipped.join()).toMatch(/512/);
  expect(spliceWall(dense, 1030, [{ from: 0, to: 2, paint }]).changed).toBe(1);
  source.scenes[0].inPoint = 86400;
  expect(spliceWall(source, 16, [{ from: 0, to: 2, paint }]).skipped.join()).toMatch(/24 hours/);
});

it('rejects ambiguous ranges and non-generator edits without mutating the input', () => {
  const source = custom(0, 4, 8);
  const before = structuredClone(source);
  for (const [from, to] of [[NaN, 1], [1, Infinity], [-1, 1], [1, 1], [1, 17], [0, 3]])
    expect(() => spliceWall(source, 16, [{ from, to, paint }, { from: 2, to: 4, paint }])).toThrow(/passages/);
  for (const edit of [{ gain: 500 }, { laser: 'score' }, { time: 7 }, { pinned: true }])
    expect(() => spliceWall(source, 16, [{ from: 0, to: 4, paint: (s: Scene) => Object.assign(s, edit) }])).toThrow();
  expect(() => spliceWall(source, 16, [{ from: 0, to: 4, paint: () => ({ gain: 101 }) }])).toThrow();
  expect(source).toStrictEqual(before);
});
