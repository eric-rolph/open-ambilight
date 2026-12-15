import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { CueStack, nextRecall } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { framePreset } from '../framing';
import { makeExecutor } from '../executorDesign';
import { auditionExecutor } from '../executorRuntime';
import { markLanes, planMarks, type Mark } from '../marks';
import { clamp, cueAt, validateShow, type Cue } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { previewCue } from '../patchSample';
import { applyPersonality } from '../personalities';
import { PlayerRenderer } from '../playerRenderer';
import { createShow, fixture, makeLayer } from '../presets';
import { cueDuration } from '../transition';
import { vl3600 } from '../vl3600';

const initial = { pan: -60, tilt: 10, zoom: 10, iris: 0.25, frost: 0, gobo: 'dots' };
const target = { pan: 80, tilt: 60, zoom: 40, iris: 0.75, frost: 1, gobo: 'bars' };
const halfway = { pan: 10, tilt: 35, zoom: 25, iris: 0.5, frost: 0.5, gobo: 'bars' };

function rig(options: Partial<Mark> = {}) {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  show.duration = 20;
  show.fixtures = [
    fixture('moving_head', 'truss', 0.2, 0.2, 0.6, { id: 'a', pan: 5, tilt: 15 }),
    fixture('moving_head', 'truss', 0.8, 0.2, 0.6, { id: 'b', dmxChannel: 9 }),
  ];
  const cues = (show.cues = [initial, { pan: 120, tilt: -40 }, { pan: -110, tilt: -10 }, target, initial].map(
    ({ pan, tilt }, i): Cue => ({
      id: 'q' + i,
      name: 'Cue ' + i,
      notes: '',
      time: i * 4,
      fade: i === 3 ? 2 : 1,
      layers: [
        makeLayer({
          effect: 'solid',
          signal: 'off',
          level: 1,
          movement: 'hold',
          speed: 0,
          colors: ['#ff0000', '#ff0000', '#ff0000'],
          ...(i === 1 || i === 2 ? { mask: ['b'] } : {}),
          iris: i === 3 ? 0.75 : 0.25,
          frost: i === 3 ? 1 : 0,
          zoom: i === 3 ? 40 : 10,
          gobo: i === 3 ? 'bars' : 'dots',
          framing: framePreset(i === 3 ? 'diamond' : 'open'),
        }),
      ],
      focus: { a: { pan, tilt }, b: { pan: 25, tilt: 30 } },
    }),
  ));
  cues[3].marks = {
    a: { mode: 'early', delay: 0.5, duration: 4, settle: 0.5, lanes: [...markLanes], ...options },
  };
  validateShow(show);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const stack = new CueStack(cues);
  const patch = buildPatch(show.fixtures);
  const offset = patch.rows[0].spans[0].offset;
  function sample(time: number, changes?: Partial<Playback>) {
    const index = cueAt(cues, time);
    const cue = cues[index];
    const duration = cueDuration(cue);
    const frame = engine.render({
      show,
      cue,
      previous: cues[index - 1],
      time,
      mix: index && duration ? clamp((time - cue.time) / duration) : 1,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
      ...changes,
    });
    return {
      aim: frame.aim.get('a')!,
      output: engine.outputAim.get('a')!,
      other: engine.outputAim.get('b')!,
      rgb: [...frame.rgb.get('a')!],
      dmx: encodeDmx(patch, frame.rgb, false, engine.outputAim).slice(offset, offset + 8),
    };
  }
  function live(ms: number, changes?: Partial<Playback>) {
    stack.tick(ms, show.bpm);
    return sample(stack.time, {
      cue: cues[stack.current],
      previous: cues[stack.previous],
      cueAge: stack.age,
      previousAge: stack.previousAge,
      recall: stack.recall,
      mix: stack.mix,
      ...changes,
    });
  }
  return { show, cues, engine, sample, stack, live, offset, patch };
}

