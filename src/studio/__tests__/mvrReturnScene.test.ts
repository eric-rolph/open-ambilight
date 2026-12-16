import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { compareReturnedMounts as compare } from '../mvrCompare';
import { writeGLB } from '../scenicGltf';

const id = (n: number) => '443b46f0-1720-4da3-be72-' + String(n).padStart(12, '0');
const move = (x: number) => '<Matrix>{1,0,0}{0,1,0}{0,0,1}{' + x + ',0,0}</Matrix>';
const mesh = '<Geometry3D fileName="rail.glb"/>';
const triangle = [0, 0, 0, 1, 0, 0, 1, 1, 0];
const glb = (v: number[], double = false) => new Uint8Array(writeGLB(Float32Array.from(v), double));
const symbol = (n: number) => '<Symbol symdef="' + id(n) + '"/>';
const def = (n: number, body: string) =>
  '<Symdef uuid="' + id(n) + '"><ChildList>' + body + '</ChildList></Symdef>';
function body(tag = 'Truss', n = 1, geometry = mesh, settings = '', label = 'Rail') {
  return (
    '<' +
    tag +
    ' uuid="' +
    id(n) +
    '" name="' +
    label +
    '">' +
    settings +
    '<Geometries>' +
    geometry +
    '</Geometries></' +
    tag +
    '>'
  );
}
function archive(
  objects = body(),
  options: { model?: Uint8Array | null; aux?: string; vw?: boolean; layer?: string } = {},
) {
  const xml =
    '<GeneralSceneDescription verMajor="1" verMinor="6" provider="' +
    (options.vw ? 'Vectorworks' : 'Studio') +
    '"><Scene><Layers><Layer uuid="' +
    id(9) +
    '" name="' +
    (options.layer ?? 'Main') +
    '"><ChildList>' +
    objects +
    '</ChildList></Layer></Layers><AUXData>' +
    (options.aux ?? '') +
    '</AUXData></Scene></GeneralSceneDescription>';
  return zipSync({
    'GeneralSceneDescription.xml': strToU8(xml),
    'lamp.gdtf': strToU8('opaque'),
    ...(options.model === null ? {} : { 'rail.glb': options.model ?? glb(triangle) }),
  });
}

