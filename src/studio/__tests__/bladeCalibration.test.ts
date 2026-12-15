import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { activeBlades, bladeIssue, projectedBlades, type BladeFit } from '../bladeCalibration';
import { exportBundle, importBundle, parseBundle } from '../bundle';
import { paintConsole } from '../consoleInput';
import { ShowEngine } from '../engine';
import { exportCsv, importCsv } from '../exchange';
import { framePlanes, framePreset } from '../framing';
import { validateRig, validateShow } from '../model';
import { exportMvr, importMvr } from '../mvr';
import { fixtureGate, traceBeam, writeFramePlanes } from '../optics';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';

const modes = ['rivale-42', 'rivale-65', 'lucius-43', 'lucius-68', 'vl3600-49', 'vl3600-54'];
function reference(catalog = modes[0]): BladeFit {
  return {
    catalog,
    source: 'Synthetic test',
    diameter: 1000,
    zero: 0,
    negative: -90,
    positive: 90,
    blades: [0, 1, 2, 3].map((edge) => ({ edge, swap: false, a: { full: 1000 }, b: { full: 1000 } })),
  };
}
function rig(catalog = modes[0]) {
  const s = createShow('blank');
  const p = touringModes().find((mode) => mode.catalog === catalog)!;
  s.fixtures = [applyPersonality({ ...fixture('moving_head', 'truss'), id: 'unit' }, p, true)];
  s.fixtures[0].bladeFit = reference(catalog);
  s.cues = [0, 2].map((time, i) => ({ ...s.cues[0], id: 'cue' + i, time, fade: 0 }));
  s.equipmentPreview = true;
  return validateShow(s);
}

