import { deckDiameter, zoomMotor, type beamRig } from './cadBeam';
import type { BeamKey } from './cadBeamFollow';
import { solveWidthKeys, trajectory, type WidthKey } from './cadBeamWidthFollow';
import { validateRates } from './fixtureRates';
import { fixtureGate } from './optics';
import { activePhotometry, stagePhotometry } from './photometry';
import type { Aim } from './heads';
import { trackingKeyIssue, type TrackingKey } from './trackingKeys';

// Only suppress round-off from subtracting a pair of cue times and angles.
// Apply the same test when counting available whole motor steps.
const epsilon = 1e-10;

/** Requested zoom in degrees/second. The destination index and shortfall in
 * seconds refer to the fastest interval, including when the angle is falling.
 * Absence of a limit means the speed has not been assessed. */
export function zoomDemand(keys: readonly TrackingKey[], rate?: number) {
  if (rate !== undefined) validateRates({ zoomRate: rate }, 'Zoom');
  const issue = trackingKeyIssue(keys, keys?.[0]?.value, 'zoom', [0, 180]);
  if (issue) throw Error(issue);
  let peak = 0,
    index = 1,
    over = 0,
    extra = 0;
  for (let i = 1; i < keys.length; i++) {
    const dt = keys[i].time - keys[i - 1].time;
    const delta = Math.abs(keys[i].value - keys[i - 1].value);
    const speed = delta / dt;
    if (!Number.isFinite(speed)) throw Error('Separate the zoom marks in time.');
    const missed = rate !== undefined && delta > rate * dt + epsilon;
    if (missed) over++;
    if (speed > peak) {
      peak = speed;
      index = i;
      extra = missed ? delta / rate - dt : 0;
    }
  }
  return { peak, index, over, extra };
}
type Rig = ReturnType<typeof beamRig>;
type Span = [number, number];

// First true integer in [lo,hi], or hi+1 if the predicate never holds.
function first(lo: number, hi: number, test: (k: number) => boolean) {
  while (lo <= hi) {
    const k = (lo + hi) >>> 1;
    if (test(k)) hi = k - 1;
    else lo = k + 1;
  }
  return lo;
}

function motor(rig: Rig, id: string) {
  const head = rig.heads.get(id);
  if (!head) throw Error('Choose a patched moving light.');
  const { start, end, last } = zoomMotor(head.f);
  const step = Math.abs(end - start) / last;
  if (!(step > 0) || !Number.isFinite(step)) throw Error('Check the zoom endpoints.');
  // Index in increasing optical angle, even for a reversed motor.
  function decode(k: number) {
    const wire = start < end ? k : last - k;
    return wire === last ? end : start + (end - start) * (wire / last);
  }
  const index = (z: number) => Math.round((z - Math.min(start, end)) / step);
  return { last, step, decode, index, f: head.f };
}

// Continuous cone segments are monotone. Measured fields can turn around at
// any reading and jump at either end of a partial photometric calibration.
// Split at those exact motor boundaries. Grazing removes the wide end only.
function projected(rig: Rig, id: string, pose: Aim, m: ReturnType<typeof motor>) {
  const samples = activePhotometry(m.f)?.samples;
  const useSamples =
    samples &&
    !pose.extraGobos?.length &&
    stagePhotometry(m.f, pose, samples[0].zoom, 1, !!fixtureGate(m.f, pose));
  const cuts = [0];
  if (useSamples) {
    cuts.push(first(0, m.last, (k) => m.decode(k) >= samples[0].zoom));
    for (const s of samples) cuts.push(first(0, m.last, (k) => m.decode(k) > s.zoom));
  }
  cuts.push(m.last + 1);
  const cache = new Map<number, number>();
  function diameter(k: number) {
    let d = cache.get(k);
    if (d === undefined) {
      try {
        d = deckDiameter(rig, id, { ...pose, zoom: m.decode(k) });
      } catch {
        d = Infinity;
      }
      cache.set(k, d);
    }
    return d;
  }
  const segments: { lo: number; hi: number; ascending: boolean; region: number }[] = [];
  for (let i = 1; i < cuts.length; i++) {
    let lo = cuts[i - 1],
      hi = cuts[i] - 1;
    if (lo > hi || (!Number.isFinite(diameter(lo)) && !Number.isFinite(diameter(hi)))) continue;
    if (!Number.isFinite(diameter(lo))) lo = first(lo, hi, (k) => Number.isFinite(diameter(k)));
    if (!Number.isFinite(diameter(hi))) hi = first(lo, hi, (k) => !Number.isFinite(diameter(k))) - 1;
    segments.push({
      lo,
      hi,
      ascending: diameter(lo) <= diameter(hi),
      region: i === 1 ? 0 : i === cuts.length - 1 ? 2 : 1,
    });
  }
  return { segments, diameter };
}

