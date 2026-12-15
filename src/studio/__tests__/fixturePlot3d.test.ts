import { expect, it } from 'vitest';
import { exportFixturePlot, isFixturePlot, reviewFixturePlot } from '../fixturePlot3d';
import { stableUuid } from '../mvr';
import { productionNightfall } from '../nightfallRig';
import { kinds, type Fixture, type Show } from '../model';
import { createShow, fixture } from '../presets';
import { createPiece } from '../scenic';
import { exportGLB } from '../scenicCad';

function rig() {
  const show = createShow('blank');
  show.venue = { width: 20, height: 10, depth: 10 };
  show.fixtures = [
    fixture('spot', 'truss', 0.25, 0.5, 0.8, {
      id: 'one',
      name: 'Left "É" & <L>',
      pan: 30,
      tilt: 12,
      rotation: 13,
    }),
    fixture('spot', 'wings', 0.5, 0.5, 0.5, { id: 'two', dmxChannel: 5, enabled: false }),
  ];
  show.set = [createPiece('truss', show.venue)];
  return show;
}

function read(buf: ArrayBuffer) {
  const n = new DataView(buf).getUint32(12, true);
  const text = new TextDecoder().decode(new Uint8Array(buf, 20, n));
  return { doc: JSON.parse(text), bin: new Uint8Array(buf, 28 + n) };
}

// Reassemble a valid container with a simulated DCC edit. Preserve the original file.
function edit(buf: ArrayBuffer, modify: (doc: any, bin: Uint8Array) => void, replace = (s: string) => s) {
  const { doc, bin } = read(buf.slice(0));
  modify(doc, bin);
  const json = new TextEncoder().encode(replace(JSON.stringify(doc))),
    n = (json.length + 3) & ~3;
  const out = new Uint8Array(28 + n + bin.length),
    view = new DataView(out.buffer);
  [0x46546c67, 2, out.length, n, 0x4e4f534a].forEach((v, i) => view.setUint32(4 * i, v, true));
  out.fill(32, 20, 20 + n);
  out.set(json, 20);
  view.setUint32(20 + n, bin.length, true);
  view.setUint32(24 + n, 0x004e4942, true);
  out.set(bin, 28 + n);
  return out.buffer;
}

it('exports every fixture kind with local origins, stable opaque IDs and an independent scenic reference', () => {
  const show = rig();
  const all = Object.keys(kinds) as Fixture['kind'][];
  show.fixtures.push(...all.map((kind, i) => fixture(kind, 'center', 0.5, 0.5, 0.7, { id: 'f' + i })));
  const buf = exportFixturePlot(show);
  const { doc } = read(buf);
  expect(doc.asset.version).toBe('2.0');
  expect(doc.nodes).toHaveLength(show.fixtures.length + 1);
  expect(doc.meshes).toHaveLength(all.length + 1);
  expect(doc.nodes[0].mesh).toBe(doc.nodes[1].mesh);
  expect(doc.nodes[0].name).toContain(show.fixtures[0].name);
  expect(doc.nodes[0].translation).toEqual([5, 5, -8]);
  const key = doc.nodes[0].extras.oaRig;
  expect(doc.nodes.at(-1).extras).toEqual({ oaFrame: key });
  for (const [i, f] of show.fixtures.entries()) {
    const n = doc.nodes[i];
    expect(n.extras).toEqual({ oaMount: stableUuid(f.id).toLowerCase(), oaRig: key });
    expect(doc.meshes[n.mesh].primitives).toHaveLength(2);
  }
  expect(isFixturePlot(buf)).toBe(true);
  expect(isFixturePlot(exportGLB(show))).toBe(false);
  expect(reviewFixturePlot(show, buf).show).toBe(show);
});

it('reviews all 400 Nightfall mounts by ID, including float32, reordered objects and repeated names', () => {
  const s = productionNightfall(false, 'redrocks'),
    source = exportFixturePlot(s);
  const { doc } = read(source);
  expect(doc.nodes.length).toBe(401);
  expect(doc.meshes.length).toBe(4);
  expect(doc.nodes[0].name).toContain('U1/1');
  const roundtrip = edit(source, ({ nodes }) => {
    for (const n of nodes) if (n.translation) n.translation = n.translation.map(Math.fround);
    nodes.reverse();
  });
  expect(reviewFixturePlot(s, roundtrip).show).toBe(s);
  const moved = edit(roundtrip, ({ nodes }) => {
    for (const n of nodes)
      if (n.extras.oaMount) {
        n.name = 'Renamed';
        n.translation = n.translation.map((v: number, i: number) =>
          Math.fround(v + ([17, 7, -10][i] > v ? 1 : -1) * [0.01, 0.03, 0.02][i]),
        );
      }
  });
  const r = reviewFixturePlot(s, moved);
  expect(r).toMatchObject({ rows: 400, changed: 400 });
  expect(r.preview).toHaveLength(400);
  expect(r.show.cues).toBe(s.cues);
  expect(r.show.set).toBe(s.set);
  expect(r.show.effects).toBe(s.effects);
  for (const [i, f] of s.fixtures.entries()) {
    const next = r.show.fixtures[i];
    expect(r.preview[i].number).toBe(i + 1);
    expect(Math.abs(next.x - f.x) * 34).toBeCloseTo(0.01, 5);
    expect(Math.abs(next.depth - f.depth) * 20).toBeCloseTo(0.02, 5);
    expect(Math.abs(next.y - f.y) * 14).toBeCloseTo(0.03, 5);
    expect(next.personality).toBe(f.personality);
    expect({ ...next, x: f.x, y: f.y, depth: f.depth }).toEqual(f);
  }
  expect(() => reviewFixturePlot(r.show, moved)).toThrow(/exact stage/);
});

