import { matchesCadRig, type CadRig } from './mvrCad';
import { cadAncestry, cadLinks, type CadLink, type CadParent } from './mvrCadLinks';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { MvrImportError, readMvrDocument, readScene, stableUuid } from './mvr';
import { equipmentCatalog, type BodyList } from './equipmentCatalog';
import { readModels } from './mvrArchive';
import { mvrObjects, type MvrObject } from './mvrObjects';
import { modelMesh } from './mvrModel';
import { placeMesh, type MvrMesh } from './mvrMesh';
import { maxTriangles, validateSet, type SetPiece } from './scenic';
import type { Fixture, Venue } from './model';

type Rig = {
  fixtures: Fixture[];
  venue: Venue;
  warnings: string[];
  fixtureCount?: number;
  exportedIds?: boolean;
  cadMatch?: boolean;
  deliveredPlot?: string;
  currentPlot?: string;
  hangRevision?: string;
  deliveredHangs?: Record<string, string | null>;
  /** Original Studio archive with validated public UUID, mode and GDTF bindings. */
  cadBase?: boolean;
  /** World-transform ancestry in fixture row order, including DMX breaks. */
  cadPaths?: string[][];
  /** Ordered from Layer to nearest parent. A missing UUID is not a verified identity. */
  cadParents?: CadParent[][];
  rigging?: ReturnType<typeof cadAncestry>['rigging'];
  /** Row-level evidence only. Never substitutes for cadBase or cadMatch. */
  cadLinks?: CadLink[];
};
export type ObjectStudy = {
  layer: string;
  category: string;
  source: SetPiece;
  preview: SetPiece;
};
export type MvrStudy = {
  geometryOnly?: boolean;
  equipment?: BodyList;
  rig?: Rig;
  fixtureErrors: string[];
  sceneryErrors: string[];
  items: ObjectStudy[];
  origin: Venue;
  floor: number;
  files: number;
  placements: number;
};

const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to read geometry.').slice(0, 500);
const count = (mesh: MvrMesh) => mesh.indices.length / 3;
function bounds(vertices: number[]) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  vertices.forEach((n, i) => {
    min[i % 3] = Math.min(n, min[i % 3]);
    max[i % 3] = Math.max(n, max[i % 3]);
  });
  return {
    center: min.map((v, i) => (v + max[i]) / 2),
    size: min.map((v, i) => Math.max(0.001, max[i] - v)),
  };
}
// Vectorworks uses the class “None” across otherwise distinct scenic layers.
function objectGroup(obj: MvrObject) {
  return obj.category && obj.category !== 'None' ? obj.category : obj.layer;
}
function piece(obj: MvrObject, raw: MvrMesh, ordinal: number): SetPiece {
  const { size, center } = bounds(raw.vertices);
  const [x, y, z] = center,
    [width, height, depth] = size;
  const vertices = raw.vertices.map((v, i) => (v - center[i % 3]) / size[i % 3]);
  const label = objectGroup(obj);
  const title = label === obj.name || obj.name === 'Geometry' ? label : label + ' · ' + obj.name;
  const name = title.slice(0, 116) + ' ' + ordinal;
  const color = /truss|pipe|support/i.test(name)
    ? '#91a1b9'
    : /curtain|drape/i.test(name)
      ? '#575774'
      : /audio|speaker|\bPA\b|PA_/i.test(name)
        ? '#424853'
        : '#747e96';
  return {
    id: 'mvr-' + obj.id.toLowerCase(),
    kind: 'mesh',
    name,
    color,
    x,
    y,
    z,
    width,
    height,
    depth,
    yaw: 0,
    pitch: 0,
    roll: 0,
    mesh: { ...raw, vertices },
  };
}

// Simplify each object independently in metres. Never collapse between separate
// objects or replace the transform/pivot with the bounds of the simplified copy.
function simplify(source: SetPiece, faces: number): SetPiece {
  const mesh = source.mesh!;
  if (count(mesh) <= faces) return source;
  const size = [source.width, source.height, source.depth];
  const points = Float32Array.from(mesh.vertices, (v, i) => v * size[i % 3]);
  const input = Uint32Array.from(mesh.indices);
  let [out] = MeshoptSimplifier.simplify(input, points, 3, faces * 3, 1, ['Permissive']);
  // Disconnected lattice members and duplicated two-sided faces can prevent
  // edge collapse. Only the preview may use a clustered approximation.
  if (out.length > Math.max(128, faces * 1.2) * 3) {
    const [coarse] = MeshoptSimplifier.simplifySloppy(input, points, 3, null, faces * 3, 1);
    if (coarse.length && coarse.length < out.length) out = coarse;
  }
  if (!out.length || out.length >= input.length) return source;
  const ids = new Map<number, number>(),
    vertices: number[] = [],
    indices: number[] = [];
  for (const id of out) {
    let mapped = ids.get(id);
    if (mapped === undefined) {
      mapped = ids.size;
      ids.set(id, mapped);
      for (let k = 0; k < 3; k++) vertices.push(+mesh.vertices[id * 3 + k].toFixed(8));
    }
    indices.push(mapped);
  }
  return { ...source, mesh: { ...mesh, vertices, indices } };
}

