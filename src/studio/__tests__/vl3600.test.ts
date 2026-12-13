import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import type { Show } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality, validatePersonality } from '../personalities';
import { fixture } from '../presets';
import { touringModes } from '../touring';
import { vl3600 } from '../vl3600';

const rgb = new Map([['spot', Uint8Array.of(128, 32, 0)]]);
const show = { master: 1, levels: { truss: 1 } } as Show;
const head = () =>
  fixture('spot', 'truss', 0.5, 0.1, 0.7, {
    id: 'spot',
    pan: 0,
    tilt: 0,
    zoom: 27.75,
    focusDistance: 0.25,
  });

describe.each([49, 54])('VL3600 Profile IP %i-channel mode', (size) => {
  const mode = () => vl3600(size === 54);
  it('encodes the complete map including C/Y/M, stationary indices, timing and idle commands', () => {
    const p = mode();
    expect(touringModes().find((m) => m.catalog === 'vl3600-' + size)).toEqual(p);
    expect(p.channels).toHaveLength(size);
    const patch = buildPatch([applyPersonality(head(), p, true)]);
    expect(patch.valid).toBe(true);
    const slots = encodeDmx(patch, rgb).slice(10, 10 + size);
    expect([...slots]).toEqual([
      128,
      128,
      128,
      0,
      128,
      0,
      64,
      0,
      128,
      0,
      0,
      255,
      191, // slots 1–13
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      127,
      255,
      0,
      0,
      127,
      255,
      0,
      0, // 14–28
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      128,
      0,
      127,
      255,
      0,
      127,
      255,
      0,
      0,
      0,
      0, // 29–47
      ...(size === 54 ? [255, 255, 255, 255, 255] : []),
      0,
      0,
    ]);
    const dark = encodeDmx(patch, rgb, true).slice(10, 10 + size);
    expect([...dark.slice(0, 2), ...dark.slice(10, 13)]).toEqual([0, 0, 0, 0, 0]);
    expect(dark.slice(2, 10)).toEqual(slots.slice(2, 10));
    expect(dark.slice(13)).toEqual(slots.slice(13));
  });
  it('preserves static wheel selections and blocks unreviewed ranges', () => {
    const p = mode();
    for (const [slot, value] of [
      [14, 64],
      [15, 45],
      [16, 176],
      [18, 220],
      [20, 38],
      [24, 68],
      [28, 150],
      [44, 37],
    ])
      p.channels[slot - 1].value = value;
    const patch = buildPatch([applyPersonality(head(), p, true)]);
    const slots = encodeDmx(patch, rgb, true).slice(10, 10 + size);
    expect([14, 15, 16, 18, 20, 24, 28, 44].map((s) => slots[s - 1])).toEqual([
      64, 45, 176, 220, 38, 68, 150, 37,
    ]);
    for (const [slot, value] of [
      [15, 200],
      [20, 46],
      [21, 0],
      [24, 91],
      [28, 201],
      [45, 11],
      [47, 56],
      [48, 1],
      [size, 6],
    ]) {
      const copy = structuredClone(p);
      copy.channels[slot - 1].value = value;
      expect(() => validatePersonality(copy)).toThrow();
    }
  });
  it('reads all 256 shutter values from slot 45 even with extended timing slots', () => {
    const patch = buildPatch([applyPersonality(head(), mode(), true)]);
    const slots = encodeDmx(patch, rgb).slice(10, 10 + size);
    const snapshot = {
      protocol: 'sACN' as const,
      start: 1,
      records: new Map([[1, { slots, expires: 1000 }]]),
    };
    for (let i = 0; i < 256; i++) {
      slots[44] = i;
      const frame = paintConsole({ rgb: new Map(), aim: new Map() }, snapshot, 0, patch, show);
      const open = i <= 5 || (i >= 126 && i <= 130) || (i >= 246 && i <= 250);
      expect(frame.rgb.get('spot')).toEqual(open ? rgb.get('spot') : new Uint8Array(3));
    }
  });
});
