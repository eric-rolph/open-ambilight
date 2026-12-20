import { bowlVolumes, type BowlVolume } from './audienceGeometry';
import { fxSourcePosition, laserControls, laserPatterns, type EffectClip } from './fx';
import type { Show } from './model';
import { projectionFor } from './projection';
import { bowlPoint } from './redBowl';

type Origin = { x: number; height: number; distance: number };
type Row = { row: number; rise: number; distance: number; projectors: number[]; crew: number[] };
type Envelope = Omit<BowlVolume, 'row' | 'kind'> & {
  sx: number;
  sy: number;
  spread: number;
};

const tau = Math.PI * 2;
// Angular and positional rounding guard for the float32 preview, not a physical margin.
const eps = 0.0001;

// FxPlan uses sourceSeed(f, 0) as a shared offset for the whole bank.
function bankPhase(seed: number) {
  let n = Math.imul(0x45d9f3b, seed ^ 0x9e3779b9);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (((n ^ (n >>> 16)) & 65535) / 65536) * tau;
}

// Midpoint ± guaranteed bound on the function over the entire interval.
// Use the endpoints and every enclosed extremum, including a partial wave.
function sinRange(lo: number, hi: number) {
  let a = Math.min(Math.sin(lo), Math.sin(hi)),
    b = Math.max(Math.sin(lo), Math.sin(hi));
  if (Math.ceil((lo - tau / 4) / tau) * tau + tau / 4 <= hi) b = 1;
  if (Math.ceil((lo + tau / 4) / tau) * tau - tau / 4 <= hi) a = -1;
  return { mid: (a + b) / 2, rad: (b - a) / 2, abs: Math.max(Math.abs(a), Math.abs(b)) };
}