describe('Native motor projection', () => {
  it('fits both end stations, asymmetric mid travel, reversed ends, edge assignment and signed stop angles', () => {
    const fit = reference();
    fit.blades[0] = { edge: 1, swap: false, a: { full: 920, half: 330 }, b: { full: 810, half: 510 } };
    fit.blades[1].edge = 0;
    const pose = { blade1a: 0.25, blade1b: 0.75, moduleturn: 0 };
    const plane = () => framePlanes(projectedBlades(fit, pose))[1];
    const x = (y: number) => (plane().limit - y * plane().y) / plane().x;
    expect(x(-1)).toBeCloseTo(1 - 2 * 0.165, 10);
    expect(x(1)).toBeCloseTo(1 - 2 * 0.66, 10);
    fit.blades[0].swap = true;
    expect(x(1)).toBeCloseTo(1 - 2 * 0.165, 10);
    expect(x(-1)).toBeCloseTo(1 - 2 * 0.66, 10);
    fit.zero = -16;
    fit.negative = 73;
    fit.positive = -83;
    expect(projectedBlades(fit, { moduleturn: -0.5 }).rotation).toBe(20.5);
    expect(projectedBlades(fit, { moduleturn: 1 }).rotation).toBe(-99);
  });

  it('preserves generic cuts until calibrated native travel owns the image and does not reuse stale planes', () => {
    const s = rig();
    const f = s.fixtures[0];
    const native = { blade1a: 0.5, blade1b: 0.5, moduleturn: 0 };
    const framing = framePreset('open');
    framing.cuts[0] = 1;
    expect(fixtureGate(f, { framing })?.area).toBe(0);
    expect(fixtureGate(f, { framing, native: { blade1a: 0 } })).toBeUndefined();
    const top = fixtureGate(f, { framing, native })!;
    expect(top.area).toBeCloseTo(0.5, 8);
    expect(top.polygon.every((p) => p.y > -1e-6)).toBe(true);
    expect(fixtureGate(f, { native })).toBe(top);
    native.moduleturn = 1;
    const right = fixtureGate(f, { native })!;
    expect(right.polygon.every((p) => p.x < 1e-6)).toBe(true);
    f.bladeFit!.blades[0].a.full = 500;
    expect(fixtureGate(f, { native })!.area).toBeGreaterThan(right.area);
    native.blade1a = 1;
    expect(fixtureGate(f, { native: { ...native, blade3a: 0.5, blade3b: 0.5 } })?.area).toBe(0);
    f.bladeFit!.catalog = 'rivale-65';
    expect(activeBlades(f)).toBeUndefined();
    expect(fixtureGate(f, { framing, native })?.area).toBe(0);
    delete f.bladeFit;
    expect(fixtureGate(f, { native })).toBeUndefined();
  });

  it.each(modes)(
    '%s tracks cuts through the engine, Canvas, shader planes and feedback without changing DMX',
    (catalog) => {
      const s = buildPlan(
        rig(catalog),
        { cue: 0, layer: 0, fixture: 0 },
        [
          'cue 1 fixture 1 blade1a 50% track',
          'cue 1 fixture 1 blade1b 50% track',
          'cue 1 fixture 1 moduleturn 100% track',
          'cue 2 fixture 1 blade3a 85% track',
          'cue 2 fixture 1 blade3b 85% track',
        ].join('\n'),
      ).show;
      const engine = new ShowEngine();
      const f = s.fixtures[0];
      engine.prepare(s.fixtures);
      const play = (i: number) =>
        engine.render({
          show: s,
          cue: s.cues[i],
          time: s.cues[i].time,
          mix: 1,
          audio,
          blackout: false,
        });
      const frame = play(0);
      const aim = frame.aim.get(f.id)!;
      const trace = traceBeam(f, s.venue, aim);
      expect(trace.gate?.area).toBeCloseTo(0.5, 8);
      const data = new Float32Array(16);
      writeFramePlanes(data, 0, trace.gate!, trace.right, trace.up);
      expect(data[0]).toBeCloseTo(trace.right.x);
      expect(data[1]).toBeCloseTo(trace.right.y);
      expect(data[2]).toBeCloseTo(trace.right.depth);
      expect(data[3]).toBe(0);
      const patch = buildPatch(s.fixtures);
      const bytes = encodeDmx(patch, frame.rgb, false, engine.outputAim);
      const naked = { ...f };
      delete naked.bladeFit;
      expect(encodeDmx(buildPatch([naked]), frame.rgb, false, engine.outputAim)).toEqual(bytes);
      expect(aim.framing).toBeUndefined();
      expect(engine.outputAim.get(f.id)!.framing).toBeUndefined();
      const record = { slots: bytes.slice(10, 522), expires: 10 };
      const rx = { protocol: 'sACN' as const, start: 1, records: new Map([[1, record]]) };
      const consoleFrame = paintConsole({ rgb: new Map(), aim: new Map() }, rx, 0, patch, s);
      expect(fixtureGate(f, consoleFrame.aim.get(f.id)!)?.area).toBeCloseTo(0.5, 2);
      paintConsole(consoleFrame, rx, 11, patch, s);
      expect(fixtureGate(f, consoleFrame.aim.get(f.id)!)).toBeUndefined();
      expect(fixtureGate(f, play(1).aim.get(f.id)!)?.area).toBe(0);
    },
  );

  it('round trips the measured source and optional readings through every Studio rig carrier', () => {
    const s = rig();
    const fit = s.fixtures[0].bladeFit!;
    fit.source = 'Rehearsal A, 18°';
    fit.blades[2].b.half = 412;
    expect(importCsv(exportCsv(s.fixtures))[0].bladeFit).toEqual(fit);
    expect(importMvr(exportMvr(s.fixtures, s.venue), s.venue).fixtures[0].bladeFit).toEqual(fit);
    expect(validateShow(JSON.parse(JSON.stringify(s))).fixtures[0].bladeFit).toEqual(fit);
    const packet = parseBundle(exportBundle(s, 'rig'));
    expect(importBundle(createShow('blank'), packet).fixtures[0].bladeFit).toEqual(fit);
  });

  it('rejects malformed, oversize, duplicate, inverted or nonfinite measurements before use', () => {
    const f = rig().fixtures[0];
    const bad: ((v: BladeFit) => void)[] = [
      (v) => v.blades.pop(),
      (v) => (v.blades[1].edge = 0),
      (v) => (v.blades[1].edge = 1.6),
      (v) => (v.diameter = 0),
      (v) => (v.source = ' '),
      (v) => (v.negative = 90),
      (v) => (v.positive = 0),
      (v) => (v.zero = Infinity),
      (v) => (v.blades[0].b.half = 1010),
      (v) => (v.blades[2].b.full = 0),
      (v) => (v.blades[3].a.full = 2001),
      (v) => (v.blades[2].a.half = NaN),
      (v) => Object.assign(v.blades[0].a, { unexpected: true }),
    ];
    for (const mutate of bad) {
      const bladeFit = reference();
      mutate(bladeFit);
      expect(bladeIssue(bladeFit)).toBeTruthy();
      expect(() => validateRig([{ ...f, bladeFit }])).toThrow(/Fixture 1/);
    }
  });
});
