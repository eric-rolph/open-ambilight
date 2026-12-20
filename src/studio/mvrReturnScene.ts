import type { Element } from '@xmldom/xmldom';
import { children } from './mvr';
import { readModels } from './mvrArchive';
import { placeMesh, type MvrMesh } from './mvrMesh';
import { modelMesh } from './mvrModel';
import { mvrObjects, type MvrObject } from './mvrObjects';
import { maxTriangles } from './scenic';

const id = (node: Element) => (node.getAttribute('uuid') ?? '').trim().toLowerCase();
const vectorworks = (root: Element) => root.getAttribute('provider') === 'Vectorworks';
const epsilon = 1e-6; // Mesh metres. Same 0.001 mm threshold as fixture positions.

// A CAD exporter may weld vertices, reorder triangles, or bake the entire
// placement into a new GLB. Compare actual world vertices before reducing the
// triangle list to a multiset. Neither a bounding box nor a point cloud is enough.
function correspondence(left: number[], right: number[]) {
  if (left.length !== right.length) return;
  const cells = new Map<string, number[]>();
  const cell = (v: number) => Math.floor(v / epsilon);
  const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
  for (let i = 0; i < left.length; i += 3) {
    const k = key(cell(left[i]), cell(left[i + 1]), cell(left[i + 2]));
    const bucket = cells.get(k) ?? [];
    bucket.push(i);
    cells.set(k, bucket);
  }
  const used = new Set<number>();
  const mapping: number[] = [];
  let largest = 0,
    budget = left.length * 32;
  for (let i = 0; i < right.length; i += 3) {
    const x = right[i],
      y = right[i + 1],
      z = right[i + 2];
    let at = -1,
      best = Infinity,
      tied = false;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const group = cells.get(key(cell(x) + dx, cell(y) + dy, cell(z) + dz));
          if (!group) continue;
          for (const j of group) {
            if (--budget < 0) throw Error('Too many coincident vertices to verify.');
            const d = Math.hypot(left[j] - x, left[j + 1] - y, left[j + 2] - z);
            if (d === best) tied = true;
            if (d < best) {
              best = d;
              at = j;
              tied = false;
            }
          }
        }
    if (tied || best > epsilon || used.has(at)) return;
    used.add(at);
    mapping.push(at / 3);
    largest = Math.max(largest, best);
  }
  return { mapping, largest };
}

function triangles(indices: number[], reversed = false) {
  const keys: string[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + (reversed ? 2 : 1)],
      c = indices[i + (reversed ? 1 : 2)];
    // Cyclic permutations leave the face normal unchanged.
    keys.push((a <= b && a <= c ? [a, b, c] : b <= c ? [b, c, a] : [c, a, b]).join(','));
  }
  return keys.sort().join('|');
}

export function surfaces(left: MvrMesh, right: MvrMesh, wrapped: boolean) {
  if (left.indices.length !== right.indices.length) return { issue: 'Triangle count changed' };
  const match = correspondence(left.vertices, right.vertices);
  if (!match) return { issue: 'World geometry or placement changed' };
  const faces = triangles(left.indices);
  const returned = right.indices.map((i) => match.mapping[i]);
  const reversed = faces !== triangles(returned);
  if (reversed && faces !== triangles(returned, true))
    return { issue: 'Triangle connectivity or winding changed' };
  const double = !!right.doubleSided;
  // Only the observed, single-body Spotlight conversion makes a whole-object
  // reversal harmless. A reversed single-sided face is a real rendering change.
  if (reversed && !(wrapped && double)) return { issue: 'Face winding reversed' };
  if (!!left.doubleSided !== double && !(wrapped && double)) return { issue: 'Surface sidedness changed' };
  return { largest: match.largest, reversed };
}

