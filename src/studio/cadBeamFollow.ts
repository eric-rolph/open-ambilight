import { BeamObstruction, deckAim, deckAxis, type beamRig } from './cadBeam';
import { validateRates } from './fixtureRates';
import { trackingBounds, trackingIssue } from './tracking';
import { PLAYER_RATE } from './playerPackage';

/** Seconds from GO, and metres from deck front left. Store marks so that a
 * reimport solves against the receiving head and scenery in that revision. */
export type BeamKey = { time: number; x: number; depth: number };
type Rig = ReturnType<typeof beamRig>;
type Pose = { pan: number; tilt: number };
type Point = Pick<BeamKey, 'x' | 'depth'>;
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.depth - b.depth);
const interpolate = (a: Pose, b: Pose, u: number) => ({
  pan: a.pan + (b.pan - a.pan) * u,
  tilt: a.tilt + (b.tilt - a.tilt) * u,
});
const at = (t: number, reason: string) => Error('At +' + t.toFixed(3) + ' s. ' + reason);

function receiver(rig: Rig, id: string, marks: readonly BeamKey[], scan: boolean) {
  const f = rig.heads.get(id)?.f;
  if (!f) throw Error('Choose a patched moving light.');
  const issue = trackingIssue(f, 'pan') ?? trackingIssue(f, 'tilt');
  if (issue) throw Error(issue);
  validateRates(f, f.name);
  if (rig.scenery.missing.length) throw Error('Restore missing scenery before transferring a path.');
  if (!Array.isArray(marks) || marks.length < 2 || marks.length > (scan ? 3600 * PLAYER_RATE + 1 : 128))
    throw Error(scan ? 'Scan at least two ticks and at most one hour.' : 'Use 2 to 128 deck marks.');
  const aims: Pose[] = [];
  for (let i = 0; i < marks.length; i++) {
    const p = marks[i];
    if (
      !p ||
      ![p.time, p.x, p.depth].every(Number.isFinite) ||
      Object.keys(p).length !== 3 ||
      !['time', 'x', 'depth'].every((key) => Object.hasOwn(p, key)) ||
      p.time > 3600 ||
      (i ? p.time - marks[i - 1].time < 0.01 - 1e-12 : p.time !== 0)
    )
      throw Error('Start at 0 s, allow 0.01 s between deck marks and finish by 3,600 s.');
    if (scan && Math.abs(p.time - i / PLAYER_RATE) > 1e-8)
      throw Error('Scan every motor tick from the start of the cue.');
    try {
      aims.push(deckAim(rig, id, p));
    } catch (e) {
      throw at(p.time, (e as Error).message);
    }
  }
  // Hard preview limits in HeadDrive, further constrained by measured rates.
  return {
    rig,
    id,
    aims,
    pan: trackingBounds(f, 'pan')[1],
    tilt: trackingBounds(f, 'tilt')[1],
    panRate: Math.min(f.panRate ?? Infinity, 155),
    tiltRate: Math.min(f.tiltRate ?? Infinity, 115),
  };
}
type Receiver = ReturnType<typeof receiver>;

type Choice = { pose: Pose; cost: number; index: number; prior?: Choice };

// A half turn and opposite tilt can deliver the same ray. Find the least
// angular effort over the whole path instead of choosing the shortest pan
// at each key. Verify alternatives on the actual articulated body.
function poses(r: Receiver, keys: readonly BeamKey[], aims: Pose[]) {
  let choices: Choice[] = [];
  for (let i = 0; i < keys.length; i++) {
    const { pan, tilt } = aims[i];
    if (!tilt) continue; // A straight-down mark has no preferred bearing.
    const next: Choice[] = [];
    let panExceeded = false, tiltExceeded = false;
    for (const side of [0, 1, -1]) {
      const pose = { pan: pan + side * 180, tilt: side ? -tilt : tilt };
      if (Math.abs(pose.pan) > r.pan || Math.abs(pose.tilt) > r.tilt) continue;
      if (side) {
        const axis = deckAxis(r.rig, r.id, pose);
        if (!axis || axis.strike || gap(axis.hit, keys[i]) > 0.001) continue;
      }
      if (!choices.length) {
        next.push({ pose, index: i, cost: side ? 1e-8 : 0 });
        continue;
      }
      let best: Choice | undefined;
      for (const prior of choices) {
        const j = prior.index,
          dt = keys[i].time - keys[j].time;
        const dp = pose.pan - prior.pose.pan,
          dtl = pose.tilt - prior.pose.tilt;
        if (Math.abs(dp) > r.panRate * dt + 1e-8) {
          panExceeded = true;
          continue;
        }
        const fast =
          i === j + 1
            ? Math.abs(dtl) > r.tiltRate * dt + 1e-8
            : Math.abs(prior.pose.tilt) > r.tiltRate * (keys[j + 1].time - keys[j].time) + 1e-8 ||
              Math.abs(pose.tilt) > r.tiltRate * (keys[i].time - keys[i - 1].time) + 1e-8;
        if (fast) {
          tiltExceeded = true;
          continue;
        }
        const cost = prior.cost + (dp * dp + dtl * dtl) / dt;
        if (!best || cost < best.cost) best = { pose, index: i, cost, prior };
      }
      if (best) next.push(best);
    }
    if (!next.length) {
      // Prefer the reason from a branch whose pan could actually make it.
      if (tiltExceeded) throw at(keys[i].time, 'Move exceeds the tilt rate of ' + r.tiltRate + '°/s.');
      if (panExceeded) throw at(keys[i].time, 'Move exceeds the pan rate of ' + r.panRate + '°/s.');
      throw at(keys[i].time, 'Position outside motor travel.');
    }
    choices = next;
  }
  const result = aims.slice();
  if (choices.length) {
    let tail: Choice | undefined = choices.reduce((a, b) => (a.cost <= b.cost ? a : b));
    for (let i = tail.index + 1; i < keys.length; i++) result[i] = { pan: tail.pose.pan, tilt: 0 };
    while (tail) {
      const { index, pose, prior }: Choice = tail;
      result[index] = pose;
      for (let i = (prior?.index ?? -1) + 1; i < index; i++) {
        const pan = prior
          ? interpolate(
              prior.pose,
              pose,
              (keys[i].time - keys[prior.index].time) / (keys[index].time - keys[prior.index].time),
            ).pan
          : pose.pan;
        result[i] = { pan, tilt: 0 };
      }
      tail = prior;
    }
  }
  for (let i = 0; i < keys.length; i++) {
    const pose = result[i];
    if (i && Math.abs(pose.tilt - result[i - 1].tilt) > r.tiltRate * (keys[i].time - keys[i - 1].time) + 1e-8)
      throw at(keys[i].time, 'Move exceeds the tilt rate of ' + r.tiltRate + '°/s.');
    if (aims[i].tilt === 0 && pose.pan !== aims[i].pan) {
      const axis = deckAxis(r.rig, r.id, pose);
      if (!axis || axis.strike || gap(axis.hit, keys[i]) > 0.001)
        throw at(keys[i].time, 'Cannot verify vertical aim.');
    }
  }
  return result;
}

