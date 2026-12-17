import { expect, it } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { fixture } from '../presets';
import { createPiece, origin, transform, triangles, type Point3, type SetPiece } from '../scenic';
import { scenicIndex } from '../scenicRay';

const venue = { width: 20, height: 10, depth: 12 };
const scene = (...set: SetPiece[]) => scenicIndex({ venue, set, fixtures: [] });

function sheet(): SetPiece {
  return {
    ...createPiece('mesh', venue),
    x: 0,
    y: 0,
    z: 0,
    width: 2,
    height: 2,
    mesh: { vertices: [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0], indices: [0, 1, 2] },
  };
}

it('keeps the nearest actual crossing in either direction and breaks ties in authored order', () => {
  const low = { ...createPiece('box', venue), id: 'low', y: 2, height: 1 };
  const first = { ...low, id: 'first', name: 'Top', y: 5 };
  const second = { ...first, id: 'second' };
  const ix = scene(low, first, second);
  expect(ix).toMatchObject({ pieces: 3, triangles: 36, missing: [] });
  const down = ix.cast([10, 8, 6], [10, 0, 6]);
  expect(down).toEqual({ id: 'first', name: 'Top', distance: 2.5, point: [10, 5.5, 6] });
  expect(ix.cast([10, 0, 6], [10, 8, 6])).toMatchObject({ id: 'low', distance: 1.5, point: [10, 1.5, 6] });
  expect(ix.cast([10, 2, 6], [10, 8, 6])).toMatchObject({ id: 'low', distance: 0.5 });
  expect(ix.cast([10, 5.5, 6], [10, 0, 6])).toMatchObject({ id: 'first', distance: 1, point: [10, 4.5, 6] });
  expect(down!.point).toEqual([10, 5.5, 6]);
  expect(scene(low, second, first).cast([10, 8, 6], [10, 0, 6])!.id).toBe('second');
});

it('keeps triangle edges, vertices and both windings, rejecting the empty half, parallel rays and degenerate faces', () => {
  const p = sheet();
  p.mesh!.indices.push(0, 0, 1);
  const ix = scene(p);
  expect(ix.triangles).toBe(1);
  for (const [x, y] of [
    [-1, -1],
    [-1, 1],
    [0, 0],
    [-0.1, -0.4],
  ]) {
    for (const z of [-2, 2]) {
      expect(ix.cast([x, y, z], [x, y, -z])).toMatchObject({ distance: 2, point: [x, y, 0] });
    }
  }
  expect(ix.cast([0.1, 0.1, 2], [0.1, 0.1, -2])).toBeUndefined();
  expect(ix.cast([-2, 0, 0], [2, 0, 0])).toBeUndefined();
  const collapsed = sheet();
  collapsed.mesh!.vertices = [-0.5, -0.5, 0, 0, 0, 0, 0.5, 0.5, 0];
  expect(scene(collapsed)).toMatchObject({ pieces: 0, triangles: 0, missing: [collapsed.name] });
  const small = scene({ ...p, width: 0.001, height: 0.001 });
  expect(small.cast([0, 0, 1], [0, 0, -1])!.distance).toBeCloseTo(1);
});

it('uses open segments with a metric endpoint tolerance and ignores invalid input', () => {
  const { cast } = scene(sheet());
  for (const x of [0, 5e-6, 1e-5]) {
    expect(cast([0, 0, -x], [0, 0, 100])).toBeUndefined();
    expect(cast([0, 0, -100], [0, 0, x])).toBeUndefined();
  }
  expect(cast([0, 0, -1.2e-5], [0, 0, 100])!.distance).toBeCloseTo(1.2e-5, 10);
  expect(cast([0, 0, -100], [0, 0, 1.2e-5])!.distance).toBe(100);
  expect(cast([0, 0, -1], [0, 0, -0.5])).toBeUndefined();
  expect(cast([0, 0, 1], [0, 0, 1])).toBeUndefined();
  expect(cast([0, 0, NaN], [0, 0, 1])).toBeUndefined();
  expect(cast([0, 0, -1], [0, Infinity, 1])).toBeUndefined();
  expect(cast([0, 0, -1e308], [0, 0, 1e308])).toBeUndefined();
  expect(scene().cast([0, 0, -1], [0, 0, 1])).toBeUndefined();
});

it('uses all three rotations and snapshots fixture-relative positions without mutating the show', () => {
  const f = fixture('moving_head', 'truss', 0.25, 0.2, 0.5, { id: 'hook' });
  const p = {
    ...createPiece('panel', venue),
    fixtureId: f.id,
    x: 1,
    y: -2,
    z: 1,
    depth: 0.2,
    pitch: 18,
    roll: -34,
    yaw: 60,
  };
  const orphan = { ...p, id: 'orphan', fixtureId: 'gone', name: 'Missing link' };
  const show = { venue, set: [p, orphan], fixtures: [f] };
  const saved = structuredClone(show);
  const ix = scenicIndex(show);
  expect(show).toEqual(saved);
  expect(ix).toMatchObject({ pieces: 1, triangles: 12, missing: [orphan.name] });
  const world = transform(p, [6, 6, 7]);
  const start = world(0.8, 1.1, -2),
    end = world(0.8, 1.1, 2);
  const hit = ix.cast(start, end)!;
  expect(hit.distance).toBeCloseTo(1.9, 10);
  world(0.8, 1.1, -0.1).forEach((v, i) => expect(hit.point[i]).toBeCloseTo(v, 10));
  f.x = 0.8;
  p.name = 'Renamed';
  expect(ix.cast(start, end)).toEqual(hit);
  expect(scenicIndex(show).cast(start, end)).toBeUndefined();
});

