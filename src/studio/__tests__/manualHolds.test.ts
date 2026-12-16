import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { nextRecall } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { validateShow, type Cue } from '../model';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import type { TrackedLook } from '../tracking';

const move = <T extends string | number>(value: T) => ({ kind: 'move', owner: 'operator', value }) as const;
const holds = (id: string, look: TrackedLook) => new Map([[id, look]]);
function rig() {
  const show = createShow('blank');
  const head = applyPersonality(
    fixture('moving_head', 'truss'),
    touringModes().find((m) => m.catalog === 'rivale-65')!,
    true,
  );
  show.fixtures = autoPatch([
    { ...head, id: 'head' },
    { ...fixture('matrix', 'center'), id: 'wall', ledCount: 4 },
    { ...fixture('spot', 'center'), profile: 'dimmer', id: 'dim' },
  ]);
  show.duration = 18;
  show.master = show.levels.center = show.levels.truss = 1;
  show.cues = ['#ff0000', '#00ff00', '#0000ff'].map((color, i): Cue => ({
    id: 'q' + i,
    name: 'Cue ' + i,
    time: i * 6,
    fade: i ? 2 : 0,
    notes: '',
    focus: {},
    layers: [
      makeLayer({ effect: 'solid', signal: 'off', target: 'all', colors: [color, color, color], level: 1 }),
    ],
  }));
  show.cues[0].tracking = {
    head: { pan: move(-25), tilt: move(12), zoom: move(18), blade1a: move(0.1), blade1b: move(0.2) },
  };
  show.cues[1].tracking = { head: { pan: move(25), blade1a: move(0.5), blade1b: move(0.4) } };
  const bus = { ...makeExecutor(1, [show.cues[2]]), attack: 0, release: 0, motion: true };
  const priority = {
    ...makeExecutor(2, [show.cues[0]]),
    attack: 0,
    release: 0,
    trackingPriority: 75,
    motion: true,
  };
  priority.steps[0].tracking = {
    head: { pan: move(42), blade1a: move(0.8), tilt: move(35), level: move(0.8) },
    wall: { 'cell:1:level': move(0.6), 'cell:2:color': move('#00ff00') },
  };
  show.executors = [bus, priority];
  validateShow(show);
  const rack = new PlaybackRack();
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const go = () => {
    rack.change(bus, 'go', 0, show.bpm);
    rack.change(priority, 'go', 0, show.bpm);
  };
  const render = (programmer?: Playback['programmer'], options: Partial<Playback> = {}) => {
    const frame = engine.render({
      show,
      cue: show.cues[0],
      mix: 1,
      time: 1,
      blackout: false,
      audio,
      executors: rack.advance(options.time ?? 1, show.bpm),
      programmer,
      ...options,
    });
    return {
      head: [...frame.rgb.get('head')!],
      wall: [...frame.rgb.get('wall')!],
      dim: [...frame.rgb.get('dim')!],
      matrix: frame.matrixImage,
      aim: frame.aim.get('head')!,
      output: engine.outputAim.get('head')!,
    };
  };
  return { show, go, engine, render };
}
describe('transient programmer holds', () => {
  it('wins over running layer and tracked playback handles, then exposes their current look on release', () => {
    const { go, render, show } = rig();
    go();
    const baseline = render();
    expect(baseline.head).toEqual([0, 0, 204]);
    expect(baseline.wall.slice(0, 6)).toEqual([0, 0, 153, 0, 255, 0]);
    expect(baseline.output.pan).toBe(42);
    expect(baseline.output.native?.blade1a).toBe(0.8);
    const original = structuredClone(show);
    const manual = new Map<string, TrackedLook>([
      [
        'head',
        {
          pan: -14,
          level: 0.25,
          color: '#ff00ff',
          zoom: 27,
          blade1a: 0.65,
          indexedGobo: 'rivale-65:1@reverse50',
          prism1: 'rivale-65:1',
        },
      ],
      [
        'wall',
        {
          cells: new Map([
            [1, { level: 1 }],
            [2, { color: '#ffff00' }],
          ]),
        },
      ],
    ]);
    const held = render(manual);
    expect(held.head).toEqual([64, 0, 64]);
    expect(held.wall).toEqual([0, 0, 255, 255, 255, 0, 0, 0, 255, 0, 0, 255]);
    for (const aim of [held.aim, held.output])
      expect(aim).toMatchObject({
        pan: -14,
        tilt: 35,
        zoom: 27,
        native: { blade1a: 0.65 },
        indexedGobo: 'rivale-65:1@reverse50',
        prism1: 'rivale-65:1',
      });
    expect(render()).toEqual(baseline);
    expect(show).toEqual(original);
  });
  it('uses parent and cell percentages after group and master gain exactly once', () => {
    const { show, render } = rig();
    show.master = 0.5;
    show.levels.center = 0.5;
    const manual = holds('wall', {
      level: 0.5,
      color: '#00ff00',
      cells: new Map([
        [3, { color: '#ffffff' }],
        [1, { level: 1 }],
        [2, { level: 0 }],
      ]),
    });
    expect(render(manual).wall).toEqual([0, 64, 0, 0, 0, 0, 32, 32, 32, 0, 32, 0]);
    expect(render(holds('wall', { color: '#0000ff' })).wall.slice(0, 3)).toEqual([0, 0, 64]);
    expect(render(holds('wall', { level: 0, cells: new Map([[2, { level: 0.5 }]]) })).wall).toEqual([
      0, 0, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(render().matrix).toBe(false);
    expect(render(manual).matrix).toBe(true);
    expect(render().matrix).toBe(false);
  });
  it('preserves darkness on color-only holds and projects explicit levels as neutral on dimmers', () => {
    const { show, render } = rig();
    show.cues[0].layers[0].level = 0;
    expect(render(holds('wall', { color: '#ff00ff' })).wall.every((b) => b === 0)).toBe(true);
    expect(render(holds('wall', { cells: new Map([[3, { level: 0.5 }]]) })).wall).toEqual([
      0, 0, 0, 0, 0, 0, 128, 128, 128, 0, 0, 0,
    ]);
    expect(render(holds('dim', { level: 0.5, color: '#ff0000' })).dim).toEqual([128, 128, 128]);
  });
  it('never relights a disabled fixture or a blacked-out, solo-excluded or muted bus during a fade', () => {
    const { show, render, go } = rig();
    go();
    const manual = holds('wall', { level: 1, color: '#ffffff', cells: new Map([[2, { level: 1 }]]) });
    for (const options of [
      {},
      { previous: show.cues[0], cue: show.cues[1], mix: 0.25, recall: nextRecall() },
    ]) {
      const black = (p: Partial<Playback> = {}) =>
        expect(render(manual, { ...options, ...p }).wall.every((b) => b === 0)).toBe(true);
      black({ blackout: true });
      black({ solo: 'truss' });
      show.master = 0;
      black();
      show.master = 1;
      show.levels.center = 0;
      black();
      show.levels.center = 1;
      show.fixtures[1].enabled = false;
      black();
      show.fixtures[1].enabled = true;
      expect(render(manual, options).wall.every((b) => b === 255)).toBe(true);
    }
  });
  it('paints above lyric accents while retaining the unclaimed peak', () => {
    const { show, render } = rig();
    show.lyrics = [
      {
        text: 'Pulse',
        time: 1,
        accent: { color: '#00ff00', duration: 1, shape: 'hit', target: 'all', level: 1 },
      },
    ];
    show.master = 0.6;
    expect(render().head).toEqual([0, 153, 0]);
    expect(render(holds('head', { color: '#ff00ff' })).head).toEqual([153, 0, 153]);
    expect(render(holds('head', { level: 0.5 })).head).toEqual([0, 77, 0]);
  });
  it('does not bake held motion, framing or LED values into a frozen GO endpoint', () => {
    const { show, render } = rig();
    const recall = nextRecall(undefined, 0);
    const first = { previous: show.cues[0], cue: show.cues[1], mix: 0.5, recall };
    const baseline = render(undefined, first);
    expect(baseline.matrix).toBe(false);
    const manual = new Map<string, TrackedLook>([
      ['head', { pan: 60, blade1a: 0.9 }],
      ['wall', { color: '#0000ff', level: 1 }],
    ]);
    const held = render(manual, first);
    expect(held.output.pan).toBe(60);
    expect(held.output.native?.blade1a).toBe(0.9);
    expect(held.wall.slice(0, 3)).toEqual([0, 0, 255]);
    const released = render(undefined, {
      previous: show.cues[1],
      cue: show.cues[2],
      mix: 0,
      recall: nextRecall(recall, 1),
    });
    expect(released.matrix).toBe(false);
    expect(released.wall).toEqual(baseline.wall);
    expect(released.output).toEqual(baseline.output);
    expect(released.aim).toEqual(baseline.aim);
  });
  it('applies position before follow pickups and a single damped motor pass', () => {
    const { render } = rig();
    const manual = holds('head', { pan: 60, tilt: 40, zoom: 30, color: '#ff00ff' });
    const base = render(undefined, { motionTime: 0 });
    const held = render(manual, { motionTime: 0.025 });
    expect(held.output.pan).toBeGreaterThan(base.output.pan);
    expect(held.output.pan).toBeLessThan(60);
    expect(held.aim.pan).toBeCloseTo(held.output.pan);
    const pickup = render(manual, { pickups: new Map([['head', { aim: { pan: 7, tilt: 9 }, gain: 0.5 }]]) });
    expect(pickup.head).toEqual([128, 0, 128]);
    for (const aim of [pickup.aim, pickup.output]) expect(aim).toMatchObject({ pan: 7, tilt: 9, zoom: 30 });
    expect(render().output).toMatchObject({ pan: -25, tilt: 12, zoom: 18 });
  });
  it('can bind a private preview engine to live tap tempo without clearing or replacing the live clock', () => {
    const { show, engine } = rig();
    const clock = engine.speedMasters;
    clock.tap(1, 0);
    expect(clock.tap(1, 400)).toBe(150);
    const preview = new ShowEngine(clock);
    preview.prepare(show.fixtures, undefined, false);
    expect(preview.speedMasters).toBe(clock);
    expect(clock.cycles(show.cues[0], 1, 1, 60)).toBe(2.5);
    expect(preview.frame).not.toBe(engine.frame);
    expect(preview.outputAim).not.toBe(engine.outputAim);
    preview.prepare(show.fixtures);
    expect(clock.cycles(show.cues[0], 1, 1, 60)).toBe(1);
  });
});
