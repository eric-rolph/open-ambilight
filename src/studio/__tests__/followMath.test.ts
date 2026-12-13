import { describe, it, expect } from 'vitest';
import { calibrate, FollowTracker, followLimits, type Detection, type XY } from '../followMath';

const stage: XY[] = [
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: 1, y: 0 },
  { x: 0, y: 0 },
];
const camera: XY[] = [
  { x: 0.25, y: 0.2 },
  { x: 0.75, y: 0.2 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];
const foot = (x: number, y = 0.5, confidence = 0.95): Detection => ({ x, y, confidence });
describe('Calibrated stage plane', () => {
  it('solves a perspective trapezoid and maps depth from the floor lip', () => {
    const projection = calibrate(camera);
    expect(camera.map(projection.toStage)).toEqual(stage);
    expect(stage.map(projection.toImage)).toEqual(camera);
    const halfway = projection.toImage({ x: 0.25, y: 0.5 });
    expect(halfway.x).toBeCloseTo(1 / 3, 10);
    expect(halfway.y).toBeCloseTo(7 / 15, 10);
    expect(projection.toStage({ x: 0.95, y: 0.2 }).x).toBeGreaterThan(1);
  });
  it('round trips a skewed stage under both axis directions and holds its own immutable transform', () => {
    const points = [
      { x: 0.32, y: 0.08 },
      { x: 0.86, y: 0.24 },
      { x: 0.98, y: 0.83 },
      { x: 0.04, y: 0.94 },
    ];
    for (const mirrored of [false, true]) {
      const corners = points.map((p) => ({ x: mirrored ? 1 - p.x : p.x, y: p.y }));
      const { toStage, toImage } = calibrate(corners);
      corners[0].x = NaN;
      for (let u = 0; u <= 10; u++)
        for (let v = 0; v <= 10; v++) {
          const p = { x: u / 10, y: v / 10 },
            q = toStage(toImage(p));
          expect(q.x).toBeCloseTo(p.x, 10);
          expect(q.y).toBeCloseTo(p.y, 10);
        }
    }
  });
  it('rejects crossed or unstable corners, invalid detections and a point at infinity', () => {
    const [a, b, c, d] = camera;
    for (const points of [
      [],
      [a, b, c],
      [a, b, a, d],
      [a, b, d, c],
      [a, b, { x: 0.35, y: 0.25 }, d],
      [a, b, { x: NaN, y: 0.5 }, d],
      [a, b, { x: 1.001, y: 0.25 }, d],
      [a, b, { x: 1, y: 0.200000001 }, { x: 0, y: 0.200000001 }],
    ])
      expect(() => calibrate(points)).toThrow();
    const projection = calibrate([{ x: 0.375, y: 0.5 }, { x: 0.625, y: 0.5 }, c, d]);
    expect(() => projection.toStage({ x: 0.5, y: 1 / 3 })).toThrow(/horizon/);
    expect(() => projection.toImage({ x: Infinity, y: 0 })).toThrow();
  });
});

describe('Anonymous performer paths', () => {
  it('tracks anonymous crossings through a merged detection without swapping IDs or spawning another body', () => {
    const tracker = new FollowTracker();
    const [east, west] = tracker.update([foot(0.2), foot(0.8)], 0);
    tracker.update([foot(0.7), foot(0.3)], 0.1);
    const before = tracker.update([foot(0.4), foot(0.6)], 0.2);
    const merged = tracker.update([foot(0.5), foot(0.5)], 0.3);
    expect(merged.map((t) => t.status)).toEqual(['held', 'held']);
    expect(merged.map((t) => t.x)).toEqual(before.map((t) => t.x));
    const after = tracker.update([foot(0.4), foot(0.6)], 0.4);
    expect(after.map((t) => t.id)).toEqual([east.id, west.id]);
    expect(after.every((t) => t.status === 'active')).toBe(true);
    expect(after[0].x).toBeGreaterThan(0.55);
    expect(after[1].x).toBeLessThan(0.45);
  });
  it('handles irregular sample rates and prediction through an occluded crossing', () => {
    const tracker = new FollowTracker();
    let positions = tracker.update([foot(0.15), foot(0.85), foot(0.6, 0.92)], 0);
    const ids = positions.map((p) => p.id);
    for (const t of [0.08, 0.2, 0.295, 0.374, 0.41, 0.62, 0.77, 0.85, 1]) {
      positions = tracker.update([foot(0.6, 0.92), foot(0.85 - 0.7 * t), foot(0.15 + 0.7 * t)], t);
      expect(positions.map((p) => p.id)).toEqual(ids);
    }
    expect(positions[0].x).toBeCloseTo(0.85, 1);
    expect(positions[1].x).toBeCloseTo(0.6, 2);
    expect(positions[2].x).toBeCloseTo(0.15, 1);
  });
  it('holds uncertain performers without stalling unrelated paths', () => {
    const tracker = new FollowTracker();
    const start = tracker.update([foot(0.3), foot(0.42), foot(0.85)], 0);
    const result = tracker.update([foot(0.36), foot(0.89)], 0.1);
    expect(result.map((t) => t.id)).toEqual(start.map((t) => t.id));
    expect(result.map((t) => t.status)).toEqual(['held', 'held', 'active']);
    expect(result[2].x).toBeGreaterThan(0.85);
  });
  it('freezes on loss then fades and permanently retires the expired lock', () => {
    const tracker = new FollowTracker();
    const [start] = tracker.update([foot(0.2)], 0);
    const [held] = tracker.update([], 0.35);
    expect(held).toMatchObject({ ...start, status: 'held', gain: 1 });
    const [fading] = tracker.update([], 0.675);
    expect(fading.gain).toBeCloseTo(0.5);
    expect(fading.confidence).toBeCloseTo(start.confidence * 0.5);
    const [lost, next] = tracker.update([foot(0.2)], 1);
    expect(lost).toMatchObject({ id: start.id, status: 'lost', confidence: 0, gain: 0 });
    expect(next.status).toBe('active');
    expect(next.id).not.toBe(start.id);
    const stale = tracker.update([foot(0.2)], 5);
    expect(stale.find((t) => t.id === next.id)?.status).toBe('lost');
    expect(stale.some((t) => t.id === start.id)).toBe(false);
    tracker.reset();
    const [fresh] = tracker.update([foot(0.2)], 0);
    expect(stale.some((t) => t.id === fresh.id)).toBe(false);
  });
  it('smooths detected points, preserves confidence and ignores a distant replacement', () => {
    const tracker = new FollowTracker();
    const initial = foot(0.15);
    const [a] = tracker.update([initial], 1);
    initial.x = 0.7;
    const [b] = tracker.update([foot(0.17, 0.5, 0.4)], 1.03);
    expect(b).toMatchObject({ id: a.id, status: 'active', confidence: 0.4 });
    expect(b.x).toBeGreaterThan(0.15);
    expect(b.x).toBeLessThan(0.17);
    b.x = 0;
    const [held, other] = tracker.update([foot(0.8)], 1.07);
    expect(held).toMatchObject({ id: a.id, status: 'held' });
    expect(held.x).toBeGreaterThan(0.15);
    expect(other.id).not.toBe(a.id);
    const [returned] = tracker.update([foot(0.18), foot(0.78)], 1.12);
    expect(returned).toMatchObject({ id: a.id, status: 'active', gain: 1 });
  });
  it('filters out-of-stage, invalid or weak input and rejects clock reversals', () => {
    const tracker = new FollowTracker();
    expect(
      tracker.update(
        [foot(-0.01), foot(1.1), foot(0.1, NaN), foot(0.1, 0.5, 0.4), foot(0.2, 0.5, 2), foot(0.3, 0.5, NaN)],
        0,
      ),
    ).toEqual([]);
    const first = tracker.update([foot(0.2), foot(0.2), foot(0.205)], 1);
    expect(first).toHaveLength(1);
    expect(tracker.update([foot(0.2)], 1)).toEqual(first);
    for (const t of [NaN, Infinity, 0.99]) expect(() => tracker.update([], t)).toThrow();
    const [held] = tracker.update([foot(0.2, 0.5, 0.1)], 1.05);
    expect(held.status).toBe('held');
  });
  it('bounds active memory and prioritizes strong detections under pressure', () => {
    const tracker = new FollowTracker();
    const points = Array.from({ length: 100 }, (_, i) =>
      foot(0.05 + (i % 10) / 10, 0.05 + Math.floor(i / 10) / 10, 0.5 + i / 200),
    );
    const current = tracker.update(points, 0);
    expect(current).toHaveLength(followLimits.capacity);
    expect(current[0].confidence).toBe(points.at(-1)!.confidence);
    expect(tracker.update(points.reverse(), 0.03).map((t) => t.id)).toEqual(current.map((t) => t.id));
  });
});
