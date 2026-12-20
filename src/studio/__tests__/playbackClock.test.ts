import { describe, expect, it } from 'vitest';
import { bindSequence, makeExecutor } from '../executorDesign';
import { productionNightfall } from '../nightfallRig';
import {
  PlaybackClock,
  checkPlaybackOutput,
  outputFrame,
  packPreview,
  playbackCore,
  unpackPreview,
  type ClockSetup,
  type PreviewPacket,
} from '../playbackClock';
import { PlayerRenderer } from '../playerRenderer';
import { createShow, fixture, makeLayer } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';

function setup(): ClockSetup {
  const show = createShow('blank');
  show.fixtures = [fixture('spot', 'center', 0.5, 0.5, 0.5, { id: 'pixel' })];
  show.master = show.levels.center = 1;
  show.duration = 12;
  show.bpm = 120;
  show.cues = ['#ff0000', '#00ff00', '#0000ff'].map((color, i) => ({
    id: String(i),
    name: color,
    notes: '',
    time: i * 4,
    fade: 0,
    focus: {},
    layers: [makeLayer({ effect: 'solid', signal: 'off', level: 1, colors: [color, color, color] })],
  }));
  return { show, mode: 'timeline', audio: 'clock', sensitivity: 1, rate: 40 };
}

function pixel(core: ReturnType<typeof playbackCore>, now: number) {
  return [...outputFrame(core, now).subarray(10, 13)];
}

describe.each([40, 44] as const)('%i Hz worker deadlines', (rate) => {
  const step = 1000 / rate;
  it('does not drift, double count or skip exact fractional deadlines', () => {
    const clock = new PlaybackClock(rate, 100);
    for (let i = 0; i <= rate * 2; i++) {
      const now = 100 + (i * 1000) / rate;
      expect(clock.sample(now - 0.01)).toBe(false);
      expect(clock.sample(now)).toBe(true);
      expect(clock.sample(now)).toBe(false);
    }
    expect(clock.ticks).toBe(rate * 2 + 1);
    expect(clock.missed).toBe(0);
    expect(clock.peakGap).toBeCloseTo(step);
    expect(clock.hz).toBeCloseTo(rate);
  });

  it('keeps gap origins and missed counts even if no preview was requested', () => {
    const clock = new PlaybackClock(rate, 0);
    const status = playbackCore(setup()).status();
    function tick(n: number) {
      expect(clock.sample(n * step)).toBe(true);
      clock.record({ ...status, time: n * step / 1000 }, n ? 6 : null);
    }
    tick(0);
    tick(1.75);
    const early = clock.takeHistory()!;
    expect(early.events).toEqual([]);
    expect(early.peak).toMatchObject({ skipped: 0, tick: 2, previousWorkMs: 6 });
    expect(clock.takeHistory()).toBeUndefined();
    tick(7);
    for (let i = 1; i <= 65; i++) tick(7 + i * 2);
    const log = clock.takeHistory()!;
    expect(log.peak).toMatchObject({ tick: 3, time: 7 * step / 1000, skipped: 5, state: 'ready' });
    expect(log.peak?.gapMs).toBeCloseTo(5.25 * step);
    expect(clock.missed).toBe(70);
    expect(log.omitted).toBe(2);
    expect(log.events).toHaveLength(64);
    expect(log.events[0].tick).toBe(5);
    expect(log.events.at(-1)?.tick).toBe(clock.ticks);
    expect(early.events).toHaveLength(0);
  });

  it('skips stale frames after a stall and keeps the original clock phase', () => {
    const clock = new PlaybackClock(rate, 500);
    expect(clock.sample(500)).toBe(true);
    const late = 500 + 8.4 * step;
    expect(clock.sample(late)).toBe(true);
    expect(clock.sample(late)).toBe(false);
    expect(clock.missed).toBe(7);
    expect(clock.ticks).toBe(2);
    expect(clock.peakGap).toBeCloseTo(8.4 * step);
    expect(clock.due).toBeCloseTo(500 + 9 * step);
    expect(clock.sample(500 + 9 * step)).toBe(true);
    expect(clock.missed).toBe(7);
  });
});

