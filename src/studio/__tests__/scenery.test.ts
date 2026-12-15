import { describe, expect, it } from 'vitest';
import { buildScenery } from '../gpu/scenery';
import { createShow } from '../presets';

type Scene = ReturnType<typeof buildScenery>;

function inspect({ vertices: v, indices }: Scene) {
  expect(v).toBeInstanceOf(Float32Array);
  expect(indices).toBeInstanceOf(Uint32Array);
  expect(v.length % 10).toBe(0);
  expect(indices.length % 3).toBe(0);
  expect(indices.length / 3).toBeLessThan(85000);
  const surfaces = new Set<number>();
  for (let i = 0; i < v.length; i += 10) {
    const material = v[i + 9];
    surfaces.add(material);
    const normal = Math.hypot(v[i + 3], v[i + 4], v[i + 5]);
    if (!(Math.abs(1 - normal) < 1e-5)) throw Error('Invalid normal at vertex ' + i / 10);
    for (let j = 6; j < 9; j++) {
      if (!(v[i + j] >= 0 && v[i + j] <= 1)) throw Error('Out-of-range sRGB at vertex ' + i / 10);
    }
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 10,
      b = indices[i + 1] * 10,
      c = indices[i + 2] * 10;
    if (a >= v.length || b >= v.length || c >= v.length) throw Error('Missing vertex in triangle ' + i / 3);
    if (v[a + 9] !== v[b + 9] || v[b + 9] !== v[c + 9]) throw Error('Mixed materials in triangle ' + i / 3);
    const x = v[b] - v[a],
      y = v[b + 1] - v[a + 1],
      z = v[b + 2] - v[a + 2];
    const u = v[c] - v[a],
      p = v[c + 1] - v[a + 1],
      q = v[c + 2] - v[a + 2];
    const sum = (k: number) => v[a + k] + v[b + k] + v[c + k];
    const dot = (y * q - z * p) * sum(3) + (z * u - x * q) * sum(4) + (x * p - y * u) * sum(5);
    if (!(dot > 0)) throw Error('Invalid winding or degenerate triangle ' + i / 3);
  }
  return [...surfaces].sort();
}

describe('WebGL venue scenery', () => {
  it('casts shadows only from the geometry on the current stage', () => {
    const stock = createShow('arena');
    expect(buildScenery(stock).casters).toHaveLength(3 * 6);
    expect(buildScenery({ ...stock, scenic: false }).casters).toHaveLength(0);
    expect(buildScenery(createShow('orlando-house')).casters).toHaveLength(0);
    const hall = createShow('sydney-house');
    const boxes = hall.set!.filter(p => p.kind === 'box');
    const { casters } = buildScenery(hall);
    expect(casters).toHaveLength(3 * 6);
    for (const p of boxes) {
      const packed = [p.x, hall.venue.height - p.y, p.z, p.width / 2, p.height / 2, p.depth / 2];
      expect(boxes.some((_, i) => packed.every((v, j) => Math.abs(casters[i * 6 + j] - v) < .00001))).toBe(true);
    }
    const moved = { ...boxes[0], x: 3 };
    expect(buildScenery({ ...hall, set: [moved] }).casters[0]).toBe(3);
    expect(buildScenery({ ...hall, set: [{ ...moved, yaw: 45 }] }).casters).toHaveLength(0);
    const many = Array.from({ length: 12 }, (_, i) => ({ ...moved, width: i + 1 }));
    const limited = buildScenery({ ...hall, set: many }).casters;
    expect(limited).toHaveLength(6 * 6);
    expect(limited[3]).toBe(6);
  });
  it('places an undecorated, upward-facing deck at the metric venue bounds', () => {
    const show = createShow('desk');
    show.venue = { width: 14, height: 5, depth: 8 };
    const scene = buildScenery(show);
    expect(inspect(scene)).toEqual([1]);
    expect([...scene.indices]).toEqual([0, 1, 2, 0, 2, 3]);
    const corners = Array.from({ length: 4 }, (_, i) => [...scene.vertices.slice(i * 10, i * 10 + 6)]);
    expect(corners).toEqual([
      [0, 5, 0, 0, -1, 0],
      [14, 5, 0, 0, -1, 0],
      [14, 5, 8, 0, -1, 0],
      [0, 5, 8, 0, -1, 0],
    ]);
  });
  it('keeps physical rock relief when scenic stage dressing is hidden', () => {
    const show = createShow('red_rocks_stage');
    show.scenic = false;
    const scene = buildScenery(show);
    expect(inspect(scene)).toEqual([1, 2]);
    const v = scene.vertices;
    let left = false,
      right = false,
      depth = false;
    for (let i = 0; i < v.length; i += 10) {
      if (v[i + 9] !== 2) continue;
      left ||= v[i] < 0 && v[i + 1] < 0;
      right ||= v[i] > show.venue.width && v[i + 1] < 0;
      depth ||= v[i + 2] < show.venue.depth * 0.9;
    }
    expect(left && right && depth).toBe(true);
  });
  it.each(['arena', 'amphitheatre'])('builds a bounded, deterministic indexed mesh for %s', (name) => {
    const show = createShow(name);
    const scene = buildScenery(show);
    expect(inspect(scene)).toEqual(name === 'arena' ? [1, 3, 4, 5, 6, 7] : [1, 2, 3, 5, 6, 7]);
    expect(scene.vertices.length / 10).toBeLessThan(scene.indices.length);
    show.master = 0;
    const next = buildScenery(show);
    expect(scene.vertices.length).toBe(next.vertices.length);
    expect(scene.indices.length).toBe(next.indices.length);
    expect(scene.vertices.every((v, i) => v === next.vertices[i])).toBe(true);
    expect(scene.indices.every((v, i) => v === next.indices[i])).toBe(true);
  });
});
