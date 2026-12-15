/** Exercise a real, trusted MVR plot in memory. No plot data is written. */
import { readFileSync, statSync } from 'node:fs';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { inspectMvr } from '../src/studio/mvrScene';
import { reviseMvrScenery } from '../src/studio/mvrSceneryRevision';

const files = process.argv.slice(2);
if (!files.length) throw Error('Pass one or more local MVR paths');
for (const path of files) {
  ok(statSync(path).size <= 128 * 1024 * 1024);
  const source = new Uint8Array(readFileSync(path));
  const study = await inspectMvr(source, { width: 40, height: 18, depth: 30 });
  const set = study.items.map((i) => structuredClone(i.preview));
  ok(set.length, 'No supported scenery in this archive.');
  equal((await reviseMvrScenery(source, set, study.origin)).bytes, undefined);
  const expected = study.items.map((i) => i.source);
  let moved = -1;
  for (const [i, p] of set.entries()) {
    p.x += 0.25;
    try {
      const { bytes, changes } = await reviseMvrScenery(source, set, study.origin);
      ok(bytes);
      equal(changes.length, 1);
      const resources = (data: Uint8Array) =>
        unzipSync(data, { filter: (e) => e.name !== 'GeneralSceneDescription.xml' });
      deepStrictEqual(resources(bytes), resources(source));
      const revised = await inspectMvr(bytes, study.origin);
      deepStrictEqual(revised.sceneryErrors, study.sceneryErrors);
      deepStrictEqual(revised.rig?.fixtures, study.rig?.fixtures);
      equal(revised.items.length, expected.length);
      for (const [j, { source: b }] of revised.items.entries()) {
        const a = expected[j];
        equal(b.id, a.id);
        deepStrictEqual(b.mesh!.indices, a.mesh!.indices);
        equal(b.mesh!.vertices.length, a.mesh!.vertices.length);
        const xyzA = [a.x + (i === j ? 0.25 : 0), a.y, a.z],
          xyzB = [b.x, b.y, b.z];
        const sizeA = [a.width, a.height, a.depth],
          sizeB = [b.width, b.height, b.depth];
        b.mesh!.vertices.forEach((v, n) => {
          const k = n % 3;
          ok(
            Math.abs(xyzB[k] + v * sizeB[k] - xyzA[k] - a.mesh!.vertices[n] * sizeA[k]) < 1e-6,
            'Vertex drift above 0.001 mm',
          );
        });
      }
      moved = i;
      break;
    } catch (e) {
      if (!(e instanceof Error && /Move connected objects/.test(e.message))) throw e;
      p.x -= 0.25;
    }
  }
  ok(moved >= 0, 'No independently movable scenic object.');
  console.log(
    JSON.stringify({
      objects: set.length,
      placements: study.placements,
      triangles: expected.reduce((sum, p) => sum + p.mesh!.indices.length / 3, 0),
      fixtures: study.rig?.fixtures.length ?? 0,
      skipped: study.sceneryErrors.length,
      moveMm: 250,
    }),
  );
}
