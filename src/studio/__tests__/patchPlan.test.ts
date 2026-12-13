import { describe, expect, it } from 'vitest';
import type { Fixture } from '../model';
import { autoPatch, buildPatch, MAX_UNIVERSE } from '../patch';
import { defaultPlacement, placeFixtures, type Placement } from '../patchPlan';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

const dim = (id: string, channel = 1, universe = 1, extra: Partial<Fixture> = {}) =>
  fixture('spot', 'truss', 0.5, 0.2, 0.6, {
    id,
    name: id,
    profile: 'dimmer',
    dmxChannel: channel,
    dmxUniverse: universe,
    ...extra,
  });
const head = (id: string, channel = 1, universe = 1) =>
  fixture('moving_head', 'truss', 0.5, 0.2, 0.6, {
    id,
    name: id,
    dmxChannel: channel,
    dmxUniverse: universe,
  });
const bar = (id: string, ledCount: number, profile: 'rgb' | 'rgbw' = 'rgb') =>
  fixture('strip', 'truss', 0.4, 0.5, 0.6, { id, name: id, ledCount, profile });
const route = (fixtures: Fixture[], indices: number[], spec: Partial<Placement> = {}) =>
  placeFixtures(fixtures, indices, { ...defaultPlacement, ...spec });
const starts = (rows: Fixture[]) => rows.map((f) => [f.dmxUniverse, f.dmxChannel]);
const all = (fixtures: Fixture[]) => fixtures.map((_, i) => i);

