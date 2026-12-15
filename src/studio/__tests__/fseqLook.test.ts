import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { paintConsole } from '../consoleInput';
import { ShowEngine, type Frame } from '../engine';
import { readFseq } from '../fseq';
import { renderFseq } from '../fseqFrames';
import { captureFseqLook } from '../fseqLook';
import { validateShow, type Show } from '../model';
import { productionNightfall } from '../nightfallRig';
import { buildPatch } from '../patch';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { trackingAt } from '../tracking';

function render(show: Show, index: number) {
  const e = new ShowEngine();
  e.prepare(show.fixtures);
  const cue = show.cues[index];
  return e.render({ show, cue, time: cue.time, mix: 1, blackout: false, audio: EMPTY_AUDIO_ANALYSIS });
}

function simple() {
  const show = createShow('blank');
  show.master = 0.8;
  show.levels.wings = 0.5;
  show.fixtures = [
    fixture('strip', 'wings', 0.5, 0.5, 0.5, { id: 'bar', ledCount: 3 }),
    fixture('spot', 'floor', 0.5, 0.5, 0.5, { id: 'mono', profile: 'dimmer', dmxChannel: 10 }),
    fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'head', dmxChannel: 11 }),
  ];
  const input: Frame = {
    rgb: new Map([
      ['bar', new Uint8Array([99, 57, 23, 0, 0, 0, 6, 110, 8])],
      ['mono', new Uint8Array([40, 40, 40])],
      ['head', new Uint8Array([77, 45, 12])],
    ]),
    aim: new Map([['head', { pan: 177, tilt: -55 }]]),
  };
  return { show, input };
}

it('captures a decoded 400-fixture recording as a held cue without changing motors or later cues', () => {
  const s = productionNightfall(false, 'redrocks');
  const file = readFseq(
    renderFseq({ show: s, start: 0, end: 0.175, stepMs: 25, audio: 'measured', sensitivity: 1 }),
  );
  const raw = file.frame(5);
  const patch = buildPatch(s.fixtures);
  const records = new Map(
    patch.universes.map((u) => [u, { slots: raw.subarray((u - 1) * 512, u * 512), expires: 1000 }]),
  );
  const snapshot = { protocol: 'sACN' as const, start: 1, records };
  const source = paintConsole({ rgb: new Map(), aim: new Map() }, snapshot, 0, patch, { ...s, master: 1 });
  const baseline = render(s, 11);
  const result = captureFseqLook(
    s,
    11,
    source,
    s.fixtures.map((_, i) => i + 1),
    1,
    'color',
  );
  expect(result).toMatchObject({ fixtures: 400, cells: 9600, clipped: 0, skipped: [] });
  expect(result.steps).toBeUndefined();
  const next = result.show;
  expect(next.effects).toBe(s.effects);
  expect(next.fixtures).toBe(s.fixtures);
  expect(next.cues[10]).toBe(s.cues[10]);
  expect(next.cues[13]).toBe(s.cues[13]);
  expect(trackingAt(next.cues, next.cues[12])).toEqual(trackingAt(s.cues, s.cues[12]));
  const frame = render(validateShow(JSON.parse(JSON.stringify(next))), 11);
  expect(frame.aim).toEqual(baseline.aim);
  expect([...source.rgb.values()].some((b) => b.some(Boolean))).toBe(true);
  expect([...source.rgb].every(([id, data]) => data.every((byte, i) => byte === frame.rgb.get(id)![i]))).toBe(
    true,
  );
});

it('scales decoded bytes once, compensates group and master, and captures black as zero level', () => {
  const { show, input } = simple();
  const result = captureFseqLook(show, 1, input, [1, 2, 3], 0.5, 'color');
  expect(result).toMatchObject({ fixtures: 3, cells: 5, clipped: 0 });
  const row = result.show.cues[1].tracking!;
  expect(row.mono.color).toBeUndefined();
  expect(row.bar['cell:2:level']?.value).toBe(0);
  expect(row.bar['cell:2:color']?.value).toBe('#ffffff');
  expect(row.head.level?.protected).toBeUndefined();
  expect(row.head.pan).toBeUndefined();
  const output = render(result.show, 1);
  for (const [id, rgb] of input.rgb) expect(output.rgb.get(id)).toEqual(rgb.map((v) => Math.round(v * 0.5)));
  const full = captureFseqLook(show, 1, input, [1], 1, 'color');
  expect(full.clipped).toBe(1);
  expect(render(full.show, 1).rgb.get('bar')?.[7]).toBe(102);
  expect(show.cues[1].tracking).toBeUndefined();
});

