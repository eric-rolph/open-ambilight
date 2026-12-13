import { describe, expect, it } from 'vitest';
import { NIGHTFALL_LENGTH, Nightfall } from '../nightfall';
import { buildPatch, MAX_UNIVERSE } from '../patch';
import { packageDemo } from '../patchDesk';
import { previewCue } from '../patchSample';
import { createShow, fixture, makeLayer } from '../presets';

function solid(color: string) {
  return makeLayer({
    effect: 'solid',
    signal: 'off',
    movement: 'hold',
    level: 1,
    colors: [color, color, color],
  });
}
function strip() {
  const s = createShow('strip120');
  s.master = 1;
  s.duration = 20;
  s.cues = [
    { ...s.cues[0], time: 0, fade: 0, layers: [solid('#ff0000')] },
    { ...s.cues[1], time: 10, fade: 4, layers: [solid('#0000ff')] },
  ];
  return s;
}

describe('Offline patch cue samples', () => {
  it('returns only 512 slots, carries across sparse universes and respects master, trim, mute and blackout', () => {
    const s = strip();
    s.master = 0.5;
    s.levels.center = 0.5;
    const f = s.fixtures[0];
    f.dmxUniverse = 72;
    f.dmxChannel = 508;
    const p = buildPatch(s.fixtures);
    const sample = (u: number, blackout = false) => previewCue(s, p, 0, 0.5, blackout, u);
    const first = sample(72);
    expect(first).toHaveLength(512);
    expect(Array.from(first.slice(507))).toEqual([64, 0, 0, 0, 0]);
    expect(first.slice(0, 507).some(Boolean)).toBe(false);
    const rest = sample(73);
    expect(rest).toHaveLength(512);
    expect(rest.filter((x) => x === 64)).toHaveLength(119);
    expect(Array.from(rest.slice(354, 358))).toEqual([64, 0, 0, 0]);
    expect(sample(1)).toEqual(new Uint8Array(512));
    expect(sample(MAX_UNIVERSE)).toEqual(new Uint8Array(512));
    expect(sample(73, true)).toEqual(new Uint8Array(512));
    s.master = 0;
    expect(sample(72).some(Boolean)).toBe(false);
    s.master = 1;
    f.enabled = false;
    expect(sample(73).some(Boolean)).toBe(false);
  });

  it('samples the full cue span including an incoming crossfade without recalling the next cue', () => {
    const s = strip(),
      p = buildPatch(s.fixtures);
    const rgb = (i: number, x: number) => Array.from(previewCue(s, p, i, x, false, 1).slice(0, 3));
    expect(rgb(0, 1)).toEqual([255, 0, 0]);
    expect(rgb(1, 0)).toEqual([255, 0, 0]);
    expect(rgb(1, 0.2)).toEqual([128, 0, 128]);
    expect(rgb(1, 0.4)).toEqual([0, 0, 255]);
    expect(rgb(1, 1)).toEqual([0, 0, 255]);
  });

  it('uses deterministic Nightfall audio at the projected playhead and returns independent buffers', () => {
    const s = strip();
    s.bpm = 114;
    const layer = s.cues[0].layers[0];
    layer.signal = 'bass';
    layer.amount = 1;
    const p = buildPatch(s.fixtures),
      before = structuredClone(s);
    const song = new Nightfall(114);
    const levels = new Set<number>();
    for (const fraction of [0.1, 0.31, 0.71, 0.75, 0.95]) {
      const expected = Math.round(song.analysis((fraction * NIGHTFALL_LENGTH) / 2, 1).bass * 255);
      const slots = previewCue(s, p, 0, fraction, false, 1);
      expect(slots[0]).toBe(expected);
      levels.add(slots[0]);
      slots[0] = expected ^ 255;
      expect(previewCue(s, p, 0, fraction, false, 1)[0]).toBe(expected);
    }
    expect(levels.size).toBeGreaterThan(1);
    expect(s).toEqual(before);
  });

  it('encodes a complete commercial rig and holds the sampled yoke and lens bytes on blackout', () => {
    const s = packageDemo(createShow('amphitheatre'));
    s.master = 1;
    s.cues[0].layers = [{ ...solid('#ff0000'), movement: 'circle', zoom: 25 }];
    const f = s.fixtures.find((f) => f.personality?.catalog === 'rivale-42')!;
    const p = buildPatch(s.fixtures);
    expect(p.holdMask).toBeDefined();
    const slots = (blackout: boolean) =>
      previewCue(s, p, 0, 0.6, blackout, f.dmxUniverse).slice(f.dmxChannel - 1, f.dmxChannel - 1 + 42);
    const channels = f.personality!.channels;
    const value = (bytes: Uint8Array, role: string) => bytes[channels.findIndex((c) => c.role === role)];
    const lit = slots(false),
      dark = slots(true);
    expect(value(lit, 'dimmer')).toBe(255);
    expect(value(lit, 'cyan')).toBe(0);
    expect(value(lit, 'magenta')).toBe(255);
    expect(value(lit, 'yellow')).toBe(255);
    expect(value(dark, 'dimmer')).toBe(0);
    expect(value(dark, 'dimmerFine')).toBe(0);
    expect(value(dark, 'fixed')).toBe(0);
    for (const role of ['pan', 'panFine', 'tilt', 'tiltFine', 'zoom', 'zoomFine', 'focus', 'focusFine']) {
      expect(value(lit, role)).toBeDefined();
      expect(value(dark, role)).toBe(value(lit, role));
    }
    expect(value(dark, 'zoom')).toBeGreaterThan(0);
    const muted = {
      ...s,
      fixtures: s.fixtures.map((row) => (row.id === f.id ? { ...row, enabled: false } : row)),
    };
    const bytes = previewCue(muted, p, 0, 0.6, false, f.dmxUniverse);
    expect(bytes.slice(f.dmxChannel - 1, f.dmxChannel - 1 + 42)).toEqual(new Uint8Array(42));
    expect(slots(false)).toEqual(lit);
  });

  it('uses physical focus rather than the preview-only house sweep for generic moving heads', () => {
    const s = strip();
    s.fixtures = [fixture('moving_head', 'truss', 0.2, 0.1, 0.4, { pan: 0, tilt: 0, dmxChannel: 505 })];
    s.cues[0].layers[0].movement = 'canopy';
    const p = buildPatch(s.fixtures);
    const last = (dark: boolean) => Array.from(previewCue(s, p, 0, 0.37, dark, 1).slice(-8));
    expect(last(false)).toEqual([128, 0, 128, 0, 255, 255, 0, 0]);
    expect(last(true)).toEqual([128, 0, 128, 0, 0, 0, 0, 0]);
  });

  it('rejects invalid coordinates, stale snapshots, invalid shows and conflicting patches', () => {
    const s = strip(),
      p = buildPatch(s.fixtures);
    for (const i of [-1, 0.5, 2, NaN]) expect(() => previewCue(s, p, i, 0.5, false, 1)).toThrow();
    for (const t of [-0.1, NaN, Infinity, 1.001]) expect(() => previewCue(s, p, 0, t, false, 1)).toThrow();
    for (const u of [-1, 0, 1.1, NaN, MAX_UNIVERSE + 1])
      expect(() => previewCue(s, p, 0, 0.5, false, u)).toThrow();
    expect(() => previewCue(s, p, 0, 0.5, 1 as unknown as boolean, 1)).toThrow();
    expect(() => previewCue({ ...s, bpm: 0 }, p, 0, 0.5, false, 1)).toThrow();
    s.fixtures[0].dmxChannel = 2;
    expect(() => previewCue(s, p, 0, 0.5, false, 1)).toThrow(/patch has changed/);
    s.fixtures.push(fixture('spot', 'center'));
    expect(() => previewCue(s, buildPatch(s.fixtures), 0, 0.5, false, 1)).toThrow(/overlap/i);
  });
});
