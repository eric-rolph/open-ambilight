import { v5 } from 'uuid';
import { kinds, validateRig, validateShow, type Fixture, type Show } from './model';
import { stableUuid } from './mvr';
import { origin, triangles, validateSet } from './scenic';
import { maxCadBytes } from './scenicCad';

// Right-handed glTF metres, as in scenicCad. Front left is the origin,
// elevation is +Y, upstage is -Z. Blender's default Y Up conversion is reversible.
const magic = 0x46546c67,
  jsonChunk = 0x4e4f534a,
  binChunk = 0x004e4942;
const stageName = 'OA Stage Reference';
type Vec = [number, number, number];
function plan(show: Show) {
  const { width, height, depth, mvrFloorMm } = show.venue;
  validateRig(show.fixtures, show.venue);
  if (!show.fixtures.length) throw Error('Choose a stage with fixtures.');
  validateSet(show.set ?? [], show.venue);
  const lamps = show.fixtures.map((f, i) => ({
    f,
    i,
    id: stableUuid(f.id).toLowerCase(),
    position: [f.x * width, (1 - f.y) * height, -f.depth * depth] as Vec,
  }));
  if (new Set(lamps.map((l) => l.id)).size !== lamps.length)
    throw Error('Resolve duplicate fixture identities before 3D exchange.');
  const layout = lamps
    .map(({ id, f, position }) => [
      id,
      ...position,
      f.kind,
      f.width,
      f.height,
      f.rotation,
      f.dmxUniverse,
      f.dmxChannel,
      f.profile,
      f.personality?.manufacturer,
      f.personality?.name,
      f.personality?.mode,
    ])
    .sort();
  const key =
    'oa-rig-' +
    v5(JSON.stringify([width, height, depth, mvrFloorMm, layout]), '4887acb7-e600-46c5-b154-71f6a058ebbc');
  return { lamps, key, width, height, depth };
}

// Low-poly symbols use illustrative dimensions. Build each kind once.
// The local origin is the editable mounting point, not a vertex centroid.
function box(points: number[], x: number, y: number, z: number, w: number, h: number, d: number, angle = 0) {
  const a = Math.cos(angle),
    b = Math.sin(angle);
  const corners = Array.from({ length: 8 }, (_, i) => {
    const dx = ((i & 1 ? 1 : -1) * w) / 2,
      dy = ((i & 2 ? 1 : -1) * h) / 2;
    return [x + a * dx - b * dy, y + b * dx + a * dy, z + ((i & 4 ? 1 : -1) * d) / 2];
  });
  for (const [i, j, k, l] of [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ])
    points.push(...corners[i], ...corners[j], ...corners[k], ...corners[k], ...corners[l], ...corners[i]);
}
function symbol(kind: Fixture['kind']) {
  const body: number[] = [],
    face: number[] = [];
  const segment = (a: number, b: number, c: number, d: number) => {
    const x = (a + c) / 2,
      y = (b + d) / 2,
      w = Math.hypot(c - a, d - b),
      angle = Math.atan2(d - b, c - a);
    box(body, x, y, 0, w, 0.054, 0.045, angle);
    box(face, x, y, 0.024, w, 0.032, 0.005, angle);
  };
  switch (kind) {
    case 'spot':
    case 'moving_head': {
      const head = kind === 'moving_head',
        y = head ? -0.35 : -0.15,
        r = head ? 0.158 : 0.103;
      box(body, 0, -0.042, 0, head ? 0.48 : 0.2, 0.084, 0.24);
      if (head) for (const s of [-1, 1]) box(body, s * 0.2, -0.23, 0, 0.054, 0.33, 0.106);
      // Faceted cylindrical housing and separate front lens.
      for (let i = 0; i < 16; i++) {
        const at = (j: number, z: number) => [
          Math.cos((j * Math.PI) / 8) * r,
          y + Math.sin((j * Math.PI) / 8) * r,
          z,
        ];
        const a = at(i, -0.17),
          b = at(i + 1, -0.17),
          c = at(i + 1, 0.17),
          d = at(i, 0.17);
        body.push(...a, ...b, ...c, ...a, ...c, ...d, 0, y, -0.17, ...b, ...a);
        face.push(0, y, 0.17, ...d, ...c);
      }
      break;
    }
    case 'strip':
    case 'pathway':
      segment(-0.5, 0, 0.5, 0);
      break;
    case 'ring':
    case 'arch': {
      const n = kind === 'ring' ? 24 : 12;
      for (let i = 0; i < n; i++) {
        const a = (i * Math.PI) / 12,
          b = ((i + 1) * Math.PI) / 12;
        segment(0.5 * Math.cos(a), 0.5 * Math.sin(a), 0.5 * Math.cos(b), 0.5 * Math.sin(b));
      }
      break;
    }
    case 'gable':
    case 'tree':
      segment(-0.5, -0.5, 0, 0.5);
      segment(0, 0.5, 0.5, -0.5);
      if (kind === 'tree') segment(-0.5, -0.5, 0.5, -0.5);
      break;
    case 'window':
      for (const sign of [-0.5, 0.5]) {
        segment(-0.5, sign, 0.5, sign);
        segment(sign, -0.5, sign, 0.5);
      }
      break;
    case 'matrix':
      box(body, 0, 0, 0, 1, 1, 0.07);
      for (let x = -1; x <= 1; x++)
        for (let y = -1; y <= 1; y++) box(face, x * 0.32, y * 0.32, 0.04, 0.29, 0.29, 0.014);
  }
  return [body, face];
}

