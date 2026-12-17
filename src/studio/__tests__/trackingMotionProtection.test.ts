import { describe, expect, it } from 'vitest';
import { agentCue } from '../agentInspect';
import { exportBundle, parseBundle } from '../bundleData';
import { importBundle } from '../bundleMerge';
import { cadModeImpact } from '../cadModeImpact';
import { finalizeCadPatch } from '../cadReplacements';
import { applyCadRoutes, cadRouteNeeds } from '../cadRoute';
import { conformCues } from '../cueConform';
import { makeExecutor } from '../executorDesign';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { fitToTrack, validateShow } from '../model';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { setKept } from '../programFields';
import { guardProgram } from '../programming';
import { changes, planContext } from '../showPlan';
import { applyTour } from '../tourShow';
import { editTracking, trackedSource } from '../tracking';
import { guardProtectedTracking } from '../trackingCommands';
import { sameInstruction } from '../trackingRange';
import { carryTracking, reviewTrackingRebuild } from '../trackingRebuild';

const mode = (key: string) => factory.find(p => p.catalog === key)!;
const wash = 'rogue-r2x-wash-15';
const move = (value: number) => ({ kind: 'move', owner: 'operator', protected: true, value } as const);
const path = () => ({
  ...move(18),
  keys: [{ time: 0, value: 18 }, { time: 1, value: 48 }, { time: 3, value: 21 }],
});
function rig() {
  const s = createShow('blank');
  s.fixtures = ['left', 'right', 'other'].map((id, i) => applyPersonality(
    fixture('moving_head', 'truss', 0.2 + i * 0.2, 0.3, 0.2, { name: id, id, dmxChannel: 128 * i + 1 }),
    mode('rivale-65'), true,
  ));
  s.cues = s.cues.slice(0, 4).map((q, i) => ({ ...q, time: i * 10 }));
  s.duration = 40;
  s.cues[0].tracking = { left: { zoom: path() } };
  return validateShow(s);
}

