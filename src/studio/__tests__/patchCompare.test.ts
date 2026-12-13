import { describe, expect, it } from 'vitest';
import { buildPatch, MAX_UNIVERSE } from '../patch';
import { comparePlacement } from '../patchCompare';
import { packageDemo } from '../patchDesk';
import { defaultPlacement, placeFixtures } from '../patchPlan';
import { createShow, fixture } from '../presets';

function plot() {
  return [
    fixture('spot', 'center', 0.5, 0.5, 0.5, { profile: 'dimmer', enabled: false, dmxChannel: 504 }),
    fixture('moving_head', 'truss', 0.8, 0.2, 0.2, { dmxUniverse: 5 }),
    fixture('spot', 'floor', 0.3, 0.9, 0.8, { profile: 'dimmer', dmxUniverse: 7 }),
  ];
}

describe('Route comparisons', () => {
  it('separates address retention from total footprint and leaves every input unchanged', () => {
    const rows = plot(),
      indices = [2, 1],
      spec = { ...defaultPlacement, channel: 500, policy: 'holes' as const };
    const before = structuredClone({ rows, indices, spec });
    expect(comparePlacement(rows, indices, spec)).toEqual([
      { policy: 'pack', moved: 2, universes: 2, last: 2 },
      { policy: 'preserve', moved: 0, universes: 3, last: 7 },
      { policy: 'holes', moved: 2, universes: 1, last: 1 },
    ]);
    expect({ rows, indices, spec }).toEqual(before);
  });

  it('keeps successful alternatives when sequential placement exceeds the upper boundary', () => {
    const [pack, preserve, holes] = comparePlacement(plot(), [1, 2], {
      ...defaultPlacement,
      channel: 500,
      lastUniverse: 1,
    });
    expect(pack).toEqual({
      policy: 'pack',
      moved: 0,
      universes: 0,
      last: 0,
      error: expect.stringMatching(/No space.*fixture 3/),
    });
    expect(preserve).toEqual({ policy: 'preserve', moved: 2, universes: 1, last: 1 });
    expect(holes).toEqual({ policy: 'holes', moved: 2, universes: 1, last: 1 });
  });

  it('reports three errors for invalid constraints, selection, and conflicting fixed rows', () => {
    const rows = plot();
    rows[1].dmxUniverse = 1;
    rows[1].dmxChannel = 501;
    for (const scores of [
      comparePlacement(rows, [2], defaultPlacement),
      comparePlacement(rows, [], defaultPlacement),
      comparePlacement(rows, [0, 0], defaultPlacement),
      comparePlacement(rows, [1, 2], { ...defaultPlacement, gap: 512 }),
    ]) {
      expect(scores.map((s) => s.policy)).toEqual(['pack', 'preserve', 'holes']);
      for (const s of scores)
        expect(s).toMatchObject({ moved: 0, universes: 0, last: 0, error: expect.stringMatching(/./) });
    }
  });

  it('includes sparse fixed and muted pixel spans without overcounting a shared universe', () => {
    const rows = [
      fixture('strip', 'floor', 0.1, 0.2, 0.3, {
        profile: 'rgbw',
        ledCount: 130,
        dmxUniverse: 100,
        dmxChannel: 509,
        enabled: false,
      }),
      fixture('strip', 'center', 0.2, 0.4, 0.7, { ledCount: 342, dmxUniverse: 9, dmxChannel: 510 }),
      fixture('spot', 'wings', 0.2, 0.5, 0.5, { profile: 'dimmer', dmxUniverse: 12, dmxChannel: 4 }),
    ];
    // U9–12 for RGB, U100–102 for RGBW. The dimmer shares U12.
    const scores = comparePlacement(rows, [1], {
      ...defaultPlacement,
      universe: 9,
      channel: 510,
      lastUniverse: 12,
    });
    for (const score of scores) expect(score).toMatchObject({ moved: 0, universes: 7, last: 102 });
  });

  it('matches the patch compiler for the touring package, a 120-pixel strip and the 200k wall', () => {
    for (const show of [
      packageDemo(createShow('amphitheatre')),
      createShow('strip120'),
      createShow('wall'),
    ]) {
      const rows = show.fixtures,
        indices = rows.map((_, i) => i);
      const spec = {
        ...defaultPlacement,
        universe: 5,
        channel: 507,
        order: 'snake' as const,
        perUniverse: 6,
        gap: 8,
        separate: true,
      };
      for (const score of comparePlacement(rows, indices, spec)) {
        const next = placeFixtures(rows, indices, { ...spec, policy: score.policy });
        const patch = buildPatch(next);
        const moved = rows.filter(
          (f, i) => f.dmxUniverse !== next[i].dmxUniverse || f.dmxChannel !== next[i].dmxChannel,
        ).length;
        expect(score).toEqual({
          policy: score.policy,
          moved,
          universes: patch.universes.length,
          last: patch.universes.at(-1),
        });
      }
    }
  });

  it('keeps a legal final start even at the maximum universe and rejects any spill', () => {
    const [dimmer] = plot();
    const spec = { ...defaultPlacement, universe: MAX_UNIVERSE, channel: 512 };
    for (const result of comparePlacement([dimmer], [0], spec))
      expect(result).toMatchObject({ moved: 1, universes: 1, last: MAX_UNIVERSE });
    for (const result of comparePlacement(createShow('strip120').fixtures, [0], spec))
      expect(result.error).toBeTruthy();
  });
});
