import { maxTriangles, type Point3 } from './scenic';

// Geometry-only glTF 2.0. No scene loader, URI resolver, texture or network API.
const magic = 0x46546c67,
  jsonChunk = 0x4e4f534a,
  binChunk = 0x004e4942;
export function writeGLB(positions: Float32Array, doubleSided = false): ArrayBuffer {
  const min = [Infinity, Infinity, Infinity],
    max = min.map((x) => -x);
  positions.forEach((n, i) => {
    min[i % 3] = Math.min(min[i % 3], n);
    max[i % 3] = Math.max(max[i % 3], n);
  });
  const byteLength = positions.byteLength;
  const data = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: '2.0', generator: 'Open Ambilight' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: doubleSided ? 0 : undefined }] }],
      materials: doubleSided ? [{ doubleSided: true }] : undefined,
      buffers: [{ byteLength }],
      bufferViews: [{ buffer: 0, byteLength, target: 34962 }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max },
      ],
    }),
  );
  const padded = (data.length + 3) & ~3;
  const bytes = new Uint8Array(28 + padded + byteLength);
  const view = new DataView(bytes.buffer);
  [magic, 2, bytes.length, padded, jsonChunk].forEach((n, i) => view.setUint32(i * 4, n, true));
  bytes.fill(0x20, 20, 20 + padded);
  bytes.set(data, 20);
  view.setUint32(20 + padded, byteLength, true);
  view.setUint32(24 + padded, binChunk, true);
  positions.forEach((n, i) => view.setFloat32(28 + padded + i * 4, n, true));
  return bytes.buffer;
}
function check(valid: unknown): asserts valid {
  if (!valid)
    throw Error(
      'Invalid or unsupported glTF. Export a static glTF 2.0 mesh with embedded buffers and triangles.',
    );
}
const uint = (n: number) => Number.isSafeInteger(n) && n >= 0;
function array(v: unknown, size: number): number[] {
  check(Array.isArray(v) && v.length === size && v.every(Number.isFinite));
  return v;
}
type Node3 = {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  rotation?: number[];
  scale?: number[];
  translation?: number[];
  skin?: number;
};
function matrix(n: Node3): number[] {
  if (n.matrix !== undefined) {
    const m = array(n.matrix, 16);
    check(m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1);
    return m;
  }
  const [x, y, z, w] = array(n.rotation ?? [0, 0, 0, 1], 4),
    [a, b, c] = array(n.scale ?? [1, 1, 1], 3);
  check(Math.abs(Math.hypot(x, y, z, w) - 1) < 0.001);
  return [
    (1 - 2 * (y * y + z * z)) * a,
    2 * (x * y + w * z) * a,
    2 * (x * z - w * y) * a,
    0,
    2 * (x * y - w * z) * b,
    (1 - 2 * (x * x + z * z)) * b,
    2 * (y * z + w * x) * b,
    0,
    2 * (x * z + w * y) * c,
    2 * (y * z - w * x) * c,
    (1 - 2 * (x * x + y * y)) * c,
    0,
    ...array(n.translation ?? [0, 0, 0], 3),
    1,
  ];
}
function multiply(a: number[], b: number[]) {
  return b.map((_, i) => {
    const r = i % 4,
      k = i - r;
    return a[r] * b[k] + a[r + 4] * b[k + 1] + a[r + 8] * b[k + 2] + a[r + 12] * b[k + 3];
  });
}

