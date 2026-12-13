export type XY = { x: number; y: number };
export type Detection = XY & { confidence: number };
export type Track = Detection & { id: number; status: 'active' | 'held' | 'lost'; gain: number };
export const followLimits = { acquire: 0.5, retain: 0.3, hold: 0.35, fade: 0.65, capacity: 64 } as const;
const finite = (p: XY) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const inside = (p: XY) => finite(p) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const bound = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

type Matrix = [number, number, number, number, number, number, number, number, number];

// The inverse is homogeneous too. Its common determinant scale cancels
// in the final division, so there is no need to normalize the last element.
function inverse([a, b, c, d, e, f, g, h, i]: Matrix): Matrix {
  return [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
}
function project(m: Matrix, p: XY): XY {
  if (!finite(p)) throw Error('Use a finite camera or stage position.');
  const { x, y } = p;
  const scale = m[6] * x + m[7] * y + m[8];
  const invalid = () => Error('This point is on the projection horizon.');
  if (
    Math.abs(scale) <
      1e-12 * Math.max(Math.abs(m[6] * x), Math.abs(m[7] * y), Math.abs(m[8]), Number.MIN_VALUE) ||
    !scale
  )
    throw invalid();
  const coord = (n: number) => {
    const v = n / scale;
    if (!Number.isFinite(v)) throw invalid();
    // Keep edge detections inside despite sub-pixel roundoff. Never clamp
    // a real offstage observation to the lip of the stage.
    return Math.abs(v) < 1e-12 ? 0 : Math.abs(v - 1) < 1e-12 ? 1 : v;
  };
  return { x: coord(m[0] * x + m[1] * y + m[2]), y: coord(m[3] * x + m[4] * y + m[5]) };
}

/** Camera coordinates are normalized to the source image. Supply upstage
 * left/right, then downstage right/left. Either camera winding is valid. */
export function calibrate(points: XY[]) {
  if (!Array.isArray(points) || points.length !== 4 || !points.every(inside))
    throw Error('Select four floor corners inside the camera image.');
  const [a, b, c, d] = points;
  const span = Math.max(dist(a, c), dist(b, d));
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const p = points[i],
      q = points[(i + 1) % 4],
      r = points[(i + 2) % 4];
    const turn = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
    if (Math.abs(turn) < Math.max(1e-8, span * span * 1e-4) || (sign && Math.sign(turn) !== sign))
      throw Error('Mark four distinct corners in order around the floor without crossing edges.');
    sign = Math.sign(turn);
  }
  // Solve the square-to-quadrilateral homography with image depth down.
  const bx = b.x - c.x,
    by = b.y - c.y,
    dx = d.x - c.x,
    dy = d.y - c.y;
  const offsetX = a.x - b.x + c.x - d.x,
    offsetY = a.y - b.y + c.y - d.y;
  const det = bx * dy - dx * by;
  const g = (offsetX * dy - dx * offsetY) / det,
    h = (bx * offsetY - offsetX * by) / det;
  const weights = [1, 1 + g, 1 + h, 1 + g + h];
  if (Math.min(...weights) < 1e-4 * Math.max(...weights))
    throw Error('The corner perspective is too steep to calibrate reliably.');
  const image: Matrix = [
    b.x * (1 + g) - a.x,
    d.x * (1 + h) - a.x,
    a.x,
    b.y * (1 + g) - a.y,
    d.y * (1 + h) - a.y,
    a.y,
    g,
    h,
    1,
  ];
  const stage = inverse(image);
  return {
    toImage: (p: XY) => project(image, { x: p.x, y: 1 - p.y }),
    toStage: (p: XY) => {
      const { x, y } = project(stage, p);
      return { x, y: 1 - y };
    },
  };
}

type State = {
  id: number;
  last: Detection;
  time: number;
  filtered: XY;
  velocity: XY;
  moving: boolean;
};
const timeout = followLimits.hold + followLimits.fade;
const miss = 1;
const forbidden = 1e6;

// Rectangular shortest augmenting paths (Hungarian assignment). Each row
// can instead use a dummy column at unit cost to leave its target on hold.
function match(cost: number[][], exclude = -1, excludedColumn = -1) {
  const n = cost.length,
    k = cost[0]?.length ?? 0,
    columns = k + n;
  const u = new Float64Array(n + 1),
    v = new Float64Array(columns + 1);
  const owners = new Int32Array(columns + 1),
    path = new Int32Array(columns + 1);
  const minima = new Float64Array(columns + 1),
    seen = new Uint8Array(columns + 1);
  for (let i = 1; i <= n; i++) {
    owners[0] = i;
    minima.fill(Infinity);
    seen.fill(0);
    let j = 0;
    do {
      seen[j] = 1;
      const row = owners[j];
      let best = Infinity,
        next = 0;
      for (let c = 1; c <= columns; c++)
        if (!seen[c]) {
          const value =
            c > k ? miss : row - 1 === exclude && c - 1 === excludedColumn ? forbidden : cost[row - 1][c - 1];
          const delta = value - u[row] - v[c];
          if (delta < minima[c]) {
            minima[c] = delta;
            path[c] = j;
          }
          if (minima[c] < best) {
            best = minima[c];
            next = c;
          }
        }
      for (let c = 0; c <= columns; c++) {
        if (seen[c]) {
          u[owners[c]] += best;
          v[c] -= best;
        } else minima[c] -= best;
      }
      j = next;
    } while (owners[j]);
    do {
      const from = path[j];
      owners[j] = owners[from];
      j = from;
    } while (j);
  }
  const assigned = new Int32Array(n).fill(-1);
  for (let c = 1; c <= k; c++) if (owners[c]) assigned[owners[c] - 1] = c - 1;
  return { assigned, cost: -v[0] };
}

