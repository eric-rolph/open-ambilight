import { expect, it } from 'vitest';
import { beamRig, deckAim, deckAxis } from '../cadBeam';
import { followBeam, solveBeamKeys, type BeamKey } from '../cadBeamFollow';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { createPiece } from '../scenic';
import { touringModes } from '../touring';
import { sampleTrackingKeys } from '../trackingKeys';

const id = 'spare';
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
  return { show, f };
}

function replay(rig: ReturnType<typeof beamRig>, samples: BeamKey[], tolerance = 0.02) {
  const result = followBeam(rig, id, samples, tolerance);
  const keys: BeamKey[] = JSON.parse(JSON.stringify(result.keys));
  const angles = solveBeamKeys(rig, id, keys);
  const lane = (axis: 'pan' | 'tilt') => angles.map((pose, i) => ({ time: keys[i].time, value: pose[axis] }));
  const pan = lane('pan'),
    tilt = lane('tilt');
  let peak = 0;
  for (const { time, x, depth } of samples) {
    const axis = deckAxis(rig, id, {
      pan: sampleTrackingKeys(pan, time),
      tilt: sampleTrackingKeys(tilt, time),
    })!;
    expect(axis.strike).toBeUndefined();
    peak = Math.max(peak, Math.hypot(axis.hit.x - x, axis.hit.depth - depth));
  }
  expect(peak).toBe(result.error);
  expect(peak).toBeLessThanOrEqual(tolerance);
  return { keys, angles };
}

it('replays the reduced path against a relocated pupil at every motor tick after JSON round trip', () => {
  const { show, f } = plot();
  const spare = beamRig(show),
    source = beamRig({ ...show, fixtures: [{ ...f, enabled: true, x: 0.65, y: 0.35 }] });
  const samples = Array.from({ length: 309 }, (_, i) => {
    const time = i / 40;
    const pose = { pan: 12 * Math.sin(1.3 * time), tilt: 15 + 5 * Math.cos(time) };
    return { time, ...deckAxis(source, id, pose)!.hit };
  });
  const before = structuredClone({ samples, show });
  const { keys, angles } = replay(spare, samples);
  expect(keys.length).toBeGreaterThan(2);
  expect(keys.length).toBeLessThan(128);
  expect(keys[0]).toEqual(samples[0]);
  expect(keys.at(-1)).toEqual(samples.at(-1));
  expect(angles[0].pan).not.toBeCloseTo(0);
  expect(replay(spare, samples, 0.005).keys.length).toBeGreaterThan(keys.length);
  expect({ samples, show }).toEqual(before);
});

it('crosses the depth plane without flipping the yoke and preserves the bearing through vertical', () => {
  const { show, f } = plot();
  f.pan = -73;
  const rig = beamRig(show);
  const sweep = Array.from({ length: 81 }, (_, i) => ({ time: i / 40, x: 12, depth: 4 + i / 20 }));
  expect(deckAim(rig, id, sweep[0]).tilt).toBeGreaterThan(0);
  expect(deckAim(rig, id, sweep.at(-1)!).tilt).toBeLessThan(0);
  const { angles } = replay(rig, sweep);
  for (const [i, p] of angles.entries()) {
    expect(p.tilt).toBeGreaterThan(0);
    if (i) expect(Math.abs(p.pan - angles[i - 1].pan)).toBeLessThan(30);
  }
  const vertical = [
    { time: 0, x: 8, depth: 6 },
    { time: 1, x: 9, depth: 6 },
    { time: 2, x: 10, depth: 6 },
  ];
  const poses = solveBeamKeys(rig, id, vertical);
  expect(poses.map((p) => p.pan)).toEqual([-90, -90, -90]);
  expect(poses[1].tilt).toBe(0);
  expect(poses[0].tilt).toBeGreaterThan(0);
  expect(poses[2].tilt).toBeLessThan(0);
});

