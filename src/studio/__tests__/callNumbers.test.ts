import { describe, it, expect } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { StackTake } from '../stackTake';
import { exportBundle, parseBundle } from '../bundle';
import { exportCueCsv, parseRows } from '../exchange';
import { callIndex, callNumber, callLabel, reconcileCalls, setCallNumber } from '../callNumbers';
import { applyCueCommand } from '../cueCommands';
import { applyStackDraft } from '../stackDraft';
import { makeExecutor } from '../executorDesign';

describe('Cue call numbers', () => {
  it('keeps ordinal numbering on existing shows and switches to stable calls on request', () => {
    const show = createShow();
    applyCueCommand(show, 'insert cue at 5 First', 0, 0);
    expect(show.cues[1].callNumber).toBeUndefined();
    expect(callLabel(show.cues[1], 1)).toBe('02');
    setCallNumber(show.cues, 1, 1.5);
    const second = show.cues[2].id;
    applyCueCommand(show, 'insert cue at 3 Earlier', 0, 0);
    expect(show.cues.slice(0, 4).map(callNumber)).toEqual([1, 1.25, 1.5, 3]);
    expect(show.cues[3].id).toBe(second);
    applyCueCommand(show, 'cue @1.25 remove', 0, 0);
    expect(show.cues.slice(0, 3).map(callNumber)).toEqual([1, 1.5, 3]);
    applyCueCommand(show, 'cue 1.5 duplicate 8', 0, 0);
    expect(show.cues.slice(0, 4).map(callNumber)).toEqual([1, 1.5, 2.25, 3]);
    expect(makeExecutor(1, [show.cues[1], show.cues[1]]).steps.every((c) => c.callNumber === undefined)).toBe(
      true,
    );
    validateShow(show);
  });
  it('rejects duplicates, missing, invalid or excessively precise numbers', () => {
    const s = createShow();
    for (const n of [null, Infinity, NaN, 0, -1, 1.0001, 2, 100000, '2']) {
      s.cues[0].callNumber = n as number;
      expect(() => validateShow(s)).toThrow(/cue number/i);
    }
    delete s.cues[0].callNumber;
    expect(() => setCallNumber(s.cues, 0, 2)).toThrow(/already/);
    expect(() => callIndex(s.cues, 1.5)).toThrow(/not in/);
    expect(callIndex(s.cues, 1)).toBe(0);
    setCallNumber(s.cues, 0, 1.001);
    expect(callIndex(s.cues, 1.001)).toBe(0);
  });
  it('addresses calls in stack order and preserves original ordinal selectors', () => {
    const s = createShow();
    setCallNumber(s.cues, 1, 25);
    setCallNumber(s.cues, 2, 2);
    const draft = applyStackDraft(s, 0, 'cue @25-@2 fade 4\ncue 2 rename Two\ncue @2 rename Three');
    expect(draft.show.cues[1]).toMatchObject({ fade: 4, name: 'Two' });
    expect(draft.show.cues[2]).toMatchObject({ fade: 4, name: 'Three' });
    expect(() => applyStackDraft(s, 0, 'cue @2-@25 fade 2')).toThrow(/order/);
  });
  it('keeps a dense insert unique after reorder and exhausted decimal gaps', () => {
    const s = createShow();
    setCallNumber(s.cues, 1, 1.001);
    const before = s.cues.slice();
    applyCueCommand(s, 'insert cues every 1 second', 0, 0);
    validateShow(s);
    const reversed = reconcileCalls(s.cues, s.cues.slice().reverse());
    expect(reversed.map(callNumber)).toEqual(s.cues.map(callNumber).reverse());
    expect(s.cues.find((c) => c.id === before[1].id)?.callNumber).toBe(1.001);
  });
  it('saves call numbers in bundles, the cue sheet and the immutable rehearsal log', () => {
    const s = createShow();
    setCallNumber(s.cues, 1, 1.5);
    const bank = parseBundle(exportBundle(s, 'cues'));
    if (bank.kind !== 'cues') throw Error('Expected cues');
    expect(bank.cues[1].callNumber).toBe(1.5);
    expect(parseRows(exportCueCsv(s))[2][1]).toBe('1.5');
    const take = new StackTake(s);
    take.record(1, 14, 'go');
    setCallNumber(s.cues, 1, 1.75);
    expect(take.rows[0].callNumber).toBe(1.5);
    expect(parseRows(take.csv())[1][2]).toBe('1.5');
  });
});
