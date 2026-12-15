import { validMvrBasis, type Venue } from './model';
import { maxTriangles, type Point3 } from './scenic';
import { maxCadBytes } from './scenicCad';
import { readGLTF } from './scenicGltf';

export type MvrMesh = { vertices: number[]; indices: number[]; doubleSided?: boolean };
// Repeated symbols can expand a small archive far beyond its compressed size.
// This intermediate budget is independent of the final scene triangle budget.
const expandedLimit = maxTriangles * 10;

function checkCoordinate(x: number) {
  if (!Number.isFinite(x) || Math.abs(x) > 1e8) throw Error('Invalid MVR mesh coordinate.');
}

function builder() {
  const vertices: number[] = [], indices: number[] = [];
  const ids = new Map<string, number>();
  function vertex(x: number, y: number, z: number) {
    checkCoordinate(x);
    checkCoordinate(y);
    checkCoordinate(z);
    // Use exact values. Rounding here would close intentionally narrow clearances.
    const key = x + ',' + y + ',' + z;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      vertices.push(x, y, z);
    }
    return id;
  }
  function finish(doubleSided: boolean): MvrMesh {
    if (!indices.length) throw Error('No usable triangles in the MVR mesh.');
    return doubleSided ? { vertices, indices, doubleSided } : { vertices, indices };
  }
  return { vertex, indices, finish };
}

/** Geometry only. Keep the authored origin and scale for instancing by MVR. */
export function glbMesh(bytes: Uint8Array): MvrMesh {
  if (!bytes.length || bytes.length > maxCadBytes) throw Error('Choose an embedded GLB up to 12 MiB.');
  const out = builder();
  let faces = 0;
  // A ZIP entry may be a view onto a larger buffer, including a Node Buffer.
  const data = Uint8Array.from(bytes).buffer;
  const doubleSided = readGLTF(data, true, (a: Point3, b: Point3, c: Point3) => {
    if (++faces > maxTriangles) throw Error('Too many triangles in a single MVR geometry file.');
    for (const point of [a, b, c]) point.forEach(checkCoordinate);
    const u = b.map((v, i) => v - a[i]), v = c.map((n, i) => n - a[i]);
    if (u[1]*v[2] === u[2]*v[1] && u[2]*v[0] === u[0]*v[2] && u[0]*v[1] === u[1]*v[0]) return;
    out.indices.push(out.vertex(...a), out.vertex(...b), out.vertex(...c));
  });
  return out.finish(doubleSided);
}

function mirrored(world: number[]) {
  if (world.length !== 12 || !world.every(Number.isFinite) || !validMvrBasis(world.slice(0, 9)))
    throw Error('Invalid MVR mesh transform.');
  // Normalize before the determinant to keep the sign even at tiny unit scales.
  const [[a,b,c],[d,e,f],[g,h,i]] = [0,3,6].map(offset => {
    const axis = world.slice(offset, offset + 3);
    const norm = Math.hypot(...axis);
    return axis.map(v => v / norm);
  });
  return a * (e*i - f*h) - b * (d*i - f*g) + c * (d*h - e*g) < 0;
}

/** Composed MVR basis U,V,W and translation in mm. Return raw Studio metres. */
export function placeMesh(parts: { mesh: MvrMesh; world: number[] }[], venue: Venue, floor: number): MvrMesh {
  if (![floor, venue.width, venue.depth].every(Number.isFinite)) throw Error('Invalid MVR venue coordinates.');
  let total = 0;
  for (const { mesh: { vertices, indices } } of parts) {
    if (!indices.length || indices.length % 3 || vertices.length < 9 || vertices.length % 3 ||
        vertices.length > indices.length * 3)
      throw Error('Invalid MVR mesh buffers.');
    total += indices.length / 3;
    if (total > expandedLimit) throw Error('Too many expanded MVR triangles.');
  }
  const out = builder();
  for (const { mesh: { vertices, indices }, world: m } of parts) {
    const flip = mirrored(m);
    const ids = new Uint32Array(vertices.length / 3);
    // readGLTF has already inverted glTF Z and corrected triangle winding.
    // Its (x,y,z) maps to MVR (x,z,y). The return swap cancels that reflection.
    for (let k = 0; k < vertices.length; k += 3) {
      const x = vertices[k], y = vertices[k+2], z = vertices[k+1];
      const axis = (j: number) => x*m[j] + y*m[j+3] + z*m[j+6];
      ids[k/3] = out.vertex(
        axis(0) + m[9]/1000 + venue.width/2,
        axis(2) + (m[11] - floor)/1000,
        axis(1) + m[10]/1000 + venue.depth/2,
      );
    }
    for (let j = 0; j < indices.length; j += 3) {
      for (let n = j; n < j + 3; n++) {
        if (!Number.isInteger(indices[n]) || indices[n] < 0 || indices[n] >= ids.length)
          throw Error('Invalid MVR triangle index.');
      }
      out.indices.push(ids[indices[j]], ids[indices[j + (flip ? 2 : 1)]], ids[indices[j + (flip ? 1 : 2)]]);
    }
  }
  return out.finish(parts.some(({ mesh }) => !!mesh.doubleSided));
}
