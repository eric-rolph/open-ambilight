import { expect, it } from 'vitest';
import { buildScenery } from '../gpu/scenery';
import { createShow } from '../presets';
import { housePoint, seatAt, type HouseView } from '../redBowl';

type Scene = ReturnType<typeof buildScenery>;

// Cast from centre stage toward the viewer. Restrict the obstruction test to
// the bowl, since in a finished design a scenic piece may deliberately mask a light.
function blocked(scene: Scene, width: number, height: number, depth: number, view: HouseView) {
  const { vertices: v, indices } = scene;
  const { x, rise, z } = housePoint(view);
  const X = x,
    Y = height * 0.34 - rise,
    Z = z - depth * 0.42;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 10,
      b = indices[i + 1] * 10,
      c = indices[i + 2] * 10;
    if (v[a + 2] >= 0 && v[b + 2] >= 0 && v[c + 2] >= 0) continue;
    const ax = v[b] - v[a],
      ay = v[b + 1] - v[a + 1],
      az = v[b + 2] - v[a + 2];
    const bx = v[c] - v[a],
      by = v[c + 1] - v[a + 1],
      bz = v[c + 2] - v[a + 2];
    const ox = width / 2 - v[a],
      oy = height * 0.66 - v[a + 1],
      oz = depth * 0.42 - v[a + 2];
    const px = Y * bz - Z * by,
      py = Z * bx - X * bz,
      pz = X * by - Y * bx;
    const det = px * ax + py * ay + pz * az;
    if (Math.abs(det) < 1e-8) continue;
    const u = (px * ox + py * oy + pz * oz) / det;
    if (u < 0 || u > 1) continue;
    const qx = oy * az - oz * ay,
      qy = oz * ax - ox * az,
      qz = ox * ay - oy * ax;
    const t = (X * qx + Y * qy + Z * qz) / det;
    if (t < 0 || u + t > 1) continue;
    const f = (bx * qx + by * qy + bz * qz) / det;
    if (f > 0 && f < 1) return true;
  }
  return false;
}

it.each(['amphitheatre', 'redrocks'])('keeps the %s bowl in budget and out of representative sightlines', template => {
  const show = createShow(template);
  const { width, height, depth } = show.venue;
  const scene = buildScenery(show, true);
  expect(scene.indices.length / 3).toBeLessThan(85000);
  const surfaces = new Set<number>();
  for (let i = 0; i < scene.vertices.length; i += 10) {
    if (scene.vertices[i + 2] < 0) surfaces.add(scene.vertices[i + 9]);
    const normal = Math.hypot(scene.vertices[i + 3], scene.vertices[i + 4], scene.vertices[i + 5]);
    if (Math.abs(1 - normal) > 1e-5 || !Number.isFinite(normal)) throw Error('Invalid normal at ' + i / 10);
  }
  expect(surfaces.has(5)).toBe(false); // No pit spectators inside the seating camera.
  const views: HouseView[] = [{ ...seatAt(11), view: 'mix' }];
  for (const row of [1, 7, 8, 12, 15, 16, 35, 50, 66, 69, 70]) {
    for (const u of [0, 0.5, 1]) views.push(seatAt(row, u));
  }
  expect(views.filter((v) => blocked(scene, width, height, depth, v))).toEqual([]);
});

it('leaves indoor rigs alone and avoids duplicate stock fly bars on editable venue plots', () => {
  const show = createShow('arena');
  const standard = buildScenery(show);
  expect(buildScenery(show, true).indices.length).toBe(standard.indices.length);
  const piece = {
    id: 'venue-test',
    name: 'Venue',
    kind: 'box' as const,
    color: '#333333',
    x: 2,
    y: 0.5,
    z: 2,
    width: 1,
    height: 1,
    depth: 1,
    yaw: 0,
    pitch: 0,
    roll: 0,
  };
  const editable = buildScenery({ ...show, set: [piece] });
  expect(editable.indices.length).toBeLessThan(standard.indices.length);
  expect(buildScenery({ ...show, set: [{ ...piece, id: 'regular' }] }).indices.length).toBeGreaterThan(
    standard.indices.length,
  );
});
