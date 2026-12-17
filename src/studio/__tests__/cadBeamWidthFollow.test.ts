import { expect, it } from 'vitest';
import { beamRig, beamSpot, deckDiameter, deckZoom } from '../cadBeam';
import { solveBeamKeys } from '../cadBeamFollow';
import { followWidth, poseAlongPath, solveWidthKeys } from '../cadBeamWidthFollow';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';
import { sampleTrackingKeys } from '../trackingKeys';

const id = 'spare';
const path = [
  { time: 0, x: 8, depth: 4 },
  { time: 1, x: 9, depth: 4.3 },
  { time: 2, x: 11, depth: 5 },
];
const optics = { pan: -50, tilt: 17, zoom: 12, iris: 0.78, frost: 0.5 };
const pair = [
  { time: 0, diameter: 2.5 },
  { time: 0.025, diameter: 2.6 },
];
function plot() {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  const f = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id }),
    touringModes().find((mode) => mode.catalog === 'rivale-65')!,
    true,
  );
  f.enabled = false;
  show.fixtures = [f];
  return { show, f, rig: beamRig(show) };
}

it('keeps physical values and replays independently reduced zoom against the visible cone on every tick', () => {
  const { show, f, rig } = plot();
  const live = beamRig({ ...show, fixtures: [{ ...f, enabled: true }] });
  const samples = Array.from({ length: 121 }, (_, i) => ({
    time: i / 40,
    diameter: 2.8 + 0.6 * Math.cos(i / 9) + 0.23 * Math.sin(i / 5),
  }));
  const before = structuredClone({ show, path, samples, optics });
  const { keys, error } = followWidth(rig, id, path, samples, optics);
  expect(keys[0]).toEqual(samples[0]);
  expect(keys.at(-1)).toEqual(samples.at(-1));
  expect(keys.length).toBeGreaterThan(path.length);
  expect(keys.length).toBeLessThan(samples.length / 2);
  for (const key of keys) expect(key).toEqual(samples[Math.round(key.time * 40)]);
  const commands = solveWidthKeys(rig, id, path, JSON.parse(JSON.stringify(keys)), optics);
  expect(commands).toEqual(solveWidthKeys(rig, id, path, keys, { ...optics, pan: 25, tilt: -6, zoom: 40 }));
  expect(commands[0].value).toBe(deckZoom(rig, id, path[0], samples[0].diameter, optics).zoom);
  expect(commands.map((k) => k.time)).toEqual(keys.map((k) => k.time));
  const angles = solveBeamKeys(rig, id, path);
  const lane = (axis: 'pan' | 'tilt') => angles.map((a, i) => ({ time: path[i].time, value: a[axis] }));
  let peak = 0;
  for (const { time, diameter } of samples) {
    const pose = {
      ...optics,
      pan: sampleTrackingKeys(lane('pan'), time),
      tilt: sampleTrackingKeys(lane('tilt'), time),
      zoom: sampleTrackingKeys(commands, time),
    };
    const actual = beamSpot(live, id, {
      aim: new Map([[id, pose]]),
      rgb: new Map([[id, new Uint8Array([255, 255, 255])]]),
    });
    peak = Math.max(peak, Math.abs(actual.diameter! - diameter));
  }
  expect(peak).toBe(error);
  expect(error).toBeLessThanOrEqual(0.02);
  expect({ show, path, samples, optics }).toEqual(before);
});

it('uses angular interpolation at off-grid edits and holds the final pose beyond the movement', () => {
  const { rig } = plot();
  const angles = solveBeamKeys(rig, id, path);
  const pose = poseAlongPath(rig, id, path, 0.335);
  for (const axis of ['pan', 'tilt'] as const)
    expect(pose[axis]).toBeCloseTo(angles[0][axis] * 0.665 + angles[1][axis] * 0.335, 10);
  expect(poseAlongPath(rig, id, path, 3)).toEqual(angles[2]);
  const widths = [pair[0], { time: 0.335, diameter: 3.2 }];
  const keys = solveWidthKeys(rig, id, path, widths, optics);
  const measured = deckDiameter(rig, id, { ...optics, ...pose, zoom: keys[1].value });
  expect(Math.abs(measured - 3.2)).toBeLessThan(0.001);
  expect(() => poseAlongPath(rig, id, path, NaN)).toThrow(/time/);
});