describe('worker output and stage preview', () => {
  it('holds the OAD1 physical aim on blackout and keeps simulated canopy moves out of DMX', () => {
    const plan = setup(),
      { show } = plan;
    show.fixtures.push(
      fixture('moving_head', 'truss', 0.5, 0.1, 0.7, {
        id: 'head',
        pan: 30,
        tilt: 12,
        profile: 'head',
        dmxUniverse: 9,
      }),
    );
    show.cues[0].layers[0].movement = 'canopy';
    const core = playbackCore(plan);
    expect(core.patch.universes).toEqual([1, 9]);
    core.command('go', 0);
    const wire = outputFrame(core, 1000);
    expect(core.tick(1000).aim.get('head')).toMatchObject({ pan: 30, tilt: 12 });
    expect(core.preview.aim.get('head')).not.toMatchObject({ pan: 30, tilt: 12 });
    const live = packPreview(core.patch, core.preview, wire, 1);
    expect(live[4]).toBeGreaterThan(0);
    const pose = live.slice(0, 4);
    core.command('blackout', 1000);
    const held = outputFrame(core, 1500, wire);
    const dark = packPreview(core.patch, core.preview, held, 1, live.buffer);
    expect(dark.slice(0, 4)).toEqual(pose);
    expect(dark.subarray(4).some(Boolean)).toBe(false);
  });

  it('matches portable player DMX through GO, blackout, restore and stop on the 400-fixture rig', () => {
    const plan = { ...setup(), show: productionNightfall(false, 'redrocks') };
    const core = playbackCore({ ...plan, measured: true });
    const { patch } = core;
    const reference = new PlayerRenderer(
      { ...plan, audio: 'recording' },
      new Uint8Array(Math.ceil(plan.show.duration * 40) * 256),
    );
    expect(patch.rows).toHaveLength(400);
    expect(patch.universes.length).toBeGreaterThan(2);
    expect(() => checkPlaybackOutput(core, 40, patch.layoutKey)).not.toThrow();
    let reuse: Uint8Array<ArrayBuffer> | undefined;
    let returned: ArrayBuffer | undefined;
    for (const [ms, action] of [
      [0],
      [100, 'go'],
      [30350],
      [30375],
      [30400, 'blackout'],
      [30425, 'restore'],
      [30500, 'stop'],
    ] as const) {
      if (action) core.command(action, ms);
      const expected = reference.sample(ms, action ? { action } : undefined);
      expect(expected.error).toBeUndefined();
      const wire = outputFrame(core, ms, reuse);
      if (reuse) expect(wire).toBe(reuse);
      reuse = wire;
      expect(wire.length).toBe(expected.packet.length);
      expect(wire.every((b, i) => b === expected.packet[i])).toBe(true);
      const frame = core.preview;
      for (const index of [0, Math.floor(patch.universes.length / 2), patch.universes.length - 1]) {
        const data = packPreview(patch, frame, wire, index, returned);
        expect(data.length).toBe(512 + 3 * patch.pixels);
        if (returned) expect(data.buffer).toBe(returned);
        const packet: PreviewPacket = {
          kind: 'frame',
          status: core.status(),
          handles: core.handles(),
          index,
          data,
          aim: frame.aim,
          fxTime: frame.fxTime,
          matrixImage: frame.matrixImage,
          ticks: 1,
          hz: 0,
          peakGap: 0,
          missed: 0,
          cost: 0,
          fps: 0,
        };
        const delivered = structuredClone(packet, { transfer: [data.buffer] });
        expect(data.byteLength).toBe(0);
        const start = 10 + 514 * index;
        expect(delivered.data.subarray(0, 512)).toEqual(expected.packet.slice(start, start + 512));
        const stage = unpackPreview(patch, delivered);
        expect(stage.aim).toEqual(frame.aim);
        expect(stage.fxTime).toBe(frame.fxTime);
        expect(stage.matrixImage).toBe(frame.matrixImage);
        expect(stage.rgb.size).toBe(400);
        expect(
          patch.rows.every(({ id, fixture }) => {
            const rgb = stage.rgb.get(id)!;
            return (
              rgb.buffer === delivered.data.buffer &&
              rgb.length === fixture.ledCount * 3 &&
              rgb.every((b, i) => b === frame.rgb.get(id)![i])
            );
          }),
        ).toBe(true);
        expect(delivered.data.subarray(512).some(Boolean)).toBe(!expected.status.blackout);
        returned = structuredClone(delivered.data.buffer, { transfer: [delivered.data.buffer] });
      }
    }
  }, 15000);

  it('rejects missing universes and clears stale colors in recycled buffers', () => {
    const core = playbackCore(setup());
    core.command('go', 0);
    const wire = outputFrame(core, 0);
    const { patch, preview } = core;
    for (const index of [-1, 0.5, patch.universes.length])
      expect(() => packPreview(patch, preview, wire, index)).toThrow(/universe/);
    const data = packPreview(patch, preview, wire, 0, new ArrayBuffer(4));
    expect([...data.slice(512)]).toEqual([255, 0, 0]);
    expect(() => packPreview(patch, preview, wire.subarray(0, 521), 0, data.buffer)).toThrow(/Incomplete/);
    const changed = packPreview(patch, { ...preview, rgb: new Map() }, wire, 0, data.buffer);
    expect([...changed.slice(512)]).toEqual([0, 0, 0]);
    expect([...changed.slice(0, 3)]).toEqual([255, 0, 0]);
  });
});

