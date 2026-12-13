import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createShow, makeLayer } from '../presets';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Show } from '../model';
import { linkLayer, syncLibrary, type LibraryEntry } from '../library';
import {
  exportBundle,
  importBundle,
  parseBundle,
  productionZip,
  readBundle,
  libraryCsv,
  bundleSummary,
} from '../bundle';

function bare(id = 'one', name = 'Back row') {
  const s = createShow('strip120');
  s.fixtures[0].id = id;
  s.fixtures[0].name = name;
  s.cues = s.cues.slice(0, 2).map((c) => ({ ...c, focus: {}, layers: [makeLayer({ effect: 'solid' })] }));
  delete s.library;
  delete s.executors;
  delete s.take;
  return validateShow(s);
}

function linked(id = 'one') {
  const s = bare(id);
  const entries: LibraryEntry[] = [
    { id: 'paint', kind: 'color', name: 'Ice', values: { colors: ['#010101', '#020202', '#030303'] } },
    { id: 'truss', kind: 'group', name: 'Back row', values: { target: 'all', mask: [id] } },
    { id: 'aim', kind: 'point', name: 'Lead', values: { point: { x: 0.25, y: 0.45, depth: 0.95 } } },
    { id: 'arc', kind: 'move', name: 'Arc', values: { speed: 0.5, movement: 'canopy', phase: 0.25 } },
    { id: 'lens', kind: 'beam', name: 'Narrow', values: { zoom: 7 } },
    { id: 'fader', kind: 'level', name: 'Quiet', values: { level: 0.3, signal: 'off', amount: 0.4 } },
    { id: 'spare', kind: 'group', name: 'Spare', values: { target: 'all', mask: [id] } },
  ];
  s.library = entries;
  const first = s.cues[0].layers[0],
    second = s.cues[1].layers[0];
  for (const i of [0, 1, 2]) linkLayer(first, entries[i]);
  for (const i of [3, 4]) linkLayer(second, entries[i]);
  s.executors = [makeExecutor(11, [s.cues[0]])];
  linkLayer(s.executors[0].steps[0].layers[0], entries[5]);
  return validateShow(s);
}
function bank(s: Show) {
  const b = parseBundle(exportBundle(s, 'library'));
  if (b.kind !== 'library') throw Error();
  return b;
}
function scene(s: Show) {
  const b = parseBundle(exportBundle(s, 'cues', { first: 1, last: 1 }));
  if (b.kind !== 'cues') throw Error();
  return b;
}
const playbacks = (s: Show) => parseBundle(exportBundle(s, 'playbacks'));
const rig = (s: Show) => parseBundle(exportBundle(s, 'rig'));
const step = (s: Show) => s.executors![0].steps[0].layers[0];
const main = (s: Show) => s.cues[0].layers[0];

