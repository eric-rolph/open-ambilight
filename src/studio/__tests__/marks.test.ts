import { describe, it, expect } from 'vitest';
import { balanceDemo } from '../balanceTools';
import { packageDemo } from '../patchDesk';
import { createStackDemo } from '../stackRecipes';
import { validateShow } from '../model';
import { markStudy } from '../markStudy';
import { assessMarks, autoMarks, planMarks, validateMarks, markLanes, type Mark } from '../marks';

const mark: Mark = { mode: 'early', delay: 0.125, duration: 2, settle: 0.25, lanes: ['pan', 'tilt'] };
function study() {
  const s = markStudy(createStackDemo());
  const i = s.fixtures.findIndex((f) => f.group === 'truss');
  const id = s.fixtures[i].id;
  const rehearsed = (m: Mark = mark) => assessMarks(s, 3, [i], m)[0];
  return { s, i, id, rehearsed };
}
describe('Move in black', () => {
  it('keeps timing references by cue identity through edits and reports a missing source', () => {
    const { s, rehearsed } = study();
    const from = { ...mark, mode: 'defined' as const, from: s.cues[2].id };
    expect(rehearsed(from)).toMatchObject({
      dark: 1,
      source: 2,
      status: 'ready',
      start: s.cues[2].time + mark.delay,
    });
    expect(rehearsed({ ...from, from: s.cues[0].id }).status).toBe('blocked');
    s.cues[2].id = 'replacement';
    expect(rehearsed(from)).toMatchObject({ source: -1, status: 'blocked', reason: 'Source cue missing' });
    expect(() => validateShow(s)).not.toThrow();
  });
  it('checks group waves, individual releases and independent part clocks in seconds', () => {
    const { s, id, i, rehearsed } = study();
    const q = s.cues[1];
    q.fade = 2;
    q.transition = {
      order: 'forward',
      stagger: 0.6,
      groups: { truss: { start: 0.1, end: 0.8 } },
      down: { start: 0, end: 0.5, ease: 'linear' },
    };
    expect(rehearsed().blackAt).toBeCloseTo(
      q.time + 2 * (0.1 + 0.7 * ((0.6 * i) / (s.fixtures.length - 1) + 0.4 * 0.5)),
    );
    q.transition.individual = { [id]: { down: { start: 0.2, end: 0.6, ease: 'smooth' } } };
    expect(rehearsed().blackAt).toBeCloseTo(q.time + 1.2);
    q.transition.parts = [
      {
        name: 'Hand-off',
        number: 1,
        lanes: ['down'],
        fixtures: [id],
        duration: 4,
        delay: 0.3,
        ease: 'linear',
      },
    ];
    expect(rehearsed().blackAt).toBeCloseTo(q.time + 2.7);
    expect(rehearsed({ ...mark, mode: 'late' })).toMatchObject({
      source: 2,
      margin: 0,
      ready: s.cues[3].time,
    });
    expect(rehearsed({ ...mark, duration: 12 })).toMatchObject({ status: 'short' });
  });
  it('never uses live muting or a momentary blackout to authorize a move', () => {
    const { s, id, rehearsed } = study();
    const q = s.cues[2];
    const layer = {
      ...s.cues[0].layers[0],
      mask: [id],
      target: 'wings' as const,
      amount: 1,
      level: 1,
      enabled: true,
    };
    q.balance = undefined;
    q.layers = [layer];
    s.master = 0;
    s.levels.truss = 0;
    expect(rehearsed().status).toBe('blocked');
    layer.mask = [];
    expect(rehearsed().status).toBe('ready');
    layer.mask = [id];
    layer.blend = 'multiply';
    expect(rehearsed().status).toBe('ready');
    layer.blend = 'add';
    q.balance = { heads: { gain: 0, saturation: 1, hue: 0 } };
    expect(rehearsed().status).toBe('ready');
    s.cues[3].layers = [];
    expect(rehearsed().reason).toMatch(/destination/);
  });
  it('only fills available space and preserves hand-programmed levels and marks', () => {
    const { s, id, i } = study();
    const other = s.fixtures.findIndex((f, j) => f.group === 'truss' && j !== i);
    delete s.cues[3].marks![id];
    const next = autoMarks(s, [0, 3], [i, other]);
    expect(next.cues[0]).toBe(s.cues[0]);
    expect(next.cues[3].layers).toBe(s.cues[3].layers);
    expect(next.cues[3].marks![id].duration).toBeCloseTo(240 / s.bpm);
    expect(s.cues[3].marks![id]).toBeUndefined();
    expect(next.cues[3].marks![s.fixtures[other].id]).toBe(s.cues[3].marks![s.fixtures[other].id]);
    expect(() => autoMarks(next, [3], [i])).toThrow();
    expect(() => autoMarks(createStackDemo('strip120'), [3], [0])).toThrow();
  });
  it('reserves enough time for every bank at festival and local scale', () => {
    for (const base of [packageDemo(balanceDemo().show), createStackDemo()]) {
      const s = markStudy(base);
      const plans = planMarks(s);
      expect(plans.length).toBe(
        base.fixtures.filter((f) => f.group === 'truss' && f.kind === 'moving_head').length,
      );
      expect(new Set(plans.map((p) => p.mark.mode)).size).toBe(3);
      expect(
        plans.every((p) => p.status === 'ready' && p.start >= p.blackAt && p.ready <= s.cues[3].time),
      ).toBe(true);
      expect(base.cues.some((q) => q.marks)).toBe(false);
    }
  });
  it('rejects malformed data without invoking accessors', () => {
    let invoked = false;
    const bad = {
      ...mark,
      get mode() {
        invoked = true;
        return 'early';
      },
    };
    const lanes = [...markLanes];
    Object.defineProperty(lanes, '0', {
      get() {
        invoked = true;
        return 'pan';
      },
    });
    for (const m of [
      bad,
      { ...mark, lanes },
      { ...mark, lanes: ['zoom', 'zoom'] },
      { ...mark, lanes: new Array(2) },
      { ...mark, from: 'stale' },
      { ...mark, duration: Infinity },
      { ...mark, settle: -1 },
      { ...mark, mode: 'defined', from: '  ' },
      { ...mark, delay: 121 },
      { ...mark, lanes: ['color'] },
    ]) {
      expect(() => validateMarks({ one: m })).toThrow();
    }
    expect(invoked).toBe(false);
    expect(() => validateMarks({ ['__proto__']: mark })).toThrow();
    expect(() => validateMarks({ one: mark }, new Set(['two']))).toThrow();
    expect(() => validateMarks({ one: { ...mark, lanes: [...markLanes] } })).not.toThrow();
  });
});