it('rejects a thin obstruction between adjacent scan ticks and a missing scene on reimport', () => {
  const { show } = plot();
  const keys = [
    { time: 0, x: 8.88, depth: 6 },
    { time: 0.025, x: 9.12, depth: 6 },
  ];
  const original = beamRig(show);
  expect(followBeam(original, id, keys).keys).toEqual(keys);
  show.set = [
    {
      ...createPiece('box', show.venue),
      name: 'Trim',
      x: 9.043,
      y: 0.05,
      z: 6,
      width: 0.006,
      height: 0.1,
      depth: 0.5,
    },
  ];
  const rig = beamRig(show);
  for (const key of keys) expect(() => deckAim(rig, id, key)).not.toThrow();
  expect(() => solveBeamKeys(rig, id, keys)).toThrow(/Blocked by Trim/);
  expect(() => followBeam(rig, id, keys)).toThrow(/Blocked by Trim/);
  show.set[0].fixtureId = 'deleted';
  expect(() => solveBeamKeys(beamRig(show), id, keys)).toThrow(/missing scenery/);
});

it('refines a shortcut through a scenic obstacle and rejects a blocked source mark even with a loose fit', () => {
  const { show } = plot();
  show.set = [
    {
      ...createPiece('box', show.venue),
      name: 'Deck box',
      x: 9,
      y: 0.03,
      z: 3,
      width: 0.12,
      height: 0.06,
      depth: 0.35,
    },
  ];
  const rig = beamRig(show);
  const samples = Array.from({ length: 81 }, (_, i) => ({
    time: i / 40,
    x: 8 + i / 40,
    depth: 3 + 0.6 * Math.sin((i * Math.PI) / 80),
  }));
  expect(() => solveBeamKeys(rig, id, [samples[0], samples.at(-1)!])).toThrow(/Deck box/);
  expect(replay(rig, samples, 1).keys.length).toBeGreaterThan(2);
  samples[40].depth = 3;
  expect(() => followBeam(rig, id, samples, 1)).toThrow(/Deck box/);
});

it('honours motor stops, reported rates, drive limits and a vertical departure', () => {
  const { show, f } = plot();
  const keys = [
    { time: 0, x: 9, depth: 6 },
    { time: 1, x: 9, depth: 2 },
  ];
  f.tiltRate = 1;
  expect(() => solveBeamKeys(beamRig(show), id, keys)).toThrow(/tilt rate/);
  expect(() => solveBeamKeys(beamRig(show), id, [{ time: 0, x: 9, depth: 5 }, keys[1]])).toThrow(/tilt rate/);
  f.tiltRate = 1000;
  expect(() => solveBeamKeys(beamRig(show), id, [keys[0], { ...keys[1], time: 0.025 }])).toThrow(/115/);
  f.panRate = 2;
  expect(() => solveBeamKeys(beamRig(show), id, [{ time: 0, x: 10, depth: 2 }, keys[1]])).toThrow(/pan rate/);
  f.panRate = NaN;
  expect(() => solveBeamKeys(beamRig(show), id, keys)).toThrow(/pan rate/);
  f.panRate = 100;
  f.personality!.tiltRange = 10;
  expect(() => solveBeamKeys(beamRig(show), id, keys)).toThrow(/motor travel/);
});

it('holds a still cue and refuses corrupt scans, out-of-deck marks and unrepresentable paths', () => {
  const rig = beamRig(plot().show);
  const alternating = Array.from({ length: 150 }, (_, i) => ({
    time: i / 40,
    x: 9,
    depth: 3 + 0.1 * (i % 2),
  }));
  expect(() => followBeam(rig, id, alternating)).toThrow(/128/);
  const fixed = alternating.map((k) => ({ ...k, depth: 4 }));
  expect(replay(rig, fixed).keys).toHaveLength(2);
  expect(() => solveBeamKeys(rig, id, fixed)).toThrow(/128/);
  expect(() => followBeam(rig, id, [fixed[0], fixed[2]])).toThrow(/tick/);
  expect(() => followBeam(rig, id, fixed, NaN)).toThrow(/tolerance/);
  expect(() => solveBeamKeys(rig, id, [fixed[0], { ...fixed[1], x: 19 }])).toThrow(/deck/);
  expect(() => solveBeamKeys(rig, id, [fixed[0], { ...fixed[1], depth: NaN }])).toThrow(/marks/);
  expect(() => solveBeamKeys(rig, id, [fixed[0], fixed[0]])).toThrow(/marks/);
  expect(() => solveBeamKeys(rig, id, [fixed[0], { ...fixed[1], time: 3601 }])).toThrow(/marks/);
});
