import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { listEquipmentModes, readEquipment } from '../equipmentRead';
import { writeGLB } from '../scenicGltf';
import { productionNightfall } from '../nightfallRig';
import { plotProfiles } from '../portablePlot';

const base = '<Model Name="Block" Length=".4" Width=".2" Height=".1" PrimitiveType="Cube"/>';
const offset = (x: number, y: number, z: number) => `{1,0,0,${x}}{0,1,0,${y}}{0,0,1,${z}}{0,0,0,1}`;
const mode = (name = 'Look', geometry = 'Root', channels = '') =>
  `<DMXMode Name="${name}" Geometry="${geometry}"><DMXChannels>${channels}</DMXChannels></DMXMode>`;
const channel = (target: string, axis: string, offset = '1') =>
  `<DMXChannel Offset="${offset}" Geometry="${target}"><LogicalChannel Attribute="${axis}"/></DMXChannel>`;
const scene = (tree: string, models = base, modes = mode()) =>
  `<GDTF DataVersion="1.2"><FixtureType Name="Test light"><Models>${models}</Models><Geometries>${tree}</Geometries><DMXModes>${modes}</DMXModes></FixtureType></GDTF>`;
const zip = (xml: string, files: Record<string, Uint8Array> = {}) =>
  zipSync({ 'description.xml': strToU8(xml), ...files }, { level: 0 });
const read = (xml: string, files: Record<string, Uint8Array> = {}) => readEquipment(zip(xml, files), 'Look');
const tree = '<Geometry Name="Root" Model="Block"/>';
const glb = new Uint8Array(writeGLB(new Float32Array([-1, -3, -2, 1, -3, -2, -1, -13, -4]), true));

