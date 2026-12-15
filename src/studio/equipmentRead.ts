/** Read physical shapes only, separately from channels and patch authorization.
 * GDTF tables 32–36 and 48, https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md
 */
import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { unzipSync } from 'fflate';
import { checksumReader, verify } from './mvrArchive';
import { equipmentMesh } from './equipmentMesh';
import { readGdtfModes } from './fixtureImport';
import type { EquipmentBody as Equipment, EquipmentPart, Vector3 } from './equipment';

const MiB = 1024 * 1024;
type Joint = EquipmentPart['joint'];
type Shape = Pick<EquipmentPart, 'source' | 'vertices' | 'indices' | 'doubleSided'>;
const attr = (n: Element, k: string) => n.getAttribute(k)?.trim() ?? '';
function children(n: Element | undefined, tag?: string) {
  const out: Element[] = [];
  for (let node = n?.firstChild; node; node = node.nextSibling)
    if (node.nodeType === 1 && (!tag || (node as Element).localName === tag)) out.push(node as Element);
  return out;
}
function section(n: Element, tag: string, optional = false) {
  const found = children(n, tag);
  if (found.length !== 1 && !(optional && !found.length))
    throw Error('Expected one GDTF ' + tag + ' section.');
  return found[0];
}
function named(nodes: Element[], label: string, limit: number) {
  if (nodes.length > limit) throw Error('Too many GDTF ' + label + ' entries.');
  const map = new Map<string, Element>();
  for (const n of nodes) {
    const name = attr(n, 'Name');
    if (!name || name.length > 256 || map.has(name))
      throw Error('Missing, long or duplicate GDTF ' + label + ' name.');
    map.set(name, n);
  }
  return map;
}

