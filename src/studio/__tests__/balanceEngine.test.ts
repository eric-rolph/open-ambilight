import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import {
  balanceZones,
  inZone,
  neutralGrade,
  validateBalance,
  type BalanceGrade,
  type BalanceZone,
  type CueBalance,
} from '../balance';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import type { ExecutorFrame } from '../executors';
import { kinds, validateShow, type Cue, type Fixture, type Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';

const grade = (hue = 0, saturation = 1, gain = 1): BalanceGrade => ({ gain, saturation, hue });
const solid = (color: string, extra: Partial<Layer> = {}) =>
  makeLayer({
    effect: 'solid',
    signal: 'off',
    level: 1,
    colors: [color, color, color],
    ...extra,
  });
function look(color = '#ff0000', balance?: CueBalance): Cue {
  return { id: 'cue', name: 'Look', layers: [solid(color)], time: 0, notes: '', focus: {}, fade: 0, balance };
}
function bus(cue: Cue, extra: Partial<ExecutorFrame> = {}): ExecutorFrame {
  return { cue, level: 1, mix: 1, time: 1, cueAge: 1, blend: 'replace', motion: false, ...extra };
}
function setup(fixtures = [fixture('spot', 'center')]) {
  const show = createShow('blank');
  show.master = 1;
  show.fixtures = fixtures;
  const engine = new ShowEngine();
  engine.prepare(fixtures);
  const render = (cue: Cue, extra: Partial<Playback> = {}) =>
    engine.render({
      show,
      cue,
      time: 4,
      mix: 1,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
      ...extra,
    });
  const read = (cue: Cue, extra?: Partial<Playback>) =>
    [...render(cue, extra).rgb.values()].map((pixels) => [...pixels]);
  return { show, engine, read, render };
}

describe('Cue balance data', () => {
  it('puts every kind in exactly one family and subtype plus its group and all', () => {
    const zones = Object.keys(balanceZones) as BalanceZone[];
    for (const kind of Object.keys(kinds) as Fixture['kind'][]) {
      const f = fixture(kind, 'wings');
      const heads = kind === 'moving_head' || kind === 'spot';
      const sub =
        kind === 'moving_head'
          ? 'moving'
          : kind === 'spot'
            ? 'spots'
            : kind === 'strip' || kind === 'matrix'
              ? kind
              : 'other';
      expect(new Set(zones.filter((z) => inZone(f, z)))).toEqual(
        new Set(['all', 'wings', heads ? 'heads' : 'pixels', sub]),
      );
    }
  });
  it('validates boundary values and round trips separate playback step grades', () => {
    const { show } = setup();
    show.cues = [look('#ff0000', { all: grade(-180, 0, 2), spots: grade(180, 2, 0) })];
    show.executors = [makeExecutor(1, [show.cues[0], show.cues[0]])];
    const data = validateShow(JSON.parse(JSON.stringify(show)));
    const second = data.executors![0].steps[1];
    second.balance!.all!.gain = 3;
    expect(() => validateShow(data)).toThrow(/balance/i);
    expect(data.cues[0].balance!.all!.gain).toBe(2);
    delete second.balance;
    expect(validateShow(data)).toBe(data);
    data.cues[0].balance!.spots!.hue = -181;
    expect(() => validateShow(data)).toThrow(/balance/i);
  });
  it('rejects invalid values, partial grades, proprietary fields and unsafe objects without invoking getters', () => {
    const getter = Object.defineProperty({}, 'gain', {
      enumerable: true,
      get() {
        throw Error('getter accessed');
      },
    });
    for (const bad of [
      undefined,
      null,
      [],
      false,
      { spots: undefined },
      { strip: null },
      { moving: 'blue' },
      { unknown: grade() },
      { center: { gain: 1 } },
      { all: { ...grade(), mode: 'reset' } },
      { matrix: { ...grade(), hue: '90' } },
      { heads: grade(Infinity) },
      { heads: grade(181) },
      { pixels: grade(0, -0.1) },
      { pixels: grade(0, 2.01) },
      { strip: grade(0, 1, NaN) },
      { all: grade(0, 1, -1) },
      { ambient: grade(0, 1, 2.01) },
      Object.create({ all: grade() }),
      { heads: Object.create(grade()) },
      { all: getter },
      JSON.parse('{"__proto__":{}}'),
      { constructor: grade() },
      { [Symbol('gain')]: grade() },
    ])
      expect(() => validateBalance(bad)).toThrow(/balance/i);
    expect(() => validateBalance({})).not.toThrow();
    expect(() => validateBalance(Object.freeze({ all: neutralGrade }))).not.toThrow();
  });
});

describe('Post-layer grade', () => {
  it('sums hue, multiplies saturation and gain, and preserves overshoot until the final attenuation', () => {
    const { show, read } = setup([
      fixture('moving_head', 'floor'),
      fixture('spot', 'floor'),
      fixture('ring', 'rim', 0.5, 0.5, 0.5, { ledCount: 1 }),
    ]);
    const cue = look('#c86464', {
      all: grade(60, 2, 2),
      floor: grade(90, 0.5, 2),
      heads: grade(-30, 0.5, 0.5),
      moving: grade(120, 2, 1),
    });
    show.master = 0.5;
    show.levels.floor = 0.5;
    expect(read(cue)).toEqual([
      [50, 50, 100],
      [75, 100, 75],
      [200, 200, 0],
    ]);
    show.master = show.levels.floor = 1;
    expect(read(cue)).toEqual([
      [200, 200, 255],
      [255, 255, 255],
      [255, 255, 0],
    ]);
    expect(read(cue, { blackout: true })).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]);
    show.fixtures[0].enabled = false;
    expect(read(cue, { solo: 'floor' })).toEqual([
      [0, 0, 0],
      [255, 255, 255],
      [0, 0, 0],
    ]);
  });
  it('rotates across all six HSV sectors including negative wrap, preserving neutral grey and black', () => {
    const { read } = setup();
    const cue = look();
    for (const [i, color] of [
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
      [0, 255, 255],
      [0, 0, 255],
      [255, 0, 255],
    ].entries()) {
      cue.balance = { all: grade(i < 4 ? i * 60 : i * 60 - 360) };
      expect(read(cue)[0]).toEqual(color);
    }
    const shift = { all: grade(-180), heads: grade(-165) };
    expect(read(look('#f000b4', shift))[0]).toEqual([240, 0, 120]);
    expect(read(look('#ffffff', shift))[0]).toEqual([255, 255, 255]);
    expect(read(look('#555555', shift))[0]).toEqual([85, 85, 85]);
    expect(read(look('#000000', shift))[0]).toEqual([0, 0, 0]);
    expect(read(look('#0a1428', { spots: grade(32, 0) }))[0]).toEqual([40, 40, 40]);
  });
  it('grades the completed color, then crossfades independent looks and missing endpoints', () => {
    const { read } = setup();
    const cue = look('#c80000', { all: grade(0, 0) });
    cue.layers.unshift(solid('#0000c8', { blend: 'add' }));
    // Desaturating each layer first would add two greys and clip to white.
    expect(read(cue)[0]).toEqual([200, 200, 200]);
    const previous = look('#c80000', { all: grade(120, 1, 2) });
    expect(read(cue, { previous, mix: 0.75 })[0]).toEqual([150, 250, 150]);
    previous.layers[0].mask = [];
    expect(read(cue, { previous, mix: 0.5 })[0]).toEqual([100, 100, 100]);
    expect(read(cue, { previous, mix: 0 })[0]).toEqual([0, 0, 0]);
    expect(read(previous, { previous: cue, mix: 0.25 })[0]).toEqual([150, 150, 150]);
  });
  it('keeps playback grades independent of the base, each other and the fader, including zero-gain coverage', () => {
    const a = fixture('spot', 'truss'),
      b = fixture('spot', 'floor');
    const { read, show } = setup([a, b]);
    const base = look('#400000', { all: grade(-120) });
    const previous = look('#c80000', { all: grade(120, 1, 2) });
    const current = look('#280000', { spots: grade(0, 0) });
    current.layers[0].mask = [a.id];
    const layer = bus(current, { previous, mix: 0.5, level: 0.5 });
    expect(read(base, { executors: [layer] })).toEqual([
      [10, 110, 42],
      [0, 100, 48],
    ]);
    const cover = look('#ffffff', { truss: grade(0, 1, 0) });
    cover.layers[0].mask = [a.id];
    expect(read(base, { executors: [layer, bus(cover)] })).toEqual([
      [0, 0, 0],
      [0, 100, 48],
    ]);
    show.master = 0.5;
    expect(read(base, { executors: [bus(previous)] })).toEqual([
      [0, 200, 0],
      [0, 200, 0],
    ]);
    expect(read(base, { executors: [layer], blackout: true })).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });
  it.each([
    ['replace', [0, 100, 0]],
    ['htp', [50, 100, 150]],
    ['add', [50, 200, 150]],
    ['multiply', [0, 39, 0]],
  ] as const)(
    'applies the overlay grade before %s and preserves fractional brightness',
    (blend, expected) => {
      const { read } = setup();
      const x = bus(look('#c80000', { all: grade(120, 1, 0.5) }), { blend });
      expect(read(look('#326496'), { executors: [x] })[0]).toEqual(expected);
      expect(
        read(look('#010000', { all: grade(0, 1, 0.5) }), {
          executors: [bus(look('#010000', { all: grade(0, 1, 0.5) }), { blend: 'add' })],
        })[0],
      ).toEqual([1, 0, 0]);
    },
  );
  it('does not modify focus, motion, triggers, layer data or grade the cached look twice', () => {
    const f = fixture('moving_head', 'truss');
    const { render, engine } = setup([f]);
    const cue = look('#f00040');
    cue.trigger = { kind: 'follow', value: 2 };
    cue.focus[f.id] = { pan: 35, tilt: -16 };
    const original = structuredClone(render(cue)),
      aim = structuredClone(engine.outputAim);
    cue.balance = { all: grade(70, 1.2, 0) };
    const saved = structuredClone(cue);
    const dark = render(cue);
    expect(dark.aim).toEqual(original.aim);
    expect(engine.outputAim).toEqual(aim);
    expect([...dark.rgb.get(f.id)!]).toEqual([0, 0, 0]);
    expect(cue).toEqual(saved);
    cue.balance.all = neutralGrade;
    expect(render(cue)).toEqual(original);
    delete cue.balance;
    expect(render(cue)).toEqual(original);
  });
  it('matches the floating executor mix for indexed and stacked endpoints in both transition directions', () => {
    const f = fixture('matrix', 'center', 0.5, 0.5, 0.4, { ledCount: 4096 });
    const { render, show } = setup([f]);
    show.master = 0.78;
    const indexed = look('#ff2222', { all: grade(-38, 1.2, 1.3) });
    indexed.layers[0].effect = 'rainbow';
    const stacked = look('#344490', { pixels: grade(76, 0.7, 1.1) });
    stacked.layers.unshift(solid('#ad3105', { effect: 'sweep', blend: 'screen', level: 0.8 }));
    const uncovered = bus(look());
    uncovered.cue.layers[0].mask = [];
    for (const [cue, previous] of [
      [indexed, stacked],
      [stacked, indexed],
    ]) {
      const extra = { previous, mix: 0.37 };
      const result = render(cue, extra).rgb.get(f.id)!.slice();
      const mixed = render(cue, { ...extra, executors: [uncovered] }).rgb.get(f.id)!;
      expect(result.every((value, i) => value === mixed[i])).toBe(true);
    }
  });
  it('keeps exact channel peaks and phase across small fixtures and every sample of a 200k wall', () => {
    const fixtures = [fixture('strip', 'floor'), ...createShow('wall').fixtures];
    const { render } = setup(fixtures);
    const cue = look();
    cue.layers[0].effect = 'rainbow';
    const original = structuredClone(render(cue).rgb);
    cue.balance = { pixels: grade(120) };
    const rotated = render(cue).rgb;
    for (const f of fixtures) {
      const src = original.get(f.id)!;
      expect(rotated.get(f.id)!.every((value, j) => value === src[j % 3 === 0 ? j + 2 : j - 1])).toBe(true);
      expect(src.some((value) => value > 0)).toBe(true);
    }
  });
});