describe('Motion preservation across production edits', () => {
  it('round trips native and recovery files and refuses motion outside a main cue', () => {
    const s = rig();
    for (const encode of [serializeNative, serializeAutosave]) {
      const reopened = validateShow(JSON.parse(encode(s)));
      expect(reopened.cues[0].tracking).toEqual(s.cues[0].tracking);
    }
    const executor = makeExecutor(1, [s.cues[0]]);
    expect(executor.steps[0].tracking).toBeUndefined();
    executor.trackingPriority = 40;
    executor.steps[0].tracking = s.cues[0].tracking;
    expect(() => validateShow({ ...s, executors: [executor] })).toThrow(/main cue/i);
    s.cues[1].time = 2.99;
    expect(() => validateShow(s)).toThrow(/beyond this cue/i);
  });

  it('blocks changing even an interior key in protected instructions and kept layers', () => {
    const s = rig();
    const layer = s.cues[0].layers[0];
    layer.mask = ['left'];
    layer.zoom = 18;
    setKept(layer, 'zoom', true);
    const after = structuredClone(s);
    const a = s.cues[0].tracking!.left.zoom!;
    const b = after.cues[0].tracking!.left.zoom!;
    expect(sameInstruction(a, b)).toBe(true);
    expect(() => guardProgram(s, after)).not.toThrow();
    b.keys![1].time = 1.1;
    expect(sameInstruction(a, b)).toBe(false);
    expect(() => guardProtectedTracking(s, after)).toThrow(/protected zoom/i);
    expect(() => guardProgram(s, after)).toThrow(/protected zoom/i);
    expect(reviewTrackingRebuild(s.cues, after.cues).conflicts[0].code).toBe('instruction');
    b.keys![1].time = 1;
    b.keys![1].value = 45;
    expect(sameInstruction(a, b)).toBe(false);
    expect(() => guardProtectedTracking(s, after)).toThrow(/protected zoom/i);
    carryTracking(s.cues, after.cues);
    expect(after.cues[0].tracking).toEqual(s.cues[0].tracking);
    expect(after.cues[0].tracking!.left.zoom!.keys).not.toBe(a.keys);
    after.cues.splice(1, 0, { ...s.cues[1], id: 'split', time: 2 });
    expect(reviewTrackingRebuild(s.cues, after.cues).conflicts[0].code).toBe('interval');
  });

  it('reports active keys, inherited holds and interior-only edits to the assistant', () => {
    const s = rig();
    const selected = { cue: 0, layer: 0, fixture: 0 };
    const active = agentCue(s, 1).tracking;
    expect(active.movingLanes).toBe(1);
    expect(active.examples[0]).toMatchObject({
      fixture: 1, attribute: 'zoom', value: 18, keyCount: 3, omittedKeys: 0,
      keys: path().keys.map((k, i) => ({ key: i + 1, ...k })),
    });
    const hold = agentCue(s, 2).tracking;
    expect(hold.movingLanes).toBe(0);
    expect(hold.examples[0]).toMatchObject({ originCue: 1, value: 21 });
    expect(hold.examples[0]).not.toHaveProperty('keys');
    expect(planContext(s, selected, '', 'Check keyframes')).toContain('Fixture 1 tracked zoom');
    expect(planContext(s, { ...selected, cue: 1 })).toContain('zoom from cue 1 · 21°');
    expect(changes(s, structuredClone(s))).toEqual([]);
    const after = structuredClone(s);
    after.cues[0].tracking!.left.zoom!.keys![1].time = 1.5;
    const diff = changes(s, after);
    expect(diff).toMatchObject([{ cue: 0, previewTime: 1.5, fields: [{
      label: 'Fixture 1 · tracked zoom · Key 2', before: '48° at 1 s', after: '48° at 1.5 s',
    }] }]);
    s.cues[0].tracking!.left.zoom!.keys = Array.from({ length: 25 }, (_, n) => ({ time: n / 4, value: 18 + n }));
    const sample = agentCue(s, 1).tracking.examples[0];
    expect(sample).toMatchObject({ keyCount: 25, omittedKeys: 17 });
    expect(sample.keys?.at(-1)).toEqual({ key: 25, time: 6, value: 42 });
  });

  it('checks endpoint holds against protected inputs in later cues', () => {
    const s = rig();
    const layer = s.cues[1].layers[0];
    layer.mask = ['left'];
    layer.zoom = 21;
    setKept(layer, 'zoom', true);
    const after = structuredClone(s);
    after.cues[0].tracking!.left.zoom!.keys![1].value = 40;
    expect(() => guardProgram(s, after)).not.toThrow();
    after.cues[0].tracking!.left.zoom!.keys![2].value = 20;
    expect(() => guardProgram(s, after)).toThrow(/protected zoom/i);
  });

  it('keeps authored paths but captures inherited endpoints for cue packages and restores', () => {
    const s = rig();
    s.cues[1].tracking = { left: { pan: path() } };
    const pack = parseBundle(exportBundle(s, 'cues', { first: 2, last: 2 }));
    if (pack.kind !== 'cues') throw Error('Missing cues');
    expect(pack.cues[0].tracking?.left).toEqual({ pan: path(), zoom: move(21) });
    const added = rig();
    added.cues = [added.cues[0]];
    added.duration = 4;
    const merged = importBundle(s, parseBundle(exportBundle(added, 'cues')), { mode: 'append', at: 4 });
    expect(merged.cues[1].tracking?.left.zoom).toEqual(path());
    expect(merged.cues[2].tracking?.left.zoom).toEqual({ ...move(21), kind: 'restore' });
    expect(() => importBundle(s, parseBundle(exportBundle(added, 'cues')), { mode: 'append', at: 2 }))
      .toThrow(/beyond this cue/i);
    const result = editTracking(s.cues, { index: 0, id: 'left', attr: 'zoom', operation: 'only',
      value: 20, owner: 'operator' });
    expect(result[1].tracking?.left.zoom).toEqual({ ...move(21), kind: 'restore' });
  });

  it('retimes each side of conformed boundaries without editing the source and scales the full song', () => {
    const s = rig();
    s.cues[1].tracking = { left: { zoom: path() } };
    const result = conformCues(s, [{ number: 2, time: 5 }]).show;
    const times = (i: number) => result.cues[i].tracking!.left.zoom!.keys!.map(k => k.time);
    expect(times(0)).toEqual([0, 0.5, 1.5]);
    expect(times(1)).toEqual([0, 1.5, 4.5]);
    expect(s.cues[0].tracking?.left.zoom).toEqual(path());
    expect(s.cues[1].tracking?.left.zoom).toEqual(path());
    fitToTrack(result, 80);
    expect(times(0)).toEqual([0, 1, 3]);
    expect(times(1)).toEqual([0, 3, 9]);
    expect(() => validateShow(result)).not.toThrow();
  });

  it('finds a hidden zoom excursion, routes the motion, and keeps both synthetic releases static', () => {
    const s = rig();
    s.cues[0].tracking = { left: { zoom: move(18) } };
    s.cues[1].tracking = { left: { zoom: path() } };
    s.cues[3].tracking = { left: { zoom: move(21) } };
    const replacement = applyPersonality(s.fixtures[0], mode(wash));
    s.fixtures[2] = applyPersonality(s.fixtures[2], mode(wash));
    const staged = new Set(['left']);
    const destination = structuredClone(s);
    destination.fixtures[0] = replacement;
    const before = new Map(s.fixtures.map(f => [f.id, f]));
    expect(() => finalizeCadPatch(s, before, new Map(before).set('left', replacement))).toThrow(/keyframe/i);
    expect(cadModeImpact(s, 'left', wash, new Map())!.rows).toContainEqual(
      expect.objectContaining({ attribute: 'zoom', status: 'blocked', first: 2 }),
    );
    expect(() => applyTour(s, destination, { mode: 'identity', pins: {}, roles: {} })).toThrow(/keyframe/i);
    expect(cadRouteNeeds(s, 'left', replacement, staged)).toMatchObject([
      { first: 2, last: 3, attribute: 'zoom', targets: ['right'] },
    ]);
    applyCadRoutes(s, 'left', replacement, staged, [{ first: 2, attribute: 'zoom', to: 'right' }]);
    s.fixtures[0] = replacement;
    const assigned = s.cues[1].tracking!.right.zoom!;
    expect(assigned.keys).toEqual(path().keys);
    expect(assigned.transfers?.[0].keys).toEqual(assigned.keys);
    expect(assigned.transfers?.[0].keys).not.toBe(assigned.keys);
    for (const release of [s.cues[1].tracking!.left.zoom!, s.cues[3].tracking!.right.zoom!]) {
      expect(release.value).toBeNull();
      expect(release.keys).toBeUndefined();
    }
    const reopened = validateShow(JSON.parse(serializeNative(s)));
    expect(trackedSource(reopened.cues, 2, 'right', 'zoom')?.value).toBe(21);
    assigned.transfers![0].keys![1].value = 999;
    expect(() => validateShow(s)).toThrow();
  });
});
