import type { Element } from '@xmldom/xmldom';
import { children, IDENTITY, transform } from './mvr';

interface Part {
  file: string;
  world: number[];
  /** Ordered definition identities, independent of reusable Symbol instance IDs. */
  symbols?: string[];
}
export interface MvrObject {
  id: string;
  name: string;
  layer: string;
  category: string;
  kind: string;
  parts: Part[];
}

const scenery = new Set(['SceneObject', 'Truss', 'Support', 'VideoScreen']);
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const label = (node: Element) => (node.getAttribute('name') ?? '').trim().slice(0, 128);
function key(id: string) {
  if (!uuid.test(id) || !/[1-9a-f]/i.test(id)) throw Error('Missing or invalid UUID.');
  return id.toLowerCase();
}
function one(node: Element | undefined, tag: string) {
  const matches = children(node, tag);
  if (matches.length > 1) throw Error('Duplicate ' + tag + '.');
  return matches[0];
}

/** Resolve the scenic subset of MVR into world-space mesh placements in mm.
 * The archive reader remains responsible for validating and reading members.
 * A placement is all-or-nothing so a broken symbol cannot silently lose a part. */
export function mvrObjects(
  root: Element,
  link?: (object: MvrObject, node: Element, parent: number[], world: number[]) => void,
): { items: MvrObject[]; issues: string[] } {
  const items: MvrObject[] = [];
  const issues: string[] = [];
  const ids = new Set<string>();
  const duplicates = new Set<string>();
  const symbols = new Map<string, Element>();
  const lists = new Map<Element, Element[]>();
  const classes = new Map<string, string>();
  const pending: {node: Element; parent:number[]; layer: string; world: number[]; depth: number}[] = [];
  const workLimit = Error('MVR scenery exceeds the object or geometry expansion limit.');
  let remaining = 65536, partsLeft = 16384;
  function bounded(node: Element, depth: number, parent: number[]) {
    // Repeated references to a very wide node must also consume the work budget.
    remaining -= 1 + Math.floor(node.childNodes.length / 8);
    if (remaining < 0) throw workLimit;
    if (depth > 64) throw Error('MVR geometry nesting exceeds 64 levels.');
    if (one(node, 'ChildPosition')) throw Error('Unsupported ChildPosition. Bake the attachment into world space.');
    const matrix = one(node, 'Matrix');
    if (matrix && (children(matrix).length || (matrix.textContent?.length ?? 0) > 2048))
      throw Error('Nested or oversized Matrix.');
    return transform(node, parent);
  }
  function issue(name: string, error: unknown) {
    if (error === workLimit) throw workLimit;
    if (issues.length >= 512) throw Error('Too many MVR geometry issues. Review the first 512.');
    issues.push(name + ' · ' + (error instanceof Error ? error.message : 'Invalid geometry.').slice(0, 300));
  }
  function index(node: Element) {
    const id = (node.getAttribute('uuid') ?? '').trim().toLowerCase();
    if (uuid.test(id) && /[1-9a-f]/i.test(id)) {
      if (ids.has(id)) duplicates.add(id);
      ids.add(id);
    }
    return id;
  }
  function unique(id: string) {
    const normalized = key(id);
    if (duplicates.has(normalized)) throw Error('Duplicate UUID ' + id + '.');
    return normalized;
  }

  // Only a scene object's own Geometries are eligible. Never treat Fixture,
  // FocusPoint or Projector geometry as scenery, even if it also names a GLB.
  function visit(node: Element, parent: number[], layer: string, depth: number) {
    const kind = node.localName ?? node.tagName;
    try {
      index(node);
      const world = bounded(node, depth, parent);
      const list = one(node, 'ChildList');
      if (scenery.has(kind)) {
        if (pending.length >= 8192) throw workLimit;
        pending.push({node, parent, layer, world, depth});
      }
      for (const sub of children(list)) visit(sub, world, layer, depth + 1);
    } catch (error) {
      issue(layer + ' / ' + (label(node) || kind) + ' (' + (node.getAttribute('uuid') ?? '').slice(0,36) + ')', error);
    }
  }

  function expand(node: Element, parent: number[], depth: number, active: Set<string>, parts: Part[]) {
    const world = bounded(node, depth, parent);
    if (node.localName === 'Geometry3D') {
      let file = node.getAttribute('fileName') ?? '';
      if (file && !file.includes('.')) file += '.3ds'; // MVR legacy default
      if (!file || file.length > 512 || /[\\/:?#\x00-\x1f]/.test(file) || !/^.+\.(glb|3ds)$/i.test(file))
        throw Error('Expected a GLB or 3DS filename at the root of the MVR archive.');
      if (--partsLeft < 0) throw workLimit;
      parts.push({ file, world: world.slice(), ...(active.size ? { symbols: [...active] } : {}) });
      return;
    }
    if (node.localName !== 'Symbol') throw Error('Unsupported geometry ' + node.localName + '.');
    // Some exporters reuse or zero the Symbol instance ID. Identity belongs
    // to the outer object and the referenced definition, not to this link.
    const ref = unique((node.getAttribute('symdef') ?? '').trim());
    if (active.has(ref)) throw Error('Cyclic Symdef reference ' + ref + '.');
    const def = symbols.get(ref);
    if (!def) throw Error('Unresolved Symdef ' + ref + '.');
    const base = bounded(def, depth + 1, world);
    let list = lists.get(def);
    if (!list) {
      list = children(one(def, 'ChildList'));
      lists.set(def, list);
    }
    if (!list.length) throw Error('Missing geometry in Symdef ' + ref + '.');
    active.add(ref);
    for (const child of list) expand(child, base, depth + 2, active, parts);
    active.delete(ref);
  }

  try {
    const scene = one(root, 'Scene');
    const layers = one(scene, 'Layers');
    if (!layers) throw Error('Missing MVR Scene or Layers.');
    for (const def of children(one(scene, 'AUXData'))) {
      if (def.localName !== 'Class' && def.localName !== 'Symdef') continue;
      if (--remaining < 0) throw workLimit;
      const id = index(def);
      if (def.localName === 'Class') classes.set(id, label(def));
      else symbols.set(id, def);
    }
    children(layers, 'Layer').forEach((node, i) => visit(node, IDENTITY, label(node) || 'Layer ' + (i+1), 0));
    for (const {node, parent, layer, world, depth} of pending) {
      const kind = node.localName ?? node.tagName;
      const id = (node.getAttribute('uuid') ?? '').trim();
      const name = label(node) || kind + ' ' + id.slice(0, 8);
      try {
        unique(id);
        const classing = one(node, 'Classing');
        if (classing && children(classing).length) throw Error('Malformed Classing reference.');
        const category = classing ? classes.get(unique((classing.textContent ?? '').trim())) : '';
        if (category === undefined) throw Error('Unresolved Classing reference.');
        const geometries = children(one(node, 'Geometries'));
        if (!geometries.length) throw Error('Missing Geometries.');
        const parts: Part[] = [];
        const active = new Set<string>();
        for (const g of geometries) expand(g, world, depth + 1, active, parts);
        const object = {id, name, layer, category, kind, parts};
        items.push(object);
        link?.(object, node, parent, world);
      } catch (error) {
        issue(layer + ' / ' + name + ' (' + id.slice(0, 36) + ')', error);
      }
    }
  } catch (error) {
    issues.push(error instanceof Error ? error.message : 'Invalid MVR geometry.');
  }
  return {items, issues};
}
