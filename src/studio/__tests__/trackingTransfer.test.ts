import { describe, expect, it } from 'vitest';
import { bundleSummary, exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { threeVoices } from '../counterpoint';
import { isolatedBackground } from '../executorRuntime';
import { makeExecutor } from '../executorDesign';
import { copyFixtureTiming, removeFixtureTiming, remapFixtureTiming } from '../fixtureTimingRefs';
import { mergeRig, validateShow } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { applyTour } from '../tourShow';
import { protectInstruction, trackingAt } from '../tracking';

const level = { value: 0.4, owner: 'operator', kind: 'block', protected: true } as const;
const color = { value: '#b8a7e4', owner: 'assistant', kind: 'move' } as const;

function plot(...ids: string[]) {
  const show = createShow('blank');
  show.duration = 40;
  show.fixtures = ids.map((id, i) =>
    fixture('moving_head', 'truss', 0.3, 0.2, 0.8, { id, name: 'Head ' + i, dmxChannel: 1 + i * 8 }),
  );
  show.cues = [0, 10, 20, 30].map((time, i) => ({
    ...show.cues[0],
    id: 'q' + i,
    time,
    layers: [makeLayer({ target: 'all' })],
  }));
  return validateShow(show);
}

describe('tracking across show handoffs', () => {
  it('copies independent instructions and trims empty maps on patch changes', () => {
    const s = plot('a', 'b');
    const q = s.cues[0];
    q.tracking = { a: { level: { ...level }, color } };
    copyFixtureTiming(q, 'a', 'b');
    q.tracking.b.level!.value = 0;
    expect(q.tracking.a.level).toEqual(level);
    const next = mergeRig(s, [s.fixtures[1]]);
    expect(next.cues[0].tracking).toEqual({ b: q.tracking.b });
    expect(q.tracking.a).toBeDefined();
    removeFixtureTiming(next.cues[0], 'b');
    expect(next.cues[0]).not.toHaveProperty('tracking');
    const hostile = { ...q };
    copyFixtureTiming(hostile, 'a', '__proto__');
    expect(Object.hasOwn(hostile.tracking!, '__proto__')).toBe(true);
    expect(hostile.tracking!['__proto__'].level).toEqual(level);
    expect(() => remapFixtureTiming(q, () => ['same'])).toThrow(/multiple tracking/i);
  });

  it('remaps, clones and reports missing assignments in transfers', () => {
    const s = plot('a', 'b');
    s.cues[0].tracking = { a: { level }, b: { color } };
    const result = applyTour(s, plot('x', 'y'), {
      mode: 'identity',
      roles: {},
      pins: { a: ['x', 'y'], b: [] },
    });
    const rows = result.show.cues[0].tracking!;
    expect(rows).toEqual({ x: { level }, y: { level } });
    expect(result.warnings.join()).toMatch(/removed tracking.*Head 1/i);
    rows.x.level!.value = null;
    expect(rows.y.level).toEqual(level);
    expect(s.cues[0].tracking).toEqual({ a: { level }, b: { color } });
  });

  it('blocks an unmatched protected fixture even after a skip, until the operator unlocks the source', () => {
    const s = plot('a', 'b');
    s.cues[1].tracking = { b: { color, level } };
    const dest = plot('a');
    const rules = { mode: 'identity' as const, roles: {}, pins: {} };
    const skip = { ...rules, pins: { b: [] } };
    const before = structuredClone(s);
    for (const map of [rules, skip, { ...rules, roles: { truss: null } }]) {
      expect(() => applyTour(s, dest, map)).toThrow(/Cue 2.*Head 1.*protected.*Level.*Cue tracking/i);
    }
    expect(s).toEqual(before);
    s.cues = protectInstruction(s.cues, 1, 'b', 'level', false);
    const result = applyTour(s, dest, skip);
    expect(result.show.cues[1].tracking).toBeUndefined();
    expect(result.warnings.join()).toMatch(/removed tracking.*Cue 2.*Head 1/i);
  });

  it('protects a stored playback restore even when the value is null and the author was the assistant', () => {
    const s = plot('a', 'b');
    const x = { ...makeExecutor(7, s.cues), trackingPriority: 0 };
    const restore = { value: null, owner: 'assistant', kind: 'restore', protected: true } as const;
    x.steps[2].tracking = { a: { pan: restore } };
    s.executors = [x];
    const rules = { mode: 'identity' as const, roles: {}, pins: { a: [] } };
    expect(() => applyTour(s, plot('b'), rules)).toThrow(/Playback 7 \/ step 3.*Head 0.*protected.*Pan/i);
    const next = applyTour(s, plot('b', 'x'), { ...rules, pins: { a: ['x'] } });
    expect(next.show.executors![0].steps[2].tracking).toEqual({ x: { pan: restore } });
  });

  it('rejects the entire assignment when just one clone cannot reproduce a protected cell', () => {
    const bar = (id: string, count: number, channel: number) =>
      fixture('strip', 'rim', 0.5, 0.4, 0.4, { id, name: id, ledCount: count, dmxChannel: channel });
    const s = plot('a');
    s.fixtures = [bar('original', 6, 1)];
    s.cues[0].tracking = { original: { 'cell:5:color': { ...color, protected: true } } };
    const dest = plot('x', 'y');
    dest.fixtures = [bar('full', 6, 1), bar('short', 4, 41)];
    const rules = { mode: 'identity' as const, roles: {}, pins: { original: ['full', 'short'] } };
    const before = structuredClone(s);
    expect(() => applyTour(s, dest, rules)).toThrow(/Cue 1.*original.*short.*protected.*Cell 5 color/i);
    expect(s).toEqual(before);
    const corrected = applyTour(s, dest, { ...rules, pins: { original: ['full'] } });
    expect(corrected.show.cues[0].tracking).toEqual({ full: s.cues[0].tracking.original });
  });

  it('carries dropped source cues into a range by attribute, including releases and protected blocks', () => {
    const s = plot('a', 'b');
    s.cues[0].tracking = { a: { level }, b: { color: { ...color, value: null } } };
    s.cues[1].tracking = { a: { color } };
    const packed = parseBundle(exportBundle(s, 'cues', { first: 2, last: 3 }));
    if (packed.kind !== 'cues') throw Error();
    expect(packed.refs.map((f) => f.id)).toEqual(['a', 'b']);
    const result = importBundle(plot('x', 'y'), packed);
    expect(result.cues[0].tracking).toEqual({ x: { level, color }, y: s.cues[0].tracking.b });
    expect(result.cues[1].tracking).toBeUndefined();
    expect(s.cues[1].tracking).toEqual({ a: { color } });
    expect(bundleSummary(packed)).toContain('2 tracking rows');
    const warnings: string[] = [];
    const omitted = importBundle(plot('x'), packed, { reconcile: 'omit', warnings });
    expect(omitted.cues[0].tracking).toEqual({ x: { level, color } });
    expect(warnings.join()).toMatch(/tracking rows.*unmatched/i);
    packed.refs.pop();
    expect(() => importBundle(s, packed)).toThrow(/tracked fixture/i);
  });

  it('isolates a pasted segment and restores the following look without erasing explicit moves', () => {
    const s = plot('x', 'y');
    s.cues[0].tracking = { x: { level } };
    s.cues[1].tracking = { x: { color } };
    const sample = plot('x', 'y');
    sample.cues[1].time = 5;
    sample.cues[0].tracking = { x: { color: { ...color, value: '#f05bc4' } }, y: { level } };
    const packed = parseBundle(exportBundle(sample, 'cues', { first: 1, last: 1 }));
    const before = structuredClone(s);
    const result = importBundle(s, packed, { mode: 'append', at: 0.5 });
    expect(result.cues[1].tracking!.x.level).toMatchObject({ value: null, kind: 'restore' });
    expect(trackingAt(result.cues, result.cues[1])!.get('x')?.level).toBeUndefined();
    expect(result.cues[2].tracking!.x).toEqual({ level: { ...level, kind: 'restore' }, color });
    expect(result.cues[2].tracking!.y.level?.value).toBeNull();
    expect(trackingAt(result.cues, result.cues[3])!.has('y')).toBe(false);
    expect(s).toEqual(before);
  });

  it('isolates main-stack moves from snapshots, imported playback steps and solo previews', () => {
    const s = plot('a');
    s.cues[0].tracking = { a: { level } };
    const x = makeExecutor(1, s.cues);
    expect(x.steps[0]).not.toHaveProperty('tracking');
    expect(trackingAt(s.cues, isolatedBackground(s.cues[2]))).toBeUndefined();
    x.steps[0].tracking = { a: { level } };
    expect(() => validateShow({ ...s, executors: [x] })).toThrow(/main cues only/);
  });

  it('preserves moves in a production ZIP together with pixel feeds and the MVR deck height', async () => {
    const s = createShow('strip120');
    s.venue.mvrFloorMm = -500;
    s.fixtures[0].pixelFeed = 'matrix-center';
    const q = threeVoices().cues.find((c) => c.pixelTracks)!;
    s.cues[0].pixels = q.pixels;
    s.cues[0].pixelTracks = q.pixelTracks;
    s.cues[0].tracking = { [s.fixtures[0].id]: { level, color } };
    const restored = importBundle(plot('a'), await readBundle(new Blob([productionZip(s)])));
    expect(restored).toEqual(s);
  });
});
