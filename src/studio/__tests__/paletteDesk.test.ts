import { studyRecipes, nightfallStudies } from '../nightfallStudies';
import { scoreFx } from '../fxScore';
import { buildPlan } from '../showPlan';
import { describe, expect, it } from 'vitest';
import { createShow, makeLayer } from '../presets';
import { validateShow, type Show } from '../model';
import { activeRoles, demoMap, initialDirection, musicScore, stageMap } from '../score';
import { generatePage, makeExecutor } from '../executorDesign';
import { designSongPage } from '../songPlaybacks';
import { pointReach } from '../focusPoints';
import {
  allUses,
  detachEdits,
  linkLayer,
  makeEntry,
  maxLibrary,
  selection,
  syncLibrary,
  usesOf,
  type Use,
} from '../library';
import {
  collect,
  copyEntry,
  destinations,
  lead,
  member,
  removeEntry,
  seedLibrary,
  type PaletteScope,
} from '../paletteDesk';

function desk() {
  const s = createShow('arena');
  const [a, b] = s.fixtures;
  s.cues = s.cues.slice(0, 3).map((c, i) => ({
    ...c,
    notes: (i === 2 ? 'Drop' : 'Groove') + ' · Scene ' + i + '\nDrop · story',
    layers: [
      makeLayer({ name: 'Deck', target: 'truss' }),
      makeLayer({
        name: ['Lead · Glass', '  lead · GLASS ', 'Gather · Amber'][i],
        mask: i === 2 ? [a.id] : [a.id, b.id],
        point: { x: i === 2 ? 0.8 : 0.3, y: 1, depth: 0.4 },
        colors: i === 2 ? ['#ff0000', '#ff1100', '#ffaa44'] : ['#0000ff', '#2244ff', '#aabbff'],
        movement: 'circle',
        zoom: 7,
        speed: 1.25,
        level: 0.77,
      }),
    ],
  }));
  const x = makeExecutor(7, [s.cues[0], s.cues[2]]),
    y = makeExecutor(13, [s.cues[1]]);
  s.executors = [x, y];
  s.take = [{ at: 2, executor: y.id, action: 'go' }];
  validateShow(s);
  const selected = member(s, 0, 0, 1);
  const entry = makeEntry(s, 'point', 'Lectern', selected.layer);
  const scope = (
    pool: PaletteScope['pool'],
    match: PaletteScope['match'] = 'all',
    at = selected,
    first = 1,
    last = 3,
  ) => destinations(s, at, entry, { pool, match, first, last });
  return { s, x, y, selected, entry, scope };
}
function content(s: Show) {
  const copy = structuredClone(s);
  delete copy.library;
  for (const { layer } of allUses(copy)) {
    delete layer.links;
    // A mask is authoritative. Linking it canonicalizes the dormant group.
    if (layer.mask) layer.target = 'all';
  }
  return copy;
}
function keys(s: Show, uses: Use[]) {
  return uses.map(({ cue, index, executor, step }) =>
    [executor?.slot ?? 0, step ?? s.cues.indexOf(cue), index].join('/'),
  );
}