// gpu/fxDetail.vert, traceShape and laser. Bound all continuous phases in
// each interval. The time easing drift is monotone (derivative >= .24).
// Drawing an envelope over complete cycles may report off-cue positions.
function sector(f: EffectClip, row: number, sourceY: number, start: number, end: number): Envelope {
  const pat = f.pattern,
    offset = bankPhase(f.seed),
    hand = row > 0 ? -1 : 1;
  const a = start - 0.19 * Math.sin(4 * start),
    b = end - 0.19 * Math.sin(4 * end);
  const drift = sinRange(a + offset, b + offset);
  const wave = sinRange(a, b),
    counter = sinRange(2 * a + tau / 4, 2 * b + tau / 4);
  const pose = 0.5 + 0.5 * (counter.mid + counter.rad);
  const wobble = sinRange(2 * start + offset, 2 * end + offset);
  let y =
    0.016 - 0.52 * (sourceY - 0.34) + 0.096 * drift.mid + 0.8 * ((f.incline ?? laserControls.incline) - 0.5);
  let dy = 0.096 * drift.rad;
  let s = -row * (0.6 - 0.21 * counter.mid) + hand * 0.06 * drift.mid;
  let ds = Math.abs(row) * 0.21 * counter.rad + 0.06 * drift.rad;
  let roll = Math.abs(0.29 + 0.42 * wave.mid + 0.09 * wobble.mid) + 0.42 * wave.rad + 0.09 * wobble.rad;
  let width = (0.042 + 0.74 * (f.opening ?? laserControls.opening)) * (0.64 + 0.36 * pose);
  let xMax = 1,
    yMax = 0;
  if (Math.abs(row) < 0.001) {
    roll = 0.14 * wobble.abs;
    s = 0.08 * drift.mid;
    ds = 0.08 * drift.rad;
  }
  const ring = pat === 'cone' || pat === 'tunnel' || pat === 'burst';
  if (pat === 'fan') {
    xMax = 1.11;
    if (f.count >= 3) {
      y += 0.19 * (1 - Math.abs(row)) * counter.mid;
      dy += 0.19 * (1 - Math.abs(row)) * counter.rad;
      width *= 0.85 + 0.15 * Math.abs(row);
      // Fan inversion in the shader cannot increase absolute roll.
    }
  } else if (ring) {
    s = -row * (0.76 + 0.13 * wave.mid) + hand * 0.045 * drift.mid;
    ds = Math.abs(row) * 0.13 * wave.rad + 0.045 * drift.rad;
    width *= pat === 'tunnel' ? 0.87 : 0.96;
    // Upper radius of each ring. Elliptical aspect never exceeds one.
    xMax = pat === 'tunnel' ? 0.923 : pat === 'burst' ? 0.97 : 0.82;
  } else if (pat === 'sheet' || pat === 'liquid') {
    roll = 0.67 * Math.abs(row) + 0.065 * drift.abs;
    y += 0.06;
    s -= row * 0.15;
    width *= 1.24;
    if (pat === 'liquid') {
      xMax = 1.105;
      yMax = 0.42;
    }
  } else if (pat === 'wave') {
    roll = 0.19 * Math.abs(row) + 0.15 * sinRange(2 * start, 2 * end).abs;
    width *= 1.13;
    yMax = 0.27 + 0.12 * pose;
  } else if (pat === 'braid') {
    yMax = 0.36 + 0.24 + 0.44;
  } else if (pat === 'curtain') {
    xMax = 0.06;
    yMax = 1;
  } else if (pat === 'matrix') {
    xMax = 0.86;
    // traceShape includes u=1, where floor(u * 16) reaches row index 4.
    yMax = 0.86 * (4 / 1.5 - 1);
  } else if (pat === 'vortex') {
    // Both arms are contained in a disk, independently of their phase.
    xMax = 0.25 + 0.62;
  } else if (pat === 'prismFan') {
    yMax = 0.36 + 0.14 + 0.05;
  }
  // Fold and trade are driven by a separate musical clock. Their aperture
  // multipliers lie in [0,1], including during timecode jumps.
  if (f.phrasing === 'fold' && f.speed) roll += 0.15;
  if (f.phrasing === 'trade') {
    const fixed = 0.5 - 0.5 * Math.cos(Math.abs(row) * Math.PI);
    s += hand * 0.17 * (f.speed ? 0.5 : fixed);
    if (f.speed) ds += 0.085;
    else width *= 1 - 0.48 * fixed;
  }

  // Multiply the shader direction by |(s,y,-1)|, a positive factor.
  // The scan lies in the perpendicular plane. Projecting its bounding disk
  // onto X, height and D yields the three square roots below. Roll limits
  // the vertical extent of flat motifs. Ribbon normalization and finite
  // visual reach cannot remove directions from the continued sweep.
  const radius = width * Math.hypot(xMax, yMax);
  const v = ring || pat === 'vortex'
    ? radius
    : Math.min(radius, width * (xMax * Math.sin(Math.min(roll, Math.PI / 2)) + yMax));
  const S = Math.abs(s) + ds,
    Y = Math.abs(y) + dy;
  const X = ds + radius * Math.hypot(1, Y) + eps;
  const H = dy + v * Math.hypot(1, S) + eps;
  const D = radius * Math.hypot(S, Y) + eps;
  // Retain a second bound on angular distance to the midpoint axis.
  // Any possible axis is inside a ball of radius hypot(ds,dy).
  const length = Math.hypot(1, s, y);
  const halfAngle = Math.atan(radius) + Math.asin(Math.hypot(ds, dy) / length) + eps;
  return {
    x0: s - X,
    x1: s + X,
    h0: -y - H,
    h1: -y + H,
    d0: 1 - D,
    d1: 1 + D,
    sx: s / length,
    sy: -y / length,
    spread: Math.cos(halfAngle),
  };
}