async function scenery(study: MvrStudy, bytes: Uint8Array, root: ReturnType<typeof readScene>) {
  const { items, issues } = mvrObjects(root);
  const errors = study.sceneryErrors;
  errors.push(...issues);
  if (!items.length) return;
  const files = readModels(bytes, new Set(items.flatMap((o) => o.parts.map((p) => p.file))));
  const decoded = new Map<string, MvrMesh | Error>();
  let expanded = 0,
    decodedFaces = 0;
  const model = (file: string) => {
    let mesh = decoded.get(file);
    if (!mesh) {
      if (!Object.hasOwn(files, file)) throw Error('Missing model or mesh over 12 MiB · ' + file);
      try {
        mesh = modelMesh(file, files[file]);
        decodedFaces += count(mesh);
      } catch (e) {
        mesh = Error(message(e));
      }
      decoded.set(file, mesh);
    }
    if (mesh instanceof Error) throw mesh;
    return mesh;
  };
  const labels = new Map<string, number>();
  const used = new Set<string>();
  for (const object of items) {
    try {
      const parts = object.parts.map(({ file, world }) => ({ mesh: model(file), world }));
      expanded += parts.reduce((n, p) => n + count(p.mesh), 0);
      if (expanded > 10 * maxTriangles || decodedFaces > 10 * maxTriangles) {
        throw Error('The expanded geometry exceeds 240,000 triangles. Export fewer layers.');
      }
      const raw = placeMesh(parts, study.origin, study.floor);
      const key = objectGroup(object);
      const n = (labels.get(key) ?? 0) + 1;
      const source = piece(object, raw, n);
      validateSet([source], study.origin);
      labels.set(key, n);
      study.items.push({
        layer: object.layer,
        category: object.category || object.kind,
        source,
        preview: source,
      });
      for (const p of object.parts) used.add(p.file);
      study.placements += parts.length;
    } catch (e) {
      errors.push(object.name + ' · ' + message(e));
      if (expanded > 10 * maxTriangles || decodedFaces > 10 * maxTriangles || errors.length >= 512) {
        errors.push('Stopped reading the remaining scenery. Export fewer layers.');
        break;
      }
    }
  }
  study.files = used.size;
  const total = study.items.reduce((n, i) => n + count(i.source.mesh!), 0);
  if (total <= maxTriangles) return;
  // Leave room for local additions. Keep small pieces intact. A complex mesh
  // can stop above its target, so final combined validation still applies.
  const minimum = study.items.reduce((n, i) => n + Math.min(count(i.source.mesh!), 64), 0);
  const fraction = Math.max(0, (maxTriangles * 0.88 - minimum) / (total - minimum || 1));
  if (!MeshoptSimplifier.supported) throw Error('Select fewer layers. Mesh reduction requires WebAssembly.');
  await MeshoptSimplifier.ready;
  for (const item of study.items) {
    const target = 64 + Math.floor((count(item.source.mesh!) - 64) * fraction);
    item.preview = simplify(item.source, target);
  }
}

export async function inspectMvr(bytes: Uint8Array, fallback: Venue, current?: CadRig): Promise<MvrStudy> {
  let root: ReturnType<typeof readScene>;
  const data: MvrStudy = {
    items: [],
    fixtureErrors: [],
    sceneryErrors: [],
    origin: fallback,
    floor: 0,
    files: 0,
    placements: 0,
  };
  try {
    const d = readMvrDocument(bytes, fallback);
    const exportedIds =
      d.studio &&
      d.objects.every(
        ({ node }, i) =>
          node.getAttribute('uuid')?.toLowerCase() === stableUuid(d.fixtures[i].id).toLowerCase(),
      );
    const ancestry = cadAncestry(d);
    data.rig = {
      fixtures: d.fixtures,
      venue: d.venue,
      warnings: d.warnings,
      fixtureCount: d.fixtureCount,
      exportedIds,
      cadMatch: current && matchesCadRig(bytes, d, current),
      deliveredPlot: d.deliveredPlot,
      currentPlot: d.currentPlot,
      hangRevision: d.hangRevision,
      deliveredHangs: d.deliveredHangs,
      cadParents: ancestry.parents,
      rigging: ancestry.rigging,
      cadPaths: ancestry.paths,
      cadBase: current && exportedIds && matchesCadRig(bytes, d, current, true),
    };
    if (current?.fixtures.length && !data.rig.cadMatch && !data.rig.cadBase) {
      try {
        data.rig.cadLinks = cadLinks(bytes, d, current, ancestry.paths, ancestry.duplicates);
      } catch (e) {
        data.rig.warnings.push('Fixture pairing unavailable · ' + message(e));
      }
    }
    data.origin = d.venue;
    data.floor = d.floor;
    root = d.root;
    try {
      data.equipment = equipmentCatalog(bytes, d);
    } catch (e) {
      data.rig.warnings.push('Fixture geometry unavailable · ' + message(e));
    }
  } catch (e) {
    // Scenery can be used in an existing project even if the file contains no
    // patch or a camera personality. Never downgrade to generic lighting.
    data.fixtureErrors = e instanceof MvrImportError ? e.issues : [message(e)];
    root = readScene(bytes);
    data.geometryOnly = !root.getElementsByTagNameNS('*', 'Fixture').length;
  }
  try {
    await scenery(data, bytes, root);
  } catch (e) {
    data.sceneryErrors.push(message(e));
  }
  return data;
}
