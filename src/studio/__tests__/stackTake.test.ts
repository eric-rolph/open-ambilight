import { describe, expect, it } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { makeFx } from '../fx';
import { linkLayer, makeEntry } from '../library';
import { validateShow } from '../model';
import { createShow } from '../presets';
import { StackTake, type StackAction } from '../stackTake';

function song() {
  const s = createShow('strip120');
  s.cues[1].trigger = { kind: 'hit', signal: 'kick', value: 55 };
  s.cues[2].trigger = { kind: 'beats', value: 8 };
  s.cues[1].notes = 'Singer up';
  const group = makeEntry(s, 'group', 'Strip', s.cues[1].layers[0]);
  linkLayer(s.cues[1].layers[0], group);
  s.library = [group];
  s.effects = [makeFx('snow', 28, s.duration, s.bpm)];
  const x = makeExecutor(1, [s.cues[0], s.cues[1]]);
  x.steps[1] = s.cues[1];
  s.executors = [x];
  s.take = [{ at: 15, executor: x.id, action: 'go' }];
  return s;
}

describe('Rehearsal call log', () => {
  it('exports every source and signed offset with safe cue and show metadata', () => {
    const s = song();
    s.name = '=SUM(3,1)';
    s.cues[1].name = '  ＠Singer, "start"';
    s.cues[1].notes = '\t+Danger\nNote 2';
    s.cues[1].id = '-8+5';
    const take = new StackTake(s);
    take.record(0, 1, 'go');
    take.record(1, 14.3, 'auto');
    take.record(2, 30.255, 'midi');
    take.record(1, 30.516, 'back');
    expect(take.rows[1]).toEqual({ index: 1, at: 14.3, action: 'auto', planned: 15, name: s.cues[1].name });
    const csv = take.csv();
    expect(csv).toMatch(/^\uFEFFShow,Call,Cue,Look,Source,Planned \(s\),Called \(s\),Offset \(s\)/);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(6);
    expect(csv).toContain(
      '"\'=SUM(3,1)",2,2,"\'  ＠Singer, ""start""","auto",15,14.3,-0.7,2,"Kick 55%",128,120',
    );
    expect(csv).toContain('"\'\t+Danger\nNote 2","\'-8+5"');
    expect(csv).toContain('"go",0,1,1,');
    expect(csv).toContain('"midi",30,30.255,0.255,');
    expect(csv).toContain('"back",15,30.516,15.516,');
    expect(() => take.preview()).toThrow(/back/);
    expect(take.csv()).toBe(csv);
  });

  it('caps the immutable log at 4096 without throwing or replacing earlier calls', () => {
    const take = new StackTake(song());
    expect(take.full).toBe(false);
    take.record(0, 0, 'go');
    const initial = take.rows;
    for (let i = 1; i < 4096; i++) take.record(2, i / 100, 'auto');
    expect(take.record(3, 42, 'midi')).toBe(false);
    expect(take.full).toBe(true);
    expect(take.rows).toHaveLength(4096);
    expect(take.rows.at(-1)?.at).toBe(40.95);
    expect(take.rows[0]).toEqual(initial[0]);
    expect(Object.isFrozen(take.rows)).toBe(true);
    expect(Object.isFrozen(take.rows[0])).toBe(true);
    expect(take.csv().split('\r\n')).toHaveLength(4098);
  });

  it('keeps malformed calls off the recall path and refuses to apply an incomplete log', () => {
    const take = new StackTake(song());
    expect(take.record(1, 14, 'go')).toBe(true);
    for (const i of [-1, 7, 1.2, Infinity, NaN]) expect(take.record(i, 25, 'auto')).toBe(false);
    for (const at of [Infinity, -Infinity, NaN]) expect(take.record(2, at, 'go')).toBe(false);
    expect(take.record(2, 22, 'invalid' as StackAction)).toBe(false);
    expect(take.record(2, 24, 'go')).toBe(true);
    expect(take.rows).toHaveLength(2);
    expect(() => take.preview()).toThrow(/record a new take/i);
  });
});

