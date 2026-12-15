import { afterEach, describe, expect, it } from 'vitest';
import { posedBody, poseReport } from '../bodyExport';
import {
  bindBodies,
  bodyFrame,
  bodyInventory,
  clearBodies,
  linkedBody,
  readyBody,
  rematchBodies,
  stageBodies,
} from '../bodyLibrary';
import { equipmentCatalog } from '../equipmentCatalog';
import { articulate, extents, fixtureFrame, place, stageOptics } from '../equipmentPose';
import { axes, type Point } from '../heads';
import { children, readMvrDocument } from '../mvr';
import { glbMesh } from '../mvrMesh';
import { productionNightfall } from '../nightfallRig';
import { stockBody } from '../patchMoving';
import { exportPortablePlot } from '../portablePlot';

const rig = productionNightfall(false, 'redrocks');
const bytes = exportPortablePlot(rig.fixtures, rig.venue);
const doc = readMvrDocument(bytes, rig.venue);
const { fixtures, venue } = doc;
const catalog = equipmentCatalog(bytes, doc);
const parts = (row: number) => catalog.profiles.find((p) => p.rows.includes(row))!.body;
const xyz = (v: Point) => [v.x, v.y, v.depth];
function close(actual: number[], expected: number[]) {
  expect(actual.length).toBe(expected.length);
  expect(Math.max(...actual.map((x, i) => Math.abs(x - expected[i])))).toBeLessThan(1e-6);
}

afterEach(clearBodies);

describe('Nightfall fixture geometry across MVR, stage and GLB', () => {
  it('matches all indexed triangles, winding, pivots and lens positions after opening the V4 plot', () => {
    expect(catalog.warnings).toEqual([]);
    expect(catalog.profiles).toHaveLength(7);
    for (const row of [0, 96, 144, 168]) {
      const source = stockBody(row === 144);
      const loaded = parts(row);
      expect(loaded.parts.map((p) => p.joint)).toEqual(['fixed', 'pan', 'tilt']);
      expect(loaded.pan).toEqual(source.pan);
      close(loaded.tilt!.origin, source.tilt!.origin);
      expect(loaded.tilt!.axis).toEqual(source.tilt!.axis);
      loaded.parts.forEach((p, i) => {
        close(
          p.indices.flatMap((k) => p.vertices.slice(k * 3, k * 3 + 3)),
          source.parts[i].vertices,
        );
      });
      for (const [pan, tilt] of [
        [0, 0],
        [227, -81],
        [-36, 106],
      ]) {
        const original = articulate(source, pan, -tilt);
        const imported = articulate(loaded, pan, -tilt);
        close(extents(loaded, imported).size, extents(source, original).size);
        close(stageOptics(loaded, imported)!.origin, stageOptics(source, original)!.origin);
      }
    }
  });

  it.each([false, true])(
    'keeps the lens, framing and beam aligned on trusses and floor, reloaded=%s',
    (reload) => {
      if (reload) bindBodies(fixtures, catalog.profiles);
      const { batches, replaced } = stageBodies(fixtures);
      expect(replaced.size).toBe(192);
      expect(batches.size).toBe(reload ? 4 : 2);
      for (const [body, group] of batches) {
        for (const { fixture: f, stock } of group) {
          const frame = bodyFrame(f, body, venue, stock);
          const aim = { pan: 31, tilt: 56 };
          const pose = articulate(body, aim.pan, -aim.tilt, frame);
          const optics = stageOptics(body, pose)!;
          const expected = axes(f, aim);
          const pivot = [f.x * venue.width, f.y * venue.height, f.depth * venue.depth];
          const throwOffset = body.beams[0].radius === 0.146 ? 0.113 : 0.266;
          close(place(pose.tilt, body.tilt!.origin), pivot);
          close(
            optics.origin,
            xyz(expected.ray).map((v, i) => pivot[i] + throwOffset * v),
          );
          for (const key of ['ray', 'right', 'up'] as const) close(xyz(optics[key]), xyz(expected[key]));
        }
      }
    },
  );

  it('rotates a foreign suspension and its lens with the edited MVR roll', () => {
    const f = {
      ...fixtures[0],
      rotation: 90,
      mvr: { sourceId: fixtures[0].id, basis: [0, 1, 0, -1, 0, 0, 0, 0, 1] },
    };
    const body = parts(0);
    const frame = fixtureFrame(f, venue);
    const lamp = stageOptics(body, articulate(body, 0, 0, frame))!;
    close(xyz(lamp.ray), [-1, 0, 0]);
    close(xyz(lamp.right), [0, 0, 1]);
    close(xyz(lamp.up), [0, 1, 0]);
    close(lamp.origin, [f.x * venue.width - 0.746, f.y * venue.height, f.depth * venue.depth]);
  });

  it('follows an off-centre tilt bearing along local Y instead of assuming positive X', () => {
    const body = structuredClone(parts(0));
    body.tilt = { origin: [0.05, 0, -0.48], axis: [0, 1, 0] };
    const lamp = stageOptics(body, articulate(body, 0, -90))!;
    close(lamp.origin, [0.316, 0, -0.53]);
    close(xyz(lamp.ray), [1, 0, 0]);
    close(xyz(lamp.right), [0, 1, 0]);
    close(xyz(lamp.up), [0, 0, 1]);
  });

  it('exports the posed shell in metres with its front rim one millimetre behind the reported aperture', () => {
    const body = parts(0);
    const report = poseReport(body, 90, 90);
    const mesh = glbMesh(new Uint8Array(posedBody(body, 90, 90)));
    expect(mesh.indices.length).toBe(3 * report.parts.reduce((n, p) => n + p.triangles, 0));
    const [beam] = report.beams;
    close(beam.direction, [1, 0, 0]);
    close(beam.origin, [0.266, 0, -0.48]);
    // glbMesh returns stage coordinates (X, height, depth).
    const front = Math.max(...mesh.vertices.filter((_, i) => i % 3 === 0));
    expect(front).toBeCloseTo(beam.origin[0] - 0.001, 6);
    expect(() => posedBody({ ...body, parts: [] }, 0, 0)).toThrow(/housing/);
  });
});

