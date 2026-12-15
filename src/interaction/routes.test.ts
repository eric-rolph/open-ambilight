import { expect, it } from 'vitest';
import {
  decode,
  encode,
  route,
  preset,
  presets,
  Envelope,
  LightPreview,
  mapped,
  wallPreview,
  type Lane,
} from './routes';
import type { Frame } from '../studio/engine';
import { nightfallRecordingShow } from '../studio/nightfallRecording';
import { wallFrame, arrange } from '../walls/score';
import { DemoWall } from '../walls/demo';
import type { Stage } from '../studio/stage';

const at = (lane: Lane, value: number) => ({
  lane,
  reading: new Envelope().step({ ...lane, attack: 0 }, 10, value),
});
it('round trips both groups of presets without importing access permissions or a new target', () => {
  for (const surface of ['wall', 'stage'] as const) {
    presets.forEach((_, n) => {
      const rows = preset(n, surface);
      expect(decode(encode(surface, rows), surface)).toEqual(rows);
    });
  }
  const ice = route('x', 'gain');
  for (const bad of [
    { target: 'laser' },
    { source: 'toString' },
    { shape: 'prototype' },
    { low: -1 },
    { hold: 0 },
    { channel: 17 },
    { zone: 'constructor' },
    { reset: 56 },
    { inLow: 100 },
    { on: 1 },
    { armed: true },
    { attack: null },
  ]) {
    expect(() => decode(encode('stage', [{ ...ice, ...bad } as Lane]), 'stage')).toThrow();
  }
  expect(() => decode(encode('wall', [ice]), 'stage')).toThrow();
  expect(() => decode(encode('wall', [{ ...ice, zone: 'wings' }]), 'wall')).toThrow();
  expect(() => decode(encode('stage', Array(9).fill(ice)), 'stage')).toThrow();
});
it('rearms gates below the lower threshold without flutter', () => {
  const gate = route('cc', 'gain', { attack: 0, release: 0, shape: 'gate' });
  const e = new Envelope();
  expect([0.4, 0.55, 0.51, 0.37, 0.32, 0.5].map((v, i) => e.step(gate, i * 20, v).shaped)).toEqual([
    0, 1, 1, 1, 0, 0,
  ]);
});
it('holds a short edge, ignores held values and requires another low crossing after cooldown', () => {
  const l = route('down', 'gain', { shape: 'pulse', hold: 110, cooldown: 300, attack: 0, release: 0 });
  const env = new Envelope();
  const values = [
    [0, 1],
    [105, 0],
    [110, 0],
    [150, 1],
    [301, 1],
    [330, 0],
    [345, 1],
    [460, 1],
  ];
  expect(values.map(([t, x]) => env.step(l, t, x).shaped)).toEqual([1, 1, 0, 0, 0, 0, 1, 0]);
  const e = new Envelope();
  e.step(l, 0, 1);
  expect(e.step(l, 50).mix).toBe(1);
  expect(e.step(l, 110).mix).toBe(0);
});
it('uses real elapsed time for lag and restores the base on release', () => {
  const lane = route('x', 'gain', { attack: 100, release: 200 });
  const a = new Envelope(),
    b = new Envelope();
  a.step(lane, 0, 0);
  b.step(lane, 0, 0);
  for (let i = 10; i <= 100; i += 10) a.step(lane, i, 1);
  expect(a.reading.shaped).toBeCloseTo(b.step(lane, 100, 1).shaped, 6);
  expect(a.reading.shaped).toBeCloseTo(0.95, 2);
  expect(a.step(lane, 110).mix).toBeGreaterThan(0);
  expect(a.step(lane, 1600).mix).toBe(0);
  expect(b.step(lane, 1700, NaN).mix).toBe(0);
});
it('treats a note-off as release and controller zero as a valid low end', () => {
  const e = new Envelope(),
    l = route('note', 'gain', { attack: 0, release: 0 });
  expect(e.step(l, 0, 1).mix).toBe(1);
  expect(e.step(l, 50, 0).mix).toBe(0);
  for (const source of ['osc', 'cc'] as const) expect(e.step({ ...l, source }, 100, 0).mix).toBe(1);
});
it('supports reversed output endpoints, curved response and range calibration', () => {
  const l = route('cc', 'gain', { low: 100, high: 0, inLow: 25, inHigh: 75, curve: 'slow' });
  expect([0, 0.5, 1].map((x) => at(l, x).reading.value)).toEqual([100, 75, 0]);
});
it('resolves a local group over a global route and never defeats a blackout', () => {
  const set = [
    at(route('x', 'gain', { low: 0 }), 0.5),
    at(route('cc', 'gain', { low: 0, zone: 'wings' }), 0.8),
  ];
  expect(mapped(set, 'wings', 'gain', 50)).toBe(40);
  expect(mapped(set, 'truss', 'gain', 50)).toBe(25);
  expect(mapped(set, 'wings', 'gain', 0)).toBe(0);
  set[1].lane.on = false;
  expect(mapped(set, 'wings', 'gain', 50)).toBe(25);
});
it('keeps stage bytes, disabled fixtures, achromatic colors, optics and effects isolated', () => {
  const show = nightfallRecordingShow(),
    a = show.fixtures[0],
    b = show.fixtures[1];
  b.enabled = false;
  const rgb = Uint8Array.of(240, 0, 0, 20, 20, 20, 0, 0, 0);
  const frame: Frame = {
    rgb: new Map([
      [a.id, rgb],
      [b.id, rgb],
    ]),
    aim: new Map(),
    fxTime: 5,
  };
  const preview = new LightPreview();
  expect(preview.apply(show, frame, [])).toBe(frame);
  const out = preview.apply(show, frame, [at(route('x', 'hue', { low: 0, high: 120 }), 1)]);
  expect(Array.from(out.rgb.get(a.id)!)).toEqual([0, 240, 0, 20, 20, 20, 0, 0, 0]);
  expect(out.rgb.get(b.id)).toBe(rgb);
  expect(frame.rgb.get(a.id)).toEqual(Uint8Array.of(240, 0, 0, 20, 20, 20, 0, 0, 0));
  expect(out.aim).toBe(frame.aim);
  expect(out.fxTime).toBe(5);
  expect(out.matrixImage).toBeUndefined();
});
it('keeps the procedural wall and its fade, photo and clock under touch control', () => {
  const base = { ...wallFrame(arrange(), 42), mask: 0, mix: 0, mesh: false };
  const result = wallPreview(base, [
    at(route('x', 'hue', { low: 0, high: 90 }), 1),
    at(route('y', 'gain', { low: 0 }), 0.5),
  ]);
  expect(result.ink).not.toBe(base.ink);
  expect(result.gain).toBe(base.gain * 0.5);
  expect(result.photo).toBe(base.photo);
  expect(result.seconds).toBe(base.seconds);
  const gpu = { layer: new EventTarget(), surface: undefined };
  const demo = new DemoWall({ gpu } as unknown as Stage);
  const show = nightfallRecordingShow();
  let count = 0;
  demo.attach(show, 42, true, undefined, undefined, (frame) => {
    count++;
    return frame;
  });
  expect(count).toBe(1);
  expect(gpu.surface).toBeTypeOf('function');
  demo.detach();
  const frame: Frame = {
    matrixImage: true,
    aim: new Map(),
    rgb: new Map(show.fixtures.map((f) => [f.id, new Uint8Array(f.ledCount * 3)])),
  };
  demo.attach(show, 42, true, undefined, frame, (frame) => {
    count++;
    return frame;
  });
  expect(count).toBe(1);
  demo.detach();
});