describe('shared palettes in production exchange', () => {
  it('recovers linked values, unused palettes, absolute focus and a crew reference sheet in the ZIP', async () => {
    const s = linked();
    s.library![0].name = '=SUM(1,2)';
    const file = productionZip(s);
    const zip = unzipSync(file);
    const root = await readBundle(new Blob([file]));
    expect(importBundle(bare('other'), root)).toEqual(s);
    expect(JSON.parse(strFromU8(zip['show.json']))).toEqual(s);
    expect(parseBundle(strFromU8(zip['modules/library.json']))).toEqual(bank(s));
    expect(bundleSummary(root)).toContain('7 palettes');
    expect(zip['lighting/library.csv']).toEqual(new TextEncoder().encode(libraryCsv(s)));
    expect(libraryCsv(s)).toContain('"\'=SUM(1,2)"');
    expect(libraryCsv(s)).toContain('"Fixtures 1",2,"1","Slot 11 step 1"');
    expect(libraryCsv(s)).toContain('X 25% · Y 45% · Depth 95%');
  });
  it('exports only the dependencies of a cue range and of a playback bank', () => {
    const s = linked(),
      b = scene(s),
      p = playbacks(s);
    expect(b.library?.map((e) => e.id)).toEqual(['paint', 'truss', 'aim']);
    expect(p.kind === 'playbacks' && p.library?.map((e) => e.id)).toEqual(['paint', 'truss', 'aim', 'fader']);
    const next = importBundle(bare('new'), b);
    expect(next.library![1].values.mask).toEqual(['new']);
    expect(main(next).mask).toEqual(['new']);
    expect(main(next).point).toEqual({ x: 0.25, y: 0.45, depth: 0.95 });
    expect(main(next).links?.group).toBe('truss');
    expect(importBundle(next, p).library).toHaveLength(4);
  });
  it('reuses identical IDs only after resolving fixture IDs and keeps independent snapshots', () => {
    const source = linked(),
      target = bare('changed');
    const imported = importBundle(target, bank(source), { mode: 'append' });
    const stack = importBundle(imported, scene(source));
    const next = importBundle(stack, playbacks(source));
    expect(next.library).toHaveLength(7);
    expect(step(next).links?.group).toBe('truss');
    expect(step(next).mask).toEqual(['changed']);
    expect(step(next).mask).not.toBe(next.library![1].values.mask);
    expect(step(next).colors).not.toBe(main(next).colors);
  });
  it('preserves existing links when attaching dependencies with different names, IDs, or settings', () => {
    const target = linked('old'),
      source = linked('new');
    source.library![0].values.colors![0] = '#FF1122';
    source.library![1].name = 'Changed group';
    source.library![2].id = 'newPoint';
    source.library![2].name = 'lead';
    main(source).links!.point = step(source).links!.point = 'newPoint';
    syncLibrary(source);
    const b = scene(source),
      before = structuredClone([target, b]);
    const warnings: string[] = [];
    const next = importBundle(target, b, { mode: 'append', warnings });
    expect(next.library).toHaveLength(10);
    expect(main(next)).toEqual(main(target));
    expect(step(next)).toEqual(step(target));
    const l = next.cues.at(-1)!.layers[0];
    expect(l.links!.color).not.toBe('paint');
    expect(l.links!.group).not.toBe('truss');
    expect(l.links!.point).toBe('newPoint');
    expect(l.colors[0]).toBe('#FF1122');
    expect(l.mask).toEqual(['old']);
    expect(warnings.join(' ')).toContain('Ice → Ice (2)');
    expect(warnings.join(' ')).toContain('lead → lead (2)');
    expect([target, b]).toEqual(before);
    const playback = importBundle(target, playbacks(source));
    expect(step(playback).links!.color).not.toBe('paint');
    expect(main(playback)).toEqual(main(target));
  });
  it('updates by ID and type atomically and counts linked layers once each', () => {
    const target = linked(),
      b = bank(linked('other'));
    b.library[0].values.colors![0] = '#224466';
    b.library[1].values.mask = [];
    b.library[2].name = 'New lead';
    b.library.pop();
    const warnings: string[] = [];
    const next = importBundle(target, b, { warnings });
    expect(warnings.join(' ')).toMatch(/Linked cue layers · 1.*Linked playback layers · 1/);
    expect(next.library).toHaveLength(7);
    expect(next.library![2].name).toBe('New lead');
    for (const l of [main(next), step(next)]) {
      expect(l.colors[0]).toBe('#224466');
      expect(l.mask).toEqual([]);
    }
    expect(main(target).colors[0]).toBe('#010101');
    const copy = importBundle(target, b, { mode: 'append' });
    expect(copy.library).toHaveLength(13);
    expect(main(copy)).toEqual(main(target));
    expect(step(copy)).toEqual(step(target));
    expect(copy.library![7].id).not.toBe('paint');
    b.library = [{ id: 'paint', kind: 'move', name: 'Ice', values: { speed: 1 } }];
    const different = importBundle(target, b);
    expect(different.library).toHaveLength(8);
    expect(different.library!.at(-1)!.id).not.toBe('paint');
    expect(main(different)).toEqual(main(target));
  });
  it('handles name swaps and reserves incoming names while suffixing case-insensitive collisions', () => {
    const s = linked(),
      b = bank(s);
    b.library[1].name = 'Spare';
    b.library[6].name = 'Back row';
    const swapped = importBundle(s, b);
    expect(swapped.library!.map((e) => e.name)).toEqual(b.library.map((e) => e.name));
    b.library = [
      { ...b.library[0], name: 'ICE' },
      { ...b.library[0], name: 'ice (2)', id: 'snow' },
    ];
    const copy = importBundle(s, b, { mode: 'append' });
    expect(copy.library!.slice(-2).map((e) => e.name)).toEqual(['ICE (3)', 'ice (2)']);
  });
  it('remaps unused and linked groups in rig changes and never broadens a missing group selection', () => {
    const s = linked();
    const next = importBundle(s, rig(bare('changed')));
    expect(next.library![6].values.mask).toEqual(['changed']);
    const other = bare('other', 'Unrelated');
    expect(() => importBundle(s, rig(other))).toThrow(/Missing fixture/);
    const partial = importBundle(s, rig(other), { reconcile: 'omit' });
    expect(main(partial).mask).toEqual([]);
    expect(step(partial).mask).toEqual([]);
    expect(partial.library![1].values.mask).toEqual([]);
    expect(partial.library![6].values.mask).toEqual([]);
    const external = bank(s);
    expect(() => importBundle(other, external)).toThrow(/Missing fixture/);
    expect(importBundle(other, external, { reconcile: 'omit' }).library![1].values.mask).toEqual([]);
    const attached = importBundle(other, scene(s), { reconcile: 'omit' });
    expect(main(attached).mask).toEqual([]);
  });
  it('rejects stale links, unrelated embedded entries, extra keys, unknown targets and overflow', () => {
    const s = linked(),
      b = scene(s);
    expect(() => importBundle(s, { ...b, library: undefined })).toThrow(/palette/);
    expect(() => importBundle(s, { ...b, library: s.library })).toThrow(/only linked/);
    b.cues[0].layers[0].colors[0] = '#334455';
    expect(() => parseBundle(JSON.stringify(b))).toThrow(/differ/);
    for (const entry of [
      { ...s.library![0], extra: true },
      { ...s.library![1], values: { target: 'all', mask: ['ghost'] } },
      { ...s.library![2], values: { point: { x: 2, y: 0, depth: 0 } } },
      { ...s.library![2], values: { point: { x: 0, y: 0, depth: 0, device: 1 } } },
      { ...s.library![5], values: { level: 1, signal: 'off', amount: 1, mask: [] } },
    ])
      expect(() => parseBundle(JSON.stringify({ ...bank(s), library: [entry] }))).toThrow();
    const full = bare();
    full.library = Array.from({ length: 256 }, (_, i) => ({
      kind: 'move',
      id: 'n' + i,
      name: 'Palette ' + i,
      values: { speed: 1 },
    }));
    const warnings: string[] = [];
    expect(() => importBundle(full, bank(s), { warnings })).toThrow(/256/);
    expect(warnings).toEqual([]);
    expect(full.library).toHaveLength(256);
  });
});
