import { describe, it, expect } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { makeFx } from '../fx';
import { FxPlan, fxStride } from '../gpu/fx';
import { buildScenery } from '../gpu/scenery';
import { controlCoverage, coverageText } from '../controlCoverage';
import {
  proposeProjection,
  projectionConflicts,
  projectionCenter,
  projectionReview,
  validateProjection,
} from '../projection';

function rig() {
  const show = createShow('four');
  show.effects = [
    makeFx('laser', 0, show.duration, 120, 5),
    makeFx('laser', 0, show.duration, 120, 5),
    makeFx('fog', 0, show.duration, 120, 5),
  ];
  show.projection = proposeProjection(show, 'wings', 'star', 3);
  show.projection.clipIds = [show.effects[0].id];
  return show;
}

describe('Virtual projector design', () => {
  it('keeps projector hardware registered with the simulated origin between cues', () => {
    const s = rig();
    const p = s.projection!.projectors[0];
    const mesh = buildScenery(s);
    const empty = buildScenery({ ...s, projection: undefined });
    expect(mesh.indices.length).toBeGreaterThan(empty.indices.length);
    const at = empty.vertices.length;
    p.x += 0.1;
    const moved = buildScenery(s);
    expect(moved.vertices[at] - mesh.vertices[at]).toBeCloseTo(s.venue.width * 0.1);
    expect(moved.vertices[at + 1]).toBe(mesh.vertices[at + 1]);
  });
  it('bounds imported fields and refuses malformed or unexpected motion data', () => {
    const show = rig();
    expect(() => validateShow(JSON.parse(JSON.stringify(show)))).not.toThrow();
    const d = show.projection!;
    for (const bad of [
      { projectors: [] },
      { path: [] },
      { art: Array(25).fill(d.art[0]) },
      { path: [{ x: 0, y: 0, z: null }] },
      { beats: 0 },
      { radius: Infinity },
      { depth: -2 },
      { clipIds: ['x', 'x'] },
      { zones: [{ ...d.zones[0], h: 2 }] },
    ]) {
      expect(() => validateProjection({ ...d, ...bad })).toThrow();
    }
  });
  it('evaluates continuous loop boundaries and independent bank offsets after a seek', () => {
    const d = rig().projection!,
      p = d.projectors[0];
    expect(projectionCenter(d, p, 0)).toEqual(d.path[0]);
    expect(projectionCenter(d, p, d.beats * 2)).toEqual(d.path[0]);
    expect(projectionCenter(d, p, d.beats / 4)).toEqual(d.path[1]);
    expect(projectionCenter(d, d.projectors[1], 0)).not.toEqual(d.path[0]);
  });
  it('checks the space between path endpoints including tangencies and rejects unrelated depth ranges', () => {
    const d = rig().projection!;
    d.depth = 0;
    d.path = [
      { x: 0.1, y: 0.5 },
      { x: 0.9, y: 0.5 },
    ];
    d.radius = 0.01;
    d.projectors = [{ x: 0.5, y: 0.5, z: 1, phase: 0, name: 'Center' }];
    d.zones = [{ name: 'Walkway', kind: 'crew', x: 0.45, y: 0.49, z: -0.2, w: 0.1, h: 0.02, d: 0.2 }];
    expect(projectionConflicts(d)).toEqual([{ projector: 0, zone: 0 }]);
    d.zones[0].z = -0.201;
    expect(projectionConflicts(d)).toEqual([]);
    d.zones[0].z = 0.5;
    d.zones[0].y = 0.72;
    expect(projectionConflicts(d)).toEqual([]);
    d.zones[0].y = 0.49;
    d.zones[0].x = 0.05;
    expect(projectionConflicts(d)).toEqual([]);
  });
  it('matches stage coordinates, drawing plane and active source counts without changing other clips', () => {
    const show = rig(),
      plan = new FxPlan(),
      d = show.projection!;
    const first = plan.first(2),
      p = d.projectors[0],
      report = controlCoverage(show);
    expect(report.laser.peak).toBe(3 + show.effects![1].count);
    expect(coverageText(report)).toContain('Custom artwork');
    plan.populate(show, 1, false);
    expect(plan.counts[2]).toBe(report.laser.peak);
    expect(plan.artLength).toBe(10);
    expect(plan.data[first]).toBeCloseTo(p.x * show.venue.width);
    expect(plan.data[first + 1]).toBeCloseTo(p.y * show.venue.height);
    expect(plan.data[first + 2]).toBeCloseTo(p.z * show.venue.depth);
    expect(plan.data[first + 12]).toBe(8);
    expect(plan.data[first + 3 * fxStride + 12]).not.toBe(8);
    expect(plan.scans[0]).toBeCloseTo(projectionCenter(d, p, show.bpm / 60).x * show.venue.width);
    expect(plan.scans[2]).toBeCloseTo(d.depth * show.venue.depth);
    expect(show.effects![0].count).toBe(4);
    expect(plan.populate(show, 1, true)).toBe(0);
    expect(plan.artLength).toBe(0);
  });
  it('keeps empty reviews and missing links explicit in handoffs', () => {
    const show = rig(),
      d = show.projection!;
    d.zones = [];
    d.clipIds = ['unknown'];
    const report = projectionReview(d, show);
    expect(report.missingAreas).toEqual(['audience', 'performer', 'crew']);
    expect(report.missing).toEqual(['unknown']);
    expect(report.clips).toEqual([]);
    expect(coverageText(controlCoverage(show))).not.toContain('Custom artwork');
  });
});
