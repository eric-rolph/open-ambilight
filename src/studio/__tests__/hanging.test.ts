import { describe, expect, it } from 'vitest';
import { fixturePoint, hang, hungOffset, localPoint, moveHung, moveMember } from '../hanging';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { createPiece, origin, transform, type Point3 } from '../scenic';
import { exportMvr, importMvrForStudio, rollBasis } from '../mvr';

function rig() {
  const s = createShow('arena');
  s.venue = { width: 20, height: 12, depth: 10 };
  const bar = { ...createPiece('truss', s.venue), y: 6 };
  s.set = [bar, createPiece('house', s.venue)];
  const ids = s.fixtures
    .slice(0, 3)
    .reverse()
    .map((f) => f.id);
  return { s, bar, ids };
}

function near(point: number[], expected: number[]) {
  expect(point).toHaveLength(expected.length);
  expected.forEach((n, i) => expect(point[i]).toBeCloseTo(n, 10));
}

describe('Hanging positions', () => {
  it('links and releases in place without mutating fixture or cue arrays', () => {
    const { s, ids } = rig();
    const next = hang(s, 0, ids, 'link');
    expect(next.set![0].hung).toEqual(ids);
    expect(next.set![1]).toBe(s.set![1]);
    expect(s.set![0].hung).toBeUndefined();
    expect(next.fixtures).toBe(s.fixtures);
    expect(next.cues).toBe(s.cues);
    expect(hang(next, 0, ids, 'link')).toBe(next);
    expect(hang(next, 0, ids, 'detach')).toEqual(s);
    expect(moveHung(next, []).fixtures).toBe(s.fixtures);
  });
  it('places units in input order, centered singly and evenly spaced as a group', () => {
    const { s, ids } = rig();
    const next = hang(s, 0, ids, 'line', 1, 0.4);
    validateShow(next);
    ids.forEach((id, i) => near(hungOffset(next, 0, id), [-2 + 2 * i, -0.4, 0]));
    near(fixturePoint(next.fixtures[0], s.venue), [12, 5.6, 5]);
    expect(hang(next, 0, ids, 'line', 1, 0.4)).toBe(next);
    expect(next.fixtures[3]).toBe(s.fixtures[3]);
    const solo = hang(next, 0, [ids[0]], 'line');
    near(hungOffset(solo, 0, ids[0]), [0, -0.5, 0]);
    expect(solo.fixtures[0]).toBe(next.fixtures[0]);
  });
  it('centers a single light even on a narrower column than the two insets', () => {
    const { s, ids } = rig();
    s.set = [createPiece('cylinder', s.venue)];
    const solo = hang(s, 0, [ids[0]], 'line');
    near(hungOffset(solo, 0, ids[0]), [0, -0.5, 0]);
  });
  it('projects between three-axis local coordinates and stage metres with no scale assumptions', () => {
    const { s, ids, bar } = rig();
    Object.assign(bar, { yaw: -78, pitch: 18, roll: 93 });
    const a = hang(s, 0, ids, 'line');
    const offset: Point3 = [0.7, 0.09, 0.27];
    const pos = transform(bar, [bar.x, bar.y, bar.z])(...offset);
    near(localPoint(bar, pos), offset);
    const b = moveMember(a, 0, ids[1], offset);
    near(hungOffset(b, 0, ids[1]), offset);
    near(fixturePoint(b.fixtures[1], b.venue), pos);
    expect(b.fixtures[0]).toBe(a.fixtures[0]);
    expect(b.set).toBe(a.set);
  });
  it('preserves local fractions after translation, rotation, resize and reordering by ID', () => {
    const { s, ids } = rig();
    const a = moveMember(hang(s, 0, ids, 'line'), 0, ids[1], [0.25, -0.2, 0.3]);
    const [before, house] = a.set!;
    const moved = {
      ...before,
      x: 8.5,
      y: 5,
      z: 6,
      yaw: 20,
      pitch: 12,
      roll: 83,
      width: 9,
      height: 0.9,
      depth: 0.12,
    };
    const b = moveHung(a, [house, moved]);
    near(hungOffset(b, 1, ids[1]), [0.375, -0.5, 0.1]);
    near(hungOffset(b, 1, ids[2]), [3.75, -1.25, 0]);
    const c = moveHung(b, a.set!);
    for (let i = 0; i < ids.length; i++) {
      near(fixturePoint(c.fixtures[i], s.venue), fixturePoint(a.fixtures[i], s.venue));
      expect(c.fixtures[i].rotation).toBeCloseTo(a.fixtures[i].rotation, 10);
      const { x, y, depth, rotation, mvr, ...rest } = a.fixtures[i];
      expect(b.fixtures[i]).toMatchObject(rest);
    }
    expect(b.cues).toBe(s.cues);
    validateShow(b);
  });
  it('uses edits made in the patch and keeps fixture-relative housings attached', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids, 'line');
    const housing = { ...createPiece('box', a.venue), fixtureId: ids[2], x: 0, y: 0.1, z: 0 };
    a.fixtures[0].x = 0.3;
    const b = moveHung(a, [{ ...a.set![0], x: 12 }, housing]);
    near(fixturePoint(b.fixtures[0], b.venue), [8, 5.5, 5]);
    near(origin(housing, b.venue, new Map(b.fixtures.map((f) => [f.id, f])))!, [8, 5.6, 5]);
  });
  it('moves only continuous members when a position and its membership change together', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids.slice(0, 2), 'line');
    const b = moveHung(a, [{ ...a.set![0], x: 12, hung: ids.slice(1) }]);
    expect(b.fixtures[2]).toBe(a.fixtures[2]);
    expect(b.fixtures[0]).toBe(a.fixtures[0]);
    expect(b.fixtures[1].x).toBeCloseTo(a.fixtures[1].x + 0.1);
  });
  it('rotates a reflected fixture basis through yaw and pitch and preserves it on fresh MVR export', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids, 'line');
    const f = a.fixtures[0];
    f.mvr = { sourceId: f.id, fixtureId: 'Key', basis: [2, 0, 0, 0, -3, 0, 0, 0, 1] };
    f.rotation = 0;
    const b = moveHung(a, [{ ...a.set![0], yaw: 90 }]);
    near(b.fixtures[0].mvr!.basis!, [0, -2, 0, -3, 0, 0, 0, 0, 1]);
    const c = moveHung(b, [{ ...b.set![0], pitch: 20 }]);
    const out = importMvrForStudio(exportMvr(c.fixtures, c.venue), c.venue).fixtures[0];
    near(out.mvr!.basis!, c.fixtures[0].mvr!.basis!);
    expect(out.mvr!.fixtureId).toBe('Key');
    const d = moveHung(c, a.set!);
    near(d.fixtures[0].mvr!.basis!, f.mvr.basis!);
  });
  it('carries prior manual roll through a vertical tower and an inverse move', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids, 'line');
    const f = a.fixtures[0];
    f.rotation = 23;
    const b = moveHung(a, [{ ...a.set![0], roll: -90 }]);
    expect(b.fixtures[0].rotation).toBeCloseTo(113);
    near(b.fixtures[0].mvr!.basis!, rollBasis(113));
    near(fixturePoint(b.fixtures[0], s.venue), [9.5, 3.5, 5]);
    const c = moveHung(b, a.set!);
    expect(c.fixtures[0].rotation).toBeCloseTo(23);
  });
  it('rejects an invalid move atomically even if earlier fixtures fit', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids, 'line');
    const old = structuredClone(a);
    expect(() => moveHung(a, [{ ...a.set![0], x: 2 }])).toThrow(/outside.*width/);
    expect(() => moveMember(a, 0, ids[0], [0, -7, 0])).toThrow(/outside.*height/);
    expect(() => moveHung(a, [{ ...a.set![0], z: 11 }])).toThrow(/outside.*depth/);
    expect(() => moveMember(a, 0, ids[1], [NaN, 0, 0])).toThrow(/outside/);
    expect(() => hang(a, 0, ids, 'line', 0, 7)).toThrow(/outside/);
    expect(a).toEqual(old);
  });
  it('rejects cycles, double booking, malformed selections and impossible spacing', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids, 'line');
    expect(() => hang(a, 1, ids, 'link')).toThrow(/Detach/);
    expect(() => moveHung(a, [a.set![0], { ...a.set![1], hung: ids }])).toThrow(/Detach/);
    expect(() => moveHung(a, [{ ...a.set![0], fixtureId: ids[0] }])).toThrow(/Anchor/);
    expect(() => hang(a, 0, [ids[0], ids[0]], 'line')).toThrow(/once/);
    expect(() => hang(a, 0, ids, 'line', 3)).toThrow(/insets/);
    expect(() => hang(a, 0, ids, 'line', -0.1)).toThrow(/insets/);
    expect(() => hang(a, 0, ids, 'line', 1, -1)).toThrow(/drop/);
    expect(() => hang(a, 0, ['bad'], 'link')).toThrow(/Missing/);
    expect(() => moveMember(a, 1, ids[0], [0, 0, 0])).toThrow(/attached/);
    s.set![0].fixtureId = ids[1];
    expect(() => hang(s, 0, ids, 'line')).toThrow(/Anchor/);
  });
  it('allows missing fixture IDs to be detached without reinterpreting patch numbers', () => {
    const { s, ids } = rig();
    const a = hang(s, 0, ids, 'line');
    a.fixtures.shift();
    expect(() => moveHung(a, [{ ...a.set![0], y: 6.4 }])).toThrow(/Missing/);
    const b = hang(a, 0, [ids[2]], 'detach');
    const next = moveHung(b, [{ ...b.set![0], y: 6.4 }]);
    near(hungOffset(next, 0, ids[0]), [-2.5, -0.5, 0]);
  });
});
