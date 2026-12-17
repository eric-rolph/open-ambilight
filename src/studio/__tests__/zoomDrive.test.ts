import { expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { DmxOutput } from '../dmx';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Show } from '../model';
import { tracePlayer } from '../outputTrace';
import { buildPatch } from '../patch';
import { applyPersonality, type Personality } from '../personalities';
import { PlayerCore } from '../playerCore';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';

const music = { audio: 'clock', sensitivity: 1 } as const;
const rivale = touringModes().find((m) => m.catalog === 'rivale-65')!;

function rig(zoomRate?: number, mode: Personality = rivale) {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  show.duration = 8;
  const lamp = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id: 'lamp', dmxChannel: 1 }),
    mode,
    true,
  );
  lamp.zoomRate = zoomRate;
  show.fixtures = [lamp];
  show.cues = [0, 4].map((time, i) => ({
    ...show.cues[0],
    id: 'cue' + i,
    time,
    fade: 0,
    layers: [makeLayer({ effect: 'solid', target: 'all', signal: 'off', level: 1, movement: 'hold' })],
  }));
  return show;
}

function ramp(rate?: number) {
  const show = rig(rate);
  show.cues[0].tracking = {
    lamp: {
      zoom: {
        kind: 'move',
        owner: 'operator',
        value: 10,
        keys: [
          { time: 0, value: 10 },
          { time: 0.5, value: 50 },
          { time: 1, value: 10 },
        ],
      },
    },
  };
  return show;
}

function desk(show: Show) {
  const engine = new ShowEngine();
  engine.prepare(validateShow(show).fixtures);
  return (time: number, extra: Partial<Playback> = {}) => {
    const frame = engine.render({
      show,
      cue: show.cues[0],
      time,
      motionTime: time,
      mix: 1,
      blackout: false,
      audio,
      ...extra,
    });
    return { output: engine.outputAim.get('lamp')!.zoom!, preview: frame.aim.get('lamp')!.zoom! };
  };
}

// Decode the Rivale Extended zoom slots directly from the in-memory packet.
// Compare both motor histories and the projection used by the stage.
function read(trace: ReturnType<typeof tracePlayer>, ms: number) {
  const bytes = trace.read(ms);
  const offset = trace.patch.rows[0].spans[0].offset + 10;
  const actual = 4 + (48 * (256 * bytes[offset] + bytes[offset + 1])) / 65535;
  const value = trace.output.aim.get('lamp')!.zoom!;
  expect(Math.abs(actual - value)).toBeLessThanOrEqual(24 / 65535 + 1e-10);
  expect(trace.player.preview.aim.get('lamp')!.zoom).toBeCloseTo(value, 10);
  expect(trace.player.motorPreview().aim.get('lamp')!.zoom).toBeCloseTo(value, 10);
  return value;
}

it('bounds recorded key travel in both directions, preserving the original unlimited packet', () => {
  const capped = tracePlayer(ramp(20), music, 0);
  const uncapped = tracePlayer(ramp(), music, 0);
  const fast = tracePlayer(ramp(3600), music, 0);
  let previous = 10;
  for (let i = 0; i <= 40; i++) {
    const value = read(capped, i * 25);
    const target = 10 + 2 * Math.min(i, 40 - i);
    expect(read(uncapped, i * 25)).toBeCloseTo(target, 10);
    expect(fast.read(i * 25)).toEqual(uncapped.read(i * 25));
    expect(Math.abs(value - previous)).toBeLessThanOrEqual(0.5 + 1e-10);
    if (i === 20) expect(value).toBeCloseTo(20);
    if (i === 40) expect(value).toBeCloseTo(previous - 0.5);
    previous = value;
  }
});