it('resolves the highest representable output byte under a fractional master', () => {
  const { show, input } = simple();
  show.master = 0.85;
  input.rgb.set('head', new Uint8Array([217, 117, 156]));
  const result = captureFseqLook(show, 1, input, [3], 1, 'color');
  expect(result.clipped).toBe(0);
  expect(render(result.show, 1).rgb.get('head')).toEqual(input.rgb.get('head'));
});

it('preserves protected emitters and restores unprotected values without replacing existing next moves', () => {
  const { show, input } = simple();
  show.cues[0].tracking = {
    bar: { 'cell:2:color': { kind: 'move', owner: 'operator', value: null, protected: true } },
    mono: { level: { kind: 'move', owner: 'assistant', value: 0.22 } },
    head: {
      pan: { kind: 'move', owner: 'operator', value: 32, protected: true },
      color: { kind: 'move', owner: 'operator', value: '#ff8455' },
    },
  };
  show.cues[2].tracking = {
    head: { color: { kind: 'move', owner: 'operator', value: '#ab2378', protected: true } },
  };
  const r = captureFseqLook(show, 1, input, [1, 2, 3], 1, 'color');
  expect(r.fixtures).toBe(2);
  expect(r.skipped[0]).toMatch(/Protected/);
  expect(r.show.cues[1].tracking!.bar).toBeUndefined();
  expect(r.show.cues[2].tracking!.mono.level).toEqual({ kind: 'restore', owner: 'assistant', value: 0.22 });
  expect(r.show.cues[2].tracking!.head.color).toEqual(show.cues[2].tracking.head.color);
  expect(trackingAt(r.show.cues, r.show.cues[1])?.get('head')?.pan).toBe(32);
  expect(trackingAt(r.show.cues, r.show.cues[2])).toEqual(trackingAt(show.cues, show.cues[2]));
});

it('uses fixture peaks in levels mode with a reviewable Assistant draft and respects cell overrides', () => {
  const { show, input } = simple();
  const r = captureFseqLook(show, 1, input, [1, 2, 3], 0.5, 'levels');
  expect(r).toMatchObject({ fixtures: 3, cells: 3, clipped: 0 });
  const row = r.show.cues[1].tracking!;
  expect(row.bar.level?.value).toBeCloseTo(55 / 102);
  expect(Object.keys(row.bar)).toEqual(['level']);
  const proposed = buildPlan(show, { cue: 0, layer: 0, fixture: 0 }, r.steps!).show;
  const frame = render(proposed, 1);
  for (const [id, value] of [
    ['bar', 55],
    ['mono', 20],
    ['head', 39],
  ] as const)
    expect(Math.max(...frame.rgb.get(id)!)).toBe(value);
  show.cues[0].tracking = { bar: { 'cell:1:level': { kind: 'move', owner: 'operator', value: 0 } } };
  const blocked = captureFseqLook(show, 1, input, [1], 1, 'levels');
  expect(blocked.show).toBe(show);
  expect(blocked.skipped[0]).toMatch(/cell/i);
});

it('skips unavailable channels, preserves the input, and rejects ambiguous or excessive captures', () => {
  const { show, input } = simple();
  show.fixtures[0].enabled = false;
  input.rgb.delete('mono');
  show.levels.truss = 0;
  const result = captureFseqLook(show, 0, input, [1, 2, 3, 4], 1, 'color');
  expect(result.skipped).toHaveLength(4);
  expect(result.show).toBe(show);
  expect(result.fixtures).toBe(0);
  expect(() => captureFseqLook(show, 0, input, [2, 2], 1, 'color')).toThrow(/unique/);
  expect(() => captureFseqLook(show, 0, input, [1], NaN, 'color')).toThrow(/Scale/);
  expect(() => captureFseqLook(show, -1, input, [1], 1, 'levels')).toThrow(/cue/);
  show.fixtures = [{ ...show.fixtures[0], enabled: true, ledCount: 20001 }];
  input.rgb.set('bar', new Uint8Array(3 * 20001));
  expect(() => captureFseqLook(show, 0, input, [1], 1, 'color')).toThrow(/20,000/);
});
