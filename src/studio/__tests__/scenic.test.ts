import { describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { validateShow, type Show } from '../model';
import { createPiece, fitPiece, origin, transform, triangles, validateSet } from '../scenic';
import { exportDXF, exportGLB, exportOBJ, importCAD, maxCadBytes } from '../scenicCad';
import { dragged } from '../scenicPlot';
import { buildScenery } from '../gpu/scenery';

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const venue = { width: 20, height: 9, depth: 12 };
const cube = () => createPiece('box', venue);
function stage() {
  const show = createShow();
  show.venue = venue;
  show.scenic = false;
  show.set = [cube()];
  return show;
}
function vertices(show: Show) {
  const a: number[] = [];
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  for (const p of show.set!)
    triangles(p, origin(p, show.venue, fixtures)!, (x, y, z) => a.push(...x, ...y, ...z));
  return a;
}

describe('Editable stage geometry', () => {
  it('recenters and uniformly scales rotated offstage objects to sit on the deck', () => {
    const p = {
      ...cube(),
      x: -472,
      y: -2,
      z: 321,
      width: 120,
      height: 8,
      depth: 32,
      pitch: 25,
      roll: 30,
      yaw: -50,
    };
    const q = fitPiece(p, venue);
    expect(q.width / q.depth).toBeCloseTo(p.width / p.depth);
    const verts = vertices({ ...stage(), set: [q] });
    const limits = [venue.width, venue.height, venue.depth];
    expect(verts.every((x, i) => x >= -1e-6 && x <= limits[i % 3])).toBe(true);
    expect(Math.min(...verts.filter((_, i) => i % 3 === 1))).toBeCloseTo(0);
  });

  it('keeps the stock deck independent of scenery and reflects elevation exactly once in GPU geometry', () => {
    const show = stage();
    const base = buildScenery({ ...show, set: undefined });
    const mesh = buildScenery(show);
    expect(mesh.indices.length - base.indices.length).toBe(36);
    const added = mesh.vertices.slice(base.vertices.length);
    const coords = (axis: number) => added.filter((_, i) => i % 10 === axis);
    expect(Math.min(...coords(0))).toBe(7.5);
    expect(Math.max(...coords(0))).toBe(12.5);
    expect(Math.min(...coords(1))).toBeCloseTo(8.4);
    expect(Math.max(...coords(1))).toBe(9);
    expect(Math.min(...coords(2))).toBe(4.5);
    expect(Math.max(...coords(2))).toBe(7.5);
    expect(coords(9).every((x) => x === 3)).toBe(true);
    expect(added.every(Number.isFinite)).toBe(true);
  });

  it('moves an attached body when its fixture moves; orphaned bodies never reattach by number', () => {
    const show = stage();
    const f = show.fixtures[0];
    const p = show.set![0];
    Object.assign(p, { fixtureId: f.id, x: 0.2, y: 0.3, z: 0.4 });
    const locate = () => origin(p, show.venue, new Map(show.fixtures.map((f) => [f.id, f])));
    expect(locate()).toEqual([f.x * 20 + 0.2, (1 - f.y) * 9 + 0.3, f.depth * 12 + 0.4]);
    f.x = 0.5;
    expect(locate()?.[0]).toBe(10.2);
    show.fixtures.shift();
    expect(locate()).toBeUndefined();
    expect(buildScenery(show).indices).toEqual(buildScenery({ ...show, set: [] }).indices);
    expect(() => exportOBJ(show)).toThrow(/relink/i);
  });

  it('converts orthographic drags into stage metres and projects rotated handles on their local axis', () => {
    const p = cube();
    const q = dragged(p, 'front', 10, 4.8, -4.1, 0.1);
    expect(q.x).toBeCloseTo(p.x + 0.5);
    expect(q.y).toBeCloseTo(p.y + 0.4);
    expect(q.z).toBe(p.z);
    expect(dragged(p, 'plan', 10, 0, 10, 0).z).toBe(p.z - 1);
    expect(dragged(p, 'side', 10, 20, 0, 0).z).toBe(p.z + 2);
    p.roll = 90;
    const [dx, dy] = transform(p, [0, 0, 0])(1, 0, 0);
    expect(dx).toBeCloseTo(0);
    expect(dy).toBeCloseTo(1);
    const resized = dragged(p, 'front', 10, 90, -10, 0, { key: 'width', x: 0, y: 0, dx, dy: -dy });
    expect(resized.width).toBeCloseTo(p.width + 2);
    expect(resized.height).toBe(p.height);
  });

  it('checks object bounds and budgets before mesh upload and serialization', () => {
    const s = stage();
    for (const change of [
      { x: Infinity },
      { color: 'red' },
      { kind: 'constructor' },
      { width: 0 },
      { pitch: 361 },
      { depth: -1 },
      { fixtureId: ' ' },
      { mesh: {} },
    ]) {
      expect(() =>
        validateShow({ ...s, set: [{ ...cube(), ...change } as ReturnType<typeof cube>] }),
      ).toThrow();
    }
    const p = cube();
    expect(() => validateSet([p, p], venue)).toThrow(/unique/);
    expect(() => validateSet(Array.from({ length: 257 }, cube), venue)).toThrow(/256/);
    expect(() =>
      validateSet(
        Array.from({ length: 45 }, () => createPiece('truss', venue)),
        venue,
      ),
    ).toThrow(/24,000/);
    const mesh = createPiece('mesh', venue);
    expect(() => validateSet([mesh], venue)).toThrow();
    for (const [x, index] of [
      [0.51, 0],
      [NaN, 0],
      [0, -1],
      [0, 3],
      [0, 1.5],
    ]) {
      mesh.mesh = { vertices: [x, 0, 0, 0.5, 0, 0, 0, 0.5, 0], indices: [index, 1, 2] };
      expect(() => validateSet([mesh], venue)).toThrow(/mesh/i);
    }
  });
});

describe('CAD geometry exchange', () => {
  it.each(['obj', 'dxf', 'glb'])(
    'round trips all transformed primitives and fixture attachments in %s metres',
    (ext) => {
      const show = stage();
      show.set = (['box', 'panel', 'truss', 'house', 'stairs', 'cylinder'] as const).map((kind, i) => ({
        ...createPiece(kind, venue),
        yaw: i * 13,
        roll: -i * 9,
        pitch: i * 16,
        x: 3 + i,
        z: 2 + i,
      }));
      show.set[5].fixtureId = show.fixtures[0].id;
      const original = structuredClone(show);
      const data = ext === 'glb' ? exportGLB(show) : bytes(ext === 'obj' ? exportOBJ(show) : exportDXF(show));
      const p = importCAD('Scene.' + ext, data, venue, { keepPosition: true });
      expect(p.kind).toBe('mesh');
      expect(p.name).toBe('Scene');
      const before = vertices(show),
        after = vertices({ ...show, set: [p] });
      expect(after.length).toBe(before.length);
      expect(after.every((n, i) => Math.abs(n - before[i]) < 0.00001)).toBe(true);
      expect(show).toEqual(original);
    },
  );

  it('accepts convex OBJ polygons and relative indices without requesting linked material libraries', () => {
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('no network'));
    try {
      const p = importCAD(
        'Wall.OBJ',
        bytes(
          [
            'mtllib https://invalid.example/material.mtl',
            'v 0 0 300',
            'v 1000 0 300',
            'v 1000 2000 300',
            'v 0 2000 300',
            'f -4/1/1 -3/2/1 -2/3/1 -1/4/1',
          ].join('\n'),
        ),
        venue,
        { unit: 0.001 },
      );
      expect(p).toMatchObject({ width: 1, height: 2, x: 10, y: 1, z: 6, depth: 0.001 });
      expect(p.mesh?.indices).toHaveLength(6);
      expect(request).not.toHaveBeenCalled();
    } finally {
      request.mockRestore();
    }
  });

  it('reads DXF Z-up quads from ENTITIES and ignores unrelated drawing data', () => {
    const dxf = [
      '0',
      'SECTION',
      '2',
      'ENTITIES',
      '0',
      'LINE',
      '10',
      '999',
      '0',
      '3DFACE',
      10,
      1,
      20,
      2,
      30,
      3,
      11,
      2,
      21,
      2,
      31,
      3,
      12,
      2,
      22,
      4,
      32,
      3,
      13,
      1,
      23,
      4,
      33,
      3,
      '0',
      'ENDSEC',
      '0',
      'EOF',
    ];
    const p = importCAD('Steps.dxf', bytes(dxf.join('\r\n')), venue, { keepPosition: true });
    expect(p).toMatchObject({ x: 1.5, y: 3, z: 3, width: 1, depth: 2 });
    expect(p.mesh?.indices).toHaveLength(6);
  });

  it('handles embedded glTF buffers, indices and nested node transforms and refuses external buffers or cycles', () => {
    const ab = new ArrayBuffer(42);
    new Float32Array(ab, 0, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    new Uint16Array(ab, 36, 3).set([0, 1, 2]);
    const uri = 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...new Uint8Array(ab)));
    const doc = {
      asset: { version: '2.0' },
      nodes: [
        { translation: [1, 2, 3], children: [1] },
        { mesh: 0, scale: [2, 4, 1] },
      ],
      scenes: [{ nodes: [0] }],
      scene: 0,
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      buffers: [{ byteLength: 42, uri }],
      bufferViews: [
        { buffer: 0, byteLength: 36 },
        { buffer: 0, byteLength: 6, byteOffset: 36 },
      ],
      accessors: [
        { bufferView: 0, count: 3, type: 'VEC3', componentType: 5126 },
        { bufferView: 1, count: 3, type: 'SCALAR', componentType: 5123 },
      ],
    };
    const read = () =>
      importCAD('wall.gltf', bytes(JSON.stringify(doc)), venue, { keepPosition: true, unit: 0.001 });
    expect(read()).toMatchObject({ x: 2, y: 4, z: -3, width: 2, height: 4 });
    doc.nodes[0].children = [0];
    expect(read).toThrow(/glTF/);
    doc.nodes[0].children = [1];
    doc.accessors[1].count = 6;
    expect(read).toThrow(/glTF/);
    doc.buffers[0].uri = 'http://invalid.example/asset.bin';
    expect(read).toThrow(/external/i);
  });

  it('rejects corrupt, unsupported, oversized and unbounded files before accepting a piece', () => {
    const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n';
    for (const file of [
      obj + 'f 0 2 3',
      obj + 'f 1 2 4',
      obj + 'f -1 -2 -4',
      obj + 'f 1 2 3\n'.repeat(24001),
      obj.replace('v 1', 'v 1100') + 'f 1 2 3',
      obj.replace('v 1', 'v NaN') + 'f 1 2 3',
    ]) {
      expect(() => importCAD('a.obj', bytes(file), venue)).toThrow();
    }
    expect(() => importCAD('a.dxf', bytes('0\nSECTION\n2\nENTITIES\n0\nLINE'), venue)).toThrow(/3DFACE/);
    expect(() => importCAD('model.glb', new ArrayBuffer(48), venue)).toThrow(/glTF/);
    expect(() => importCAD('a.obj', new ArrayBuffer(maxCadBytes + 1), venue)).toThrow(/12 MiB/);
    expect(() => exportDXF(createShow())).toThrow(/at least one/i);
  });
});