describe('source model isolation', () => {
  it('contains one missing geometry mode without discarding the other fixtures using that file', () => {
    const copy = readMvrDocument(bytes, venue);
    children(copy.objects[0].node, 'GDTFMode')[0].textContent = 'Missing mode';
    const result = equipmentCatalog(bytes, copy);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/matching GDTF geometry mode/i);
    bindBodies(copy.fixtures, result.profiles);
    expect(linkedBody(copy.fixtures[0])).toBeUndefined();
    expect(linkedBody(copy.fixtures[1])?.body.name).toBe(parts(0).name);
    expect(bodyInventory(copy.fixtures).flatMap((p) => p.rows)).toHaveLength(191);
  });

  it('follows edits by identity and releases links after a profile change or another import', () => {
    bindBodies(fixtures, catalog.profiles);
    const moved = { ...fixtures[0], x: 0.77 };
    expect(linkedBody(moved)?.body).toBe(parts(0));
    expect(linkedBody({ ...moved, personality: fixtures[96].personality })).toBeUndefined();
    expect(linkedBody({ ...moved, id: 'replacement' })).toBeUndefined();
    bindBodies(fixtures, []);
    expect(bodyInventory(fixtures)).toEqual([]);
  });

  it('relinks by identity after reordering and address edits, rejecting mode drift or duplicates', () => {
    const moved = [...fixtures]
      .reverse()
      .map((f) => ({ ...f, x: 0.4, enabled: false, dmxUniverse: f.dmxUniverse + 2 }));
    const entries = rematchBodies(moved, doc, catalog.profiles);
    bindBodies(moved, entries);
    expect(entries.flatMap((m) => m.rows)).toHaveLength(192);
    expect(linkedBody(moved.at(-1)!)?.body).toBe(parts(0));
    expect(linkedBody(moved[0])).toBeUndefined();
    expect(rematchBodies([moved[1], ...moved.slice(1)], doc, catalog.profiles)).toEqual([]);
    expect(rematchBodies(moved.slice(1), doc, catalog.profiles)).toEqual([]);
    const changed = structuredClone(moved);
    changed.at(-1)!.personality!.channels[0].role = 'off';
    expect(rematchBodies(changed, doc, catalog.profiles)).toEqual([]);
    expect(linkedBody(changed.at(-1)!)).toBeUndefined();
  });

  it('requires valid emitter addresses and keeps over-budget fixtures on standard geometry', () => {
    const tile = fixtures[192];
    const model = parts(192);
    const glow = { ...parts(0).beams[0], glow: true, cell: tile.ledCount };
    expect(readyBody(tile, { ...model, beams: [glow] })).toBe(true);
    for (const cell of [undefined, 0, -1, 0.5, tile.ledCount + 1]) {
      expect(readyBody(tile, { ...model, beams: [{ ...glow, cell }] })).toBe(false);
    }
    const many = Array.from({ length: 2000 }, (_, i) => ({ ...fixtures[0], id: 'unit-' + i }));
    const { replaced } = stageBodies(many);
    expect(replaced.size).toBeGreaterThanOrEqual(192);
    expect(replaced.size).toBeLessThan(many.length);
    expect(replaced.has(many.at(-1)!)).toBe(false);
  });
});
