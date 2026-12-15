import { expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import { mapSequence, stripFrame } from '../fseqPatch';
import { productionNightfall } from '../nightfallRig';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

function rig() {
  const s = createShow('blank');
  s.master = s.levels.center = 0;
  s.fixtures = [
    fixture('strip', 'center', 0.3, 0.3, 0.5, { id: 'bar', ledCount: 4, dmxChannel: 509 }),
    fixture('spot', 'center', 0.7, 0.3, 0.5, {
      id: 'off',
      enabled: false,
      profile: 'dimmer',
      dmxChannel: 10,
      dmxUniverse: 2,
    }),
    fixture('spot', 'center', 0.5, 0.3, 0.5, { id: 'key', profile: 'dimmer', dmxChannel: 2 }),
  ];
  return s;
}

it('maps absolute slots across a universe with a skipped byte and a shifted file origin', () => {
  const s = rig();
  const m = mapSequence(s, { channels: 526, ranges: [] }, 'universe', 5);
  expect(m.entries[0].positions).toEqual([
    { first: 513, last: 515, relative: 0, universe: 1, slot: 509 },
    { first: 517, last: 525, relative: 3, universe: 2, slot: 1 },
  ]);
  const f = m.inspect(1);
  expect(f.channels).toBe(12);
  expect(f.slot(2)).toEqual({ channel: 515, universe: 1, slot: 511, stored: true, name: 'LED 1 · Blue' });
  expect(f.slot(3)).toEqual({ channel: 517, universe: 2, slot: 1, stored: true, name: 'LED 2 · Red' });
  expect(f.slot(11)).toMatchObject({ channel: 525, universe: 2, slot: 9, stored: true });
  expect(m.complete.map((r) => r.fixture)).toEqual([1, 3]);
  expect(m.missing).toEqual([]);
  const bytes = new Uint8Array(526).fill(235);
  bytes.set([1, 2, 3, 255, 4, 5, 6, 7, 8, 9, 10, 11, 12], 512);
  bytes[5] = 88;
  const before = bytes.slice();
  const frame = m.decode(bytes);
  expect([...frame.rgb.get('bar')!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect([...frame.rgb.get('key')!]).toEqual([88, 88, 88]);
  expect([...frame.rgb.get('off')!]).toEqual([0, 0, 0]);
  expect(m.rig.master).toBe(1);
  expect(m.rig.levels.center).toBe(1);
  expect([s.master, s.levels.center]).toEqual([0, 0]);
  expect(bytes).toEqual(before);
  expect(m.decode(bytes.fill(0)).rgb.get('bar')).toEqual(new Uint8Array(12));
});

it('packs in Studio order with no padding between spans and reserves disabled fixture widths', () => {
  const m = mapSequence(rig(), { channels: 17, ranges: [] }, 'packed', 4);
  expect(m.inspect(1).slot(3)).toMatchObject({ channel: 7, universe: 2, slot: 1 });
  expect(m.inspect(2).slot(0)).toMatchObject({ channel: 16, universe: 2, slot: 10 });
  expect(m.inspect(3).slot(0)).toMatchObject({ channel: 17, universe: 1, slot: 2 });
  const frame = m.decode(Uint8Array.from([255, 255, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 199, 63]));
  expect([...frame.rgb.get('bar')!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect([...frame.rgb.get('off')!]).toEqual([0, 0, 0]);
  expect([...frame.rgb.get('key')!]).toEqual([63, 63, 63]);
});

it('rejects an entire split fixture when one sparse byte is absent and excludes disabled gaps', () => {
  const m = mapSequence(rig(), {
    channels: 521,
    ranges: [
      { start: 2, count: 1 },
      { start: 509, count: 3 },
      { start: 513, count: 3 },
      { start: 517, count: 5 },
    ],
  });
  expect(m.missing.map((r) => [r.fixture, r.missing])).toEqual([[1, 1]]);
  expect(m.entries[1]).toMatchObject({ disabled: true, missing: 1 });
  expect(m.complete.map((r) => r.fixture)).toEqual([3]);
  expect(m.inspect(1).slot(6)).toMatchObject({ channel: 516, stored: false });
  expect(m.inspect(1).slot(7)).toMatchObject({ channel: 517, stored: true });
  const frame = m.decode(new Uint8Array(521).fill(255));
  expect(frame.rgb.get('bar')).toEqual(new Uint8Array(12));
  expect([...frame.rgb.get('key')!]).toEqual([255, 255, 255]);
  const covered = mapSequence(rig(), {
    channels: 521,
    ranges: [
      { start: 509, count: 3 },
      { start: 513, count: 9 },
    ],
  });
  expect(covered.complete.map((r) => r.fixture)).toEqual([1]);
  expect(covered.missing.map((r) => r.fixture)).toEqual([3]);
});

it('keeps stored orientation for a partially covered head, even when its pan and tilt bytes exist', () => {
  const s = createShow('blank');
  s.fixtures = [fixture('moving_head', 'truss', 0.5, 0.3, 0.5, { id: 'head', pan: 31, tilt: -42 })];
  const m = mapSequence(s, { channels: 8, ranges: [{ start: 1, count: 7 }] });
  const frame = m.decode(new Uint8Array(8).fill(255));
  expect(m.complete).toHaveLength(0);
  expect(m.missing[0].missing).toBe(1);
  expect(frame.aim.get('head')).toMatchObject({ pan: 31, tilt: -42 });
  expect(frame.rgb.get('head')).toEqual(new Uint8Array(3));
});

it('separates unresolved custom shutter and catalog control states and clears both on the next frame', () => {
  const s = createShow('blank');
  const catalog = touringModes().find((m) => m.catalog === 'rivale-65')!;
  s.fixtures = [
    applyPersonality(
      fixture('spot', 'truss', 0.4, 0.3, 0.5, { id: 'key' }),
      {
        manufacturer: 'Test',
        name: 'Spot',
        mode: 'Two slots',
        cells: 1,
        panRange: 540,
        tiltRange: 270,
        channels: [
          { role: 'shutterOpen', name: 'Shutter', value: 101 },
          { role: 'dimmer', name: 'Dimmer' },
        ],
      },
      true,
    ),
    applyPersonality(
      fixture('moving_head', 'truss', 0.6, 0.3, 0.5, { id: 'profile', dmxChannel: 3 }),
      catalog,
      true,
    ),
  ];
  const m = mapSequence(s, { channels: 67, ranges: [] });
  const raw = new Uint8Array(67).fill(0);
  raw.set([100, 75]);
  raw[2 + 8] = raw[2 + 9] = 255;
  const first = m.decode(raw);
  expect(m.complete).toHaveLength(2);
  expect(m.unresolved.get('key')).toMatch(/shutter/i);
  expect(m.unresolved.get('profile')).toMatch(/control/i);
  expect([...first.rgb.values()].every((row) => row.every((v) => !v))).toBe(true);
  raw[0] = 101;
  raw[2 + 7] = 15;
  const second = m.decode(raw);
  expect(m.unresolved.size).toBe(0);
  expect([...second.rgb.get('key')!]).toEqual([75, 75, 75]);
  expect([...second.rgb.get('profile')!]).toEqual([255, 255, 255]);
  expect(m.inspect(2).slot(8).name).toBe('Dimmer');
  const short = new Map([[1, { slots: raw.subarray(0, 66), expires: 100 }]]);
  paintConsole(second, { records: short }, 0, m.patch, m.rig, false, undefined, m.unresolved);
  expect(m.unresolved.get('profile')).toMatch(/incomplete/i);
  expect(second.rgb.get('profile')).toEqual(new Uint8Array(3));
  paintConsole(second, { records: short }, 100, m.patch, m.rig, false, undefined, m.unresolved);
  expect(m.unresolved.size).toBe(0);
  expect(second.rgb.get('key')).toEqual(new Uint8Array(3));
});

it('decodes RGB and RGBW strip permutations from one-based offsets with white saturation', () => {
  const bytes = Uint8Array.from([99, 8, 17, 251, 10, 0, 255, 1, 25]);
  for (const [order, expected] of [
    ['RGB', [8, 17, 251, 10, 0, 255]],
    ['GRB', [17, 8, 251, 0, 10, 255]],
    ['BGR', [251, 17, 8, 255, 0, 10]],
    ['RGBW', [18, 27, 255, 25, 255, 26]],
    ['GRBW', [27, 18, 255, 255, 25, 26]],
  ] as const)
    expect([...stripFrame(bytes, 2, 2, order)]).toEqual(expected);
  expect(() => stripFrame(bytes, 3, 2, 'RGBW')).toThrow();
  expect(() => stripFrame(bytes, 1, 1, 'GBR')).toThrow();
  for (const n of [0, -1, 1.5, NaN, Infinity]) {
    expect(() => stripFrame(bytes, n, 1, 'RGB')).toThrow();
    expect(() => stripFrame(bytes, 1, n, 'RGB')).toThrow();
  }
  expect(() => stripFrame(new Uint8Array(750003), 1, 250001, 'RGB')).toThrow();
});

it('matches all 400 Nightfall fixtures across 101 sparse ranges and isolates a missing wall byte', () => {
  const s = productionNightfall(false, 'redrocks');
  // Rebuild the seven cable banks independently from the map's span calculations.
  const ranges: { start: number; count: number }[] = [];
  for (const [size, slots, perUniverse] of [
    [96, 65, 7],
    [48, 54, 9],
    [24, 15, 34],
    [24, 68, 7],
    [48, 89, 5],
    [128, 192, 2],
    [32, 24, 16],
  ]) {
    for (let i = 0; i < size; i += perUniverse)
      ranges.push({ start: 1 + ranges.length * 512, count: slots * Math.min(perUniverse, size - i) });
  }
  expect(ranges).toHaveLength(101);
  const layout = { channels: 51584, ranges };
  const m = mapSequence(s, layout);
  expect(m.complete).toHaveLength(400);
  expect(m.coverage.reduce((a, b) => a + b, 0)).toBe(40440);
  expect(m.inspect(193).slot(0)).toMatchObject({ universe: 36, slot: 1, channel: 17921 });
  expect(m.inspect(400).slot(23)).toMatchObject({ universe: 101, slot: 384, channel: 51584 });
  const raw = new Uint8Array(layout.channels);
  raw.set([12, 85, 91], 17920);
  raw.set([27, 42, 75], 17920 + 381);
  const frame = m.decode(raw);
  const wall = s.fixtures[192].id,
    adjacent = s.fixtures[193].id;
  expect([...frame.rgb.get(wall)!.slice(0, 3)]).toEqual([12, 85, 91]);
  expect([...frame.rgb.get(adjacent)!.slice(-3)]).toEqual([27, 42, 75]);
  ranges[35].count--;
  const split = mapSequence(s, layout);
  expect(split.complete).toHaveLength(399);
  expect(split.missing.map((r) => [r.fixture, r.missing])).toEqual([[194, 1]]);
  const partial = split.decode(raw);
  expect(partial.rgb.get(wall)).toEqual(frame.rgb.get(wall));
  expect(partial.rgb.get(adjacent)).toEqual(new Uint8Array(192));
});

it('refuses out-of-range addressing, frame-width changes and a conflicting current patch', () => {
  const s = rig(),
    layout = { channels: 12, ranges: [] };
  for (const n of [0, -1, 1.5, NaN, Infinity, 13])
    expect(() => mapSequence(s, layout, 'packed', n)).toThrow();
  const m = mapSequence(s, layout, 'packed');
  expect(() => m.inspect(0)).toThrow(/fixture/);
  expect(() => m.inspect(4)).toThrow(/fixture/);
  expect(() => m.inspect(1).slot(-1)).toThrow(/channel/);
  expect(() => m.inspect(1).slot(0.5)).toThrow(/channel/);
  expect(() => m.inspect(1).slot(12)).toThrow(/channel/);
  expect(() => m.decode(new Uint8Array(13))).toThrow(/width/);
  expect(() => m.decode(new Uint8Array(11))).toThrow(/width/);
  s.fixtures[2].dmxChannel = 509;
  expect(() => mapSequence(s, layout)).toThrow(/Overlap/);
});
