import { expect, it } from 'vitest';
import { scanBeams, type BeamScanInput } from '../cadBeamScan';
import { tracePlayer } from '../outputTrace';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { createPiece } from '../scenic';
import { touringModes } from '../touring';

const music = { audio: 'clock', sensitivity: 1 } as const;
const frames = 512;
const start = 1;
function move(value: number, end: number) {
  return {
    value,
    owner: 'operator' as const,
    kind: 'move' as const,
    keys: [
      { time: 0, value },
      { time: (frames - 1) / 40, value: end },
    ],
  };
}
function rig(id: string) {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  show.duration = start + frames / 40;
  show.master = show.levels.truss = 1;
  const f = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id, dmxChannel: 1 }),
    touringModes().find((m) => m.catalog === 'rivale-65')!,
    true,
  );
  f.height = f.width = 0.1;
  show.fixtures = [f];
  show.cues = [0, start].map((time, i) => ({
    id: 'cue' + i,
    name: 'Comparison',
    notes: '',
    time,
    fade: 0,
    focus: { [id]: { pan: 0, tilt: 0 } },
    layers: [
      makeLayer({
        target: 'truss',
        level: 1,
        effect: 'solid',
        signal: 'off',
        colors: ['#ffffff', '#ffffff', '#ffffff'],
      }),
    ],
    tracking: !i
      ? undefined
      : { [id]: id === 'a' ? { tilt: move(0, 18), zoom: move(22, 22) } : { zoom: move(9, 17) } },
  }));
  return show;
}

function scan(): BeamScanInput {
  // No body override. The generic mount is centred 8 m above the deck,
  // with size 1.2, giving the exact finite-pupil cone used below.
  return { before: rig('a'), after: rig('b'), index: 1, music, source: 'a', to: 'b' };
}

// Independently predict the normal diameter of an open, uncalibrated head.
function diameter(tilt: number, zoom: number) {
  const distance = 8 / Math.cos((tilt * Math.PI) / 180) - 1.2 * 0.235;
  return 2 * (1.2 * 0.116 + distance * Math.tan((zoom * Math.PI) / 360));
}

it('retains distinct per-bin width and gap ticks and the all-frame mean across a moving 16-bit lens', () => {
  const input = scan();
  const report = scanBeams(input);
  expect(report).toMatchObject({ frames, widthPairs: frames, clearPairs: frames, rate: 40, start });
  expect(report.bins).toHaveLength(256);
  expect(report.motion).toHaveProperty('keys');
  expect(report.lens).toHaveProperty('keys');
  const a = tracePlayer(input.before, music, start),
    b = tracePlayer(input.after, music, start);
  const angle = (p: Uint8Array, i: number) => (p[i] * 256 + p[i + 1]) / 65535;
  let sum = 0,
    wireError = 0;
  for (let tick = 0; tick < frames; tick++) {
    const left = a.read(25 * tick).subarray(a.patch.rows[0].spans[0].offset),
      right = b.read(25 * tick).subarray(b.patch.rows[0].spans[0].offset);
    const u = tick / (frames - 1);
    // Initial tilt carries motor inertia. Take its real preview position,
    // but predict every continuous zoom point from the original ramp.
    const tilt = a.player.motorPreview().aim.get('a')!.tilt,
      zoom = 9 + 8 * u;
    const delta = diameter(tilt, 22) - diameter(0, zoom);
    sum += delta;
    const bin = report.bins[Math.floor(tick / 2)];
    // Position widens continuously as width difference shrinks, so the two
    // independent jump targets must belong to different frames of every bin.
    if (tick % 2) {
      expect(bin.gapTick).toBe(tick);
      expect(bin.gap).toBeCloseTo(8 * Math.tan((tilt * Math.PI) / 180), 10);
    } else {
      expect(bin.diameterTick).toBe(tick);
      expect(bin.diameter).toBeCloseTo(delta, 10);
    }
    // Decode the actual Rivale Extended packet at slot 1 independently.
    // Tilt is channels 3/4 over 270 degrees and zoom is 11/12 over 4–52.
    const tiltA = 270 * angle(left, 2) - 135;
    const zoomA = 4 + 48 * angle(left, 10);
    const zoomB = 4 + 48 * angle(right, 10);
    expect(Math.abs(tiltA - tilt)).toBeLessThanOrEqual(135 / 65535 + 1e-10);
    expect(Math.abs(zoomA - 22)).toBeLessThanOrEqual(24 / 65535);
    expect(Math.abs(zoomB - zoom)).toBeLessThanOrEqual(24 / 65535);
    const fromWire = diameter(tiltA, zoomA) - diameter(270 * angle(right, 2) - 135, zoomB);
    wireError = Math.max(wireError, Math.abs(delta - fromWire));
  }
  expect(wireError).toBeLessThan(0.00016);
  expect(report.meanDiameter).toBeCloseTo(sum / frames, 10);
  expect(report.peakGap?.tick).toBe(frames - 1);
  expect(report.peakDiameter).toMatchObject({ tick: 0, at: start, fraction: 0 });
  expect(report.peakDiameter?.value).toBeCloseTo(diameter(0, 22) - diameter(0, 9), 10);
});

