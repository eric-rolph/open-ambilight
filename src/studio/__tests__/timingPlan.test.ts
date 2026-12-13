import { describe, expect, it } from 'vitest';
import { roleFor } from '../figures';
import { validateShow } from '../model';
import { createShow } from '../presets';
import { demoMap } from '../score';
import { scoreSong } from '../setlistScore';
import { editTiming, preset, presets, scoreTiming } from '../timingPlan';
import { fixtureTiming, progress, transitionPixels, validateTransition } from '../transition';

function rehearsal() {
  const show = createShow('arena');
  show.bpm = 120;
  show.cues[1].transition = preset('bloom');
  show.cues[1].trigger = { kind: 'beats', value: 4 };
  return show;
}

describe('cue timing', () => {
  it('gives each preset independent windows and a distinct entrance', () => {
    const signatures = new Set<string>();
    for (const key of Object.keys(presets) as (keyof typeof presets)[]) {
      const t = preset(key);
      validateTransition(t);
      signatures.add(JSON.stringify(t));
    }
    expect(signatures.size).toBe(8);
    expect(preset('classic')).toEqual({});
    const first = preset('bloom');
    first.groups!.rim!.start = 0;
    first.up!.end = 0;
    expect(preset('bloom').groups!.rim!.start).toBeGreaterThan(0);
    expect(preset('bloom').up!.end).toBe(1);
    const sweep = preset('sweep');
    expect(progress(sweep.position!, 0.5)).toBeGreaterThan(progress(sweep.up!, 0.5));
    expect(progress(preset('snap').color!, 0.01)).toBe(1);
  });

  it('edits several cues atomically, preserving the patch, triggers, layers and untouched groups', () => {
    const base = rehearsal();
    const before = structuredClone(base);
    const commands = [
      'fade 1.5 beats',
      '',
      'wave right 35.25',
      'group wings 0 56.125',
      'lane color .5 70.1256 in',
      'lane beam 55 55 hold',
    ].join('\r\n');
    const next = editTiming(base, [1, 2], commands);
    expect(base).toEqual(before);
    expect(next.fixtures).toBe(base.fixtures);
    expect(next.cues[0]).toBe(base.cues[0]);
    expect(next.cues[1].trigger).toBe(base.cues[1].trigger);
    expect(next.cues[1].layers).toBe(base.cues[1].layers);
    expect(next.cues[1].transition?.groups?.rim).toEqual(before.cues[1].transition?.groups?.rim);
    expect(next.cues[1].transition?.up).toEqual(before.cues[1].transition?.up);
    expect(next.cues[1].transition?.color).not.toBe(next.cues[2].transition?.color);
    for (const i of [1, 2]) {
      expect(next.cues[i].fade).toBe(0.75);
      expect(next.cues[i].time).toBe(base.cues[i].time);
      expect(next.cues[i].transition).toMatchObject({
        order: 'right',
        stagger: 35.25 / 100,
        groups: { wings: { start: 0, end: 56.125 / 100 } },
        color: { start: 0.005, end: 70.1256 / 100, ease: 'in' },
        beam: { start: 0.55, end: 0.55, ease: 'hold' },
      });
    }
    expect(editTiming(next, [2, 1], commands)).toBe(next);
    expect(validateShow(next)).toBe(next);
  });

  it('replaces windows only on request, allows a cut, and keeps a no-op edit out of history', () => {
    const base = rehearsal();
    const next = editTiming(base, [1], '\npreset sweep\nwave reverse 90\nlane down 0 100 linear');
    expect(next.cues[1].transition).toEqual({
      ...preset('sweep'),
      order: 'reverse',
      stagger: 0.9,
      down: { start: 0, end: 1, ease: 'linear' },
    });
    expect(next.cues[1].fade).toBe(base.cues[1].fade);
    const cut = editTiming(next, [1], 'fade 0 seconds');
    expect(cut.cues[1].fade).toBe(0);
    expect(cut.cues[1].transition).toBe(next.cues[1].transition);
    const reset = editTiming(cut, [1], 'preset classic');
    expect(reset.cues[1]).not.toHaveProperty('transition');
    expect(editTiming(reset, [1], 'preset classic')).toBe(reset);
    expect(editTiming(reset, [1], 'fade 240 beats').cues[1].fade).toBe(120);
  });

  it('rejects unknown, duplicate, out-of-range and ambiguous commands before changing a show', () => {
    const base = rehearsal();
    const before = structuredClone(base);
    for (const invalid of [
      '',
      '  \n',
      'preset',
      'preset constructor',
      'preset drift extra',
      'preset split\npreset drift',
      'fade 1 seconds\npreset split',
      'fade 1 seconds\nfade 2 beats',
      'fade 2',
      'fade 2 s',
      'fade 240.0001 beats',
      'fade 120.0001 seconds',
      'fade .00001 beats',
      'fade 1e2 seconds',
      'fade NaN beats',
      'fade Infinity seconds',
      'wave center -1',
      'wave left 90.0001',
      'wave upper 34',
      'wave left 20\nwave left 21',
      'group floor 4 3',
      'group all 0 100',
      'group __proto__ 0 100',
      'group floor 0 100\ngroup floor 0 50',
      'lane color 0 101 in',
      'lane level 0 100 in',
      'lane down 2 4 smooth\nlane down 5 10 out',
      'lane up 0 100 cubic',
      'lane beam 0 100 in extra',
      'group center 0 100 out',
      'output on',
    ])
      expect(() => editTiming(base, [0, 1], invalid), invalid).toThrow();
    for (const ids of [[], [-1], [0, 0.5], [1, base.cues.length]]) {
      expect(() => editTiming(base, ids, 'preset drift')).toThrow();
    }
    expect(base).toEqual(before);
  });
});