describe('Selection patch planning', () => {
  it('matches autoPatch for unobstructed layouts and never mutates the source list or fixture order', () => {
    const list = [bar('row', 331), head('head'), dim('pin'), bar('wall', 2011, 'rgbw')];
    const before = structuredClone(list);
    const indices = Object.freeze([3, 1, 2, 0]);
    const result = placeFixtures(
      Object.freeze(list),
      indices,
      Object.freeze({ ...defaultPlacement, universe: 9, channel: 511 }),
    );
    expect(result).toEqual(autoPatch(list, 9, 511));
    expect(result.map((f) => f.id)).toEqual(list.map((f) => f.id));
    expect(list).toEqual(before);
    expect(indices).toEqual([3, 1, 2, 0]);
  });
  it('reserves disabled and unselected fixtures, and leaves gaps for a smaller fixture in holes mode', () => {
    const list = [dim('fixed', 6, 1, { enabled: false }), head('beam'), dim('small'), dim('far', 1, 9)];
    const before = structuredClone(list);
    const pack = route(list, [2, 1], { lastUniverse: 1 });
    expect(starts(pack)).toEqual([
      [1, 6],
      [1, 7],
      [1, 15],
      [9, 1],
    ]);
    const holes = route(list, [2, 1], { policy: 'holes', lastUniverse: 1 });
    expect(starts(holes)).toEqual([
      [1, 6],
      [1, 7],
      [1, 1],
      [9, 1],
    ]);
    expect(holes[0]).toBe(list[0]);
    expect(holes[3]).toBe(list[3]);
    expect(list).toEqual(before);
  });
  it('preserves legal starts before repairing conflicts, old undersized tails, out-of-range rows and priorities', () => {
    const list = [
      dim('fixed', 5, 2),
      head('conflict', 1, 2),
      dim('keep', 9, 2),
      head('bad tail', 510, 2),
      dim('later', 9, 2),
      dim('too early', 1),
      dim('too late', 1, 7),
    ];
    const result = route(list, [1, 2, 3, 4, 5, 6], {
      universe: 2,
      channel: 3,
      lastUniverse: 2,
      policy: 'preserve',
    });
    expect(starts(result)).toEqual([
      [2, 5],
      [2, 10],
      [2, 9],
      [2, 18],
      [2, 3],
      [2, 4],
      [2, 6],
    ]);
    const reversed = route(list, [1, 2, 3, 4, 5, 6], {
      universe: 2,
      channel: 3,
      policy: 'preserve',
      order: 'reverse',
    });
    expect(reversed[4].dmxChannel).toBe(9);
  });
  it('keeps custom multi-cell modes as one indivisible footprint, including muted imported fixtures', () => {
    const mode = touringModes().find((p) => p.catalog === 'x4-bar-20-88')!;
    const batten = applyPersonality(bar('bar', 1), mode);
    expect(batten.ledCount).toBe(20);
    const list = [batten, dim('spare')];
    const full = route(list, [0, 1], { channel: 425 });
    expect(starts(full)).toEqual([
      [1, 425],
      [2, 1],
    ]);
    expect(full[0].enabled).toBe(false);
    expect(full[0].personality).toEqual(mode);
    const overflow = route(list, [0, 1], { channel: 426 });
    expect(starts(overflow)).toEqual([
      [2, 1],
      [2, 89],
    ]);
    expect(buildPatch(overflow).rows[0].channels).toBe(88);
  });
  it('applies gap to selected neighbors on either side, never across universe boundaries', () => {
    const list = [dim('fixed', 510), dim('left', 509), dim('right', 512), dim('next', 1, 2)];
    expect(starts(route(list, [1, 2, 3], { channel: 509, gap: 3 }))).toEqual([
      [1, 510],
      [1, 509],
      [2, 1],
      [2, 5],
    ]);
    const keep = [dim('later', 4), dim('earlier', 1), dim('collision', 2)];
    expect(starts(route(keep, all(keep), { gap: 2, policy: 'preserve' }))).toEqual([
      [1, 4],
      [1, 1],
      [1, 7],
    ]);
    expect(starts(route(keep, all(keep), { gap: 511, channel: 25, policy: 'holes' }))).toEqual([
      [1, 25],
      [2, 1],
      [3, 1],
    ]);
  });
  it('caps selected starts only, including preserved starts, excluding fixed units and continuations', () => {
    const list = [dim('fixed', 1), bar('video', 171), dim('d'), dim('f')];
    expect(starts(route(list, [1, 2, 3], { perUniverse: 1 }))).toEqual([
      [1, 1],
      [1, 2],
      [2, 4],
      [3, 1],
    ]);
    const preserved = [dim('a', 12, 1), dim('b', 10, 1), dim('c', 9, 2)];
    expect(starts(route(preserved, all(preserved), { policy: 'preserve', perUniverse: 1 }))).toEqual([
      [1, 12],
      [3, 1],
      [2, 9],
    ]);
  });

  it('leaves incomplete pixel tails available and advances only as far as needed around a blocking slot', () => {
    // Starting RGBW at 2 instead of 1 leaves channels 510–512 free.
    const list = [dim('fixed', 512), bar('row', 128, 'rgbw'), dim('tail')];
    const result = route(list, [1, 2], { policy: 'holes' });
    expect(starts(result)).toEqual([
      [1, 512],
      [1, 2],
      [1, 1],
    ]);
    expect(buildPatch(result).rows[1]).toMatchObject({ endUniverse: 2, endChannel: 4 });
    const filled = route([bar('long', 341), dim('tail1'), dim('tail2'), dim('tail3')], [0, 1, 2, 3], {
      policy: 'holes',
    });
    expect(starts(filled)).toEqual([
      [1, 1],
      [1, 511],
      [1, 512],
      [2, 511],
    ]);
  });
  it('checks all continuations before reserving a long fixture and reuses rejected spans', () => {
    const list = [dim('protected', 18, 3), bar('video', 350), head('front')];
    const result = route(list, [1, 2], { policy: 'holes' });
    expect(starts(result)).toEqual([
      [3, 18],
      [3, 19],
      [1, 1],
    ]);
    expect(buildPatch(result).valid).toBe(true);
  });
  it('starts each group after the last universe used by the prior group, across all policies', () => {
    const left = bar('left', 171);
    const list = [
      left,
      dim('other', 2, 1, { group: 'wings' }),
      dim('same'),
      dim('last', 3, 1, { group: 'center' }),
    ];
    for (const policy of ['pack', 'holes', 'preserve'] as const) {
      const placed = route(list, all(list), { policy, separate: true });
      expect(starts(placed)).toEqual([[1, 1], [3, 1], policy === 'pack' ? [2, 4] : [1, 511], [4, 1]]);
    }
  });
  it('sorts number, reverse, old address, X and alternating physical rows deterministically', () => {
    const list = [
      dim('B', 13, 1, { x: 0.9, y: 0.1 }),
      dim('A', 10, 2, { x: 0.1, y: 0.1 }),
      dim('C', 7, 1, { x: 0.1, y: 0.5 }),
      dim('D', 10, 1, { x: 0.9, y: 0.5 }),
      dim('F', 30, 1, { x: 0.9, y: 0.5, depth: 0.8 }),
      dim('E', 1, 2, { x: 0.1, y: 0.5, depth: 0.8 }),
    ];
    const order = (order: Placement['order']) =>
      route(list, [3, 4, 5, 1, 0, 2], { order })
        .sort((a, b) => a.dmxChannel - b.dmxChannel)
        .map((f) => f.id)
        .join('');
    expect(order('number')).toBe('BACDFE');
    expect(order('reverse')).toBe('EFDCAB');
    expect(order('address')).toBe('CDBFEA');
    expect(order('left')).toBe('ACEBDF');
    expect(order('snake')).toBe('ABDCEF');
  });
  it('accepts the last legal address and fails atomically on capacity, invalid fixed rows or mode errors', () => {
    const last = { universe: MAX_UNIVERSE, channel: 512 };
    expect(starts(route([dim('ok')], [0], last))).toEqual([[MAX_UNIVERSE, 512]]);
    expect(() => route([head('bad')], [0], last)).toThrow(/32768/);
    const list = [dim('fixed', 512), bar('long', 128, 'rgbw')];
    const saved = structuredClone(list);
    expect(() => route(list, [1], { lastUniverse: 1 })).toThrow(/No space.*fixture 2/);
    expect(list).toEqual(saved);
    expect(() => route([dim('a'), dim('b'), dim('c')], [2])).toThrow(/Fixed fixtures overlap/);
    expect(() => route([head('tail', 511), dim('free')], [1])).toThrow(/Fixed fixture 1/);
    expect(() => route([dim('dup'), dim('dup')], [0, 1])).toThrow(/Duplicate/);
    expect(() => route([bar('too long', 250000), dim('other')], [0, 1])).toThrow(/250,000/);
    expect(() => route([{ ...head('bad'), ledCount: 2 }], [0])).toThrow(/one pixel/);
  });
  it('refuses bad selection indices, unknown policies, invalid limits and fractional channel numbers', () => {
    const list = [dim('a')];
    for (const selection of [[], [-1], [0, 0], [1], [0.5], [NaN]])
      expect(() => route(list, selection)).toThrow();
    for (const bad of [
      { universe: 0 },
      { universe: MAX_UNIVERSE + 1 },
      { universe: 2, lastUniverse: 1 },
      { lastUniverse: null },
      { lastUniverse: MAX_UNIVERSE + 1 },
      { channel: 513 },
      { channel: 3.3 },
      { gap: -1 },
      { gap: 512 },
      { gap: NaN },
      { perUniverse: 513 },
      { perUniverse: -1 },
      { perUniverse: 1.5 },
      { policy: 'force' },
      { separate: 1 },
      { order: 'select' },
    ])
      expect(() => route(list, [0], bad as unknown as Placement)).toThrow();
  });
  it('plans the festival, video wall and an 8192-unit draft without enumerating the whole address space', () => {
    for (const key of ['amphitheatre', 'wall']) {
      const fixtures = createShow(key).fixtures;
      const result = route(fixtures, all(fixtures), { order: 'snake', policy: 'holes', gap: 3 });
      const patch = buildPatch(result);
      expect(patch.valid).toBe(true);
      expect(patch.pixels).toBe(fixtures.reduce((sum, f) => sum + f.ledCount, 0));
    }
    const list = Array.from({ length: 8192 }, (_, i) => dim('f' + i));
    const placed = route(list, all(list), { perUniverse: 1, policy: 'holes' });
    expect(placed.every((f, i) => f.dmxChannel === 1 && f.dmxUniverse === i + 1)).toBe(true);
    const huge = route([bar('wall', 250000, 'rgbw')], [0], { channel: 510 });
    expect(buildPatch(huge).rows[0]).toMatchObject({ channels: 1000000, endUniverse: 1955, endChannel: 64 });
  });
});
