import { describe, it, expect } from 'vitest';
import { activeFit, emptyBasis, estimatedFit, facetBasis, prismOptics, splitSlopes } from '../prismPreview';
import { axes, type Point } from '../heads';
import { buildPatch, encodeDmx } from '../patch';
import { validateRig } from '../model';
import { applyPersonality } from '../personalities';
import { fixture } from '../presets';
import { exportCsv, importCsv } from '../exchange';
import { touringModes } from '../touring';

const lamp = (id: string) =>
  applyPersonality(
    fixture('moving_head', 'truss'),
    touringModes().find((p) => p.catalog === id)!,
    true,
  );
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.depth * b.depth;
describe('GPU prism rehearsal', () => {
  it.each([
    ['rivale-42', 5],
    ['rivale-65', 5],
    ['lucius-43', 4],
    ['lucius-68', 4],
    ['vl3600-49', 3],
    ['vl3600-54', 3],
  ] as const)('%s lays out every image in the pupil frame', (id, count) => {
    const f = lamp(id),
      optics = prismOptics(f)!;
    const out = new Float64Array(40);
    const prism1 = id + ':1@forward25',
      prism2 = id + ':1@reverse50';
    expect(splitSlopes(out, optics, {}, 0)).toBe(1);
    expect(splitSlopes(out, optics, { prism1 }, 0)).toBe(count);
    const radius = Math.tan(Math.PI / 30);
    expect(out[0]).toBeCloseTo(radius);
    expect(out[1]).toBeCloseTo(0);
    splitSlopes(out, optics, { prism1 }, 1);
    expect(out[1]).toBeCloseTo(radius);
    expect(splitSlopes(out, optics, { prism2 }, 0)).toBe(4);
    expect(out[0]).toBeCloseTo(-out[6]);
    expect(out[2]).toBeCloseTo(out[0] / 3);
    expect(splitSlopes(out, optics, { prism1: id + ':macro4' }, 0.3)).toBe(1);
    const n = splitSlopes(out, optics, { prism1, prism2 }, 0.4);
    expect(n).toBe(count * 4);
    expect(n).toBe(optics.capacity);
    const basis = axes(f, { pan: 25, tilt: 55 });
    const tmp = emptyBasis();
    for (let i = 0; i < n; i++) {
      const { ray, right, up } = facetBasis(tmp, basis, out[2 * i], out[2 * i + 1]);
      for (const v of [ray, right, up]) expect(dot(v, v)).toBeCloseTo(1, 10);
      for (const pair of [
        [ray, right],
        [ray, up],
        [right, up],
      ])
        expect(dot(pair[0], pair[1])).toBeCloseTo(0, 10);
      expect(dot(ray, basis.ray)).toBeGreaterThan(0.9);
    }
  });
  it('honors patched inserts, cue Open and mode-specific calibration without changing any control byte', () => {
    const f = lamp('lucius-43');
    f.personality!.channels[16].value = 96;
    const optics = prismOptics(f)!;
    const out = new Float64Array(40);
    expect(splitSlopes(out, optics, { prism1: 'lucius-43:0' }, 0)).toBe(1);
    expect(splitSlopes(out, optics, {}, 0)).toBe(4);
    const render = () =>
      encodeDmx(
        buildPatch([f]),
        new Map([[f.id, Uint8Array.of(255, 33, 22)]]),
        false,
        new Map([[f.id, { pan: 0, tilt: 0, prism1: 'lucius-43:1@index50' }]]),
      );
    const baseline = render();
    f.prismFit = { ...estimatedFit, catalog: 'lucius-43', circular: 12, travel: 180, rpm: 90 };
    expect(render()).toEqual(baseline);
    splitSlopes(out, optics, { prism1: 'lucius-43:1@index50' }, 0, activeFit(f));
    expect(out[0]).toBeCloseTo(0);
    expect(out[1]).toBeCloseTo(Math.tan(Math.PI / 15));
    expect(importCsv(exportCsv([f]))[0].prismFit).toEqual(f.prismFit);
    expect(activeFit({ ...lamp('lucius-68'), prismFit: f.prismFit })).toBeUndefined();
    for (const invalid of [{ circular: 0 }, { linear: 99 }, { rpm: NaN }, { travel: -1 }])
      expect(() => validateRig([{ ...f, prismFit: { ...f.prismFit!, ...invalid } }])).toThrow();
  });
});