it('rejects missing, malformed, unsampled and impossible widths before reducing', () => {
  const { rig } = plot();
  const solve = (widths: typeof pair) => solveWidthKeys(rig, id, path, widths, optics);
  expect(() => solve([])).toThrow(/2 to 128/);
  expect(() => solve([pair[1], pair[0]])).toThrow(/0 s/);
  expect(() => solve([pair[0], pair[0]])).toThrow(/0.01/);
  for (const diameter of [NaN, 0, -1, Infinity])
    expect(() => solve([pair[0], { ...pair[1], diameter }])).toThrow(/positive/);
  expect(() => solveWidthKeys(rig, id, path, pair, { ...optics, frost: NaN })).toThrow(/frost/);
  expect(() => followWidth(rig, id, path, [pair[0], { time: 0.05, diameter: 3 }], optics)).toThrow(
    /every motor tick/,
  );
  expect(() =>
    followWidth(
      rig,
      id,
      path,
      [pair[0], { time: 0.025, diameter: 100 }, { time: 0.05, diameter: 3 }],
      optics,
    ),
  ).toThrow(/0.025.*range/);
});

it('refuses a track requiring more than 128 independent width marks', () => {
  const { rig } = plot();
  const flicker = Array.from({ length: 130 }, (_, i) => ({ time: i / 40, diameter: i % 2 ? 2 : 4 }));
  expect(() => followWidth(rig, id, path, flicker, optics)).toThrow(/128 marks/);
});

it('rejects coarse channel steps outside tolerance even when requested diameter is in range', () => {
  const { show } = plot();
  show.venue = { width: 18, height: 25, depth: 12 };
  show.fixtures = [
    applyPersonality(
      fixture('moving_head', 'truss', 0.5, 0.05, 0.5, { id }),
      {
        manufacturer: 'Bench',
        name: 'Inverted lens',
        mode: 'Test',
        cells: 1,
        panRange: 360,
        tiltRange: 180,
        channels: [
          { name: 'Pan', role: 'pan' },
          { name: 'Tilt', role: 'tilt' },
          { name: 'Zoom', role: 'zoom', range: [0, 255, 50, 5] },
          { name: 'Intensity', role: 'dimmer' },
        ],
      },
      true,
    ),
  ];
  const rig = beamRig(show),
    pose = poseAlongPath(rig, id, path, 0);
  const diameter = deckDiameter(rig, id, { ...pose, zoom: 27.5 });
  const lens = deckZoom(rig, id, path[0], diameter, pose);
  expect(lens.bits).toBe(8);
  expect(Math.abs(lens.diameter - diameter)).toBeGreaterThan(0.02);
  expect(() => solveWidthKeys(rig, id, path, [{ time: 0, diameter }, pair[1]], pose)).toThrow(/2 cm/);
});
it('re-solves independent physical width edits after moving the spare without changing the position lane', () => {
  const { rig, show, f } = plot();
  const widths = [
    pair[0],
    { time: 0.575, diameter: 3.45 },
    { time: 1.475, diameter: 2.28 },
    { time: 2.225, diameter: 3.45 },
  ];
  const moved = beamRig({ ...show, fixtures: [{ ...f, x: 0.61, y: 0.34 }] });
  const prior = solveWidthKeys(rig, id, path, widths, optics);
  const next = solveWidthKeys(moved, id, path, widths, optics);
  expect(next).not.toEqual(prior);
  const positions = solveBeamKeys(moved, id, path);
  for (const [i, { time, diameter }] of widths.entries()) {
    const pose = poseAlongPath(moved, id, path, time);
    const zoom = sampleTrackingKeys(next, time);
    expect(Math.abs(deckDiameter(moved, id, { ...optics, ...pose, zoom }) - diameter)).toBeLessThan(0.001);
  }
  expect(next.at(-1)!.value).toBe(deckZoom(moved, id, path.at(-1)!, widths.at(-1)!.diameter, optics).zoom);
  const edited = solveWidthKeys(
    moved,
    id,
    path,
    widths.map((w, i) => (i === 1 ? { ...w, diameter: 3.65 } : w)),
    optics,
  );
  expect(edited[1]).not.toEqual(next[1]);
  expect(edited.slice(2)).toEqual(next.slice(2));
  expect(solveBeamKeys(moved, id, path)).toEqual(positions);
});