it('composes nested rotations, scales, matrices and translations in file space without changing orientation', () => {
  const s = rig(),
    buf = exportFixturePlot(s);
  const file = edit(buf, ({ nodes, scenes }) => {
    nodes[0].translation = [1, 2, -1];
    nodes[0].scale = [2, 2, 2];
    nodes[0].rotation = [1, 0, 0, 0];
    nodes.push({ children: [0], matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, -1, 1] });
    nodes.push({
      children: [3],
      rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
      scale: [2, 1, 1.5],
      translation: [8, 1, -1],
    });
    scenes[0].nodes = [4, 1, 2];
  });
  const reordered = { ...s, fixtures: [...s.fixtures].reverse() };
  const r = reviewFixturePlot(reordered, file);
  expect(r.preview).toEqual([
    {
      number: 2,
      name: s.fixtures[0].name,
      before: 'X 5 m, height 5 m, depth 8 m',
      after: 'X 6 m, height 5 m, depth 4 m',
    },
  ]);
  expect(r.show.fixtures[0]).toBe(s.fixtures[1]);
  expect(r.show.fixtures[1].x).toBeCloseTo(0.3);
  expect(r.show.fixtures[1].depth).toBeCloseTo(0.4);
  const f = r.show.fixtures[1];
  expect({ ...f, x: 0.25, depth: 0.8 }).toEqual(s.fixtures[0]);
});

it('accepts an indexed Blender-style return and rejects a corrupt index', () => {
  const s = rig(),
    source = exportFixturePlot(s);
  function indexed(corrupt: boolean) {
    return edit(source, ({ accessors, bufferViews, meshes }, bin) => {
      // Use the last stage triangle's bytes for a separate index accessor.
      const stage = accessors.at(-1),
        v = bufferViews.at(-1);
      stage.count -= 3;
      v.byteLength -= 36;
      const byteOffset = bin.length - 36;
      const indices = new Uint16Array(bin.buffer, bin.byteOffset + byteOffset, 3);
      indices.set([0, 1, corrupt ? 65535 : 2]);
      const id = accessors.length;
      accessors.push({ bufferView: bufferViews.length, count: 3, componentType: 5123, type: 'SCALAR' });
      bufferViews.push({ buffer: 0, byteOffset, byteLength: 6 });
      const p = meshes[0].primitives[0];
      meshes[0].primitives.push({ ...p, indices: id });
    });
  }
  expect(reviewFixturePlot(s, indexed(false)).show).toBe(s);
  expect(() => reviewFixturePlot(s, indexed(true))).toThrow();
});

it('ignores float32 jitter axis by axis, including a kilometre-wide venue', () => {
  const s = rig();
  s.venue.width = 1000;
  s.fixtures[0].x = 0.951234567;
  const source = exportFixturePlot(s);
  const moved = edit(source, ({ nodes }) => {
    nodes[0].translation = [Math.fround(s.fixtures[0].x * 1000), 10, -10];
  });
  expect(reviewFixturePlot(s, moved).show.fixtures[0]).toEqual({ ...s.fixtures[0], y: 0, depth: 1 });
});

it('keeps tagged files out of scenery routing when Blender stripped custom properties', () => {
  const s = rig();
  const file = edit(exportFixturePlot(s), (d) => {
    d.asset.generator = 'Blender';
    for (const n of d.nodes) delete n.extras;
  });
  expect(isFixturePlot(file)).toBe(true);
  expect(() => reviewFixturePlot(s, file)).toThrow(/Custom Properties/);
});