function overlaps(source: Origin, ray: Envelope, box: BowlVolume) {
  // Solve all three slabs for one common ray parameter t >= 0, including
  // envelopes crossing the source plane. No assumed physical termination.
  let lo = 0,
    hi = Infinity;
  function limit(value: number, velocity: number) {
    if (velocity > 0) lo = Math.max(lo, value / velocity);
    else if (velocity < 0) hi = Math.min(hi, value / velocity);
    else if (value > 0) return false;
    return lo <= hi;
  }
  const within =
    limit(box.d0 - source.distance - eps, ray.d1) &&
    limit(source.distance - box.d1 - eps, -ray.d0) &&
    limit(box.h0 - source.height - eps, ray.h1) &&
    limit(source.height - box.h1 - eps, -ray.h0) &&
    limit(box.x0 - source.x - eps, ray.x1) &&
    limit(source.x - box.x1 - eps, -ray.x0);
  if (!within || ray.spread <= 0) return within;
  // A tangent plane to the cone excludes off-axis boxes even when each
  // independent slab overlaps. Use the box-center unit vector as a lower
  // bound on length, then maximize the resulting linear form on the box.
  const x = (box.x0 + box.x1) / 2 - source.x,
    h = (box.h0 + box.h1) / 2 - source.height;
  const d = (box.d0 + box.d1) / 2 - source.distance,
    r = Math.hypot(x, h, d);
  if (r <= eps) return true;
  const qx = ray.sx - (ray.spread * x) / r,
    qh = ray.sy - (ray.spread * h) / r;
  const qd = Math.sqrt(Math.max(0, 1 - ray.sx ** 2 - ray.sy ** 2)) - (ray.spread * d) / r;
  return (
    qx * x +
      qh * h +
      qd * d +
      eps +
      (Math.abs(qx) * (box.x1 - box.x0) +
        Math.abs(qh) * (box.h1 - box.h0) +
        Math.abs(qd) * (box.d1 - box.d0)) *
        0.5 >=
    0
  );
}

export function patternReview(show: Show, clip: EffectClip, height: number, extras?: BowlVolume[]) {
  const venue = show.venue;
  const rows: Row[] = [];
  const mounts = Array.from({ length: clip.count }, (_, i) => fxSourcePosition(clip, i));
  const sources = mounts.map(({ x, y, depth }) => ({
    x: (x - 0.5) * venue.width,
    height: (1 - y) * venue.height,
    distance: -depth * venue.depth,
  }));
  // FxPlan sends incline but no yaw or pitch to the procedural shader. Keep
  // the visible preview's possible overlaps without resolving an unseen aim.
  const unsupportedAim = (clip.yaw ?? 0) !== 0 || (clip.pitch ?? 0) !== 0;
  const aimNote = unsupportedAim ? ' Unresolved orientation. The preview ignores yaw and pitch.' : '';
  const unresolved: number[] = [];
  const slopes: ({ low: number; high: number } | undefined)[] = sources.map(() => undefined);
  if (
    (!extras && venue.backdrop !== 'rock') ||
    clip.kind !== 'laser' ||
    !laserPatterns.includes(clip.pattern) ||
    projectionFor(show.projection, clip) ||
    ![venue.width, venue.height, venue.depth].every((v) => Number.isFinite(v) && v >= 1 && v <= 1000)
  )
    return {
      rows,
      sources,
      slopes,
      unresolved: sources.map((_, i) => i),
      method: 'No procedural sweep for this geometry.' + aimNote,
    };
  const boxes = extras ?? bowlVolumes(height);
  if (extras) {
    for (const b of boxes)
      rows[b.row - 1] = { row: b.row, distance: (b.d0 + b.d1) / 2, rise: b.h0, projectors: [], crew: [] };
  } else {
    for (let row = 1; row <= 70; row++) {
      const mid = bowlPoint(row, 0.5);
      rows.push({ row, distance: -mid.z, rise: mid.rise, projectors: [], crew: [] });
    }
  }
  const step = clip.speed ? tau / 32 : 0;
  sources.forEach((source, i) => {
    const row = sources.length > 1 ? (2 * i) / (sources.length - 1) - 1 : 0;
    const ranges = Array.from({ length: step ? 32 : 1 }, (_, j) =>
      sector(clip, row, mounts[i].y, j * step, (j + 1) * step),
    );
    if (unsupportedAim || ranges.some((r) => r.d0 <= eps)) unresolved.push(i);
    else
      slopes[i] = {
        low: Math.min(...ranges.map((r) => r.h0 / (r.h0 < 0 ? r.d0 : r.d1))),
        high: Math.max(...ranges.map((r) => r.h1 / (r.h1 > 0 ? r.d0 : r.d1))),
      };
    for (const b of boxes) {
      const r = rows[b.row - 1],
        hits = b.kind === 'crew' ? r.crew : r.projectors;
      if (hits.at(-1) !== i && ranges.some((ray) => overlaps(source, ray, b))) hits.push(i);
    }
  });
  return {
    rows,
    sources,
    slopes,
    unresolved,
    method:
      'Procedural sweep · Full motion envelope beyond visual reach. May over-report. No physical termination assumed.' + aimNote,
  };
}
