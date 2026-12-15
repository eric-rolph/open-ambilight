import { describe, expect, it } from 'vitest';
import { equipmentMesh } from '../equipmentMesh';
import { writeGLB } from '../scenicGltf';
import { maxTriangles } from '../scenic';
import { maxCadBytes } from '../scenicCad';

function join(...pieces: Uint8Array[]) {
  const bytes = new Uint8Array(pieces.reduce((size, p) => size + p.length, 0));
  let at = 0;
  for (const p of pieces) {
    bytes.set(p, at);
    at += p.length;
  }
  return bytes;
}
function numbers(size: 2 | 4, values: number[]) {
  const bytes = new Uint8Array(values.length * size);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => {
    if (size === 2) view.setUint16(2 * i, v, true);
    else view.setFloat32(4 * i, v, true);
  });
  return bytes;
}
const words = (...v: number[]) => numbers(2, v);
const floats = (...v: number[]) => numbers(4, v);
function chunk(tag: number, ...parts: Uint8Array[]) {
  const bytes = join(words(tag, 0, 0), ...parts);
  new DataView(bytes.buffer).setUint32(2, bytes.length, true);
  return bytes;
}
const file = (...children: Uint8Array[]) => chunk(0x4d4d, chunk(0x3d3d, ...children));
const obj = (...children: Uint8Array[]) => chunk(0x4000, words(65), chunk(0x4100, ...children));
const verts = (...values: number[]) => chunk(0x4110, words(values.length / 3), floats(...values));
const points = verts(-100, 200, -30, 100, 200, -30, -100, 400, -130);
const faces = chunk(0x4120, words(1, 0, 1, 2, 7));
const model = file(obj(points, faces));
const glb = new Uint8Array(writeGLB(new Float32Array([-1, -3, -2, 1, -3, -2, -1, -13, -4]), true));
function order(mesh: ReturnType<typeof equipmentMesh>) {
  return mesh.indices.flatMap((i) => mesh.vertices.slice(i * 3, i * 3 + 3));
}

describe('Embedded GDTF parts', () => {
  it('returns metres in GDTF X-right Y-back Z-up, including winding and two-sided materials', () => {
    const mesh = equipmentMesh(glb, 'glb');
    expect(order(mesh)).toEqual([-1, 2, -3, 1, 2, -3, -1, 4, -13]);
    expect(mesh.doubleSided).toBe(true);
    expect(order(equipmentMesh(model, '3ds'))).toEqual([-0.1, 0.2, -0.03, 0.1, 0.2, -0.03, -0.1, 0.4, -0.13]);
  });
  it('scales each axis independently about the original pivot, regardless of raw dimensions', () => {
    for (const [bytes, format] of [
      [glb, 'glb'],
      [model, '3ds'],
    ] as const) {
      const geometry = equipmentMesh(bytes, format, [0.4, 0.1, 1]);
      const expected = [-0.2, 0.1, -0.3, 0.2, 0.1, -0.3, -0.2, 0.2, -1.3];
      order(geometry).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 10));
    }
    expect(order(equipmentMesh(glb, 'glb', [0, 0, 0]))).toEqual(order(equipmentMesh(glb, 'glb')));
  });
  it('respects ZIP views, late master scale, separate objects, local indices and empty meshes', () => {
    const secondary = verts(0, 100, 0, 0, 200, 0, 100, 200, 0);
    const local = chunk(0x4160, floats(1, 0, 0, 0, 1, 0, 0, 0, 1, 150, 20, 10));
    const m = file(obj(verts()), obj(faces, points, local), obj(secondary, faces), chunk(0x0100, floats(2)));
    const view = join(words(456), m, words(0)).subarray(2, 2 + m.length);
    const result = equipmentMesh(view, '3ds');
    expect(result.indices).toEqual([0, 1, 2, 3, 4, 5]);
    expect(result.vertices).toEqual([
      -0.2, 0.4, -0.06, 0.2, 0.4, -0.06, -0.2, 0.8, -0.26, 0, 0.2, 0, 0, 0.4, 0, 0.2, 0.4, 0,
    ]);
  });
  it('omits orphan vertices and degenerate faces, ignores resources and unknown containers', () => {
    const data = verts(10, 0, 0, 20, 0, 0, 30, 0, 0, 20, 10, 0, 9999, 0, 0);
    const records = chunk(
      0x4120,
      words(3, 0, 1, 2, 7, 1, 1, 1, 7, 0, 2, 3, 7),
      chunk(0x4150, new Uint8Array(12)),
    );
    const m = file(chunk(0xafff, obj(points, faces)), obj(data, records));
    const result = equipmentMesh(m, '3ds', [0.2, 0.1, 0]);
    expect(result.indices).toEqual([0, 1, 2]);
    expect(result.vertices[0]).toBeCloseTo(0.1);
    expect(result.vertices[3]).toBeCloseTo(0.3);
    expect(() => equipmentMesh(m, '3ds', [0.2, 0.1, 0.2])).toThrow(/flat/);
  });
  it('rejects every truncated prefix, including an otherwise intact child that exceeds its enclosing chunk', () => {
    for (let i = 0; i < model.length; i++) {
      const bytes = model.slice(0, i);
      if (i >= 6) new DataView(bytes.buffer).setUint32(2, i, true);
      expect(() => equipmentMesh(bytes, '3ds')).toThrow();
    }
    for (const count of [0, 5, 0xffffffff]) {
      const bad = model.slice();
      new DataView(bad.buffer).setUint32(6 + 6 + 6 + 2 + 2, count, true);
      expect(() => equipmentMesh(bad, '3ds')).toThrow(/chunk/);
    }
  });
  it('rejects impossible or ambiguous geometry, invalid sizes and nonfinite coordinates', () => {
    for (const bytes of [
      file(),
      file(obj(points)),
      file(obj(faces)),
      file(obj(points, points, faces)),
      file(obj(points, faces, faces)),
      file(obj(points, chunk(0x4120, words(1, 0, 1, 3, 7)))),
      file(obj(points, chunk(0x4120, words(2, 0, 1, 2, 7)))),
      file(obj(verts(0, 0, 0, 1, 0, 0, 2, 0, 0), faces)),
      file(chunk(0x4000, new Uint8Array([65, 66]))),
      file(obj(chunk(0x4110, words(5), floats(1, 2, 3)), faces)),
      file(obj(verts(0, Infinity, 0, 1, 0, 0, 2, 0, 0), faces)),
      file(obj(points, faces), chunk(0x0100, floats(0))),
      file(obj(points, faces), chunk(0x0100, floats(NaN))),
      file(obj(points, faces), chunk(0x0100, floats(1)), chunk(0x0100, floats(2))),
      file(obj(points, chunk(0x4120, words(maxTriangles + 1), new Uint8Array(8 * (maxTriangles + 1))))),
    ])
      expect(() => equipmentMesh(bytes, '3ds')).toThrow(/3DS/);
    for (const dimensions of [
      [Infinity, 1, 1],
      [1, 1],
      [1, NaN, 1],
      [1, 1, -2],
    ])
      expect(() => equipmentMesh(model, '3ds', dimensions)).toThrow(/dimension/);
    for (const format of ['3ds', 'glb'] as const)
      expect(() => equipmentMesh(new Uint8Array(maxCadBytes + 1), format)).toThrow(/12 MiB/);
  });
});