describe('Rehearsal timing preview', () => {
  it('moves only called cues and keeps cue 1 fixed, including when adjacent cues shift across an old start', () => {
    const s = song();
    const take = new StackTake(s);
    take.record(0, 1.125, 'go');
    take.record(1, 31.012345, 'auto');
    take.record(2, 34.5, 'midi');
    take.record(4, 75, 'go');
    take.record(6, 113, 'go');
    const before = structuredClone(s);
    const result = take.preview();
    expect(result.changed).toBe(3);
    expect(s).toStrictEqual(before);
    const expected = structuredClone(s);
    expected.cues[1] = { ...expected.cues[1], time: 31.012345 };
    expected.cues[2].time = 34.5;
    expected.cues[6].time = 113;
    expect(result.show).toStrictEqual(expected);
    expect(result.show.executors![0].steps[1].time).toBe(15);
    expect(validateShow(result.show)).toBe(result.show);
    result.show.cues[1].layers[0].colors[1] = '#000000';
    result.show.take![0].at = 99;
    expect(s).toStrictEqual(before);
    expect(take.preview().show).toStrictEqual(expected);
  });

  it('supports partial passes and keeps current faders while the CSV reports the original plan', () => {
    const s = song();
    const take = new StackTake(s);
    s.name = 'New name';
    s.master = 0.23;
    s.levels.center = 0.29;
    s.cues[2].name = 'Different title';
    take.record(2, 38, 'midi');
    const result = take.preview();
    expect(result.changed).toBe(1);
    expect(result.show.master).toBe(0.23);
    expect(result.show.levels.center).toBe(0.29);
    expect(result.show.cues[2].name).toBe('Different title');
    expect(result.show.cues[2].time).toBe(38);
    expect(take.csv()).not.toContain('Different title');
    expect(take.rows[0].name).toBe('Build');
  });

  it('rejects an empty take, fixed first cue only, unchanged calls and playhead conversion noise', () => {
    const take = new StackTake(song());
    expect(() => take.preview()).toThrow(/Record/);
    take.record(0, 2, 'go');
    expect(() => take.preview()).toThrow(/No timing changes/);
    take.record(1, 15, 'go');
    take.record(2, 30 + 1e-10, 'auto');
    expect(() => take.preview()).toThrow(/No timing changes/);
  });

  it.each([
    [1, 24, 1, 25],
    [3, 18, 2, 20],
    [1, 14, 2, 14],
    [1, 14, 2, 13],
    [0, 14, 1, 13],
  ])('keeps disordered calls %i at %f and %i at %f for export only', (a, t, b, u) => {
    const take = new StackTake(song());
    take.record(a, t, 'go');
    take.record(b, u, 'go');
    expect(() => take.preview()).toThrow(/Call 2/);
    expect(take.rows).toHaveLength(2);
  });

  it('rejects Back even as a single call', () => {
    const take = new StackTake(song());
    take.record(1, 16, 'back');
    expect(() => take.preview()).toThrow(/back/);
  });

  it.each([-2, 0, 120, 120.1])('logs but cannot apply an off-track call at %f seconds', (at) => {
    const take = new StackTake(song());
    take.record(1, at, 'auto');
    expect(take.rows[0].at).toBe(at);
    expect(() => take.preview()).toThrow(/outside/);
  });

  it.each([14, 15, 45, 46])(
    'prevents a skipped neighbor being crossed or overwritten at %f seconds',
    (at) => {
      const take = new StackTake(song());
      take.record(2, at, 'midi');
      expect(() => take.preview()).toThrow(/collide or cross/);
    },
  );

  it.each(['id', 'timing', 'length', 'count'])('rejects stale cue mappings after changes to %s', (change) => {
    const s = song();
    const take = new StackTake(s);
    take.record(1, 14, 'go');
    if (change === 'id') s.cues[0].id = 'new-id';
    if (change === 'timing') s.cues[0].time = 2;
    if (change === 'length') s.duration = 130;
    if (change === 'count') s.cues.pop();
    expect(() => take.preview()).toThrow(/changed/);
    expect(take.rows[0].planned).toBe(15);
  });
});
