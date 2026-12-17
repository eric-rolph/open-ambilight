import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlayerCore } from '../playerCore';
import { validateShow } from '../model';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import {
  editTracking,
  editTrackingBatch,
  instructionIssue,
  traceFixture,
  trackedSource,
  trackedSources,
  trackingAt,
  validateTracking,
  type Edit,
} from '../tracking';
import { sampleTrackingKeys } from '../trackingKeys';
import { buildPatch, encodeDmx } from '../patch';
import { receiveRig } from '../virtualRig';
import { paintConsole } from '../consoleInput';

const lane = (
  attr: 'pan' | 'tilt' | 'zoom',
  index: number,
  value: number,
  end: number,
  seconds = 4,
): Edit => ({
  attr,
  index,
  id: 'lamp',
  operation: 'track',
  owner: 'operator',
  value,
  keys: [
    { time: 0, value },
    { time: seconds, value: end },
  ],
});

function desk(...edits: Edit[]) {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  show.duration = 16;
  const f = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'lamp' }),
    touringModes().find((p) => p.catalog === 'rivale-42')!,
    true,
  );
  show.fixtures = [f];
  show.cues = [0, 4, 8, 12].map((time, i) => ({
    ...show.cues[0],
    time,
    fade: i ? 2 : 0,
    id: 'c' + i,
    layers: [makeLayer({ effect: 'solid', signal: 'off', target: 'all', level: 1 })],
  }));
  show.cues = editTrackingBatch(show.cues, edits);
  validateShow(show);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const render = (index: number, time: number, overrides: Partial<Playback> = {}) => {
    const frame = engine.render({
      show,
      cue: show.cues[index],
      time,
      mix: 1,
      blackout: false,
      audio,
      ...overrides,
    });
    return { preview: frame.aim.get('lamp')!, motor: engine.outputAim.get('lamp')!, rgb: frame.rgb };
  };
  return { show, f, render };
}

