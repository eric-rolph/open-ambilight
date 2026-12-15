import type { Show } from './model';
import { type ProjectionDesign, validateProjection } from './projection';
import { bowlPoint, bowlSegments } from './redBowl';

/** Coordinates for a virtual sightline study, in metres. x is relative to the
 * stage centre, h above the deck, d uphill from the apron. */
export type BowlVolume = {
  row: number;
  kind: 'audience' | 'crew';
  x0: number;
  x1: number;
  h0: number;
  h1: number;
  d0: number;
  d1: number;
};

type Origin = { x: number; height: number; distance: number };
type Target = Pick<BowlVolume, 'x0' | 'x1' | 'h0' | 'h1'>;
type ReviewRow = {
  row: number;
  distance: number;
  rise: number;
  projectors: number[];
  crew: number[];
};

// Match the tread, aisle width and chord subdivisions in gpu/scenery.ts.
// These are graphical estimates. Occupancy extends from each tread by the
// requested height, regardless of the displayed crowd. The front pit, areas
// beyond the side stairs and upper concourse are outside this model.
const treadFront = 0.67,
  treadBack = 0.74,
  aisleWidth = 5.4;
const rowCount = 70;
function footprints() {
  const volumes: BowlVolume[] = [];
  for (let row = 1; row <= rowCount; row++) {
    const segments = bowlSegments(row);
    const here = bowlPoint(row, 0.5);
    function strip(a: number, b: number, kind: BowlVolume['kind']) {
      const left = bowlPoint(row, a),
        right = bowlPoint(row, b);
      // Across each arc x is increasing, and the point furthest uphill is
      // the centre or the nearer endpoint to it. Include both arc and chord.
      const far = bowlPoint(row, Math.max(a, Math.min(0.5, b)));
      volumes.push({
        row,
        kind,
        x0: left.x,
        x1: right.x,
        d0: Math.min(-left.z, -right.z) - treadFront,
        d1: -far.z + treadBack,
        h0: here.rise,
        h1: here.rise,
      });
    }
    for (const [a, b] of segments) {
      const n = Math.ceil((b - a) * 18);
      for (let j = 0; j < n; j++) strip(a + ((b - a) * j) / n, a + ((b - a) * (j + 1)) / n, 'audience');
    }
    if (segments.length === 2) strip(segments[0][1], segments[1][0], 'crew');
    if (row === rowCount) continue;
    // The stairs follow both the changing width and the rise between rows.
    for (const side of [0, 1]) {
      const p = bowlPoint(row, side),
        q = bowlPoint(row + 1, side);
      volumes.push({
        row,
        kind: 'audience',
        x0: Math.min(p.x, q.x) - (side ? 0.08 : aisleWidth),
        x1: Math.max(p.x, q.x) + (side ? aisleWidth : 0.08),
        d0: Math.min(-p.z, -q.z) - treadFront,
        d1: Math.max(-p.z, -q.z) + treadBack,
        h0: p.rise,
        h1: q.rise,
      });
    }
  }
  return volumes;
}
const base = footprints();

export function bowlVolumes(height: number): BowlVolume[] {
  if (!Number.isFinite(height) || height <= 0) throw Error('Enter a positive occupied height in metres.');
  return base.map((b) => ({ ...b, h1: b.h1 + height }));
}

// For every ray through the swept rectangle, x and h are linear functions of
// the same nonnegative parameter. Intersect the four inequalities with the
// box's uphill interval. Do not clamp at 1. An artwork plane is not a stop.
function intersects(p: Origin, run: number, t: Target, b: BowlVolume, eps: number) {
  let lo = 0,
    hi = Infinity;
  // a + slope * parameter >= 0. Expand both endpoints for round-off.
  function limit(a: number, slope: number) {
    a += eps;
    slope += eps;
    if (slope > 0) lo = Math.max(lo, -a / slope);
    else if (slope < 0) hi = Math.min(hi, -a / slope);
    else return a >= 0;
    return hi >= lo;
  }
  return (
    limit(p.distance - b.d0, run) &&
    limit(b.d1 - p.distance, -run) &&
    limit(p.height - b.h0, t.h1 - p.height) &&
    limit(b.h1 - p.height, p.height - t.h0) &&
    limit(p.x - b.x0, t.x1 - p.x) &&
    limit(b.x1 - p.x, p.x - t.x0)
  );
}

