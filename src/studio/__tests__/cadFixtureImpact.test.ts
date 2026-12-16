import { describe, expect, it } from 'vitest';
import { fixtureImpact, fixtureImpacts } from '../cadFixtureImpact';
import { bindSequence, makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { bankFixtures, banks, productionNightfall } from '../nightfallRig';
import { createShow, fixture } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { createPiece } from '../scenic';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { editTrackingBatch, protectInstruction } from '../tracking';

function rig() {
  const s = createShow('blank');
  s.fixtures = ['a', 'b', 'c', 'd', 'e', '__proto__'].map((id, i) =>
    fixture('strip', 'truss', i / 6, 0.5, 0.5, {
      id,
      name: 'Same name',
      ledCount: 4,
      dmxChannel: i * 12 + 1,
    }),
  );
  return s;
}
const move = (value: number | null) => ({ value, owner: 'operator', kind: 'move' }) as const;
const part = {
  number: 3,
  name: 'Pickup',
  fixtures: ['a'],
  lanes: ['up' as const],
  delay: 1,
  duration: 3,
  ease: 'linear' as const,
};

describe('stored references when a returned plot is missing a fixture', () => {
  it('ignores dynamic recipients but finds explicit masks, marks, timing and locked focus without mutating the show', () => {
    const s = rig();
    const q = s.cues[1];
    q.callNumber = 2.25;
    q.focus = { a: { pan: 14, tilt: -10 } };
    q.program = { pinned: ['focus', 'transition'] };
    q.marks = { a: { mode: 'early', lanes: ['pan'], delay: 0, duration: 2, settle: 0 } };
    q.transition = { parts: [part], individual: { a: { up: { start: 0, end: 0.5, ease: 'linear' } } } };
    q.layers[0].mask = ['a'];
    q.layers[0].program = { fields: { mask: 'operator' } };
    q.layers[0].enabled = false;
    s.library = [{ kind: 'group', id: 'group', name: 'Stage right', values: { target: 'all', mask: ['a'] } }];
    q.layers[0].links = { group: 'group' };
    validateShow(s);
    const pristine = structuredClone(s);
    const result = fixtureImpacts(s, new Set(['a', 'b', '__proto__']));
    const rows = result.get('a')!;
    expect(rows.map((r) => r.kind).sort()).toEqual([
      'Cue part',
      'Focus',
      'Group',
      'Individual fade',
      'Layer selection',
      'Mark',
    ]);
    expect(
      rows
        .filter((r) => r.detail.includes('Protected'))
        .map((r) => r.kind)
        .sort(),
    ).toEqual(['Cue part', 'Focus', 'Individual fade', 'Layer selection']);
    expect(rows.find((r) => r.kind === 'Focus')).toMatchObject({
      label: 'Cue 2.25 · Verse',
      detail: expect.stringContaining('14°'),
    });
    expect(rows.find((r) => r.kind === 'Layer selection')!.detail).toContain('Disabled');
    expect(rows.every((r) => !r.release)).toBe(true);
    expect(result.get('b')).toEqual([]);
    expect(result.get('__proto__')).toEqual([]);
    expect(fixtureImpact(s, 'a')).toEqual(rows);
    expect(s).toEqual(pristine);
  });

  it('keeps protected cell ranges, cue-only restores and explicit releases on their own stack', () => {
    const s = rig();
    const [q, , restore, release] = s.cues;
    s.cues[1].callNumber = 2.1;
    q.tracking = { a: { 'cell:2:level': { ...move(0.6), protected: true }, level: move(0.3) } };
    restore.tracking = { a: { 'cell:2:level': { ...move(0.4), kind: 'restore', owner: 'assistant' } } };
    release.tracking = { a: { level: move(null) } };
    const rows = fixtureImpact(validateShow(s), 'a');
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.label.split(' through ')[0])).toEqual(['Cue 1', 'Cue 1', 'Cue 3', 'Cue 4']);
    expect(rows).toContainEqual({
      kind: 'Tracking',
      label: 'Cue 1 through Cue 2.1 · Intro',
      detail: 'Cell 2 level · 60% · Move · Operator · Protected',
    });
    expect(rows).toContainEqual({
      kind: 'Tracking',
      label: 'Cue 3 through Cue 7 · Build',
      detail: 'Cell 2 level · 40% · Restore · Assistant',
    });
    expect(rows.some((r) => r.label.startsWith('Cue 1 through Cue 3') && r.detail.startsWith('Level'))).toBe(
      true,
    );
    expect(rows.some((r) => r.label.startsWith('Cue 4 through Cue 7') && r.detail.includes('Release'))).toBe(
      true,
    );
  });

  it('resolves nested selective presets, world filters, skipped interleave members and shared recipe clocks', () => {
    const s = rig();
    const desk = emptyDesk();
    s.desk = desk;
    desk.groups = [
      { n: 1, name: 'Pixel line', points: selectGrid(s.fixtures, '1.1,1.2,2.3,3.2,4.1,5.1') },
      { n: 2, name: 'Single strip', points: selectGrid(s.fixtures, '1.*') },
    ];
    desk.worlds = [{ n: 2, name: 'Solo', ids: ['a', 'b', 'c', 'd'] }];
    desk.presets = [
      {
        n: 1,
        name: 'Selective',
        scope: 'selective',
        attr: 'level',
        bpm: 100,
        master: 0,
        steps: [stepValue(0.5)],
        members: [
          { id: 'b', cell: 3 },
          { id: 'c', cell: 2 },
          { id: 'd', cell: 1 },
          { id: 'e', cell: 1 },
        ],
      },
      {
        n: 4,
        name: 'Linked',
        scope: 'universal',
        attr: 'level',
        bpm: 100,
        master: 0,
        steps: [{ ...stepValue(1), value: undefined, ref: 1 }],
      },
    ];
    s.cues[1].recipes = [
      { group: 1, preset: 4, world: 2, part: 3, spread: { ...defaultSpread, every: 2 }, timed: false },
    ];
    s.cues[1].transition = { parts: [part] };
    const result = fixtureImpacts(validateShow(s), new Set(s.fixtures.map((f) => f.id)));
    const kinds = (id: string) => result.get(id)!.map((r) => r.kind);
    expect(kinds('a')).toEqual(['Grid', 'Grid', 'World', 'Cue part']);
    expect(result.get('a')![1].detail).toContain('Last member');
    expect(result.get('a')![3].detail).toContain('Times recipe presets 4');
    expect(kinds('b')).toEqual(['Grid', 'World', 'Preset', 'Recipe']);
    expect(result.get('b')![3].detail).toContain('Cell 3');
    expect(kinds('c')).toEqual(['Grid', 'World', 'Preset', 'Recipe order']);
    expect(kinds('d')).toContain('Recipe');
    expect(kinds('e')).toEqual(['Grid', 'Preset']);
    expect(kinds('__proto__')).toEqual([]);
  });

  it('finds stored playback owners, part and targeted Assert, borrowed sequences and actual recorded targets', () => {
    const s = rig();
    const a = { ...makeExecutor(3, s.cues.slice(0, 2)), trackingPriority: 60 };
    a.steps[0].tracking = { a: { level: move(0.4) } };
    a.steps[1].transition = { parts: [part] };
    a.steps[1].assert = { parts: [3], fixtures: { b: ['level'] } };
    const b = makeExecutor(4, [s.cues[0]]);
    b.steps[0].layers[0].mask = ['b'];
    const c = makeExecutor(5, [s.cues[0]]);
    s.executors = [a, b, bindSequence(c, [a, b, c], 4)];
    s.take = [
      { executor: a.id, action: 'go', at: 2 },
      { executor: a.id, action: 'reclaim', at: 3.5, target: { fixture: 'c', attr: 'cell:2:color' } },
    ];
    const result = fixtureImpacts(validateShow(s), new Set(['a', 'b', 'c', 'd']));
    const owner = result.get('a')!;
    expect(owner.find((r) => r.kind === 'Tracking')!.label).toContain('P60 · Step 1 through Step 2');
    expect(owner.find((r) => r.kind === 'Cue part')!.detail).toContain('Part Assert');
    expect(result.get('b')!.map((r) => r.kind)).toEqual(['Assert', 'Layer selection']);
    expect(result.get('b')![1].label).toContain('Shared with playback 5');
    expect(result.get('c')).toEqual([
      { kind: 'Recorded Assert', label: 'Playback 3 · Intro', detail: '3.5 s · Cell 2 color' },
    ]);
    expect(result.get('d')).toEqual([]);
  });

  it('reports playback-wide Assert only on the stored claims it can reclaim', () => {
    const s = rig();
    const x = { ...makeExecutor(2, s.cues.slice(0, 3)), trackingPriority: 70 };
    x.steps[0].tracking = { a: { level: move(0.7) }, b: { level: move(0.9) } };
    x.steps[1].tracking = { b: { level: move(null) } };
    x.steps[2].assert = 'all';
    s.executors = [x];
    const rows = fixtureImpacts(validateShow(s), new Set(['a', 'b', 'c']));
    expect(rows.get('a')![0].detail).toContain('Assert all on Step 3');
    expect(rows.get('b')!.some((r) => r.detail.includes('Assert'))).toBe(false);
    expect(rows.get('c')).toEqual([]);
    s.executors[0].assertAll = true;
    const b = fixtureImpact(validateShow(s), 'b');
    expect(b[0].detail).toContain('Assert all on every step');
    expect(b[1].detail).not.toContain('Assert');
  });

  it('makes only the carrier hang detachable, including on a fixture with a separate anchored piece', () => {
    const s = rig();
    s.set = [
      { ...createPiece('truss', s.venue), name: 'LX2', hung: ['a', 'b'] },
      { ...createPiece('box', s.venue), name: 'Attached prop', fixtureId: 'a' },
    ];
    const rows = fixtureImpacts(validateShow(s), new Set(['a', 'b']));
    expect(rows.get('a')).toMatchObject([
      { release: 'hung', label: 'LX2' },
      { kind: 'Scenery', label: 'Attached prop' },
    ]);
    expect(rows.get('a')![1].release).toBeUndefined();
    expect(rows.get('b')).toEqual([
      { release: 'hung', label: 'LX2', kind: 'Hang', detail: expect.stringContaining('position 2') },
    ]);
    expect(rows.has('c')).toBe(false);
  });

  it('treats names shared with object properties as ordinary stored IDs', () => {
    const s = rig();
    s.cues[0].focus = { ['__proto__']: { pan: 0, tilt: 1 } };
    const rows = fixtureImpact(validateShow(s), '__proto__');
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('Focus');
    expect(fixtureImpact(s, 'constructor')).toEqual([]);
  });

  it('rechecks all Red Rocks hang points when a previously detachable GLP rail gains a protected pixel', () => {
    const s = productionNightfall(false, 'redrocks');
    const ids = new Set(s.fixtures.map((f) => f.id));
    const head = bankFixtures(s, banks[0])[0].id;
    const rail = bankFixtures(s, banks[4])[0].id;
    expect(ids.size).toBe(400);
    const before = fixtureImpacts(s, ids);
    expect(
      [...before.values()].every((rows) => rows.filter((row) => row.release === 'hung').length === 1),
    ).toBe(true);
    expect(
      before.get(head)!.some((row) => row.kind === 'Tracking' && row.detail.includes('Fixed gobo')),
    ).toBe(true);
    expect(before.get(rail)).toMatchObject([{ release: 'hung' }]);
    s.cues = editTrackingBatch(s.cues, [
      {
        id: rail,
        index: 0,
        owner: 'operator',
        operation: 'track',
        attr: 'cell:20:color',
        value: '#ff0000',
      },
    ]);
    s.cues = protectInstruction(s.cues, 0, rail, 'cell:20:color', true);
    const after = fixtureImpacts(validateShow(s), ids);
    expect(after.get(rail)?.filter((row) => !row.release)).toMatchObject([
      {
        kind: 'Tracking',
        label: expect.stringContaining('through Cue 32'),
        detail: 'Cell 20 color · #FF0000 · Move · Operator · Protected',
      },
    ]);
    after.delete(rail);
    before.delete(rail);
    expect(after).toEqual(before);
  });
});
