import { describe, expect, it } from 'vitest';
import { reconcileChoreography } from '../mvrCadChoreography';
import { cadTimeline } from '../cadTimeline';
import { createShow, fixture, makeLayer } from '../presets';
import { traceOutput } from '../outputTrace';
import { makeExecutor } from '../executorDesign';
import { productionNightfall } from '../nightfallRig';
import { recordingAnalysis } from '../nightfallRecording';
import { PlayerCore } from '../playerCore';

const music = { audio: 'clock', sensitivity: 1 } as const;
function plot() {
  const s = createShow('blank');
  s.master = s.levels.center = 1;
  s.duration = 4;
  s.fixtures = [
    fixture('strip', 'center', 0.5, 0.5, 0.5, { id: 'cell', ledCount: 2, dmxUniverse: 3, dmxChannel: 510 }),
  ];
  s.cues = ['#ffffff', '#0000ff'].map((color, i) => ({
    id: 'look' + i,
    name: 'Scene ' + i,
    notes: '',
    time: i * 2,
    fade: i,
    focus: {},
    callNumber: i ? 1.5 : 1,
    layers: [makeLayer({ effect: 'solid', signal: 'off', level: 1, colors: [color, color, color] })],
  }));
  return s;
}

describe('synchronized CAD rehearsal', () => {
  it('keeps both plots on the same 25 ms tick, shows fades and stops before the next cue', () => {
    const before = plot(),
      after = structuredClone(before);
    after.cues[1].layers[0].colors = ['#ff0000', '#ff0000', '#ff0000'];
    const rehearsal = cadTimeline(before, after, 1, music);
    expect(rehearsal.cue).toBe(1.5);
    expect(rehearsal.current.mix).toBe(0);
    expect(rehearsal.current.delta.changed).toBe(0);
    for (let i = 0; i < 20; i++) rehearsal.next();
    const half = rehearsal.current;
    expect(half.mix).toBe(0.5);
    expect(half.at).toBe(2.5);
    expect([...half.before.rgb.get('cell')!]).toEqual([128, 128, 255, 128, 128, 255]);
    expect([...half.after.rgb.get('cell')!]).toEqual([255, 128, 128, 255, 128, 128]);
    expect(half.delta).toMatchObject({
      changed: 4,
      compared: 6,
      peak: { universe: 3, channel: 510, from: 128, to: 255 },
    });
    const trace = traceOutput({ before, after, scope: 'frame', at: 2.5, ...music });
    expect(half.delta.peak).toEqual(trace.rows[0].peak);
    expect(half.delta.changed).toBe(trace.slots);
    for (let i = 0; i < 100; i++) rehearsal.next();
    expect(rehearsal.current.last).toBe(true);
    expect(rehearsal.current.at).toBeCloseTo(3.975);
    expect(rehearsal.next()).toBe(rehearsal.current);
  });
  it('lists the incoming fade even if the next cue targets only the unchanged head', () => {
    const a = plot();
    a.levels.truss = 1;
    a.fixtures = ['abc', 'xyz'].map((id, i) =>
      fixture('moving_head', 'truss', 0.5 + 0.3 * i, 0.15, 0.4, {
        id,
        dmxUniverse: 1,
        dmxChannel: 1 + i * 20,
      }),
    );
    a.cues[0].focus = { abc: { pan: 0, tilt: 0 } };
    a.cues.forEach((c, i) => (c.layers[0].mask = [a.fixtures[i].id]));
    a.cues.push({ ...structuredClone(a.cues[1]), id: 'final', time: 3, callNumber: 3 });
    const fixtures = structuredClone(a.fixtures);
    fixtures[0].x = 0.56;
    const revision = () =>
      reconcileChoreography(
        a,
        fixtures,
        [
          {
            row: 0,
            fixture: 'abc',
            field: 'xyz',
            before: '.5',
            after: '.56',
            selected: true,
            unresolved: false,
          },
        ],
        true,
      );
    const { next, impact } = revision();
    expect(impact.rows.map((r) => r.index)).toEqual([0, 1]);
    expect(impact.rows[1]).toMatchObject({ incomingFade: true, layers: 0 });
    const mid = cadTimeline(a, next, 1, music, 0.5).current;
    expect(mid.at).toBe(2.5);
    expect(mid.delta.changed).toBeGreaterThan(0);
    a.cues[1].fade = 0;
    expect(revision().impact.rows.map((r) => r.index)).toEqual([0]);
  });
  it('separates silently repatched channels from actual value changes', () => {
    const a = plot(),
      b = structuredClone(a);
    a.master = b.master = 0;
    b.fixtures[0].dmxUniverse = 7;
    expect(cadTimeline(a, b, 0, music).current.delta).toMatchObject({
      released: 6,
      assigned: 6,
      compared: 0,
      changed: 0,
    });
    b.fixtures[0].dmxUniverse = 3;
    b.fixtures[0].dmxChannel = 507;
    expect(cadTimeline(a, b, 0, music).current.delta).toMatchObject({
      released: 3,
      assigned: 3,
      compared: 3,
      reassigned: 3,
      changed: 0,
    });
  });
  it('keeps the motor view on the same tick as design aim even when a stored DMX preview is on', () => {
    const s = productionNightfall(false, 'redrocks');
    s.outputAimPreview = true;
    const compare = cadTimeline(s, s, 6, { audio: 'measured', sensitivity: 1 });
    const control = new PlayerCore(s, 'timeline', (t) => recordingAnalysis(t, 1));
    control.command('go', 0);
    control.command('seek', 0, s.cues[6].time);
    for (let i = 0; i < 5; ++i) {
      const f = i ? compare.next() : compare.current;
      control.tick(i * 25);
      expect(f.motorBefore.aim).toEqual(control.preview.aim);
      expect(f.motorAfter.aim).toEqual(f.motorBefore.aim);
      expect(f.motorBefore.rgb).toBe(f.before.rgb);
      expect(f.before.aim.get(s.fixtures[0].id)).not.toEqual(f.motorBefore.aim.get(s.fixtures[0].id));
      expect(f.delta.changed).toBe(0);
    }
    expect(s.outputAimPreview).toBe(true);
  }, 15000);
  it('uses recorded executor actions when locating inside a cue and rejects unmatched timelines', () => {
    const a = plot();
    const e = makeExecutor(2, [a.cues[1]]);
    a.executors = [e];
    a.take = [{ executor: e.id, at: 0.2, action: 'go' }];
    const b = structuredClone(a);
    b.executors![0].level = 0;
    expect(cadTimeline(a, b, 0, music).current.delta.changed).toBe(0);
    expect(cadTimeline(a, b, 0, music, 0.75).current.delta.changed).toBeGreaterThan(0);
    expect(() => cadTimeline(a, b, 0, { ...music, audio: 'recording' })).toThrow(/missing/);
    expect(() => cadTimeline(a, b, 0, music, NaN)).toThrow();
    b.cues[1].time = 1.9;
    expect(() => cadTimeline(a, b, 0, music)).toThrow(/matching/);
  });
  it('matches Nightfall analysis, physical slot changes and motor travel during a 400-fixture cue', () => {
    const a = productionNightfall(false, 'redrocks'),
      b = structuredClone(a);
    b.master = 0;
    const sound = { audio: 'measured', sensitivity: 0.93 } as const;
    const run = cadTimeline(a, b, 6, sound);
    const independent = new PlayerCore(a, 'timeline', (t) => recordingAnalysis(t, 0.93));
    independent.command('go', 0);
    independent.command('seek', 0, a.cues[6].time);
    for (let i = 0; i <= 6; i++) {
      const result = i ? run.next() : run.current;
      independent.tick(i * 25);
      expect(result.at).toBe(independent.status().time);
      expect(result.before.aim).toEqual(independent.preview.aim);
      expect(result.before.rgb).toEqual(independent.preview.rgb);
      expect(result.delta.compared).toBe(independent.patch.channels);
    }
    expect(run.current.delta.changed).toBeGreaterThan(0);
  }, 15000);
});
