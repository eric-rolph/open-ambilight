import { tangent, validateFocusPath, type FocusPath } from './focusPath';
import type { Venue } from './model';

// The derivative of each cubic is a quadratic Bézier in m/s. The largest
// control vector bounds its length. Subdivide tight turns until that bound
// agrees with the largest observed length within 0.001%. A grid of playback
// samples alone can miss a peak in a short segment.
function limit(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, depth = 0): number {
  const ends = Math.max(Math.hypot(ax, az), Math.hypot(cx, cz));
  const bound = Math.max(ends, Math.hypot(bx, bz));
  if (bound <= ends * 1.00001 || depth >= 12) return bound;
  const ux = (ax + bx) / 2,
    uz = (az + bz) / 2,
    vx = (bx + cx) / 2,
    vz = (bz + cz) / 2;
  const mx = (ux + vx) / 2,
    mz = (uz + vz) / 2;
  return Math.max(limit(ax, az, ux, uz, mx, mz, depth + 1), limit(mx, mz, vx, vz, cx, cz, depth + 1));
}

export function deckPeak(path: FocusPath, v: Venue) {
  const keys = path.keys;
  let peak = 0;
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i],
      b = keys[i + 1],
      dt = b.time - a.time;
    const x = ((b.x - a.x) * v.width) / dt,
      z = ((b.depth - a.depth) * v.depth) / dt;
    if (a.curve === 'hold') {
      if (x || z) return Infinity;
    } else if (a.curve === 'linear') peak = Math.max(peak, Math.hypot(x, z));
    else {
      const ax = tangent(keys[i - 1], a, b, 'x') * v.width,
        az = tangent(keys[i - 1], a, b, 'depth') * v.depth;
      const bx = tangent(a, b, keys[i + 2], 'x') * v.width,
        bz = tangent(a, b, keys[i + 2], 'depth') * v.depth;
      peak = Math.max(peak, limit(ax, az, 3 * x - ax - bx, 3 * z - az - bz, bx, bz));
    }
  }
  return peak;
}

export function fitPace(p: FocusPath, v: Venue, pace: number, mode: 'route' | 'time'): FocusPath {
  validateFocusPath(p);
  if (!Number.isFinite(pace) || pace <= 0) throw Error('Enter a positive speed in metres per second.');
  const peak = deckPeak(p, v);
  if (!Number.isFinite(peak))
    throw Error('Replace the cut with smooth or linear travel to fit a walking pace.');
  if (peak <= pace) return p;
  const scale = pace / peak;
  if (mode === 'time' && p.keys.at(-1)!.time / scale > 3600)
    throw Error('That pace needs more than an hour. Shorten the route first.');
  const mid = (a: 'x' | 'depth') => {
    const values = p.keys.map((k) => k[a]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  const x = mid('x'),
    z = mid('depth');
  const keys = p.keys.map((k) =>
    mode === 'time'
      ? { ...k, time: k.time / scale }
      : { ...k, x: x + (k.x - x) * scale, depth: z + (k.depth - z) * scale },
  );
  const next = { ...p, keys };
  validateFocusPath(next);
  return next;
}
