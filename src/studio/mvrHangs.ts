import type { Element } from '@xmldom/xmldom';
import { v5 } from 'uuid';
import type { Fixture } from './model';
import { readModels } from './mvrArchive';
import { maxPieces, maxTriangles, type SetPiece } from './scenic';

const ns = 'c8d45c25-46c2-4968-a3b1-9de50b74290a';
export const sceneryLayerId = v5('scenery', ns);
export const localPieceId = (id: string) => v5('piece/' + id, ns);
// The mesh importer uses mvr-<public UUID>. Keep that identity over
// successive deliveries. Older Studio exports hashed the entire local ID.
export const scenicPieceId = (id: string) => {
  const raw = id.startsWith('mvr-') ? id.slice(4).toLowerCase() : '';
  return uuid(raw) ? raw : localPieceId(id);
};
type Assignment = [fixture: string, support: string | null];
export type HangDrawing = { owners: Assignment[]; scenery: string };
type Manifest = HangDrawing & { version: 1 | 2; revision: string; order?: string[] };
type Evidence = { hangRevision?: string; deliveredHangs?: Record<string, string | null>; order?: string[] };

// These IDs distinguish drawing revisions. They grant no authority to the
// sender and never override a public parent or qualify a GDTF assignment.
function sceneryRevision(layer: string, models: Record<string, Uint8Array>) {
  const files = Object.keys(models)
    .sort()
    .map((file) => [file, v5(models[file], ns)]);
  return v5('scenery/v1/' + JSON.stringify([layer, files]), ns);
}

export function hangDrawing(
  set: SetPiece[],
  fixtures: readonly Fixture[],
  publicId: (id: string) => string,
  layer: string,
  models: Record<string, Uint8Array>,
): HangDrawing {
  const available = new Set(fixtures.map((f) => f.id));
  const owners: Assignment[] = [];
  for (const piece of set) {
    const support = scenicPieceId(piece.id);
    for (const id of piece.hung ?? []) {
      if (!available.delete(id))
        throw Error('Check missing or duplicate hanging fixtures on ' + piece.name + '.');
      owners.push([publicId(id).toLowerCase(), support]);
    }
  }
  for (const id of available) owners.push([publicId(id).toLowerCase(), null]);
  return { owners, scenery: sceneryRevision(layer, models) };
}

export function hangManifest({ owners, scenery }: HangDrawing, plot: string, order?: string[]): Manifest {
  if (order) {
    const revision = v5('hangs/v2/' + JSON.stringify([plot, scenery, owners, order]), ns);
    return { version: 2, revision, owners, scenery, order };
  }
  const revision = v5('hangs/v1/' + JSON.stringify([plot, scenery, owners]), ns);
  return { version: 1, revision, owners, scenery };
}

const uuid = (s: unknown): s is string =>
  typeof s === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s) &&
  /[1-9a-f]/.test(s) &&
  /[0-9a-e]/.test(s);

function complete(m: Manifest, plot: string) {
  if (
    (m?.version !== 1 && m?.version !== 2) ||
    !uuid(m.revision) ||
    !uuid(m.scenery) ||
    !Array.isArray(m.owners) ||
    !m.owners.length ||
    m.owners.length > 8192
  )
    return false;
  const seen = new Set<string>();
  for (const item of m.owners) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      !uuid(item[0]) ||
      !(item[1] === null || uuid(item[1])) ||
      seen.has(item[0])
    )
      return false;
    seen.add(item[0]);
  }
  if (m.version === 2) {
    if (!Array.isArray(m.order) || m.order.length !== seen.size || !m.order.every((id) => seen.delete(id)))
      return false;
  } else if (m.order !== undefined) return false;
  return hangManifest(m, plot, m.order).revision === m.revision;
}

// Include the two complete public layers, including local transforms. A
// reparent can leave all world-space coordinates and profile links unchanged.
export function rigRevision(lighting: Element, scenery: Element, models: Record<string, Uint8Array>) {
  return sceneryRevision(JSON.stringify([lighting.toString(), scenery.toString()]), models);
}

