import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { exportBundle, parseBundle } from '../bundleData';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import type { ExecutorFrame } from '../executors';
import { validateShow, type Cue, type Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { progress, waveRank, validateTransition, type Transition, type Window } from '../transition';

const lane = (start = 0, end = 1, ease: Window['ease'] = 'linear'): Window => ({ start, end, ease });
const snap = lane(0, 0);
const hold = lane(0, 1, 'hold');
const solid = (color: string, extra: Partial<Layer> = {}) =>
  makeLayer({ effect: 'solid', signal: 'off', colors: [color, color, color], level: 1, ...extra });
const look = (color: string, extra: Partial<Cue> = {}): Cue => ({
  id: 'a',
  name: 'Look',
  fade: 2,
  time: 0,
  notes: '',
  layers: [solid(color)],
  focus: {},
  ...extra,
});
const bus = (cue: Cue, extra: Partial<ExecutorFrame> = {}): ExecutorFrame => ({
  cue,
  mix: 1,
  level: 1,
  time: 1,
  cueAge: 1,
  blend: 'replace',
  motion: false,
  ...extra,
});
function desk(fixtures = [fixture('spot', 'center')]) {
  const show = createShow('blank');
  show.fixtures = fixtures;
  show.master = 1;
  const engine = new ShowEngine();
  engine.prepare(fixtures);
  const run = (previous: Cue | undefined, cue: Cue, mix: number, extra: Partial<Playback> = {}) =>
    engine.render({
      show,
      previous,
      cue,
      mix,
      time: 1,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
      ...extra,
    });
  const read = (...args: Parameters<typeof run>) => [...run(...args).rgb.values()].map((v) => [...v]);
  return { show, engine, run, read };
}

describe('transition data and timing', () => {
  it('rejects unsafe, unknown and malformed fields including nested fields', () => {
    const getter = Object.defineProperty({}, 'start', {
      enumerable: true,
      get() {
        throw Error('getter ran');
      },
    });
    for (const bad of [
      null,
      [],
      false,
      'hold',
      2,
      { macro: 'hidden' },
      { order: 'random' },
      { stagger: '0.4' },
      { stagger: -0.01 },
      { stagger: 0.9001 },
      { stagger: NaN },
      { up: null },
      { beam: [] },
      { position: getter },
      { up: lane(0.8, 0.7) },
      { color: { ...lane(), ease: 'bounce' } },
      { up: { ...snap, extra: 0 } },
      { down: lane(-1, 0) },
      { beam: lane(0, Infinity) },
      { position: { start: 0, end: 1 } },
      { groups: [] },
      { groups: { all: { start: 0, end: 1 } } },
      { groups: { center: lane() } },
      { groups: { floor: { start: 0, end: 1.1 } } },
      JSON.parse('{"groups":{"__proto__":{"start":0,"end":1}}}'),
    ])
      expect(() => validateTransition(bad)).toThrow(/transition/i);
    for (const valid of [
      {},
      { order: 'edges', stagger: 0.9, up: snap, groups: { truss: { start: 1, end: 1 } } },
    ])
      expect(() => validateTransition(valid)).not.toThrow();
  });

  it('round-trips through native shows, ranges and independent executor snapshots', () => {
    const { show } = desk();
    const transition: Transition = {
      order: 'center',
      stagger: 0.32,
      color: lane(0.2, 0.75, 'out'),
      beam: hold,
    };
    show.cues = [look('#000000'), look('#ff0000', { transition, id: 'b', time: 3 })];
    show.executors = [makeExecutor(1, show.cues)];
    expect(validateShow(JSON.parse(JSON.stringify(show))).cues[1].transition).toEqual(transition);
    for (const kind of ['show', 'cues', 'playbacks'] as const) {
      const b = parseBundle(exportBundle(show, kind));
      if (b.kind === 'show' || b.kind === 'cues') expect(b.cues[1].transition).toEqual(transition);
      if (b.kind === 'show' || b.kind === 'playbacks') {
        const copy = b.executors![0].steps[1].transition!;
        expect(copy).toEqual(transition);
        copy.stagger = 1;
        expect(() => parseBundle(JSON.stringify(b))).toThrow(/transition/i);
      }
    }
    show.executors[0].steps[1].transition!.color!.end = -1;
    expect(() => validateShow(show)).toThrow(/transition/i);
    expect(transition.color!.end).toBe(0.75);
  });

  it('defines lane endpoints, curves, hard cuts and the seven orderings', () => {
    expect(progress(undefined, -1)).toBe(0);
    expect(progress(undefined, 3)).toBe(1);
    expect(progress(lane(0.25, 0.75), 0.375)).toBe(0.25);
    expect(progress(lane(0, 1, 'smooth'), 0.25)).toBe(0.15625);
    expect(progress(lane(0, 1, 'in'), 0.25)).toBe(0.0625);
    expect(progress(lane(0, 1, 'out'), 0.25)).toBe(0.4375);
    expect(progress(hold, 0.999)).toBe(0);
    expect(progress(hold, 1)).toBe(1);
    expect(progress(snap, 0)).toBe(1);
    expect(progress(lane(0.5, 0.5), 0.5)).toBe(1);
    expect(waveRank('together', 0.25, 1)).toBe(0);
    expect(waveRank('left', 0.25, 1)).toBe(0.25);
    expect(waveRank('right', 0.25, 1)).toBe(0.75);
    expect(waveRank('center', 0.5, 1)).toBe(0);
    expect(waveRank('edges', 0.5, 1)).toBe(1);
    expect(waveRank('forward', 0.25, 1)).toBe(1);
    expect(waveRank('reverse', 0.25, 1)).toBe(0);
  });
});

describe('transition renderer', () => {
  it('keeps the classic RGB mix for untimed cues and pose-only edits', () => {
    const { read } = desk();
    const old = look('#ff0000', { transition: { color: hold } });
    for (const transition of [
      undefined,
      {},
      { position: snap },
      { stagger: 0.9, order: 'together' as const },
    ]) {
      const next = look('#0000ff', { transition });
      expect(read(old, next, 0.5)).toEqual([[128, 0, 128]]);
      expect(read(undefined, next, 0)).toEqual([[0, 0, 255]]);
    }
  });

  it('decouples level from chromaticity on rising, falling and black endpoints', () => {
    const { read } = desk();
    const transition: Transition = { up: snap, down: hold, color: lane() };
    const high = look('#ff0000', { transition });
    const low = look('#000040', { transition });
    const black = look('#000000', { transition });
    expect(read(high, low, 0.5)).toEqual([[255, 0, 255]]);
    expect(read(low, high, 0.25)).toEqual([[85, 0, 255]]);
    expect(read(low, high, 0)).toEqual([[0, 0, 255]]);
    expect(read(black, high, 0)).toEqual([[255, 0, 0]]);
    expect(read(high, black, 0.99)).toEqual([[255, 0, 0]]);
    expect(read(high, black, 1)).toEqual([[0, 0, 0]]);
    expect(read(black, black, 0.5)).toEqual([[0, 0, 0]]);
  });

  it('computes independent rise and fall decisions across pixels inside one fixture', () => {
    const strip = fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 120 });
    const { read } = desk([strip]);
    const old = look('#ffffff', { layers: [solid('#ffffff', { effect: 'pulse', speed: 0, spread: 1 })] });
    const next = look('#008000', { transition: { up: snap, down: hold, color: snap } });
    const row = read(old, next, 0.5)[0];
    expect(row.slice(0, 3)).toEqual([0, 255, 0]);
    expect(row.slice(180, 183)).toEqual([0, 128, 0]);
  });

  it('maps single-strip waves at full LED resolution in both directions', () => {
    const strip = fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 120 });
    const { read } = desk([strip]);
    const old = look('#000000');
    for (const order of ['left', 'right', 'forward', 'reverse', 'edges', 'center'] as const) {
      const next = look('#ff0000', { transition: { order, stagger: 0.5 } });
      const row = read(old, next, 0.5)[0];
      for (let i = 0; i < 120; i++) {
        const rank = waveRank(order, i / 119, i / 119);
        expect(row[i * 3], order).toBe(Math.round(255 * (1 - rank)));
      }
    }
  });

  it('uses the first slot of a staggered window on a single conventional fixture', () => {
    const { read } = desk();
    const next = look('#ffffff', { transition: { order: 'forward', stagger: 0.5 } });
    expect(read(look('#000000'), next, 0.25)).toEqual([[128, 128, 128]]);
  });

  it('composes group then wave then lane and gates snaps before the group or fixture starts', () => {
    const { read } = desk([
      fixture('spot', 'truss', 0),
      fixture('spot', 'truss', 1),
      fixture('spot', 'rim', 0.5),
    ]);
    const old = look('#000000');
    const transition: Transition = {
      order: 'left',
      stagger: 0.5,
      up: lane(0.25, 0.75),
      groups: { truss: { start: 0.25, end: 0.75 }, rim: { start: 0.5, end: 0.5 } },
    };
    const next = look('#ffffff', { transition });
    const levels = (t: number) => read(old, next, t).map((v) => v[0]);
    expect(levels(0.375)).toEqual([128, 0, 0]);
    expect(levels(0.5)).toEqual([255, 0, 255]);
    expect(levels(0.625)).toEqual([255, 128, 255]);
    transition.up = snap;
    expect(levels(0)).toEqual([0, 0, 0]);
    expect(levels(0.25)).toEqual([255, 0, 0]);
    expect(levels(0.5)).toEqual([255, 255, 255]);
  });

  it('runs patch order over 400 fixtures, independent of X, masks and blackout', () => {
    const fixtures = Array.from({ length: 400 }, (_, i) => fixture('spot', 'center', 1 - i / 399));
    const { read } = desk(fixtures);
    const old = look('#000000');
    const next = look('#ff0000', { transition: { order: 'forward', stagger: 0.5 } });
    const levels = read(old, next, 0.5);
    for (let i = 0; i < fixtures.length; i++) expect(levels[i][0]).toBe(Math.round(255 * (1 - i / 399)));
    next.layers[0].mask = [fixtures[0].id, fixtures[200].id];
    expect(read(old, next, 0.5).filter(([v]) => v > 0)).toHaveLength(2);
    expect(
      read(old, next, 0.5, { blackout: true })
        .flat()
        .every((v) => !v),
    ).toBe(true);
    expect(
      read(old, next, 0.5, { solo: 'wings' })
        .flat()
        .every((v) => !v),
    ).toBe(true);
  });

  it('does not delay a snap one frame when composing decimal windows', () => {
    const { read } = desk([fixture('spot', 'truss', 0), fixture('spot', 'truss', 1)]);
    const previous = look('#000000');
    const transition: Transition = {
      up: snap,
      order: 'left',
      stagger: 0.5,
      groups: { truss: { start: 0.2, end: 0.8 } },
    };
    const next = look('#ffffff', { transition });
    expect(read(previous, next, 0.5 - 1e-8)[1]).toEqual([0, 0, 0]);
    expect(read(previous, next, 0.5)[1]).toEqual([255, 255, 255]);
  });

  it('grades both endpoints before lane timing and preserves headroom through executor and master', () => {
    const { read, show } = desk();
    const grade = (gain: number) => ({ all: { gain, saturation: 1, hue: 0 } });
    const old = look('#c80000', { balance: grade(2) });
    const next = look('#0000ff', { balance: grade(0.5), transition: { color: snap, down: hold } });
    show.master = 0.5;
    show.levels.center = 0.5;
    expect(read(old, next, 0.5)).toEqual([[0, 0, 100]]);
    expect(read(old, next, 0.5, { executors: [bus(look('#00c800'), { level: 0.5 })] })).toEqual([
      [0, 25, 50],
    ]);
  });

  it('keeps position, beam, color and the physical house focus independent', () => {
    const f = fixture('moving_head', 'truss', 0.7, 0.1, 0.4, { pan: 3, tilt: 10 });
    const { run, engine } = desk([f]);
    const old = look('#ff0000', { layers: [solid('#ff0000', { movement: 'hold', zoom: 8, gobo: 'iris' })] });
    const next = look('#00ff00', {
      focus: { [f.id]: { pan: 43, tilt: 50 } },
      layers: [solid('#00ff00', { movement: 'hold', zoom: 40, gobo: 'dots' })],
      transition: { position: lane(0, 0.5), beam: lane(0.5, 1), color: hold },
    });
    const on = run(old, next, 0.25);
    expect(on.aim.get(f.id)).toMatchObject({ pan: 23, tilt: 30, zoom: 8, gobo: 'iris' });
    expect([...on.rgb.get(f.id)!]).toEqual([255, 0, 0]);
    expect(run(old, next, 0.75).aim.get(f.id)).toMatchObject({ pan: 43, tilt: 50, zoom: 24, gobo: 'dots' });
    next.focus = {};
    next.layers[0].movement = 'canopy';
    expect(run(old, next, 0.75).aim.get(f.id)!.tilt).toBeGreaterThan(50);
    expect(engine.outputAim.get(f.id)).toMatchObject({ pan: 3, tilt: 10 });
  });
});

