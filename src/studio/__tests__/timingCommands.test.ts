import { describe, expect, it } from 'vitest';
import { applyCueCommand } from '../cueCommands';
import { createShow } from '../presets';
import { buildPlan, timingSummary } from '../showPlan';
import { applyStackDraft } from '../stackDraft';
import { attributed } from './attributed';
import { editTiming } from '../timingPlan';

const here = { cue: 2, layer: 0, fixture: -1 };

describe('Cue timing commands', () => {
  it('shares the timing parser, preserves other lanes and previews the incoming change', () => {
    const base = createShow();
    base.bpm = 120;
    const snapshot = structuredClone(base);
    const lines = [
      'cue 2 timing preset bloom',
      'cues 2-5 timing lane up 40 90 smooth',
      'cue current timing wave center 35',
      'cues all timing fade 4 beats',
      'CUE CURRENT TIMING GROUP WINGS 30.1234 100',
    ];
    const plan = buildPlan(base, here, lines.join('\n'));
    const stack = applyStackDraft(base, here.cue, lines.join('\n'));
    let expected = editTiming(base, [1], 'preset bloom');
    expected = editTiming(expected, [1, 2, 3, 4], 'lane up 40 90 smooth');
    expected = editTiming(expected, [2], 'wave center 35');
    expected = editTiming(
      expected,
      base.cues.map((_, i) => i),
      'fade 4 beats',
    );
    expected = editTiming(expected, [2], 'group wings 30.1234 100');
    expect(plan.show).toEqual(attributed(base, expected));
    expect(stack.show).toEqual(attributed(base, expected, 'operator'));
    expect(stack.index).toBe(1);
    expect(base).toEqual(snapshot);
    expect(plan.position.cue).toBe(2);
    expect(plan.steps.at(-1)?.previewTime).toBe(base.cues[2].time + 1);
    const change = plan.changes.find((c) => c.cue === 2)!;
    expect(change.previewTime).toBe(base.cues[2].time + 1);
    expect(change.fields).toEqual(
      expect.arrayContaining([
        { label: 'Timing · Wave', before: '—', after: 'Center out · 35% stagger' },
        { label: 'Timing · Fade up', before: '—', after: '40%–90% · smooth' },
        { label: 'Timing · Side towers', before: '—', after: '30.1234%–100%' },
      ]),
    );
    expect(plan.show.cues[1].transition!.up).not.toBe(plan.show.cues[2].transition!.up);
  });

  it('keeps names, section aliases, repeated sections and the original current cue distinct', () => {
    const show = createShow();
    show.cues.forEach((cue, i) => {
      cue.name = 'Cue ' + i;
      cue.notes = '';
    });
    show.cues[1].notes = show.cues[3].notes = 'Climax · release';
    show.cues[4].name = 'Side reveal';
    const result = buildPlan(
      show,
      here,
      [
        'cue finale timing wave reverse 53',
        'cues "Side reveal" timing lane beam 75 75 hold',
        'cue current timing group rim 20 100',
      ].join('\n'),
    );
    expect(result.changes.map((row) => row.cue)).toEqual([1, 2, 3, 4]);
    expect(result.show.cues[2].transition).toEqual({ groups: { rim: { start: 0.2, end: 1 } } });
    for (const i of [1, 3])
      expect(result.show.cues[i].transition).toEqual({ order: 'reverse', stagger: 0.53 });
    expect(result.show.cues[4].transition?.beam).toEqual({ start: 0.75, end: 0.75, ease: 'hold' });
    expect(result.show.cues[4].fade).toBe(show.cues[4].fade);
  });

  it('reports replacement, cuts and no-ops honestly, and clips preview to the next cue', () => {
    const base = createShow();
    base.cues[1].fade = 0;
    const edit = buildPlan(base, here, 'cue 2 timing lane color 40 90 out');
    expect(edit.steps[0].detail).toContain('1 cut');
    expect(edit.steps[0].previewTime).toBeUndefined();
    expect(edit.show.cues[1].fade).toBe(0);
    expect(timingSummary(edit.show.cues[1].transition).get('Color')).toBe('40%–90% · out');
    expect(() => buildPlan(edit.show, here, edit.steps[0].line)).toThrow(/unchanged/);
    const reset = buildPlan(edit.show, here, 'cue 2 timing preset classic');
    expect(reset.changes[0].fields).toEqual([
      { label: 'Timing · Color', before: '40%–90% · out', after: '—' },
    ]);
    expect(reset.show).toEqual(attributed(edit.show, base));
    const long = buildPlan(base, here, 'cue 2 timing fade 120 seconds');
    expect(long.steps[0].previewTime).toBeLessThan(base.cues[2].time);
  });

  it('rejects invalid timing, unsafe stack verbs and partial changes atomically', () => {
    const show = createShow();
    const snapshot = structuredClone(show);
    for (const line of [
      'cue 2 timing preset unknown',
      'cue 2 timing wave right 91',
      'cue 2 timing fade 121 seconds',
      'cue 2 timing group wings 80 40',
      'cue 2 timing lane up 0 50 jump',
      'cue 2 timing start',
      'cue 2 timing preset bloom; cue 3 remove',
      'cue 2 timing trigger go',
      'cue 2 timing',
      'cue 0 timing wave left 30',
      'cue "missing" timing preset drift',
    ]) {
      const batch = 'cue 3 timing preset drift\n' + line;
      expect(() => buildPlan(show, here, batch)).toThrow(/Step 2/);
      expect(() => applyStackDraft(show, here.cue, batch)).toThrow(/Step 2/);
      expect(() => applyCueCommand(show, line, here.cue, 0)).toThrow();
    }
    expect(show).toEqual(snapshot);
  });
});
