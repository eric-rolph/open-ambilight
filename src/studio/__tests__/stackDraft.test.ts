import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { applyStackDraft } from '../stackDraft';
import { attributed } from './attributed';

describe('Live stack draft', () => {
  it('preserves protected timing in a stack proposal and keeps later manual edits independent', () => {
    const base = createShow();
    base.cues[1].program = { fields: { notes: 'operator' } };
    const prior = structuredClone(base);
    expect(() => applyStackDraft(base, 1, 'cue 2 fade 0.37\ncue 2 note New text', 'assistant'))
      .toThrow(/Protected notes/);
    expect(base).toEqual(prior);
    const proposed = applyStackDraft(base, 1, 'cue 2 fade 0.37', 'assistant').show;
    const revised = applyStackDraft(proposed, 1, 'cue 2 note Manual change').show;
    expect(revised.cues[1].program?.fields).toEqual({ fade: 'assistant', notes: 'operator' });
    expect(() => applyStackDraft(revised, 1, 'cue 2 note New text', 'assistant')).toThrow(/Protected notes/);
  });
  it('edits only the four permitted fields, keeps current fixed and focuses the first match', () => {
    const s = createShow();
    s.bpm = 120;
    const base = structuredClone(s);
    const { show, index } = applyStackDraft(
      s,
      1,
      [
        'cue 4-5 trigger hit snare 68.5%',
        'cue current rename Front wash',
        'cue "Front wash" note Wait for GO',
        'Cues 1-3 fade 1 beat',
      ].join('\r\n'),
    );
    expect(index).toBe(3);
    expect(s).toEqual(base);
    const expected = structuredClone(base);
    for (const i of [3, 4]) expected.cues[i].trigger = { kind: 'hit', signal: 'snare', value: 68.5 };
    expected.cues[1].name = 'Front wash';
    expected.cues[1].notes = 'Wait for GO';
    for (const i of [0, 1, 2]) expected.cues[i].fade = 0.5;
    expect(show).toEqual(attributed(s, expected, 'operator'));
    expect(show.cues[3].trigger).not.toBe(show.cues[4].trigger);
    expect(show.cues[0].layers).not.toBe(s.cues[0].layers);
  });

  it('resolves repeated sections by name and accepts manual reset, even on an imported first cue', () => {
    const s = createShow();
    s.cues[0].trigger = { kind: 'beats', value: 1 };
    s.cues[1].name = s.cues[4].name = 'Drop';
    const { show, index } = applyStackDraft(s, 2, 'cue drop trigger beats 8\ncue 1 trigger go');
    expect(index).toBe(1);
    expect(show.cues[0]).not.toHaveProperty('trigger');
    for (const i of [1, 4]) expect(show.cues[i].trigger).toEqual({ kind: 'beats', value: 8 });
    const reset = applyStackDraft(show, 1, 'cue all trigger go');
    expect(reset.show.cues.every((c) => !Object.hasOwn(c, 'trigger'))).toBe(true);
    expect(s.cues[0].trigger?.value).toBe(1);
  });

  it('rejects incoming automatic conditions at cue 1, including indirect selections', () => {
    const s = createShow();
    s.cues[0].name = 'Intro';
    for (const selector of ['1', '1-2', 'current', 'all', 'intro', '"Intro"'])
      expect(() => applyStackDraft(s, 0, 'cue ' + selector + ' trigger follow 0')).toThrow(/manual GO/);
  });

  it('rejects structural changes, live actions, malformed values and hostile commands as one batch', () => {
    const s = createShow();
    const before = structuredClone(s);
    for (const line of [
      'master 45%',
      'song 1 cue 2 trigger go',
      'cue 2 layer 1 rename Name',
      'cue 2 layer 1 fade 1',
      'cue 2 shift 2',
      'cue 2 hold 3',
      'cue 2 move 20',
      'cue 2 remove',
      'cue 2 duplicate 20',
      'cue 2 focus all pan 0 tilt 0',
      'cue 2 add layer all Wash',
      'insert cue at 20 Fade',
      'cue 2 go',
      'cue 2 trigger go now',
      'cue 2 trigger time 7201',
      'cue 2 trigger hit kick 0%',
      'cue 2 fade 121',
      'cue 2 rename Hello; cue 3 remove',
      'cue "Missing" note Hello',
      'cue 3-2 trigger follow 1',
      'cue 0 fade 2',
      'cue 2 note "text" layer 1 remove',
    ]) {
      expect(() => applyStackDraft(s, 1, 'cue 2 trigger time 2.5\n' + line), line).toThrow(/Step 2/);
      expect(s).toEqual(before);
    }
  });

  it('shares planner limits and rejects a stale current cue', () => {
    const s = createShow();
    for (const text of [
      '',
      'cue 2 note ' + 'a'.repeat(240),
      'cue 2 fade 1\n'.repeat(25),
      'cue 2 note a\u2028GO',
    ])
      expect(() => applyStackDraft(s, 0, text)).toThrow();
    for (const index of [-1, 0.1, s.cues.length])
      expect(() => applyStackDraft(s, index, 'cue current fade 0.5')).toThrow();
  });
});
