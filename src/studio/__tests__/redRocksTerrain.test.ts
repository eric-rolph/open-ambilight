import { expect, it } from 'vitest';
import { isRedRocksSite, readRelief, redRocksTerrain } from '../gpu/redRocksTerrain';
import { buildScenery } from '../gpu/scenery';
import { createShow } from '../presets';
import { productionNightfall } from '../nightfallRig';

it('keeps the measured formations on the correct sides of the stage', () => {
  const { x, z, rise } = readRelief();
  expect([x[0], x.at(-1), z[0], z.at(-1)]).toEqual([-240, 240, -208, 200]);
  expect(rise.length).toBe(17255);
  const at = (right: number, up: number) => rise[z.indexOf(up) * x.length + x.indexOf(right)];
  expect(at(-62, -106)).toBeCloseTo(103.1, 1);
  expect(at(60, -98)).toBeCloseTo(74.1, 1);
  expect(at(-14, 26)).toBeCloseTo(12.7, 1);

  const mesh = redRocksTerrain();
  expect(mesh.indices.length).toEqual((x.length - 1) * (z.length - 1) * 6);
  expect(mesh.indices.every(i => i < rise.length)).toBe(true);
  expect(mesh.rise.every((h, i) => h <= rise[i])).toBe(true);
  expect(mesh.rise[z.indexOf(0) * x.length + x.indexOf(0)]).toBeLessThan(0);
  expect(mesh.rise[z.indexOf(-106) * x.length + x.indexOf(-62)]).toEqual(at(-62, -106));
});

it('uses the site only in Red Rocks house views and retains generic design views', () => {
  const show = productionNightfall(false, 'redrocks');
  expect(isRedRocksSite({ ...show, name: 'Tour' })).toBe(true);
  expect(isRedRocksSite(productionNightfall(false, 'festival'))).toBe(false);
  expect(isRedRocksSite(createShow('waves'))).toBe(true);
  const mapped = (house: boolean) => buildScenery(show, house).vertices.some((v, i) => i % 10 === 9 && v === 11);
  expect(mapped(true)).toBe(true);
  expect(mapped(false)).toBe(false);
});