// Read the directory once, then selectively inflate only referenced 3D files.
// Never request media, scripts or resources from outside the fixture bundle.
function description(bytes: Uint8Array) {
  if (bytes.length < 22 || bytes.length > 128 * MiB) throw Error('Choose a GDTF archive up to 128 MiB.');
  const checksum = checksumReader(bytes);
  const directory = new Map<string, { name: string; originalSize: number; crc: number }>();
  const key = (name: string) => name.normalize('NFC').toLowerCase();
  const file = 'description.xml';
  const raw = unzipSync(bytes, {
    filter: ({ name, compression, size, originalSize }) => {
      if (
        directory.size >= 4096 ||
        !name ||
        name.length > 512 ||
        name.includes('\\') ||
        name.startsWith('/') ||
        /[\x00-\x1f\ufffd]/.test(name) ||
        name.split('/').some((p) => p === '.' || p === '..')
      )
        throw Error('Invalid GDTF file list.');
      if (directory.has(key(name))) throw Error('Duplicate GDTF file name.');
      if (!Number.isSafeInteger(originalSize) || (compression === 0 && size !== originalSize))
        throw Error('Invalid GDTF resource size.');
      directory.set(key(name), { name, originalSize, crc: checksum() });
      if (name !== file) return false;
      if (!originalSize || originalSize > 12 * MiB || size > 12 * MiB)
        throw Error('Expected a GDTF description up to 12 MiB.');
      return true;
    },
  })[file];
  if (!raw) throw Error('No description.xml in the GDTF archive.');
  verify(file, raw, directory.get(file)!);
  // Older profiles use one C-string terminator after the closing tag.
  const source = new TextDecoder('utf-8', { fatal: true }).decode(
    raw.at(-1) === 0 ? raw.subarray(0, -1) : raw,
  );
  if (/\0|<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) throw Error('Unsupported GDTF XML document.');
  let tags = 0;
  for (let i = source.indexOf('<'); i !== -1; i = source.indexOf('<', i + 1))
    if (++tags > 220000) throw Error('GDTF description too complex.');
  const root = new DOMParser({ locator: false, onError: onWarningStopParsing }).parseFromString(
    source,
    'application/xml',
  ).documentElement;
  if (root?.localName !== 'GDTF') throw Error('Expected GDTF XML.');
  const fixture = section(root, 'FixtureType');
  const modes = named(children(section(fixture, 'DMXModes'), 'DMXMode'), 'mode', 128);
  if (!modes.size) throw Error('No GDTF modes found.');
  function resource(base: string) {
    if (!base) return;
    if (base.length > 256 || /[\\/:*?"<>|\x00-\x1f]/.test(base) || base === '.' || base === '..')
      throw Error('Expected a local GDTF model name.');
    for (const suffix of ['', '_low', '_high']) {
      for (const format of ['glb', '3ds'] as const) {
        const path = 'models/' + (format === 'glb' ? 'gltf' : '3ds') + suffix + '/' + base + '.' + format;
        const entry = directory.get(key(path));
        if (entry) return { name: entry.name, format };
      }
    }
  }
  function load(names: Set<string>) {
    let size = 0;
    for (const name of names) {
      const { originalSize } = directory.get(key(name))!;
      if (!originalSize || originalSize > 12 * MiB || (size += originalSize) > 32 * MiB)
        throw Error('Choose up to 32 MiB of fixture models, 12 MiB each.');
    }
    if (!names.size) return {};
    const files = unzipSync(bytes, { filter: ({ name }) => names.has(name) });
    for (const name of names) verify(name, files[name], directory.get(key(name))!);
    return files;
  }
  return { fixture, modes, resource, load };
}

export function listEquipmentModes(bytes: Uint8Array): string[] {
  return [...description(bytes).modes.keys()];
}

const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
function measure(n: Element, key: string, fallback: number, max = 100) {
  if (!n.hasAttribute(key)) return fallback;
  const raw = attr(n, key);
  const v = Number(raw);
  if (!numeric.test(raw) || !(v >= 0 && v <= max)) throw Error('Invalid GDTF ' + key + '.');
  return v;
}
// Stored row-major. Each world transform maps a local column vector into
// the root frame. Translation belongs in the last column, in metres.
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function determinant(m: number[]) {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8])
  );
}
function transform(parent: number[], node: Element) {
  const value = attr(node, 'Position');
  if (!value && !node.hasAttribute('Position')) return parent;
  if (value.length > 1024 || !/^(?:\{[^{}]+\}\s*){4}$/.test(value)) throw Error('Malformed GDTF position.');
  const local = Array.from(value.matchAll(/\{([^{}]+)\}/g), (r) => {
    const row = r[1].split(',').map((s) => s.trim());
    if (row.length !== 4 || !row.every((v) => numeric.test(v))) throw Error('Malformed GDTF position row.');
    return row.map(Number);
  }).flat();
  if (local[12] !== 0 || local[13] !== 0 || local[14] !== 0 || local[15] !== 1)
    throw Error('Expected an affine GDTF position.');
  const m = parent.map((_, i) => {
    const k = i % 4,
      j = i - k;
    return (
      parent[j] * local[k] +
      parent[j + 1] * local[k + 4] +
      parent[j + 2] * local[k + 8] +
      parent[j + 3] * local[k + 12]
    );
  });
  if (!m.every((n) => Math.abs(n) <= 100) || Math.abs(determinant(m)) < 1e-10)
    throw Error('Singular or out-of-range GDTF position.');
  return m;
}
const origin = (m: number[]): Vector3 => [m[3], m[7], m[11]];
function direction(m: number[], axis: number, sign = 1): Vector3 {
  const k = sign / Math.hypot(m[axis], m[axis + 4], m[axis + 8]);
  return [m[axis] * k || 0, m[axis + 4] * k || 0, m[axis + 8] * k || 0];
}

