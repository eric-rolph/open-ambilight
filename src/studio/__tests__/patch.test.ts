import { describe, expect, it } from 'vitest';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import type { Fixture } from '../model';

const fix = (id: string, fields: Partial<Fixture> = {}): Fixture => ({
  id,
  name: id,
  ledCount: 1,
  profile: 'rgb',
  kind: 'strip',
  group: 'truss',
  outputTarget: 'primary',
  dmxUniverse: 1,
  dmxChannel: 1,
  enabled: true,
  x: 0,
  y: 0,
  depth: 0.5,
  width: 0.4,
  height: 0.05,
  rotation: 0,
  pan: 0,
  tilt: 0,
  watts: 1,
  cable: 2,
  focus: '',
  circuit: 'A',
  ...fields,
});

describe('one-based Studio patch', () => {
  it('copies only exact RGB ports and preserves per-cell mapping, length and blackout gates', () => {
    const channels = [1, 2].flatMap(cell =>
      (['red', 'green', 'blue'] as const).map(role => ({ name: role, role, cell })));
    const port = fix('port', {
      ledCount: 2, dmxChannel: 507,
      personality: {
        manufacturer: 'Lab', name: 'Pixel port', mode: 'RGB', cells: 2, panRange: 1, tiltRange: 1, channels,
      },
    });
    const patch = buildPatch([port]);
    expect(patch.valid).toBe(true);
    const values = [255, 7, 192, 0, 23, 99];
    const colors = new Map([['port', Uint8Array.from(values)]]);
    const bytes = encodeDmx(patch, colors);
    const slots = (frame: Uint8Array) => Array.from(frame.slice(516, 522));
    expect(slots(bytes)).toEqual(values);
    for (const condition of ['blackout', 'mute', 'short', 'long']) {
      bytes.fill(255);
      port.enabled = condition !== 'mute';
      const size = condition === 'short' ? 5 : condition === 'long' ? 7 : 6;
      const input = new Map([['port', new Uint8Array(size).fill(100)]]);
      expect(slots(encodeDmx(patch, input, condition === 'blackout', undefined, bytes))).toEqual([0, 0, 0, 0, 0, 0]);
    }
    [channels[0], channels[4]] = [channels[4], channels[0]];
    expect(slots(encodeDmx(buildPatch([port]), colors))).toEqual([23, 7, 192, 0, 255, 99]);
    expect(slots(encodeDmx(patch, colors))).toEqual(values);
  });

  it('keeps pixels whole across rollover and leaves manual tail channels available', () => {
    const fixtures = [
      fix('a', { ledCount: 171 }),
      fix('b', { profile: 'rgbw', ledCount: 128 }),
      fix('c', { profile: 'head', enabled: false }),
      fix('d'),
    ];
    const placed = autoPatch(fixtures, 10, 511);
    expect(placed.map((f) => [f.dmxUniverse, f.dmxChannel])).toEqual([
      [11, 1],
      [12, 4],
      [13, 5],
      [13, 13],
    ]);
    expect(fixtures[0].dmxUniverse).toBe(1);
    const patch = buildPatch([...placed, fix('tail', { profile: 'dimmer', dmxUniverse: 11, dmxChannel: 512 })]);
    expect(patch.valid).toBe(true);
    expect(patch.universes).toEqual([11, 12, 13]);
    expect(patch.rows[1]).toMatchObject({ channels: 512, endUniverse: 13, endChannel: 4 });
    expect(patch.channels).toBe(1037);
    expect(patch.pixels).toBe(302);
  });

  it('flags all parties to nested and cross-universe collisions including muted fixtures', () => {
    const patch = buildPatch([
      fix('a', { ledCount: 341, enabled: false }),
      fix('b', { dmxUniverse: 2, dmxChannel: 4 }),
      fix('c', { dmxUniverse: 2, dmxChannel: 87 }),
      fix('d', { dmxUniverse: 3, dmxChannel: 3 }),
      fix('free', { dmxUniverse: 3, dmxChannel: 6 }),
    ]);
    expect(patch.valid).toBe(false);
    expect(patch.rows.map((r) => !!r.errors.length)).toEqual([true, true, true, true, false]);
    expect(() => encodeDmx(patch, new Map())).toThrow(/Overlap/);
  });

  it('rejects broken profiles, invalid starts, duplicates and unsendable sizes', () => {
    for (const fields of [
      { dmxUniverse: 0 },
      { dmxUniverse: 32769 },
      { dmxChannel: 0 },
      { dmxChannel: 511 },
      { dmxChannel: 1.5 },
      { ledCount: 0 },
      { ledCount: 171, dmxUniverse: 32768 },
      { ledCount: 250001 },
      { ledCount: 2, profile: 'head' as const },
      { ledCount: 2, profile: 'dimmer' as const },
      { ledCount: Infinity },
      { profile: 'unknown' as Fixture['profile'] },
    ])
      expect(buildPatch([fix('bad', fields)]).valid).toBe(false);
    expect(buildPatch([]).valid).toBe(false);
    expect(buildPatch(autoPatch([fix('x'), fix('x')])).rows.every((r) => r.errors.length)).toBe(true);
    expect(buildPatch(autoPatch(Array.from({ length: 8193 }, (_, i) => fix(String(i))))).valid).toBe(false);
    expect(buildPatch(autoPatch([fix('x', { ledCount: 249999 }), fix('y', { ledCount: 2 })])).valid).toBe(false);
    expect(() => autoPatch([], 0)).toThrow();
  });

  it('encodes sorted sparse records, preserving zeroes and explicit starts', () => {
    const patch = buildPatch([
      fix('w', { dmxUniverse: 32768, dmxChannel: 509, profile: 'rgbw' }),
      fix('rgb', { dmxUniverse: 3, dmxChannel: 510, ledCount: 2 }),
      fix('off', { dmxUniverse: 3, dmxChannel: 2, enabled: false }),
      fix('d', { dmxUniverse: 4, dmxChannel: 4, profile: 'dimmer' }),
    ]);
    const data = new Map([
      ['w', Uint8Array.of(240, 22, 44)],
      ['rgb', Uint8Array.of(1, 2, 3, 4, 5, 6)],
      ['off', Uint8Array.of(255, 255, 255)],
      ['d', Uint8Array.of(22, 100, 44)],
    ]);
    const frame = encodeDmx(patch, data);
    expect(frame.length).toBe(8 + 3 * 514);
    expect([...frame.slice(0, 14)]).toEqual([79, 65, 68, 49, 0, 3, 0, 0, 0, 3, 0, 0, 0, 0]);
    expect([...frame.slice(519, 528)]).toEqual([1, 2, 3, 0, 4, 4, 5, 6, 100]);
    expect([...frame.slice(-514, -512)]).toEqual([128, 0]);
    expect([...frame.slice(-4)]).toEqual([218, 0, 22, 22]);
    const off = encodeDmx(patch, data, true, undefined, frame);
    expect(off).toBe(frame);
    for (let i = 10; i < off.length; i += 514) expect(off.subarray(i, i + 512).every((v) => v === 0)).toBe(true);
  });

  it('holds 16-bit head angles during blackout while clearing dimmer and RGB', () => {
    const patch = buildPatch([fix('first'), fix('h', { profile: 'head', dmxUniverse: 5, dmxChannel: 505 })]);
    const colors = new Map([['h', Uint8Array.of(50, 100, 0)]]);
    const aims = new Map([['h', { pan: -180, tilt: 90 }]]);
    expect([...encodeDmx(patch, colors, false, aims).slice(-12)]).toEqual([
      0, 0, 255, 255, 100, 128, 255, 0, 0, 1, 1, 248,
    ]);
    expect([...encodeDmx(patch, colors, true, aims).slice(-12)]).toEqual([
      0, 0, 255, 255, 0, 0, 0, 0, 0, 1, 1, 248,
    ]);
    const unchecked = buildPatch([fix('h', { profile: 'head', enabled: false })]);
    expect(
      encodeDmx(unchecked, colors)
        .subarray(10, 18)
        .every((v) => !v),
    ).toBe(true);
  });

  it('compiles and extracts all 250,000 RGBW pixels without creating per-pixel patch rows', () => {
    const patch = buildPatch([fix('wall', { ledCount: 250000, profile: 'rgbw' })]);
    expect(patch.rows).toHaveLength(1);
    expect(patch.universes).toHaveLength(1954);
    expect(patch.rows[0].endChannel).toBe(64);
    const rgb = new Uint8Array(750000).fill(88);
    const frame = encodeDmx(patch, new Map([['wall', rgb]]));
    expect(frame).toHaveLength(8 + 1954 * 514);
    expect([...frame.slice(-452, -447)]).toEqual([0, 0, 0, 88, 0]);
  });
});
