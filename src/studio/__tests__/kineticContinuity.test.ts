import { describe, expect, it } from 'vitest';
import { auditKineticSpeeds, evaluateKineticSet, kineticAt, type KineticPose } from '../kineticRig';
import type { Fixture, Show } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { createPiece } from '../scenic';

function rig(...steps: [time: number, pose?: KineticPose, fade?: number][]) {
  const show = createShow('blank');
  const pod = {
    ...createPiece('truss', show.venue),
    id: 'pod',
    y: 9,
    kinetic: { motion: 'static' as const, simulatedOnly: true as const, maxHoistSpeed: 1 },
  };
  show.set = [pod, createPiece('truss', show.venue)];
  show.cues = steps.map(([time, pose, fade = 0], i) => ({
    ...show.cues[0],
    id: 'cue-' + i,
    time,
    fade,
    kinetic: pose && { pod: pose },
  }));
  show.duration = 20;
  return show;
}

const lift = (show: Show, time: number) => kineticAt(show, time).deltas.get('pod')!.liftY;

function distance(a: Fixture, b: Fixture, show: Show) {
  const { width, height, depth } = show.venue;
  return Math.hypot(width * (a.x - b.x), height * (a.y - b.y), depth * (a.depth - b.depth));
}

describe('time-addressed kinetic rig simulation', () => {
  it('holds position and velocity as a new target interrupts a move on all six axes', () => {
    const show = rig(
      [0],
      [1, { liftY: -3, slideX: 2, slideZ: 1, yaw: 20, pitch: -8, roll: 9 }],
      [2, { liftY: -2, slideX: -1, slideZ: -3, yaw: 14, pitch: 0, roll: -18 }],
      [2.15, { liftY: -1 }],
      [2.19, { liftY: -3, pitch: 5 }],
    );
    for (const t of [2, 2.15, 2.19]) {
      const eps = 1e-6;
      const sample = (at: number) => kineticAt(show, at).deltas.get('pod')!;
      const prev = sample(t - eps),
        cur = sample(t),
        next = sample(t + eps);
      for (const key of Object.keys(cur) as (keyof KineticPose)[]) {
        expect((cur[key] - prev[key]) / eps).toBeCloseTo((next[key] - cur[key]) / eps, 4);
      }
    }
    // Dropping an axis explicitly returns it to neutral.
    expect(kineticAt(show, 5.5).deltas.get('pod')).toEqual({
      liftY: -3,
      pitch: 5,
      roll: 0,
      yaw: 0,
      slideX: 0,
      slideZ: 0,
    });
  });

  it('continues through repeated targets or an unkeyed return and leaves static pieces alone', () => {
    const show = rig(
      [0],
      [1, { liftY: 2 }, 6],
      [1.2, { liftY: 2, roll: 0 }],
      [1.3, { liftY: 2 }, 9],
      [8],
      [8.3],
      [8.4],
    );
    const actual = kineticAt(show, 4);
    expect(actual.set[1]).toBe(show.set![1]);
    expect(actual.fixtures).toBe(show.fixtures);
    expect(actual.deltas.size).toBe(1);
    expect(lift(show, 4)).toBeCloseTo(1);
    expect(lift(show, 7)).toBeCloseTo(2);
    expect(lift(show, 9.6)).toBeCloseTo(1);
    expect(lift(show, 11.2)).toBeCloseTo(0);
    // Targets without a procedural configuration still animate.
    delete show.set![0].kinetic;
    expect(lift(show, 4)).toBeCloseTo(1);
    expect(lift(show, 9.6)).toBeCloseTo(1);
  });

  it('uses edited cue times and targets after scrubbing without an animation cache', () => {
    const show = rig([0, { liftY: 1 }], [1, { liftY: -1 }]);
    expect(lift(show, 0)).toBe(1);
    expect(lift(show, 2.6)).toBeCloseTo(0);
    show.cues[1].time = 2;
    expect(lift(show, 2.6)).toBeGreaterThan(0.5);
    show.cues[1].kinetic!.pod.liftY = -2;
    expect(lift(show, 3.6)).toBeCloseTo(-0.5);
    show.set![0].kinetic = { motion: 'wave', liftRange: 0.8 };
    expect(lift(show, 3.6)).toBeCloseTo(-0.5 + 0.8 * Math.sin(((3.6 * show.bpm) / 60 / 16) * 2 * Math.PI));
    expect(evaluateKineticSet(show, 0, show.cues[1]).deltas.get('pod')!.liftY).toBe(-2);
  });

  it('checks actual peak speed over the played interval including overlaps and slow fades', () => {
    const show = rig([0], [1, { liftY: 2 }, 0.065], [6, { liftY: -2 }, 5]);
    // 2 m in the 3.2 s minimum has a 0.9375 m/s peak. 4 m in 5 s peaks at 1.2 m/s.
    expect(auditKineticSpeeds(show)).toEqual([
      expect.objectContaining({ pieceId: 'pod', cueIndex: 2, requiredSpeedMs: 1.2 }),
    ]);
    show.duration = 6.1;
    expect(auditKineticSpeeds(show)).toEqual([]);
    const overlap = rig([0], [1, { liftY: 5 }], [1.1, { liftY: -3 }]);
    const warnings = auditKineticSpeeds(overlap);
    expect(warnings).toHaveLength(1);
    const warning = warnings[0];
    expect(warning.cueIndex).toBe(2);
    let peak = 0;
    for (let t = 1.1; t <= 4.3; t += 0.002)
      peak = Math.max(peak, Math.abs(lift(overlap, t + 0.00001) - lift(overlap, t - 0.00001)) / 0.00002);
    expect(warning.requiredSpeedMs).toBeCloseTo(peak, 2);
    expect(auditKineticSpeeds(overlap, 'other')).toEqual([]);
  });

  it('keeps all bolted fixtures continuous across the Nightfall suspensions and both drops', () => {
    const show = nightfallShowcase();
    const ids = new Set(show.set!.filter((p) => p.kinetic).map((p) => p.id));
    const untouched = structuredClone(show);
    const moments = [5, 6, 22].map((i) => show.cues[i].time);
    const forward = moments.map((t) => kineticAt(show, t, ids));
    for (let i = moments.length - 1; i >= 0; i--) {
      const t = moments[i];
      const incoming = kineticAt(show, t - 1e-6, ids);
      const current = kineticAt(show, t, ids);
      expect(current.deltas).toEqual(forward[i].deltas);
      const steps = current.fixtures.map((f, j) => distance(f, incoming.fixtures[j], show));
      expect(Math.max(...steps)).toBeLessThan(0.000002);
      expect(Math.max(...steps)).toBeGreaterThan(0);
      expect(
        current.set.filter((p) => ids.has(p.id)).every((p) => p.y > 8 && p.y < show.venue.height - 1.2),
      ).toBe(true);
    }
    expect(auditKineticSpeeds(show)).toEqual([]);
    expect(show).toEqual(untouched);
  });
});