function placed(shape: Shape, m: number[]): Shape {
  const vertices: number[] = [];
  for (let i = 0; i < shape.vertices.length; i += 3) {
    const a = shape.vertices[i],
      b = shape.vertices[i + 1],
      c = shape.vertices[i + 2];
    for (let j = 0; j < 12; j += 4) {
      const v = m[j] * a + m[j + 1] * b + m[j + 2] * c + m[j + 3];
      if (!(Math.abs(v) <= 100)) throw Error('Fixture part outside the supported 100 m volume.');
      vertices.push(v);
    }
  }
  // Shared instances can reuse a topology unless their handedness changed.
  const mirrored = determinant(m) < 0;
  const indices = mirrored
    ? shape.indices.map((k, i, a) => (i % 3 === 0 ? k : a[i % 3 === 1 ? i + 1 : i - 1]))
    : shape.indices;
  return { ...shape, vertices, indices };
}

// Original primitive approximations. Model dimensions are always in metres.
// For a base or yoke the suspension point is at the top, unlike a bare cube.
function primitive(kind: string, [x, y, z]: Vector3): Shape {
  const vertices: number[] = [],
    indices: number[] = [];
  function box(w: number, d: number, h: number, cx = 0, cz = 0) {
    const base = vertices.length / 3;
    for (const dz of [-h / 2, h / 2])
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        vertices.push(cx + (a * w) / 2, (b * d) / 2, cz + dz);
    for (const i of [
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4,
      7,
    ])
      indices.push(base + i);
  }
  if (kind === 'Yoke') {
    box(x, y, z * 0.22, 0, -z * 0.11);
    for (const side of [-1, 1]) box(x * 0.11, y * 0.5, z * 0.78, side * x * 0.445, -z * 0.61);
  } else if (['Cylinder', 'Sphere', 'Head', 'Conventional', 'Conventional1_1'].includes(kind)) {
    const n = 16;
    const barrel = kind === 'Head' || kind.startsWith('Conventional');
    const rings =
      kind === 'Sphere'
        ? Array.from({ length: 7 }, (_, i) => [
            Math.sin(((i - 3) * Math.PI) / 8),
            Math.cos(((i - 3) * Math.PI) / 8),
          ])
        : barrel
          ? [
              [-0.68, 0.66],
              [-1, 0.7],
              [-1, 0.78],
              [-0.75, 1],
              [0.5, 1],
              [1, 0.7],
            ]
          : [
              [-1, 1],
              [1, 1],
            ];
    for (const [h, r] of rings)
      for (let i = 0; i < n; i++) {
        const t = (i * Math.PI * 2) / n;
        vertices.push((Math.cos(t) * x * r) / 2, (Math.sin(t) * y * r) / 2, (h * z) / 2);
      }
    const bottom = vertices.length / 3,
      top = bottom + 1;
    vertices.push(0, 0, barrel ? -z * 0.34 : -z / 2, 0, 0, z / 2);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(bottom, j, i, top, bottom - n + i, bottom - n + j);
      for (let k = 0; k < bottom - n; k += n)
        indices.push(k + i, k + j, k + n + j, k + i, k + n + j, k + n + i);
    }
  } else box(x, y, z, 0, kind === 'Base' || kind === 'Base1_1' ? -z / 2 : 0);
  return { vertices, indices, source: 'primitive' };
}

const geometryTags = new Set(
  (
    'Geometry Axis FilterBeam FilterColor FilterGobo FilterShaper Beam MediaServerLayer ' +
    'MediaServerCamera MediaServerMaster Display GeometryReference Laser WiringObject Inventory Structure Support Magnet'
  ).split(' '),
);
type Item = {
  node: Element;
  name: string;
  model: string;
  matrix: number[];
  parent?: Item;
  joint: Joint;
  axis?: 'pan' | 'tilt';
  reference?: Element;
};

