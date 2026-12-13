import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { neutralGrade } from '../balance';
import { measureLook } from '../balanceMeter';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { auditionExecutor, isolatedExecutor } from '../executorRuntime';
import { validateShow, type Show } from '../model';
import { buildPatch } from '../patch';
import { preflight } from '../preflight';
import { createShow, fixture, makeLayer } from '../presets';
import { cueChecks } from '../tourAudit';

const off = { ...neutralGrade, gain: 0 };
const inspect = (show: Show) => preflight(show, buildPatch(show.fixtures));
function rig() {
  const show = createShow('blank');
  show.master = 1;
  show.fixtures = [fixture('moving_head', 'truss', 0.4, 0.3, 0.7, { id: 'key' })];
  show.cues = show.cues.slice(0, 1);
  show.cues[0].layers = [
    makeLayer({
      name: 'Front',
      effect: 'solid',
      colors: ['#ff3300', '#ff3300', '#ff3300'],
      level: 1,
      signal: 'off',
    }),
  ];
  return validateShow(show);
}

describe('Isolated playback color', () => {
  it('shows a Multiply filter through both the meter and tour check, without changing the live blend', () => {
    const show = rig();
    const x = makeExecutor(3, [show.cues[0], show.cues[0]]);
    show.executors = [x];
    x.blend = 'multiply';
    x.mode = 'loop';
    x.level = 0.5;
    x.motion = true;
    x.steps[1].balance = { heads: { ...neutralGrade, hue: 120 } };
    show.cues[0].layers[0].colors[0] = '#000000';
    const saved = structuredClone(show);
    const look = { cue: 0, slot: 3, step: 1 };
    const first = measureLook(show, { ...look, step: 0 });
    const second = measureLook(show, look);
    expect(first.zones.all).toMatchObject({ lit: 1, peak: 128 / 255, color: '#ff3400' });
    expect(second.zones.all).toMatchObject({ lit: 1, peak: 128 / 255, color: '#00ff34' });
    const checks = cueChecks(show, show);
    const row = checks.run(2);
    expect(row).toMatchObject({
      slot: 3,
      step: 1,
      after: { lit: 1, movers: 1, peak: 128, light: second.zones.all.mean },
    });
    expect(checks.unused()).toEqual([]);
    const live = auditionExecutor(x, show.bpm, 2, 2);
    const isolated = isolatedExecutor(x, show.bpm, 2, 2);
    expect(isolated).toEqual({ ...live, blend: 'replace' });
    expect(live.blend).toBe('multiply');
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const rgb = (executor: typeof live) => [
      ...engine
        .render({
          show,
          cue: show.cues[0],
          executors: [executor],
          time: 2,
          mix: 1,
          audio: EMPTY_AUDIO_ANALYSIS,
          blackout: false,
        })
        .rgb.get('key')!,
    ];
    expect(rgb(isolated)).toEqual([0, 128, 26]);
    expect(rgb(live)).toEqual([0, 0, 0]);
    expect(show).toEqual(saved);
  });

  it.each(['replace', 'htp', 'add'] as const)(
    'retains %s behavior and samples short loops within the show',
    (blend) => {
      const show = rig();
      show.duration = 2;
      const x = makeExecutor(1, show.cues);
      x.blend = blend;
      show.executors = [x];
      expect(isolatedExecutor(x, show.bpm, 1)).toEqual(auditionExecutor(x, show.bpm, 1, 1));
      const probe = vi.fn((time: number) => ({ ...EMPTY_AUDIO_ANALYSIS, bass: time / 2 }));
      measureLook(show, { cue: 0, slot: 1 }, probe);
      const samples = [[0.06], [0.76], [1.64]];
      expect(probe.mock.calls).toEqual(samples);
      probe.mockClear();
      cueChecks(show, show, probe).run(1);
      expect(probe.mock.calls).toEqual([...samples, ...samples]);
    },
  );
});

