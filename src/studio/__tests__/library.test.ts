import { describe, expect, it } from 'vitest';
import {
  allUses,
  attributes,
  detachEdits,
  linkLayer,
  makeEntry,
  maxLibrary,
  samePalette,
  selection,
  syncLibrary,
  unlinkLayer,
  usesOf,
  validateLibrary,
  validPoint,
  type LibraryEntry,
  type LibraryKind,
} from '../library';
import { makeExecutor } from '../executorDesign';
import { mergeRig, validateShow } from '../model';
import { createShow, fixture, makeLayer } from '../presets';

function linked() {
  const s = createShow('blank');
  const fixtures = [fixture('moving_head', 'truss'), fixture('spot', 'truss'), fixture('strip', 'wings')];
  s.fixtures = fixtures;
  const l = makeLayer({
    target: 'truss',
    colors: ['#CC2200', '#22CC00', '#0022CC'],
    movement: 'circle',
    speed: 0.8,
    point: { x: 0.4, y: 0.9, depth: 0.6 },
    zoom: 15,
    gobo: 'dots',
    travel: 0.7,
    phase: 0.2,
    level: 0.73,
    signal: 'mid',
    amount: 0.3,
  });
  const cue = s.cues[0];
  s.cues = [cue];
  cue.layers = [l];
  cue.focus[fixtures[0].id] = { pan: 10, tilt: 30 };
  const entries = (Object.keys(attributes) as LibraryKind[]).map((k) => makeEntry(s, k, 'My ' + k, l));
  s.library = entries;
  for (const entry of entries) linkLayer(l, entry);
  const x = makeExecutor(5, [cue, cue]);
  s.executors = [x];
  const entry = (kind: LibraryKind) => entries.find((e) => e.kind === kind)!;
  const first = x.steps[0].layers[0],
    last = x.steps[1].layers[0];
  validateShow(s);
  return { s, l, first, last, entry, x, fixtures };
}
describe('Stored palettes and linked snapshots', () => {
  it('copies all six families across cue and playback steps without shared mutable arrays or points', () => {
    const { s, l, first, last, entry, x } = linked();
    const before = structuredClone(s);
    const saved = JSON.parse(JSON.stringify(s));
    validateShow(saved);
    expect(saved).toEqual(before);
    expect(Array.from(allUses(s))).toHaveLength(3);
    for (const v of s.library!) {
      expect(usesOf(s, v.id)).toMatchObject([
        { layer: l, index: 0 },
        { executor: x, step: 0 },
        { executor: x, step: 1 },
      ]);
      for (const layer of [l, first, last]) expect(samePalette(layer, v)).toBe(true);
    }
    expect(l.colors).not.toBe(entry('color').values.colors);
    expect(first.point).not.toBe(l.point);
    expect(last.mask).not.toBe(l.mask);
    expect(s).toEqual(before);
  });
  it('detects stale values on load, then synchronizes every subscriber with independent storage', () => {
    const { s, l, first, last, entry } = linked();
    const p = entry('point'),
      c = entry('color'),
      m = entry('move');
    p.values.point!.depth = 0.21;
    c.values.colors![0] = '#abc123';
    delete m.values.phase;
    expect(() => validateShow(s)).toThrow(/differ/i);
    syncLibrary(s);
    validateShow(s);
    for (const v of [l, first, last]) {
      expect(v.point).toEqual({ x: 0.4, y: 0.9, depth: 0.21 });
      expect(v.colors[0]).toBe('#abc123');
      expect(v.phase).toBeUndefined();
      expect(v.point).not.toBe(p.values.point);
      expect(v.colors).not.toBe(c.values.colors);
    }
    expect(first.point).not.toBe(last.point);
    expect(first.colors).not.toBe(last.colors);
  });
  it('unlinks without changing resolved attributes and stops updates to that layer only', () => {
    const { s, l, first, last, entry } = linked();
    const original = structuredClone(first);
    for (const e of s.library!) unlinkLayer(first, e.kind);
    delete original.links;
    expect(first).toEqual(original);
    entry('point').values.point!.x = 0.2;
    syncLibrary(s);
    expect(first).toEqual(original);
    expect([l.point!.x, last.point!.x]).toEqual([0.2, 0.2]);
    expect(usesOf(s, entry('point').id)).toHaveLength(2);
    validateShow(s);
  });
  it('detaches local playback changes at attribute family granularity', () => {
    const { s, l, first, last, entry } = linked();
    const links = { ...l.links };
    first.zoom = 12;
    first.colors[2] = '#123456';
    first.name = 'Custom';
    expect(() => validateLibrary(s)).toThrow();
    expect(detachEdits(s)).toBe(2);
    expect(detachEdits(s)).toBe(0);
    delete links.color;
    delete links.beam;
    expect(first.links).toEqual(links);
    expect(l.links).toEqual(last.links);
    expect(l.links!.color).toBe(entry('color').id);
    entry('beam').values.zoom = 20;
    entry('color').values.colors![2] = '#ddaa22';
    entry('level').values.level = 0.22;
    syncLibrary(s);
    expect(first).toMatchObject({ zoom: 12, level: 0.22, gobo: 'dots', name: 'Custom' });
    expect(first.colors[2]).toBe('#123456');
    expect([last.zoom, l.zoom]).toEqual([20, 20]);
    expect([last.colors[2], l.colors[2]]).toEqual(['#ddaa22', '#ddaa22']);
    validateShow(s);
  });
  it('keeps explicit selections, trims deleted IDs everywhere and never expands an empty group', () => {
    const { s, l, fixtures } = linked();
    const [a, b, c] = fixtures;
    expect(selection(s, l)).toEqual([a.id, b.id]);
    const before = structuredClone(s);
    const trimmed = mergeRig(s, [b, c]);
    for (const use of allUses(trimmed)) {
      expect(use.layer.mask).toEqual([b.id]);
      expect(use.cue.focus).toEqual({});
    }
    const empty = mergeRig(trimmed, [c, fixture('spot', 'truss')]);
    expect(empty.library!.find((v) => v.kind === 'group')!.values.mask).toEqual([]);
    for (const use of allUses(empty)) expect(selection(empty, use.layer)).toEqual([]);
    validateShow(trimmed);
    validateShow(empty);
    expect(s).toEqual(before);
  });
});