// Cross-check one-level referenced cells against the DMX reader's assignments.
// The model can still be displayed without a compatible DMX patch. Never replace
// a missing or conflicting channel identity with a traversal index.
function cellAssignments(
  bytes: Uint8Array,
  mode: string,
  channels: Element,
  items: Item[],
  warn: (s: string) => void,
) {
  const out = new Map<string, number>();
  const targets = items.filter((i) => i.node.localName === 'Beam' && i.reference);
  if (!channels || targets.length < 2) return out;
  const warnUnmatched = () => warn('Some emitter cells lack a verified patch. They use the fixture color.');
  try {
    const p = readGdtfModes(bytes).find((m) => m.name === mode)?.profile;
    if (!p?.fidelity || p.cells < 2) {
      if (!p) warnUnmatched();
      return out;
    }
    const physical = new Map<number, { instance: string; geometry: string; attribute: string }>();
    for (const c of p.fidelity.channels) if (c.instance && c.offsets.length) physical.set(c.offsets[0], c);
    const controls = new Map<string, { offset: number; attribute: string }[]>();
    for (const ch of children(channels, 'DMXChannel')) {
      const geometry = attr(ch, 'Geometry');
      const offset = Number(attr(ch, 'Offset').split(',')[0]);
      if (!offset) continue;
      const logical = children(ch, 'LogicalChannel');
      if (logical.length !== 1) continue;
      const attribute = attr(logical[0], 'Attribute');
      if (!/^(?:ColorAdd_[RGBW]|ColorRGB_(?:Red|Green|Blue)|Dimmer)$/.test(attribute)) continue;
      if (!controls.has(geometry)) controls.set(geometry, []);
      controls.get(geometry)!.push({ offset, attribute });
    }
    for (const item of targets) {
      const ref = item.reference!;
      const breaks = children(ref, 'Break');
      if (breaks.length !== 1 || !['1', ''].includes(attr(breaks[0], 'DMXBreak'))) continue;
      const base = Number(/^(?:0*1\.)?(\d+)$/.exec(attr(breaks[0], 'DMXOffset'))?.[1]);
      if (!(base >= 1 && base <= 512)) continue;
      const geometry = attr(item.node, 'Name'),
        instance = attr(ref, 'Name');
      const linked = controls.get(geometry);
      if (!linked?.length) continue;
      let cell: number | undefined;
      const verified = linked.every((c) => {
        const slot = base - 1 + c.offset;
        const identity = physical.get(slot),
          ch = p.channels[slot - 1];
        if (
          !identity ||
          identity.instance !== instance ||
          identity.geometry !== geometry ||
          identity.attribute !== c.attribute ||
          !ch?.cell ||
          ch.cell > p.cells ||
          (cell && ch.cell !== cell)
        )
          return false;
        cell = ch.cell;
        return true;
      });
      if (verified && cell) out.set(item.name, cell);
    }
    if (out.size !== targets.length) warnUnmatched();
  } catch {
    out.clear();
    warnUnmatched();
  }
  return out;
}

