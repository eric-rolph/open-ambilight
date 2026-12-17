import { expect, it } from 'vitest';
import { cameraTrack } from '../cameraTrack';
import shots from '../../../scripts/nightfall-extended.cameras.json';

it('follows all Nightfall shots across the drop, a backwards seek and a loop', () => {
  const pose = cameraTrack(182.72, shots);
  expect(shots).toHaveLength(32);
  const opening = pose(0);
  expect(opening).toEqual({ yaw: 0, elevation: 4, zoom: 1.27 });
  const before = pose(30.205045 - .0001);
  expect(before.yaw).toBeCloseTo(-9);
  expect(pose(30.205045)).toEqual({ yaw: 0, elevation: 2, zoom: .88 });
  expect(pose(182.72)).toEqual({ yaw: 0, elevation: 14, zoom: .86 });
  expect(pose(30.205045 - .0001)).toEqual(before);
  expect(pose(0)).toEqual(opening);
});

it('eases into movement and rejects missing, overlapping and invalid shots', () => {
  const start = { time: 0, yaw: 0, endYaw: 32, elevation: 5, zoom: 1 };
  const pose = cameraTrack(4, [start]);
  expect([0, 1, 2, 3, 4].map(t => pose(t).yaw)).toEqual([0, 5, 16, 27, 32]);
  expect(() => cameraTrack(4, [])).toThrow();
  expect(() => cameraTrack(4, [start, start])).toThrow();
  expect(() => cameraTrack(4, [{ ...start, endZoom: 0 }])).toThrow();
});

it('retains audience coordinates only for the selected shot, including on reverse seeks', () => {
  const base = { time: 0, yaw: 0, elevation: 0, zoom: 1 };
  const house = { view: 'seat' as const, row: 36, seat: 74, standing: true, fit: false };
  const at = cameraTrack(10, [base, { ...base, time: 3, house }, { ...base, time: 6 }]);
  expect(at(4).house).toEqual(house);
  expect(at(6).house).toBeUndefined();
  expect(at(3).house).toEqual(house);
  expect(at(2).house).toBeUndefined();
  expect(() => cameraTrack(10, [{ ...base, house: { ...house, seat: 1000 } }])).toThrow(/house/);
});