describe('Shared palette import boundaries', () => {
  it('rejects untrusted fields, invalid controls and masks outside the rig', () => {
    const { s, entry, fixtures } = linked();
    const invalid: [LibraryKind, unknown][] = [
      ['color', { colors: ['#123456', '#fff', '#aabbcc'] }],
      ['color', { colors: ['#123456', '#fffaaa', '#aabbcc'], mask: [] }],
      ['move', { speed: 1, movement: 'constructor' }],
      ['move', { speed: 5 }],
      ['move', { speed: 1, phase: NaN }],
      ['level', { level: 1, signal: '__proto__', amount: 0 }],
      ['level', { level: 1, signal: 'off', amount: 1.1 }],
      ['beam', { gobo: 'constructor' }],
      ['beam', { zoom: 61 }],
      ['beam', { zoom: NaN }],
      ['beam', { enabled: true }],
      ['group', { target: 'all', mask: ['missing'] }],
      ['group', { target: 'all', mask: [fixtures[0].id, fixtures[0].id] }],
      ['point', { point: { x: 1, y: 1, depth: 1, bad: 1 } }],
      ['point', { point: { x: 1, y: -0.01, depth: 1 } }],
    ];
    for (const [k, v] of invalid) {
      const bad = { ...entry(k), values: v } as LibraryEntry;
      expect(() => validateLibrary({ fixtures: s.fixtures, cues: [], library: [bad] })).toThrow();
    }
    for (const p of [null, {}, [], { x: 0, y: 0.5, depth: Infinity }, { x: 1, y: '0', depth: 0 }])
      expect(validPoint(p)).toBe(false);
    expect(validPoint({ x: 1, y: 0, depth: 0 })).toBe(true);
  });
  it('rejects duplicate and oversized records, missing references and wrong-kind links in playback steps', () => {
    const { s, first, entry } = linked();
    const c = entry('color');
    const verify = (extra: unknown) =>
      validateLibrary({ ...s, library: [...s.library!, extra as LibraryEntry] });
    for (const bad of [
      c,
      { ...c, id: 'other', name: ' MY COLOR ' },
      { ...c, id: 'new', name: ' ' },
      { ...c, id: 'new', name: 'red\u0000blue' },
      { ...c, id: 'other', kind: 'constructor' },
    ])
      expect(() => verify(bad)).toThrow();
    const list = Array.from({ length: maxLibrary + 1 }, (_, i) => ({
      ...c,
      id: String(i),
      name: 'Color ' + i,
    }));
    expect(() => validateLibrary({ fixtures: s.fixtures, cues: [], library: list })).toThrow();
    first.links!.color = entry('group').id;
    expect(() => validateShow(s)).toThrow(/mismatched/);
    first.links!.color = 'unknown';
    expect(() => validateLibrary(s)).toThrow(/missing/i);
    expect(() => syncLibrary(s)).toThrow();
    first.links = JSON.parse('{"__proto__":"bad"}');
    expect(() => validateShow(s)).toThrow();
  });
});
