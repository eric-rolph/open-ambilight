import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { CueStack } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { auditionExecutor, PlaybackRack } from '../executorRuntime';
import { validateShow, type Cue } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { previewCue } from '../patchSample';
import { PlayerCore } from '../playerCore';
import { createShow, fixture, makeLayer } from '../presets';
import {
  cueDuration,
  fixtureTiming,
  partFor,
  transitionPixels,
  validateTransition,
  type CuePart,
  type Transition,
} from '../transition';

function part(extra: Partial<CuePart> = {}): CuePart {
  return {
    number: 1,
    name: 'Blue crossover',
    fixtures: ['a'],
    lanes: ['color'],
    delay: 2,
    duration: 2,
    ease: 'linear',
    ...extra,
  };
}

function rig() {
  const s = createShow('blank');
  s.master = s.levels.truss = 1;
  s.fixtures = [
    fixture('moving_head', 'truss', 0, 0.4, 0.5, { id: 'a' }),
    fixture('moving_head', 'truss', 1, 0.4, 0.5, { id: 'b', dmxChannel: 9 }),
  ];
  s.duration = 15;
  s.cues = ['#400000', '#0000ff', '#00ff00'].map((color, i): Cue => ({
    name: color,
    id: 'q' + i,
    notes: '',
    time: i * 5,
    fade: 1,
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
      }),
    ],
    focus: { a: { pan: 90 * i, tilt: 40 * i }, b: { pan: 60 * i, tilt: 30 * i } },
  }));
  const [first, cue, next] = s.cues;
  cue.transition = {
    parts: [
      part(),
      part({ number: 2, name: 'Slow arc', lanes: ['position'], delay: 1, duration: 2, ease: 'in' }),
      part({ number: 3, name: 'Reveal', lanes: ['iris', 'gobo'], delay: 2.5, duration: 0 }),
    ],
    individual: { a: { tilt: { start: 0.5, end: 1, ease: 'linear' } } },
  };
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  const run = (mix: number, p?: Partial<Playback>) =>
    engine.render({
      show: s,
      cue,
      previous: first,
      mix,
      time: cue.time + mix * cueDuration(cue),
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
      ...p,
    });
  return { s, first, cue, next, engine, run };
}

describe('Multipart programming', () => {
  it('allows one owner for each concrete attribute, resolving the full fixture and family', () => {
    const ids = new Set(['a', 'b']);
    const plan = {
      parts: [
        part({ lanes: ['pan', 'tilt', 'zoom'] }),
        part({ number: 99, lanes: ['position', 'beam'], fixtures: ['b'] }),
        part({ number: 3, lanes: ['frost', 'iris'] }),
      ],
    };
    validateTransition(plan, ids);
    expect(partFor(plan, 'a', 'pan')).toBe(plan.parts[0]);
    expect(partFor(plan, 'b', 'pan')).toBe(plan.parts[1]);
    expect(partFor(plan, 'b', 'framing')).toBe(plan.parts[1]);
    expect(partFor(plan, 'a', 'framing')).toBeUndefined();
    expect(partFor(plan, 'a', 'frost')).toBe(plan.parts[2]);
    expect(cueDuration({ fade: 9, transition: plan })).toBe(9);
    expect(cueDuration({ fade: 0, transition: plan })).toBe(4);
    for (const lanes of [
      ['pan', 'position'],
      ['tilt', 'tilt'],
      ['beam', 'framing'],
      ['beam', 'gobo'],
    ]) {
      expect(() => validateTransition({ parts: [{ ...part(), lanes }] })).toThrow(/distinct/i);
      expect(() =>
        validateTransition({
          parts: [
            { ...part(), lanes: [lanes[0]], fixtures: ['a', 'b'] },
            { ...part(), number: 2, lanes: [lanes[1]], fixtures: ['b'] },
          ],
        }),
      ).toThrow(/attribute/i);
    }
  });
  it('rejects extra fields, unknown IDs, non-finite times, accessors, duplicate and sparse lists', () => {
    const trap = Object.defineProperty(['a'], 0, {
      get() {
        throw Error('getter called');
      },
    });
    const ids = new Set(['a', 'constructor']);
    for (const parts of [[], new Array(100), [part(), part({ lanes: ['up'] })], {}, null])
      expect(() => validateTransition({ parts }, ids)).toThrow(/transition/i);
    for (const edit of [
      { number: 0 },
      { number: 100 },
      { number: 2.5 },
      { name: '' },
      { name: '   ' },
      { name: 'a\n' },
      { name: 'x'.repeat(65) },
      { duration: Infinity },
      { duration: NaN },
      { delay: -1 },
      { delay: 121 },
      { duration: 121 },
      { delay: '2' },
      { extra: true },
      { ease: 'snap' },
      { lanes: ['not-a-lane'] },
      { lanes: [] },
      { fixtures: trap },
      { fixtures: new Array(1) },
      { fixtures: [] },
      { fixtures: ['z'] },
      { fixtures: ['a', 'a'] },
      { fixtures: ['constructor'] },
      { fixtures: Object.assign(['a'], { foo: 1 }) },
    ])
      expect(() => validateTransition({ parts: [{ ...part(), ...edit }] }, ids)).toThrow(/transition/i);
    const { s, cue } = rig();
    const copy = validateShow(JSON.parse(JSON.stringify(s)));
    expect(copy.cues[1].transition).toEqual(cue.transition);
    copy.executors = [makeExecutor(1, copy.cues)];
    copy.executors[0].steps[1].transition!.parts![0].fixtures = ['gone'];
    expect(() => validateShow(copy)).toThrow(/fixture/i);
  });
});