function scene(bytes: Uint8Array, root: Element) {
  const nodes = new Map<string, Element>();
  const { items, issues } = mvrObjects(root, (obj, node) => nodes.set(obj.id.toLowerCase(), node));
  const objects = new Map(items.map((o) => [o.id.toLowerCase(), o]));
  const models = readModels(bytes, new Set(items.flatMap((o) => o.parts.map((p) => p.file))));
  const decoded = new Map<string, MvrMesh | Error>();
  let remaining = maxTriangles * 10;
  function place(obj: MvrObject) {
    const parts = obj.parts.map(({ file, world }) => {
      if (!Object.hasOwn(models, file)) throw Error('Missing model or model over 12 MiB · ' + file);
      let mesh = decoded.get(file);
      if (!mesh) {
        if (remaining <= 0) throw Error('Expanded scenery exceeds 240,000 faces.');
        try {
          mesh = modelMesh(file, models[file]);
        } catch {
          mesh = Error('Cannot decode model · ' + file);
        }
        decoded.set(file, mesh);
      }
      if (mesh instanceof Error) throw mesh;
      remaining -= mesh.indices.length / 3;
      if (remaining < 0) throw Error('Expanded scenery exceeds 240,000 faces.');
      return { mesh, world };
    });
    return placeMesh(parts, { width: 0, height: 0, depth: 0 }, 0);
  }
  // Keep the child's own UUID primary when both files are native exports.
  const owners = new Map<string, number>();
  for (const group of Array.from(root.getElementsByTagNameNS('*', 'GroupObject'))) {
    const key = id(group);
    owners.set(key, (owners.get(key) ?? 0) + 1);
  }
  const wrappers = new Map<string, MvrObject>();
  if (vectorworks(root))
    for (const [key, node] of nodes) {
      const list = node.parentNode as Element,
        group = list.parentNode as Element;
      if (
        node.localName === 'SceneObject' &&
        node.getAttribute('name') === 'Geometry' &&
        group.localName === 'GroupObject' &&
        !group.getAttribute('name') &&
        owners.get(id(group)) === 1 &&
        children(list).length === 1 &&
        objects.get(key)!.parts.length === 1
      )
        wrappers.set(id(group), objects.get(key)!);
    }
  return { objects, nodes, wrappers, issues, place, models };
}

function ancestry(node: Element) {
  const route = [];
  for (let p = node.parentNode as Element; p && p.localName !== 'Layers'; p = p.parentNode as Element) {
    if (p.localName !== 'ChildList') route.push([p.localName, id(p), p.getAttribute('name')]);
  }
  return JSON.stringify(route);
}
const links = (o: MvrObject) => JSON.stringify(o.parts.map((p) => JSON.stringify(p.symbols ?? [])).sort());

// Preserve the identity of a reference even when two definitions have the
// same visible label or shape. Never evaluate a custom command.
function field(node: Element, name: string) {
  const items = children(node, name);
  if (items.length > 1) throw Error('Ambiguous MVR ' + name + ' field.');
  if (!items.length) return '';
  const child = items[0];
  if (child.attributes.length || children(child).length) {
    // Keep opaque nested settings intact, ignoring only inter-tag layout.
    return child.toString().replace(/>\s+</g, '><');
  }
  const value = child.textContent?.trim() ?? '';
  return name === 'Classing' || name === 'Position' ? value.toLowerCase() : value;
}
// Match only the observed Spotlight defaults. Extra commands or changed
// values need explicit review even on the first return from Vectorworks.
function spotlightDefaults(node: Element) {
  const list = children(node, 'CustomCommands')[0];
  if (!list || list.attributes.length) return false;
  const commands = children(list);
  if (commands.length !== 11) return false;
  const expected = new Set(['Yoke_Pan.Pan.Pan 1', 'Body_Tilt.Tilt.Tilt 1', 'Base_Zoom.Zoom.Zoom 1']);
  for (let n = 1; n <= 4; n++)
    for (const suffix of ['Rot', 'A'])
      expected.add(
        Array(3)
          .fill('Blade' + n + suffix)
          .join('.'),
      );
  for (const command of commands) {
    if (command.localName !== 'CustomCommand' || children(command).length || command.attributes.length)
      return false;
    const [key, value, extra] = (command.textContent ?? '').trim().split(',f ');
    if (!expected.delete(key) || extra !== undefined) return false;
    if (key === 'Base_Zoom.Zoom.Zoom 1') {
      if (!['0.000000', '35.200000', '50.000000', '52.000000'].includes(value)) return false;
    } else if (value !== '0.000000') return false;
  }
  return !expected.size;
}