it('requires the original identities, venue and patch while allowing unrelated show edits', () => {
  const s = rig(),
    source = exportFixturePlot(s);
  const other = (partial: Partial<Fixture>) => ({
    ...s,
    fixtures: [{ ...s.fixtures[0], ...partial }, s.fixtures[1]],
  });
  for (const change of [{ x: 0.9 }, { depth: 0.9 }, { y: 0.9 }, { id: 'unknown' }, { dmxChannel: 50 }])
    expect(() => reviewFixturePlot(other(change), source)).toThrow(/exact stage/);
  expect(() => reviewFixturePlot({ ...s, venue: { ...s.venue, depth: 22 } }, source)).toThrow(/exact stage/);
  const changed = other({ name: 'New name', pan: 100, tilt: 26 });
  expect(reviewFixturePlot(changed, source).show).toBe(changed);
  expect(() => exportFixturePlot(other({ id: stableUuid('two') }))).toThrow(/duplicate fixture/);
  expect(() => exportFixturePlot({ ...s, fixtures: [] })).toThrow(/fixtures/);
});

const invalid: [string, (d: any, b: Uint8Array) => void][] = [
  ['duplicate mount', (d) => (d.nodes[1].extras = d.nodes[0].extras)],
  ['missing mount', (d) => d.scenes[0].nodes.shift()],
  ['missing reference', (d) => d.scenes[0].nodes.pop()],
  ['moved reference', (d) => (d.nodes.at(-1).translation = [0, 0.01, 0])],
  ['foreign identity', (d) => (d.nodes[0].extras.oaMount = stableUuid('other'))],
  ['foreign tag', (d) => (d.nodes[1].extras.oaRig = 'fake')],
  ['untagged mesh', (d) => delete d.nodes[0].extras],
  ['dangling mesh', (d) => (d.nodes[1].mesh = 444)],
  ['dangling node', (d) => d.scenes[0].nodes.push(400)],
  ['detached duplicate', (d) => d.nodes.push(d.nodes[0])],
  ['ambiguous scene', (d) => d.scenes.push(d.scenes[0])],
  ['duplicate parent', (d) => (d.nodes[0].children = [1])],
  ['cycle', (d) => (d.nodes[0].children = [0])],
  ['bad quaternion', (d) => (d.nodes[1].rotation = [0, 1, 0, 1])],
  ['invalid scale', (d) => (d.nodes[0].scale = [0, 1, 1])],
  ['null axis', (d) => (d.nodes[0].translation = [0, null, 0])],
  [
    'perspective',
    (d) =>
      d.nodes.push({ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0.1, 0, 0, 0, 1] }) &&
      d.scenes[0].nodes.push(3),
  ],
  ['both matrix and TRS', (d) => (d.nodes[0].matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])],
  [
    'sheared matrix',
    (d) =>
      d.nodes.push({ matrix: [1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }) && d.scenes[0].nodes.push(3),
  ],
  ['outside left', (d) => (d.nodes[0].translation = [-0.1, 5, -3])],
  ['outside upstage', (d) => (d.nodes[0].translation = [5, 5, -11])],
  ['below deck', (d) => (d.nodes[0].translation = [5, -0.1, -3])],
  ['beyond height', (d) => (d.nodes[0].translation = [5, 11, -3])],
  ['external link', (d) => (d.buffers[0].uri = 'file:///data.bin')],
  ['inline data', (d) => (d.buffers[0].uri = 'data:application/octet-stream;base64,AAAA')],
  ['unknown extension', (d) => (d.nodes[0].extensions = { EXT_mesh_gpu_instancing: {} })],
  ['invalid accessor', (d) => (d.accessors[0].count = 500000)],
  ['animation', (d) => (d.animations = [{}])],
  ['blend shape', (d) => (d.meshes[0].primitives[0].targets = [{}])],
  ['infinite coordinate', (_, b) => new DataView(b.buffer, b.byteOffset).setFloat32(0, Infinity, true)],
  ['baked location', (_, b) => new DataView(b.buffer, b.byteOffset).setFloat32(0, 5, true)],
];
it.each(invalid)('rejects %s without partially updating the show', (_, mutate) => {
  const s = rig(),
    before = structuredClone(s);
  const file = edit(exportFixturePlot(s), mutate);
  expect(() => reviewFixturePlot(s, file)).toThrow();
  expect(s).toEqual(before);
});

it('rejects oversized, truncated and ambiguous containers and repeated JSON keys', () => {
  const s = rig(),
    src = exportFixturePlot(s);
  const duplicate = edit(
    src,
    () => {},
    (text) => text.replace('"mesh":0', '"me\\u0073h":1,"mesh":0'),
  );
  expect(() => reviewFixturePlot(s, duplicate)).toThrow(/Duplicate GLB field/);
  for (const bad of [src.slice(0, -1), new ArrayBuffer(13 * 1024 * 1024), src.slice(0, 20)])
    expect(() => reviewFixturePlot(s, bad)).toThrow();
  const corrupted = src.slice(0);
  new DataView(corrupted).setUint32(16, 0, true);
  expect(() => reviewFixturePlot(s, corrupted)).toThrow();
});