/** Continuous region through the selected command. A suggestion still has to
 * pass the full inverse solve, since widths can resolve to several angles. */
export function lensDiameters(rig: Rig, id: string, pose: Aim, low: number, high: number, current: number) {
  const m = motor(rig, id);
  if (![low, high, current].every(Number.isFinite) || current < low - epsilon || current > high + epsilon)
    throw Error('Check the selected zoom angle and its limits.');
  const { segments, diameter } = projected(rig, id, pose, m);
  const at = m.index(current);
  const index = segments.findIndex((s) => s.lo <= at && at <= s.hi);
  if (index < 0 || Math.abs(m.decode(at) - current) > epsilon) throw Error('Choose a reachable zoom step.');
  let left = index,
    right = index;
  while (
    left &&
    segments[left - 1].region === segments[index].region &&
    segments[left - 1].hi + 1 === segments[left].lo
  )
    left--;
  while (
    right + 1 < segments.length &&
    segments[right + 1].region === segments[index].region &&
    segments[right].hi + 1 === segments[right + 1].lo
  )
    right++;
  const a = first(0, m.last, (k) => m.decode(k) >= low - epsilon),
    b = first(0, m.last, (k) => m.decode(k) > high + epsilon) - 1;
  let minDiameter = diameter(at),
    maxDiameter = minDiameter;
  for (let i = left; i <= right; i++) {
    const l = Math.max(a, segments[i].lo),
      h = Math.min(b, segments[i].hi);
    if (l > h) continue;
    minDiameter = Math.min(minDiameter, diameter(l), diameter(h));
    maxDiameter = Math.max(maxDiameter, diameter(l), diameter(h));
  }
  return { minDiameter, maxDiameter };
}
function merge(spans: Span[]) {
  const result: Span[] = [];
  for (const [lo, hi] of spans.sort((a, b) => a[0] - b[0])) {
    const end = result.at(-1);
    if (end && lo <= end[1] + 1) end[1] = Math.max(hi, end[1]);
    else if (lo <= hi) result.push([lo, hi]);
  }
  return result;
}

// All integer zoom commands in this diameter band. Retaining the requested
// width costs zero even if decoding its nearest DMX step rounded the beam.
function band(row: Row, error: number) {
  const { diameter, segments, target, original } = row;
  const result: Span[] = [[original, original]];
  for (const { lo, hi, ascending } of segments) {
    const left = first(lo, hi, (k) =>
      ascending ? diameter(k) >= target - error : diameter(k) <= target + error,
    );
    const right =
      first(left, hi, (k) => (ascending ? diameter(k) > target + error : diameter(k) < target - error)) - 1;
    if (left <= right) result.push([left, right]);
  }
  return merge(result);
}

type Row = ReturnType<typeof projected> & { original: number; target: number; steps: number };

function step(spans: Span[], steps: number, allowed: Span[]) {
  const out: Span[] = [];
  for (const [a, b] of spans)
    for (const [lo, hi] of allowed) {
      const x = Math.max(a - steps, lo),
        y = Math.min(b + steps, hi);
      if (x <= y) out.push([x, y]);
    }
  return merge(out);
}