function verifyMountSettings(source: Element, target: Element, issues: string[], notes: string[]) {
  const all = (root: Element) => Array.from(root.getElementsByTagNameNS('*', 'Fixture'));
  const returned = new Map(all(target).map((n) => [id(n), n]));
  const classNames = (root: Element) =>
    new Map(
      Array.from(root.getElementsByTagNameNS('*', 'Class')).map((n) => [id(n), n.getAttribute('name')]),
    );
  const fromClasses = classNames(source),
    toClasses = classNames(target);
  const converted = vectorworks(target) && !vectorworks(source);
  // Spotlight can bake a new parent into the coordinates of a focus mark.
  // A fixture's resolved aim alone would miss that change to the editable plot.
  const focus = (root: Element, side: string) => {
    const marks = new Map<string, Element>();
    for (const point of Array.from(root.getElementsByTagNameNS('*', 'FocusPoint'))) {
      const key = id(point);
      if (!key || marks.has(key)) issues.push(side + ' · missing or repeated FocusPoint UUID · ' + key);
      else marks.set(key, point);
    }
    return marks;
  };
  const before = focus(source, 'Sent'), after = focus(target, 'Returned');
  for (const [key, point] of before) {
    const next = after.get(key);
    const label = 'FocusPoint · ' + key + ' · ';
    if (!next) issues.push(label + 'missing');
    else if (ancestry(point) !== ancestry(next)) issues.push(label + 'Layer or parent group');
    else if (point.getAttribute('name') !== next.getAttribute('name')) issues.push(label + 'Name');
  }
  for (const key of after.keys()) if (!before.has(key)) issues.push('FocusPoint · ' + key + ' · added');
  let functions = 0,
    commands = 0;
  for (const x of all(source)) {
    const y = returned.get(id(x));
    if (!y) continue;
    const changes: string[] = [];
    if (ancestry(x) !== ancestry(y)) changes.push('Layer or parent group');
    const oldClass = field(x, 'Classing'),
      newClass = field(y, 'Classing');
    if (
      (oldClass !== newClass ||
        (newClass && !toClasses.has(newClass)) ||
        fromClasses.get(oldClass) !== toClasses.get(newClass)) &&
      !(converted && !oldClass && toClasses.get(newClass) === 'None')
    )
      changes.push('Class');
    for (const key of [
      'Position',
      'Function',
      'CastShadow',
      'DMXInvertPan',
      'DMXInvertTilt',
      'Mappings',
      'Protocols',
      'Connections',
      'CustomCommands',
    ]) {
      const left = field(x, key),
        right = field(y, key);
      if (left === right) continue;
      if (
        converted &&
        !left &&
        right === 'false' &&
        ['CastShadow', 'DMXInvertPan', 'DMXInvertTilt'].includes(key)
      )
        continue;
      if (converted && key === 'Function' && !right) functions++;
      else if (converted && key === 'CustomCommands' && !left && spotlightDefaults(y)) commands++;
      else changes.push(key);
    }
    if (changes.length) issues.push('Fixture · ' + id(x) + ' · ' + changes.join(', '));
  }
  if (functions) notes.push(functions + ' fixture Function labels omitted in the Vectorworks export.');
  if (commands)
    notes.push(commands + ' fixtures gained Vectorworks custom commands. Review them in the drawing.');
  const privateData = (root: Element) =>
    children(children(root, 'UserData')[0], 'Data').some(
      (el) => el.getAttribute('provider') === 'Open Ambilight',
    );
  if (privateData(source) && !privateData(target))
    notes.push('Studio metadata was removed. Keep the original show for grouping and programming.');
  return !!(commands || functions || (privateData(source) && !privateData(target)));
}

