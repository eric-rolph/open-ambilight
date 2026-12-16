import { describe, expect, it } from 'vitest';
import type { Fixture } from '../model';
import {
  defaultSpread,
  distribute,
  selectGrid,
  validateGrid,
  validateSpread,
  type GridPoint,
  type Spread,
} from '../selectionGrid';

const bar = (n: number, extra: Partial<Fixture> = {}): Fixture =>
  ({
    id: 'p' + n,
    name: 'Bar ' + n,
    x: 0.5,
    y: 0.25,
    depth: n / 12,
    width: 0.8,
    height: 0.1,
    rotation: 0,
    group: n % 2 ? 'truss' : 'center',
    kind: 'strip',
    ledCount: 12,
    profile: 'rgb',
    ...extra,
  }) as Fixture;
const rig = Array.from({ length: 10 }, (_, i) => bar(i + 1));
const patch = new Map(rig.map((f) => [f.id, f]));
const ids = (points: GridPoint[]) => points.map((p) => p.id);
const ranks = (points: GridPoint[], options: Partial<Spread>) =>
  distribute(points, { ...defaultSpread, ...options }).map((p) => p.rank);

describe('3D selection grid', () => {
  it('resolves explicit patch order, reversed ranges, role labels and stable IDs', () => {
    expect(ids(selectGrid(rig, 'Fixture 1 Thru 10'))).toEqual(rig.map((f) => f.id));
    expect(ids(selectGrid(rig, '1-4,6,9'))).toEqual(['p1', 'p2', 'p3', 'p4', 'p6', 'p9']);
    expect(ids(selectGrid(rig, '10 THROUGH 8 + 1'))).toEqual(['p10', 'p9', 'p8', 'p1']);
    expect(ids(selectGrid(rig, 'overhead'))).toEqual(['p1', 'p3', 'p5', 'p7', 'p9']);
    expect(selectGrid(rig, 'truss')).toEqual(selectGrid(rig, 'Overhead'));
    expect(selectGrid(rig, 'center')).toEqual(selectGrid(rig, 'Center Stage'));
    const stored = selectGrid(rig, 'all');
    const changed = rig.map((f) => ({ ...f, x: 0.1 })).reverse();
    validateGrid(stored, new Map(changed.map((f) => [f.id, f])));
    expect(stored[0]).toEqual({ id: 'p1', x: 0.5, y: 0.25, z: 1 / 12 });
  });
  it('keeps one-based child identities including cell 10, and uses real serpentine positions', () => {
    expect(selectGrid(rig, '1.2 thru 1.6').map((p) => p.cell)).toEqual([2, 3, 4, 5, 6]);
    expect(selectGrid(rig, '1.10-1.8,2').map((p) => p.cell)).toEqual([10, 9, 8, undefined]);
    const tile = bar(1, { kind: 'matrix', ledCount: 6, width: 0.6, height: 0.4, y: 0.5 });
    const members = selectGrid([tile], '1.*');
    expect(ranks(members, { axis: 'x' })).toEqual([0, 0.5, 1, 1, 0.5, 0]);
    expect(ranks(members, { axis: 'y' })).toEqual([0, 0, 0, 1, 1, 1]);
    expect(ranks(members, { axis: 'z' })).toEqual([0, 0, 0, 0, 0, 0]);
    const rotated = selectGrid([{ ...tile, rotation: 90 }], '1.*');
    expect(ranks(rotated, { axis: 'x' })).toEqual([1, 1, 1, 0, 0, 0]);
  });
  it('requires a local dimmer or all three local color assignments', () => {
    const f = bar(1, {
      ledCount: 3,
      personality: {
        manufacturer: 'Lab',
        name: 'Test',
        mode: 'Test',
        cells: 3,
        panRange: 1,
        tiltRange: 1,
        channels: [
          { name: 'Dimmer', role: 'dimmer', cell: 1 },
          { name: 'Red', role: 'red', cell: 2 },
          { name: 'Green', role: 'green', cell: 2 },
          { name: 'Blue', role: 'blue', cell: 2 },
          { name: 'Red', role: 'red', cell: 3 },
          { name: 'Green', role: 'green' },
          { name: 'Blue', role: 'blue' },
        ],
      },
    });
    expect(selectGrid([f], '1.1-1.2')).toHaveLength(2);
    expect(() => selectGrid([f], '1.3')).toThrow(/independent/);
    expect(() => selectGrid([bar(1, { ledCount: 1 })], '1.1')).toThrow(/independent/);
    expect(() => selectGrid([bar(1, { profile: 'head' })], '1.1')).toThrow(/independent/);
  });
  it('rejects invalid IDs, parent vs child overlap, malformed ranges and oversized selections', () => {
    for (const text of [
      '',
      'wings',
      '1,1',
      '1.2,1.2',
      '1,1.2',
      '1.2,1',
      '0',
      '11',
      '1.0',
      '1.13',
      '1.3 thru 2.4',
      '1.2 thru 3',
      '1 thru 2.2',
      '1.* thru 2.*',
      '1,',
      '1.2abc',
      '1-foo',
    ])
      expect(() => selectGrid(rig, text), text).toThrow();
    const p = selectGrid(rig, '1')[0];
    for (const edit of [
      { x: NaN },
      { z: Infinity },
      { id: 'missing' },
      { cell: 1.5 },
      { cell: 0 },
      { cell: 13 },
    ])
      expect(() => validateGrid([{ ...p, ...edit }], patch)).toThrow();
    expect(() => selectGrid([bar(1, { ledCount: 250000 })], '1.*')).toThrow(/8,192/);
    expect(selectGrid([bar(1, { ledCount: 8192 })], '1.*')).toHaveLength(8192);
  });
  it('interleaves occupied columns across rows and applies timing on the active set only', () => {
    const grid = selectGrid(rig, '4-1,5,6');
    const clone = structuredClone(grid);
    const rendered = distribute(grid, {
      ...defaultSpread,
      axis: 'z',
      every: 2,
      offset: 1,
      phase: [-90, 270],
      delay: [0, 2],
      fade: [3, 1],
    });
    expect(ids(rendered)).toEqual(['p4', 'p2', 'p6']);
    expect(rendered.map((p) => [p.phase, p.delay, p.fade])).toEqual([
      [90, 1, 2],
      [-90, 0, 3],
      [270, 2, 1],
    ]);
    expect(grid).toEqual(clone);
    expect(distribute(grid, { ...defaultSpread, axis: 'x', every: 2, offset: 1 })).toEqual([]);
    const tile = selectGrid([bar(1, { kind: 'matrix', ledCount: 6, width: 0.6, height: 0.4 })], '1.*');
    expect(distribute(tile, { ...defaultSpread, axis: 'x', every: 2, offset: 1 }).map((p) => p.cell)).toEqual(
      [2, 5],
    );
  });
  it('mirrors wings with even, odd, blocked and reversed phase distributions', () => {
    const grid = selectGrid(rig, 'all');
    expect(ranks(grid.slice(0, 6), { wings: 2 })).toEqual([0, 0.5, 1, 1, 0.5, 0]);
    expect(ranks(grid.slice(0, 5), { wings: 2 })).toEqual([0, 0.5, 1, 0.5, 0]);
    expect(ranks(grid, { wings: 2, block: 2 })).toEqual([0, 0, 0.5, 0.5, 1, 1, 0.5, 0.5, 0, 0]);
    expect(ranks(grid.slice(0, 8), { wings: 4 })).toEqual([0, 1, 1, 0, 0, 1, 1, 0]);
    expect(ranks(grid.slice(0, 6), { block: 2 })).toEqual([0, 0, 0.5, 0.5, 1, 1]);
    expect(
      distribute(grid.slice(0, 5), { ...defaultSpread, wings: 2, phase: [360, 0] }).map((p) => p.phase),
    ).toEqual([360, 180, 0, 180, 360]);
  });
  it('validates ranges, finite endpoint values and zero-based offsets', () => {
    validateSpread({ ...defaultSpread, phase: [-360, 360], fade: [120, 0], delay: [0, 120] });
    for (const change of [
      { every: 0 },
      { offset: -1 },
      { offset: 1 },
      { block: 0.5 },
      { wings: 8193 },
      { axis: 'depth' },
      { delay: [-1, 0] },
      { phase: [0, 361] },
      { phase: [0, NaN] },
      { fade: [0, 121] },
      { fade: [0] },
    ])
      expect(() => validateSpread({ ...defaultSpread, ...change } as Spread)).toThrow();
  });
});
