import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { nextRecall } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { framePreset } from '../framing';
import { validateShow, mergeRig, type Cue } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { createShow, fixture, makeLayer } from '../presets';
import {
  fixtureTiming,
  individualWindow,
  transitionPixels,
  validateTransition,
  type Transition,
  type Window,
} from '../transition';

const window = (start: number, end: number, ease: Window['ease'] = 'linear'): Window => ({
  start,
  end,
  ease,
});
const snap = window(0, 0);
const hold = window(0, 1, 'hold');
const rise = window(0, 0.5);
const a = fixture('moving_head', 'truss', 0.7, 0.3, 0.4, { id: 'a' });
const b = fixture('moving_head', 'truss', 1, 0.3, 0.4, { id: 'b', dmxChannel: 9 });
function prepare() {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  show.fixtures = structuredClone([a, b]);
  const cues: Cue[] = ['#400000', '#0000ff', '#00ff00'].map((color, i) => ({
    name: color,
    id: 'c' + i,
    notes: '',
    time: i * 5,
    fade: 2,
    layers: [
      makeLayer({
        effect: 'solid',
        level: 1,
        signal: 'off',
        movement: 'hold',
        colors: [color, color, color],
        zoom: i ? 40 : 8,
        iris: i ? 1 : 0.25,
        frost: i ? 0.75 : 0.25,
        gobo: i ? 'bars' : 'dots',
        framing: framePreset(i ? 'diamond' : 'open'),
      }),
    ],
    focus: { a: { pan: 90 * i, tilt: 40 * i }, b: { pan: 60 * i, tilt: 30 * i } },
  }));
  show.cues = cues;
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const run = (mix: number, p: Partial<Playback> = {}) =>
    engine.render({
      show,
      previous: cues[0],
      cue: cues[1],
      mix,
      time: 1,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...p,
    });
  return { show, cues, engine, run };
}

