import { describe, expect, it } from 'vitest';
import { buildPlan, planContext } from '../showPlan';
import { createShow } from '../presets';
import { emptyDesk, RecipeRuntime, stepValue } from '../recipeDesk';
import { SpeedMasters } from '../speedMasters';
import { validateShow } from '../model';
import { fieldSource } from '../programFields';
import { neutralArc } from '../arcLook';

const pos = { cue: 0, layer: 0, fixture: -1 };
const cmd = 'cue 1 recipe fixtures 1-8 level 10,80,50 bpm 120 axis x wings 2 phase 270';
const cells = 'cue 2 recipe fixtures 1.2-1.6 color #ff2200,#0022ff bpm 110 axis x wings 1 phase -90';

describe('Reviewable spatial loop proposals', () => {
  it('adds a selective loop with a full diff and samples it without editing the source', () => {
    const s = createShow();
    s.desk = emptyDesk();
    s.desk.groups.push({ n: 1, name: 'Existing', points: [{ id: s.fixtures[0].id, x: 0, y: 0, z: 0 }] });
    s.desk.presets.push({
      n: 2,
      name: 'Existing',
      scope: 'universal',
      steps: [stepValue(0.5)],
      bpm: 60,
      master: 0,
      attr: 'level',
    });
    const original = structuredClone(s);
    const p = buildPlan(s, pos, cmd);
    expect(s).toEqual(original);
    expect(p.show.desk?.groups[0]).toEqual(original.desk?.groups[0]);
    expect(p.show.desk?.presets[0]).toEqual(original.desk?.presets[0]);
    expect(p.changes[0].fields).toContainEqual(
      expect.objectContaining({ label: 'Add recipe 1', after: expect.stringContaining('10% → 80% → 50%') }),
    );
    expect(p.show.cues[0].recipes?.[0]).toMatchObject({
      group: 2,
      preset: 1,
      spread: { axis: 'x', wings: 2, phase: [0, 270] },
    });
    expect(fieldSource(p.show.cues[0], 'recipes')).toBe('assistant');
    expect(planContext(p.show, pos)).toContain('already contains 1');
    validateShow(JSON.parse(JSON.stringify(p.show)));
    const rt = new RecipeRuntime(),
      clock = new SpeedMasters();
    const sample = (t: number) => rt.sample(p.show, p.show.cues[0], t, 120, clock).tracking!;
    expect(sample(0).size).toBe(8);
    expect(sample(0.05)).not.toEqual(sample(0.1));
    expect(() => buildPlan(p.show, pos, cmd)).toThrow(/already has/);
  });
  it('supports pan, tilt, level and color in one draft on compatible equipment', () => {
    const s = createShow();
    const cmds = ['level 15,85', 'pan -25,25', 'tilt -10,10', 'color #4444ff,#ffeeaa'];
    const p = buildPlan(s, pos, cmds.map((a) => cmd.replace('level 10,80,50', a)).join('\n'));
    expect(p.show.desk?.presets.map((p) => p.attr)).toEqual(['level', 'pan', 'tilt', 'color']);
    expect(p.changes[0].fields.filter((f) => f.label.startsWith('Add recipe'))).toHaveLength(4);
  });
  it('checks parent, child, inherited operator values and explicit releases', () => {
    const s = createShow('strip120');
    const id = s.fixtures[0].id;
    s.cues[0].tracking = { [id]: { color: { value: '#445577', owner: 'operator', kind: 'move' } } };
    expect(() => buildPlan(s, pos, cells)).toThrow(/Tracked color/);
    s.cues[0].tracking = {
      [id]: { 'cell:2:color': { value: null, owner: 'assistant', kind: 'move', protected: true } },
    };
    expect(() => buildPlan(s, pos, cells)).toThrow(/Tracked color/);
    expect(() => buildPlan(s, pos, cells.replace('1.2-1.6', '1'))).toThrow(/Tracked color/);
    const p = buildPlan(s, pos, cells.replace('1.2-1.6', '1.3-1.6'));
    expect(p.show.desk?.presets[0].members).toHaveLength(4);
    expect(() =>
      buildPlan(s, pos, cells.replace('1.2-1.6', '1.3') + '\n' + cells.replace('1.2-1.6', '1.3')),
    ).toThrow(/overlapping/);
  });
  it('blocks protected layers, arc locks and unsupported hardware', () => {
    const s = createShow('strip120');
    s.cues[1].layers[0].program = { pinned: ['colors'] };
    expect(() => buildPlan(s, pos, cells)).toThrow(/Protected layer/);
    delete s.cues[1].layers[0].program;
    s.cues[1].arc = { ...neutralArc(), locked: true };
    expect(() => buildPlan(s, pos, cells)).toThrow(/Protected cue/);
    delete s.cues[1].arc;
    expect(() => buildPlan(s, pos, cells.replace('color #ff2200,#0022ff', 'pan 0,30'))).toThrow(/compatible/);
  });
  it('rejects malformed targets, out-of-bounds values and mixed edits atomically', () => {
    const s = createShow();
    for (const bad of [
      cmd + '\ncue 1 remove',
      cmd + ' now',
      cmd.replace('10,80', '1,110'),
      cmd.replace('10,80,50', '10,10'),
      cmd.replace('120', '0'),
      cmd.replace('270', '361'),
      cmd.replace('1-8', '1,1'),
      cmd.replace('axis x', 'axis n'),
    ])
      expect(() => buildPlan(s, pos, bad), bad).toThrow();
    expect(s.desk).toBeUndefined();
  });
});
