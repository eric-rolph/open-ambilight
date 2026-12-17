import type { Show } from './model';
import { origin, triangles, type Point3 } from './scenic';

export type ScenicHit = { id: string; name: string; distance: number; point: Point3 };
const endpoint = 1e-5; // metres, at either end of the open segment
const roundoff = 1e-10;

type Piece = { id: string; name: string; order: number };
type Face = {
  piece: Piece;
  a: Point3;
  ab: Point3;
  ac: Point3;
  normal: Point3;
  parallel: number;
  low: Point3;
  high: Point3;
  center: Point3;
};
type Node = {
  low: Point3;
  high: Point3;
  first: number;
  end: number;
  left?: Node;
  right?: Node;
};

const finite = (v: Point3) =>
  v?.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
const delta = (a: Point3, b: Point3): Point3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function addFace(faces: Face[], piece: Piece, a: Point3, b: Point3, c: Point3) {
  if (!finite(a) || !finite(b) || !finite(c)) return;
  const ab = delta(a, b),
    ac = delta(a, c);
  const normal: Point3 = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const area = dot(normal, normal);
  // Reject repeated and collinear vertices using a relative angular limit.
  // A tiny but well-formed imported triangle must still be hittable.
  if (!(area > 1e-28 * dot(ab, ab) * dot(ac, ac))) return;
  const low: Point3 = [0, 0, 0],
    high: Point3 = [0, 0, 0],
    center: Point3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    low[i] = Math.min(a[i], b[i], c[i]);
    high[i] = Math.max(a[i], b[i], c[i]);
    center[i] = (low[i] + high[i]) / 2;
  }
  faces.push({ piece, a, ab, ac, normal, parallel: 1e-14 * Math.sqrt(area), low, high, center });
}

// Partition private face references around the widest spread of face centres.
// Coincident or very skewed distributions fall back to a balanced split.
function build(faces: Face[], first: number, end: number): Node {
  const low: Point3 = [Infinity, Infinity, Infinity],
    high: Point3 = [-Infinity, -Infinity, -Infinity];
  let axis = 0,
    longest = -1,
    pivot = 0;
  for (let k = 0; k < 3; k++) {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = first; i < end; i++) {
      const f = faces[i];
      low[k] = Math.min(low[k], f.low[k]);
      high[k] = Math.max(high[k], f.high[k]);
      lo = Math.min(lo, f.center[k]);
      hi = Math.max(hi, f.center[k]);
    }
    low[k] -= roundoff;
    high[k] += roundoff;
    if (hi - lo > longest) {
      axis = k;
      longest = hi - lo;
      pivot = (hi + lo) / 2;
    }
  }
  const node: Node = { low, high, first, end };
  const n = end - first;
  if (n <= 6) return node;
  let middle = first;
  for (let i = first; i < end; i++) {
    if (faces[i].center[axis] >= pivot) continue;
    const f = faces[i];
    faces[i] = faces[middle];
    faces[middle++] = f;
  }
  if (Math.min(middle - first, end - middle) < n / 8) middle = (first + end) >>> 1;
  node.left = build(faces, first, middle);
  node.right = build(faces, middle, end);
  return node;
}

/** Entry distance along a unit ray, or infinity for an empty interval.
 * Handle parallel axes explicitly, including rays exactly on a face. */
function entry(node: Node, start: Point3, inverse: Point3, limit: number) {
  let near = endpoint,
    far = limit;
  for (let i = 0; i < 3; i++) {
    const origin = start[i],
      d = inverse[i],
      lo = node.low[i],
      hi = node.high[i];
    if (!d || !Number.isFinite(d)) {
      if (origin < lo || origin > hi) return Infinity;
      continue;
    }
    near = Math.max(near, ((d > 0 ? lo : hi) - origin) * d);
    far = Math.min(far, ((d > 0 ? hi : lo) - origin) * d);
    if (near > far) return Infinity;
  }
  return near;
}