describe('Additive playback headroom', () => {
  it('never dims a boosted channel, preserves a boosted overlay and saturates ordinary sums before master', () => {
    const show = rig();
    show.master = 0.5;
    const base = show.cues[0];
    base.layers[0].colors[0] = '#c80064';
    const x = makeExecutor(3, [base]);
    x.blend = 'add';
    x.level = 1;
    const over = x.steps[0];
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const rgb = (active = true) => [
      ...engine
        .render({
          show,
          cue: base,
          mix: 1,
          time: 1,
          audio: EMPTY_AUDIO_ANALYSIS,
          blackout: false,
          executors: active ? [auditionExecutor(x, show.bpm, 1, 1)] : [],
        })
        .rgb.get('key')!,
    ];
    // Legacy 8-bit Add still clips red at 255 before the 50% master.
    expect(rgb()).toEqual([128, 0, 100]);
    base.balance = { heads: { ...neutralGrade, gain: 2 } };
    over.layers[0].colors[0] = '#000000';
    expect(rgb(false)).toEqual([200, 0, 100]);
    expect(rgb()).toEqual(rgb(false));
    // Different channels can simultaneously carry headroom on opposite buses.
    over.layers[0].colors[0] = '#01a040';
    over.balance = { moving: { ...neutralGrade, gain: 2 } };
    expect(rgb()).toEqual([200, 160, 128]);
    over.balance.moving!.gain = 0;
    expect(rgb()).toEqual(rgb(false));
  });
});

describe('Balance in preflight', () => {
  it.each(['all', 'truss', 'heads', 'moving'] as const)(
    'recognizes zero %s gain without hiding movement checks',
    (zone) => {
      const show = rig();
      show.cues[0].balance = { [zone]: off };
      show.cues[0].layers[0].movement = 'canopy';
      const issues = inspect(show);
      expect(issues).toContainEqual(expect.objectContaining({ title: 'No lit cues found', cueIndex: 0 }));
      expect(issues).toContainEqual(
        expect.objectContaining({
          title: 'Inactive layer targets',
          detail: expect.stringContaining('zero balance gain'),
        }),
      );
      expect(issues).toContainEqual(expect.objectContaining({ title: 'House movements are preview only' }));
    },
  );
  it('follows masks across groups and considers remaining active fixtures even when their neighbors are muted', () => {
    const show = rig();
    const cue = show.cues[0],
      layer = cue.layers[0];
    show.fixtures.push(fixture('strip', 'truss', 0.2, 0.3, 0.4, { id: 'bar', dmxUniverse: 2 }));
    cue.balance = { moving: off, pixels: { ...neutralGrade, saturation: 0, hue: 180 } };
    layer.target = 'truss';
    const dark = () => inspect(show).some((r) => r.title === 'No lit cues found');
    expect(dark()).toBe(false);
    layer.target = 'floor';
    layer.mask = ['key'];
    expect(dark()).toBe(true);
    layer.mask.push('bar');
    expect(dark()).toBe(false);
    show.fixtures[1].enabled = false;
    expect(dark()).toBe(true);
    show.fixtures[1].enabled = true;
    cue.balance.strip = off;
    expect(dark()).toBe(true);
  });
  it('keeps per-cue and per-step color reach separate and still checks the physical aim of a dark mover', () => {
    const show = rig();
    const cue = show.cues[0];
    const x = makeExecutor(9, [cue, cue]);
    x.motion = true;
    x.steps[1].layers[0].point = { x: 0.4, y: 0.1, depth: 0.3 };
    x.steps[1].balance = { moving: off };
    show.executors = [x];
    show.cues.push({ ...cue, id: 'second', time: 3, balance: { heads: off } });
    const issues = inspect(show);
    expect(issues.filter((r) => r.title === 'Unreachable playback targets')).toMatchObject([
      { detail: expect.stringMatching(/Slot 9 .*Step 2 .*zero balance gain/) },
    ]);
    expect(issues.filter((r) => r.title === 'Unreachable focus point')).toMatchObject([
      { detail: expect.stringMatching(/Slot 9 .*Step 2/) },
    ]);
    expect(issues.filter((r) => r.title === 'Cues without a light source')).toMatchObject([{ cueIndex: 1 }]);
    expect(issues.some((r) => r.title === 'No lit cues found')).toBe(false);
  });
});
