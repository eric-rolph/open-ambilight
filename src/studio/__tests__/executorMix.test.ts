import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import type { ExecutorFrame } from '../executors';
import type { Cue, Fixture, Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';

const solid = (hex: string, extra: Partial<Layer> = {}) =>
  makeLayer({
    effect: 'solid',
    colors: [hex, hex, hex],
    level: 1,
    signal: 'off',
    ...extra,
  });
const look = (...layers: Layer[]): Cue => ({
  id: 'test',
  name: 'Test',
  time: 0,
  focus: {},
  notes: '',
  fade: 0,
  layers,
});
const bus = (cue: Cue, extra: Partial<ExecutorFrame> = {}): ExecutorFrame => ({
  cue,
  level: 1,
  mix: 1,
  time: 0,
  cueAge: 0,
  motion: false,
  blend: 'replace',
  ...extra,
});

function desk(base: Cue, fixtures = [fixture('spot', 'center')]) {
  const show = createShow('blank');
  show.fixtures = fixtures;
  show.master = 1;
  const engine = new ShowEngine();
  engine.prepare(fixtures);
  const render = (executors: readonly ExecutorFrame[], extra: Partial<Playback> = {}) =>
    engine.render({
      cue: base,
      show,
      executors,
      mix: 1,
      time: 4,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...extra,
    });
  const rgb = (executors: readonly ExecutorFrame[], extra?: Partial<Playback>) => [
    ...render(executors, extra).rgb.get(fixtures[0].id)!,
  ];
  return { show, engine, render, rgb };
}

describe('Independent live playback buses', () => {
  it.each([
    ['htp', [200, 100, 80]],
    ['add', [240, 140, 140]],
    ['replace', [140, 120, 100]],
    ['multiply', [131, 36, 59]],
  ] as const)('mixes %s with its own fader and releases cleanly', (blend, expected) => {
    const { rgb } = desk(look(solid('#c82850')));
    const x = bus(look(solid('#50c878')), { blend, level: 0.5 });
    expect(rgb([x])).toEqual(expected);
    expect(rgb([{ ...x, level: 0 }])).toEqual([200, 40, 80]);
    expect(rgb([])).toEqual([200, 40, 80]);
  });

  it('combines the underlying cue fade before the bus stack, preserving fractions until the final gain', () => {
    const { rgb } = desk(look(solid('#010000')));
    const extra = { previous: look(solid('#000000')), mix: 0.5 };
    const tiny = () => bus(look(solid('#010000')), { blend: 'add', level: 0.25 });
    expect(rgb([tiny(), tiny()], extra)).toEqual([1, 0, 0]);
    const add = bus(look(solid('#ff0040')), { blend: 'add' });
    const wash = bus(look(solid('#001000')));
    expect(rgb([add, wash], extra)).toEqual([0, 16, 0]);
    expect(rgb([wash, add], extra)).toEqual([255, 16, 64]);
    expect(rgb([{ ...add, level: NaN }], extra)).toEqual(rgb([], extra));
  });

  it('crossfades coverage between distinct masks, including their intersection and untouched fixtures', () => {
    const units = ['a', 'b', 'c', 'd'].map((id) => fixture('spot', 'center', 0.5, 0.5, 0.5, { id }));
    const { render } = desk(look(solid('#646464')), units);
    const previous = look(solid('#0000ff', { mask: ['b', 'c'] }));
    const current = look(solid('#ff0000', { mask: ['a', 'b'] }), solid('#ffffff', { enabled: false }));
    const x = bus(current, { previous, level: 0.5, mix: 0.25 });
    const values = (f: ExecutorFrame) => [...render([f]).rgb.values()].map((rgb) => [...rgb]);
    expect(values(x)).toEqual([
      [119, 88, 88],
      [82, 50, 146],
      [63, 63, 158],
      [100, 100, 100],
    ]);
    expect(values({ ...x, blend: 'multiply' })).toEqual([
      [100, 88, 88],
      [63, 50, 88],
      [63, 63, 100],
      [100, 100, 100],
    ]);
    expect(values({ ...x, mix: 0 })[0]).toEqual([100, 100, 100]);
    expect(values({ ...x, mix: 1 })[2]).toEqual([100, 100, 100]);
    expect(values({ ...x, cue: look(solid('#000000', { target: 'wings' })), mix: 1 })).toEqual(
      units.map(() => [100, 100, 100]),
    );
  });

  it('applies master and group once, after saturation, with mute, solo and blackout taking precedence', () => {
    const lights = [fixture('spot', 'center'), fixture('spot', 'wings'), fixture('spot', 'center')];
    lights[2].enabled = false;
    const { show, render } = desk(look(solid('#c80a00')), lights);
    show.master = 0.5;
    show.levels.center = 0.5;
    const x = bus(look(solid('#ff0000', { target: 'center' })), { blend: 'add' });
    const all = (extra: Partial<Playback> = {}) => [...render([x], extra).rgb.values()].map((a) => [...a]);
    expect(all()).toEqual([
      [64, 3, 0],
      [100, 5, 0],
      [0, 0, 0],
    ]);
    expect(all({ solo: 'wings' })).toEqual([
      [0, 0, 0],
      [100, 5, 0],
      [0, 0, 0],
    ]);
    expect(all({ blackout: true })).toEqual(lights.map(() => [0, 0, 0]));
    show.master = 0;
    expect(all()).toEqual(lights.map(() => [0, 0, 0]));
  });

  it('uses the bus clock, local impact age, signal and its outgoing clock independently of the playlist', () => {
    const f = fixture('strip', 'center', 0.5, 0.5, 0.4, { ledCount: 127 });
    const old = look(solid('#20a0ff', { effect: 'impact' }));
    old.time = 3;
    const cue = look(solid('#ff5080', { effect: 'impact', signal: 'bass', amount: 1 }));
    const { rgb } = desk(look(solid('#000000')), [f]);
    const x = bus(cue, { previous: old, mix: 0.38, level: 0.9, time: 3.65, cueAge: 0.04 });
    const audio = { ...EMPTY_AUDIO_ANALYSIS, active: true, bass: 0.71 };
    const a = rgb([], { cue: old, time: x.time, audio });
    const b = rgb([], { cue, time: x.time, cueAge: x.cueAge, audio });
    const reference = a.map((color, i) => Math.round(0.9 * ((1 - 0.38) * color + 0.38 * b[i])));
    expect(rgb([x], { time: 46, cueAge: 38, audio })).toEqual(reference);
    expect(rgb([x], { time: 92, cueAge: 0, audio })).toEqual(reference);
    expect(rgb([{ ...x, cueAge: 0.6 }], { audio })).not.toEqual(reference);
    expect(rgb([{ ...x, mix: 1 }])).toEqual(reference.map(() => 0));
  });

  it('keeps the outgoing impact wave moving across a single-step loop retrigger', () => {
    const cue = look(solid('#eeb833', { effect: 'impact' }));
    const { rgb } = desk(look(solid('#000000')), [
      fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 128 }),
    ]);
    const first = rgb([bus(cue, { time: 42, cueAge: 0.01 })]);
    const old = rgb([bus(cue, { time: 42, cueAge: 0.61 })]);
    expect(first).not.toEqual(old);
    const fade = bus(cue, { previous: cue, mix: 0.5, time: 42, cueAge: 0.01, previousAge: 0.61 });
    expect(rgb([fade])).toEqual(first.map((v, i) => Math.round((old[i] + v) / 2)));
  });

  it('composes stacked and direct views without reusing a previous fixture’s tail or mutating source cues', () => {
    const units = [1430, 1, 24, 777].map((n, i) =>
      fixture('strip', i % 2 ? 'wings' : 'truss', 0.3, 0.5, 0.8, { ledCount: n }),
    );
    const { render } = desk(look(solid('#555555')), units);
    const a = look(
      solid('#ff3100', { blend: 'add', target: 'truss', effect: 'cascade' }),
      solid('#000044', { effect: 'pixels' }),
    );
    const b = look(
      solid('#00aa00', { target: 'wings', level: 0.4, blend: 'screen' }),
      solid('#aabbcc', { effect: 'mirror' }),
    );
    const x = bus(a, { previous: b, mix: 0.25, time: 0.85 });
    const source = structuredClone(x);
    const standalone = (cue: Cue) => structuredClone(render([], { cue, time: x.time }).rgb);
    const incoming = standalone(a),
      outgoing = standalone(b);
    const frame = render([x]);
    for (const f of units) {
      const from = outgoing.get(f.id)!,
        to = incoming.get(f.id)!;
      expect(frame.rgb.get(f.id)).toEqual(from.map((v, i) => Math.round(v * 0.75 + to[i] * 0.25)));
    }
    expect(x).toEqual(source);
  });
});

