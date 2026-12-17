import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { paintConsole } from '../consoleInput';
import { ShowEngine, type Playback } from '../engine';
import { validateShow } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { PlayerCore } from '../playerCore';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { editTracking } from '../tracking';
import { receiveRig } from '../virtualRig';

const path = [
  { time: 0, value: 10 },
  { time: 0.2, value: 30 },
  { time: 0.6, value: 10 },
];

function rig(catalog = 'rivale-65', keys = path) {
  const show = createShow('blank');
  show.equipmentPreview = true;
  show.master = show.levels.truss = 1;
  show.duration = 8;
  const mode = touringModes().find((p) => p.catalog === catalog)!;
  show.fixtures = [
    applyPersonality(fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'lamp' }), mode, true),
  ];
  show.cues = [0, 4].map((time, i) => ({ ...show.cues[0], id: 'q' + i, time, fade: i ? 1 : 0 }));
  const zoom = { id: 'lamp', attr: 'zoom', owner: 'operator', operation: 'track' } as const;
  show.cues = editTracking(show.cues, { ...zoom, index: 0, value: keys[0].value, keys });
  show.cues = editTracking(show.cues, { ...zoom, index: 1, value: 25 });
  validateShow(show);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const render = (time: number, extra: Partial<Playback> = {}) => {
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
    const motor = engine.outputAim.get('lamp')!.zoom!;
    expect(frame.aim.get('lamp')!.zoom).toBeCloseTo(motor, 10);
    return { motor, rgb: frame.rgb };
  };
  return { show, render, engine };
}

const damped = (start: number, goal: number, dt = 0.025) => start + (goal - start) * (1 - Math.exp(-11 * dt));

describe('Recorded zoom response', () => {
  it.each([
    ['rivale-65', 0.0004],
    ['rogue-r2x-wash-17', 0.055],
  ] as const)(
    'tracks changing direction through the %s preview and encoded virtual rig',
    (mode, tolerance) => {
      const { show, render, engine } = rig(mode);
      const patch = buildPatch(show.fixtures);
      const receiver = { protocol: 'Art-Net' as const, start: 0, records: new Map() };
      const out = { rgb: new Map(), aim: new Map() };
      for (let tick = 0; tick <= 28; tick++) {
        const time = tick / 40;
        const { motor, rgb } = render(time, { programmer: new Map([['lamp', { color: '#aa2277' }]]) });
        const target = time < 0.2 ? 10 + 100 * time : Math.max(10, 40 - 50 * time);
        expect(motor).toBeCloseTo(target, 10);
        receiveRig(encodeDmx(patch, rgb, false, engine.outputAim), patch, receiver);
        paintConsole(out, receiver, 0, patch, show);
        expect(Math.abs(out.aim.get('lamp').zoom - target)).toBeLessThan(tolerance);
      }
    },
  );

  it('preserves ordinary damping on an abrupt zoom step or a scalar cue', () => {
    const { show, render } = rig('rivale-65', [path[0], { time: 0.025, value: 50 }]);
    render(0);
    const step = render(0.025).motor;
    expect(step).toBeCloseTo(damped(10, 50), 10);
    expect(render(4, { cue: show.cues[1], motionTime: 0.05 }).motor).toBeCloseTo(damped(step, 25), 10);
  });

  it('does not lead across seeks, stalls or a paused inspection', () => {
    const { render } = rig();
    render(0);
    const located = render(0.4, { motionTime: 0.025 }).motor;
    expect(located).toBeCloseTo(damped(10, 20), 10);
    const back = render(0.175, { motionTime: 0.05 }).motor;
    expect(back).toBeCloseTo(damped(located, 27.5), 10);
    expect(render(0.2, { motionTime: 0.35 }).motor).toBeCloseTo(damped(back, 30, 0.1), 10);
    expect(render(0.2, { motionTime: undefined }).motor).toBe(30);
    expect(render(0.025).motor).toBeCloseTo(12.5, 10);
  });

  it('does not carry velocity into an edited path or across a motion executor', () => {
    const { show, render } = rig();
    render(0);
    show.cues = editTracking(show.cues, {
      id: 'lamp',
      attr: 'zoom',
      owner: 'operator',
      operation: 'track',
      index: 0,
      value: 10,
      keys: [path[0], { time: 0.2, value: 26 }],
    });
    const edited = render(0.025).motor;
    expect(edited).toBeCloseTo(damped(10, 12), 10);
    const bus = {
      cue: { ...show.cues[0], tracking: undefined, layers: [makeLayer({ zoom: 14, target: 'all' })] },
      mix: 1,
      time: 0.05,
      cueAge: 0.05,
      blend: 'replace' as const,
      motion: true,
      level: 1,
    };
    const overridden = render(0.05, { executors: [bus] }).motor;
    expect(overridden).toBeCloseTo(damped(edited, 14), 10);
    expect(render(0.075).motor).toBeCloseTo(damped(overridden, 16), 10);
  });

  it('drops the lane on ownership changes, even at a coincident zoom value', () => {
    const { render } = rig();
    render(0, { programmer: new Map([['lamp', { zoom: 10 }]]) });
    const released = render(0.025).motor;
    expect(released).toBeCloseTo(damped(10, 12.5), 10);
    const resumed = render(0.05).motor;
    expect(resumed).toBeCloseTo(15 + (released - 12.5) * Math.exp(-11 * 0.025), 10);
    const held = render(0.075, { programmer: new Map([['lamp', { zoom: 28 }]]) }).motor;
    expect(held).toBeCloseTo(damped(resumed, 28), 10);
    const picked = render(0.1, { pickups: new Map([['lamp', { aim: { pan: 0, tilt: 0 }, gain: 1 }]]) }).motor;
    expect(picked).toBeCloseTo(damped(held, 20), 10);
    expect(render(0.125).motor).toBeCloseTo(damped(picked, 22.5), 10);
  });

  it('respects the beam fade even if its first value equals the lane', () => {
    const { show, render } = rig();
    render(0.125);
    // Both incoming and outgoing beams are at 25° here.
    const fade = render(0.15, { previous: show.cues[1], mix: 0.5 }).motor;
    expect(fade).toBeCloseTo(damped(22.5, 25), 10);
    expect(render(0.175).motor).toBeCloseTo(damped(fade, 27.5), 10);
  });

  it.each(['stack', 'timeline'] as const)('freezes and resumes on the %s motor clock', (mode) => {
    const player = new PlayerCore(rig().show, mode, () => audio);
    const zoom = (ms: number) => player.tick(ms).aim.get('lamp')!.zoom;
    player.command('go', 0);
    expect(zoom(0)).toBe(10);
    expect(zoom(25)).toBeCloseTo(12.5);
    player.command('pause', 25);
    expect(zoom(3025)).toBeCloseTo(12.5);
    player.command('resume', 3025);
    expect(zoom(3050)).toBeCloseTo(15);
  });
});