function scenery(show: Show) {
  const { width, depth } = show.venue;
  const points: number[] = [];
  box(points, width / 2, -0.052, -depth / 2, width, 0.1, depth);
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  for (const p of show.set ?? []) {
    const center = origin(p, show.venue, fixtures);
    if (!center) throw Error('Relink or detach ' + p.name + ' before exporting.');
    triangles(p, center, (a, b, c) => {
      for (const [x, y, z] of [a, c, b]) points.push(x, y, -z);
    });
  }
  return points;
}

export function exportFixturePlot(show: Show): ArrayBuffer {
  const { lamps, key, width, height } = plan(show);
  const chunks: Float32Array[] = [],
    bufferViews: object[] = [],
    accessors: object[] = [],
    meshes: object[] = [];
  let size = 0;
  const mesh = (name: string, parts: number[][], material = 0) => {
    const primitives = parts.map((points, i) => {
      const pos = new Float32Array(points);
      const min = [Infinity, Infinity, Infinity],
        max = min.map((x) => -x);
      pos.forEach((v, j) => {
        min[j % 3] = Math.min(min[j % 3], v);
        max[j % 3] = Math.max(max[j % 3], v);
      });
      chunks.push(pos);
      const id = bufferViews.length;
      bufferViews.push({ buffer: 0, byteOffset: size, byteLength: pos.byteLength, target: 34962 });
      size += pos.byteLength;
      accessors.push({ bufferView: id, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max });
      return { attributes: { POSITION: id }, material: material + i };
    });
    return meshes.push({ name, primitives }) - 1;
  };
  const shared = new Map<string, number>();
  const nodes: object[] = lamps.map(({ f, i, id, position }) => {
    if (!shared.has(f.kind)) shared.set(f.kind, mesh(kinds[f.kind], symbol(f.kind)));
    const angle = (-f.rotation * Math.PI) / 360;
    const scaled = f.kind !== 'moving_head' && f.kind !== 'spot';
    return {
      name: '#' + (i + 1) + ' · ' + f.name + ' · U' + f.dmxUniverse + '/' + f.dmxChannel,
      mesh: shared.get(f.kind),
      translation: position,
      rotation: angle ? [0, 0, Math.sin(angle), Math.cos(angle)] : undefined,
      scale: scaled
        ? [f.width * width, ['strip', 'pathway'].includes(f.kind) ? 1 : f.height * height, 1]
        : undefined,
      extras: { oaMount: id, oaRig: key },
    };
  });
  nodes.push({ name: stageName, mesh: mesh(stageName, [scenery(show)], 2), extras: { oaFrame: key } });
  const materials = [
    { name: 'Housing', rgb: [0.055, 0.092, 0.15] },
    { name: 'Emitter', rgb: [0.21, 0.78, 0.93] },
    { name: 'Stage', rgb: [0.18, 0.21, 0.28] },
  ].map(({ name, rgb }) => ({
    name,
    doubleSided: true,
    pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0.12, roughnessFactor: 0.73 },
  }));
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: '2.0', generator: 'Open Ambilight fixture plot' },
      scene: 0,
      scenes: [{ name: 'Mounts', nodes: nodes.map((_, i) => i) }],
      nodes,
      meshes,
      materials,
      accessors,
      bufferViews,
      buffers: [{ byteLength: size }],
    }),
  );
  const n = (json.length + 3) & ~3;
  if (28 + n + size > maxCadBytes) throw Error('Export fewer fixtures. GLB exceeds 12 MiB.');
  const bytes = new Uint8Array(28 + n + size),
    view = new DataView(bytes.buffer);
  [magic, 2, bytes.length, n, jsonChunk].forEach((v, i) => view.setUint32(i * 4, v, true));
  bytes.fill(32, 20, n + 20);
  bytes.set(json, 20);
  view.setUint32(n + 20, size, true);
  view.setUint32(n + 24, binChunk, true);
  let offset = n + 28;
  for (const chunk of chunks) {
    for (const v of chunk) {
      view.setFloat32(offset, v, true);
      offset += 4;
    }
  }
  return bytes.buffer;
}