describe('Executor movement and physical isolation', () => {
  it('keeps color-only focus intact, then blends motion by step, fader and priority only where targeted', () => {
    const key = fixture('moving_head', 'truss', 0.2, 0.1, 0.6, { zoom: 10 });
    const excluded = fixture('moving_head', 'wings', 0.7, 0.1, 0.5, { pan: -3 });
    const base = look(solid('#0000ff', { movement: 'hold' }));
    base.focus[key.id] = { pan: 20, tilt: 10 };
    const step = (pan: number) => ({
      ...look(solid('#ff0000', { target: 'truss', movement: 'hold', zoom: 30 })),
      focus: { [key.id]: { pan, tilt: 20 }, [excluded.id]: { pan: 150, tilt: 60 } },
    });
    const { render, engine } = desk(base, [key, excluded]);
    const x = bus(step(100), { previous: step(60), mix: 0.5, level: 0.5 });
    expect(render([x]).aim.get(key.id)).toMatchObject({ pan: 20, tilt: 10, zoom: 10 });
    expect(engine.outputAim.get(key.id)).toMatchObject({ pan: 20, tilt: 10, zoom: 10 });
    x.motion = true;
    expect(render([x]).aim.get(key.id)).toMatchObject({ pan: 50, tilt: 15, zoom: 20 });
    expect(engine.outputAim.get(excluded.id)).toMatchObject({ pan: -3, tilt: 0 });
    const override = bus(step(-30), { motion: true, blend: 'htp' });
    expect(render([x, override]).aim.get(key.id)?.pan).toBe(-30);
    expect(render([override, x]).aim.get(key.id)?.pan).toBe(25);
    expect(render([x], { blackout: true }).aim.get(key.id)?.pan).toBe(25);
    expect(engine.outputAim.get(key.id)?.pan).toBe(25);
    const release = { ...x, cue: look(solid('#00ff00', { target: 'floor' })) };
    expect(render([release]).aim.get(key.id)?.pan).toBe(30);
  });

  it('separates house motion and physical drives during fader changes and after release', () => {
    const head = fixture('moving_head', 'truss', 0.15, 0.1, 0.9, { pan: 9, tilt: 15 });
    const { render, engine } = desk(look(solid('#ffffff')), [head]);
    const house = bus(look(solid('#00ffff', { movement: 'canopy', travel: 0.95 })), {
      motion: true,
      time: 2,
    });
    const frame = render([house], { motionTime: 10 });
    expect(frame.aim.get(head.id)).not.toMatchObject({ pan: 9, tilt: 15 });
    for (const [i, level] of [1, 0.8, 0.3, 0].entries()) {
      render([{ ...house, level, time: 2 + i / 10 }], { motionTime: 10.1 + i / 10 });
      expect(engine.outputAim.get(head.id)).toMatchObject({ pan: 9, tilt: 15 });
    }
  });

  it('translates the mixed pan into motor tilt only after blending a rolled batten', () => {
    const f = fixture('strip', 'wings', 0.5, 0.5, 0.5, { optic: 'batten', rotation: -90, pan: 10, tilt: 15 });
    const { engine, render } = desk(look(solid('#ffffff')), [f]);
    const cue = look(solid('#ffffff'));
    cue.focus[f.id] = { pan: 70, tilt: 0 };
    const result = render([bus(cue, { motion: true, level: 0.5 })]);
    expect(result.aim.get(f.id)?.pan).toBe(40);
    expect(engine.outputAim.get(f.id)).toMatchObject({ pan: 0, tilt: -40 });
  });
});

describe('Large rig executor stress', () => {
  it.each(['amphitheatre', 'wall'])(
    'keeps every byte and output buffer stable with eight overlapping fades on %s',
    (template) => {
      const fixtures = createShow(template).fixtures;
      const { render } = desk(look(solid('#000000')), fixtures);
      const frames = Array.from({ length: 8 }, () =>
        bus(look(solid('#301000')), {
          previous: look(solid('#000040')),
          mix: 0.5,
          level: 0.5,
          blend: 'add',
        }),
      );
      const first = new Map(render(frames).rgb);
      const again = render(frames).rgb;
      let pixels = 0;
      for (const f of fixtures) {
        const bytes = again.get(f.id)!;
        expect(bytes).toBe(first.get(f.id));
        expect(bytes.length).toBe(f.ledCount * 3);
        expect(bytes.every((v, i) => v === [96, 32, 128][i % 3])).toBe(true);
        pixels += bytes.length / 3;
      }
      if (template === 'wall') expect(pixels).toBe(200000);
      else expect(fixtures.length).toBe(400);
    },
  );
});
