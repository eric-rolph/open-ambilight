import { it, expect } from 'vitest';
import { createShow, fixture } from '../presets';
import { mergeRig, validateShow } from '../model';
import { autoPatch } from '../patch';
import { applyRigCommand } from '../rigCommands';
import { emptyDesk, stepValue, cook } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';
import { applyTour } from '../tourShow';
import { makeExecutor } from '../executorDesign';
import { reconcileChoreography } from '../mvrCadChoreography';
import { assertProgramKept, rebuildProgram } from '../programming';

const rig = () => {
  const s = createShow('arena');
  s.fixtures = autoPatch(
    ['a', 'b'].map((id, i) => fixture('moving_head', 'truss', 0.2 + i * 0.45, 0.3, 0.2, { id, name: id })),
  );
  const d = emptyDesk();
  d.groups = [
    { n: 7, name: 'Truss', points: s.fixtures.map((f, i) => ({ id: f.id, x: i * 4, y: 0, z: 0 })) },
  ];
  d.worlds = [{ n: 4, name: 'Top', ids: ['a', 'b'] }];
  d.presets = [
    {
      n: 31,
      name: 'DS',
      master: 0,
      bpm: 0,
      attr: 'pan',
      scope: 'selective',
      members: [{ id: 'a' }, { id: 'b' }],
      steps: [stepValue(-40)],
    },
  ];
  s.desk = d;
  const c = s.cues[0];
  c.recipes = [
    { group: 7, preset: 31, part: 0, world: 4, timed: false, spread: structuredClone(defaultSpread) },
  ];
  s.executors = [makeExecutor(1, [c])];
  return validateShow(s);
};
it('preserves virtual grid positions and fixture identities on moves and reordering', () => {
  const s = rig();
  const before = structuredClone(s);
  const list = autoPatch(s.fixtures.map((f) => ({ ...f, x: 0.8 })).reverse(), 21, 19);
  const moved = validateShow(mergeRig(s, list));
  expect(moved.desk).toEqual(s.desk);
  expect(moved.cues[0].recipes).toEqual(s.cues[0].recipes);
  expect(s).toEqual(before);
});
it('prunes only removed identities from groups, scopes and worlds and rejects an empty binding before mutation', () => {
  const s = rig();
  applyRigCommand(s, 'fixtures 1 remove');
  const d = s.desk!;
  expect(d.groups[0].points).toEqual([{ id: 'b', x: 4, y: 0, z: 0 }]);
  expect(d.worlds[0].ids).toEqual(['b']);
  expect(d.presets[0].members).toEqual([{ id: 'b' }]);
  validateShow(s);
  const before = structuredClone(s);
  expect(() => applyRigCommand(s, 'fixtures 1 remove')).toThrow(/group 7.*programmer/i);
  expect(s).toEqual(before);
});
it('catches a partially incompatible replacement even when one member still cooks', () => {
  const s = rig();
  const [a, b] = s.fixtures;
  const repl = fixture('strip', 'truss', 0.3, 0.3, 0.3, { id: b.id });
  expect(() => mergeRig(s, autoPatch([a, repl]))).toThrow(/compatible members.*group 7.*preset 31/i);
  delete s.cues[0].recipes;
  expect(() => mergeRig(s, autoPatch([a, repl]))).toThrow(/programmer patch conflict/i);
});
it('keeps inherited part clocks, allowing their removal only after a recipe has explicit timing', () => {
  const s = rig();
  const cue = s.executors![0].steps[0];
  cue.recipes![0].part = 4;
  cue.transition = {
    parts: [
      { number: 4, name: 'Entry', fixtures: ['a'], lanes: ['pan'], ease: 'linear', delay: 1, duration: 2 },
    ],
  };
  validateShow(s);
  expect(() => mergeRig(s, [s.fixtures[1]])).toThrow(/part 4.*preset 31.*timing/);
  cue.recipes![0].timed = true;
  expect(mergeRig(s, [s.fixtures[1]]).executors![0].steps[0].transition).toBeUndefined();
});
it('rejects lost Assert capabilities and clears takes, tracking, timing and masks on final removal', () => {
  const s = rig();
  delete s.desk;
  const cue = s.cues[0];
  delete cue.recipes;
  cue.layers[0].mask = ['a'];
  cue.transition = { individual: { a: { pan: { start: 0.1, end: 0.8, ease: 'smooth' } } } };
  const playback = { ...makeExecutor(1, [cue]), trackingPriority: 20 };
  s.executors = [playback];
  s.take = [
    { at: 0, executor: playback.id, action: 'go' },
    { at: 1, executor: playback.id, action: 'reclaim', target: { fixture: 'a', attr: 'pan' } },
  ];
  validateShow(s);
  const repl = fixture('strip', 'truss', 0.3, 0.3, 0.3, { id: 'a' });
  expect(() => mergeRig(s, [repl])).toThrow(/Recorded Assert/);
  const tracking = { a: { level: { value: 0.3, owner: 'operator', kind: 'move' } } } as const;
  cue.tracking = tracking;
  playback.steps[0].tracking = tracking;
  validateShow(s);
  const cleared = mergeRig(s, []);
  expect(cleared.scenic).toBe(false);
  for (const step of [cleared.cues[0], cleared.executors![0].steps[0]]) {
    expect(step.layers[0].mask).toEqual([]);
    expect(step.tracking).toBeUndefined();
    expect(step.transition).toBeUndefined();
  }
  expect(cleared.take).toEqual([s.take[0]]);
  expect(s.take).toHaveLength(2);
  expect(s.cues[0].tracking).toEqual(tracking);
});
it('transfers explicit one-to-one rig pins and rejects missing and ambiguous mappings', () => {
  const s = rig();
  const dest = createShow('arena');
  dest.fixtures = s.fixtures.map((f, i) => ({ ...f, id: 'target' + i }));
  const opts = { mode: 'identity' as const, roles: {}, pins: { a: ['target1'], b: ['target0'] } };
  const result = applyTour(s, dest, opts);
  const d = result.show.desk!;
  expect(d.groups[0].points.map((m) => m.id)).toEqual(['target1', 'target0']);
  expect(d.presets[0].members).toEqual([{ id: 'target1' }, { id: 'target0' }]);
  expect(d.worlds[0].ids).toEqual(['target1', 'target0']);
  expect(
    cook(
      d,
      result.show.executors![0].steps[0].recipes![0],
      new Map(result.show.fixtures.map((f) => [f.id, f])),
    ).members,
  ).toHaveLength(2);
  expect(result.warnings.join(' ')).toMatch(/grid coordinates/);
  expect(() => applyTour(s, dest, { ...opts, pins: { a: ['target1', 'target0'], b: [] } })).toThrow(
    /one destination/,
  );
  expect(() => applyTour(s, dest, { ...opts, pins: { a: [], b: ['target1'] } })).toThrow(/one destination/);
  expect(s.desk!.worlds[0].ids).toEqual(['a', 'b']);
});
it('includes recipe-only CAD impacts and defers a recipe-owned focus for operator review', () => {
  const s = rig();
  s.cues[0].focus.a = { pan: 0, tilt: 10 };
  for (const c of [s.cues[0], s.executors![0].steps[0]]) for (const l of c.layers) l.enabled = false;
  const moved = s.fixtures.map((f) => ({ ...f, x: 0.6 }));
  const { impact, next } = reconcileChoreography(
    s,
    moved,
    [{ row: 0, fixture: 'a', field: 'xyz', before: 'A', after: 'B', selected: true, unresolved: false }],
    true,
  );
  expect(impact.rows.filter((r) => r.effects.includes('Preset 31 · pan'))).toHaveLength(2);
  expect(impact.skipped).toBe(1);
  expect(next.cues[0].focus).toEqual(s.cues[0].focus);
});
it('keeps accepted AI-created recipe links and address identities during later generation until released', () => {
  const s = rig();
  s.cues[0].callNumber = 1.25;
  s.cues[0].program = { origin: 'assistant' };
  const fresh = createShow('arena').cues;
  const after = rebuildProgram(s.cues, fresh);
  expect(after[0].recipes).toEqual(s.cues[0].recipes);
  expect(after[0].callNumber).toBe(1.25);
  assertProgramKept(s.cues, after, s.duration, s.duration);
  delete after[0].recipes;
  expect(() => assertProgramKept(s.cues, after, s.duration, s.duration)).toThrow(/recipes/);
  s.cues[0].program.released = ['recipes'];
  expect(rebuildProgram(s.cues, fresh)[0].recipes).toBeUndefined();
});