describe('Move in black playback', () => {
  it('keeps dark moves on every unclaimed axis when a tracking playback is active', () => {
    const {sample,cues,show} = rig();
    const x = makeExecutor(1, [cues[0]]);
    x.trackingPriority = 40;
    const color = {value:'#00ff00', kind:'move', owner:'operator'} as const;
    x.steps[0].tracking = {a:{color}};
    const executors = [auditionExecutor(x, show.bpm, 1)];
    expect(sample(7.5, {executors})).toMatchObject({output:halfway,rgb:[0,0,0]});
    x.steps[0].tracking = {a:{color,tilt:{...color,value:-12}}};
    expect(sample(7.5, {executors})).toMatchObject({output:{...halfway,tilt:-12},rgb:[0,0,0]});
  });
  it('holds the lit focus through fade down, travels in the dark and reveals without returning to park', () => {
    const { sample, show } = rig();
    expect(planMarks(show)[0]).toMatchObject({ dark: 1, source: 1, start: 5.5, end: 9.5, status: 'ready' });
    expect(sample(4.5)).toMatchObject({ aim: initial, output: initial, rgb: [128, 0, 0] });
    expect(sample(5.5)).toMatchObject({ aim: initial, rgb: [0, 0, 0] });
    const mid = sample(7.5);
    expect(mid).toMatchObject({
      aim: halfway,
      output: halfway,
      rgb: [0, 0, 0],
      other: { pan: 25, tilt: 30 },
    });
    expect(mid.aim.framing?.rotation).toBeCloseTo(22.5);
    expect(mid.dmx.slice(4)).toEqual(new Uint8Array(4));
    expect(new DataView(mid.dmx.buffer).getUint16(0)).toBe(Math.round((190 / 360) * 65535));
    expect(sample(8).aim.pan).toBeCloseTo(27.5);
    expect(sample(9.5)).toMatchObject({ aim: target, output: target, rgb: [0, 0, 0] });
    expect(sample(12)).toMatchObject({ aim: target, rgb: [0, 0, 0] });
    expect(sample(13)).toMatchObject({ aim: target, output: target, rgb: [128, 0, 0] });
    expect(sample(14)).toMatchObject({ aim: target, rgb: [255, 0, 0] });
  });
  it('rebuilds earlier references on backward timeline seeks and invalidates in-place edits', () => {
    const { sample, cues, engine } = rig();
    for (const time of [13.5, 8.75, 6, 12, 7.5, 4.5, 9.75, 3])
      expect(sample(time)).toEqual(rig().sample(time));
    cues[3].focus.a.pan = 50;
    engine.invalidateMarks();
    expect(sample(10).output.pan).toBe(50);
    delete cues[3].marks;
    engine.invalidateMarks();
    expect(sample(10).output.pan).toBe(-110);
  });
  it('refreshes the rendered mask and the mark when a designer edits a fixture list in place', () => {
    const { sample, cues, engine } = rig();
    expect(sample(10)).toMatchObject({ output: target, rgb: [0, 0, 0] });
    cues[2].layers[0].mask!.push('a');
    engine.invalidateMarks();
    expect(sample(10)).toMatchObject({ output: { pan: -110 }, rgb: [255, 0, 0] });
    cues[2].layers[0].mask!.pop();
    cues[3].layers[0].liveOverlay = true;
    engine.invalidateMarks();
    expect(sample(12)).toMatchObject({ output: target, rgb: [0, 0, 0] });
  });
  it('honors delayed snap marks at decimal part deadlines even during another part', () => {
    const { sample, cues } = rig({ delay: 0.1, duration: 0 });
    cues[1].transition = {
      parts: [
        {
          number: 1,
          name: 'Out',
          fixtures: ['a'],
          lanes: ['down'],
          delay: 0.1,
          duration: 0.2,
          ease: 'linear',
        },
        { number: 2, name: 'Hold', fixtures: ['b'], lanes: ['beam'], delay: 1, duration: 2, ease: 'linear' },
      ],
    };
    expect(sample(4.25)).toMatchObject({ output: initial, rgb: [64, 0, 0] });
    expect(sample(4.399).output).toMatchObject(initial);
    expect(sample(4.4)).toMatchObject({ output: target, rgb: [0, 0, 0] });
  });
  it('leaves unselected attributes to their individual clocks, with the mark sampled at the opening key', () => {
    const { sample, cues } = rig({ lanes: ['pan', 'zoom'] });
    cues[3].transition = { individual: { a: { tilt: { start: 0.75, end: 1, ease: 'linear' } } } };
    cues[3].layers[0].choreography = {
      beats: 8,
      loop: false,
      keys: [
        { at: 0, level: 1, zoom: 15, ease: 'linear' },
        { at: 8, level: 1, zoom: 45, ease: 'linear' },
      ],
    };
    expect(sample(11).aim).toMatchObject({ pan: 80, tilt: -10, zoom: 15 });
    expect(sample(13).aim).toMatchObject({ pan: 80, tilt: -10 });
    expect(sample(13).aim.zoom).toBeGreaterThan(15);
  });
  it('uses fixture defaults at the first dark cue and ignores inadmissible plans', () => {
    const { sample, cues } = rig();
    cues[0].layers[0].mask = ['b'];
    expect(sample(0).output).toMatchObject({ pan: 5, tilt: 15 });
    expect(sample(2.5).output).toMatchObject({ pan: 42.5, tilt: 37.5 });
    expect(rig({ duration: 12 }).sample(10).output.pan).toBe(-110);
    const blocked = rig();
    delete blocked.cues[2].layers[0].mask;
    expect(blocked.sample(6).output.pan).toBe(120);
  });
  it('keeps a house-facing opening out of physical poses and the sampled packet', () => {
    const { sample, show, cues, patch } = rig();
    delete cues[3].focus.a;
    cues[3].layers[0].movement = 'canopy';
    const late = sample(11);
    expect(late.aim.tilt).toBeGreaterThan(40);
    expect(late.output).toMatchObject({ pan: 5, tilt: 15 });
    expect(late.aim).toEqual(sample(12).aim);
    expect(late.dmx).toEqual(previewCue(show, patch, 2, 0.75, false, 1).slice(0, 8));
  });
  it('sends 16-bit pan, tilt and zoom with zero dimmer on a profiled fixture and leaves its wheel programming intact', () => {
    const { show } = rig();
    const mode = vl3600(true);
    show.fixtures[0] = applyPersonality(show.fixtures[0], mode, true);
    show.fixtures[1].dmxChannel = 55;
    const patch = buildPatch(show.fixtures);
    const dark = previewCue(show, patch, 2, 0.75, false, 1);
    const reveal = previewCue(show, patch, 3, 0.5, false, 1);
    const values = new DataView(dark.buffer, dark.byteOffset);
    expect(values.getUint16(0)).toBe(0);
    expect(values.getUint16(2)).toBe(Math.round(((270 + 80) / 540) * 65535));
    expect(values.getUint16(4)).toBe(Math.round(((135 + 60) / 270) * 65535));
    expect(values.getUint16(8)).toBe(Math.round(((40 - 5.5) / (50 - 5.5)) * 65535));
    expect(dark.slice(2, 10)).toEqual(reveal.slice(2, 10));
    expect(reveal.slice(0, 2)).toEqual(new Uint8Array([255, 255]));
    for (const [slot, ch] of mode.channels.entries()) {
      if (ch.role === 'gobo' || ch.role === 'wheel') expect(dark[slot]).toBe(ch.value ?? 0);
    }
  });
  it('respects disabled heads, master blackout, overlays, executor priority and actual output', () => {
    const { sample, show, cues } = rig();
    const before = sample(5.5);
    expect(sample(10, { blackout: true })).toEqual(before);
    show.fixtures[0].enabled = false;
    expect(sample(10)).toEqual(before);
    show.fixtures[0].enabled = true;
    expect(sample(10, { suppressMarks: true }).output.pan).toBe(-110);
    const bus = {
      cue: cues[0],
      time: 0,
      cueAge: 0,
      level: 1,
      blend: 'replace' as const,
      motion: true,
      mix: 1,
    };
    expect(sample(10, { executors: [bus] })).toMatchObject({ output: initial, rgb: [255, 0, 0] });
    expect(sample(10, { executors: [{ ...bus, motion: false }] }).output.pan).toBe(-110);
    const overlay = { ...cues[2], layers: [{ ...cues[0].layers[0], liveOverlay: true }] };
    expect(sample(10, { cue: overlay }).output.pan).toBe(-110);
    expect(sample(10, { cue: { ...cues[2], layers: cues[0].layers } })).toMatchObject({
      output: initial,
      rgb: [255, 0, 0],
    });
    expect(sample(10, { executors: [{ ...bus, cue: cues[2] }] }).output.pan).toBe(80);
  });
});