describe('timed executor steps', () => {
  it.each(['replace', 'add', 'htp', 'multiply'] as const)(
    'keeps uncovered fixtures transparent for %s',
    (blend) => {
      const fs = [0, 1, 2].map(() => fixture('spot', 'center'));
      const { read } = desk(fs);
      const base = look('#646464');
      const previous = look('#ff0000');
      previous.layers[0].mask = [fs[0].id];
      const cue = look('#0000ff');
      cue.layers[0].mask = [fs[1].id];
      const plain = bus(cue, { previous, mix: 0.5, level: 0.5, blend });
      const expected = read(undefined, base, 1, { executors: [plain] });
      cue.transition = { up: lane(0, 0.5), down: lane(0, 0.5) };
      expect(read(undefined, base, 1, { executors: [{ ...plain, mix: 0.25 }] })).toEqual(expected);
      expect(expected[2]).toEqual([100, 100, 100]);
    },
  );

  it('executes snaps on the GO frame with its own fader, grade and motion permission', () => {
    const f = fixture('moving_head', 'truss', 0.2, 0.3, 0.5, { pan: 10, tilt: 20 });
    const { run, engine } = desk([f]);
    const base = look('#000000');
    const previous = look('#ff0000', { focus: { [f.id]: { pan: 30, tilt: 20 } } });
    const next = look('#008000', {
      focus: { [f.id]: { pan: 70, tilt: 60 } },
      balance: { truss: { gain: 1.5, hue: 0, saturation: 1 } },
      transition: { color: snap, up: snap, down: snap, position: snap },
    });
    const step = bus(next, { previous, mix: 0, level: 0.5 });
    const frame = run(undefined, base, 1, { executors: [step] });
    expect([...frame.rgb.get(f.id)!]).toEqual([0, 96, 0]);
    expect(engine.outputAim.get(f.id)).toMatchObject({ pan: 10, tilt: 20 });
    run(undefined, base, 1, { executors: [{ ...step, motion: true }] });
    expect(engine.outputAim.get(f.id)).toMatchObject({ pan: 40, tilt: 40 });
  });
});

