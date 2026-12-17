import { expect, it } from 'vitest';
import { beamRig, deckDiameter, zoomMotor } from '../cadBeam';
import { lensDiameters, paceWidth, zoomDemand } from '../cadBeamPace';
import { solveWidthKeys, trajectory } from '../cadBeamWidthFollow';
import { applyPersonality } from '../personalities';
import { photometryMode } from '../photometry';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

const id = 'spare';
const path = [
  { time: 0, x: 8, depth: 4 },
  { time: 1.5, x: 8.5, depth: 4.2 },
  { time: 3, x: 9.5, depth: 4.8 },
];
const optics = { pan: 0, tilt: 0 };
function setup(reversed?: boolean) {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  const f = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id }),
    reversed === undefined
      ? touringModes().find((p) => p.catalog === 'rivale-65')!
      : {
          manufacturer: 'Bench',
          name: 'Stepped lens',
          mode: '8 bit',
          cells: 1,
          panRange: 360,
          tiltRange: 180,
          channels: [
            { name: 'Pan', role: 'pan' },
            { name: 'Tilt', role: 'tilt' },
            { name: 'Zoom', role: 'zoom', range: reversed ? [0, 255, 53, 2] : [0, 255, 2, 53] },
            { name: 'Intensity', role: 'dimmer' },
          ],
        },
    true,
  );
  f.enabled = false;
  show.fixtures = [f];
  const rig = beamRig(show),
    pose = trajectory(rig, id, path);
  const { start, end, last } = zoomMotor(f);
  function angle(index: number) {
    const code = start < end ? index : last - index;
    return start + (end - start) * (code / last);
  }
  const projected = (time: number, index: number) =>
    deckDiameter(rig, id, { ...pose(time), zoom: angle(index) });
  const marks = (points: number[][]) => points.map(([time, k]) => ({ time, diameter: projected(time, k) }));
  const solve = (widths: ReturnType<typeof marks>) => solveWidthKeys(rig, id, path, widths, optics);
  const pace = (widths: ReturnType<typeof marks>, rate: number) =>
    paceWidth(rig, id, path, widths, optics, rate);
  return { rig, f, pose, angle, projected, marks, solve, pace };
}

it('distinguishes an unknown rate, holds, reversals, and a fastest interval with a shorter shortfall', () => {
  const keys = [
    { time: 0, value: 11 },
    { time: 1, value: 31 },
    { time: 1.25, value: 20 },
    { time: 2.25, value: 20 },
  ];
  expect(zoomDemand(keys)).toEqual({ peak: 44, index: 2, over: 0, extra: 0 });
  expect(zoomDemand(keys, 44)).toEqual(zoomDemand(keys));
  expect(zoomDemand(keys, 10)).toEqual({ peak: 44, index: 2, over: 2, extra: 11 / 10 - 0.25 });
  expect(
    zoomDemand(
      [
        { time: 0, value: 2 },
        { time: 0.025, value: 2 },
      ],
      0.01,
    ),
  ).toEqual({ peak: 0, index: 1, over: 0, extra: 0 });
  const decimal = [
    { time: 0, value: 10 },
    { time: 0.575, value: 10 },
    { time: 0.6, value: 11 },
  ];
  expect(zoomDemand(decimal, 40).over).toBe(0);
  expect(zoomDemand(decimal, 39.99999).over).toBe(1);
});

it('rejects invalid limits and malformed commands instead of reporting a pass', () => {
  const { pace, marks } = setup();
  const widths = marks([
    [0, 500],
    [0.8, 501],
  ]);
  for (const rate of [NaN, Infinity, -1, 0, 0.009, 3600.01]) {
    expect(() => pace(widths, rate)).toThrow(/rate/);
    expect(() =>
      zoomDemand(
        [
          { time: 0, value: 6 },
          { time: 1, value: 6 },
        ],
        rate,
      ),
    ).toThrow(/rate/);
  }
  const first = { time: 0, value: 10 };
  for (const keys of [
    [],
    [first],
    [first, first],
    [first, { time: 1, value: NaN }],
    [first, { time: Infinity, value: 6 }],
    [first, { time: Number.MIN_VALUE, value: 45 }],
  ]) {
    expect(() => zoomDemand(keys, 15)).toThrow();
  }
  expect(() => pace([{ ...widths[0], diameter: -1 }, widths[1]], 20)).toThrow(/positive/);
  expect(() => pace([widths[0], { ...widths[1], time: 0 }], 20)).toThrow(/0.01/);
});