describe('Stack and manual mark clocks', () => {
  it('carries travel across consecutive dark calls at actual stack rate and preserves pause', () => {
    const { engine, live, stack } = rig();
    stack.go(0, 1);
    expect(live(500).output).toMatchObject(initial);
    expect(engine.marking).toBe(true);
    expect(live(2500).output.pan).toBe(-25);
    stack.go(2500, 2);
    expect(live(2500).output.pan).toBe(-25);
    stack.setRate(2);
    expect(live(3000).output).toMatchObject(halfway);
    stack.pause();
    expect(live(10000).output).toMatchObject(halfway);
    stack.resume(10000);
    expect(live(12000).output).toMatchObject(target);
    expect(engine.marking).toBe(false);
    stack.go(12000, 3);
    expect(live(12500).output).toMatchObject(target);
  });
  it('transitions from the reached mark on early GO and resumes without a jump on interruption', () => {
    const { live, stack } = rig();
    stack.go(0, 1);
    const mid = live(3500);
    stack.go(3500, 3);
    expect(live(3500)).toEqual(mid);
    const rising = live(4500);
    expect(rising.output.pan).toBeCloseTo(45);
    stack.back(4500);
    expect(live(4500)).toEqual(rising);
  });
  it('does not infer a completed mark if the cue was skipped or never rendered', () => {
    const { live, stack } = rig();
    stack.go(0, 2);
    expect(live(4000).output).toMatchObject(initial);
    stack.go(4000, 3);
    expect(live(4000).output).toMatchObject(initial);
    expect(live(5000).output).toMatchObject(halfway);
    const jump = rig();
    jump.stack.go(0, 1);
    jump.stack.go(5, 3);
    expect(jump.live(5)).toMatchObject({ output: initial, rgb: [255, 0, 0] });
  });
  it.each(['late', 'defined'] as const)('arms %s timing at the chosen live source only', (mode) => {
    const { live, stack, show } = rig({ mode, ...(mode === 'defined' ? { from: 'q2' } : {}), duration: 2 });
    const plan = planMarks(show)[0];
    expect(plan.source).toBe(2);
    stack.go(0, 1);
    expect(live(5000).output).toMatchObject(initial);
    stack.go(5000, 2);
    expect(live(5000).output).toMatchObject(initial);
    expect(live(5000 + (plan.start - 8 + 1) * 1000).output).toMatchObject(halfway);
  });
  it('uses the called cue age on manual GO even with the transport stopped', () => {
    const { sample, cues } = rig();
    const dark = { cue: cues[1], recall: nextRecall(undefined, 0, 1), mix: 1, cueAge: 3.5 };
    expect(sample(0, dark).output).toMatchObject(halfway);
    const reveal = {
      cue: cues[3],
      previous: cues[1],
      recall: nextRecall(undefined, 1, 3.5),
      mix: 0,
      cueAge: 0,
    };
    expect(sample(0, reveal).output).toMatchObject(halfway);
  });
  it('hands off an active timeline mark to a manual cue without restarting its clock', () => {
    const { sample, cues } = rig();
    const mid = sample(7.5);
    const dark = {
      cue: cues[2],
      previous: cues[1],
      recall: nextRecall(undefined, 1, 3.5),
      mix: 0,
      cueAge: 0,
    };
    expect(sample(7.5, dark)).toEqual(mid);
    expect(sample(7.5, { ...dark, mix: 1, cueAge: 1 }).output.pan).toBe(45);
  });
  it('keeps an early automatic follow continuous during an unfinished multipart transition', () => {
    const { cues, show, sample } = rig({ duration: 2 });
    cues[1].transition = {
      parts: [
        {
          number: 1,
          name: 'A hold',
          fixtures: ['b'],
          lanes: ['beam'],
          delay: 1,
          duration: 3,
          ease: 'linear',
        },
      ],
    };
    cues[2].trigger = { kind: 'time', value: 2.5 };
    const stack = new CueStack(cues);
    const watch = (ms: number) => {
      stack.tick(ms, show.bpm);
      return sample(stack.time, {
        cue: cues[stack.current],
        previous: cues[stack.previous],
        mix: stack.mix,
        recall: stack.recall,
        cueAge: stack.age,
        previousAge: stack.previousAge,
      });
    };
    stack.go(0, 1);
    expect(watch(1500).output).toMatchObject(initial);
    expect(watch(2500).output).toMatchObject(halfway);
    expect(stack.current).toBe(2);
    expect(watch(3500).output).toMatchObject(target);
  });
  it('agrees with timeline seeks and the independent Player stack down to 16-bit pan and tilt bytes', () => {
    const { show, offset, sample } = rig();
    const create = (mode: 'stack' | 'timeline') =>
      new PlayerRenderer({ mode, audio: 'clock', show, sensitivity: 1 }, new Uint8Array());
    for (const time of [4.5, 7.5, 9.5, 12.25]) {
      const player = create('timeline');
      player.sample(0, { action: 'seek', value: time });
      const rendered = player.sample(0, { action: 'go' });
      expect(rendered.packet.slice(offset, offset + 8)).toEqual(sample(time).dmx);
    }
    const stack = create('stack');
    stack.sample(0, { action: 'load', value: 2 });
    stack.sample(0, { action: 'go' });
    for (let ms = 25; ms < 4000; ms += 25) stack.sample(ms);
    stack.sample(4000, { action: 'go' });
    for (let ms = 4025; ms < 8000; ms += 25) stack.sample(ms);
    const ready = stack.sample(8000, { action: 'go' });
    expect(ready.packet.slice(offset, offset + 8)).toEqual(sample(12).dmx);
    expect(stack.sample(8300).packet.slice(offset, offset + 8)).toEqual(sample(12.3).dmx);
  });
});
