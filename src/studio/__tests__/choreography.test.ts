import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { moves, effects, validateShow, type Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { sampleChoreography, validateChoreography, type Choreography, type Keyframe } from '../choreography';
import { isHousePath } from '../aerial';
import { touringModes, zoomRange } from '../touring';

const initial: Keyframe = { at: 0, ease: 'linear' };
const last: Keyframe = { at: 4, ease: 'smooth' };
function track(plus: Partial<Choreography> = {}): Choreography {
  return { beats: 4, loop: true, keys: [{ ...initial }, { ...last }], ...plus };
}
function rehearsal(options: Partial<Layer> = {}) {
  const show = createShow('blank');
  const strip = fixture('strip', 'center', 0.5, 0.5, 0.4, { ledCount: 120 });
  const head = fixture('moving_head', 'truss', 0.26, 0.05, 0.73, { pan: -8, tilt: 32 });
  show.fixtures = [strip, head];
  show.bpm = 120;
  show.master = 1;
  show.levels.center = show.levels.truss = 1;
  const layer = makeLayer({
    effect: 'solid',
    colors: ['#ff0000', '#00ff00', '#0000ff'],
    signal: 'off',
    level: 1,
    travel: 0.8,
    speed: 1,
    phase: 0.2,
    spread: 0.6,
    movement: 'circle',
    choreography: track(),
    ...options,
  });
  const cue = { ...show.cues[0], layers: [layer], focus: {} };
  show.cues = [cue];
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const frame = (time: number, extra: Partial<Playback> = {}) => {
    const out = engine.render({
      cue,
      show,
      time,
      blackout: false,
      mix: 1,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...extra,
    });
    return {
      pixels: [...out.rgb.get(strip.id)!],
      aim: { ...out.aim.get(head.id)! },
      motor: { ...engine.outputAim.get(head.id)! },
    };
  };
  return { show, layer, frame, head, cue };
}

describe('layer keyframe contract', () => {
  it('rejects invalid durations, clocks, segment order, interpolation, and parameter bounds', () => {
    for (const value of [
      null,
      [],
      {},
      track({ beats: 0.124 }),
      track({ beats: 1025 }),
      track({ beats: NaN }),
      track({ loop: 1 as any }),
      track({ keys: [] }),
      track({ keys: [initial] }),
      track({ keys: [{ ...initial, at: 0.1 }, last] }),
      track({ keys: [initial, { ...last, at: 3 }] }),
      track({ keys: [initial, initial, last] }),
      track({ keys: [initial, { ...initial, at: 3 }, { ...initial, at: 2 }, last] }),
      track({ keys: [...Array.from({ length: 32 }, (_, i) => ({ ...initial, at: i / 8 })), last] }),
      { ...track(), enable: true },
      ...[
        { level: 1.1 },
        { travel: -0.1 },
        { spread: Infinity },
        { zoom: 1.99 },
        { zoom: 61 },
        { phase: NaN },
        { hue: 181 },
        { hue: -180.1 },
        { at: '0' },
        { ease: 'bounce' },
        { ease: undefined },
        { level: null },
        { unknown: true },
      ].map((wrong) => track({ keys: [{ ...initial, ...wrong } as Keyframe, last] })),
    ])
      expect(() => validateChoreography(value)).toThrow();
    expect(() =>
      validateChoreography(
        track({
          beats: 0.125,
          keys: [
            { ...initial, hue: -180, zoom: 60 },
            { ...last, at: 0.125, level: 0, hue: 180, zoom: 2 },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateChoreography(track({ beats: 1024, keys: [initial, { ...last, at: 1024 }] })),
    ).not.toThrow();
  });

  it('validates imported cues and executor steps and round-trips the original show', () => {
    const { show, layer, cue } = rehearsal();
    expect(validateShow(JSON.parse(JSON.stringify(show)))).toEqual(show);
    const bad = { ...layer, choreography: track({ keys: [{ ...initial, zoom: 1 }, last] }) };
    const step = { ...cue, layers: [bad] };
    expect(() => validateShow({ ...show, cues: [step] })).toThrow(/zoom/);
    expect(() =>
      validateShow({
        ...show,
        executors: [
          {
            steps: [step],
            id: 'x',
            name: 'Motion',
            slot: 1,
            mode: 'loop',
            blend: 'htp',
            level: 1,
            beat: 2,
            motion: true,
            attack: 0,
            release: 0,
            exclusive: 0,
          },
        ],
      }),
    ).toThrow(/zoom/);
  });
  it('applies outgoing easing and falls back to the layer separately at each key', () => {
    const layer = makeLayer({
      level: 0.32,
      travel: 0.4,
      spread: 0.8,
      phase: 0.3,
      zoom: 10,
      choreography: track({
        keys: [
          { ...initial, level: 0.5, hue: -90 },
          { at: 1, ease: 'smooth', phase: 0.7, hue: 90 },
          { at: 3, ease: 'hold', travel: 0.8, spread: 0.6, zoom: 50, level: 0.25 },
          { ...last, level: 0 },
        ],
        loop: false,
      }),
    });
    const original = structuredClone(layer);
    expect(sampleChoreography(layer, -1)).toEqual({
      level: 0.5,
      hue: -90,
      travel: 0.4,
      phase: 0.3,
      spread: 0.8,
      zoom: 10,
      iris: 1,
      frost: 0,
    });
    expect(sampleChoreography(layer, 0.5)).toMatchObject({ level: 0.75, hue: 0, phase: 0.5 });
    expect(sampleChoreography(layer, 1.5).zoom).toBeCloseTo(16.25);
    expect(sampleChoreography(layer, 3.99)).toMatchObject({
      level: 0.25,
      travel: 0.8,
      zoom: 50,
      spread: 0.6,
    });
    expect(sampleChoreography(layer, 4)).toEqual({
      level: 0,
      travel: 0.4,
      phase: 0.3,
      zoom: 10,
      spread: 0.8,
      hue: 0,
      iris: 1,
      frost: 0,
    });
    expect(sampleChoreography(layer, 400)).toEqual(sampleChoreography(layer, 4));
    expect(layer).toEqual(original);
  });
  it('wraps exact fractional beat boundaries without a spurious hold', () => {
    const layer = makeLayer({
      choreography: track({
        beats: 0.3,
        keys: [
          { ...initial, level: 0 },
          { ...last, at: 0.3 },
        ],
      }),
    });
    expect(sampleChoreography(layer, 0.3).level).toBe(0);
    expect(sampleChoreography(layer, 166 * 0.3).level).toBe(0);
    expect(sampleChoreography(layer, 0.45).level).toBeCloseTo(0.5);
    layer.choreography!.keys[0].ease = 'hold';
    layer.choreography!.keys.splice(1, 0, { at: 0.1, ease: 'hold', level: 0.33 });
    expect(sampleChoreography(layer, 32000 * 0.3 + 0.1).level).toBe(0.33);
  });
});

describe('cue-relative beat clock', () => {
  it('applies hue offsets and intensity gains before group and master, without mutating linked values', () => {
    const { show, frame } = rehearsal({
      level: 0.8,
      choreography: track({ loop: false, keys: [initial, { ...last, hue: 120, level: 0.5, zoom: 25 }] }),
    });
    show.master = 0.5;
    show.levels.center = 0.5;
    const copy = structuredClone(show);
    expect(frame(0).pixels.slice(0, 3)).toEqual([51, 0, 0]);
    expect(frame(1).pixels.slice(0, 3)).toEqual([38, 38, 0]);
    expect(frame(2).pixels.slice(0, 3)).toEqual([0, 26, 0]);
    expect(frame(8).aim.zoom).toBe(25);
    expect(frame(8, { blackout: true }).pixels.every((v) => v === 0)).toBe(true);
    expect(show).toEqual(copy);
  });
  it('starts on GO, even when the track is elsewhere, and honors tempo changes, seeks and cue-relative age', () => {
    const { frame, show, cue } = rehearsal({
      effect: 'rainbow',
      choreography: track({ beats: 16, keys: [initial, { ...last, at: 16 }] }),
    });
    cue.time = 2;
    show.bpm = 128;
    const at = frame(2.75);
    const nextBar = frame(10.25);
    expect(at.pixels).toEqual(nextBar.pixels);
    expect(at.aim.pan).toBeCloseTo(nextBar.aim.pan, 10);
    expect(at.aim.tilt).toBeCloseTo(nextBar.aim.tilt, 10);
    expect(at).toEqual(frame(334, { cueAge: 0.75 }));
    expect(at.aim).not.toEqual(frame(4.2).aim);
    show.bpm = 64;
    expect(at).toEqual(frame(3.5));
    expect(at).toEqual(frame(123.2, { cueAge: 1.5 }));
    expect(at).toEqual(frame(123.2, { cueAge: 0.75, choreographyBpm: 128 }));
    expect(show.bpm).toBe(64);
  });
  it('lands on hard edges after subtracting a late cue timestamp at 123 BPM', () => {
    const { frame, show, cue, layer } = rehearsal({
      choreography: track({ keys: [{ ...initial, ease: 'hold', level: 0 }, last] }),
    });
    show.bpm = 123;
    cue.time = 300;
    const boundary = cue.time + 240 / show.bpm;
    layer.choreography!.loop = false;
    expect(frame(boundary - 1e-6).pixels[0]).toBe(0);
    expect(frame(boundary).pixels[0]).toBe(255);
    layer.choreography!.loop = true;
    layer.choreography!.keys[0].ease = 'linear';
    expect(frame(boundary).pixels[0]).toBe(0);
  });
  it('keeps the current and previous clocks separate when the same layer triggers twice', () => {
    const { frame, cue } = rehearsal({ choreography: track({ keys: [{ ...initial, level: 0 }, last] }) });
    const from = frame(30, { cueAge: 1.5 }),
      to = frame(30, { cueAge: 0.5 });
    const mixed = frame(30, { previous: cue, previousAge: 1.5, cueAge: 0.5, mix: 0.25 });
    expect(mixed.pixels[0]).toEqual(Math.round(0.75 * from.pixels[0] + 0.25 * to.pixels[0]));
    expect(mixed.aim.pan).toBeCloseTo(0.75 * from.aim.pan + 0.25 * to.aim.pan);
    expect(from.pixels[0]).not.toBe(to.pixels[0]);
  });
  it('uses the executor step age for both light and motion independent of the primary cue', () => {
    const { frame, cue } = rehearsal({ choreography: track({ keys: [{ ...initial, level: 0 }, last] }) });
    const background = { ...cue, layers: [makeLayer({ effect: 'solid', level: 1, movement: 'hold' })] };
    const executor = {
      cue,
      time: 3,
      level: 1,
      mix: 1,
      motion: true,
      cueAge: 0.45,
      blend: 'replace' as const,
    };
    const expected = frame(0.45);
    expect(frame(88, { cue: background, executors: [executor] })).toEqual(expected);
  });
  it('gives a reused snapshot independent pixel clocks during overlapping executor fades', () => {
    const { frame, cue } = rehearsal({ effect: 'rainbow' });
    const playback = {
      cue,
      previous: cue,
      time: 3,
      level: 0.7,
      mix: 0.6,
      motion: true,
      cueAge: 0.45,
      previousAge: 1.8,
      blend: 'replace' as const,
    };
    const shared = [playback, { ...playback, cueAge: 1.3, previousAge: 1.7 }];
    const copies = shared.map((step) => structuredClone(step));
    const fresh = frame(0.25, { executors: copies });
    expect(frame(0.25, { executors: shared })).toEqual(fresh);
    expect(frame(0.25, { executors: shared })).toEqual(fresh);
  });
  it('holds zero travel at the focus and zero speed stationary without stopping keyed color', () => {
    const { frame, head, layer } = rehearsal({
      movement: 'cross',
      choreography: track({ keys: [{ ...initial, travel: 0 }, { ...last, travel: 0, hue: 90 }] }),
    });
    const before = frame(0.1),
      after = frame(1.6);
    expect(before.motor).toMatchObject({ pan: head.pan, tilt: head.tilt });
    expect(after.motor).toEqual(before.motor);
    expect(before.pixels).not.toEqual(after.pixels);
    layer.speed = 0;
    layer.choreography = track();
    expect(frame(0.1).motor).toEqual(frame(1.6).motor);
  });
  it('can move a dark fixture while keeping group blackout stationary', () => {
    const { frame } = rehearsal({
      choreography: track({
        keys: [
          { ...initial, level: 0 },
          { ...last, level: 0 },
        ],
      }),
    });
    const first = frame(0),
      next = frame(0.5);
    expect(first.pixels).toEqual(next.pixels);
    expect(next.pixels.every((v) => !v)).toBe(true);
    expect(first.motor).not.toEqual(next.motor);
    expect(frame(0.9, { blackout: true }).motor).toEqual(next.motor);
  });
  it('keeps recorded focus authoritative and respects reduced yoke and factory lens travel', () => {
    const { frame, head, cue, layer } = rehearsal({ movement: 'sweep', zoom: 60 });
    const rivale = touringModes().find((m) => m.catalog === 'rivale-42')!;
    head.personality = rivale;
    expect(frame(0.4).aim.zoom).toBe(Math.max(...zoomRange(rivale)));
    head.personality = { ...rivale, catalog: undefined, panRange: 30, tiltRange: 36 };
    for (let step = 0; step < 32; step++) {
      const pose = frame(step / 16);
      expect(Math.abs(pose.motor.pan)).toBeLessThanOrEqual(15);
      expect(Math.abs(pose.motor.tilt)).toBeLessThanOrEqual(18);
    }
    layer.point = { x: 0.7, y: 1, depth: 0.3 };
    cue.focus = { [head.id]: { pan: 12, tilt: 15 } };
    expect(frame(0.45).aim).toMatchObject({ pan: 12, tilt: 15 });
  });
  it('matches the fixture range when a phrase settles or uses a generated lens angle', () => {
    const { head, layer, frame } = rehearsal({ movement: 'cross', travel: 0 });
    const mode = touringModes().find((m) => m.catalog === 'rivale-42')!;
    head.personality = { ...mode, catalog: undefined, panRange: 12, tiltRange: 24 };
    expect(frame(0).aim).toMatchObject({ pan: -6, tilt: 12 });
    expect(frame(0).motor).toMatchObject({ pan: -6, tilt: 12 });
    layer.travel = 1;
    head.personality = touringModes().find((m) => Math.min(...zoomRange(m)) > 7)!;
    expect(frame(1.5).motor.zoom).toBe(Math.min(...zoomRange(head.personality)));
  });
  it('loops every native pixel family exactly and freezes a one-shot after its last key', () => {
    for (const effect of Object.keys(effects) as Array<Layer['effect']>) {
      if (effect === 'concert') continue; // stateful modular concert phasers intentionally track live audio
      const { frame, layer } = rehearsal({ effect, speed: 1.74 });
      const sample = frame(0.37);
      expect(frame(2.37).pixels, effect).toEqual(sample.pixels);
      layer.choreography!.loop = false;
      expect(frame(34).pixels, effect).toEqual(frame(2).pixels);
    }
  });
  it('holds the final pose, preserves house isolation and closes every moving figure at the seam', () => {
    for (const movement of Object.keys(moves) as Array<Layer['movement']>) {
      const { frame, layer, head } = rehearsal({ movement, speed: 0.61, effect: 'wash' });
      const first = frame(0),
        end = frame(2 - 1e-8),
        inside = frame(0.6);
      expect(end.aim.pan, movement).toBeCloseTo(first.aim.pan, 4);
      expect(end.aim.tilt, movement).toBeCloseTo(first.aim.tilt, 4);
      expect(frame(2.6).aim.pan, movement).toBeCloseTo(inside.aim.pan, 9);
      expect(frame(2.6).aim.tilt, movement).toBeCloseTo(inside.aim.tilt, 9);
      if (isHousePath(movement)) expect(inside.motor).toMatchObject({ pan: head.pan, tilt: head.tilt });
      layer.choreography!.loop = false;
      expect(frame(200).aim, movement).toEqual(frame(2).aim);
    }
  });
  it('uses the same bounded motor drive when a keyed look is recalled during transport', () => {
    const { frame } = rehearsal({
      speed: 3,
      choreography: track({ beats: 0.125, keys: [initial, { ...last, at: 0.125 }] }),
    });
    const a = frame(0, { motionTime: 20 }),
      b = frame(0.01, { motionTime: 20.01 });
    expect(Math.abs(b.motor.pan - a.motor.pan)).toBeLessThanOrEqual(1.55);
    expect(Math.abs(b.motor.tilt - a.motor.tilt)).toBeLessThanOrEqual(1.15);
  });
});