describe('Individual fixture timing data', () => {
  it('resolves the most specific timing and inherits only its own family', () => {
    const plan: Transition = {
      up: snap,
      position: snap,
      beam: snap,
      individual: { a: { position: rise, beam: hold, tilt: hold, framing: snap } },
    };
    expect(individualWindow(plan, 'a', 'pan')).toBe(rise);
    expect(individualWindow(plan, 'a', 'tilt')).toBe(hold);
    expect(individualWindow(plan, 'a', 'iris')).toBe(hold);
    expect(individualWindow(plan, 'a', 'gobo')).toBe(hold);
    expect(individualWindow(plan, 'a', 'framing')).toBe(snap);
    expect(individualWindow(plan, 'a', 'up')).toBeUndefined();
    expect(individualWindow(plan, 'b', 'pan')).toBeUndefined();
    expect(individualWindow(plan, 'constructor', 'pan')).toBeUndefined();
  });
  it('accepts only non-empty, known fixture rows with inert data and valid windows', () => {
    const ids = new Set(['a', 'constructor', '__proto__']);
    const accessor = Object.defineProperty({}, 'pan', {
      enumerable: true,
      get() {
        throw Error('getter executed');
      },
    });
    for (const individual of [
      null,
      [],
      {},
      { a: {} },
      { foo: { up: rise } },
      { '': { up: rise } },
      { '  ': { up: rise } },
      { 'a\n': { up: rise } },
      { constructor: { pan: rise } },
      { ['__proto__']: { pan: rise } },
      { a: accessor },
      { a: { constructor: rise } },
      { a: [] },
      { a: { wheel: snap } },
      { a: { gobo: { ...snap, spin: 1 } } },
      { a: { pan: window(0.5, 0.25) } },
      { a: { iris: window(0.5, Infinity) } },
      { a: { frost: { ...rise, ease: 'jump' } } },
      { a: { [Symbol('x')]: rise } },
    ])
      expect(() => validateTransition({ individual }, ids)).toThrow(/transition/i);
    expect(() => validateTransition({ individual: { a: { pan: rise } } }, ids)).not.toThrow();
    expect(() => validateTransition({ individual: { ['a'.repeat(129)]: { pan: rise } } })).toThrow(
      /transition/i,
    );
  });
  it('checks IDs on native show and executor restores and trims dropped fixtures without touching history', () => {
    const { show, cues } = prepare();
    cues[1].transition = { individual: { a: { iris: rise }, b: { pan: hold } } };
    cues[2].transition = { individual: { b: { beam: snap } } };
    show.executors = [makeExecutor(1, cues)];
    const restored = validateShow(JSON.parse(JSON.stringify(show)));
    expect(restored.cues[1].transition).toEqual(cues[1].transition);
    const trimmed = validateShow(mergeRig(restored, [a]));
    expect(trimmed.cues[1].transition).toEqual({ individual: { a: { iris: rise } } });
    expect(trimmed.executors![0].steps[2].transition).toBeUndefined();
    expect(restored.cues[2].transition).toEqual(cues[2].transition);
    restored.fixtures = [a];
    expect(() => validateShow(restored)).toThrow(/transition/i);
    restored.cues = trimmed.cues;
    expect(() => validateShow(restored)).toThrow(/transition/i);
  });
});
describe('Individual timings during playback', () => {
  it('uses absolute cue time for only the requested attributes and sends matching pan, tilt and dimmer bytes', () => {
    const { show, engine, cues, run } = prepare();
    cues[1].transition = {
      order: 'left',
      stagger: 0.5,
      groups: { truss: { start: 0.6, end: 1 } },
      individual: {
        a: {
          position: snap,
          tilt: hold,
          beam: snap,
          zoom: rise,
          frost: hold,
          framing: rise,
          gobo: hold,
          up: rise,
          color: snap,
        },
      },
    };
    const frame = run(0.25);
    const expected = {
      pan: 90,
      tilt: 0,
      zoom: 24,
      iris: 1,
      frost: 0.25,
      gobo: 'dots',
      framing: { rotation: 22.5 },
    };
    expect(frame.aim.get('a')).toMatchObject(expected);
    expect(engine.outputAim.get('a')).toMatchObject(expected);
    expect(engine.outputAim.get('b')).toMatchObject({
      pan: 0,
      tilt: 0,
      zoom: 8,
      iris: 0.25,
      frost: 0.25,
      gobo: 'dots',
    });
    expect([...frame.rgb.get('a')!]).toEqual([0, 0, 160]);
    expect([...frame.rgb.get('b')!]).toEqual([64, 0, 0]);
    const patch = buildPatch(show.fixtures);
    const bytes = encodeDmx(patch, frame.rgb, false, engine.outputAim);
    const offset = patch.rows[0].spans[0].offset;
    expect([...bytes.slice(offset, offset + 8)]).toEqual([191, 255, 128, 0, 160, 0, 0, 255]);
    expect([...bytes.slice(offset + 8, offset + 16)]).toEqual([128, 0, 128, 0, 64, 255, 0, 0]);
    expect(run(0.8).aim.get('a')).toMatchObject({ tilt: 0, gobo: 'dots' });
    expect(run(1).aim.get('a')).toMatchObject({ tilt: 40, gobo: 'bars' });
  });
  it('overrides a strip lane without removing pixel travel from the others', () => {
    const strip = fixture('strip', 'truss', 0.5, 0.5, 0.5, { id: 's', ledCount: 3 });
    const timing = (plan: Transition) =>
      fixtureTiming({ order: 'left', stagger: 0.5, ...plan }, 0.5, strip, 0, 1);
    const red = { bytes: Uint8Array.from([64, 0, 0, 64, 0, 0, 64, 0, 0]) };
    const blue = { bytes: Uint8Array.from([0, 0, 255, 0, 0, 255, 0, 0, 255]) };
    const result = new Float64Array(9);
    const override = timing({ individual: { s: { up: snap } } });
    transitionPixels(result, 3, blue, red, override);
    expect([...result]).toEqual([0, 0, 255, 255, 0, 255, 255, 0, 0]);
    transitionPixels(result, 3, blue, undefined, override);
    expect([...result]).toEqual([0, 0, 255, 0, 0, 255, 0, 0, 255]);
    transitionPixels(result, 3, undefined, blue, override);
    expect([...result]).toEqual([0, 0, 0, 0, 0, 127.5, 0, 0, 255]);
    transitionPixels(result, 3, red, blue, timing({ individual: { s: { color: snap } } }));
    expect([...result]).toEqual([64, 0, 0, 159.5, 0, 0, 255, 0, 0]);
  });
  it('preserves a shared RGB crossfade when transferring matching individual windows', () => {
    const { cues, run } = prepare();
    cues[1].transition = { groups: { truss: { start: 0, end: 0.5 } } };
    const expected = run(0.25).rgb.get('a')!.slice();
    expect([...expected]).toEqual([32, 0, 128]);
    cues[1].transition = { individual: { a: { color: rise, up: { ...rise }, down: { ...rise } } } };
    expect(run(0.25).rgb.get('a')).toEqual(expected);
    cues[1].transition.up = rise;
    expect([...run(0.25).rgb.get('a')!]).toEqual([160, 0, 160]);
  });
  it('uses the captured pose and visible RGB when GO interrupts an individually timed look', () => {
    const { cues, run } = prepare();
    cues[1].transition = { individual: { a: { tilt: snap, frost: hold, up: rise, color: snap } } };
    cues[2].transition = { individual: { a: { pan: hold, tilt: rise, color: hold } } };
    const first = nextRecall();
    const prev = run(0.25, { recall: first });
    const saved = structuredClone(prev.aim.get('a'));
    const rgb = prev.rgb.get('a')!.slice();
    const next = { cue: cues[2], previous: cues[1], recall: nextRecall(first) };
    const entry = run(0, next);
    expect(entry.aim.get('a')).toEqual(saved);
    expect(entry.rgb.get('a')).toEqual(rgb);
    const during = run(0.25, next);
    expect(during.aim.get('a')).toMatchObject({ pan: 22.5, tilt: 60 });
    expect(during.rgb.get('a')![1]).toBe(0);
  });
  it('scales individual clocks with playback fader while entering or leaving the executor mask', () => {
    const { cues, run, engine } = prepare();
    cues[1].layers[0].mask = ['a'];
    cues[2].layers[0].mask = ['b'];
    cues[2].transition = {
      individual: { a: { pan: hold, tilt: snap, down: hold }, b: { pan: snap, tilt: hold, up: snap } },
    };
    const step = {
      cue: cues[2],
      previous: cues[1],
      mix: 0.25,
      level: 0.5,
      blend: 'replace' as const,
      motion: true,
      time: 0,
      cueAge: 0.5,
    };
    const frame = run(1, { cue: cues[0], previous: undefined, executors: [step] });
    expect(engine.outputAim.get('a')).toMatchObject({ pan: 45, tilt: 0 });
    expect(engine.outputAim.get('b')).toMatchObject({ pan: 60, tilt: 0 });
    expect([...frame.rgb.get('a')!]).toEqual([32, 0, 128]);
    expect([...frame.rgb.get('b')!]).toEqual([32, 128, 0]);
    run(1, { cue: cues[0], previous: undefined, executors: [{ ...step, motion: false }] });
    expect(engine.outputAim.get('b')).toMatchObject({ pan: 0, tilt: 0 });
  });
});
