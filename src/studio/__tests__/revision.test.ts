import { it, describe, expect } from 'vitest';
import { createShow, makeLayer } from '../presets';
import { changeLayer, parseRevision, targets, reviseCues, validateRevision } from '../revision';
import { validateShow } from '../model';

describe('reviewable creative changes', () => {
  const l = makeLayer({ speed: 2, level: 0.8 });
  it('separates iris diameter and ring gobos while parsing diffusion and fades', () => {
    expect(parseRevision('Open the iris to 80%, diffusion 23.5%, fade 1.2s.', l)).toEqual({
      iris: 0.8,
      frost: 0.235,
      fade: 1.2,
    });
    expect(parseRevision('Iris diameter 0%, frost 100%', l)).toEqual({ iris: 0, frost: 1 });
    expect(parseRevision('Open iris, clear frost', l)).toEqual({ iris: 1, frost: 0 });
    expect(parseRevision('gobo iris, iris 60%, frost 20%', l)).toEqual({
      gobo: 'iris',
      iris: 0.6,
      frost: 0.2,
    });
    for (const phrase of [
      'iris -1%',
      'open the iris to -1%',
      'iris diameter at -1',
      'diffusion -5%',
      'frost 101%',
    ])
      expect(() => parseRevision(phrase, l)).toThrow();
  });
  it('handles units without leaking a neighboring number into a control', () => {
    expect(parseRevision('Teal and amber. 20% dimmer, half speed, 6° beams, fade 1.5s.', l)).toEqual({
      colors: ['#02d2bc', '#ff970f', '#02d2bc'],
      levelFactor: 0.8,
      speedFactor: 0.5,
      zoom: 6,
      fade: 1.5,
    });
    expect(parseRevision('Opening fan. Ice, blue and violet. Travel 85%, zoom 5.', l)).toEqual({
      movement: 'canopy',
      travel: 0.85,
      zoom: 5,
      colors: ['#a5eeff', '#2660ff', '#9034ff'],
    });
    expect(parseRevision('Crimson and red, tilt curtain, tilt wave, phase 70%.', l)).toMatchObject({
      movement: 'wavefront',
      effect: 'curtain',
      phase: 0.7,
    });
    expect(parseRevision('Amber and gold, pulse on kick, level 85%, fade 0.3s.', l)).toMatchObject({
      effect: 'pulse',
      level: 0.85,
      signal: 'kickOnset',
      fade: 0.3,
    });
    expect(parseRevision('Impact wave', l)).toEqual({ effect: 'impact' });
    expect(parseRevision('Hold focus and make it 15% brighter', l)).toEqual({
      movement: 'hold',
      levelFactor: 1.15,
    });
  });
  it('rejects non-creative properties, nonfinite, conflicting and malformed changes', () => {
    for (const bad of [
      { dmxUniverse: 1 },
      { target: 'all' },
      { colors: ['red'] },
      { speed: -1 },
      { phase: NaN },
      { level: Infinity },
      { fade: 121 },
      { zoom: 1 },
      { movement: '__proto__' },
      { effect: 'constructor' },
      [],
      {},
      null,
      { levelFactor: 0.8, level: 0.6 },
    ]) {
      expect(() => validateRevision(bad)).toThrow();
    }
    for (const bad of ['', 'use speed -1', 'not red', 'zoom 200', 'remove every head', 'fade 400s'])
      expect(() => parseRevision(bad, l)).toThrow();
  });
  it('lets operators scope a correction to another section and leaves the original intact', () => {
    const s = createShow('arena');
    for (const i of [2, 5]) s.cues[i].notes = 'Build · cue ' + i;
    const baseline = structuredClone(s);
    const matches = targets(s.cues, 0, 2, { cues: 'section-2', layers: 'truss' });
    expect(matches.map((r) => r.cueIndex)).toEqual([2, 5]);
    const next = reviseCues(s.cues, matches, {
      levelFactor: 0.5,
      speedFactor: 0.25,
      fade: 0.4,
      colors: ['#223344', '#445566', '#667788'],
    });
    expect(s).toEqual(baseline);
    expect(next[1]).toBe(s.cues[1]);
    expect(next[2].layers[1]).toBe(s.cues[2].layers[1]);
    expect(next[2].layers[0].colors).not.toBe(next[5].layers[0].colors);
    expect(next[5].layers[0].level).toBeCloseTo(s.cues[5].layers[0].level * 0.5);
    expect(next[2].fade).toBe(0.4);
    expect(validateShow({ ...s, cues: next })).toBeTruthy();
    expect(targets(next, 2, 0, { cues: 'repeat', layers: 'lead' })).toEqual(matches);
    expect(() => reviseCues(s.cues, [], { fade: 1 })).toThrow();
  });
  it('keeps explicit fixture masks, addresses, focus and layer identities outside AI scope', () => {
    const s = createShow('arena');
    s.cues[0].layers[0].mask = [s.fixtures[0].id];
    expect(targets(s.cues, 0, 0, { cues: 'current', layers: 'truss' })).toHaveLength(0);
    expect(changeLayer(s.cues[0].layers[0], { levelFactor: 4, speedFactor: 4 })).toMatchObject({
      mask: [s.fixtures[0].id],
      level: 1,
      speed: 4,
    });
  });
});