describe('fixture body geometry', () => {
  it('uses selected mode channels, mixed axis tags and correctly rotated parent frames', () => {
    const xml = scene(
      `<Geometry Name="Root" Model="Block" Position="${offset(1, 2, 3)}">
      <Geometry Name="Turntable" Model="Block" Position="{0,1,0,0}{-1,0,0,0}{0,0,1,-0.25}{0,0,0,1}">
       <Axis Name="Rotor" Model="Block" Position="${offset(0.25, 0, -0.5)}">
        <Beam Name="Eye" BeamRadius=".034" BeamAngle="6" Position="{1,0,0,0}{0,0,-1,0}{0,1,0,-.125}{0,0,0,1}"/>
       </Axis>
      </Geometry>
     </Geometry><Geometry Name="Spare" Model="Block"/>`,
      base,
      mode('Look', 'Root', channel('Turntable', 'Pan') + channel('Rotor', 'Tilt', '3')) +
        mode('Fixed', 'Spare'),
    );
    const bytes = zip(xml + '\0');
    expect(listEquipmentModes(bytes)).toEqual(['Look', 'Fixed']);
    const b = readEquipment(bytes, 'Look');
    expect(b.name).toBe('Test light');
    expect(b.warnings).toEqual([]);
    expect(b.pan).toEqual({ origin: [1, 2, 2.75], axis: [0, 0, 1] });
    expect(b.tilt).toEqual({ origin: [1, 1.75, 2.25], axis: [0, -1, 0] });
    expect(b.parts.map((p) => p.joint)).toEqual(['fixed', 'pan', 'tilt']);
    expect(b.parts[2].vertices.slice(0, 3)).toEqual([0.9, 1.95, 2.2]);
    expect(b.beams).toEqual([
      { name: 'Eye', origin: [1, 1.75, 2.125], direction: [1, 0, 0], radius: 0.034, angle: 6, joint: 'tilt' },
    ]);
    expect(readEquipment(bytes, 'Fixed').parts.map((p) => p.name)).toEqual(['Spare']);
    expect(() => readEquipment(bytes, 'look')).toThrow(/matching/);
  });

  it('expands named reference trees, replaces only the instance root, and preserves glow-only lenses', () => {
    const refs = Array.from(
      { length: 100 },
      (_, i) =>
        `<GeometryReference Name="S${i}" Geometry="LED" ${i === 1 ? 'Model="Wide"' : ''} Position="${offset(i % 10, Math.floor(i / 10), 0)}"/>`,
    );
    const c = read(
      scene(
        `<Geometry Name="Root">${refs.join('')}</Geometry>
      <Geometry Name="LED" Model="Block"><Beam Model="Block" Name="Pixel" BeamType="None" Position="${offset(0, 0, -0.05)}"/></Geometry>`,
        base + base.replace('Block', 'Wide').replace('.4', '.8'),
      ),
    );
    expect(c.parts.length).toBe(200);
    expect(c.parts[0].indices).toBe(c.parts[4].indices);
    expect(c.parts[0].vertices).not.toBe(c.parts[4].vertices);
    expect(c.parts[2].vertices[0]).toBe(0.6);
    expect(c.parts[3].vertices[0]).toBe(0.8);
    expect(c.beams).toHaveLength(100);
    expect(c.beams[91]).toEqual({
      name: 'S91 / Pixel',
      origin: [1, 9, -0.05],
      direction: [0, 0, -1],
      joint: 'fixed',
      radius: 0.05,
      angle: 25,
      glow: true,
    });
  });

  it('maps referenced RGB cells by break and channel offsets despite reversed tree and shuffled channel order', () => {
    const pixels = Array.from(
      { length: 100 },
      (
        _,
        i,
      ) => `<GeometryReference Geometry="Emitter" Name="Pixel ${i + 1}" Position="${offset(i % 10, Math.floor(i / 10), 0)}">
 <Break DMXBreak="1" DMXOffset="${1 + i * 3}"/></GeometryReference>`,
    )
      .reverse()
      .join('');
    const channels = ['R', 'G', 'B']
      .map(
        (c, i) =>
          `<DMXChannel DMXBreak="Overwrite" Geometry="Emitter" Offset="${i + 1}"><LogicalChannel Attribute="ColorAdd_${c}"><ChannelFunction Attribute="ColorAdd_${c}" DMXFrom="0/1"/></LogicalChannel></DMXChannel>`,
      )
      .reverse()
      .join('');
    const xml = scene(
      `<Geometry Name="Root">${pixels}</Geometry><Beam Name="Emitter" Model="Block" BeamType="Glow"/>`,
      base,
      mode('Look', 'Root', channels),
    );
    const body = read(xml);
    expect(body.beams.map((b) => b.cell)).toEqual(Array.from({ length: 100 }, (_, i) => 100 - i));
    expect(body.beams.every((b, i) => b.name === body.parts[i].name)).toBe(true);
    const conflict = read(xml.replace('DMXOffset="298"', 'DMXOffset="1"'));
    expect(conflict.beams.every((b) => b.cell === undefined)).toBe(true);
    expect(conflict.warnings.join(' ')).toContain('verified patch');
  });
  it('leaves cylindrical apertures to the renderer, excludes unsupported output types and maintains passive artwork', () => {
    const result = read(
      scene(
        `<Geometry Name="Root" Model="Block"><Beam Name="Glow" Model="Lens" BeamType="Glow"/><Laser Name="Source"/></Geometry>`,
        base + base.replace('Block', 'Lens').replace('Cube', 'Cylinder'),
      ),
    );
    expect(result.parts).toHaveLength(1);
    expect(result.beams).toHaveLength(1);
    expect(result.beams[0].glow).toBe(true);
    expect(result.warnings.join(' ')).toContain('Specialist emitter omitted');
  });
  it('scales an authored embedded model about its pivot and flips only reflected instances', () => {
    const xml = scene(
      `<Geometry Name="Root" Model="Block" Position="${offset(0, 0, 0.5)}"><Geometry Name="Mirror" Model="Block" Position="{-1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}"/></Geometry>`,
      base.replace('<Model ', '<Model File="fixture" '),
    );
    const files = {
      'models/gltf/fixture.glb': glb,
      'models/3ds/fixture.3ds': new Uint8Array([3]),
      'models/gltf/not-used.glb': new Uint8Array(),
    };
    const [a, b] = read(xml, files).parts;
    expect(a.source).toBe('glb');
    expect(a.doubleSided).toBe(true);
    expect(a.indices.flatMap((i) => a.vertices.slice(3 * i, 3 * i + 3))).toEqual([
      -0.2, 0.2, 0.47, 0.2, 0.2, 0.47, -0.2, 0.4, 0.37,
    ]);
    expect(b.indices).toEqual([a.indices[0], a.indices[2], a.indices[1]]);
    expect(b.vertices[0]).toBe(-a.vertices[0]);
    const damaged = zip(xml, files);
    const where = Array.from(damaged).findIndex((_, i) =>
      [103, 108, 84, 70].every((v, j) => damaged[i + j] === v),
    );
    expect(where).toBeGreaterThan(0);
    damaged[where + 30] ^= 1;
    expect(() => readEquipment(damaged, 'Look')).toThrow(/checksum/);
  });

  it('keeps a shared pivot fixed and warns about manual adjustment', () => {
    const b = read(
      scene(tree, base, mode('Look', 'Root', channel('Root', 'Pan', 'None') + channel('Root', 'Tilt'))),
    );
    expect(b.pan).toBeUndefined();
    expect(b.tilt).toBeUndefined();
    expect(b.parts[0].joint).toBe('fixed');
    expect(b.warnings.join(' ')).toMatch(/no DMX offset.*separate nested pivots/);
  });
  it('preserves measured primitive bounds and supports repeated zero-position geometry', () => {
    for (const kind of ['Cube', 'Yoke', 'Cylinder', 'Sphere', 'Head', 'Base1_1', 'Scanner1_1']) {
      const shape = read(scene(tree, base.replace('Cube', kind))).parts[0];
      for (const [axis, dimension] of [0.4, 0.2, 0.1].entries()) {
        const values = shape.vertices.filter((_, i) => i % 3 === axis);
        expect(Math.max(...values) - Math.min(...values)).toBeCloseTo(dimension, 10);
      }
      expect(Math.max(...shape.indices)).toBeLessThan(shape.vertices.length / 3);
    }
  });
  it.each([true, false])(
    'reads all seven planning shapes from the 400-unit Nightfall plot, compact=%s',
    (compact) => {
      const s = productionNightfall(compact, 'redrocks');
      const plan = plotProfiles(s.fixtures);
      expect(plan.links).toHaveLength(400);
      expect(plan.profiles).toHaveLength(7);
      for (const p of plan.profiles) {
        const modes = listEquipmentModes(p.bytes);
        expect(modes).toHaveLength(1);
        const b = readEquipment(p.bytes, modes[0]);
        expect(b.parts.length).toBeGreaterThan(0);
        expect(b.parts.some((part) => part.source === 'glb')).toBe(true);
        expect(b.parts.every((part) => part.vertices.every(Number.isFinite))).toBe(true);
      }
    },
  );
});

