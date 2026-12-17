import { BeamObstruction, deckAxis, deckDiameter, deckZoom, type beamRig } from './cadBeam';
import { solveBeamKeys, type BeamKey } from './cadBeamFollow';
import type { Aim } from './heads';
import { PLAYER_RATE } from './playerPackage';
import { sampleTrackingKeys, type TrackingKey } from './trackingKeys';

/** Seconds from GO and normal diameter in metres. Re-solve the receiving
 * lens from these physical values whenever the path or equipment changes. */
export type WidthKey = { time: number; diameter: number };
type Rig = ReturnType<typeof beamRig>;
type Pose = { pan: number; tilt: number };
const tolerance = 0.02;

export function trajectory(rig: Rig, id: string, path: readonly BeamKey[]) {
  const angles = solveBeamKeys(rig, id, path);
  const lane = (axis: keyof Pose) => path.map(({ time }, i) => ({ time, value: angles[i][axis] }));
  const pan = lane('pan'),
    tilt = lane('tilt');
  return (time: number): Pose => ({
    pan: sampleTrackingKeys(pan, time),
    tilt: sampleTrackingKeys(tilt, time),
  });
}

/** Match playback's independent, linear angle lanes, including the hold
 * beyond the final key. Straight lines between deck marks differ. */
export function poseAlongPath(rig: Rig, id: string, path: readonly BeamKey[], time: number): Pose {
  if (!Number.isFinite(time) || time < 0 || time > 3600) throw Error('Choose a time from 0 to 3,600 s.');
  return trajectory(rig, id, path)(time);
}

function solve(
  rig: Rig,
  id: string,
  path: readonly BeamKey[],
  widths: readonly WidthKey[],
  optics: Aim,
  scan: boolean,
) {
  if (!Array.isArray(widths) || widths.length < 2 || widths.length > (scan ? 3600 * PLAYER_RATE + 1 : 128))
    throw Error(scan ? 'Scan at least two ticks and at most one hour.' : 'Use 2 to 128 width marks.');
  const poseAt = trajectory(rig, id, path);
  const marks = new Map(path.map((p) => [p.time, p]));
  const angles: TrackingKey[] = [];
  const poses: Pose[] = [];
  const residuals: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    const p = widths[i];
    if (
      !p ||
      !Number.isFinite(p.time) ||
      p.time > 3600 ||
      (i ? p.time - widths[i - 1].time < 0.01 - 1e-12 : p.time !== 0) ||
      !Object.hasOwn(p, 'time') ||
      !Object.hasOwn(p, 'diameter') ||
      Object.keys(p).length !== 2
    )
      throw Error('Start at 0 s, allow 0.01 s between width marks and finish by 3,600 s.');
    const { time, diameter } = p;
    if (scan && Math.abs(time - i / PLAYER_RATE) > 1e-8)
      throw Error('Scan every motor tick from the start of the cue.');
    try {
      const pose = poseAt(time);
      const axis = deckAxis(rig, id, pose);
      if (!axis) throw Error('The beam axis leaves the deck.');
      if (axis.strike) throw new BeamObstruction(axis.strike);
      // Reuse coincident physical marks exactly so rounding cannot change
      // the selected code at a lens endpoint or quantisation boundary.
      const { zoom } = deckZoom(rig, id, marks.get(time) ?? axis.hit, diameter, optics);
      const miss = Math.abs(deckDiameter(rig, id, { ...optics, ...pose, zoom }) - diameter);
      if (miss > tolerance) throw Error('The receiving zoom cannot match this diameter within 2 cm.');
      residuals.push(miss);
      poses.push(pose);
      angles.push({ time, value: zoom });
    } catch (e) {
      throw Error('At +' + time.toFixed(3) + ' s. ' + (e as Error).message);
    }
  }
  return { angles, poses, residuals };
}

export function solveWidthKeys(
  rig: Rig,
  id: string,
  path: readonly BeamKey[],
  widths: readonly WidthKey[],
  optics: Aim,
): TrackingKey[] {
  return solve(rig, id, path, widths, optics, false).angles;
}

/** Solve every source tick before reducing, so an unencodable or out-of-
 * range sample cannot hide inside the tolerance. Only zoom changes on this
 * lane. Hold opening iris, frost and masks, and sample the receiving pose
 * at every tick. Error is commanded diameter, before motor lag and DMX. */
export function followWidth(
  rig: Rig,
  id: string,
  path: readonly BeamKey[],
  samples: readonly WidthKey[],
  optics: Aim,
): { keys: WidthKey[]; error: number } {
  const { angles, poses, residuals } = solve(rig, id, path, samples, optics, true);
  const last = samples.length - 1;
  const keep = new Set([0, last]);
  const pending = [[0, last]];
  let error = 0;
  while (pending.length) {
    const [a, b] = pending.pop()!;
    const segment = [angles[a], angles[b]];
    let worst = 0,
      split = -1;
    for (let i = a + 1; i < b; i++) {
      const { time, diameter } = samples[i];
      const zoom = sampleTrackingKeys(segment, time);
      let miss: number;
      try {
        miss = Math.abs(deckDiameter(rig, id, { ...optics, ...poses[i], zoom }) - diameter);
      } catch {
        // A calibrated lens may have gaps between valid commands.
        miss = Infinity;
      }
      if (miss > worst) {
        worst = miss;
        split = i;
      }
    }
    if (worst <= tolerance) {
      error = Math.max(error, worst, residuals[a], residuals[b]);
      continue;
    }
    if (keep.size >= 128)
      throw Error('Cannot fit this width in 128 marks. Split the cue or simplify the zoom.');
    keep.add(split);
    pending.push([a, split], [split, b]);
  }
  const keys = Array.from(keep)
    .sort((a, b) => a - b)
    .map((i) => ({ time: samples[i].time, diameter: samples[i].diameter }));
  return { keys, error };
}
