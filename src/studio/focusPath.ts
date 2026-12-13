import type { Aim, Point } from './heads';
import type { Fixture, Venue } from './model';
import { rateAxes } from './fixtureRates';

/** The curve on a mark describes travel from that mark to the next. */
export type FocusKey = Point & { time: number; curve: 'smooth' | 'linear' | 'hold' };
export type FocusPath = { active: boolean; keys: FocusKey[] };

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const within = (value: unknown, max = 1): value is number =>
  typeof value === 'number' && value >= 0 && value <= max;
const fields = new Set(['time', 'x', 'y', 'depth', 'curve']);

export function validateFocusPath(value: unknown): asserts value is FocusPath {
  if (
    !record(value) ||
    Object.keys(value).some((k) => k !== 'active' && k !== 'keys') ||
    typeof value.active !== 'boolean' ||
    !Array.isArray(value.keys) ||
    value.keys.length < 2 ||
    value.keys.length > 128
  )
    throw Error('Choose a focus path with an active setting and 2–128 marks.');
  let previous = -1;
  for (const k of value.keys) {
    if (
      !record(k) ||
      Object.keys(k).some((p) => !fields.has(p)) ||
      !within(k.x) ||
      !within(k.y) ||
      !within(k.depth) ||
      !within(k.time, 3600) ||
      (previous === -1 ? k.time !== 0 : k.time - previous < 0.01 - 1e-12) ||
      (k.curve !== 'linear' && k.curve !== 'smooth' && k.curve !== 'hold')
    )
      throw Error(
        'Keep marks inside the stage. Start at 0 s, allow 0.01 s between marks and finish by 3,600 s.',
      );
    previous = k.time;
  }
}

// Monotone piecewise cubic Hermite tangents. Stop at changes of direction,
// flat intervals, holds and the ends. Preserve momentum through intermediate
// marks, including when the surrounding time intervals differ.
export function tangent(a: FocusKey, b: FocusKey, c: FocusKey, axis: keyof Point) {
  if (!a || !c || a.curve !== 'smooth' || b.curve !== 'smooth') return 0;
  const left = b.time - a.time,
    right = c.time - b.time;
  const u = (b[axis] - a[axis]) / left,
    v = (c[axis] - b[axis]) / right;
  if (u * v <= 0) return 0;
  return (3 * (left + right)) / ((2 * right + left) / u + (right + 2 * left) / v);
}

function coordinate(keys: FocusKey[], i: number, axis: keyof Point, t: number) {
  const a = keys[i],
    b = keys[i + 1];
  if (t <= 0 || !b) return a[axis];
  if (t >= 1) return b[axis];
  if (a.curve === 'hold' || a[axis] === b[axis]) return a[axis];
  const d = b[axis] - a[axis];
  if (a.curve === 'linear') return a[axis] + t * d;
  const m0 = tangent(keys[i - 1], a, b, axis);
  const m1 = tangent(a, b, keys[i + 2], axis);
  const n = a[axis] + t * t * (3 - 2 * t) * d + (b.time - a.time) * t * (1 - t) * ((1 - t) * m0 - t * m1);
  return Math.max(Math.min(a[axis], b[axis]), Math.min(Math.max(a[axis], b[axis]), n));
}

function sample({ keys }: FocusPath, time: number) {
  let lo = 0,
    hi = keys.length;
  // Subtracting two large timestamps can put an exact snap just before its mark.
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= time + 1e-10) lo = mid;
    else hi = mid;
  }
  const a = keys[lo],
    b = keys[lo + 1];
  const t = b && time > a.time ? (time - a.time) / (b.time - a.time) : 0;
  const point = {
    x: coordinate(keys, lo, 'x', t),
    y: coordinate(keys, lo, 'y', t),
    depth: coordinate(keys, lo, 'depth', t),
  };
  return { point, index: lo };
}

export function sampleFocusPath(path: FocusPath, time: number): Point {
  return sample(path, time).point;
}

export const panLimit = (f: Fixture) => Math.min(180, (f.personality?.panRange ?? 360) / 2);
export const tiltLimit = (f: Fixture) => Math.min(90, (f.personality?.tiltRange ?? 180) / 2);

export function pathMover(f: Fixture) {
  if (!f.enabled || f.optic) return false;
  const axes = rateAxes(f);
  return axes.pan && axes.tilt;
}

