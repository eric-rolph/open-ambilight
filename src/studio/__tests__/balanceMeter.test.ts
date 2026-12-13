import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { balanceZones } from '../balance';
import { contributingLayers, measureLook } from '../balanceMeter';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Cue, type Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { cueChecks } from '../tourAudit';

function solid(color: string, props: Partial<Layer> = {}) {
  return makeLayer({
    effect: 'solid',
    colors: [color, color, color],
    level: 1,
    signal: 'off',
    ...props,
  });
}
function look(name: string, ...layers: Layer[]): Cue {
  return { name, id: name, time: 0, fade: 0, notes: '', layers, focus: {} };
}
function rig() {
  const show = createShow('blank');
  show.master = 1;
  show.fixtures = [
    fixture('moving_head', 'truss', 0.5, 0.5, 0.3, { id: 'beam' }),
    fixture('strip', 'center', 0.5, 0.5, 0.3, { id: 'bar', ledCount: 3 }),
    fixture('matrix', 'floor', 0.5, 0.5, 0.3, { id: 'matrix', ledCount: 5, enabled: false }),
    fixture('ring', 'rim', 0.5, 0.5, 0.3, { id: 'ring', ledCount: 1 }),
  ];
  show.cues = [
    look(
      'Key',
      solid('#ff0000', { target: 'truss' }),
      solid('#0000ff', { mask: ['bar', 'matrix'], level: 0.5 }),
    ),
  ];
  return validateShow(show);
}