it('starts a 16-bit move before the original jump while retaining its opening, ending and unrelated marks', () => {
  const { rig, marks, solve, pace, projected } = setup();
  const original = marks([
    [0, 18000],
    [0.7, 18400],
    [1.5, 18500],
    [1.525, 22000],
    [2.6, 23000],
    [3, 23200],
  ]);
  const snapshot = structuredClone({ show: rig.show, path, original, optics });
  const prior = solve(original);
  const fit = pace(original, 10);
  expect(fit.changed).toBe(2);
  expect(fit.endChanged).toBe(false);
  expect(fit.keys.map((k) => k.time)).toEqual(original.map((k) => k.time));
  expect([fit.keys.slice(0, 2), fit.keys.slice(4)]).toEqual([original.slice(0, 2), original.slice(4)]);
  expect(fit.keys[2].diameter).toBeGreaterThan(original[2].diameter);
  expect(fit.keys[3].diameter).toBeLessThan(original[3].diameter);
  const next = solve(fit.keys);
  expect(zoomDemand(prior, 10).over).toBe(1);
  expect(zoomDemand(next, 10).over).toBe(0);
  expect(fit.error).toBe(Math.max(...fit.keys.map((k, i) => Math.abs(k.diameter - original[i].diameter))));
  // A causal clamp would keep step 18500, then open as fast as possible.
  const increment = Math.floor(0.25 / Math.abs((prior[3].value - prior[2].value) / 3500));
  const clipped = original[3].diameter - projected(1.525, 18500 + increment);
  expect(fit.error).toBeLessThan(0.51 * clipped);
  expect({ show: rig.show, path, original, optics }).toEqual(snapshot);
  const repeat = pace(JSON.parse(JSON.stringify(fit.keys)), 10);
  expect(repeat).toEqual({ keys: fit.keys, changed: 0, error: 0, endChanged: false });
  expect(repeat.keys[0]).not.toBe(fit.keys[0]);
});
for (const reverse of [false, true]) {
  it(
    'checks whole-code closing reach and minimizes peak change against exhaustive 8-bit paths, reversed=' +
      reverse,
    () => {
      const { marks, solve, pace, angle, projected } = setup(reverse);
      const times = [0, 0.25, 0.5, 0.75];
      // 0.8°/s gives exactly one 0.2° code per interval. Check all 27 paths.
      const rate = 0.8;
      for (const end of [97, 100, 102, 103, 104, 110]) {
        const original = marks([
          [0, 100],
          [0.25, 110],
          [0.5, 99],
          [0.75, end],
        ]);
        const fit = pace(original, rate);
        const result = solve(fit.keys);
        const closing = Math.min(end, 103);
        let best = Infinity;
        for (let a = 99; a <= 101; a++)
          for (let b = a - 1; b <= a + 1; b++)
            for (let c = b - 1; c <= b + 1; c++) {
              if (c !== closing) continue;
              best = Math.min(
                best,
                Math.max(
                  ...[100, a, b, c].map((code, i) =>
                    Math.abs(projected(times[i], code) - original[i].diameter),
                  ),
                ),
              );
            }
        expect(fit.error).toBeCloseTo(best, 10);
        expect(fit.endChanged).toBe(end !== closing);
        expect(fit.keys[0]).toEqual(original[0]);
        expect(result.at(-1)!.value).toBeCloseTo(angle(closing), 10);
        expect(zoomDemand(result, rate).over).toBe(0);
      }
      const tiny = marks([
        [0, 60],
        [0.25, 62],
        [0.5, 61],
        [0.75, 61],
      ]);
      // Fractional steps cannot accumulate across locked cue times.
      const locked = pace(tiny, 0.79);
      expect(locked.endChanged).toBe(true);
      for (const k of solve(locked.keys)) expect(k.value).toBeCloseTo(angle(60), 10);
    },
  );
}

it('keeps an AI edit on the selected side of a calibration gap and includes measured turning points', () => {
  const { f, rig, angle, pose, projected } = setup(true);
  f.photometry = {
    mode: photometryMode(f),
    source: 'Synthetic test',
    distance: 10,
    samples: [
      { zoom: angle(20), field: 14, lux: 1 },
      { zoom: angle(40), field: 26, lux: 2 },
      { zoom: angle(60), field: 19, lux: 1 },
    ],
  };
  const range = (i: number) => lensDiameters(rig, id, pose(0.5), angle(12), angle(70), angle(i));
  const expected = (lo: number, hi: number) => {
    const ds = Array.from({ length: hi - lo + 1 }, (_, i) => projected(0.5, i + lo));
    return { minDiameter: Math.min(...ds), maxDiameter: Math.max(...ds) };
  };
  expect(range(13)).toEqual(expected(12, 19));
  expect(range(22)).toEqual(expected(20, 60));
  expect(range(65)).toEqual(expected(61, 70));
  expect(() => range(90)).toThrow(/limits/);
  expect(() => lensDiameters(rig, id, pose(0.5), angle(12), angle(70), angle(40) + 0.05)).toThrow(/step/);
});

it('excludes fields the receiver cannot project, even when the nominated limits extend past them', () => {
  const { f, rig, angle } = setup(false);
  // A near-horizontal beam can graze the deck before reaching full zoom.
  f.y = 0.8;
  const p = { pan: 0, tilt: 65 };
  const seen: number[] = [];
  for (let i = 0; i <= 255; i++) {
    try {
      seen.push(deckDiameter(rig, id, { ...p, zoom: angle(i) }));
    } catch {
      /* grazing */
    }
  }
  expect(seen.length).toBeGreaterThan(5);
  expect(seen.length).toBeLessThan(256);
  expect(lensDiameters(rig, id, p, 2, 53, angle(4))).toEqual({
    minDiameter: Math.min(...seen),
    maxDiameter: Math.max(...seen),
  });
});