function costs(s: State, t: number, points: Detection[]) {
  const dt = t - s.time;
  const lookAhead = Math.min(0.55, dt);
  const prediction = { x: s.last.x + lookAhead * s.velocity.x, y: s.last.y + lookAhead * s.velocity.y };
  // Bound unexpected jumps. Long occlusions must not grow a wider search
  // radius that could transfer an existing lock to another performer.
  const gate = s.moving ? Math.min(0.24, 0.05 + 0.95 * dt) : Math.min(0.3, 0.06 + 1.6 * dt);
  return points.map((p) => {
    const distance = dist(prediction, p);
    return distance > gate ? forbidden : distance / gate + 0.08 * (1 - p.confidence);
  });
}

function observe(s: State, p: Detection, t: number) {
  const dt = t - s.time;
  const alpha = bound(1 - Math.exp(-dt / (0.045 + 0.1 * (1 - p.confidence))), 0.15, 0.96);
  const smooth = (axis: 'x' | 'y') => {
    const from = s.filtered[axis],
      to = p[axis];
    const predicted = from + s.velocity[axis] * Math.min(dt, 0.15);
    return bound(predicted + alpha * (to - predicted), Math.min(from, to), Math.max(from, to));
  };
  s.filtered = { x: smooth('x'), y: smooth('y') };
  if (dt > 1e-4) {
    const fraction = s.moving ? 1 - Math.exp(-dt / 0.09) : 0.9;
    const scale = 1 / Math.max(dt, dist(p, s.last) / 2);
    const speed = (axis: 'x' | 'y') =>
      s.velocity[axis] * (1 - fraction) + fraction * (p[axis] - s.last[axis]) * scale;
    s.velocity = { x: speed('x'), y: speed('y') };
    s.moving = true;
  }
  s.last = p;
  s.time = t;
}

// Compare complete alternative assignments, not just a nearest neighbour.
// If a merged detection could plausibly belong to either path, neither path
// learns from that frame. Reserve its points so they cannot spawn duplicates.
function associate(tracks: State[], points: Detection[], t: number) {
  const matrix = tracks.map((s) => costs(s, t, points));
  const best = match(matrix);
  const held = new Set<number>(),
    used = new Set<number>();
  best.assigned.forEach((j, i) => {
    if (j < 0) return;
    used.add(j);
    if (held.has(i)) return;
    const possible =
      matrix[i].some((c, k) => k !== j && c < miss) || matrix.some((r, k) => i !== k && r[j] < miss);
    if (!possible) return;
    const other = match(matrix, i, j);
    if (other.cost - best.cost > 0.12) return;
    other.assigned.forEach((k, r) => {
      if (k === best.assigned[r]) return;
      held.add(r);
      if (k >= 0) used.add(k);
    });
  });
  return { held, used, assigned: best.assigned };
}

/** Anonymous stage-space paths only. Supply an empty detection list on
 * missed frames. Use reset on a seek, camera change or new calibration. */
export class FollowTracker {
  private next = 1;
  private clock = 0;
  private states: State[] = [];
  reset() {
    this.clock = 0;
    this.states = [];
    // Do not let a stale selection alias a new track after a reset.
  }
  update(detections: Detection[], seconds: number): Track[] {
    if (!Number.isFinite(seconds) || seconds < this.clock)
      throw Error('Use increasing nonnegative show seconds or reset tracking after a seek.');
    const live: State[] = [],
      expired: State[] = [];
    for (const s of this.states) {
      if (seconds - s.time < timeout) live.push(s);
      else if (this.clock - s.time < timeout || seconds - s.time < timeout + 1) expired.push(s);
    }
    this.clock = seconds;
    const points: Detection[] = [];
    const ordered = detections
      .filter((p) => inside(p) && p.confidence >= followLimits.retain && p.confidence <= 1)
      .sort((a, b) => b.confidence - a.confidence || a.x - b.x || a.y - b.y);
    for (const { x, y, confidence } of ordered) {
      if (points.some((p) => dist(p, { x, y }) < 0.01)) continue;
      points.push({ x, y, confidence });
      if (points.length === followLimits.capacity) break;
    }
    const active = new Set<number>();
    if (live.length || points.length) {
      const { held, used, assigned } = associate(live, points, seconds);
      assigned.forEach((j, i) => {
        if (j < 0 || held.has(i)) return;
        observe(live[i], points[j], seconds);
        active.add(live[i].id);
      });
      for (let j = 0; j < points.length && live.length < followLimits.capacity; j++) {
        if (used.has(j) || points[j].confidence < followLimits.acquire) continue;
        const p = points[j],
          id = this.next++;
        live.push({
          id,
          time: seconds,
          last: p,
          filtered: { x: p.x, y: p.y },
          velocity: { x: 0, y: 0 },
          moving: false,
        });
        active.add(id);
      }
    }
    this.states = live.concat(expired).sort((a, b) => a.id - b.id);
    return this.states.map((s) => {
      const age = seconds - s.time;
      const fade = bound((age - followLimits.hold) / followLimits.fade);
      const gain = 1 - fade * fade * (3 - 2 * fade);
      const status = active.has(s.id) ? 'active' : age >= timeout ? 'lost' : 'held';
      return { ...s.filtered, id: s.id, status, gain, confidence: s.last.confidence * gain };
    });
  }
}
