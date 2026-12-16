import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftMark, editMarks, markLine } from '../markCommands';
import { markLanes, planMarks } from '../marks';
import { markReview } from '../markReview';
import { markStudy } from '../markStudy';
import { createStackDemo } from '../stackRecipes';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { buildPlan, planContext, suggestMark } from '../showPlan';
import { applyStackDraft } from '../stackDraft';
import { attributed } from './attributed';
import { assistantExamples } from '../assistantExamples';

function setup() {
  const show = markStudy(createStackDemo());
  delete show.cues[3].marks;
  const indices = show.fixtures.flatMap((f, i) =>
    f.group === 'truss' && f.kind === 'moving_head' ? [i] : [],
  );
  const [first, second] = indices;
  const id = show.fixtures[first].id;
  const pos = { cue: 3, layer: 0, fixture: first };
  const patch = [first + 1, second + 1].join(',');
  return { show, id, pos, patch, first, second, indices };
}

describe('Move in black across Show Assistant, Live stack and the mark desk', () => {
  it('binds source, destination and fixtures by ID, groups review, and previews the move before GO', () => {
    const { show, id, pos, patch, second } = setup();
    const snapshot = structuredClone(show);
    const text = patch + ' from 3 0.2 1.5 0.3 pan,tilt,iris';
    const next = editMarks(show, [3], text);
    const full = 'cue 4 mark ' + text;
    const plan = buildPlan(show, pos, full);
    expect(plan.show).toEqual(attributed(show, next));
    expect(applyStackDraft(show, 3, full).show).toEqual(attributed(show, next, 'operator'));
    expect(validateShow(next)).toBe(next);
    expect(show).toEqual(snapshot);
    expect(Object.keys(next.cues[3].marks!)).toHaveLength(2);
    expect(next.cues[3].marks![id]).toEqual({
      mode: 'defined',
      from: show.cues[2].id,
      delay: 0.2,
      duration: 1.5,
      settle: 0.3,
      lanes: ['pan', 'tilt', 'iris'],
    });
    expect(next.cues[3].marks![id].lanes).not.toBe(next.cues[3].marks![show.fixtures[second].id].lanes);
    expect(editMarks(next, [3], text)).toBe(next);
    expect(plan.changes[0].fields).toHaveLength(1);
    const row = plan.changes[0].fields[0];
    expect(row.label).toContain('Mark · Fixtures');
    expect(row.before).toBe('—');
    expect(row.after).toContain('From cue 3 · pan, tilt, iris · 0.2 s delay · 1.5 s move · 0.3 s settle');
    expect(plan.changes[0].previewTime).toBeCloseTo(show.cues[2].time + 0.95);
    expect(plan.steps[0].previewTime).toBe(plan.changes[0].previewTime);
    const context = planContext(next, pos);
    expect(context).toContain('Current cue Mark');
    expect(context).toContain('From cue 3');
    expect(context).not.toContain(show.cues[2].id);
    expect(context).not.toContain(id);
    expect(context.length).toBeLessThanOrEqual(6000);
  });

  it('limits edits to existing marks, can revise individual fields and preserves adjacent fixtures', () => {
    const { show, id, pos, first, patch, second } = setup();
    const start = editMarks(show, [3], patch + ' late 0 2 0.25 pan,tilt');
    const edit = [
      'mode from 2',
      'time 0.3 2.5 0.2',
      'delay 0.4',
      'duration 2',
      'settle 0.5',
      'stretch 150',
      'lanes frost,gobo',
    ]
      .map((suffix) => 'cue current mark ' + (first + 1) + ' ' + suffix)
      .join('\n');
    const next = buildPlan(start, pos, edit).show;
    expect(next).toEqual(applyStackDraft(start, 3, edit, 'assistant').show);
    expect(next.cues[3].marks![id]).toEqual({
      mode: 'defined',
      from: start.cues[1].id,
      delay: 0.4,
      duration: 3,
      settle: 0.5,
      lanes: ['frost', 'gobo'],
    });
    const other = next.fixtures[second].id;
    expect(next.cues[3].marks![other]).toEqual(start.cues[3].marks![other]);
    const partial = editMarks(next, [2, 3], 'truss mode early');
    expect(partial.cues[3].marks![id].from).toBeUndefined();
    expect(partial.cues[3].marks![id].duration).toBe(3);
    expect(partial.cues[2].marks).toBeUndefined();
    const removed = editMarks(next, [3], first + 1 + ' clear');
    expect(Object.keys(removed.cues[3].marks!)).toEqual([other]);
    expect(editMarks(removed, [3], 'all clear').cues[3].marks).toBeUndefined();
  });

  it('reviews blocked or short requests without creating light, and flags early stack calls', () => {
    const { show, pos, patch } = setup();
    const blocked = buildPlan(show, pos, 'cue 4 mark ' + patch + ' from 1 0 1 0 all');
    expect(blocked.changes[0].fields[0].after).toContain('Blocked · skipped');
    expect(blocked.changes[0].previewTime).toBeUndefined();
    expect(blocked.show.cues[3].layers).toEqual(show.cues[3].layers);
    const short = buildPlan(show, pos, 'cue 4 mark ' + patch + ' early 0 100 0 all');
    expect(short.changes[0].fields[0].after).toContain('Short · skipped');
    const planned = editMarks(show, [3], patch + ' from 3 0 2 0.25 all');
    const called = applyStackDraft(planned, 3, 'cue 4 trigger time 0.5').show;
    const row = markReview(called, planned).get(3)![0];
    expect(row.warning).toBe(true);
    expect(row.after).toContain('Live GO 1.75 s early');
  });

  it('shares offline requests across editors, including protected selections and auto eligibility', () => {
    const { show, pos, first, patch } = setup();
    for (const [request, suffix] of [
      ['Prepare overhead lights for cue 4 while dark', 'truss auto'],
      ['Move fixtures ' + patch + ' in black for cue 4 over 2 seconds', patch + ' early 0 2 0.25 all'],
      [
        'On cue 4, move fixtures ' +
          patch +
          ' in black after 0.3 seconds over two seconds with 0.5 to settle using pan and tilt',
        patch + ' early 0.3 2 0.5 pan,tilt',
      ],
    ]) {
      const expected = editMarks(show, [3], suffix);
      expect(buildPlan(show, pos, request).show).toEqual(attributed(show, expected));
      expect(applyStackDraft(show, 3, request).show).toEqual(attributed(show, expected, 'operator'));
      expect(planMarks(expected).every((p) => p.status === 'ready')).toBe(true);
    }
    expect(markLine('Move selected fixtures in black for cue 4 over 2 seconds', first + 1)).toBe(
      'cue 4 mark ' + (first + 1) + ' early 0 2 0.25 all',
    );
    expect(() => applyStackDraft(show, 3, 'Move selected fixtures in black over 2 seconds')).toThrow();
    expect(markLine('cue 4 note Move fixtures 1-6 in black for cue 4')).toBe(
      'cue 4 note Move fixtures 1-6 in black for cue 4',
    );
    expect(draftMark('Prepare while dark', patch)).toBe(patch + ' auto');
    expect(draftMark('Make the mark slower', patch)).toBe(patch + ' stretch 125');
    expect(draftMark('Move in black over two seconds', patch)).toBe(patch + ' early 0 2 0.25 all');
    expect(draftMark('Make it a little slower', patch)).toBe(patch + ' stretch 125');
    expect(draftMark('Duration two seconds', patch)).toBe(patch + ' duration 2');
    for (const text of [
      'Start earlier',
      'Start the mark earlier',
      'Have them start earlier',
      'Earlier please',
      'As soon as possible',
    ])
      expect(draftMark(text, patch)).toBe(patch + ' earlier');
    for (const text of ['End later', 'Finish as late as possible', 'Have them end later'])
      expect(draftMark(text, patch)).toBe(patch + ' mode late');
    expect(markLine('On cues 4-5, make the truss marks slower')).toBe('cue 4-5 mark truss stretch 125');
    expect(draftMark('Move over two seconds', patch)).toBe(patch + ' early 0 2 0.25 all');
    const delayed = editMarks(show, [3], patch + ' early 0.2 2 0.25 pan,tilt');
    const slower = editMarks(delayed, [3], patch + ' stretch 175');
    const earlier = editMarks(slower, [3], draftMark('Start the mark earlier', patch));
    expect(planMarks(earlier)[0].mark).toEqual({
      mode: 'early',
      delay: 0,
      duration: 3.5,
      settle: 0.25,
      lanes: ['pan', 'tilt'],
    });
    expect(planMarks(slower)[0].start - planMarks(earlier)[0].start).toBeCloseTo(0.2);
    expect(draftMark('Clear marks', patch)).toBe(patch + ' clear');
    expect(() => draftMark('Prepare all heads while dark', patch)).toThrow();
    expect(() => draftMark('Prepare the masks instead', patch)).toThrow();
  });

  it('supports a playable dark interval in the default arena and scaled marks when retiming', () => {
    const input = createShow();
    const pos = { cue: 0, layer: 0, fixture: 0 };
    const documented = buildPlan(
      input,
      pos,
      'balance cue 3 truss gain 0\ncue 4 mark truss early 0.2 1.5 0.3 pan,tilt,iris',
    );
    expect(planMarks(documented.show)[0].status).toBe('ready');
    const stacked = applyStackDraft(
      documented.show,
      3,
      'cue 4 mark truss from 3 0.2 1.5 0.3 pan,tilt\ncue 4 trigger follow 2.5',
    );
    expect(markReview(stacked.show).get(3)![0].warning).toBe(false);
    const recipe = assistantExamples(input, pos).Timing.find(([label]) => label.includes('auto mark'))!;
    const marked = buildPlan(input, pos, recipe[1]).show;
    const rows = planMarks(marked);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].mark.lanes).toEqual(markLanes);
    expect(rows.every((p) => p.status === 'ready')).toBe(true);
    const scaled = buildPlan(marked, pos, 'retime ' + marked.duration * 2).show;
    expect(planMarks(scaled)[0].mark.duration).toBeCloseTo(rows[0].mark.duration * 2);
    expect(planMarks(scaled)[0].mark.settle).toBeCloseTo(rows[0].mark.settle * 2);
  });

  it('retains the selected fixture identity as earlier steps change patch order', () => {
    const input = createShow();
    const pos = { cue: 0, layer: 0, fixture: 1 };
    const line = 'Move selected fixture in black for cue 4 over 2 seconds';
    const plan = buildPlan(input, pos, 'fixtures 1 remove\n' + line);
    expect(Object.keys(plan.show.cues[3].marks!)).toEqual([input.fixtures[1].id]);
    expect(() => buildPlan(input, pos, 'fixtures 2 remove\n' + line)).toThrow(/select a head/);
  });

  it('rejects invalid targets, bad values, extra clauses and oversized patches atomically', () => {
    const { show, pos, first, patch } = setup();
    const before = structuredClone(show);
    for (const step of [
      'truss early 0 121 0',
      'truss late -1 1 1',
      'truss early 0 1 .3 pan,pan',
      'truss late 0 1 0 red',
      'truss from 999 0 2 0.25 all',
      'all auto extra',
      'all stretch 0',
      'all lanes xyz',
      '1-9999 early',
      'bad auto',
      'truss clear; cue 4 remove',
    ]) {
      const lines = 'cue 4 mark ' + patch + ' early\ncue 4 mark ' + step;
      expect(() => buildPlan(show, pos, lines), step).toThrow(/Step 2/);
      expect(() => applyStackDraft(show, 3, lines), step).toThrow(/Step 2/);
    }
    expect(() => editMarks(show, [3], 'truss time 0 2 .1')).toThrow(/Create a mark/);
    expect(() => editMarks(show, [9999], 'all auto')).toThrow();
    expect(() => editMarks(show, [3], 'all auto\nall clear')).toThrow();
    expect(() => editMarks(createShow('strip120'), [0], 'all early')).toThrow();
    expect(show).toEqual(before);
    for (const id of ['constructor', '__proto__', 'prototype']) {
      show.fixtures[first].id = id;
      expect(() => editMarks(show, [3], patch + ' early')).toThrow();
    }
    const big = createShow();
    const head = big.fixtures.find((f) => f.kind === 'moving_head')!;
    big.fixtures = Array.from({ length: 1024 }, (_, i) => ({ ...head, id: 'head' + i }));
    big.cues = Array.from({ length: 160 }, (_, i) => ({ ...big.cues[0], id: 'cue' + i, time: i }));
    expect(() =>
      editMarks(
        big,
        big.cues.map((_, i) => i),
        'all early',
      ),
    ).toThrow(/16 MiB/);
    expect(big.cues.some((c) => c.marks)).toBe(false);
  });
});