export function canAimAt(f: Fixture, v: Venue, p: Point): boolean {
  if (
    !f.enabled ||
    (f.kind !== 'moving_head' && f.kind !== 'spot') ||
    f.optic ||
    !within(p.x) ||
    !within(p.y) ||
    !within(p.depth)
  )
    return false;
  const mode = f.personality;
  if (mode && (!mode.channels.some((c) => c.role === 'pan') || !mode.channels.some((c) => c.role === 'tilt')))
    return false;
  const dy = (p.y - f.y) * (f.group === 'floor' ? -1 : 1) * v.height;
  return dy >= 0 && Math.hypot((p.x - f.x) * v.width, dy, (p.depth - f.depth) * v.depth) >= 1e-6;
}

const degrees = 180 / Math.PI;
const epsilon = 1e-9;

// The two equivalent solutions are separated by half a turn with opposite
// tilt. On one side of the fixture depth plane, the shortest bearing stays
// in [-90, 90]. Crossing the plane off-axis changes its sign at 90°. Record
// that half-turn once for each crossing, including crossings at a key.
function bearing(dx: number, dz: number, side: number) {
  return Math.atan2(dx * side, Math.abs(dz)) * degrees;
}

function crossing(keys: FocusKey[], i: number, depth: number) {
  const start = keys[i],
    end = keys[i + 1];
  if (start.curve === 'linear') return (depth - start.depth) / (end.depth - start.depth);
  let lo = 0,
    hi = 1;
  const increasing = end.depth > start.depth;
  for (let j = 0; j < 42; j++) {
    const mid = (lo + hi) / 2;
    const below = coordinate(keys, i, 'depth', mid) < depth;
    if (below === increasing) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

interface Segment {
  side: number;
  initial: number;
  final: number;
  vertical: number;
}

function solveTurns(f: Fixture, v: Venue, keys: FocusKey[], crossings: number[]) {
  const segments: Segment[] = [];
  let previous: number | undefined;
  let min = Infinity,
    max = -Infinity;
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i],
      b = a.curve === 'hold' ? a : (keys[i + 1] ?? a);
    const x = (a.x - f.x) * v.width,
      z = (a.depth - f.depth) * v.depth;
    const u = (b.x - f.x) * v.width,
      w = (b.depth - f.depth) * v.depth;
    // At an exactly vertical mark there is no preferred pan. Use the next
    // direction, or hold the last bearing through a stationary interval.
    const side = (z || w) > 0 ? -1 : 1;
    const tangentPan = (at: number) =>
      bearing(
        (coordinate(keys, i, 'x', at) - f.x) * v.width,
        (coordinate(keys, i, 'depth', at) - f.depth) * v.depth,
        side,
      );
    const start =
      Math.hypot(x, z) >= epsilon
        ? bearing(x, z, side)
        : Math.hypot(u, w) > epsilon
          ? tangentPan(1e-4)
          : (previous ?? f.pan);
    const initial = previous === undefined ? 0 : 180 * Math.round((previous - start) / 180);
    let final = initial;
    const startPan = start + initial;
    let vertical = startPan;
    if (z * w < 0) {
      // Fixtures along a truss share the same crossing time for this segment.
      const at = (crossings[i] ??= crossing(keys, i, f.depth));
      const cut = (coordinate(keys, i, 'x', at) - f.x) * v.width;
      if (Math.abs(cut) > epsilon) {
        const turn = side * Math.sign(cut);
        final += 180 * turn;
        min = Math.min(min, initial + turn * 90);
        max = Math.max(max, initial + turn * 90);
      } else vertical = tangentPan(Math.max(0, at - 1e-6)) + initial;
    } else if (!z && !w && x * u < 0) {
      // Travel along the plane through the pivot changes the sign of tilt.
      final += 180 * Math.sign(x);
    }
    const end =
      Math.hypot(u, w) < epsilon
        ? Math.hypot(x, z) < epsilon
          ? startPan
          : tangentPan(1 - 1e-4) + initial
        : bearing(u, w, w ? -Math.sign(w) : side) + final;
    min = Math.min(min, startPan, end);
    max = Math.max(max, startPan, end);
    previous = end;
    segments.push({ side, initial, final, vertical });
  }
  // If an equivalent branch keeps the entire path inside the stops, use it
  // from the first frame. A seek and uninterrupted playback must agree.
  const limit = panLimit(f);
  const shift = min < -limit || max > limit ? -180 * Math.round((min + max) / 360) : 0;
  return { segments, shift };
}