describe('large strip projection reuse', () => {
  it('matches full-resolution timed, graded, and simultaneous executor frames byte for byte', () => {
    const strip = fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 32768 });
    const { run } = desk([strip]);
    const old = look('#ff0000', {
      layers: [
        solid('#010abe', { effect: 'mirror', blend: 'screen' }),
        solid('#089dc2', { effect: 'pixels', blend: 'add' }),
        solid('#ff0102', { effect: 'fan' }),
      ],
      balance: { all: { gain: 1.3, saturation: 0.8, hue: 42 } },
    });
    const next = look('#0000ff', {
      layers: [
        solid('#8240ad', { effect: 'cascade', blend: 'screen' }),
        solid('#ccddef', { effect: 'vortex', blend: 'multiply' }),
        solid('#ffbc6a', { effect: 'rainbow' }),
      ],
      balance: { all: { gain: 1, saturation: 1, hue: 0 } },
    });
    // An additional transparent star field forces independent samples for every LED.
    const full = (cue: Cue): Cue => ({
      ...cue,
      layers: [solid('#ffffff', { effect: 'constellation', level: 0 }), ...cue.layers],
    });
    for (const timed of [false, true]) {
      if (timed)
        next.transition = { order: 'edges', stagger: 0.67, up: lane(), color: lane(0.1, 0.8, 'smooth') };
      for (const overlay of [false, true]) {
        const frame = (a: Cue, b: Cue) =>
          run(a, b, 0.44, {
            executors: overlay ? [bus(b, { previous: a, mix: 0.61, level: 0.6 })] : undefined,
          }).rgb.get(strip.id)!;
        const actual = frame(old, next).slice();
        const expected = frame(full(old), full(next));
        expect(actual.some((v) => v > 0)).toBe(true);
        expect(actual.findIndex((v, i) => v !== expected[i])).toBe(-1);
      }
    }
  });
});