describe('Selected mark assistant', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('accepts exactly one valid suffix on this destination and selection and keeps IDs local', async () => {
    const { show, id, patch } = setup();
    const marked = editMarks(show, [3], patch + ' late');
    const ask = () => suggestMark('Earlier', marked, 3, patch, patch + ' late', new AbortController().signal);
    const line = 'cue 4 mark ' + patch + ' earlier';
    const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ commands: [line] }));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    expect(await ask()).toBe(patch + ' earlier');
    const { context } = JSON.parse(String(request.mock.calls[0][1].body));
    expect(context).toContain('Mark v1\nDestination 4 fixtures ' + patch);
    expect(context).toContain('Previous draft:\n' + patch + ' late');
    expect(context).toContain('Shortest interval');
    expect(context).not.toContain(show.cues[3].name);
    expect(context).not.toContain(show.cues[3].layers[0].name);
    expect(context).not.toContain(show.fixtures[0].name);
    expect(context).not.toContain(id);
    expect(context.length).toBeLessThanOrEqual(6000);
    for (const commands of [
      [line, 'master 0'],
      ['cue 4 mark all clear'],
      ['cue 1 mark ' + patch + ' auto'],
      [line + ' extra'],
    ]) {
      request.mockResolvedValueOnce(Response.json({ commands }));
      await expect(ask()).rejects.toThrow();
    }
    marked.cues[3].program = { fields: { marks: 'operator' } };
    await expect(ask()).rejects.toThrow(/Protected marks/);
  });
});