function check(
  ok: unknown,
  reason = 'Invalid GLB. Keep one static scene with embedded triangle meshes.',
): asserts ok {
  if (!ok) throw Error(reason);
}
function jsonText(buf: ArrayBuffer) {
  check(buf.byteLength >= 28 && buf.byteLength <= maxCadBytes, 'Choose a fixture GLB up to 12 MiB.');
  const view = new DataView(buf);
  const n = view.getUint32(12, true);
  check(
    view.getUint32(0, true) === magic &&
      view.getUint32(4, true) === 2 &&
      view.getUint32(8, true) === buf.byteLength &&
      view.getUint32(16, true) === jsonChunk &&
      n > 0 &&
      n % 4 === 0 &&
      n + 28 < buf.byteLength &&
      buf.byteLength % 4 === 0 &&
      view.getUint32(n + 24, true) === binChunk &&
      view.getUint32(n + 20, true) === buf.byteLength - 28 - n,
  );
  return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buf, 20, n));
}

/** Route a tagged plot, including a Blender file stripped of its custom properties,
 * to mount review. Ordinary scenic GLBs still follow the existing CAD import path. */
export function isFixturePlot(buf: ArrayBuffer) {
  return /"oa(?:Rig|Mount|Frame)"\s*:|OA Stage Reference|Open Ambilight fixture plot/.test(jsonText(buf));
}

// JSON.parse alone silently accepts repeated keys. Scan before parsing so duplicate
// identifiers, shadowed transforms, links and excessive nesting cannot be overlooked.
function inspectJSON(text: string) {
  const stack: Set<string>[] = [];
  let keys = 0;
  let containers = 0;
  for (let i = 0; i < text.length; i++) {
    const t = text[i];
    if (t === '{' || t === '[') {
      check(stack.length < 48 && ++containers <= 150000);
      stack.push(new Set());
    } else if (t === '}' || t === ']') stack.pop();
    else if (t === '"') {
      const begin = i;
      while (++i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
      }
      check(i < text.length);
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] !== ':') continue;
      check(i - begin <= 256 && ++keys <= 350000);
      const key: string = JSON.parse(text.slice(begin, i + 1)),
        fields = stack.at(-1);
      check(fields && !fields.has(key), 'Duplicate GLB field.');
      fields.add(key);
      check(
        ![
          'uri',
          'extensions',
          'extensionsUsed',
          'extensionsRequired',
          'images',
          'textures',
          'animations',
          'skins',
          'skin',
          'weights',
          'targets',
          'sparse',
          '__proto__',
        ].includes(key),
        'Remove links, textures, animation, skins and extensions. Use a self-contained static GLB.',
      );
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Error('Invalid GLB scene description.');
  }
}
const index = (x: number, max: number) => Number.isSafeInteger(x) && x >= 0 && x < max;
function list<T>(v: T[], max = 32768): T[] {
  check(Array.isArray(v) && v.length > 0 && v.length <= max);
  return v;
}
function vector(v: number[], n: number) {
  check(Array.isArray(v) && v.length === n && v.every(Number.isFinite), 'Invalid GLB transform or vector.');
  return v;
}
type Node3 = {
  extras?: { oaMount?: string; oaRig?: string; oaFrame?: string };
  children?: number[];
  mesh?: number;
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  matrix?: number[];
};
type Document3 = {
  asset: { version: string };
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: Node3[];
  meshes: {
    primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[];
  }[];
  materials?: object[];
  buffers: { byteLength: number }[];
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    type: string;
    count: number;
    normalized?: boolean;
  }[];
};