export function readGLTF(
  data: ArrayBuffer,
  binary: boolean,
  emit: (a: Point3, b: Point3, c: Point3) => void,
) {
  // A CAD editor may reverse faces and use a two-sided material. We flatten
  // the geometry into one mesh, so retain that visibility for the whole mesh.
  let doubleSided = false;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let json = new Uint8Array(data),
    bin: Uint8Array | undefined;
  if (binary) {
    const d = new DataView(data),
      get = (i: number) => d.getUint32(i, true);
    check(
      data.byteLength >= 28 &&
        get(0) === magic &&
        get(4) === 2 &&
        get(8) === data.byteLength &&
        get(16) === jsonChunk,
    );
    const offset = 20 + get(12);
    check(
      !(offset % 4) &&
        offset + 8 <= data.byteLength &&
        get(offset + 4) === binChunk &&
        offset + 8 + get(offset) === data.byteLength,
    );
    json = json.subarray(20, offset);
    bin = new Uint8Array(data, offset + 8, get(offset));
  }
  const doc = JSON.parse(decoder.decode(json));
  check(
    doc?.asset?.version === '2.0' &&
      !doc.extensionsRequired?.length &&
      Array.isArray(doc.buffers) &&
      doc.buffers.length <= 32,
  );
  const buffers: DataView[] = doc.buffers.map((b: { uri?: string; byteLength: number }, i: number) => {
    let bytes: Uint8Array;
    if (i === 0 && bin && b.uri === undefined) bytes = bin;
    else {
      if (
        typeof b.uri !== 'string' ||
        !/^data:application\/(?:octet-stream|gltf-buffer);base64,/i.test(b.uri)
      )
        throw Error('External files are disabled. Embed all mesh buffers in GLB or glTF.');
      bytes = Uint8Array.from(atob(b.uri.slice(b.uri.indexOf(',') + 1)), (s) => s.charCodeAt(0));
    }
    check(uint(b.byteLength) && bytes.length >= b.byteLength && bytes.length - b.byteLength <= 3);
    return new DataView(bytes.buffer, bytes.byteOffset, b.byteLength);
  });
  function accessor(id: number, position: boolean) {
    const a = doc.accessors?.[id];
    check(
      uint(id) &&
        a &&
        uint(a.bufferView) &&
        !a.sparse &&
        !a.normalized &&
        uint(a.count) &&
        a.count > 0 &&
        a.count <= maxTriangles * 3,
    );
    const b = doc.bufferViews?.[a.bufferView];
    check(b && uint(b.buffer) && buffers[b.buffer]);
    const v = buffers[b.buffer],
      t = a.componentType;
    check(position ? a.type === 'VEC3' && t === 5126 : a.type === 'SCALAR' && [5121, 5123, 5125].includes(t));
    const length = t === 5121 ? 1 : t === 5123 ? 2 : 4,
      width = position ? 12 : length;
    const start = b.byteOffset ?? 0,
      offset = a.byteOffset ?? 0,
      stride = b.byteStride ?? width;
    check(
      uint(start) &&
        uint(offset) &&
        uint(b.byteLength) &&
        start + b.byteLength <= v.byteLength &&
        uint(stride) &&
        stride >= width &&
        stride <= 252 &&
        stride % length === 0 &&
        (start + offset) % length === 0 &&
        offset + (a.count - 1) * stride + width <= b.byteLength,
    );
    return {
      count: a.count,
      get: (i: number, k = 0) => {
        check(uint(i) && i < a.count);
        const p = start + offset + stride * i + length * k;
        return position
          ? v.getFloat32(p, true)
          : length === 1
            ? v.getUint8(p)
            : length === 2
              ? v.getUint16(p, true)
              : v.getUint32(p, true);
      },
    };
  }
  const roots = doc.scenes?.[doc.scene ?? 0]?.nodes;
  check(Array.isArray(roots) && Array.isArray(doc.nodes) && doc.nodes.length <= 4096);
  const seen = new Set<number>();
  function visit(id: number, parent: number[], depth: number) {
    check(uint(id) && doc.nodes[id] && depth < 64 && !seen.has(id));
    seen.add(id);
    const n: Node3 = doc.nodes[id];
    check(n.skin === undefined);
    const m = multiply(parent, matrix(n));
    if (n.mesh !== undefined) {
      const primitives = doc.meshes?.[n.mesh]?.primitives;
      check(uint(n.mesh) && Array.isArray(primitives) && primitives.length);
      for (const p of primitives) {
        check((p.mode ?? 4) === 4 && !p.targets && !p.extensions?.KHR_draco_mesh_compression);
        if (uint(p.material) && doc.materials?.[p.material]?.doubleSided === true) doubleSided = true;
        const v = accessor(p.attributes?.POSITION, true),
          idx = p.indices === undefined ? undefined : accessor(p.indices, false);
        const count = idx?.count ?? v.count;
        check(count % 3 === 0);
        const at = (i: number): Point3 => {
          const j = idx ? idx.get(i) : i;
          const x = v.get(j),
            y = v.get(j, 1),
            z = v.get(j, 2);
          const row = (k: number) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12];
          return [row(0), row(1), -row(2)];
        };
        const determinant =
          m[0] * (m[5] * m[10] - m[6] * m[9]) -
          m[4] * (m[1] * m[10] - m[2] * m[9]) +
          m[8] * (m[1] * m[6] - m[2] * m[5]);
        for (let i = 0; i < count; i += 3) {
          if (determinant < 0) emit(at(i), at(i + 1), at(i + 2));
          else emit(at(i), at(i + 2), at(i + 1));
        }
      }
    }
    check(n.children === undefined || Array.isArray(n.children));
    for (const child of n.children ?? []) visit(child, m, depth + 1);
  }
  for (const root of roots) visit(root, matrix({}), 0);
  return doubleSided;
}