describe('Palette selection', () => {
  it('distinguishes one row, one cue, one complete stack, the bank and the whole show', () => {
    const { s, x, selected, scope } = desk();
    const stack = member(s, x.slot, 0, 1);
    const before = structuredClone(s);
    expect(scope('one', 'all')).toEqual([selected]);
    expect(scope('one', 'lead', stack)).toEqual([stack]);
    expect(keys(s, scope('current'))).toEqual(['0/0/0', '0/0/1']);
    expect(keys(s, scope('current', 'all', stack))).toEqual(['7/0/0', '7/0/1', '7/1/0', '7/1/1']);
    expect(keys(s, scope('playbacks', 'row'))).toEqual(['7/0/1', '7/1/1', '13/0/1']);
    expect(keys(s, scope('timeline', 'row', stack))).toEqual(['0/0/1', '0/1/1', '0/2/1']);
    expect(scope('show')).toHaveLength(12);
    expect(s).toEqual(before);
  });
  it('rejects missing or stale slots, steps and layer indexes without falling back to the timeline', () => {
    const { s } = desk();
    expect(() => member(s, 43, 0, 1)).toThrow();
    expect(() => member(s, 7, 2, 0)).toThrow();
    expect(() => member(s, 0, 0, 2)).toThrow();
    expect(() => member(s, 0, -1, 0)).toThrow();
  });
  it('limits ranges and section tags to the timeline, using the first line of the section', () => {
    const { s, scope, selected } = desk();
    expect(keys(s, scope('range', 'row', selected, 2, 3))).toEqual(['0/1/1', '0/2/1']);
    expect(keys(s, scope('range', 'all', selected, 3, 3))).toEqual(['0/2/0', '0/2/1']);
    for (const [first, last] of [
      [0, 2],
      [1, 4],
      [3, 2],
      [1.5, 2],
      [1, NaN],
    ])
      expect(scope('range', 'all', selected, first, last)).toEqual([]);
    expect(keys(s, scope('section', 'row'))).toEqual(['0/0/1', '0/1/1']);
    expect(keys(s, scope('section', 'row', member(s, 7, 1, 1)))).toEqual(['0/2/1']);
  });
  it('matches leads, normalized names, point equality, ordered masks and dynamic roles independently', () => {
    const { s, scope } = desk();
    expect(s.cues.map(lead)).toEqual([1, 0, 1]);
    expect(keys(s, scope('timeline', 'lead'))).toEqual(['0/0/1', '0/1/0', '0/2/1']);
    const same = ['0/0/1', '0/1/1', '7/0/1', '13/0/1'];
    expect(keys(s, scope('show', 'name'))).toEqual(same);
    expect(keys(s, scope('show', 'exact'))).toEqual(same);
    expect(keys(s, scope('show', 'role'))).toEqual(same);
    s.cues[1].layers[1].mask!.reverse();
    expect(keys(s, scope('show', 'role'))).toEqual(['0/0/1', '7/0/1', '13/0/1']);
    s.cues[2].layers[1].target = 'truss';
    expect(keys(s, scope('timeline', 'role', member(s, 0, 0, 0)))).toEqual(['0/0/0', '0/1/0', '0/2/0']);
    expect(keys(s, scope('show', 'exact'))).toEqual(same);
  });
  it('limits bulk assignment to the chosen playback stack and keeps a local point override', () => {
    const { s, x, y, scope, entry } = desk();
    s.library = [entry];
    const before = structuredClone(s);
    for (const { layer } of scope('current', 'row', member(s, x.slot, 1, 1))) linkLayer(layer, entry);
    const local = x.steps[0].layers[1];
    local.point!.x = 0.88;
    expect(detachEdits(s)).toBe(1);
    entry.values.point!.x = 0.64;
    syncLibrary(s);
    expect(local.point!.x).toBe(0.88);
    expect(x.steps[1].layers[1].point!.x).toBe(0.64);
    expect(usesOf(s, entry.id)).toHaveLength(1);
    expect(y).toEqual(before.executors![1]);
    expect(s.cues).toEqual(before.cues);
    expect(s.take).toEqual(before.take);
    validateShow(s);
  });
});

describe('Collect repeated attributes', () => {
  it('collects cue and playback references once across all six families without changing the saved looks', () => {
    const { s } = desk();
    const before = content(s);
    const { entries, count } = collect(s);
    expect(new Set(entries.map((e) => e.kind))).toEqual(
      new Set(['color', 'group', 'beam', 'point', 'move', 'level']),
    );
    expect(count).toBe(entries.reduce((n, e) => n + usesOf(s, e.id).length, 0));
    expect(entries.every((e) => usesOf(s, e.id).length >= 2)).toBe(true);
    for (const { layer, index } of allUses(s)) {
      if (index === 0) expect(Object.keys(layer.links!).sort()).toEqual(['color', 'level']);
      else expect(Object.keys(layer.links!)).toHaveLength(6);
    }
    expect(collect(s)).toEqual({ entries: [], count: 0 });
    expect(content(s)).toEqual(before);
    validateShow(JSON.parse(JSON.stringify(s)));
  });
  it('reuses an existing point, prioritizes the largest bucket and groups equal XYZ regardless of JSON key order', () => {
    const { s, entry, x } = desk();
    s.library = [entry];
    x.steps[0].layers[1].point = { y: 1, depth: 0.4, x: 0.3 };
    s.cues[1].layers[1].point = { depth: 0.4, x: 0.3, y: 1 };
    const before = content(s);
    const first = collect(s, 'point', 1);
    expect(first.count).toBe(4);
    expect(first.entries).toEqual([entry]);
    expect(s.library).toHaveLength(1);
    expect(collect(s, 'point').count).toBe(2);
    expect(s.library).toHaveLength(2);
    expect(content(s)).toEqual(before);
    validateShow(s);
  });
  it('normalizes dormant group roles, honors mask order and never fixes dynamic or empty selections', () => {
    const { s, selected, x, y } = desk();
    const group = makeEntry(s, 'group', 'Pair', selected.layer);
    s.library = [group];
    selected.layer.target = 'truss';
    x.steps[0].layers[1].target = 'wings';
    y.steps[0].layers[1].mask!.reverse();
    x.steps[1].layers[1].mask = [];
    s.cues[2].layers[1].mask = [];
    const before = [...allUses(s)].map(({ layer }) => selection(s, layer));
    const result = collect(s, 'group');
    expect(result).toEqual({ entries: [group], count: 3 });
    expect(s.library).toHaveLength(1);
    expect(selected.layer.target).toBe('all');
    expect(x.steps[0].layers[1].target).toBe('all');
    expect(y.steps[0].layers[1].links).toBeUndefined();
    expect([...allUses(s)].map(({ layer }) => selection(s, layer))).toEqual(before);
    validateShow(s);
  });
  it('respects limits and existing links, then removes only the chosen family and retains resolved data', () => {
    const { s, selected } = desk();
    expect(collect(s, 'all', 0)).toEqual({ entries: [], count: 0 });
    const existing = makeEntry(s, 'color', 'Local color', selected.layer);
    s.library = [existing];
    linkLayer(selected.layer, existing);
    const original = content(s);
    const copy = copyEntry(s, existing);
    expect(copy.id).not.toBe(existing.id);
    expect(copy.values.colors).not.toBe(existing.values.colors);
    linkLayer(selected.layer, copy);
    collect(s);
    expect(selected.layer.links?.color).toBe(copy.id);
    expect(usesOf(s, existing.id)).toHaveLength(3);
    removeEntry(s, existing);
    expect(usesOf(s, existing.id)).toHaveLength(0);
    expect(usesOf(s, copy.id)).toHaveLength(1);
    expect(selected.layer.links?.point).toBeDefined();
    expect(content(s)).toEqual(original);
    validateShow(s);
  });
  it('never creates an extra library record past the storage limit', () => {
    const { s, selected } = desk();
    s.library = Array.from({ length: maxLibrary - 1 }, (_, i) =>
      makeEntry(s, 'beam', 'Stored ' + i, selected.layer),
    );
    const first = collect(s, 'color');
    expect(first.entries).toHaveLength(1);
    expect(s.library).toHaveLength(maxLibrary);
    expect(collect(s, 'point').entries).toEqual([]);
    expect(s.library).toHaveLength(maxLibrary);
    validateShow(s);
  });
});