export function readEquipment(bytes: Uint8Array, mode: string): Equipment {
  const { fixture, modes, resource, load } = description(bytes);
  const active = modes.get(mode);
  if (!active) throw Error('No matching GDTF geometry mode.');
  const geometries = named(children(section(fixture, 'Geometries')), 'geometry', 1024);
  const start = geometries.get(attr(active, 'Geometry'));
  if (!start) throw Error('The GDTF mode does not identify a root geometry.');
  const models = named(children(section(fixture, 'Models', true), 'Model'), 'model', 1024);
  const result: Equipment = {
    name: (attr(fixture, 'Name') || attr(fixture, 'LongName') || 'GDTF fixture').slice(0, 256),
    mode,
    parts: [],
    beams: [],
    warnings: [],
  };
  const warnings = new Set<string>();
  function warn(text: string) {
    if (warnings.size < 24) warnings.add(text);
    else warnings.add('Additional geometry diagnostics omitted.');
  }

  // Some fixtures place their Pan/Tilt channels directly on Geometry nodes.
  // Never infer a hinge from the English spelling of the model or its name.
  const pan = new Set<string>(),
    tilt = new Set<string>();
  const channels = section(active, 'DMXChannels', true);
  for (const ch of children(channels, 'DMXChannel')) {
    const name = attr(ch, 'Geometry');
    for (const l of children(ch, 'LogicalChannel')) {
      const axis = attr(l, 'Attribute');
      if (axis !== 'Pan' && axis !== 'Tilt') continue;
      (axis === 'Pan' ? pan : tilt).add(name);
      if (!attr(ch, 'Offset') || attr(ch, 'Offset') === 'None')
        warn(axis + ' has no DMX offset. Treat it as a manual adjustment.');
    }
  }

  const items: Item[] = [];
  const chain = new Set<Element>();
  const paths = new Set<string>();
  let visits = 0,
    edges = 0;
  function traverse(
    node: Element,
    depth: number,
    parent?: Item,
    base = identity,
    label = '',
    override = '',
    reference?: Element,
  ) {
    if (++visits > 8192 || depth > 64) throw Error('Geometry references exceed the GDTF complexity limit.');
    const tag = node.localName ?? '';
    if (!geometryTags.has(tag)) {
      warn('An unrecognized geometry type was omitted.');
      return;
    }
    if (chain.has(node)) throw Error('Cyclic GDTF geometry reference.');
    chain.add(node);
    const name = attr(node, 'Name');
    if (!name || name.length > 256) throw Error('Invalid GDTF geometry name.');
    const matrix = transform(base, node);
    const model = override || attr(node, 'Model');
    const path = label ? label + ' / ' + name : name;
    if (path.length > 768) throw Error('GDTF reference name too long.');
    if (tag === 'GeometryReference') {
      const target = geometries.get(attr(node, 'Geometry'));
      if (!target) throw Error('Unresolved GDTF geometry reference.');
      if (pan.has(name) || tilt.has(name)) warn('Motor channels on geometry references stay at rest.');
      traverse(target, depth + 1, parent, matrix, path, model, label ? undefined : node);
    } else {
      if (paths.has(path)) throw Error('Duplicate geometry name in the selected GDTF mode.');
      paths.add(path);
      const item: Item = { node, name: path, matrix, model, parent, joint: 'fixed', reference };
      items.push(item);
      if (tag === 'Laser') warn('Specialist emitter omitted. Only passive geometry can be inspected.');
      const nodes = children(node);
      if ((edges += nodes.length) > 16384) throw Error('GDTF geometry contains too many links.');
      for (const child of nodes) {
        if (['Protocol', 'PinPatch', 'Break'].includes(child.localName ?? '')) continue;
        traverse(child, depth + 1, item, matrix, label, '', reference);
      }
    }
    chain.delete(node);
  }
  traverse(start, 0);
  function hinge(names: Set<string>, axis: 'pan' | 'tilt') {
    const targets = items.filter((i) => names.has(attr(i.node, 'Name')));
    if (names.size === 1 && targets.length === 1) return targets[0];
    if (names.size) warn('Multiple or unresolved ' + axis + ' pivots stay at rest.');
  }
  const yaw = hinge(pan, 'pan'),
    pitch = hinge(tilt, 'tilt');
  const descendant = (child: Item, ancestor: Item) => {
    for (let n = child.parent; n; n = n.parent) if (n === ancestor) return true;
    return false;
  };
  if (yaw && pitch && !descendant(pitch, yaw)) {
    warn('Pan and tilt need separate nested pivots. Showing the fixed assembly.');
  } else {
    if (yaw) {
      result.pan = { origin: origin(yaw.matrix), axis: direction(yaw.matrix, 2) };
      yaw.axis = 'pan';
    }
    if (pitch) {
      result.tilt = { origin: origin(pitch.matrix), axis: direction(pitch.matrix, 0) };
      pitch.axis = 'tilt';
    }
  }

  const requests = new Map<string, ReturnType<typeof resource>>();
  const files = new Set<string>();
  for (const item of items) {
    item.joint = item.axis ?? item.parent?.joint ?? 'fixed';
    const { model } = item;
    if (!model || requests.has(model)) continue;
    const ref = models.get(model);
    if (!ref) throw Error('GDTF geometry refers to an unknown model.');
    const path = resource(attr(ref, 'File'));
    if (path) files.add(path.name);
    requests.set(model, path);
  }
  const blobs = load(files);
  const shapes = new Map<string, Shape | null>();
  const embedded = new Map<string, Shape>();
  let decodeBytes = 0;
  function getShape(name: string) {
    if (shapes.has(name)) return shapes.get(name);
    const ref = models.get(name)!;
    const dims: Vector3 = [measure(ref, 'Length', 0), measure(ref, 'Width', 0), measure(ref, 'Height', 0)];
    const file = requests.get(name);
    let shape: Shape | null = null;
    if (file) {
      // A single file can be referred to by many model aliases. Sharing
      // geometry should not allow repeated decoding past the shape budget.
      const key = JSON.stringify([file.name, dims]);
      shape = embedded.get(key) ?? null;
      if (!shape) {
        if ((decodeBytes += blobs[file.name].length) > 32 * MiB)
          throw Error('Too many differently scaled fixture models.');
        shape = { source: file.format, ...equipmentMesh(blobs[file.name], file.format, dims) };
        embedded.set(key, shape);
      }
      if (dims.includes(0)) warn('Some model dimensions use embedded mesh extents.');
    } else {
      const kind = attr(ref, 'PrimitiveType');
      if (attr(ref, 'File')) warn('One or more referenced 3D files are absent.');
      if (dims.includes(0)) warn('A part with missing dimensions was omitted.');
      else {
        if (!['Cube', 'Sphere', 'Cylinder'].includes(kind)) warn('Some shapes are approximate primitives.');
        shape = primitive(kind, dims);
      }
    }
    shapes.set(name, shape);
    return shape;
  }

  const cells = cellAssignments(bytes, mode, channels, items, warn);
  let count = 0;
  for (const { node, name, model, matrix, joint } of items) {
    if (node.localName === 'Beam') {
      if (result.beams.length >= 1024) throw Error('More than 1,024 fixture emitters.');
      const type = attr(node, 'BeamType') || 'Wash';
      const glow = type === 'None' || type === 'Glow';
      if (!['None', 'Glow', 'Spot', 'Rectangle', 'PC', 'Wash', 'Fresnel'].includes(type))
        warn('Unrecognized beam type. Its aperture is approximate.');
      if (type === 'Rectangle') warn('Rectangular projection is shown as a circular aperture.');
      const angle = measure(node, 'BeamAngle', 25, 360);
      const sx = Math.hypot(matrix[0], matrix[4], matrix[8]),
        sy = Math.hypot(matrix[1], matrix[5], matrix[9]);
      if (Math.abs(sx - sy) > 0.0001) warn('Non-uniform lens scaling is shown by its larger diameter.');
      const radius = measure(node, 'BeamRadius', 0.05) * Math.max(sx, sy);
      if (radius > 100) throw Error('GDTF beam radius out of range.');
      result.beams.push({
        name,
        origin: origin(matrix),
        direction: direction(matrix, 2, -1),
        joint,
        radius,
        angle,
        ...(glow ? { glow } : {}),
        ...(cells.has(name) ? { cell: cells.get(name) } : {}),
      });
      // The renderer provides the lens. Keep rectangular cells and custom
      // artwork without duplicating thin cylindrical apertures.
      if (model && !requests.get(model) && attr(models.get(model)!, 'PrimitiveType') === 'Cylinder') continue;
    }
    if (!model) continue;
    const shape = getShape(model);
    if (!shape) continue;
    if ((count += shape.indices.length / 3) > 48000 || result.parts.length >= 1024)
      throw Error('Fixture geometry exceeds 48,000 triangles or 1,024 parts.');
    result.parts.push({ name, joint, ...placed(shape, matrix) });
  }
  if (!result.parts.length && !result.beams.length)
    throw Error('No usable GDTF geometry found in this mode.');
  if (!result.parts.length) warn('The profile contains emitter positions only.');
  if (!result.beams.length) warn('No beam geometry is defined for this mode.');
  result.warnings = [...warnings];
  return result;
}