// Sample the interpolated motor law at least twice per player tick and
// refine moving rays near scenery to ~2 mm deck chords. This estimates
// centre-line conflicts, never physical clearance or the full beam envelope.
function inspect(r: Receiver, keys: readonly BeamKey[], angles: Pose[]) {
  let budget = 400000;
  for (let i = 1; i < keys.length; i++) {
    const a = angles[i - 1],
      b = angles[i];
    if (a.pan === b.pan && a.tilt === b.tilt) continue;
    const start = keys[i - 1].time,
      dt = keys[i].time - start;
    function check(
      left: number,
      right: number,
      p: Point,
      q: Point,
    ): { index: number; time: number; issue: Error } | undefined {
      const u = (left + right) * 0.5,
        time = start + dt * u;
      if (--budget < 0) throw Error('Split this long move into shorter cues for scenery review.');
      const axis = deckAxis(r.rig, r.id, interpolate(a, b, u));
      if (!axis || axis.strike)
        return {
          index: i,
          time,
          issue: at(time, axis?.strike ? new BeamObstruction(axis.strike).message : 'Path leaves the deck.'),
        };
      if (
        (right - left) * dt > 1 / PLAYER_RATE ||
        (r.rig.scenery.triangles && (gap(p, axis.hit) > 0.002 || gap(axis.hit, q) > 0.002))
      )
        return check(left, u, p, axis.hit) ?? check(u, right, axis.hit, q);
    }
    const failure = check(0, 1, keys[i - 1], keys[i]);
    if (failure) return failure;
  }
}

/** Deterministic receiving angles for the two editable linear tracking lanes.
 * Solves the same path on reimport, without relying on cached motor values. */
export function solveBeamKeys(rig: Rig, id: string, keys: readonly BeamKey[]): Pose[] {
  const r = receiver(rig, id, keys, false);
  const angles = poses(r, keys, r.aims);
  const failure = inspect(r, keys, angles);
  if (failure) throw failure.issue;
  return angles;
}

/** Fit commands, not actual drive response, DMX rounding or the pool shape.
 * Max error is measured in metres on every supplied 25 ms deck sample. */
export function followBeam(
  rig: Rig,
  id: string,
  samples: readonly BeamKey[],
  tolerance = 0.02,
): { keys: BeamKey[]; error: number } {
  if (!Number.isFinite(tolerance) || tolerance <= 0)
    throw Error('Choose a positive deck tolerance in metres.');
  const r = receiver(rig, id, samples, true);
  let keep = [0, samples.length - 1];
  while (keep.length <= 128) {
    const keys = keep.map((i) => samples[i]);
    const angles = poses(
      r,
      keys,
      keep.map((i) => r.aims[i]),
    );
    const add: number[] = [];
    let error = 0;
    for (let i = 1; i < keys.length; i++) {
      const a = keys[i - 1],
        b = keys[i];
      let worst = tolerance,
        split = -1;
      for (let j = keep[i - 1]; j <= keep[i]; j++) {
        const p = samples[j],
          u = (p.time - a.time) / (b.time - a.time);
        const pose = j === keep[i] ? angles[i] : interpolate(angles[i - 1], angles[i], u);
        const axis = deckAxis(rig, id, pose);
        const miss = axis && !axis.strike ? gap(axis.hit, p) : Infinity;
        error = Math.max(error, miss);
        if (miss > worst) {
          if (j === keep[i - 1] || j === keep[i]) throw at(p.time, 'Cannot fit the mark to this tolerance.');
          worst = miss;
          split = j;
        }
      }
      if (split >= 0) add.push(split);
    }
    if (!add.length) {
      const failure = inspect(r, keys, angles);
      if (!failure) return { keys: keys.map(({ time, x, depth }) => ({ time, x, depth })), error };
      const lo = keep[failure.index - 1] + 1,
        hi = keep[failure.index] - 1;
      if (lo > hi) throw failure.issue;
      add.push(Math.max(lo, Math.min(hi, Math.round(failure.time * PLAYER_RATE))));
    }
    keep = keep.concat(add).sort((a, b) => a - b);
  }
  throw Error('Cannot fit this path in 128 marks. Split the cue or simplify the movement.');
}