it('applies the same rate on an overlapping recorded executor take and its release', () => {
  const show = rig(12);
  show.cues[0].layers[0].zoom = 10;
  show.cues[1].layers[0].zoom = 45;
  const ex = { ...makeExecutor(1, [show.cues[1]]), motion: true, attack: 0, release: 0 };
  show.executors = [ex];
  show.take = [
    { executor: ex.id, action: 'go', at: 0.1 },
    { executor: ex.id, action: 'off', at: 0.3 },
  ];
  const capped = tracePlayer(show, music, 0);
  delete show.fixtures[0].zoomRate;
  const uncapped = tracePlayer(show, music, 0);
  let previous = 10;
  for (let i = 0; i <= 20; i++) {
    const value = read(capped, i * 25);
    const free = read(uncapped, i * 25);
    expect(Math.abs(value - previous)).toBeLessThanOrEqual(0.3 + 1e-10);
    if (i === 4) {
      expect(value).toBeCloseTo(10.3);
      expect(free).toBeGreaterThan(18);
    }
    if (i === 12) expect(value).toBeCloseTo(previous - 0.3);
    previous = value;
  }
});

it('limits a release to the narrow end of a reversed 8-bit lens', () => {
  const mode: Personality = {
    manufacturer: 'Venue',
    name: 'Reverse',
    mode: 'Standard',
    cells: 1,
    panRange: 360,
    tiltRange: 180,
    channels: [
      { name: 'Master', role: 'dimmer' },
      { name: 'Zoom', role: 'zoom', range: [0, 255, 50, 5] },
    ],
  };
  const show = rig(20, mode);
  show.cues[0].layers[0].zoom = 45;
  const trace = tracePlayer(show, music, 0);
  const slot = trace.patch.rows[0].spans[0].offset + 1;
  trace.read(0);
  trace.player.command('seek', 0, 4);
  for (let i = 0; i <= 8; i++) {
    const expected = 45 - i * 0.5;
    const value = trace.read(i * 25)[slot];
    expect(trace.output.aim.get('lamp')!.zoom).toBeCloseTo(expected);
    expect(trace.player.preview.aim.get('lamp')!.zoom).toBeCloseTo(expected);
    expect(Math.abs(value - (255 * (50 - expected)) / 45)).toBeLessThanOrEqual(0.5 + 1e-10);
  }
});

it('limits the resolved manual, playback and cue fade target without stacking allowances', () => {
  const show = rig(8);
  const [cue, next] = show.cues;
  cue.layers[0].zoom = 10;
  next.layers[0].zoom = 48;
  const bus = { cue: next, mix: 1, level: 1, blend: 'replace' as const, motion: true, time: 0, cueAge: 0 };
  const render = desk(show);
  expect(render(0).output).toBe(10);
  expect(render(0.025, { programmer: new Map([['lamp', { zoom: 40 }]]) }).output).toBeCloseTo(10.2);
  expect(render(0.05, { executors: [bus] }).output).toBeCloseTo(10.4);
  expect(render(0.075, { previous: next, mix: 0.5 }).output).toBeCloseTo(10.6);
  expect(render(0.1, { executors: [bus], programmer: new Map([['lamp', { zoom: 5 }]]) }).output).toBeCloseTo(
    10.4,
  );
});

it('honors a delayed per-fixture zoom lane and a pause across a stack GO', () => {
  const show = rig(12);
  const [cue, next] = show.cues;
  cue.layers[0].zoom = 10;
  next.layers[0].zoom = 48;
  next.fade = 1;
  next.transition = { individual: { lamp: { zoom: { start: 0.5, end: 0.6, ease: 'linear' } } } };
  const player = new PlayerCore(show, 'stack', () => audio);
  const angle = (ms: number) => player.tick(ms).aim.get('lamp')!.zoom;
  player.command('go', 0);
  expect(angle(0)).toBe(10);
  player.command('go', 25);
  for (let ms = 25; ms <= 525; ms += 25) expect(angle(ms)).toBeCloseTo(10, 10);
  expect(angle(550)).toBeCloseTo(10.3);
  player.command('pause', 550);
  expect(angle(2550)).toBeCloseTo(10.3);
  player.command('resume', 2550);
  expect(angle(2575)).toBeCloseTo(10.6);
});