it('separates open truss bays, columns, pitched roofs and individual stair treads from their bounds', () => {
  const truss = scene(createPiece('truss', venue));
  expect(truss.cast([10, 8, 3], [10, 8, 9])).toBeUndefined();
  expect(truss.cast([10, 8.16, 3], [10, 8.16, 9])).toBeDefined();
  const column = scene(createPiece('cylinder', venue));
  expect(column.cast([10.22, 5, 6.22], [10.22, 0, 6.22])).toBeUndefined();
  expect(column.cast([10, 5, 6], [10, 0, 6])!.point[1]).toBeCloseTo(3);
  const roof = scene(createPiece('house', venue));
  expect(roof.cast([10, 8, 6], [10, 0, 6])!.point[1]).toBeCloseTo(5);
  expect(roof.cast([11.75, 8, 6], [11.75, 0, 6])!.point[1]).toBeCloseTo(4.15);
  const steps = scene(createPiece('stairs', venue));
  expect(steps.cast([10, 4, 5.1], [10, 0, 5.1])!.point[1]).toBeCloseTo(1.2 / 7);
  expect(steps.cast([10, 4, 6.9], [10, 0, 6.9])!.point[1]).toBeCloseTo(1.2);
});

// Independent brute-force check. Intersect each plane, then test which
// side of its directed edges the crossing occupies.
function reference(show: ReturnType<typeof productionNightfall>) {
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  const list: { id: string; a: Point3; b: Point3; c: Point3; n: Point3 }[] = [];
  const cross = (x: Point3, y: Point3): Point3 => [
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0],
  ];
  const dot = (x: Point3, y: Point3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const diff = (x: Point3, y: Point3): Point3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  for (const p of show.set!)
    triangles(p, origin(p, show.venue, fixtures)!, (a, b, c) => {
      list.push({ id: p.id, a, b, c, n: cross(diff(b, a), diff(c, a)) });
    });
  return (start: Point3, end: Point3) => {
    const d = diff(end, start),
      length = Math.hypot(...d);
    let best = 1 - 1e-5 / length,
      name: string | undefined;
    for (const { id, a, b, c, n } of list) {
      const fraction = dot(n, diff(a, start)) / dot(n, d);
      if (!(fraction > 1e-5 / length && fraction < best)) continue;
      const q: Point3 = [start[0] + fraction * d[0], start[1] + fraction * d[1], start[2] + fraction * d[2]];
      const inside = (x: Point3, y: Point3) => dot(n, cross(diff(y, x), diff(q, x))) >= 0;
      if (inside(a, b) && inside(b, c) && inside(c, a)) {
        best = fraction;
        name = id;
      }
    }
    return name ? { id: name, distance: best * length } : undefined;
  };
}

it('benchmarks 400 Nightfall mount rays over 400 sweeps and cross-checks against actual Red Rocks triangles', () => {
  const show = productionNightfall(false, 'redrocks');
  const { width: w, height: h, depth: d } = show.venue;
  const starts: Point3[] = show.fixtures.map((f) => [w * f.x, (1 - f.y) * h, d * f.depth]);
  const begin = performance.now();
  const ix = scenicIndex(show);
  const built = performance.now();
  expect(ix.pieces).toBe(show.set!.length);
  expect(ix.triangles).toBeGreaterThan(12000);
  expect(starts).toHaveLength(400);
  let hits = 0;
  const check: { start: Point3; end: Point3 }[] = [];
  for (let tick = 0; tick < 400; tick++) {
    for (let i = 0; i < starts.length; i++) {
      const end: Point3 = [
        w * (0.5 + 0.45 * Math.sin(tick / 30 + i * 0.026)),
        0,
        d * (0.5 + 0.48 * Math.cos(tick / 42 + i * 0.016)),
      ];
      if (ix.cast(starts[i], end)) hits++;
      if (tick % 50 === 0 && i % 53 === 0) check.push({ start: starts[i], end });
    }
  }
  const elapsed = performance.now() - built;
  if (import.meta.env.VITE_BENCH_SCENERY === '1')
    console.info({ buildMs: built - begin, sweepMs: elapsed, rays: 160000, hits });
  expect(hits).toBeGreaterThan(0);
  expect(hits).toBeLessThan(160000);
  const brute = reference(show);
  for (const { start, end } of check) {
    const expected = brute(start, end),
      actual = ix.cast(start, end);
    expect(actual?.id).toBe(expected?.id);
    if (expected) expect(actual!.distance).toBeCloseTo(expected.distance, 8);
  }
});
