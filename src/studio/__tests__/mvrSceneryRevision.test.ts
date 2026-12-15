import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { inspectMvr } from '../mvrScene';
import { reviseMvrScenery } from '../mvrSceneryRevision';
import { transform, type SetPiece } from '../scenic';
import { writeGLB } from '../scenicGltf';

const venue = { width: 24, height: 12, depth: 16 };
const uuid = (n: number) => 'd4876124-a89a-4460-9a9e-' + String(n).padStart(12, '0');
const scene = 'GeneralSceneDescription.xml';
const vendor = '<UserData><Data provider="Example" ver="1"><Extra value="a&amp;b"/></Data></UserData>';
function archive(child = '', name = 'deck') {
  const object = (i: number) => `<SceneObject uuid="${uuid(i)}" name="Stage ${i}">
    <Geometries><Symbol uuid="${uuid(i + 5)}" symdef="${uuid(10)}"><Matrix>{1,0,0}{0,1,0}{0,0,1}{${i * 1000},0,0}</Matrix></Symbol></Geometries>${i === 2 ? child : ''}</SceneObject>`;
  const xml = `<GeneralSceneDescription verMajor="1" verMinor="6">${vendor}
    <Scene><Layers><Layer name="Decks" uuid="${uuid(1)}"><ChildList>
    <GroupObject uuid="${uuid(4)}"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{1000,-500,1000}</Matrix>
    <ChildList>${object(2)}${object(3)}</ChildList></GroupObject>
    </ChildList></Layer></Layers><AUXData><Symdef uuid="${uuid(10)}"><ChildList>
      <Geometry3D fileName="${name}"/><Geometry3D fileName="rail.glb"/>
    </ChildList></Symdef></AUXData></Scene></GeneralSceneDescription>`;
  function chunk(tag: number, ...payload: Uint8Array[]) {
    const data = new Uint8Array([0, 0, 0, 0, 0, 0, ...payload.flatMap((a) => Array.from(a))]);
    const view = new DataView(data.buffer);
    view.setUint16(0, tag, true);
    view.setUint32(2, data.length, true);
    return data;
  }
  const verts = chunk(
    0x4110,
    new Uint8Array([3, 0]),
    new Uint8Array(new Float32Array([0, 0, 0, 1000, 0, 0, 0, 500, 250]).buffer),
  );
  const faces = chunk(0x4120, new Uint8Array([1, 0, 0, 0, 1, 0, 2, 0, 7, 0]));
  const legacy = chunk(
    0x4d4d,
    chunk(0x3d3d, chunk(0x4000, new Uint8Array([65, 0]), chunk(0x4100, verts, faces))),
  );
  return zipSync({
    [scene]: strToU8(xml),
    'deck.3ds': legacy,
    'rail.glb': new Uint8Array(writeGLB(new Float32Array([0, 0, 0, 0, 0.2, 0, 0, 0, -0.2]))),
    'vendor.dat': new Uint8Array([21, 37, 54]),
  });
}
function points(p: SetPiece) {
  const place = transform(p, [p.x, p.y, p.z]);
  const { vertices: v, indices } = p.mesh!;
  return indices.map((i) => place(v[i * 3] * p.width, v[i * 3 + 1] * p.height, v[i * 3 + 2] * p.depth));
}
describe('MVR scenic source revision', () => {
  it.each(['deck', 'deck.3ds'])(
    'resolves legacy %s with correct millimetres, axes and face order',
    async (name) => {
      const study = await inspectMvr(archive('', name), venue);
      expect(study.sceneryErrors).toEqual([]);
      expect(study.placements).toBe(4);
      const p = study.items[0].preview;
      expect(points(p).slice(0, 3)).toEqual([
        [13, 1, 9.5],
        [12.5, 1.25, 9.5],
        [13, 1, 10.5],
      ]);
    },
  );
  it('moves a single shared symbol under a rotated parent without changing the other instance or resources', async () => {
    const source = archive();
    const study = await inspectMvr(source, venue);
    const set = study.items.map((i) => i.preview);
    expect((await reviseMvrScenery(source, set, venue)).bytes).toBeUndefined();
    const p = set[0];
    p.x += 0.25;
    p.width *= 1.3;
    p.height *= 2;
    p.depth *= 0.7;
    p.yaw = 58;
    p.pitch = 14;
    p.roll = -10;
    const { bytes, report } = await reviseMvrScenery(source, [p], venue);
    expect(report.edits.map((e) => e.uuid)).toEqual([uuid(2)]);
    const before = unzipSync(source),
      after = unzipSync(bytes!);
    expect(strFromU8(after[scene])).toContain(vendor);
    for (const file of Object.keys(before)) if (file !== scene) expect(after[file]).toEqual(before[file]);
    const result = await inspectMvr(bytes!, venue);
    expect(result.sceneryErrors).toEqual([]);
    expect(result.items[1]).toEqual(study.items[1]);
    const actual = points(result.items[0].source).flat();
    points(p)
      .flat()
      .forEach((n, i) => expect(actual[i]).toBeCloseTo(n, 7));
  });
  it('rejects changed topology, stale UUIDs and parent movement', async () => {
    const source = archive('<ChildList><GroupObject uuid="' + uuid(15) + '"/></ChildList>');
    const p = (await inspectMvr(source, venue)).items[0].source;
    p.x += 1;
    await expect(reviseMvrScenery(source, [p], venue)).rejects.toThrow(/children/);
    await expect(reviseMvrScenery(source, [{ ...p, id: 'mvr-' + uuid(888) }], venue)).rejects.toThrow(/UUID/);
    p.mesh!.vertices[0] = 0.21;
    await expect(reviseMvrScenery(source, [p], venue)).rejects.toThrow(/Geometry differs/);
  });
});