describe('detached playback programming', () => {
  it('changes recipe speed without a phase jump and updates the master even while paused', () => {
    const plan = setup(),
      { show } = plan;
    const d = emptyDesk();
    d.masters[0] = 60;
    d.groups.push({ n: 1, name: 'All', points: selectGrid(show.fixtures, 'all') });
    d.presets.push({
      n: 1,
      name: 'Pulse',
      attr: 'level',
      scope: 'universal',
      master: 1,
      bpm: 0,
      steps: [stepValue(1), stepValue(0.25)],
    });
    show.desk = d;
    show.cues[0].recipes = [{ group: 1, preset: 1, part: 0, spread: defaultSpread, timed: false }];
    const core = playbackCore(plan);
    core.command('go', 0);
    expect(pixel(core, 250)).toEqual([255, 0, 0]);
    core.tempo(1, 120);
    expect(pixel(core, 250)).toEqual([255, 0, 0]);
    expect(pixel(core, 400)).toEqual([64, 0, 0]);
    core.command('pause', 400);
    core.setMaster(0);
    expect(show.master).toBe(1);
    expect(pixel(core, 500)).toEqual([0, 0, 0]);
    core.setMaster(1);
    expect(pixel(core, 600)).toEqual([64, 0, 0]);
    expect(d.masters[0]).toBe(60);
    for (const bad of [-1, 1.1, NaN]) expect(() => core.setMaster(bad)).toThrow();
    expect(() => core.tempo(0, 60)).toThrow();
    expect(() => core.tempo(1, NaN)).toThrow();
  });

  it('operates linked manual sequences, faders and off against the running base cue', () => {
    const plan = setup(),
      { show } = plan;
    const owner = { ...makeExecutor(1, show.cues.slice(1)), attack: 0, release: 0 };
    const local = { ...makeExecutor(2, [show.cues[0]]), attack: 0, release: 0 };
    show.executors = [owner, bindSequence(local, [owner, local], 1)];
    const core = playbackCore(plan);
    expect(() => core.operate(1, 'go')).toThrow(/Start/);
    core.command('go', 0);
    expect(pixel(core, 0)).toEqual([255, 0, 0]);
    expect(() => core.operate(3, 'go')).toThrow();
    expect(() => core.operate(2, 'level', -1)).toThrow();
    core.operate(2, 'go');
    expect(pixel(core, 25)).toEqual([0, 255, 0]);
    expect(core.handles()).toEqual([2]);
    core.operate(2, 'level', 0.5);
    expect(pixel(core, 50)).toEqual([128, 128, 0]);
    core.operate(2, 'level', 1);
    core.operate(2, 'go');
    expect(pixel(core, 75)).toEqual([0, 0, 255]);
    core.command('blackout', 100);
    expect(() => core.operate(2, 'off')).toThrow();
    expect(pixel(core, 125)).toEqual([0, 0, 0]);
    core.command('restore', 150);
    expect(pixel(core, 150)).toEqual([0, 0, 255]);
    core.operate(2, 'off');
    expect(pixel(core, 175)).toEqual([255, 0, 0]);
    expect(core.handles()).toEqual([]);
  });

  it('reasserts a tracked color between equal-priority playbacks without advancing either cue', () => {
    const plan = setup(),
      { show } = plan;
    show.executors = ['#00ff00', '#0000ff'].map((value, i) => {
      const x = makeExecutor(i + 1, [show.cues[0]]);
      x.steps[0].tracking = { pixel: { color: { kind: 'move', owner: 'operator', value } } };
      return { ...x, trackingPriority: 50, attack: 0, release: 0 };
    });
    const core = playbackCore(plan);
    core.command('go', 0);
    core.operate(1, 'go');
    expect(pixel(core, 25)).toEqual([0, 255, 0]);
    core.operate(2, 'go');
    expect(pixel(core, 50)).toEqual([0, 0, 255]);
    core.operate(1, 'assert');
    expect(pixel(core, 75)).toEqual([0, 255, 0]);
    core.operate(1, 'off');
    expect(pixel(core, 100)).toEqual([0, 0, 255]);
    expect(core.handles()).toEqual([2]);
  });

  it('reserves timeline handles for a recorded take and keeps stack operation independent', () => {
    const plan = setup(),
      { show } = plan;
    const owner = { ...makeExecutor(1, [show.cues[1]]), attack: 0 };
    show.executors = [owner];
    show.take = [{ at: 0, executor: owner.id, action: 'go' }];
    const timeline = playbackCore(plan);
    timeline.command('go', 0);
    expect(pixel(timeline, 25)).toEqual([0, 255, 0]);
    expect(() => timeline.operate(1, 'off')).toThrow(/take/i);
    const stack = playbackCore({ ...plan, mode: 'stack' });
    stack.command('go', 0);
    expect(pixel(stack, 0)).toEqual([255, 0, 0]);
    stack.operate(1, 'go');
    expect(pixel(stack, 25)).toEqual([0, 255, 0]);
  });
});