describe('Cue-relative movement keys', () => {
  it('samples unequal intervals, including non-sequential seeks, without changing older samples or caller data', () => {
    const pan = lane('pan', 0, -40, 60);
    pan.keys!.splice(1, 0, { time: 1, value: 20 });
    const { show } = desk(pan, lane('tilt', 0, 0, -48), lane('zoom', 0, 10, 50));
    const cues = show.cues;
    const at = (i: number, t?: number) => trackingAt(cues, cues[i], t)!.get('lamp');
    pan.keys![1].value = 1;
    const saved = at(0, 2.5);
    expect(at(0)).toEqual({ pan: -40, tilt: 0, zoom: 10 });
    expect(at(0, 0.5)).toEqual({ pan: -10, tilt: -6, zoom: 15 });
    expect(at(0, 1)).toEqual({ pan: 20, tilt: -12, zoom: 20 });
    expect(at(0, 50)).toEqual({ pan: 60, tilt: -48, zoom: 50 });
    expect(at(1, 0.1)).toEqual(at(0, 4));
    expect(at(0, -1)).toEqual(at(0));
    expect(saved).toEqual({ pan: 40, tilt: -30, zoom: 35 });
    expect(validateShow(JSON.parse(JSON.stringify(show)))).toEqual(show);
    expect(trackedSources(cues, 1).get('lamp')!.pan?.keys).toBeUndefined();
    expect(trackedSource(cues, 2, 'lamp', 'pan')).toMatchObject({ value: 60, index: 0, protected: true });
    expect(traceFixture(cues, 'lamp', 'pan').map((m) => m?.value)).toEqual([-40, 60, 60, 60]);
    expect(() => editTracking(cues, { ...pan, index: 2, owner: 'assistant' })).toThrow(/protected/i);
  });

  it('keeps restores and blocks stationary and removes paths on deliberate scalar edits', () => {
    const { show } = desk(lane('pan', 0, 10, 50), { ...lane('pan', 1, 3, 19), operation: 'only' });
    const cues = show.cues;
    expect(cues[2].tracking!.lamp.pan).toEqual({
      kind: 'restore',
      owner: 'operator',
      protected: true,
      value: 50,
    });
    expect(trackingAt(cues, cues[1], 2)!.get('lamp')!.pan).toBe(11);
    expect(trackingAt(cues, cues[2], 1)!.get('lamp')!.pan).toBe(50);
    const block = editTracking(cues, {
      index: 0,
      attr: 'pan',
      id: 'lamp',
      owner: 'operator',
      operation: 'block',
    });
    expect(block[0].tracking!.lamp.pan).toEqual({
      kind: 'block',
      owner: 'operator',
      protected: true,
      value: 50,
    });
    const only = editTracking(cues, {
      index: 1,
      attr: 'pan',
      id: 'lamp',
      owner: 'operator',
      operation: 'only',
      value: 21,
    });
    expect(only[1].tracking!.lamp.pan?.keys).toBeUndefined();
    expect(only[2]).toBe(cues[2]);
    const source = editTracking([cues[0], cues[3]], {
      index: 0,
      attr: 'pan',
      id: 'lamp',
      owner: 'operator',
      operation: 'only',
      value: 21,
    });
    expect(source[1].tracking!.lamp.pan?.value).toBe(50);
  });

  it('rejects malformed, unsupported and oversized input before committing a batch', () => {
    const { show } = desk();
    const valid = lane('pan', 0, 0, 90);
    const first = { time: 0, value: 0 };
    const last = { time: 1, value: 1 };
    for (const keys of [
      [],
      [first],
      [last, first],
      [first, first],
      [first, last, last],
      [first, last, { time: 0.5, value: 1 }],
      [{ time: 0, value: 1 }, last],
      [first, { time: Infinity, value: 2 }],
      [first, { time: 3601, value: 2 }],
      [first, { time: 2, value: NaN }],
      [first, { time: 2, value: 181 }],
      [first, { ...last, mode: 'unsafe' }],
      Array.from({ length: 129 }, (_, time) => ({ time, value: time })),
    ])
      expect(() => editTracking(show.cues, { ...valid, keys })).toThrow();
    for (const operation of ['block', 'clear', 'release'] as const)
      expect(() => editTracking(show.cues, { ...valid, operation })).toThrow(/keyframes/i);
    for (const attr of ['iris', 'level', 'gobo', 'cell:1:level'] as const)
      expect(() => editTracking(show.cues, { ...valid, attr })).toThrow(/pan, tilt and zoom/);
    const keys = Array.from({ length: 128 }, (_, i) => ({ time: (i * 3600) / 127, value: i }));
    expect(sampleTrackingKeys(keys, 1800)).toBeCloseTo(63.5);
    expect(editTracking(show.cues, { ...valid, keys })[0].tracking!.lamp.pan?.keys).toHaveLength(128);
    expect(show.cues[0].tracking).toBeUndefined();
  });

  it('validates every imported point against the fixture, cue duration and main stack boundary', () => {
    const { show, f } = desk(lane('zoom', 0, 10, 50));
    const zoom = show.cues[0].tracking!.lamp.zoom!;
    expect(instructionIssue(f, 'zoom', zoom)).toBeUndefined();
    const validate = (patch: object) =>
      validateTracking({ lamp: { zoom: { ...zoom, ...patch } } }, new Set(['lamp']), new Map([['lamp', f]]));
    for (const patch of [
      { kind: 'block' },
      { kind: 'restore' },
      { value: null },
      { keys: null },
      { keys: undefined },
    ])
      expect(() => validate(patch)).toThrow();
    zoom.keys![1].value = 53;
    expect(instructionIssue(f, 'zoom', zoom)).toMatch(/52/);
    expect(() => validateShow(show)).toThrow(/52/);
    zoom.keys![1].value = 45;
    zoom.keys![1].time = 4.2;
    expect(() => validateShow(show)).toThrow(/extends beyond/);
    zoom.keys![1].time = 4;
    show.executors = [{ ...makeExecutor(1, show.cues), trackingPriority: 10 }];
    // Executor snapshots intentionally omit tracking. Simulate an imported
    // playback with a keyed step instead of a valid local snapshot.
    show.executors[0].steps[0].tracking = show.cues[0].tracking;
    expect(() => validateShow(show)).toThrow(/playback step/);
  });

  it('samples incoming and outgoing clocks independently and lands timed position without moving zoom early', () => {
    const { show, render } = desk(lane('pan', 0, 0, 40), lane('pan', 1, -40, 0), lane('zoom', 1, 10, 50));
    const frame = render(1, 99, { cueAge: 1, previous: show.cues[0], previousAge: 3, mix: 0.5 });
    expect(frame.motor.pan).toBeCloseTo(0);
    expect(frame.preview.pan).toBeCloseTo(0);
    expect(render(1, 5).motor.pan).toBeCloseTo(-30);
    const fade = { cueAge: 1.2, previous: show.cues[0], previousAge: 3, mix: 0.6 };
    const before = render(1, 99, fade);
    show.cues[1].transition = {
      landPosition: true,
      parts: [
        {
          number: 1,
          name: 'Motor lead',
          fixtures: ['lamp'],
          lanes: ['position'],
          delay: 0,
          duration: 1,
          ease: 'linear',
        },
      ],
    };
    validateShow(show);
    const after = render(1, 99, fade);
    expect(after.motor.pan).toBeCloseTo(-20);
    expect(after.motor.zoom).toBeCloseTo(before.motor.zoom!);
    expect(after.preview.pan).toBeCloseTo(-20);
  });

  it('marks the opening, then follows the moving target through the matched preview and motor drives', () => {
    const { show, render } = desk(lane('pan', 2, -30, 30), lane('tilt', 2, 10, -10));
    show.equipmentPreview = true;
    show.cues[1].layers[0].mask = [];
    show.cues[2].marks = {
      lamp: { mode: 'early', duration: 1, settle: 0.2, delay: 0, lanes: ['pan', 'tilt'] },
    };
    validateShow(show);
    expect(render(1, 7.7).motor).toMatchObject({ pan: -30, tilt: 10 });
    for (let i = 0; i <= 120; i++) {
      const { preview, motor } = render(2, 8 + i / 60, {
        motionTime: i / 60,
        programmer: new Map([['lamp', { color: '#ff0000', iris: 0.8 }]]),
      });
      if (i >= 60) {
        expect(Math.abs(motor.pan - (-30 + i / 4))).toBeLessThan(0.3);
        expect(preview.pan).toBeCloseTo(motor.pan);
        expect(Math.abs(motor.tilt - (10 - i / 12))).toBeLessThan(0.15);
      }
    }
  });

  it.each(['timeline', 'stack'] as const)('runs and resumes a detached %s cue on its own clock', (mode) => {
    const { show } = desk(lane('pan', 0, -30, 30));
    const player = new PlayerCore(show, mode, () => audio);
    player.command('go', 0);
    for (let tick = 0; tick <= 60; tick++) player.tick((tick * 1000) / 60);
    const pan = (ms: number) => player.tick(ms).aim.get('lamp')!.pan;
    expect(Math.abs(pan(1000) + 15)).toBeLessThan(0.3);
    player.command('pause', 1000);
    const paused = pan(1000);
    expect(pan(5000)).toBe(paused);
    player.command('resume', 5000);
    for (let tick = 1; tick <= 60; tick++) player.tick(5000 + (tick * 1000) / 60);
    expect(Math.abs(pan(6000))).toBeLessThan(0.3);
  });

  it('drives a rolled batten on its local tilt axis and keeps world pan aligned', () => {
    const { show } = desk(lane('tilt', 0, -20, 20));
    show.fixtures = [
      applyPersonality(
        fixture('strip', 'truss', 0.5, 0.5, 0.5, { id: 'lamp', rotation: 90 }),
        touringModes().find((m) => m.catalog === 'x4-bar-20-89')!,
        true,
      ),
    ];
    expect(show.fixtures[0].rotation).toBe(90);
    validateShow(show);
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    for (let tick = 0; tick <= 60; tick++) {
      const time = tick / 60;
      const frame = engine.render({
        show,
        cue: show.cues[0],
        time,
        mix: 1,
        blackout: false,
        audio,
        motionTime: time,
      });
      const motor = engine.outputAim.get('lamp')!;
      // The preview's pan and the physical tilt drive have different spring constants.
      expect(Math.abs(frame.aim.get('lamp')!.pan - motor.tilt)).toBeLessThan(0.05);
      expect(motor.pan).toBe(0);
    }
    expect(Math.abs(engine.outputAim.get('lamp')!.tilt + 10)).toBeLessThan(0.3);
  });

  it('round trips an intermediate frame through the real patch encoder and virtual gateway', () => {
    const { show, render } = desk(lane('pan', 0, -10, 50), lane('tilt', 0, -30, 10), lane('zoom', 0, 20, 40));
    const { motor, rgb } = render(0, 1);
    expect(motor).toMatchObject({ pan: 5, tilt: -20, zoom: 25 });
    const patch = buildPatch(show.fixtures);
    const wire = encodeDmx(patch, rgb, false, new Map([['lamp', motor]]));
    const receiver = { protocol: 'Art-Net' as const, start: 0, records: new Map() };
    const out = { rgb: new Map(), aim: new Map() };
    receiveRig(wire, patch, receiver);
    paintConsole(out, receiver, 0, patch, show);
    const decoded = out.aim.get('lamp');
    expect(decoded.pan).toBeCloseTo(5, 1);
    expect(decoded.tilt).toBeCloseTo(-20, 1);
    expect(decoded.zoom).toBeCloseTo(25, 0);
  });
});