export function compareSceneReturns(
  sent: Uint8Array,
  source: Element,
  returned: Uint8Array,
  target: Element,
) {
  const a = scene(sent, source),
    b = scene(returned, target);
  const notes: string[] = [];
  const issues = [...a.issues.map((s) => 'Sent · ' + s), ...b.issues.map((s) => 'Returned · ' + s)];
  const settingsChanged = verifyMountSettings(source, target, issues, notes);
  const used = new Set<string>();
  let wrappedCount = 0,
    reversedCount = 0,
    faces = 0,
    largest = 0,
    repackaged = 0;
  const checked = new Map<string, boolean>();
  let byteBudget = 192 * 1024 * 1024;
  for (const [key, x] of a.objects) {
    const y = b.objects.get(key) ?? b.wrappers.get(key);
    const context = x.kind + ' · ' + x.name + ' · ' + key + ' · ';
    if (!y || used.has(y.id)) {
      issues.push(context + 'Missing or ambiguous object');
      continue;
    }
    used.add(y.id);
    const wrapped = key !== y.id.toLowerCase();
    const before = a.nodes.get(key)!;
    const after = b.nodes.get(y.id.toLowerCase())!;
    const changes: string[] = [];
    if (wrapped) wrappedCount++;
    if (x.kind !== y.kind) changes.push('Object type');
    if (!wrapped && before.getAttribute('name') !== after.getAttribute('name')) changes.push('Object name');
    if (ancestry(before) !== ancestry(wrapped ? (after.parentNode!.parentNode as Element) : after))
      changes.push('Layer or parent group');
    if (
      (x.category !== y.category || field(before, 'Classing') !== field(after, 'Classing')) &&
      !(wrapped && !field(before, 'Classing') && y.category === 'None')
    )
      changes.push('Class');
    for (const name of ['Position', 'Function', 'GDTFSpec', 'GDTFMode', 'Connections', 'Mappings', 'Sources'])
      if (field(before, name) !== field(after, name)) changes.push(name);
    if (links(x) !== links(y)) changes.push('Symbol definition links');
    try {
      const left = a.place(x),
        right = b.place(y);
      const diff = surfaces(left, right, wrapped);
      if (diff.issue) changes.push(diff.issue);
      else {
        faces += left.indices.length / 3;
        if (diff.reversed) reversedCount++;
        largest = Math.max(largest, diff.largest!);
        if (
          x.parts.some((part, i) => {
            const other = y.parts[i];
            if (!other || part.file !== other.file) return true;
            if (!checked.has(part.file)) {
              const one = a.models[part.file],
                two = b.models[part.file];
              byteBudget -= one.length;
              if (byteBudget < 0) throw Error('Too many repeated model comparisons.');
              checked.set(part.file, one.length === two.length && one.every((n, j) => n === two[j]));
            }
            return !checked.get(part.file);
          })
        )
          repackaged++;
      }
    } catch (err) {
      changes.push(err instanceof Error ? err.message : 'Unable to verify geometry');
    }
    if (changes.length) issues.push(context + changes.join(', '));
  }
  for (const obj of b.objects.values())
    if (!used.has(obj.id)) issues.push(obj.kind + ' · ' + obj.name + ' · ' + obj.id + ' · Unexpected object');
  if (wrappedCount)
    notes.push(
      wrappedCount + ' Vectorworks groups retain original object UUIDs. Check replaced object names.',
    );
  if (reversedCount)
    notes.push(reversedCount + ' wrapped meshes have uniformly reversed winding and double-sided faces.');
  if (repackaged)
    notes.push(
      repackaged + ' objects reference renamed or rewritten models. Materials and textures require review.',
    );
  if (faces && (wrappedCount || repackaged || !source.getElementsByTagNameNS('*', 'Fixture').length))
    notes.push(
      faces +
        ' world triangle' +
        (faces === 1 ? '' : 's') +
        ' matched. Maximum vertex difference ' +
        (largest * 1000).toFixed(6) +
        ' mm.',
    );
  return {
    expected: a.objects.size,
    returned: b.objects.size,
    issues,
    notes,
    requiresReview: !!(settingsChanged || repackaged || reversedCount || wrappedCount),
  };
}