// Opt-in CPU measurements. No browser, output device, audio capture or timing threshold.
if (import.meta.env.VITE_BENCH_TRANSITIONS === '1') {
  it('measures full frames, transitions, and concurrent executor fades', async () => {
    const { motionExample } = await import('../motionEdit');
    const { packageDemo } = await import('../patchDesk');
    const { balanceDemo } = await import('../balanceTools');
    const { preset } = await import('../timingPlan');
    for (const size of ['400 fixtures', '120 pixels', '250k single', '250k stacked']) {
      const stage = size === '400 fixtures';
      const show = stage ? motionExample(packageDemo(balanceDemo().show)) : createShow('strip120');
      if (size.startsWith('250k')) show.fixtures[0].ledCount = 250000;
      if (size === '250k single') for (const c of show.cues) c.layers = [c.layers[2]];
      const engine = new ShowEngine();
      engine.prepare(show.fixtures);
      const cue = show.cues[stage ? 8 : 1],
        previous = show.cues[stage ? 7 : 0];
      for (const mode of ['plain', 'timed', 'timed+executor']) {
        const durations: number[] = [];
        cue.transition = mode === 'plain' ? undefined : preset('bloom');
        for (let i = 0; i < 150; i++) {
          const t = i / 60,
            mix = (i % 100) / 100;
          const p: Playback = {
            show,
            cue,
            previous,
            mix,
            time: cue.time + t,
            cueAge: t,
            previousAge: t + 1.2,
            motionTime: t,
            audio: EMPTY_AUDIO_ANALYSIS,
            blackout: false,
          };
          if (mode === 'timed+executor')
            p.executors = [
              bus(cue, {
                previous,
                motion: true,
                time: t,
                cueAge: t * 0.33,
                previousAge: t * 0.33 + 1.2,
                level: 0.6,
                mix: 0.38,
              }),
            ];
          const start = performance.now();
          engine.render(p);
          if (i >= 50) durations.push(performance.now() - start);
        }
        durations.sort((a, b) => a - b);
        console.log(size, mode, 'median / p95 ms', durations[50].toFixed(3), durations[94].toFixed(3));
      }
    }
  }, 60000);
}