describe('music-directed timing', () => {
  it('pulls the build in from both ends of a strip, with more overlap at a slower pace', () => {
    const show = createShow('strip120');
    const strip = show.fixtures[0],
      count = strip.ledCount;
    const build = { ...show.cues[0], notes: 'Build · Snare roll' };
    const timing = (speed: number) =>
      scoreTiming({ ...build, layers: build.layers.map((l) => ({ ...l, speed })) }, 1);
    const fast = timing(1.5);
    expect(timing(0.25).stagger).toBeLessThan(fast.stagger!);
    const pixels = new Float64Array(count * 3);
    const white = { bytes: new Uint8Array(count * 3).fill(255) };
    transitionPixels(pixels, count, white, undefined, fixtureTiming(fast, 0.4, strip, 0, 1));
    expect(pixels[0]).toBeGreaterThan(0);
    expect(pixels[0]).toBe(pixels.at(-1));
    expect(pixels[3 * Math.floor(count / 2)]).toBe(0);
    transitionPixels(pixels, count, white, undefined, fixtureTiming(fast, 1, strip, 0, 1));
    expect(pixels.every((v) => v === 255)).toBe(true);
  });

  it.each(['strip120', 'amphitheatre'])(
    'supports re-scoring in %s while keeping cuts on the attacks',
    (rig) => {
      const map = demoMap(120, 120);
      map.moments.push({ ...map.moments[0], time: 112, scene: 'outro' });
      const show = scoreSong(createShow(rig), map, 'Test', {
        style: 'prism',
        variation: 0,
        desk: false,
        fx: false,
      });
      const ids = show.cues.map((_, i) => i);
      expect(show.cues.map((c) => c.time)).toEqual(map.moments.map((m) => m.time));
      expect(show.cues.map((c) => c.fade)).toEqual([
        0, 0.67, 0.67, 0.45, 0.13, 0, 0.67, 1.45, 0.45, 0.13, 0, 1.45,
      ]);
      for (const [i, cue] of show.cues.entries()) {
        const timing = cue.transition;
        expect(timing ?? {}).toEqual(scoreTiming(cue, i));
        switch (roleFor(cue)) {
          case 'drop':
          case 'finale':
          case 'suspense':
            expect(timing).toBeUndefined();
            break;
          case 'intro':
            expect(timing).toEqual(preset('bloom'));
            break;
          case 'breakdown':
            expect(timing).toEqual(preset('drift'));
            break;
          case 'outro':
            expect(timing).toEqual(preset('settle'));
            break;
          case 'build':
            expect(timing?.order).toBe('edges');
            break;
          case 'groove':
            expect(timing?.stagger).toBeGreaterThan(0);
            break;
        }
      }
      expect(show.cues[1].transition?.order).not.toBe(show.cues[2].transition?.order);
      const callback = { ...show.cues[1], phraseFamily: 3 };
      expect(scoreTiming(callback, 1)).toEqual(scoreTiming(callback, 2));
      const bare = editTiming(show, ids, 'preset classic');
      expect(editTiming(bare, ids, 'preset score')).toEqual(show);
      expect(editTiming(show, ids, 'preset score')).toBe(show);
    },
  );
});
