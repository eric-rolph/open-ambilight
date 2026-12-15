import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { editTracking, traceFixture, trackingAt, type Edit } from '../tracking';
import { buildPlan, planContext } from '../showPlan';
import { assessMarks } from '../marks';

const position = { cue: 1, layer: 0, fixture: 0 };
function example() {
  const show = createShow('theatre');
  const id = show.fixtures[0].id;
  show.cues = Array.from({ length: 5 }, (_, i) => ({
    ...structuredClone(show.cues[0]),
    time: i * 5,
    id: 'cue' + i,
    name: 'Cue ' + (i + 1),
  }));
  const edit = (
    index: number,
    operation: Edit['operation'],
    value?: number | string,
    fields: Partial<Edit> = {},
  ) => {
    show.cues = editTracking(show.cues, {
      index,
      id,
      attr: 'level',
      owner: 'operator',
      value,
      operation,
      ...fields,
    });
    validateShow(show);
  };
  const levels = () => traceFixture(show.cues, id, 'level').map((row) => row?.value);
  return { show, id, edit, levels };
}
describe('Fixture tracking and show edits', () => {
  it('compensates cue-only changes, pins an inherited value and clears without severing the other lane', () => {
    const { show, id, edit, levels } = example();
    edit(0, 'track', 0.4);
    edit(1, 'only', 0.7);
    edit(1, 'track', '#ffdbaa', { attr: 'color' });
    expect(levels()).toEqual([0.4, 0.7, 0.4, 0.4, 0.4]);
    expect(show.cues[2].tracking?.[id].level).toMatchObject({ kind: 'restore', protected: true });
    edit(3, 'block');
    edit(2, 'track', 0.2);
    expect(levels()).toEqual([0.4, 0.7, 0.2, 0.4, 0.4]);
    edit(3, 'clear');
    edit(1, 'release');
    expect(levels()).toEqual([0.4, null, 0.2, 0.2, 0.2]);
    expect(trackingAt(show.cues, show.cues[1])?.get(id)).toEqual({ color: '#ffdbaa' });
    edit(1, 'clear');
    expect(levels()).toEqual([0.4, 0.4, 0.2, 0.2, 0.2]);
    expect(trackingAt(show.cues, show.cues[4])?.get(id)).toEqual({ color: '#ffdbaa', level: 0.2 });
  });
  it('returns to dynamic layers and never overwrites an existing next move', () => {
    const { show, edit, levels } = example();
    edit(0, 'only', 0);
    expect(levels()).toEqual([0, null, null, null, null]);
    edit(2, 'track', 0.8);
    const saved = show.cues[2];
    edit(1, 'only', 0.5);
    expect(show.cues[2]).toBe(saved);
    edit(4, 'only', 0.1);
    expect(levels()).toEqual([0, 0.5, 0.8, 0.8, 0.1]);
  });
  it('validates bad values, missing fixture IDs and unrecognized fields', () => {
    for (const move of [
      { value: 2 },
      { value: NaN },
      { owner: 'desk' },
      { kind: 'output' },
      { protected: false },
      { extra: 'data' },
    ]) {
      const { show, edit, id } = example();
      edit(0, 'track', 0.4);
      Object.assign(show.cues[0].tracking![id].level!, move);
      expect(() => validateShow(show)).toThrow();
    }
    const { show, edit } = example();
    expect(() => edit(0, 'track', '#000000', { attr: 'color' })).toThrow();
    expect(() => edit(0, 'track', '#0ff', { attr: 'color' })).toThrow();
    show.cues[0].tracking = { missing: { level: { kind: 'move', owner: 'operator', value: 0.5 } } };
    expect(() => validateShow(show)).toThrow(/missing/);
  });
  it('tracks even fixture names that match JS object properties', () => {
    const { show } = example();
    for (const id of ['__proto__', 'constructor', 'toString']) {
      const cues = editTracking(show.cues, {
        id,
        attr: 'level',
        operation: 'track',
        owner: 'operator',
        index: 0,
        value: 0.5,
      });
      expect(trackingAt(cues, cues[4])?.get(id)?.level).toBe(0.5);
    }
  });
  it('reports changes at the edited cue and compensation, retains protected moves on rescore', () => {
    const { show, edit, id } = example();
    edit(0, 'track', 0.4);
    const plan = buildPlan(show, position, 'cue current fixture selected color #0066ff only');
    expect(plan.changes.map((x) => x.cue)).toEqual([1, 2]);
    expect(plan.changes[0].fields[0].after).toContain('Assistant');
    expect(plan.steps[0].detail).toContain('Cue 2');
    expect(planContext(plan.show, position)).toContain('Protected');
    const score = buildPlan(plan.show, position, 'rescore prism').show;
    expect(trackingAt(score.cues, score.cues[1])?.get(id)).toEqual({ level: 0.4, color: '#0066ff' });
    expect(trackingAt(score.cues, score.cues[2])?.get(id)?.color).toBeUndefined();
    expect(show.cues[1].tracking).toBeUndefined();
  });
  it('rejects indirect loss of protected instructions, allows an intentional unprotected change', () => {
    const { show, edit, id } = example();
    edit(0, 'track', 0.4);
    edit(2, 'release', undefined, { protect: false });
    const original = structuredClone(show);
    for (const cmd of [
      'cue 2 fixture 1 level 60% track',
      'cue 3 fixture 1 level clear',
      'cue 2 fixture 1 level 0% only',
      'cue 1 fixture 1 level clear',
    ]) {
      expect(() => buildPlan(show, position, cmd)).toThrow(/protect/i);
    }
    expect(show).toEqual(original);
    edit(0, 'track', 0.4, { protect: false });
    const next = buildPlan(show, position, 'cue 2 fixture 1 level 60% track');
    expect(trackingAt(next.show.cues, next.show.cues[1])?.get(id)?.level).toBe(0.6);
    expect(() => buildPlan(show, position, 'cue 3 fixture 1 level 104% track')).toThrow();
  });
  it('respects sustained intensity when finding dark movement windows', () => {
    const { show } = example();
    const f = show.fixtures.findIndex((f) => f.kind === 'moving_head' || f.kind === 'spot');
    expect(f).toBeGreaterThanOrEqual(0);
    const id = show.fixtures[f].id;
    const plan = () =>
      assessMarks(show, 2, [f], { mode: 'early', delay: 0, duration: 1, settle: 0.25, lanes: ['pan'] })[0];
    show.cues = editTracking(show.cues, {
      index: 0,
      id,
      attr: 'level',
      owner: 'operator',
      operation: 'track',
      value: 0.5,
    });
    expect(plan().reason).toMatch(/still lit/i);
    show.cues = editTracking(show.cues, {
      index: 1,
      id,
      attr: 'level',
      owner: 'operator',
      operation: 'only',
      value: 0,
    });
    expect(plan().dark).toBe(1);
  });
});