type TurnPlan = ReturnType<typeof solveTurns>;
type Plan = {
  x: number;
  depth: number;
  width: number;
  length: number;
  pan: number;
  limit: number;
  turns: TurnPlan;
};
type Cache = {
  snapshot: FocusKey[];
  front: number;
  rear: number;
  version: symbol;
  cuts: Map<number, number[]>;
};
const cache = new WeakMap<FocusPath, Cache>();
// A long set may contain hundreds of paths that share the same heads.
// Keep recent winding plans per head, without retaining each visited cue.
const recent = new WeakMap<Fixture, Map<symbol, Plan>>();

function plans(path: FocusPath) {
  const { keys } = path;
  let item = cache.get(path);
  if (
    !item ||
    item.snapshot.length !== keys.length ||
    item.snapshot.some((a, i) => {
      const b = keys[i];
      return a.time !== b.time || a.x !== b.x || a.depth !== b.depth || a.curve !== b.curve;
    })
  ) {
    let front = 1,
      rear = 0;
    for (const k of keys) {
      front = Math.min(front, k.depth);
      rear = Math.max(rear, k.depth);
    }
    item = { snapshot: keys.map((k) => ({ ...k })), front, rear, version: Symbol(), cuts: new Map() };
    cache.set(path, item);
  }
  return item;
}

/** Sample once per compiled layer. Plan winding only for heads whose depth
 * plane intersects this path. Geometry edits invalidate their own plans. */
export function focusPathFrame(path: FocusPath, time: number) {
  const { point, index } = sample(path, time);
  const { version, front, rear, cuts } = plans(path);
  return (f: Fixture, v: Venue): Aim | undefined => {
    if ((!f.personality && f.profile !== 'head') || !canAimAt(f, v, point)) return;
    const x = (point.x - f.x) * v.width;
    const z = (point.depth - f.depth) * v.depth;
    const radius = Math.hypot(x, z);
    const off = Math.atan2(radius, Math.abs(point.y - f.y) * v.height) * degrees;
    if (off > tiltLimit(f)) return;
    const limit = panLimit(f);
    let side = z > 0 ? -1 : 1;
    let offset = 0;
    if (f.depth >= front && f.depth <= rear) {
      let prepared = recent.get(f);
      if (!prepared) {
        prepared = new Map();
        recent.set(f, prepared);
      }
      let entry = prepared.get(version);
      if (
        !entry ||
        entry.x !== f.x ||
        entry.depth !== f.depth ||
        entry.width !== v.width ||
        entry.length !== v.depth ||
        entry.limit !== limit ||
        entry.pan !== f.pan
      ) {
        let crossings = cuts.get(f.depth);
        if (!crossings) {
          crossings = [];
          // Keep drag edits and arbitrarily staggered rigs bounded.
          if (cuts.size < 256) cuts.set(f.depth, crossings);
        }
        entry = {
          x: f.x,
          depth: f.depth,
          width: v.width,
          length: v.depth,
          pan: f.pan,
          limit,
          turns: solveTurns(f, v, path.keys, crossings),
        };
        if (!prepared.has(version) && prepared.size >= 8) prepared.delete(prepared.keys().next().value!);
        prepared.set(version, entry);
      }
      const { segments, shift } = entry.turns;
      const seg = segments[index];
      if (radius < epsilon) {
        const pan = seg.vertical + shift;
        return Math.abs(pan) <= limit ? { pan, tilt: 0 } : undefined;
      }
      if (!z) side = seg.side;
      const crossed = z
        ? side !== seg.side
        : path.keys[index].depth === f.depth && x * (path.keys[index].x - f.x) < 0;
      offset = (crossed ? seg.final : seg.initial) + shift;
    }
    const pan = bearing(x, z, side) + offset;
    if (Math.abs(pan) > limit) return;
    return { pan, tilt: off * side * (offset % 360 ? -1 : 1) };
  };
}

export function focusPathAim(f: Fixture, v: Venue, path: FocusPath, time: number): Aim | undefined {
  return focusPathFrame(path, time)(f, v);
}
