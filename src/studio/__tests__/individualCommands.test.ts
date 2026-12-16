import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { editTiming } from '../timingPlan';
import { draftTiming } from '../timingEnglish';
import { buildPlan, timingSummary, planContext } from '../showPlan';
import { applyStackDraft } from '../stackDraft';
import { attributed } from './attributed';
import { detailLanes } from '../transition';
import { fanTime } from '../individualTime';
import { scoreIndividual } from '../individualScore';

const pos = { cue: 1, layer: 0, fixture: 0 };
function example() {
  const show = createShow('amphitheatre');
  show.bpm = 120;
  show.cues[1].fade = 2;
  show.cues[2].fade = 4;
  return show;
}

describe('Individual cue timing commands', () => {
  it('uses the full incoming fade per cue and stores stable patch IDs through the Assistant and stack', () => {
    const s = example();
    const body = [
      'fixture 1-4,8 iris 20 70 smooth',
      'fixture 1-4 pan 0.2s 1.5s linear',
      'fixture 1-4 color 0b 1b in',
    ];
    const text = body.map((line) => 'cue 2-3 timing ' + line).join('\n');
    const plan = buildPlan(s, pos, text);
    const stack = applyStackDraft(s, pos.cue, text);
    const expected = editTiming(s, [1, 2], body.join('\n'));
    expect(plan.show).toEqual(attributed(s, expected));
    expect(stack.show).toEqual(attributed(s, expected, 'operator'));
    const a = expected.cues[1].transition!.individual!,
      b = expected.cues[2].transition!.individual!;
    const id = s.fixtures[0].id;
    expect(Object.keys(a)).toEqual([0, 1, 2, 3, 7].map((i) => s.fixtures[i].id));
    expect(a[id].pan).toEqual({ start: 0.1, end: 0.75, ease: 'linear' });
    expect(b[id].pan).toEqual({ start: 0.05, end: 0.375, ease: 'linear' });
    expect(a[id].color?.end).toBe(0.25);
    expect(b[id].color?.end).toBe(0.125);
    expect(a[s.fixtures[7].id]).toEqual({ iris: { start: 0.2, end: 0.7, ease: 'smooth' } });
    expect(plan.changes[0].fields).toContainEqual({
      label: 'Timing · Fixtures 1–4, 8 · Iris',
      before: '—',
      after: '20%–70% · smooth',
    });
    expect(planContext(plan.show, pos)).toContain('pan 10%–75% · linear');
    expect(
      timingSummary(expected.cues[1].transition, new Map(s.fixtures.map((f, i) => [f.id, i + 1]))).get(
        'Fixtures 1–4 · Pan',
      ),
    ).toBe('10%–75% · linear');
    expect(editTiming(expected, [1, 2], body.join('\n'))).toBe(expected);
    expect(a[id].pan).not.toBe(b[id].pan);
    expect(s.cues[1].transition).toBeUndefined();
  });
  it('keeps each attribute separate and clears only the requested level', () => {
    const show = example();
    const all = detailLanes.map((k) => 'fixture 3,8 ' + k + ' 25% 60% smooth').join('\n');
    const s = editTiming(show, [1], all);
    const id = s.fixtures[2].id;
    const edited = editTiming(s, [1], 'preset score\nfixture 3 beam clear\nfixture 8 all clear');
    const row = edited.cues[1].transition!.individual!;
    expect(Object.keys(row)).toEqual([id]);
    expect(row[id].beam).toBeUndefined();
    expect(row[id].iris).toEqual({ start: 0.25, end: 0.6, ease: 'smooth' });
    expect(editTiming(s, [1], 'preset bloom').cues[1].transition?.individual).toEqual(
      s.cues[1].transition?.individual,
    );
    expect(editTiming(s, [1], 'preset classic')).toEqual(show);
    expect(editTiming(s, [1], 'fixture 3,8 all clear')).toEqual(show);
    expect(editTiming(s, [1], 'fixture 4 tilt clear')).toBe(s);
  });
  it('checks every receiving cue and rejects conflicts atomically', () => {
    const s = example();
    const before = structuredClone(s);
    for (const line of [
      'fixture 1-401 pan 0 100 in',
      'fixture 4-3 tilt 0 100 in',
      'fixture 0 up 0 75 in',
      'fixture 3 tilt 0 1.5s in',
      'fixture 3 tilt 0s 1.5b in',
      'fixture 3 tilt 10 0 in',
      'fixture 2 up 0s 3s in',
      'fixture 1 pan 0 101 linear',
      'fixture 1 zoom 0 100 zoom',
      'fixture 1 all 0 100 smooth',
      'fixture 2 unknown clear',
      'fixture 1-3 iris 0 30 out\nfixture 3 iris clear',
      'fixture 1 all clear\nfixture 1 pan 0 40 in',
      'fixture 1 up 0.0s 2s in\nfade 0 seconds',
    ]) {
      expect(() => editTiming(s, [2, 1], line), line).toThrow();
    }
    expect(s).toEqual(before);
    expect(
      editTiming(s, [1], 'fixture 2 up 0s 3s in\nfade 4 seconds').cues[1].transition?.individual?.[
        s.fixtures[1].id
      ].up?.end,
    ).toBe(0.75);
  });

  it('uses exactly the desk fan across a selection, preserving individual curves and patch order', () => {
    const s = editTiming(example(), [1, 2], 'lane position 0 90 out\nfixture 4 position 10 30 smooth');
    for (const order of ['left', 'right', 'forward', 'reverse', 'center', 'edges'] as const) {
      const result = editTiming(s, [1, 2], 'fixture 8,1-5 pan fan ' + order + ' 42.1234');
      expect(result).toEqual(fanTime(s, [1, 2], [0, 1, 2, 3, 4, 7], 'pan', order, 0.421234));
      expect(result.cues[1].transition?.individual?.[s.fixtures[3].id].pan?.ease).toBe('smooth');
    }
    const line = 'fixture 1-6 pan fan left 45';
    expect(draftTiming('Fan pan left to right across selected fixtures by 45%', '1-6')).toBe(line);
    expect(draftTiming(line)).toBe(line);
    expect(draftTiming('On fixtures 1-6, fan color center out by 20 percent, smooth')).toBe(
      'fixture 1-6 color fan center 20 smooth',
    );
    expect(editTiming(s, [1], line + ' hold')).toEqual(
      fanTime(s, [1], [0, 1, 2, 3, 4, 5], 'pan', 'left', 0.45, 'hold'),
    );
    for (const bad of [
      'fixture 2 pan fan left 40',
      'fixture 1-6 pan fan left 101',
      'fixture 1-6 pan fan left 50 bad',
      'fixture 1-6 pan fan left -1',
      'fixture 1-6 pan fan together 50',
    ])
      expect(() => editTiming(s, [1], bad)).toThrow();
  });

  it('scores the selected attribute against the same musical events and banks as the manual action', () => {
    const s = example();
    const indices = s.cues.map((_, i) => i);
    const fixtures = [0, 1, 2, 3, 7];
    for (const lane of detailLanes) {
      const line = 'fixture 1-4,8 ' + lane + ' score';
      expect(draftTiming('Score ' + lane + ' on selected fixtures', '1-4,8')).toBe(line);
      expect(editTiming(s, indices, line)).toEqual(scoreIndividual(s, indices, fixtures, lane));
    }
    expect(editTiming(s, indices, 'fixture 1-4,8 pan score\nfade 8 seconds')).toEqual(
      scoreIndividual(editTiming(s, indices, 'fade 8 seconds'), indices, fixtures, 'pan'),
    );
    expect(() => editTiming(s, indices, 'fixture 1 all score')).toThrow();
  });

  it('inherits the updated family easing within the same draft, including a release', () => {
    const s = example();
    const id = s.fixtures[0].id;
    const changed = editTiming(s, [1], 'fixture 1 position 0 70 out\nfixture 1 pan fan left 0');
    expect(changed.cues[1].transition?.individual?.[id].pan).toEqual({ start: 0, end: 1, ease: 'out' });
    const released = editTiming(changed, [1], 'fixture 1 position clear\nfixture 1 tilt fan left 0');
    expect(released.cues[1].transition?.individual?.[id].tilt).toEqual({ start: 0, end: 1, ease: 'linear' });
  });
  it('stops a large expansion before an oversized project can be committed', () => {
    const show = example();
    show.fixtures.forEach((f, i) => (f.id = '🎭'.repeat(50) + i));
    show.cues = Array.from({ length: 512 }, (_, i) => ({ ...show.cues[0], id: 'cue-' + i }));
    expect(() =>
      editTiming(
        show,
        show.cues.map((_, i) => i),
        'fixture 1-400 color 0 80 smooth',
      ),
    ).toThrow(/16 MiB/);
    expect(show.cues.every((c) => !c.transition)).toBe(true);
  });

  it.each([
    ['On fixtures 1-4, pan from 0 to 50%', 'fixture 1-4 pan 0 50 smooth'],
    ['Snap iris on fixture 1 at 70%', 'fixture 1 iris 70 70 hold'],
    [
      'On fixtures 1-3, 8, tilt from 0.2 seconds to 1.5 seconds linear',
      'fixture 1-3,8 tilt 0.2s 1.5s linear',
    ],
    ['On selected fixtures, set framing from 0 to 2 beats', 'fixture 4,6-8 framing 0b 2b smooth'],
    ['Delay color on fixture 4 until 25%', 'fixture 4 color 25 100 smooth'],
    ['Clear gobo timing on fixtures 1-3', 'fixture 1-3 gobo clear'],
    ['Fixture 3 all clear', 'fixture 3 all clear'],
    ['Fixture 4 iris 10 50 smooth', 'fixture 4 iris 10 50 smooth'],
  ])('understands %s', (text, expected) => {
    expect(draftTiming(text, '4,6-8')).toBe(expected);
    expect(() => editTiming(example(), [1], expected)).not.toThrow();
  });
  it('rejects ambiguous instructions instead of changing the whole cue', () => {
    for (const text of [
      'Snap iris on selected fixtures at 30%',
      'On fixture 1, truss from 30 to 60%',
      'Set pan from 10 to 40%',
      'On fixtures 1-3, set tilt from 10% to 2s',
      'On fixtures 3, snap iris at 110%',
      'Clear iris timing on fixture 0',
    ]) {
      expect(() => draftTiming(text), text).toThrow();
    }
  });
});