/** Full vector-path envelope. All phases, including interpolated path legs,
 * are enclosed even for brief clips. Rectangular bounds can over-report.
 * No physical beam width, scatter, reflections, masks, exposure or survey.
 * Only virtual designs routed through projectionFor use this geometry. */
export function bowlReview(show: Show, design: ProjectionDesign, height: number, extras?: BowlVolume[]) {
  validateProjection(design);
  const v = show.venue;
  if (![v.width, v.height, v.depth].every((m) => Number.isFinite(m) && m >= 1 && m <= 1000))
    throw Error('Check the venue dimensions before reviewing the audience.');
  const sources: Origin[] = design.projectors.map((p) => ({
    x: (p.x - 0.5) * v.width,
    height: (1 - p.y) * v.height,
    distance: -p.z * v.depth,
  }));
  const rows: ReviewRow[] = [],
    unresolved: number[] = [];
  const slopes: ({ low: number; high: number } | undefined)[] = sources.map(() => undefined);
  if (v.backdrop !== 'rock' && !extras)
    return { rows, unresolved: sources.map((_, i) => i), sources, slopes };
  const boxes = extras ?? bowlVolumes(height);
  if (extras)
    for (const b of boxes) {
      rows[b.row - 1] = { row: b.row, distance: (b.d0 + b.d1) / 2, rise: b.h0, projectors: [], crew: [] };
    }
  else
    for (let row = 1; row <= rowCount; row++) {
      const middle = bowlPoint(row, 0.5);
      rows.push({ row, distance: -middle.z, rise: middle.rise, projectors: [], crew: [] });
    }

  // gpu/fx.ts uses y downward and z upstage. The easing in projectionCenter
  // is monotone on each leg, including the return from the last to the first.
  const dx = design.art.map((p) => (2 * p.x - 1) * design.radius * v.width);
  const dh = design.art.map((p) => (1 - 2 * p.y) * design.radius * v.height);
  const targets = design.path.map((a, i) => {
    const b = design.path[(i + 1) % design.path.length];
    return {
      x0: (Math.min(a.x, b.x) - 0.5) * v.width + Math.min(...dx),
      x1: (Math.max(a.x, b.x) - 0.5) * v.width + Math.max(...dx),
      h0: (1 - Math.max(a.y, b.y)) * v.height + Math.min(...dh),
      h1: (1 - Math.min(a.y, b.y)) * v.height + Math.max(...dh),
    };
  });
  // Numerical tolerance for the float32 renderer only, not a safety margin.
  const eps = 1e-6 * Math.max(v.width, v.height, v.depth, 1);
  const low = Math.min(...targets.map((t) => t.h0)),
    high = Math.max(...targets.map((t) => t.h1));
  sources.forEach((source, index) => {
    const run = -design.depth * v.depth - source.distance;
    if (!(run > eps)) {
      // No well-defined forward continuation through the audience planes.
      unresolved.push(index);
      if (!extras) return;
    } else {
      // Side elevation alone cannot classify a row.
      slopes[index] = { low: (low - source.height) / run, high: (high - source.height) / run };
    }
    for (const box of boxes) {
      const row = rows[box.row - 1];
      const hits = box.kind === 'crew' ? row.crew : row.projectors;
      if (hits[hits.length - 1] === index) continue;
      for (const target of targets) {
        if (!intersects(source, run, target, box, eps)) continue;
        hits.push(index);
        break;
      }
    }
  });
  return { rows, unresolved, sources, slopes };
}
