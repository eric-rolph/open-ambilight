import { expect, it } from 'vitest';
import { buildPatch, autoPatch } from '../patch';
import { makeLayer } from '../presets';
import { defaultFaults, exampleInput, runLab, labCoverage } from '../rigLab';

it('reconciles fine iris, held settings and shutter gates with the touring patch audit', () => {
  const banks = labCoverage(buildPatch(exampleInput('extended').plan.show.fixtures));
  expect(banks.reduce((s, b) => s + b.mapped, 0)).toBe(37176);
  expect(banks.reduce((s, b) => s + b.units * b.unmapped, 0)).toBe(2280);
  expect(banks.reduce((s, b) => s + b.units * b.held, 0)).toBe(744);
  expect(banks.reduce((s, b) => s + b.units * b.fixed, 0)).toBe(240);
});
import { compareLab, readBaseline } from '../labCompare';
import { qualificationSheet } from '../qualification';

it('uses independent markers and flags missing or late musical responses on user shows', () => {
  const { input } = setup();
  const markers = [
    { time: 1, scene: 'drop', reason: 'Beat returns' },
    { time: 1.6, scene: 'accent', reason: 'Final hit' },
  ];
  const r = runLab({ input, faults: [], markers });
  expect(r.music.map((m) => m.issue)).toEqual(['Weak intensity lift', 'No cue within 50 ms']);
  expect(r.music[1].slipMs).toBe(-600);
  expect(() => runLab({ input, faults: [], markers: markers.reverse() })).toThrow(/ascending/);
  expect(() => runLab({ input, faults: [], markers: [] })).toThrow(/musical markers/);
});

function setup() {
  const input = exampleInput('strip120');
  const s = input.plan.show;
  s.duration = 2;
  s.fixtures = autoPatch(s.fixtures, 1, 477);
  s.cues = s.cues.slice(0, 2);
  s.cues.forEach((q, i) => {
    q.time = i;
    q.fade = 0;
    const color = i ? '#00ff00' : '#ff0000';
    q.layers = [
      makeLayer({ effect: 'solid', target: 'all', colors: [color, color, color], level: 1, signal: 'off' }),
    ];
  });
  const f = { ...defaultFaults(s, buildPatch(s.fixtures))[0], start: 40, duration: 8, delay: 3 };
  return { input, s, f };
}
it('separates channel damage, network failures and a power loss from the healthy split strip', () => {
  const { s, input, f } = setup();
  const before = structuredClone(s);
  const clean = runLab({ input, faults: [] });
  const run = runLab({
    input,
    faults: [
      f,
      { ...f, kind: 'delay' },
      { ...f, kind: 'lost', universe: 2 },
      { ...f, kind: 'offline' },
      { ...f, kind: 'channel', channel: 478, value: 0 },
    ],
  });
  expect(s).toEqual(before);
  expect(run.flags).toEqual([]);
  expect(run.failures.map((x) => x.failureFrames)).toEqual([8, 3, 8, 8, 8]);
  expect(run.failures[2].worstLevel).toBeCloseTo(run.failures[3].worstLevel * 0.9);
  expect(run.failures[4]).toMatchObject({
    affected: 1,
    exposed: 1,
    firstMs: 1000,
    rejoinedMs: 1200,
    changedSlots: 8,
  });
  expect(run.cues[1]).toMatchObject({ firstMs: 1000, frames: 40, lateMs: 0 });
  expect(compareLab(run, clean)).toMatchObject({ changed: [], incompatible: [] });
  expect(run.trace.filter((t) => t.disturbance > 0)).toHaveLength(8);
  expect(run.music).toEqual([]);
  expect(run.changes.map((c) => c.changing)).toEqual([24, 216]);
});
it('reports unchanged failures separately and detects a changed cue, patch or signal', () => {
  const { s, input, f } = setup();
  const first = runLab({ input, faults: [{ ...f, start: 2 }] });
  expect(first.failures[0].affected).toBe(0);
  expect(first.review.join(' ')).toMatch(/no decoded change/);
  s.cues[1].layers[0].colors = ['#0000ff', '#0000ff', '#0000ff'];
  expect(compareLab(runLab({ input, faults: [] }), first).changed).toEqual([2]);
  s.fixtures = autoPatch(s.fixtures, 2, 477);
  input.plan.audio = 'clock';
  expect(compareLab(runLab({ input, faults: [] }), first)).toMatchObject({
    changed: [1, 2],
    incompatible: ['signal'],
  });
  expect(() => readBaseline({ ...first, cues: [{ hash: 'no' }] })).toThrow(/report/);
});
it('declines invalid injection ranges and targets', () => {
  const { input, f } = setup();
  for (const test of [
    { ...f, start: 0 },
    { ...f, start: 72 },
    { ...f, duration: 0 },
    { ...f, kind: 'channel' as const, channel: 1 },
    { ...f, kind: 'stuck' as const },
    { ...f, universe: 3 },
    { ...f, delay: 0 },
  ]) {
    expect(() => runLab({ input, faults: [test] })).toThrow();
  }
});
it('does not claim a stationary head was exercised', () => {
  const input = exampleInput('theatre');
  const s = input.plan.show;
  s.duration = 2;
  s.cues = s.cues.slice(0, 1);
  const run = runLab({ input, faults: defaultFaults(s, buildPatch(s.fixtures)) });
  expect(run.failures.at(-1)).toMatchObject({ triggered: false, affected: 0, rejoinedMs: null });
  expect(run.review.join(' ')).toContain('No motor travel');
  expect(run.flags).toEqual([]);
});
it('measures missing output on the beat independently of the clean cue', () => {
  const { input, f } = setup();
  const r = runLab({
    input,
    faults: [{ ...f, kind: 'offline' }],
    markers: [{ time: 1, scene: 'accent', reason: 'beat' }],
  });
  const hit = r.failures[0].impacts[0];
  expect(hit).toMatchObject({ cue: 2, frames: 8, scene: 'accent', healthy: r.music[0].difference });
  expect(hit.received).toBeCloseTo(-r.music[0].prior);
});
it('binds physical evidence to the fitted fixture settings', () => {
  const s = exampleInput('theatre').plan.show;
  const original = qualificationSheet(s);
  s.fixtures[0].accessory = { name: 'Filter', transmission: 0.65 };
  expect(qualificationSheet(s)).not.toBe(original);
  const sheet = qualificationSheet(s);
  s.fixtures[0].accessory.transmission = 0.61;
  expect(qualificationSheet(s)).not.toBe(sheet);
});
