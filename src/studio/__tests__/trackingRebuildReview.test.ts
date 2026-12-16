import { describe, expect, it } from 'vitest';
import type { Cue } from '../model';
import { createShow } from '../presets';
import { editTracking } from '../tracking';
import { assertTrackingKept, carryTracking, destinations, reviewTrackingRebuild } from '../trackingRebuild';

function stack(times: number[], prefix: string): Cue[] {
  const base = createShow('blank').cues[0];
  return times.map((time, i) => ({ ...structuredClone(base), id: prefix + i, time, name: 'Repeated name' }));
}

describe('Score rebuild review', () => {
  it('matches unique IDs and musical boundaries even on cues without tracking', () => {
    const before = stack([0, 3, 6, 9, 12], 'old');
    const after = stack([0, 3, 4, 6.01, 8.995, 9.005, 12], 'new');
    after[2].id = before[1].id;
    expect(destinations(before, after)).toEqual([0, 2, 3, -1, 6]);
    after[1].id = before[1].id;
    expect(destinations(before, after)[1]).toBe(-1);
    expect(destinations(stack([0, 3], 'a'), stack([0, 3, 3], 'b'))).toEqual([0, -1]);
  });

  it('merges incoming fixture and lane additions without overwriting the original operator move', () => {
    const before = stack([0, 4], 'old');
    const after = stack([0, 4], 'new');
    const move = { owner: 'assistant', kind: 'move' } as const;
    before[1].tracking = {
      ['__proto__']: { pan: { kind: 'move', owner: 'operator', value: 10, protected: true } },
    };
    after[1].tracking = {
      ['__proto__']: { pan: { ...move, value: 30 }, tilt: { ...move, value: 13 } },
      wash: { color: { ...move, value: '#ff6600' } },
    };
    const original = structuredClone(before);
    const generated = after[1].tracking;
    carryTracking(before, after);
    expect(after[1].tracking).toEqual({
      ['__proto__']: { ...before[1].tracking['__proto__'], tilt: { ...move, value: 13 } },
      wash: generated.wash,
    });
    expect(generated['__proto__'].pan!.value).toBe(30);
    after[1].tracking!['__proto__'].pan!.value = 20;
    expect(before).toEqual(original);
  });

  it('counts carried instructions by author, lock and restore, and identifies the exact conflicting lane', () => {
    const initial = stack([0, 4, 8], 'old');
    initial[0].tracking = { head: { pan: { kind: 'move', owner: 'assistant', value: 21 } } };
    const before = editTracking(initial, {
      id: 'head', index: 1, attr: 'pan', owner: 'operator', operation: 'only', value: -14,
    });
    const after = stack([0, 4, 6, 8], 'new');
    after[2].tracking = { head: { tilt: { kind: 'move', owner: 'assistant', value: 5 } } };
    carryTracking(before, after);
    expect(reviewTrackingRebuild(before, after)).toMatchObject({
      ok: true, total: 3, carried: 3, operator: 1, locked: 1, restores: 1, added: 1, conflicts: [],
    });
    after[3].tracking!.head.pan!.kind = 'move';
    const review = reviewTrackingRebuild(before, after);
    expect(review).toMatchObject({
      ok: false, carried: 2, conflicts: [{ beforeIndex: 2, afterIndex: 3, fixtureId: 'head', attr: 'pan' }],
    });
    expect(() => assertTrackingKept(before, after)).toThrow(review.conflicts[0].message);
    expect(review.conflicts[0].message).toMatch(/pan/i);
    expect(reviewTrackingRebuild(before, after.slice(0, 3)).conflicts[0]).toMatchObject({
      beforeIndex: 2, afterIndex: -1, fixtureId: 'head', attr: 'pan',
    });
  });

  it('preserves unlocked human intervals during a full rewrite but allows fresh moves after release', () => {
    const before = stack([0, 4, 8], 'old');
    const operator = { kind: 'move', owner: 'operator' } as const;
    const generated = { kind: 'move', owner: 'assistant' } as const;
    before[1].tracking = { head: { zoom: { ...operator, value: 16 }, tilt: { ...generated, value: 13 } } };
    before[2].tracking = { head: { zoom: { ...operator, value: null } } };
    const after = stack([0, 4, 5, 8, 10], 'new');
    after[2].tracking = { head: { zoom: { ...generated, value: 30 }, tilt: { ...generated, value: 25 } } };
    after[4].tracking = { head: { zoom: { ...generated, value: 40 } } };
    carryTracking(before, after);
    expect(reviewTrackingRebuild(before, after, 12, 12)).toMatchObject({
      ok: false, total: 3, operator: 2, locked: 0, added: 3,
      conflicts: [{ code: 'interval', beforeIndex: 1, afterIndex: 2, fixtureId: 'head', attr: 'zoom' }],
    });
    delete after[2].tracking!.head.zoom;
    expect(() => assertTrackingKept(before, after, 12, 16)).not.toThrow();
    const retimed = structuredClone(before);
    retimed[2].time = 9;
    expect(reviewTrackingRebuild(before, retimed).conflicts[0]).toMatchObject({
      code: 'interval', beforeIndex: 1, afterIndex: 2, fixtureId: 'head', attr: 'zoom',
    });
    expect(reviewTrackingRebuild(before.slice(0, 2), retimed.slice(0, 2), 8, 12).conflicts[0])
      .toMatchObject({ code: 'duration', beforeIndex: 1, attr: 'zoom' });
  });

  it('rejects a generated emitter that masks a human parent when the hold begins, but permits unrelated cells', () => {
    const before = stack([0, 4, 8], 'old');
    const generated = { kind: 'move', owner: 'assistant' } as const;
    before[1].tracking = { strip: { level: { kind: 'move', owner: 'operator', value: 0 } } };
    before[2].tracking = { strip: { level: { kind: 'move', owner: 'operator', value: null } } };
    const after = stack([0, 2, 4, 6, 8, 10], 'new');
    after[1].tracking = { strip: { 'cell:5:level': { ...generated, value: 0.6 } } };
    after[3].tracking = { strip: { 'cell:5:color': { ...generated, value: '#ffeedd' } } };
    after[5].tracking = { strip: { 'cell:6:level': { ...generated, value: 0.45 } } };
    carryTracking(before, after);
    expect(reviewTrackingRebuild(before, after)).toMatchObject({
      ok: false, operator: 2, locked: 0, added: 3, carried: 2,
      conflicts: [{ code: 'emitter', beforeIndex: 1, afterIndex: 2, fixtureId: 'strip', attr: 'cell:5:level' }],
    });
    after[1].tracking = undefined;
    expect(() => assertTrackingKept(before, after)).not.toThrow();
  });
});