describe('fixture file bounds', () => {
  it('rejects a broken description, path traversal, ambiguous entries and remote references', () => {
    const xml = scene(tree);
    const saved = zip(xml);
    const where = saved.findIndex((v, i) => v === 60 && saved[i + 1] === 71);
    expect(where).toBeGreaterThan(0);
    saved[where] ^= 1;
    expect(() => listEquipmentModes(saved)).toThrow(/checksum/);
    expect(() => read(xml, { 'DESCRIPTION.xml': strToU8(xml) })).toThrow(/Duplicate/);
    expect(() => read(xml, { '../mesh': glb })).toThrow(/file list/);
    expect(() => read(xml.replace('<Model ', '<Model File="https://example.org/body" '))).toThrow(
      /local GDTF/,
    );
    expect(() => read(xml + '\0\0')).toThrow(/XML/);
    expect(() => read('<!DOCTYPE GDTF>' + xml)).toThrow(/XML/);
    expect(() => read(scene(tree, base, mode() + mode()))).toThrow(/duplicate/);
  });

  it.each([
    '{0,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}',
    offset(110, 0, 0),
    offset(0, 0, 0).replace('{1', '{a'),
    '{1,0,0,0}{0,1,0,0}{0,0,1,0}{1,0,0,1}',
  ])('rejects singular or malformed positions %s', (p) => {
    expect(() => read(scene(`<Geometry Name="Root" Model="Block" Position="${p}"/>`))).toThrow(/position/);
  });
  it('rejects unresolved / cyclic references and repeated-geometry expansion over budget', () => {
    expect(() => read(scene('<GeometryReference Name="Root" Geometry="Root"/>'))).toThrow(/Cyclic/);
    expect(() => read(scene('<GeometryReference Name="Root" Geometry="Alt"/>'))).toThrow(/Unresolved/);
    expect(() => read(scene('<Geometry Name="Root" Model="Unknown"/>'))).toThrow(/unknown model/);
    const refs = Array.from({ length: 380 }, (_, i) => `<GeometryReference Name="S${i}" Geometry="Shape"/>`);
    expect(() =>
      read(
        scene(
          `<Geometry Name="Root">${refs.join('')}</Geometry><Geometry Name="Shape" Model="Block"/>`,
          base.replace('Cube', 'Sphere'),
        ),
      ),
    ).toThrow(/48,000/);
  });
});