describe('MVR return scene fidelity', () => {
  it('reports lost or reparented focus marks on a Spotlight return even with no current assignment', () => {
    const mark = '<FocusPoint uuid="' + id(77) + '" name="Downstage"/>';
    const sent = archive(body() + mark, { vw: true });
    const grouped = '<GroupObject uuid="' + id(78) + '"><ChildList>' + mark + '</ChildList></GroupObject>';
    const returned = (extra: string) => archive(body() + extra, { vw: true });
    expect(compare(sent, returned(mark)).issues).toEqual([]);
    expect(compare(sent, returned(grouped)).issues.join()).toMatch(/FocusPoint.*parent group/);
    expect(compare(sent, returned('')).issues.join()).toMatch(/FocusPoint.*missing/);
    expect(compare(returned(''), sent).issues.join()).toMatch(/FocusPoint.*added/);
  });

  it('checks stand-alone scenery, moved parents and members, missing and extra objects', () => {
    const items = body() + body('Support', 2) + body('VideoScreen', 3);
    const src = archive(items);
    expect(compare(src, src)).toMatchObject({ expected: 3, returned: 3, issues: [] });
    expect(compare(src, archive(body('Truss', 1, mesh, move(2)))).issues.join()).toMatch(
      /placement.*Missing.*Missing/,
    );
    expect(compare(archive(), src).issues.join()).toMatch(/Support.*Unexpected.*VideoScreen.*Unexpected/);
    expect(compare(src, archive(items, { layer: 'Rebuild' })).issues).toHaveLength(3);
    expect(compare(src, archive(items, { model: null })).issues.join()).toContain('Missing model');
    expect(compare(src, archive(items, { model: Uint8Array.of(1, 2) })).issues.join()).toContain('decode');
  });

  it('matches composed symbols and flags retargeting identical geometry, cycles and dangling references', () => {
    const item = body('Truss', 1, symbol(2));
    const revision = (inner: string) => archive(item, { aux: def(2, inner) + def(3, mesh) + def(4, mesh) });
    const src = revision(symbol(3));
    expect(compare(src, src).issues).toEqual([]);
    expect(compare(src, revision(symbol(4))).issues.join()).toContain('Symbol definition links');
    expect(compare(src, revision(symbol(2))).issues.join()).toContain('Cyclic');
    expect(compare(src, revision(symbol(5))).issues.join()).toContain('Unresolved Symdef');
    expect(compare(src, revision(symbol(3) + move(2))).issues.length).toBeGreaterThan(0);
    const moved = archive(item, {
      aux: def(2, symbol(3)) + def(3, mesh.replace('/>', '>' + move(1) + '</Geometry3D>')),
    });
    expect(compare(src, moved).issues.join()).toContain('placement');
  });

  it('checks topology and sidedness where world bounds and vertices alone agree', () => {
    const src = archive(body(), { model: glb([...triangle, 0, 0, 0, 1, 1, 0, 0, 1, 0]) });
    const other = archive(body(), { model: glb([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]) });
    expect(compare(src, other).issues.join()).toContain('connectivity');
    expect(
      compare(archive(), archive(body(), { model: glb([1, 1, 0, 1, 0, 0, 0, 0, 0]) })).issues.join(),
    ).toContain('winding');
    expect(compare(archive(), archive(body(), { model: glb(triangle, true) })).issues.join()).toContain(
      'sidedness',
    );
    expect(compare(archive(), archive(body(), { model: glb([1, 0, 0, 1, 1, 0, 0, 0, 0]) })).issues).toEqual(
      [],
    );
  });

  it('checks an observed Vectorworks wrapper with baked position and double-sided reversed triangles', () => {
    const src = archive(body('SceneObject', 1, mesh, move(1000)));
    const wrapped = (n = 1) =>
      '<GroupObject uuid="' +
      id(n) +
      '"><ChildList>' +
      body('SceneObject', 3, mesh, '', 'Geometry') +
      '</ChildList></GroupObject>';
    const vertices = [2, 1, 0, 2, 0, 0, 1, 0, 0];
    const returned = archive(wrapped(), { vw: true, model: glb(vertices, true) });
    const report = compare(src, returned);
    expect(report.issues).toEqual([]);
    expect(report.scene).toEqual({ expected: 1, returned: 1, requiresReview: true });
    expect(report.notes.join()).toMatch(/Vectorworks.*winding.*1 world triangle/);
    expect(compare(returned, returned).issues).toEqual([]);
    expect(compare(src, archive(wrapped(), { vw: true, model: glb(vertices) })).issues.join()).toContain(
      'winding',
    );
    expect(compare(src, archive(wrapped(), { vw: true })).issues.join()).toContain('placement');
    expect(compare(src, archive(wrapped(4), { vw: true })).issues.join()).toContain('Missing');
    expect(compare(src, archive(wrapped() + wrapped(), { vw: true })).issues.join()).toContain('Duplicate');
  });

  it('reports changes to rig links, controls and geometry even with the same fixture patch', () => {
    const lamp = (settings: string) =>
      '<Fixture uuid="' +
      id(10) +
      '"><GDTFSpec>lamp.gdtf</GDTFSpec>' +
      '<Addresses><Address>1</Address></Addresses>' +
      settings +
      '</Fixture>';
    const src = archive(lamp('') + body());
    const changed = archive(
      lamp('<DMXInvertTilt>true</DMXInvertTilt><Position>' + id(12) + '</Position>') +
        body('Truss', 1, mesh, move(0.0011)),
    );
    expect(compare(src, changed).issues.join()).toMatch(/Position.*DMXInvertTilt.*placement/);
    expect(compare(src, archive(lamp('') + body('Truss', 1, mesh, move(0.0009)))).issues).toEqual([]);
    const dropped = compare(
      archive(lamp('<Function>Wash</Function>') + body()),
      archive(lamp('') + body(), { vw: true }),
    );
    expect(dropped.scene.requiresReview).toBe(true);
    expect(dropped.notes.join()).toContain('Function labels omitted');
    expect(compare(src, src).scene.requiresReview).toBe(false);
    const commands = '<CustomCommands><CustomCommand>unexpected</CustomCommand></CustomCommands>';
    expect(compare(src, archive(lamp(commands) + body(), { vw: true })).issues.join()).toContain(
      'CustomCommands',
    );
    const badRef = '<Classing>' + id(37) + '</Classing>';
    expect(compare(src, archive(lamp(badRef) + body())).issues.join()).toContain('Class');
  });
});