// Pick the closest projected width, considering both neighbours of the
// requested diameter on every reachable monotone branch.
function nearest(row: Row, spans: Span[]) {
  const { original, target, diameter } = row;
  let best = -1,
    miss = Infinity;
  for (const [a, b] of spans) {
    if (a <= original && original <= b) return original;
    for (const { lo, hi, ascending } of row.segments) {
      const left = Math.max(a, lo),
        right = Math.min(hi, b);
      if (left > right) continue;
      const split = first(left, right, (k) => (ascending ? diameter(k) >= target : diameter(k) <= target));
      for (const k of [split - 1, split]) {
        if (k < left || k > right) continue;
        const delta = Math.abs(diameter(k) - target);
        if (delta < miss || (delta === miss && Math.abs(k - original) < Math.abs(best - original))) {
          best = k;
          miss = delta;
        }
      }
    }
  }
  if (best < 0) throw Error('No projected width can follow this move at the selected speed.');
  return best;
}

/** Keep the opening, all times and all positions. First fix the closest
 * reachable ending. Then minimize the worst interior diameter change by
 * intersecting reachable sets in whole DMX steps. Lookahead allows a slow
 * lens to start earlier, rather than clipping each new mark in isolation. */
export function paceWidth(
  rig: Rig,
  id: string,
  path: readonly BeamKey[],
  widths: readonly WidthKey[],
  optics: Aim,
  rate: number,
) {
  if (rate === undefined) throw Error('Enter a zoom limit first.');
  validateRates({ zoomRate: rate }, 'Zoom');
  const source = solveWidthKeys(rig, id, path, widths, optics);
  if (!zoomDemand(source, rate).over)
    return { keys: widths.map((k) => ({ ...k })), changed: 0, error: 0, endChanged: false };
  const m = motor(rig, id),
    pose = trajectory(rig, id, path);
  const rows: Row[] = source.map(({ time, value }, i) => ({
    ...projected(rig, id, { ...optics, ...pose(time) }, m),
    original: m.index(value),
    target: widths[i].diameter,
    steps: i ? Math.min(m.last, Math.floor((rate * (time - source[i - 1].time) + epsilon) / m.step)) : 0,
  }));
  const last = rows.length - 1,
    opening = rows[0].original;
  function reach(error: number, ending?: number) {
    const spans: Span[][] = [[[opening, opening]]];
    for (let i = 1; i <= last; i++) {
      const allowed = i === last && ending !== undefined ? [[ending, ending] as Span] : band(rows[i], error);
      const next = step(spans[i - 1], rows[i].steps, allowed);
      if (!next.length) return;
      spans.push(next);
    }
    return spans;
  }
  const all = reach(Infinity);
  if (!all)
    throw Error('This lens cannot stay on the deck at that speed. Review the path or allow more time.');
  const ending = nearest(rows[last], all[last]);
  let lo = 0,
    hi = 1;
  let best = reach(hi, ending);
  while (!best) {
    hi *= 2;
    if (!Number.isFinite(hi)) throw Error('Check the zoom calibration and speed.');
    best = reach(hi, ending);
  }
  // Far below the reporting precision of a millimetre. Bound iterations
  // to avoid a stalled search even for an extreme throw or calibration.
  for (let j = 0; j < 44 && hi - lo > 1e-8; j++) {
    const mid = (lo + hi) / 2;
    const candidate = reach(mid, ending);
    if (candidate) {
      best = candidate;
      hi = mid;
    } else lo = mid;
  }
  let changed = 0,
    error = 0,
    next = ending;
  const keys = widths.map((k) => ({ ...k }));
  for (let i = last; i > 0; i--) {
    const row = rows[i];
    if (next !== row.original) {
      keys[i].diameter = row.diameter(next);
      error = Math.max(error, Math.abs(keys[i].diameter - row.target));
      changed++;
    }
    next = nearest(rows[i - 1], step([[next, next]], row.steps, best[i - 1]));
  }
  const check = solveWidthKeys(rig, id, path, keys, optics);
  if (zoomDemand(check, rate).over)
    throw Error('These widths resolve to different zoom steps. Review calibration or allow more time.');
  return { keys, error, changed, endChanged: ending !== rows[last].original };
}