it('keeps a valid movement and honest comparison counts if the receiving lens is fixed or muted', () => {
  const input = scan();
  const motion = scanBeams(input).motion;
  expect(motion).toHaveProperty('keys');
  const f = input.after.fixtures[0];
  f.accessory = { name: 'Tube', transmission: 1, angle: 20 };
  const fixed = scanBeams(input);
  expect(fixed.motion).toEqual(motion);
  expect(fixed.lens).toEqual({ issue: expect.stringMatching(/fixed-angle/) });
  expect(fixed.widthPairs).toBe(frames);
  expect(fixed.meanDiameter).toBeGreaterThan(0);
  f.enabled = false;
  const muted = scanBeams(input);
  expect(muted.motion).toEqual(motion);
  expect(muted.lens).toEqual(fixed.lens);
  expect(muted.widthPairs).toBe(0);
  expect(muted.meanDiameter).toBeUndefined();
  expect(muted.peakDiameter).toBeUndefined();
  expect(muted.bins.every((b) => b.diameter === undefined && b.diameterTick === undefined)).toBe(true);
});
it('excludes blocked observations from the mean and never invents a width for fully blocked bins', () => {
  const input = scan();
  const { before } = input;
  before.set = [
    {
      ...createPiece('box', before.venue),
      name: 'Step',
      x: 9,
      z: 4.5,
      y: 0.05,
      width: 0.3,
      height: 0.1,
      depth: 0.5,
    },
  ];
  const report = scanBeams(input);
  const trace = tracePlayer(before, music, start);
  let widthSum = 0,
    pairs = 0;
  for (let tick = 0; tick < frames; tick++) {
    trace.read(25 * tick);
    const tilt = trace.player.motorPreview().aim.get('a')!.tilt;
    const depth = (height: number) => 6 - (8 - height) * Math.tan((tilt * Math.PI) / 180);
    if (depth(0) <= 4.75 && depth(0.1) >= 4.25) continue;
    widthSum += diameter(tilt, 22) - diameter(0, 9 + (8 * tick) / (frames - 1));
    pairs++;
  }
  expect(pairs).toBeGreaterThan(0);
  expect(pairs).toBeLessThan(frames);
  expect(report.widthPairs).toBe(pairs);
  expect(report.meanDiameter).toBeCloseTo(widthSum / pairs, 10);
  const blocked = report.bins.filter((b) => !b.clearPairs);
  expect(blocked.length).toBeGreaterThan(0);
  expect(blocked.every((b) => b.diameter === undefined && b.diameterTick === undefined)).toBe(true);
  expect(report.motion).toHaveProperty('issue');
  expect(report.lens).toBeUndefined();
});
