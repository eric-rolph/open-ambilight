import { XMLSerializer, type Element } from '@xmldom/xmldom';
import { strToU8 } from 'fflate';
import type { Venue } from './model';
import { children, readScene } from './mvr';
import { replaceScene } from './mvrArchive';
import { formatMatrix, localMatrix } from './mvrLocal';
import { mvrObjects, type MvrObject } from './mvrObjects';
import type { MvrChange } from './mvrRevision';
import { inspectMvr } from './mvrScene';
import { transform, validateSet, type SetPiece } from './scenic';

type Link = { object: MvrObject; node: Element; parent: number[]; world: number[] };
function links(root: Element) {
  const byId = new Map<string, Link>();
  mvrObjects(root, (object, node, parent, world) => {
    byId.set('mvr-' + object.id.toLowerCase(), { object, node, parent, world });
  });
  return byId;
}

function near(a: number[], b: number[], tolerance = 1e-8) {
  return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
}
function sameMesh(a: SetPiece, b: SetPiece) {
  return (
    a.kind === 'mesh' &&
    a.mesh &&
    b.mesh &&
    !!a.mesh.doubleSided === !!b.mesh.doubleSided &&
    near(a.mesh.indices, b.mesh.indices, 0) &&
    near(a.mesh.vertices, b.mesh.vertices)
  );
}
function center(p: SetPiece, venue: Venue, floor: number) {
  return [(p.x - venue.width / 2) * 1000, (p.z - venue.depth / 2) * 1000, p.y * 1000 + floor];
}

// Studio bakes the source world frame into normalized vertices. Apply the
// edit around the original bounds center, not the model's suspension point.
// The last triple is a point, while U,V,W are displacement vectors.
function placement(before: SetPiece, after: SetPiece, origin: Venue, venue: Venue, floor: number) {
  const start = center(before, origin, floor),
    end = center(after, venue, floor);
  const rotate = transform(after, [0, 0, 0]);
  return (world: number[]) =>
    [0, 3, 6, 9].flatMap((i) => {
      const axis = (k: number) => world[i + k] - (i === 9 ? start[k] : 0);
      const [x, y, z] = rotate(
        (axis(0) * after.width) / before.width,
        (axis(2) * after.height) / before.height,
        (axis(1) * after.depth) / before.depth,
      );
      return [x, z, y].map((v, k) => v + (i === 9 ? end[k] : 0));
    });
}

/** Update only linked leaf placements, retaining all source resources and
 * full-detail geometry even when the designer was editing a reduced preview. */
export async function reviseMvrScenery(bytes: Uint8Array, set: SetPiece[], venue: Venue) {
  validateSet(set, venue);
  const selected = set.filter((p) => p.id.startsWith('mvr-'));
  if (!selected.length) throw Error('Import scenery from the original MVR before comparing placement.');
  const study = await inspectMvr(bytes, venue);
  const originals = new Map(study.items.map((item) => [item.source.id, item]));
  const root = readScene(bytes),
    source = links(root);
  const doc = root.ownerDocument!;
  const changes: MvrChange[] = [];
  const edits: { uuid: string; worldBasis: number[]; worldPositionMm: number[] }[] = [];
  for (const p of selected) {
    const link = source.get(p.id),
      item = originals.get(p.id);
    if (!link || !item) throw Error(p.name + ' · No readable matching UUID. Select the original MVR.');
    const { node, parent, world, object } = link;
    if (!sameMesh(p, item.source) && !sameMesh(p, item.preview))
      throw Error(p.name + ' · Geometry differs. Select the original MVR or export a new plot.');
    if (p.fixtureId || p.hung?.length)
      throw Error(
        p.name + ' · Update attached scenery and fixtures together in the source design application.',
      );
    const edit = placement(item.source, p, study.origin, venue, study.floor);
    const goal = edit(world);
    if (near(goal, world)) continue;
    if (children(children(node, 'ChildList')[0]).length || children(node, 'Connections').length)
      throw Error(p.name + ' · Move connected objects and their children in the source design application.');
    let matrix = children(node, 'Matrix')[0];
    if (!matrix) {
      matrix = doc.createElementNS(node.namespaceURI, node.prefix ? node.prefix + ':Matrix' : 'Matrix');
      node.insertBefore(matrix, node.firstChild);
    }
    matrix.textContent = formatMatrix(localMatrix(parent, goal));
    // Compute the expected result independently for every symbol instance.
    for (const part of object.parts) part.world = edit(part.world);
    const fmt = (values: number[]) => values.map((v) => +v.toFixed(3)).join(' × ');
    changes.push({
      number: object.id.slice(0, 8),
      name: object.name,
      position:
        'Center XYZ ' +
        fmt(center(p, venue, study.floor).map((n) => n / 1000)) +
        ' m · W/H/D ' +
        fmt([p.width, p.height, p.depth]) +
        ' m · yaw/pitch/roll ' +
        fmt([p.yaw, p.pitch, p.roll]) +
        '°',
    });
    edits.push({ uuid: object.id, worldBasis: goal.slice(0, 9), worldPositionMm: goal.slice(9) });
  }
  const result = {
    scenic: true as const,
    count: selected.length,
    scenery: source.size,
    changes,
    report: {
      format: 'open-ambilight/scenery-changes/1',
      coordinates: 'MVR world U,V,W and origin in mm',
      edits,
    },
  };
  if (!changes.length) return { ...result, bytes: undefined };
  const revised = replaceScene(bytes, strToU8(new XMLSerializer().serializeToString(doc)));
  const check = links(readScene(revised));
  if (check.size !== source.size) throw Error('Revised MVR failed scenery count verification.');
  for (const [id, { object }] of source) {
    const actual = check.get(id)?.object.parts;
    if (
      !actual ||
      actual.length !== object.parts.length ||
      object.parts.some(
        (p, i) =>
          actual[i].file !== p.file ||
          !near(p.world.slice(0, 9), actual[i].world.slice(0, 9)) ||
          !near(p.world.slice(9), actual[i].world.slice(9), 1e-4),
      )
    )
      throw Error(object.name + ' · Revised MVR failed placement verification.');
  }
  return { ...result, bytes: revised };
}
export type SceneryRevision = Awaited<ReturnType<typeof reviseMvrScenery>>;
