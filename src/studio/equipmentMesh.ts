import { glbMesh, type MvrMesh } from './mvrMesh';
import { maxTriangles } from './scenic';
import { maxCadBytes } from './scenicCad';

/** A static part in right-handed GDTF axes, in metres around its original pivot.
 * Apply the geometry's Position matrix only after this step. */
export function equipmentMesh(
  bytes: Uint8Array,
  format: 'glb' | '3ds',
  dimensions?: readonly number[],
): MvrMesh {
  if (!bytes.byteLength || bytes.byteLength > maxCadBytes)
    throw Error('Choose an embedded fixture model up to 12 MiB.');
  if (format !== 'glb' && format !== '3ds') throw Error('Unsupported fixture mesh format.');
  const mesh = format === 'glb' ? glbMesh(bytes) : studio3ds(bytes);
  const { vertices, indices } = mesh;
  if (format === 'glb') {
    // The scenic reader already negated glTF Z and reversed its winding.
    // GDTF (X,Y,Z) = glTF (X,-Z,Y). Undo the extra reflection on the faces.
    for (let i = 0; i < vertices.length; i += 3) {
      const z = vertices[i + 1];
      vertices[i + 1] = vertices[i + 2];
      vertices[i + 2] = z;
    }
    for (let i = 0; i < indices.length; i += 3) {
      const b = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = b;
    }
  }
  if (dimensions !== undefined) {
    // GDTF Model Length / Width / Height override the source mesh extents.
    // Scale from the suspension point. Centering here would move a pivot.
    if (dimensions.length !== 3) throw Error('Expected three GDTF model dimensions.');
    for (let axis = 0; axis < 3; axis++) {
      const size = dimensions[axis];
      if (!Number.isFinite(size) || size < 0 || size > 1e8) throw Error('Invalid GDTF model dimension.');
      if (size === 0) continue; // Optional field omitted or unspecified.
      let lo = Infinity,
        hi = -Infinity;
      for (let i = axis; i < vertices.length; i += 3) {
        lo = Math.min(lo, vertices[i]);
        hi = Math.max(hi, vertices[i]);
      }
      if (hi === lo) throw Error('Cannot scale a flat model axis to a positive GDTF dimension.');
      const scale = size / (hi - lo);
      for (let i = axis; i < vertices.length; i += 3) {
        vertices[i] *= scale;
        if (!Number.isFinite(vertices[i]) || Math.abs(vertices[i]) > 1e8)
          throw Error('GDTF model exceeds the supported coordinate range.');
      }
    }
  }
  return mesh;
}

// 3DS editor meshes store vertices in world coordinates. The local reference
// frame (0x4160) would transform these coordinates a second time. Skip the
// keyframer, materials and texture references. GDTF supplies articulation.
function studio3ds(bytes: Uint8Array): MvrMesh {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number) => d.getUint16(p, true);
  const u32 = (p: number) => d.getUint32(p, true);
  const vertices: number[] = [],
    indices: number[] = [];
  let chunks = 0,
    points = 0,
    faces = 0;
  let master: number | undefined;
  function check(ok: boolean, why: string) {
    if (!ok) throw Error('Invalid 3DS fixture mesh · ' + why);
  }
  // Only descend through the fixed editor → object → triangle hierarchy.
  // Unrecognised chunks are opaque, even when their payload looks like a mesh.
  function read(start: number, end: number, visit: (tag: number, body: number, stop: number) => void) {
    while (start < end) {
      check(++chunks <= 65536 && end - start >= 6, 'too many or truncated chunks');
      const stop = start + u32(start + 2);
      check(stop >= start + 6 && stop <= end, 'chunk exceeds its parent');
      visit(u16(start), start + 6, stop);
      start = stop;
    }
  }
  function triangleMesh(start: number, end: number) {
    let v = -1,
      f = -1,
      n = 0,
      count = 0;
    read(start, end, (tag, p, stop) => {
      if (tag === 0x4110) {
        check(v < 0 && stop - p >= 2, 'invalid vertex list');
        n = u16(p);
        v = p + 2;
        points += n;
        check(points <= 3 * maxTriangles && v + n * 12 === stop, 'invalid vertex count');
        for (let i = v; i < stop; i += 4) {
          const value = d.getFloat32(i, true);
          check(Number.isFinite(value) && Math.abs(value) <= 1e11, 'invalid coordinate');
        }
      } else if (tag === 0x4120) {
        check(f < 0 && stop - p >= 2, 'invalid face list');
        count = u16(p);
        f = p + 2;
        faces += count;
        check(faces <= maxTriangles && f + count * 8 <= stop, 'invalid triangle count');
        // After the face records come optional face groups and smoothing masks.
        read(f + count * 8, stop, () => {});
      }
    });
    if (!count) return; // Empty objects occur alongside real meshes in some libraries.
    check(n > 0, 'missing vertices');
    const map = new Int32Array(n).fill(-1);
    const coord = (i: number, axis: number) => d.getFloat32(v + i * 12 + axis * 4, true);
    function point(i: number) {
      if (map[i] === -1) {
        map[i] = vertices.length / 3;
        vertices.push(coord(i, 0), coord(i, 1), coord(i, 2));
      }
      return map[i];
    }
    for (let i = 0; i < count; i++) {
      const at = f + i * 8;
      const a = u16(at),
        b = u16(at + 2),
        c = u16(at + 4);
      check(a < n && b < n && c < n, 'face references a missing vertex');
      const ux = coord(b, 0) - coord(a, 0),
        uy = coord(b, 1) - coord(a, 1),
        uz = coord(b, 2) - coord(a, 2);
      const vx = coord(c, 0) - coord(a, 0),
        vy = coord(c, 1) - coord(a, 1),
        vz = coord(c, 2) - coord(a, 2);
      if (uy * vz === uz * vy && uz * vx === ux * vz && ux * vy === uy * vx) continue;
      indices.push(point(a), point(b), point(c));
    }
  }
  check(bytes.byteLength >= 6 && u16(0) === 0x4d4d && u32(2) === bytes.byteLength, 'file header');
  read(6, bytes.byteLength, (tag, start, end) => {
    if (tag !== 0x3d3d) return;
    read(start, end, (tag, p, stop) => {
      if (tag === 0x0100) {
        check(master === undefined && stop - p === 4, 'invalid master scale');
        master = d.getFloat32(p, true);
        check(Number.isFinite(master) && master > 0, 'invalid master scale');
      } else if (tag === 0x4000) {
        // Object names are null terminated and may use a legacy encoding.
        while (p < stop && bytes[p] !== 0) p++;
        check(p < stop, 'unterminated object name');
        read(p + 1, stop, (kind, a, b) => {
          if (kind === 0x4100) triangleMesh(a, b);
        });
      }
    });
  });
  check(indices.length > 0, 'no usable triangles');
  const metres = (master ?? 1) / 1000;
  for (let i = 0; i < vertices.length; i++) {
    vertices[i] *= metres;
    check(Math.abs(vertices[i]) <= 1e8, 'coordinate outside supported range');
  }
  return { vertices, indices };
}
