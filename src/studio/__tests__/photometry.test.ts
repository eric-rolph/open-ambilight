import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { exportBundle, importBundle, parseBundle } from '../bundle';
import { ShowEngine } from '../engine';
import { exportCsv, importCsv } from '../exchange';
import { validateRig, validateShow } from '../model';
import { exportMvr, importMvr } from '../mvr';
import { traceBeam } from '../optics';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';
import {
  activePhotometry,
  beamResponse,
  photometricReading,
  photometryIssue,
  photometryMode,
  referencePhotometry,
  stagePhotometry,
  type Photometry,
} from '../photometry';

const head = (catalog = 'rivale-65') =>
  applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.45),
    touringModes().find((p) => p.catalog === catalog)!,
    true,
  );
const sample = (): Photometry => ({
  mode: 'rivale-65',
  source: 'Synthetic, 2026 · Lab',
  distance: 10,
  samples: [
    { zoom: 12, field: 20, lux: 1000, half: 400 },
    { zoom: 24, field: 30, lux: 500 },
  ],
});
const room = { width: 18, height: 10, depth: 12 };
const aim = { pan: 0, tilt: 0, zoom: 12 };

describe('Open-white photometry', () => {
  it('matches manufacturer centre illuminance at all published throws within rounding', () => {
    const reference = referencePhotometry(head('rivale-42'))!;
    const targets = [
      [4, 110499, 27625, 12278, 6906],
      [20, 15409, 3852, 1712, 963],
      [52, 1734, 434, 193, 108],
    ];
    for (const [zoom, ...values] of targets) {
      values.forEach((value, i) => {
        const predicted = photometricReading(reference, zoom, (i + 1) * 5)!;
        // Propagate ±0.5 lx rounding from both the 10 m and comparison values.
        expect(Math.abs(predicted.lux - value)).toBeLessThanOrEqual(0.5 + 0.5 * (2 / (i + 1)) ** 2);
        expect(predicted.closerThanReference).toBe(i === 0);
        expect(predicted.interpolated).toBe(false);
      });
    }
    expect(referencePhotometry(head('lucius-43'))).toBeUndefined();
    expect(photometricReading(reference, 20, 20)?.beamDiameter).toBeCloseTo(7.053, 3);
  });
  it('uses inverse-square slant range, cosine incidence and both angular anchors', () => {
    const p = sample();
    expect(photometricReading(p, 12, 10)).toMatchObject({ lux: 1000, candela: 100000 });
    expect(photometricReading(p, 12, 20)?.lux).toBe(250);
    expect(photometricReading(p, 12, 20, 1, 6)?.lux).toBeCloseTo(125, 9);
    expect(photometricReading(p, 12, 20, 1, 10)?.lux).toBeCloseTo(25, 9);
    expect(photometricReading(p, 12, 20, 1, 6, 60)?.lux).toBeCloseTo(62.5, 9);
    expect(photometricReading(p, 12, 20, 1, 0, 90)?.lux).toBe(0);
    expect(photometricReading(p, 12, 10, 1, 6)?.beamDiameter).toBeCloseTo(20 * Math.sin(Math.PI / 30));
  });
  it('interpolates absolute dimmer readings, reports closer targets, stays dark at 0%', () => {
    const p = sample();
    expect(photometricReading(p, 18, 10, 0.5)).toMatchObject({ lux: 325, field: 25, interpolated: true });
    for (const [i, v] of [0, 200, 400, 700, 1000].entries())
      expect(photometricReading(p, 12, 10, i / 4)?.lux).toBe(v);
    expect(photometricReading(p, 24, 10, 0.5)?.lux).toBe(250);
    p.samples.pop();
    expect(photometricReading(p, 12, 2)).toMatchObject({ lux: 25000, closerThanReference: true });
    expect(photometricReading(p, 12.01, 2)).toBeUndefined();
  });
  it.each([
    [11, 10, 1, 0, 0],
    [25, 10, 1, 0, 0],
    [12, 0, 1, 0, 0],
    [12, 10, NaN, 0, 0],
    [12, 10, 1, 10.01, 0],
    [12, 10, 1, 0, -1],
    [12, 10, 1, 0, 91],
    [12, 10, -0.1, 0, 0],
    [12, 10, 1.001, 0, 0],
  ])(
    'refuses unmeasured and impossible queries (%s°, %sm, %s level, %s° off axis, %s° incidence)',
    (zoom, throwM, level, axis, incidence) => {
      expect(photometricReading(sample(), zoom, throwM, level, axis, incidence)).toBeUndefined();
    },
  );
  it('reverts to the uncalibrated envelope when mode, zoom or optical stack changes', () => {
    const f = head();
    f.photometry = sample();
    const trace = traceBeam(f, room, aim, 0.5);
    expect(trace.measured?.candela).toBe(40000);
    expect(trace.gain).toBeCloseTo(0.4);
    expect(trace.radius).toBeCloseTo(8 * Math.tan(Math.PI / 15));
    const fit = trace.measured!;
    expect(beamResponse(fit, 10)).toBeCloseTo(0.1, 10);
    expect(beamResponse(fit, 12)).toBeCloseTo(0, 10);
    expect(stagePhotometry(f, aim, 12, 1, true)).toBeUndefined();
    for (const modified of [
      { zoom: 8 },
      { frost: 0.04 },
      { iris: 0.9 },
      { gobo: 'dots' as const },
      { prism1: 'rivale-65:1' },
    ])
      expect(traceBeam(f, room, { ...aim, ...modified }).measured).toBeUndefined();
    f.accessory = { name: 'half', transmission: 0.5 };
    expect(traceBeam(f, room, aim).gain).toBe(0.5);
    f.accessory.angle = 12;
    expect(traceBeam(f, room, aim).measured).toBeUndefined();
    delete f.accessory;
    f.personality = head('rivale-42').personality;
    expect(activePhotometry(f)).toBeUndefined();
    expect(traceBeam(f, room, aim).measured).toBeUndefined();
  });
  it('does not silently reuse a fixture fit across distinct imported modes', () => {
    const a = head();
    delete a.personality!.catalog;
    const b = structuredClone(a);
    b.personality!.mode += ' revised';
    expect(photometryMode(a)).not.toEqual(photometryMode(b));
    const f = fixture('spot', 'wings');
    f.photometry = { ...sample(), mode: photometryMode(f) };
    expect(activePhotometry(f)).toBe(f.photometry);
    expect(activePhotometry({ ...f, ledCount: 3 })).toBeUndefined();
  });
  it('rejects invalid data at import and prevents extrapolating through malformed rows', () => {
    const p = sample(),
      a = p.samples[0];
    for (const row of [
      null,
      { ...a, field: 12 },
      { ...a, zoom: NaN },
      { ...a, lux: 0 },
      { ...a, field: Infinity },
      { ...a, half: 1001 },
      { ...a, half: -1 },
      { ...a, unexpected: true },
    ])
      expect(photometryIssue({ ...p, samples: [row] })).toBeTruthy();
    for (const bad of [
      null,
      [],
      { ...p, extra: true },
      { ...p, source: ' ' },
      { ...p, mode: '' },
      { ...p, distance: 0 },
      { ...p, samples: [] },
      { ...p, samples: [a, a] },
      { ...p, samples: [...p.samples].reverse() },
      { ...p, samples: Array(25).fill(a) },
    ]) {
      const f = { ...head(), photometry: bad as Photometry };
      expect(() => validateRig([f])).toThrow(/Fixture 1/);
      expect(photometricReading(f.photometry, 12, 10)).toBeUndefined();
    }
  });
  it('preserves source, fit and midpoint readings across show, CSV, MVR and rig bundles without altering DMX', () => {
    const s = createShow('blank'),
      f = head(),
      p = sample();
    f.photometry = p;
    s.fixtures = [f];
    expect(validateShow(JSON.parse(JSON.stringify(s))).fixtures[0].photometry).toEqual(p);
    expect(importCsv(exportCsv(s.fixtures))[0].photometry).toEqual(p);
    expect(importMvr(exportMvr(s.fixtures, s.venue), s.venue).fixtures[0].photometry).toEqual(p);
    const packet = parseBundle(exportBundle(s, 'rig'));
    expect(importBundle(createShow('blank'), packet).fixtures[0].photometry).toEqual(p);
    s.cues[0].tracking = {
      [f.id]: {
        zoom: { value: 12, owner: 'operator', kind: 'move' },
        level: { value: 0.63, owner: 'operator', kind: 'move' },
      },
    };
    const render = () => {
      const engine = new ShowEngine();
      engine.prepare(s.fixtures);
      const frame = engine.render({ show: s, cue: s.cues[0], time: 0, mix: 1, audio, blackout: false });
      return encodeDmx(buildPatch(s.fixtures), frame.rgb, false, engine.outputAim);
    };
    const before = render();
    delete f.photometry;
    expect(render()).toEqual(before);
  });
});