describe('worker output preflight', () => {
  it('rejects non-finite clocks without corrupting the next deadline', () => {
    const clock = new PlaybackClock(44, 100);
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => new PlaybackClock(40, bad)).toThrow();
      expect(() => clock.sample(bad)).toThrow();
    }
    expect(clock.due).toBe(100);
    expect(clock.sample(100)).toBe(true);
    expect(clock.ticks).toBe(1);
    expect(clock.missed).toBe(0);
  });

  it('checks audio settings, spectrum width and duration before starting a recording', () => {
    const plan = setup();
    for (const sensitivity of [0.19, 3.01, NaN, Infinity])
      expect(() => playbackCore({ ...plan, sensitivity })).toThrow();
    expect(() => playbackCore({ ...plan, audio: 'unsupported' as 'clock' })).toThrow();
    const frames = plan.show.duration * 40;
    const bins = new Uint8Array(frames * 256);
    expect(() => playbackCore({ ...plan, bins })).toThrow();
    const recording = { ...plan, audio: 'recording' as const };
    expect(() => playbackCore({ ...recording, bins: bins.slice(1) })).toThrow();
    expect(() => playbackCore({ ...recording, bins: bins.slice(256 * 6) })).toThrow();
    expect(() => playbackCore({ ...recording, bins: bins.slice(256 * 5) })).not.toThrow();
    expect(() => playbackCore({ ...recording, bins })).not.toThrow();
  });

  it('requires a current patch and ready, dark 40 Hz session', () => {
    const plan = setup(),
      core = playbackCore(plan);
    const { layoutKey } = core.patch;
    expect(() => checkPlaybackOutput(core, 40, layoutKey)).not.toThrow();
    expect(() => checkPlaybackOutput(core, 44, layoutKey)).toThrow();
    expect(() => checkPlaybackOutput(core, 40, layoutKey + ' stale')).toThrow();
    core.command('go', 100);
    expect(() => checkPlaybackOutput(core, 40, layoutKey)).toThrow();
    core.command('blackout', 125);
    expect(() => checkPlaybackOutput(core, 40, layoutKey)).toThrow();
    expect(() => outputFrame(core, 120)).toThrow(/monotonic/);
    expect(() => outputFrame(core, NaN)).toThrow(/finite/);
    plan.show.fixtures.push({ ...plan.show.fixtures[0], id: 'second' });
    expect(() => playbackCore(plan)).toThrow(/Overlap/);
    plan.show.fixtures = [
      fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'head', enabled: false, profile: 'head' }),
    ];
    const muted = playbackCore(plan);
    expect(() => checkPlaybackOutput(muted, 40, muted.patch.layoutKey)).toThrow(/muted/);
    plan.show.fixtures = [];
    expect(() => playbackCore(plan)).toThrow(/patch/);
  });

  it('rejects unsupported rates, missing music and silent hit-triggered stacks', () => {
    expect(() => new PlaybackClock(60 as 40, 0)).toThrow();
    const plan = setup();
    expect(() => playbackCore({ ...plan, audio: 'recording' })).toThrow(/recording/);
    plan.show.cues[1].trigger = { kind: 'hit', signal: 'kick', value: 60 };
    expect(() => playbackCore({ ...plan, mode: 'stack' })).toThrow(/hit/);
  });
});