function festival() {
  const s = createShow('amphitheatre');
  const groups = activeRoles(s.fixtures);
  const map = demoMap(s.duration, s.bpm);
  const score = musicScore('prism', 0, s.bpm, map.moments, groups);
  s.cues = stageMap(map, score, { ...initialDirection, rainbow: 'finale' }, groups);
  s.executors = (['festival', 'club', 'theatre', 'winter'] as const).flatMap((style, i) =>
    generatePage(s, style, i + 1),
  );
  const page = designSongPage(s, 5);
  s.executors.push(...page.executors);
  s.take = page.take;
  return s;
}
describe('Color study starter', () => {
  it('links real lead colors, stage groups and eight reachable specials across the 400-fixture demo', () => {
    const s = festival();
    const original = structuredClone(s);
    seedLibrary(s);
    validateShow(JSON.parse(JSON.stringify(s)));
    const palette = (name: string) => s.library!.find((e) => e.name === name)!;
    expect(s.library).toHaveLength(10);
    expect(s.fixtures).toEqual(original.fixtures);
    expect(s.take).toEqual(original.take);
    expect(s.cues.map((c) => c.time)).toEqual(original.cues.map((c) => c.time));
    const peaks = usesOf(s, palette('Electric horizon').id);
    expect(peaks).toHaveLength(5);
    expect(peaks.filter((u) => u.executor).map((u) => u.executor!.slot)).toEqual([7, 38]);
    const towers = palette('Stage towers');
    expect(towers.values.mask).toEqual(s.fixtures.filter((f) => f.group === 'wings').map((f) => f.id));
    const spots = usesOf(s, palette('Vocal mark').id);
    expect(spots.map((u) => s.cues.indexOf(u.cue))).toEqual([0, 7]);
    for (const { layer } of spots) {
      expect(layer.links!.group).toBe(palette('Vocal specials').id);
      expect(layer.links!.beam).toBe(palette('Narrow special').id);
      expect(layer.movement).toBe('hold');
      expect(pointReach(s, layer.point!, new Set(layer.mask))).toEqual({ aimed: 8, unreachable: 0 });
    }
    const before = content(s);
    collect(s);
    expect(content(s)).toEqual(before);
    expect(usesOf(s, palette('Vocal mark').id)).toHaveLength(2);
    expect(usesOf(s, palette('Electric horizon').id)).toHaveLength(5);
    validateShow(s);
  });
});

describe('Color study variations', () => {
  it.each(Object.values(nightfallStudies))(
    'keeps both drops and live assignments intact for $title',
    ({ title, steps }) => {
      const s = festival();
      s.name = 'Nightfall · Color study';
      s.effects = scoreFx(s, 'festival', demoMap(s.duration, s.bpm));
      seedLibrary(s);
      expect(studyRecipes(s)).toContainEqual([title, steps]);
      const result = buildPlan(s, { cue: 5, layer: 0, fixture: -1 }, steps);
      const next = result.show;
      expect(next.name).toBe('Nightfall · ' + title);
      expect(studyRecipes(next)).toEqual([]);
      expect(next.library).toHaveLength(11);
      expect(next.cues[10].layers[6].links?.color).toBe(next.library![10].id);
      expect(next.cues[5].layers[5].links?.color).toBe(next.library![0].id);
      expect(next.cues.map((c) => c.time)).toEqual(s.cues.map((c) => c.time));
      expect(next.take).toEqual(s.take);
      expect(next.fixtures).toEqual(s.fixtures);
      expect(next.effects!.map((c) => c.start)).toEqual(s.effects!.map((c) => c.start));
      expect(usesOf(s, s.library![0].id)).toHaveLength(5);
      validateShow(next);
    },
  );
});