// Double-sided ray/plane crossing and signed barycentrics. Closed triangle
// edges avoid cracks at shared diagonals. Coplanar rays have no unique crossing.
function intersect(face: Face, start: Point3, d: Point3, limit: number) {
  const { a, ab, ac, normal } = face;
  const denom = dot(normal, d);
  if (Math.abs(denom) <= face.parallel) return Infinity;
  const x = start[0] - a[0],
    y = start[1] - a[1],
    z = start[2] - a[2];
  const t = -(normal[0] * x + normal[1] * y + normal[2] * z) / denom;
  if (!(t > endpoint && t <= limit)) return Infinity;
  const i = y * d[2] - z * d[1],
    j = z * d[0] - x * d[2],
    k = x * d[1] - y * d[0];
  const u = -(i * ac[0] + j * ac[1] + k * ac[2]) / denom;
  if (u < -roundoff || u > 1 + roundoff) return Infinity;
  const v = (i * ab[0] + j * ab[1] + k * ab[2]) / denom;
  return v >= -roundoff && u + v <= 1 + roundoff ? t : Infinity;
}

/** A snapshot of authored scenery in scenic.ts metres [x, elevation, depth].
 * Rebuild after editing the set, venue or linked fixture positions. No stock
 * deck, crowd or decorative geometry is added to this index. Missing lists
 * the names of unresolved or entirely degenerate pieces, in author order. */
export function scenicIndex(show: Pick<Show, 'venue' | 'fixtures' | 'set'>) {
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  const faces: Face[] = [];
  const missing: string[] = [];
  let pieces = 0;
  for (const p of show.set ?? []) {
    const center = origin(p, show.venue, fixtures);
    if (!center) {
      missing.push(p.name);
      continue;
    }
    const first = faces.length;
    const piece = { id: p.id, name: p.name, order: pieces };
    triangles(p, center, (a, b, c) => addFace(faces, piece, a, b, c));
    if (faces.length > first) pieces++;
    else missing.push(p.name);
  }
  const root = faces.length ? build(faces, 0, faces.length) : undefined;
  // Synchronous calls reuse scratch storage, never the returned hit point.
  const d: Point3 = [0, 0, 0],
    inverse: Point3 = [0, 0, 0],
    stack: Node[] = [],
    distances: number[] = [];
  function cast(start: Point3, end: Point3): ScenicHit | undefined {
    if (!root || !finite(start) || !finite(end)) return;
    const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    if (!Number.isFinite(length) || length <= 2 * endpoint) return;
    for (let i = 0; i < 3; i++) {
      d[i] = (end[i] - start[i]) / length;
      inverse[i] = d[i] === 0 ? 0 : 1 / d[i];
    }
    const stop = length - endpoint;
    let best = stop,
      winner: Piece | undefined;
    let top = 0;
    stack[0] = root;
    distances[0] = entry(root, start, inverse, stop);
    while (top >= 0) {
      const node = stack[top],
        near = distances[top--];
      const limit = Math.min(stop, best + roundoff);
      if (near > limit) continue;
      if (node.left && node.right) {
        const a = entry(node.left, start, inverse, limit),
          b = entry(node.right, start, inverse, limit);
        // Push the farther child first. A closer hit can prune it on pop.
        if (Math.max(a, b) <= limit) {
          stack[++top] = a <= b ? node.right : node.left;
          distances[top] = Math.max(a, b);
        }
        if (Math.min(a, b) <= limit) {
          stack[++top] = a <= b ? node.left : node.right;
          distances[top] = Math.min(a, b);
        }
        continue;
      }
      for (let i = node.first; i < node.end; i++) {
        const face = faces[i];
        const t = intersect(face, start, d, limit);
        if (t >= stop) continue;
        if (
          !winner ||
          t < best - roundoff ||
          (Math.abs(t - best) <= roundoff && face.piece.order < winner.order)
        ) {
          best = t;
          winner = face.piece;
        }
      }
    }
    if (winner)
      return {
        id: winner.id,
        name: winner.name,
        distance: best,
        point: [start[0] + best * d[0], start[1] + best * d[1], start[2] + best * d[2]],
      };
  }
  return { cast, pieces, triangles: faces.length, missing };
}