// A CAD editor may leave UserData untouched after changing a parent but
// compensating the local transform. Verify the exported ancestry even
// when the entire world-space fixture revision is identical.
export function readHangManifest(
  raw: unknown,
  delivered: string | undefined,
  current: string | undefined,
  root: Element,
  bytes: Uint8Array,
  lightingLayer: string,
  rows: { node: Element }[],
): Evidence {
  const m = raw as Manifest;
  if (!delivered || !complete(m, delivered)) return {};
  const evidence: Evidence = { hangRevision: m.revision };
  if (delivered !== current || rows.length !== m.owners.length) return evidence;
  const ids = new Set<string>(),
    pieces = new Set<string>();
  const nodes = root.getElementsByTagNameNS('*', '*');
  let lighting: Element | undefined, scenery: Element | undefined;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes.item(i)!;
    const id = node.getAttribute('uuid')?.trim().toLowerCase();
    if (!id) continue;
    if (ids.has(id)) return evidence;
    ids.add(id);
    if (node.localName === 'Layer' && node.parentElement?.localName === 'Layers') {
      if (id === lightingLayer) lighting = node;
      if (id === sceneryLayerId) scenery = node;
    }
  }
  if (
    !lighting ||
    !scenery ||
    lighting.parentElement !== scenery.parentElement ||
    lighting.parentElement?.parentElement?.parentElement !== root
  )
    return evidence;
  // Even flat fixtures may gain other public attachment references in CAD.
  // Their meaning is outside this private, original-delivery convention.
  for (const field of ['Position', 'Connections', 'ChildPosition'])
    if (lighting.getElementsByTagNameNS('*', field).length) return evidence;
  const owners = Object.fromEntries(m.owners);
  for (const { node } of rows) {
    const id = node.getAttribute('uuid')?.toLowerCase();
    if (!id || !Object.hasOwn(owners, id)) return evidence;
    let parent = node.parentElement?.parentElement;
    let support: string | undefined;
    if (m.version === 2) {
      while (parent && parent !== lighting) {
        const key = parent.getAttribute('uuid');
        if (!uuid(key)) return evidence;
        if (parent.localName === 'Truss' || parent.localName === 'SceneObject') {
          if (support || owners[id] !== key) return evidence;
          support = key;
          pieces.add(key);
        } else if (parent.localName !== 'GroupObject') return evidence;
        parent = parent.parentElement?.parentElement;
      }
    }
    if (parent !== lighting) return evidence;
  }
  const objects = scenery.getElementsByTagNameNS('*', 'SceneObject');
  if ((!objects.length && !pieces.size) || objects.length + pieces.size > maxPieces) return evidence;
  for (let i = 0; i < objects.length; i++) {
    const node = objects.item(i)!;
    const key = node.getAttribute('uuid');
    if (node.parentElement?.parentElement !== scenery || !uuid(key)) return evidence;
    pieces.add(key);
  }
  if (m.owners.some(([, id]) => id !== null && !pieces.has(id))) return evidence;

  // Support geometry is only needed to verify the delivery. Leave fixture
  // review available when a model is missing or its archive fails inspection.
  try {
    const files = new Set([...pieces].map((id) => 'set-' + id + '.glb'));
    const models = readModels(bytes, files);
    // Studio writes three XYZ float32 points per triangle and one small GLB header per piece.
    if (
      Object.keys(models).length !== files.size ||
      Object.values(models).reduce((n, model) => n + model.length, 0) >
        maxTriangles * 36 + files.size * 2048 ||
      m.scenery !== (m.version === 2 ? rigRevision(lighting, scenery, models) : sceneryRevision(scenery.toString(), models))
    )
      return evidence;
  } catch {
    return evidence;
  }
  return { ...evidence, deliveredHangs: owners, order: m.order };
}
