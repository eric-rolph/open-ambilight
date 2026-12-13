import { describe, expect, it } from 'vitest';
import { builtIn, demoMap, initialDirection, stageMap } from '../score';
import {
  framePreset,
  frameArea,
  frameName,
  frameSettings,
  chooseFraming,
  validFraming,
  type Framing,
} from '../framing';
import { blendPose } from '../heads';
import { fixture, makeLayer } from '../presets';
import { scoreFrames } from '../beamScore';

describe('Framing in the song score', () => {
  const score = (framing?: 'facets' | 'theatre') =>
    stageMap(demoMap(120, 128), builtIn('prism'), { ...initialDirection, beams: 'phrases', framing }, [
      'truss',
      'wings',
      'floor',
    ]);
  it('leaves programmed rig cuts alone unless explicitly requested', () => {
    expect(
      score()
        .flatMap((c) => c.layers)
        .every((l) => !l.framing),
    ).toBe(true);
  });
  it('gives the iris owner the framing edit and keeps the downbeat clear', () => {
    const cues = score('facets');
    const shaped = cues.flatMap((c) => c.layers).filter((l) => l.framing);
    expect(shaped.length).toBeGreaterThan(10);
    expect(shaped.every((l) => validFraming(l.framing) && l.iris !== undefined && l.target !== 'all')).toBe(
      true,
    );
    expect(shaped.every((l) => frameArea(l.framing!) > 0)).toBe(true);
    const group = (i: number) => cues[i].layers.find((l) => l.target === 'truss' && l.iris !== undefined);
    expect(group(3)?.framing?.angles).toEqual([0, -14, 0, 14]);
    expect(group(5)?.framing).toEqual(framePreset('open'));
    const hold = cues[4].layers.find((l) => l.framing)?.framing;
    expect(hold?.cuts).toEqual(framePreset('slit').cuts);
    expect(frameArea(hold!)).toBeLessThan(0.12);
    const theatre = score('theatre')
      .flatMap((c) => c.layers)
      .filter((l) => l.framing);
    expect(theatre.some((l) => frameName(l.framing) === 'Portrait')).toBe(true);
    expect(theatre.every((l) => l.framing!.rotation === 0)).toBe(true);
  });
  it('respects inactive banks and creates independent edits for each group', () => {
    const layers = [
      makeLayer({ target: 'truss', level: 1 }),
      makeLayer({ target: 'wings', level: 1 }),
      makeLayer({ target: 'truss', enabled: false }),
      makeLayer({ target: 'all', level: 1 }),
    ];
    scoreFrames(layers, { ...demoMap(120, 128).moments[0], scene: 'build' }, 'facets', 0.8, 0);
    expect(layers[0].framing?.rotation).toBe(-layers[1].framing!.rotation);
    layers[0].framing!.cuts[0] = 0.82;
    expect(layers[1].framing!.cuts[0]).not.toBe(0.82);
    expect(layers.slice(2).every((l) => !l.framing)).toBe(true);
  });
  it('uses the independent beam fade when releasing a cue back to a framed fixture', () => {
    const f = fixture('moving_head', 'truss');
    f.framing = framePreset('diamond');
    const from = framePreset('trapezoid');
    const mixed = blendPose(f, { pan: 10, tilt: 0, framing: from }, { pan: 50, tilt: 30 }, 0.1, 0.6);
    expect(mixed.pan).toBe(14);
    expect(mixed.framing?.rotation).toBeCloseTo(27);
    expect(mixed.framing?.angles[1]).toBeCloseTo(-5.6);
    expect(mixed.framing?.cuts[1]).toBeCloseTo(0.206);
    expect(from).toEqual(framePreset('trapezoid'));
  });
  it('keeps a custom cut in a preset menu and distinguishes open from inherit', () => {
    const target: { framing?: Framing } = { framing: framePreset('box') };
    target.framing!.rotation = 42;
    const key = frameSettings(target.framing).key;
    chooseFraming(target, key);
    expect(target.framing?.rotation).toBe(42);
    chooseFraming(target, 'open');
    expect(frameName(target.framing)).toBe('Open');
    chooseFraming(target, 'inherit');
    expect(target).toEqual({});
    expect(() => chooseFraming(target, '__proto__')).toThrow();
  });
});