describe('Multipart rendering', () => {
  it('keeps base fade speed and composes independent part curves with exact individual windows', () => {
    const { s, run, engine } = rig();
    const half = run(0.125); // elapsed 0.5 s, base is halfway
    expect([...half.rgb.get('a')!]).toEqual([160, 0, 0]);
    expect([...half.rgb.get('b')!]).toEqual([32, 0, 128]);
    expect(half.aim.get('b')).toMatchObject({ pan: 30, tilt: 15, zoom: 24 });
    expect(half.aim.get('a')).toMatchObject({ pan: 0, tilt: 0, zoom: 24, gobo: 'dots', iris: 0.25 });
    const middle = run(0.5);
    const expected = { pan: 22.5, tilt: 0, iris: 0.25, gobo: 'dots', frost: 0.75, zoom: 40 };
    expect(middle.aim.get('a')).toMatchObject(expected);
    expect(engine.outputAim.get('a')).toMatchObject(expected);
    expect([...middle.rgb.get('a')!]).toEqual([255, 0, 0]);
    expect([...middle.rgb.get('b')!]).toEqual([0, 0, 255]);
    const patch = buildPatch(s.fixtures);
    const offset = patch.rows[0].spans[0].offset;
    const bytes = encodeDmx(patch, middle.rgb, false, engine.outputAim);
    expect([...bytes.slice(offset, offset + 8)]).toEqual([143, 255, 128, 0, 255, 255, 0, 0]);
    expect(run(0.625).aim.get('a')).toMatchObject({ pan: 50.625, tilt: 20, gobo: 'bars', iris: 1 });
    expect([...run(0.75).rgb.get('a')!]).toEqual([255, 0, 255]);
    expect([...run(1).rgb.get('a')!]).toEqual([0, 0, 255]);
  });
  it('supports a base cut and a delayed snap, including an immediate individual key', () => {
    const { cue, run } = rig();
    cue.fade = 0;
    cue.transition = {
      parts: [
        part({ delay: 0.1 + 0.2, duration: 0 }),
        part({ number: 2, delay: 0.1 + 0.2, duration: 0.7, lanes: ['beam'] }),
      ],
      individual: { a: { iris: { start: 0, end: 0, ease: 'hold' } } },
    };
    expect([...run(0).rgb.get('a')!]).toEqual([255, 0, 0]);
    expect([...run(0).rgb.get('b')!]).toEqual([0, 0, 255]);
    expect(run(0.299999).aim.get('a')).toMatchObject({ iris: 0.25, pan: 90 });
    const edge = run(0.3);
    expect([...edge.rgb.get('a')!]).toEqual([0, 0, 255]);
    expect(edge.aim.get('a')).toMatchObject({ iris: 1, zoom: 8 });
    expect(run(0.65).aim.get('a')!.zoom).toBeCloseTo(24);
  });
  it('hits an interior snap on its exact timeline frame even near the 24-hour limit', () => {
    const { cue, run } = rig();
    const key = { start: 0, end: 0.5, ease: 'hold' } as const;
    cue.transition = {
      parts: [part({ delay: 0.1, duration: 0.2, lanes: ['color', 'up', 'pan', 'beam'] })],
      individual: { a: { pan: key, iris: key, color: key, up: key } },
    };
    for (const start of [15, 86200]) {
      const before = run(start + 0.199999 - start);
      expect(before.aim.get('a')).toMatchObject({ pan: 0, iris: 0.25 });
      expect([...before.rgb.get('a')!]).toEqual([64, 0, 0]);
      const edge = run(start + 0.2 - start);
      expect(edge.aim.get('a')).toMatchObject({ pan: 90, iris: 1 });
      expect([...edge.rgb.get('a')!]).toEqual([0, 0, 255]);
    }
  });
  it('keeps family windows relative to each child clock, even after live in-place edits', () => {
    const { cue, run } = rig();
    const turn = part({ lanes: ['pan'], delay: 2, duration: 2, ease: 'hold' });
    cue.transition = {
      parts: [turn],
      individual: { a: { position: { start: 0, end: 0.5, ease: 'linear' } } },
    };
    expect(run(0.625).aim.get('a')).toMatchObject({ pan: 45, tilt: 40 });
    turn.delay = 0;
    turn.duration = 4;
    turn.lanes = ['tilt'];
    expect(run(0.25).aim.get('a')).toMatchObject({ pan: 90, tilt: 20 });
    turn.fixtures[0] = 'b';
    const changed = run(0.25);
    expect(changed.aim.get('a')).toMatchObject({ pan: 90, tilt: 40 });
    expect(changed.aim.get('b')).toMatchObject({ pan: 60, tilt: 0 });
    expect(partFor(cue.transition, 'b', 'tilt')).toBe(turn);
  });
  it('keeps the pixel wave on the part clock after the base has finished', () => {
    const strip = fixture('strip', 'truss', 0.5, 0.5, 0.5, { id: 'a', ledCount: 3 });
    const plan: Transition = { order: 'left', stagger: 0.5, parts: [part()] };
    const red = { bytes: Uint8Array.from([64, 0, 0, 64, 0, 0, 64, 0, 0]) };
    const blue = { bytes: Uint8Array.from([0, 0, 255, 0, 0, 255, 0, 0, 255]) };
    const pixels = new Float64Array(9);
    const timing = () => fixtureTiming(plan, 0.75, strip, 0, 1, 1);
    transitionPixels(pixels, 3, blue, red, timing());
    expect([...pixels]).toEqual([0, 0, 255, 255, 0, 255, 255, 0, 0]);
    plan.parts![0].lanes = ['up', 'down'];
    transitionPixels(pixels, 3, blue, undefined, timing());
    expect([...pixels]).toEqual([0, 0, 255, 0, 0, 127.5, 0, 0, 0]);
    transitionPixels(pixels, 3, undefined, red, timing());
    expect([...pixels]).toEqual([0, 0, 0, 32, 0, 0, 64, 0, 0]);
    plan.individual = { a: { up: { start: 0.5, end: 1, ease: 'linear' } } };
    transitionPixels(pixels, 3, blue, undefined, timing());
    expect([...pixels]).toEqual(Array(9).fill(0));
    const snap: Transition = {
      order: 'left',
      stagger: 0.5,
      parts: [part({ delay: 0.1, duration: 0.2, lanes: ['color'], ease: 'hold' })],
    };
    transitionPixels(pixels, 3, blue, red, fixtureTiming(snap, 86200.2 - 86200, strip, 0, 1, 1));
    expect(pixels[2]).toBeGreaterThan(0);
    expect(pixels[0]).toBe(0);
    expect(pixels[5]).toBe(0);
  });
});

