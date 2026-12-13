import { it, describe, expect } from 'vitest';
import { createShow, fixture, makeLayer } from '../presets';
import { changeLayer, parseRevision, targets, reviseCues, validateRevision } from '../revision';
import { validateShow } from '../model';
import { framePreset } from '../framing';

describe('reviewable creative changes', () => {
  const l = makeLayer({ speed: 2, level: 0.8 });
  it('keeps shaping independent of movement, gobo, aperture, diffusion and lens zoom', () => {
    const layer = { ...l, framing: framePreset('trapezoid'), iris: 0.6, frost: 0.1 };
    const revision = parseRevision(
      'Frame diamond, blade top 18%, blade right angle -5°, frame rotate -12°, fade 1.5s.',
      layer,
    );
    expect(revision).toEqual({
      framing: {
        preset: 'diamond',
        cuts: [0.18, null, null, null],
        angles: [null, -5, null, null],
        rotation: -12,
      },
      fade: 1.5,
    });
    expect(changeLayer(layer, revision)).toEqual({
      ...layer,
      framing: { ...framePreset('diamond'), angles: [0, -5, 0, 0], rotation: -12 },
    });
    expect(parseRevision('frame open', layer)).toEqual({ framing: { preset: 'open' } });
    expect(
      parseRevision('Frame cuts 0 32.5 100 25, frame angles 30 -30 10 0, frame rotate -90', layer),
    ).toEqual({ framing: { cuts: [0, 0.325, 1, 0.25], angles: [30, -30, 10, 0], rotation: -90 } });
    expect(
      changeLayer(layer, parseRevision('Left blade 28% and rotate the frame to 15 degrees.', layer)).framing,
    ).toEqual({ ...layer.framing, cuts: [0.18, 0.245, 0.18, 0.28], rotation: 15 });
    expect(layer.framing).toEqual(framePreset('trapezoid'));
  });
  it('refines from fixture defaults for each group or mask, without aliasing inherited controls', () => {
    const s = createShow('blank');
    const a = fixture('spot', 'truss'),
      b = fixture('moving_head', 'wings'),
      strip = fixture('strip', 'truss');
    const fixtures = [a, b, strip];
    a.framing = framePreset('diamond');
    b.framing = framePreset('trapezoid');
    s.cues[0].layers = [
      makeLayer({ target: 'truss' }),
      makeLayer({ target: 'truss', mask: [b.id, strip.id] }),
    ];
    const original = structuredClone(s.cues);
    const rows = targets(s.cues, 0, 0, { cues: 'current', layers: 'all' });
    const edit = parseRevision('blade left 25%', l);
    const changed = reviseCues(s.cues, rows, edit, fixtures)[0].layers;
    expect(changed[0].framing).toEqual({ ...a.framing, cuts: [0.18, 0.18, 0.18, 0.25] });
    expect(changed[1].framing).toEqual({ ...b.framing, cuts: [0.18, 0.245, 0.18, 0.25] });
    expect(changed[1].framing?.angles).not.toBe(b.framing.angles);
    expect(s.cues).toEqual(original);
    expect(a.framing).toEqual(framePreset('diamond'));
    expect(b.framing).toEqual(framePreset('trapezoid'));
    s.cues[0].layers[1].mask = [a.id, b.id];
    expect(() => reviseCues(s.cues, rows, edit, fixtures)).toThrow(/mixed framing/i);
    expect(s.cues[0].layers[0].framing).toBeUndefined();
    delete a.framing;
    b.framing = framePreset('open');
    expect(reviseCues(s.cues, rows, edit, fixtures)[0].layers[1].framing?.cuts).toEqual([0, 0, 0, 0.25]);
  });
  it('rejects incomplete shapes, ambiguous duplicates and out-of-range edits', () => {
    for (const text of [
      'frame unknown',
      'frame cuts 10 20 30',
      'frame angles 0 31 0 0',
      'blade top -5%',
      'blade right 101',
      'frame rotate 91',
      'blade top angle 30%',
      'frame box, frame slit',
      'blade right 10, blade right 12',
      'frame cuts 0 10 10 10, blade left 22',
      'frame rotate 1, frame rotate 2',
    ])
      expect(() => parseRevision(text, l), text).toThrow();
    for (const framing of [
      {},
      null,
      { preset: 'constructor' },
      { rotation: Infinity },
      { cuts: [0, 0, 0, 1.1] },
      { cuts: new Array(4) },
      { angles: [null, null, null, null] },
      { angles: [0, 0, NaN, null] },
      { cuts: [0, 0, 0] },
      { target: 'all' },
    ])
      expect(() => validateRevision({ framing })).toThrow();
  });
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