// Compare actual local vertices to the bounds of the authored symbols.
// Apply Location / Set Origin can otherwise move a visible object to the origin
// without a corresponding change in where its mesh appears in an editor.
function bounds() {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  function include(k: number, v: number) {
    min[k] = Math.min(min[k], v);
    max[k] = Math.max(max[k], v);
  }
  return { include, values: () => [...min, ...max] };
}
function shape(parts: number[][]) {
  const b = bounds();
  for (const p of parts) p.forEach((v, i) => b.include(i % 3, Math.fround(v)));
  return b.values();
}

// No scene loader. Validate each shared accessor once, including Blender's
// indexed primitives. Mesh vertices never substitute for a fixture origin.
function checkMeshes(doc: Document3, buf: ArrayBuffer) {
  const length = list(doc.buffers, 1)[0].byteLength;
  const offset = new DataView(buf).getUint32(12, true) + 28;
  check(index(length, buf.byteLength - offset + 1) && buf.byteLength - offset - length < 4);
  const data = new DataView(buf, offset, length);
  for (const v of list(doc.bufferViews)) {
    const { byteOffset = 0, byteLength, byteStride } = v;
    check(
      v.buffer === 0 &&
        index(byteOffset, length) &&
        Number.isInteger(byteLength) &&
        index(byteLength - 1, length - byteOffset),
    );
    if (byteStride !== undefined) check(index(byteStride, 253) && byteStride >= 4 && byteStride % 4 === 0);
  }
  let samples = 0;
  const attrs = list(doc.accessors).map((a) => {
    const { bufferView, byteOffset = 0, componentType: t, type, count } = a;
    check(
      index(bufferView, doc.bufferViews.length) &&
        Number.isInteger(count) &&
        index(count - 1, 500000) &&
        (a.normalized === undefined || a.normalized === false),
    );
    const view = doc.bufferViews[bufferView];
    const n = ['SCALAR', 'VEC2', 'VEC3', 'VEC4'].indexOf(type) + 1,
      size = t === 5121 ? 1 : t === 5123 ? 2 : 4;
    check(n > 0 && (n === 1 ? [5121, 5123, 5125].includes(t) : t === 5126));
    const start = (view.byteOffset ?? 0) + byteOffset,
      step = view.byteStride ?? size * n;
    check(
      index(byteOffset, view.byteLength) &&
        start % size === 0 &&
        step >= n * size &&
        byteOffset + (count - 1) * step + n * size <= view.byteLength &&
        (samples += n * count) <= 4000000,
    );
    let max = -1;
    const extent = bounds();
    for (let i = 0; i < count; i++) {
      const at = start + step * i;
      if (n === 1) {
        max = Math.max(
          max,
          size === 1 ? data.getUint8(at) : size === 2 ? data.getUint16(at, true) : data.getUint32(at, true),
        );
      } else
        for (let k = 0; k < n; k++) {
          const value = data.getFloat32(at + k * 4, true);
          check(Number.isFinite(value));
          if (n === 3) extent.include(k, value);
        }
    }
    return { n, max, count, extent: extent.values() };
  });
  if (doc.materials !== undefined) list(doc.materials);
  return list(doc.meshes).map((m) => {
    const extent = bounds();
    for (const { attributes, indices, mode = 4, material } of list(m.primitives)) {
      check(mode === 4 && index(attributes?.POSITION, attrs.length));
      if (material !== undefined) check(index(material, doc.materials?.length ?? 0));
      const pos = attrs[attributes.POSITION];
      check(pos.n === 3);
      pos.extent.forEach((v, i) => extent.include(i % 3, v));
      for (const id of Object.values(attributes))
        check(index(id, attrs.length) && attrs[id].count === pos.count && attrs[id].n > 1);
      if (indices === undefined) check(pos.count % 3 === 0);
      else {
        check(index(indices, attrs.length));
        const idx = attrs[indices];
        check(idx.n === 1 && idx.count % 3 === 0 && idx.max < pos.count);
      }
    }
    return extent.values();
  });
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function local(node: Node3) {
  if (node.matrix !== undefined) {
    check(
      node.translation === undefined && node.rotation === undefined && node.scale === undefined,
      'Use either a GLB matrix or translation, rotation and scale.',
    );
    const m = vector(node.matrix, 16);
    check(m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1);
    for (const i of [0, 4, 8]) {
      const j = (i + 4) % 12;
      const len = (k: number) => Math.hypot(m[k], m[k + 1], m[k + 2]);
      const dot = m[i] * m[j] + m[i + 1] * m[j + 1] + m[i + 2] * m[j + 2];
      check(
        len(i) > 1e-8 && Math.abs(dot) < 1e-5 * len(i) * len(j),
        'Remove shear and zero-scale GLB transforms.',
      );
    }
    return m;
  }
  const { rotation = [0, 0, 0, 1], scale = [1, 1, 1], translation = [0, 0, 0] } = node;
  const length = Math.hypot(...vector(rotation, 4));
  check(Math.abs(length - 1) < 0.0001, 'Invalid GLB rotation.');
  const [x, y, z, w] = rotation.map((n) => n / length),
    [a, b, c] = vector(scale, 3);
  check(
    scale.every((n) => Math.abs(n) > 1e-8),
    'Remove zero-scale GLB transforms.',
  );
  return [
    a * (1 - 2 * (y * y + z * z)),
    a * 2 * (x * y + w * z),
    a * 2 * (x * z - w * y),
    0,
    b * 2 * (x * y - w * z),
    b * (1 - 2 * (x * x + z * z)),
    b * 2 * (y * z + w * x),
    0,
    c * 2 * (x * z + w * y),
    c * 2 * (y * z - w * x),
    c * (1 - 2 * (x * x + y * y)),
    0,
    ...vector(translation, 3),
    1,
  ];
}
function world(parent: number[], node: Node3) {
  const m = local(node);
  const out = m.map((_, i) => {
    const row = i % 4,
      col = i - row;
    return (
      parent[row] * m[col] +
      parent[row + 4] * m[col + 1] +
      parent[row + 8] * m[col + 2] +
      parent[row + 12] * m[col + 3]
    );
  });
  check(out.every((v) => Number.isFinite(v) && Math.abs(v) < 1e7));
  const volume =
    out[0] * (out[5] * out[10] - out[6] * out[9]) -
    out[4] * (out[1] * out[10] - out[2] * out[9]) +
    out[8] * (out[1] * out[6] - out[2] * out[5]);
  check(Math.abs(volume) > 1e-12, 'Remove collapsed GLB transforms.');
  return out;
}

function mounts(doc: Document3, shapes: number[][], show: Show, { lamps, key }: ReturnType<typeof plan>) {
  const expected = new Map(lamps.map((l) => [l.id, l.f.kind]));
  const symbols = new Map<string, number[]>();
  function checkShape(mesh: number, reference: number[]) {
    check(
      shapes[mesh].every((v, i) => Math.abs(v - reference[i]) <= Math.max(0.00001, Math.abs(v) * 2e-7)),
      'Keep original fixture meshes and the stage reference. Move objects without baking transforms or moving their origins.',
    );
  }
  const points = new Map<string, number[]>(),
    seen = new Set<number>();
  const nodes = list(doc.nodes, 16384);
  let frame = false;
  const keep =
    'Keep all original mount objects and the stage reference. Enable Custom Properties when exporting GLB.';
  const stale =
    'Choose a fixture plot exported from this exact stage layout. Re-export after changing the rig.';
  function visit(id: number, parent: number[], depth: number) {
    check(
      index(id, nodes.length) && !seen.has(id) && depth < 64,
      'The GLB scene contains an invalid, repeated or deeply nested node.',
    );
    seen.add(id);
    const node = nodes[id];
    check(node && typeof node === 'object' && !Array.isArray(node));
    const transform = world(parent, node);
    const { oaRig, oaMount, oaFrame } = node.extras ?? {};
    if (node.mesh !== undefined) check(index(node.mesh, doc.meshes.length));
    if (oaFrame !== undefined) {
      check(!frame && oaRig === undefined && oaMount === undefined && node.mesh !== undefined, keep);
      check(oaFrame === key, stale);
      checkShape(node.mesh, shape([scenery(show)]));
      check(
        transform.every((v, i) => Math.abs(v - identity[i]) < 0.00001),
        'Keep the stage reference fixed in world space.',
      );
      frame = true;
    } else if (oaMount !== undefined || oaRig !== undefined || node.mesh !== undefined) {
      check(typeof oaMount === 'string' && typeof oaRig === 'string' && node.mesh !== undefined, keep);
      check(oaRig === key && expected.has(oaMount), stale);
      check(!points.has(oaMount), 'Duplicate GLB fixture identity.');
      const kind = expected.get(oaMount)!;
      if (!symbols.has(kind)) symbols.set(kind, shape(symbol(kind)));
      checkShape(node.mesh, symbols.get(kind)!);
      points.set(oaMount, transform.slice(12, 15));
    }
    if (node.children !== undefined)
      for (const child of list(node.children)) visit(child, transform, depth + 1);
  }
  check(doc.scene === undefined || doc.scene === 0);
  for (const id of list(list(doc.scenes, 1)[0].nodes)) visit(id, identity, 0);
  check(frame && points.size === expected.size && seen.size === nodes.length, keep);
  return points;
}

const describe = ([x, h, z]: number[]) =>
  [x, h, -z].map((v, i) => ['X ', 'height ', 'depth '][i] + Number(v.toFixed(5)) + ' m').join(', ');
export function reviewFixturePlot(show: Show, buf: ArrayBuffer) {
  const doc: Document3 = inspectJSON(jsonText(buf));
  check(doc?.asset?.version === '2.0');
  const layout = plan(show);
  const { lamps, width, height, depth } = layout;
  const points = mounts(doc, checkMeshes(doc, buf), show, layout);
  const preview: { number: number; name: string; before: string; after: string }[] = [];
  const fixtures = lamps.map(({ id, f, i, position }) => {
    // Blender stores object locations as float32. Preserve each unchanged component
    // exactly even on a mount that moved along another axis.
    const moved = points.get(id)!.map((value, k) => {
      const limit = [width, height, depth][k];
      const v = k === 2 ? -value : value;
      check(v >= -0.00005 && v <= limit + 0.00005, 'Keep ' + f.name + ' within the venue boundaries.');
      return Math.abs(position[k] - value) <= 0.00005
        ? position[k]
        : Math.max(0, Math.min(limit, v)) * (k === 2 ? -1 : 1);
    });
    const [x, h, z] = moved;
    if (moved.every((n, k) => n === position[k])) return f;
    preview.push({ number: i + 1, name: f.name, before: describe(position), after: describe(moved) });
    return {
      ...f,
      x: x === position[0] ? f.x : x / width,
      y: h === position[1] ? f.y : 1 - h / height,
      depth: z === position[2] ? f.depth : -z / depth,
    };
  });
  return {
    show: preview.length ? validateShow({ ...show, fixtures }) : show,
    rows: lamps.length,
    changed: preview.length,
    preview,
    warnings: [
      'Only mount positions change. Check focus, attached scenery, hang points and clearance. Rotations and scale do not update Studio orientation or dimensions.',
    ],
  };
}