describe('Multipart performance clocks', () => {
  it('waits for the longest part on Follow, scales with rate, and respects Finish', () => {
    const { s, next, cue } = rig();
    next.trigger = { kind: 'follow', value: 0.5 };
    const stack = new CueStack(s.cues);
    cue.transition!.parts![0].duration = 30; // Running stack keeps its trigger snapshot.
    stack.go(0, 1);
    stack.setRate(2);
    expect(stack.remaining).toBe(2.25);
    expect(stack.tick(2000, 120)).toBe(false);
    expect(stack.mix).toBe(1);
    expect(stack.tick(2250, 120)).toBe(true);
    stack.go(2500, 1);
    stack.tick(3000, 120);
    expect(stack.mix).toBe(0.25);
    expect(stack.finish()).toBe(true);
    expect(stack.remaining).toBe(0.25);
    expect(stack.tick(3250, 120)).toBe(true);
  });
  it('interrupts a part after base completion using only the last displayed mixed look', () => {
    const { s, cue, next, run } = rig();
    const stack = new CueStack(s.cues);
    stack.go(0, 1);
    stack.tick(2500, 120);
    const prior = run(stack.mix, { recall: stack.recall });
    const held = structuredClone(prior.aim.get('a'));
    const pixels = prior.rgb.get('a')!.slice();
    stack.go(2500, 2);
    expect(stack.recall.interrupted).toBe(true);
    const entry = run(stack.mix, { previous: cue, cue: next, recall: stack.recall });
    expect(entry.aim.get('a')).toEqual(held);
    expect(entry.rgb.get('a')).toEqual(pixels);
    stack.tick(3000, 120);
    expect(run(stack.mix, { previous: cue, cue: next, recall: stack.recall }).aim.get('a')).toMatchObject({
      pan: 115.3125,
      tilt: 50,
    });
  });
  it('uses the same cue on a manual executor and scales a compressed chase to fit its beat', () => {
    const { first, cue, run } = rig();
    const x = makeExecutor(1, [first, cue]);
    x.motion = true;
    const rack = new PlaybackRack();
    rack.change(x, 'go', 0, 120);
    rack.change(x, 'go', 1, 120);
    const manual = rack.advance(3.5, 120);
    expect(manual[0].mix).toBe(0.625);
    // Gobo rotation follows the executor's own clock even at equal cue mix.
    const expected = structuredClone(run(0.625, { time: manual[0].time }));
    const manualLook = run(1, { cue: first, previous: undefined, executors: manual });
    expect(manualLook.aim).toEqual(expected.aim);
    expect(manualLook.rgb).toEqual(expected.rgb);
    x.mode = 'loop';
    const chase = auditionExecutor(x, 120, 0.5 + 0.625 * 0.5);
    expect(chase.mix).toBe(0.625);
    const chaseExpected = structuredClone(run(0.625, { time: chase.time }));
    const spedUp = run(1, { cue: first, previous: undefined, executors: [chase] });
    expect(spedUp.aim).toEqual(chaseExpected.aim);
    expect(spedUp.rgb).toEqual(expected.rgb);
  });
  it('agrees on patch samples, Player timeline seeks, and stack output during a long tail', () => {
    const { s } = rig();
    const patch = buildPatch(s.fixtures);
    const offset = patch.rows[0].spans[0].offset;
    const preview = previewCue(s, patch, 1, 3 / 5, false, 1);
    expect([...preview.slice(4, 8)]).toEqual([255, 255, 0, 255]);
    const timeline = new PlayerCore(s, 'timeline', () => EMPTY_AUDIO_ANALYSIS);
    timeline.command('seek', 0, 8);
    timeline.command('go', 0);
    const frame = timeline.tick(0);
    expect(timeline.status().mix).toBe(0.75);
    expect(encodeDmx(patch, frame.rgb, false, frame.aim).slice(offset, offset + 16)).toEqual(
      preview.slice(0, 16),
    );
    timeline.command('seek', 10, 6);
    expect([...timeline.tick(10).rgb.get('a')!]).toEqual([255, 0, 0]);
    const stack = new PlayerCore(s, 'stack', () => EMPTY_AUDIO_ANALYSIS);
    stack.command('load', 0, 2);
    stack.command('go', 0);
    const step = stack.tick(3000);
    expect(stack.status().mix).toBe(0.75);
    expect(encodeDmx(patch, step.rgb, false, step.aim).slice(offset, offset + 16)).toEqual(
      preview.slice(0, 16),
    );
  });
});