it('does not grant extra travel after skipped, repeated, stalled or rolled-back frames', () => {
  const render = desk(ramp(8));
  expect(render(0).output).toBe(10);
  expect(render(0.1, { blackout: true }).output).toBe(10);
  expect(render(0.125).output).toBeCloseTo(10.2);
  expect(render(0.25, { motionTime: 0.125 }).output).toBeCloseTo(10.2);
  expect(render(0.3, { motionTime: 0.05 }).output).toBeCloseTo(10.2);
  expect(render(0.35, { motionTime: 0.125 }).output).toBeCloseTo(10.2);
  expect(render(0.4, { motionTime: 1.5 }).output).toBeCloseTo(11);
  expect(render(0.5, { motionTime: undefined }).output).toBe(50);
  expect(render(0).output).toBe(10);
});

it('uses elapsed motor time across playback seeks while detached point inspection starts at the target', () => {
  const show = ramp(0.01);
  const trace = tracePlayer(show, music, 0);
  expect(read(trace, 0)).toBe(10);
  trace.player.command('seek', 0, 0.5);
  expect(read(trace, 0)).toBe(10);
  expect(read(trace, 25)).toBeCloseTo(10.00025, 10);
  trace.player.command('seek', 25, 0);
  expect(read(trace, 25)).toBeCloseTo(10.00025, 10);
  const sample = PlayerCore.pointPreview(show, () => audio);
  expect(sample(0.5).preview.aim.get('lamp')!.zoom).toBe(50);
  expect(sample(0).preview.aim.get('lamp')!.zoom).toBe(10);
});

it('keeps the audience sweep on its own bounded preview motor', () => {
  const show = rig(8);
  show.cues[0].layers[0].zoom = 30;
  show.cues[1].layers[0].movement = 'flyout';
  show.fixtures[0].zoom = 30;
  const render = desk(show);
  expect(render(0)).toEqual({ preview: 30, output: 30 });
  const next = render(4, { cue: show.cues[1], motionTime: 0.025 });
  expect(next.output).toBe(30);
  expect(Math.abs(next.preview - 30)).toBeCloseTo(0.2);
});

it('continues zoom on a stopped live desk without damping other axes or unconfigured fixtures', async () => {
  const show = rig(8);
  show.fixtures.push({ ...show.fixtures[0], id: 'free', dmxChannel: 101, zoomRate: undefined });
  const [start, end] = show.cues;
  start.layers[0].zoom = 10;
  end.layers[0].zoom = 48;
  end.focus = { lamp: { pan: 40, tilt: 20 } };
  const engine = new ShowEngine();
  engine.prepare(validateShow(show).fixtures);
  const patch = buildPatch(show.fixtures);
  const slot = patch.rows[0].spans[0].offset + 10;
  const packets: number[] = [];
  const error = vi.fn();
  const out = new DmxOutput(error);
  let ms = 0;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path.endsWith('/open'))
      return Response.json({
        ok: true,
        token: 'test',
        outputs: ['Art-Net'],
        version: 1,
        maxUniverse: 512,
        maxUniverses: 1,
        holdMask: true,
      });
    if (path.endsWith('/dmx')) {
      const bytes = init.body as Uint8Array;
      packets.push(4 + (48 * (256 * bytes[slot] + bytes[slot + 1])) / 65535);
    }
    return Response.json({ ok: true });
  });
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => ms);
  try {
    await out.connect('http://127.0.0.1:8080', patch.layoutKey);
    for (let i = 0; i <= 5; i++) {
      ms = i * 25;
      const frame = engine.render({
        show,
        cue: i ? end : start,
        time: 0,
        audio,
        mix: 1,
        blackout: false,
        motionTime: i === 5 ? ms / 1000 : undefined,
        liveZoomTime: i === 5 ? undefined : ms / 1000,
      });
      expect(frame.aim.get('lamp')!.zoom).toBeCloseTo(10 + i * 0.2, 10);
      expect(frame.aim.get('free')!.zoom).toBe(i ? 48 : 10);
      if (i) expect(engine.outputAim.get('lamp')!.pan).toBe(40);
      out.send(patch, frame.rgb, false, engine.outputAim);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(packets[i]).toBeCloseTo(10 + i * 0.2, 3);
    }
    expect(error).not.toHaveBeenCalled();
  } finally {
    await out.disconnect();
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});
