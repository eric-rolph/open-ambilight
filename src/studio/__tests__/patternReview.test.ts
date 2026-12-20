import { expect, it } from 'vitest';
import { patternReview } from '../patternReview';
import { productionNightfall } from '../nightfallRig';
import { fxMounts, makeFx, laserPatterns } from '../fx';
import { FxPlan, fxStride } from '../gpu/fx';
import { proposeProjection } from '../projection';
import { type BowlVolume } from '../audienceGeometry';

const show = productionNightfall(false, 'redrocks');
const lasers = show.effects!.filter((f) => f.kind === 'laser');
const flat = {
  ...makeFx('laser', 0, show.duration, 120),
  seed: 214,
  pattern: 'sheet' as const,
  count: 1,
  y: 0.25,
  speed: 0,
  opening: 0,
  volume: 0,
};
const box = (
  row: number,
  distance: number,
  height: number,
  kind: BowlVolume['kind'] = 'audience',
): BowlVolume => ({
  row,
  kind,
  x0: -0.02,
  x1: 0.02,
  h0: height - 0.02,
  h1: height + 0.02,
  d0: distance - 0.02,
  d1: distance + 0.02,
});

it('matches the GPU source transform for all eight authored Nightfall cues and includes the mix', () => {
  expect(lasers).toHaveLength(8);
  const plan = new FxPlan();
  for (const f of lasers) {
    plan.populate({ ...show, effects: [f] }, f.start + f.duration / 2, false);
    const r = patternReview(show, f, 2);
    expect(r.rows).toHaveLength(70);
    expect(r.sources).toHaveLength(plan.counts[2]);
    expect(r.rows.some((x) => x.row > 50 && x.projectors.length)).toBe(true);
    expect(r.rows.some((x) => x.crew.length)).toBe(true);
    expect(r.rows.filter((x) => x.crew.length).every((x) => x.row >= 8 && x.row <= 15)).toBe(true);
    for (const [i, s] of r.sources.entries()) {
      const base = plan.first(2) + i * fxStride;
      expect(s.x).toBeCloseTo(plan.data[base] - show.venue.width / 2, 4);
      expect(s.height).toBeCloseTo(show.venue.height - plan.data[base + 1], 4);
      expect(s.distance).toBeCloseTo(-plan.data[base + 2], 4);
    }
  }
});
it.each([...fxMounts])('uses each %s source and its own mounted height to aim the sweep', (mount) => {
  const clip = { ...flat, mount, count: 3, y: 0.72, depth: 0.92 };
  const plan = new FxPlan();
  plan.populate({ ...show, effects: [clip] }, 1, false);
  const review = patternReview(show, clip, 2);
  expect(plan.counts[2]).toBe(3);
  for (const [i, source] of review.sources.entries()) {
    const base = plan.first(2) + i * fxStride;
    const y = plan.data[base + 1] / show.venue.height;
    expect(source.x).toBeCloseTo(plan.data[base] - show.venue.width / 2, 4);
    expect(source.height).toBeCloseTo(show.venue.height - plan.data[base + 1], 4);
    expect(source.distance).toBeCloseTo(-plan.data[base + 2], 4);
    // A row at the same normalized height must have the same beam angles.
    const row = patternReview(show, { ...clip, mount: 'row', y }, 2, []);
    expect(review.slopes[i]!.low).toBeCloseTo(row.slopes[i]!.low, 5);
    expect(review.slopes[i]!.high).toBeCloseTo(row.slopes[i]!.high, 5);
  }
});
it.each([{ yaw: -20 }, { pitch: 18 }, { yaw: 10, pitch: 5 }])(
  'keeps simulated overlaps but reports unsupported orientation %o as unresolved',
  (angles) => {
    const clip = { ...flat, count: 2, yaw: 0, pitch: 0 };
    const preview = patternReview(show, clip, 2);
    expect(preview.unresolved).toEqual([]);
    expect(preview.rows.some((row) => row.projectors.length)).toBe(true);
    const result = patternReview(show, { ...clip, ...angles }, 2);
    expect(result.rows).toEqual(preview.rows);
    expect(result.unresolved).toEqual([0, 1]);
    expect(result.slopes).toEqual([undefined, undefined]);
    expect(result.method).toMatch(/yaw.*pitch/i);
  },
);
it.each([
  ['curtain', 0, 1], // u=1
  ['matrix', -0.86, (5 / 3) * 0.86], // u=1 reaches index 16 in traceShape
  ['vortex', 0, 0.25 + 0.62 * 0.75], // u=1/8
  ['prismFan', -1, -0.5 + 0.05 * Math.sin(-4)], // u=0
] as const)('includes an off-axis %s ray in the swept volume', (pattern, x, y) => {
  // With a stationary zero-phase center mount and compensated incline, the
  // shader's local X and Y axes coincide with stage right and down.
  const clip = { ...flat, pattern, seed: 26885, y: 0.34, incline: 0.48, rays: 17, opening: 0.2 };
  const plan = new FxPlan();
  plan.populate({ ...show, effects: [clip] }, 1, false);
  const base = plan.first(2);
  expect(plan.data[base + 14]).toBe(0);
  const distance = 10;
  const width = (0.042 + 0.74 * clip.opening) * distance;
  const hit = box(1, distance - plan.data[base + 2], show.venue.height - plan.data[base + 1] - width * y);
  const result = patternReview(show, clip, 2, [{ ...hit, x0: width * x - 0.02, x1: width * x + 0.02 }]);
  expect(result.rows[0].projectors).toEqual([0]);
  expect(result.slopes[0]!.low).toBeLessThan(-width * y / distance);
  expect(result.slopes[0]!.high).toBeGreaterThan(-width * y / distance);
});
it('catches an uphill overlap beyond visual reach with no overlap at the mix', () => {
  const report = patternReview(show, flat, 2.2);
  expect(report.rows.some((r) => r.crew.length)).toBe(false);
  expect(report.rows[19].projectors).toEqual([0]);
  expect(report.rows[0].projectors).toEqual([]);
  expect(report.rows[69].projectors).toEqual([]);
  const animated = patternReview(show, { ...flat, speed: 0.2 }, 2.2);
  expect(animated.rows.filter((r) => r.projectors.length).length).toBeGreaterThan(
    report.rows.filter((r) => r.projectors.length).length,
  );
});
it('cross-checks a stationary sheet center ray using the actual GPU offset, with arbitrary volumes on another stage', () => {
  const p = new FxPlan();
  p.populate({ ...show, effects: [flat] }, 1, false);
  const phase = p.data[p.first(2) + 14] * 2 * Math.PI;
  const slope = -(0.016 - 0.52 * (flat.y - 0.34) + 0.096 * Math.sin(phase) + 0.06);
  const x = 30 * 0.08 * Math.sin(phase);
  const h = show.venue.height * (1 - flat.y),
    d = -show.venue.depth * flat.depth;
  const local = { ...show, venue: { ...show.venue, backdrop: 'black' as const } };
  expect(patternReview(local, flat, 2)).toMatchObject({ rows: [], unresolved: [0] });
  const result = patternReview(local, flat, 2, [
    box(1, d, h),
    { ...box(2, d + 30, h + 30 * slope, 'crew'), x0: x - 0.02, x1: x + 0.02 },
    { ...box(3, d + 30, h + 30 * slope + 1), x0: x - 0.02, x1: x + 0.02 },
    box(4, d - 10, h - 10 * slope),
  ]);
  expect(result.rows.map((r) => r.projectors)).toEqual([[0], [], [], []]);
  expect(result.rows[1].crew).toEqual([0]);
  expect(result.slopes[0]!.low).toBeLessThan(slope);
  expect(result.slopes[0]!.high).toBeGreaterThan(slope);
});
it('flags unsupported geometry and near-sideways envelopes without asserting a finite slope', () => {
  const wide = {
    ...flat,
    count: 2,
    pattern: 'liquid' as const,
    opening: 1,
    speed: 1,
    phrasing: 'trade' as const,
  };
  const r = patternReview(show, wide, 2);
  expect(r.unresolved).toEqual([0, 1]);
  expect(r.slopes).toEqual([undefined, undefined]);
  const vector = { ...show, projection: proposeProjection(show, 'line', 'star') };
  expect(patternReview(vector, flat, 2)).toMatchObject({ rows: [], unresolved: [0] });
  expect(patternReview(show, { ...flat, kind: 'fog' }, 2)).toMatchObject({ rows: [], unresolved: [0] });
});
it.each([...laserPatterns])('bounds the %s scan for all four articulations', (pattern) => {
  for (const phrasing of ['trade', 'chase', 'flow', 'fold'] as const) {
    const c = { ...flat, pattern, phrasing, speed: 1, count: 3, opening: 0.2 };
    const report = patternReview(show, c, 2);
    expect(report.unresolved).toEqual([]);
    for (const r of report.slopes) {
      expect(Number.isFinite(r!.low) && Number.isFinite(r!.high)).toBe(true);
      expect(r!.low).toBeLessThan(r!.high);
    }
  }
});