describe('isolated cue balance', () => {
  it('counts dark and disabled pixels, separates fixture and pixel weighting, and normalizes colors', () => {
    const s = rig();
    const before = structuredClone(s);
    const { zones, fixtures } = measureLook(s, { cue: 0 });
    expect(s).toEqual(before);
    expect(Object.keys(zones)).toEqual(Object.keys(balanceZones));
    expect(zones.all).toMatchObject({
      count: 4,
      pixels: 10,
      lit: 2,
      peak: 1,
      share: 1,
      clip: 0.1,
      color: '#a900ff',
    });
    expect(zones.all.mean).toBeCloseTo((255 + 3 * 128) / (10 * 255));
    expect(zones.all.level).toBeCloseTo((1 + 128 / 255) / 4);
    expect(zones.heads).toEqual(zones.moving);
    expect(zones.moving).toEqual(fixtures[0]);
    expect(zones.truss.share).toBeCloseTo(255 / (255 + 3 * 128));
    expect(zones.strip).toEqual(fixtures[1]);
    expect(zones.center.color).toBe('#0000ff');
    expect(zones.pixels).toMatchObject({ count: 3, pixels: 9, lit: 1, peak: 128 / 255, clip: 0 });
    expect(zones.matrix).toEqual(fixtures[2]);
    expect(zones.matrix).toMatchObject({ count: 1, pixels: 5, color: '#000000', share: 0, lit: 0 });
    expect(zones.other).toEqual(fixtures[3]);
    expect(zones.spots).toMatchObject({ count: 0, pixels: 0, mean: 0, share: 0, level: 0, peak: 0, clip: 0 });
    expect(fixtures.reduce((n, f) => n + f.share, 0)).toBeCloseTo(1);
  });

  it('uses the original cue window and counts a fixture illuminated on any probe only once', () => {
    const s = rig();
    s.duration = 20;
    s.cues.push({ ...look('Hit', solid('#00ff00', { signal: 'bass', amount: 1 })), time: 10 });
    const music = vi.fn((time: number) => ({
      ...EMPTY_AUDIO_ANALYSIS,
      active: true,
      bass: time < 11 ? 1 : time < 16 ? 0.5 : 0,
    }));
    const meter = measureLook(s, { cue: 1 }, music);
    expect(music.mock.calls.map(([t]) => t)).toEqual([10.3, 13.8, 18.2]);
    expect(meter.zones.all).toMatchObject({ lit: 3, peak: 1, color: '#00ff00' });
    expect(meter.zones.all.clip).toBeCloseTo(5 / 30);
    expect(meter.zones.all.mean).toBeCloseTo(((255 + 128) * 5) / (30 * 255));
    expect(meter.zones.all.mean).toBe(cueChecks(s, s, music).run(1).before.light);
  });

  it('matches real tour checks on a festival cue and on a selected looping playback step', () => {
    const s = createShow('amphitheatre');
    const x = makeExecutor(32, [look('Lead', solid('#ff0000')), look('Step', solid('#00ff00'))]);
    x.mode = 'loop';
    x.level = 0.63;
    s.executors = [x];
    const checks = cueChecks(s, s);
    for (const [i, key] of [
      [3, { cue: 3 }],
      [s.cues.length + 1, { cue: 0, slot: 32, step: 1 }],
    ] as const) {
      const result = measureLook(s, key).zones.all;
      const sample = checks.run(i).before;
      expect(result.lit).toBe(sample.lit);
      expect(result.peak).toBe(sample.peak / 255);
      expect(result.mean).toBe(sample.light);
      if ('step' in key) expect(result.color).toBe('#00ff00');
    }
  });

  it('reflects the live grades once on both the cue and its isolated playback snapshot', () => {
    const s = rig();
    s.cues[0].balance = {
      moving: { gain: 0.5, saturation: 1, hue: 120 },
      strip: { gain: 2, saturation: 0, hue: 0 },
    };
    s.executors = [makeExecutor(53, s.cues)];
    const base = measureLook(s, { cue: 0 });
    expect(base.zones.moving).toMatchObject({ peak: 128 / 255, color: '#00ff00' });
    expect(base.zones.strip).toMatchObject({ clip: 1, color: '#ffffff' });
    expect(measureLook(s, { cue: 0, slot: 53, step: 0 })).toEqual(base);
    s.cues[0].balance.moving!.gain = 0;
    expect(measureLook(s, { cue: 0 }).zones.moving.lit).toBe(0);
    expect(measureLook(s, { cue: 0, slot: 53, step: 0 })).toEqual(base);
  });

  it('lists enabled layer routes in editor order and invalidates changed mask contents', () => {
    const s = rig();
    const layers = s.cues[0].layers;
    layers.push(
      solid('#ffffff', { mask: [] }),
      solid('#ffffff', { enabled: false }),
      solid('#ffffff', { mask: ['matrix'] }),
      solid('#ffffff', { mask: ['ring'], target: 'truss' }),
    );
    expect(contributingLayers(s, { cue: 0 }, 'heads')).toEqual([0]);
    expect(contributingLayers(s, { cue: 0 }, 'pixels')).toEqual([1, 5]);
    expect(contributingLayers(s, { cue: 0 }, 'floor')).toEqual([]);
    expect(contributingLayers(s, { cue: 0 }, 'all')).toEqual([0, 1, 5]);
    expect(measureLook(s, { cue: 0 }).zones.other.lit).toBe(1);
    layers[5].mask!.length = 0;
    expect(measureLook(s, { cue: 0 }).zones.other.lit).toBe(0);
    s.executors = [makeExecutor(1, [look('Step', solid('#ff0000', { target: 'rim' }))])];
    expect(contributingLayers(s, { cue: 0, slot: 1 }, 'other')).toEqual([0]);
    expect(contributingLayers(s, { cue: 0, slot: 1 }, 'strip')).toEqual([]);
  });

  it('handles blackout levels, empty plots and missing selections without inventing light', () => {
    const s = rig();
    s.master = 0;
    expect(measureLook(s, { cue: 0 }).zones.all).toMatchObject({ lit: 0, share: 0, color: '#000000' });
    s.master = 0.007;
    expect(measureLook(s, { cue: 0 }).zones.all).toMatchObject({ lit: 0, peak: 2 / 255 });
    expect(measureLook(createShow('blank'), { cue: 0 }).zones.all).toMatchObject({ count: 0, mean: 0 });
    expect(() => measureLook(s, { cue: 1 })).toThrow(/cue/);
    expect(() => measureLook(s, { cue: 0, slot: 25, step: 2 })).toThrow(/playback/);
    expect(() => contributingLayers(s, { cue: -1 }, 'all')).toThrow(/cue/);
  });
});
