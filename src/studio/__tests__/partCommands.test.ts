import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { editTiming } from '../timingPlan';
import { draftTiming } from '../timingEnglish';
import { timingBrief } from '../timingDesk';
import { buildPlan, timingSummary, planContext } from '../showPlan';
import { applyStackDraft } from '../stackDraft';
import { attributed } from './attributed';
import { cueDuration } from '../transition';
import { scoreParts } from '../partScore';
import { validateShow } from '../model';

const pos = { cue: 1, layer: 0, fixture: 0 };
function base() {
  const show = createShow('amphitheatre');
  show.bpm = 120;
  show.cues[1].fade = 0;
  show.cues[2].fade = 2;
  return show;
}
const first = 'part 1 1-4,8 pan,tilt 0.5s 8b smooth name Cross the Stage';
const second = 'part 2 all color 2b 0s hold name Indigo';
describe('Multipart cues through the timing editor, Show Assistant and stack', () => {
  it('shares a GO while using stable patch IDs, separate clocks, readable reviews and previews', () => {
    const s = base();
    const snapshot = structuredClone(s);
    const lines = [first, second, 'part 3 truss beam 0 1 out'];
    const expected = editTiming(s, [1, 2], lines.join('\n'));
    const text = lines.map((line) => 'cue 2-3 timing ' + line).join('\n');
    const plan = buildPlan(s, pos, text);
    expect(plan.show).toEqual(attributed(s, expected));
    expect(applyStackDraft(s, pos.cue, text).show).toEqual(attributed(s, expected, 'operator'));
    expect(validateShow(expected)).toBe(expected);
    expect(s).toEqual(snapshot);
    const a = expected.cues[1],
      b = expected.cues[2];
    const parts = a.transition!.parts!;
    expect(parts[0]).toEqual({
      number: 1,
      name: 'Cross the Stage',
      fixtures: [0, 1, 2, 3, 7].map((i) => s.fixtures[i].id),
      lanes: ['pan', 'tilt'],
      delay: 0.5,
      duration: 4,
      ease: 'smooth',
    });
    expect(parts[1].fixtures).toEqual(s.fixtures.map((f) => f.id));
    expect(parts[2].fixtures).toEqual(s.fixtures.filter((f) => f.group === 'truss').map((f) => f.id));
    expect(parts[0].fixtures).not.toBe(b.transition?.parts?.[0].fixtures);
    expect(cueDuration(a)).toBe(4.5);
    expect(plan.steps[0].detail).not.toContain('cut');
    const preview = a.time + Math.min(4.5, b.time - a.time) / 2;
    expect(plan.steps[0].previewTime).toBe(a.time + (0.5 + Math.min(4.5, b.time - a.time)) / 2);
    expect(plan.changes[0].previewTime).toBe(preview);
    const review = 'Cross the Stage · Fixtures 1–4, 8 · Pan + Tilt · 0.5 s delay · 4 s fade · smooth';
    expect(plan.changes[0].fields).toContainEqual({ label: 'Timing · Part 1', before: '—', after: review });
    expect(timingSummary(a.transition, new Map(s.fixtures.map((f, i) => [f.id, i + 1]))).get('Part 1')).toBe(
      review,
    );
    expect(editTiming(expected, [1, 2], lines.join('\n'))).toBe(expected);
    for (const context of [planContext(expected, pos), timingBrief(expected, 1, [1, 2])]) {
      expect(context).toContain('Cross the Stage');
      expect(context).toContain('1-4,8');
      expect(context).not.toContain(s.fixtures[0].id);
      expect(context.length).toBeLessThanOrEqual(6000);
    }
  });

  it('retimes and replaces specific parts without erasing labels or unrelated edits', () => {
    const a = editTiming(base(), [1], first + '\n' + second + '\nfixture 2 iris 10 70 hold');
    const b = editTiming(a, [1], 'part 1 time 3b 1s\npart 2 rename Neon Bloom');
    expect(b.cues[1].transition?.parts).toEqual([
      { ...a.cues[1].transition?.parts?.[0], delay: 1.5, duration: 1 },
      { ...a.cues[1].transition?.parts?.[1], name: 'Neon Bloom' },
    ]);
    const c = editTiming(b, [1], 'preset drift\npart 1 2 iris 1 2 out\npart 2 clear');
    expect(c.cues[1].transition?.parts).toEqual([
      {
        number: 1,
        name: 'Cross the Stage',
        fixtures: [a.fixtures[1].id],
        lanes: ['iris'],
        delay: 1,
        duration: 2,
        ease: 'out',
      },
    ]);
    expect(c.cues[1].transition?.individual).toEqual(a.cues[1].transition?.individual);
    expect(editTiming(c, [1], 'preset score').cues[1].transition?.parts).toEqual(c.cues[1].transition?.parts);
    expect(editTiming(c, [1], 'part all clear').cues[1].transition?.parts).toBeUndefined();
    expect(editTiming(c, [1], 'preset classic').cues[1].transition).toBeUndefined();
    expect(
      editTiming(c, [1], 'part all clear\npart 2 all up 0 1 name Full').cues[1].transition?.parts?.[0].name,
    ).toBe('Full');
    expect(editTiming(c, [1], 'part 9 clear')).toBe(c);
  });
  it('scrubs to the requested part, including a delayed snap after the base fade', () => {
    const s = base();
    const a = buildPlan(s, pos, 'cue 2 timing part 3 all color 1 0 hold');
    const start = s.cues[1].time;
    expect(a.steps[0].previewTime).toBeGreaterThan(start + 1);
    expect(a.changes[0].previewTime).toBe(a.steps[0].previewTime);
    const b = buildPlan(a.show, pos, 'cue 2 timing part 3 time 1 1 smooth');
    expect(b.changes[0].previewTime).toBe(start + 1.5);
  });
  it('keeps twelve dense part summaries including full-length names inside the Director limit', () => {
    const s = base();
    const targets = (start: number) => Array.from({ length: 23 }, (_, j) => start + j * 2).join(',');
    const name = '\\'.repeat(64);
    const lines = Array.from(
      { length: 12 },
      (_, i) =>
        'part ' +
        (i + 12) +
        ' ' +
        targets(1 + (i % 2) + Math.floor(i / 2) * 46) +
        ' up,down,color,pan,tilt,zoom,gobo,framing,iris,frost 0.0125s 8b smooth name ' +
        name,
    );
    const draft = editTiming(s, [1], lines.join('\n'));
    const brief = timingBrief(draft, 1, [1], targets(100));
    const { parts } = JSON.parse(brief.split('\n')[1]);
    expect(brief.length).toBeLessThanOrEqual(6000);
    expect(parts).toHaveLength(12);
    expect(parts.every((p: { name: string }) => p.name === name)).toBe(true);
  });

  it('normalizes fixed windows to the owning part even with a cut or multiple durations', () => {
    const s = base();
    const a = editTiming(s, [1], 'fixture 1-2 pan 0s 1s in\npart 1 1 position 2 2\npart 2 2 pan 0 4');
    const rows = a.cues[1].transition!.individual!;
    expect(rows[s.fixtures[0].id].pan?.end).toBe(0.5);
    expect(rows[s.fixtures[1].id].pan?.end).toBe(0.25);
    const b = editTiming(a, [1], 'fixture 1-2 tilt fan left 20\npart 1 time 2 2 out');
    expect(b.cues[1].transition?.individual?.[s.fixtures[0].id].tilt?.ease).toBe('out');
    expect(() => editTiming(a, [1], 'fixture 2 position 0s 1s in')).toThrow(/different part clocks/);
    expect(() => editTiming(a, [1], 'fixture 1 pan 0s 3s in')).toThrow(/duration of part 1/);
    expect(() => editTiming(a, [1], 'fixture 2 tilt 0s 1s in')).toThrow(/fade/);
    expect(() => editTiming(a, [1], 'fixture 2 position 0 50 linear')).not.toThrow();
  });
  it('changes the pace of parts across a range while preserving different delays, curves and targets', () => {
    const a = editTiming(
      editTiming(base(), [1, 2], first + '\nfixture 1 pan 20 80 smooth'),
      [2],
      'part 1 time 0 2 linear',
    );
    const b = buildPlan(a, pos, 'cue 2-3 timing part 1 stretch 150%').show;
    for (const i of [1, 2]) {
      const prior = a.cues[i].transition!;
      expect(b.cues[i].transition).toEqual({
        ...prior,
        parts: [{ ...prior.parts![0], duration: i === 1 ? 6 : 3 }],
      });
    }
    const c = editTiming(b, [1, 2], draftTiming('Make part 1 snappier'));
    expect(c.cues[2].transition?.parts?.[0]).toMatchObject({ ease: 'out', duration: 1.5, delay: 0 });
    expect(() => editTiming(editTiming(b, [1], 'part 1 time 0 120'), [1, 2], 'part 1 stretch 101')).toThrow(
      /120 seconds/,
    );
    expect(() => editTiming(editTiming(b, [2], 'part 1 time 1 0'), [1, 2], 'part 1 stretch 50')).toThrow(
      /nonzero/,
    );
  });

  it.each(['amphitheatre', 'strip120'] as const)(
    'scores each cue without changing individual windows on %s',
    (template) => {
      const a = editTiming(createShow(template), [1, 2], 'fixture 1 color 15 75 smooth');
      const b = editTiming(a, [1, 2], 'part score');
      for (const i of [1, 2]) {
        expect(b.cues[i].transition?.parts).toEqual(scoreParts(a, i));
        expect(b.cues[i].transition?.individual).toEqual(a.cues[i].transition?.individual);
      }
      expect(editTiming(a, [1], 'part score\npart 1 time 0 1').cues[1].transition?.parts?.[0].duration).toBe(
        1,
      );
      expect(buildPlan(a, pos, 'cue 2-3 timing part score').show).toEqual(attributed(a, b));
    },
  );

  it('flags interruptions, scales part clocks with the show and keeps inserted cuts distinct from duplicates', () => {
    const s = base();
    const a = buildPlan(s, pos, 'cue 2 timing part 1 all color 2 120');
    expect(a.steps[0].detail).toContain('interrupted');
    expect(a.steps[0].previewTime!).toBeLessThan(s.cues[2].time);
    expect(() => buildPlan(a.show, pos, 'retime ' + s.duration * 2)).toThrow(/120 seconds/);
    const b = buildPlan(a.show, pos, 'retime ' + s.duration / 2);
    expect(b.show.cues[1].transition?.parts?.[0]).toMatchObject({ delay: 1, duration: 60 });
    const mid = (s.cues[1].time + s.cues[2].time) / 2;
    expect(cueDuration(buildPlan(a.show, pos, 'insert cue at ' + mid).show.cues[2])).toBe(0);
    expect(cueDuration(buildPlan(a.show, pos, 'cue 2 duplicate ' + mid).show.cues[2])).toBe(122);
  });

  it('rejects overlaps, invalid targets and partial retimes before changes are committed', () => {
    const s = editTiming(base(), [1], first);
    const snapshot = structuredClone(s);
    for (const bad of [
      'part 2 all position 0s 1s',
      'part 2 1 pan 0 1',
      'part 0 time 0 1',
      'part 100 all color 0 1',
      'part 1 clear\npart 1 time 1 2',
      'part 3 1-501 pan 1 1',
      'part 1 1 nonsense 0 0',
      'part 2 all beam,iris 0 1',
      'part 2 all color 0 120.0001',
      'part 2 all color 241b 1s',
      'part 1 time 1 2',
      'part 1 rename New',
      'part 1 time 0 1 weird',
      'part 1 2 tilt 1 2 name',
      'part 1 stretch 0',
      'part 1 stretch -30',
      'part 1 stretch 1001',
      'part 1 stretch 120 smooth extra',
      'part 1 clear\npart all clear',
      'part 1 2 tilt 1 2\npart score',
      'part 1 1 color 0 1 name ' + 'x'.repeat(65),
      'part 1 1 color 0 1 name title; cue 3 remove',
    ])
      expect(() => editTiming(s, [1, 2], bad), bad).toThrow();
    for (const apply of [
      buildPlan,
      (s: typeof snapshot, _: typeof pos, t: string) => applyStackDraft(s, 1, t),
    ])
      expect(() =>
        apply(s, pos, 'cue 2 timing part 1 time 1 3\ncue 2 timing part 2 all position 0 1'),
      ).toThrow(/Step 2/);
    expect(s).toEqual(snapshot);
  });

  it.each([
    ['Part 1 pan on selected fixtures after 1 second over 4 seconds', 'part 1 1-4,8 pan 1s 4s smooth'],
    ['Part 2 color on truss after 2 beats over 0 seconds', 'part 2 truss color 2b 0s smooth'],
    [
      'Part 2 color and up on all fixtures over four beats named Red Dawn',
      'part 2 all color,up 0s 4b smooth name Red Dawn',
    ],
    [
      'Part 2 pan and tilt on fixtures 1-4, 8 after one beat over two seconds out',
      'part 2 1-4,8 position 1b 2s out',
    ],
    ['Retime part 1 after 1 second over 3 seconds', 'part 1 time 1s 3s'],
    ['Rename part 1 to Blue Hour', 'part 1 rename Blue Hour'],
    ['Make part 1 slower', 'part 1 stretch 150'],
    ['Make part 1 twice as fast', 'part 1 stretch 50'],
    ['part 1 stretch 175% in', 'part 1 stretch 175 in'],
    ['Clear part 2', 'part 2 clear'],
    ['Clear all parts', 'part all clear'],
    ['Score cue parts', 'part score'],
    ['Design cue parts', 'part score'],
    [first, first],
    [
      'Part 2 iris on truss over 1 beat; part 3 all color 0 2 out',
      'part 2 truss iris 0s 1b smooth\npart 3 all color 0 2 out',
    ],
  ])('drafts %s', (input, expected) => {
    expect(draftTiming(input, '1-4,8')).toBe(expected);
    const show = /^part 1 (?:time|rename|stretch) /.test(expected) ? editTiming(base(), [1], first) : base();
    expect(() => editTiming(show, [1], expected)).not.toThrow();
  });
  it('rejects missing patch selections and ambiguous phrases', () => {
    for (const text of [
      'part 1 pan on selected fixtures after 1 second over 2 seconds',
      'part 1 color over 2 beats',
      'part 1 pan on truss after -1s over 3s',
      'part 1 color on fixtures 0 after 2s over 1s',
      'part 1 up on all fixtures after 0s over 3 seconds and fire a cue',
      'part 1 time 2 1\npart 1 clear',
    ])
      expect(() => draftTiming(text), text).toThrow();
  });
});
