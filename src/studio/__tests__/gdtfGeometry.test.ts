import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importGdtf, readGdtfModes } from '../fixtureImport';
import { readEquipment } from '../equipmentRead';
import { readyBody } from '../bodyLibrary';
import { applyPersonality } from '../personalities';
import { readMvrDocument } from '../mvr';
import { buildPatch, encodeDmx } from '../patch';
import { fixture } from '../presets';

const ref = (name: string, model: string, breaks: string, x = 0) =>
  `<GeometryReference Name="${name}" Geometry="${model}" Position="{1,0,0,${x}}{0,1,0,0}{0,0,1,0}{0,0,0,1}">${breaks}</GeometryReference>`;
const link = (offset: string, n = 1) => `<Break DMXOffset="${offset}" DMXBreak="${n}"/>`;
const beam = '<Beam Name="Lamp" BeamType="Glow" Model="Lens"/>';
const rgb = (name = 'Lamp', n = 'Overwrite') =>
  ['B', 'R', 'G']
    .map(
      (c, i) =>
        `<DMXChannel Geometry="${name}" DMXBreak="${n}" Offset="${[3, 1, 2][i]}"><LogicalChannel Attribute="ColorAdd_${c}">
    <ChannelFunction Attribute="ColorAdd_${c}" DMXFrom="0/1"/></LogicalChannel></DMXChannel>`,
    )
    .join('');
const archive = (parts: string, channels = rgb(), models = beam, dependencies = '') =>
  zipSync({
    'description.xml': strToU8(`<GDTF DataVersion="1.2"><FixtureType Name="Pixel">
    <Models><Model Name="Lens" PrimitiveType="Cube" Length=".04" Width=".04" Height=".04"/></Models>
    <Geometries><Geometry Name="Main">${parts}</Geometry>${models}</Geometries>
    <DMXModes><DMXMode Name="Tile" Geometry="Main"><DMXChannels>${channels}</DMXChannels>${dependencies}</DMXMode></DMXModes>
  </FixtureType></GDTF>`),
  });
const modulePair = (west = '<Break/>') =>
  ref('East', 'Lamp', link('1.004'), 0.2) + ref('West', 'Lamp', west, -0.2);
const pair = '<Geometry Name="Pair">' + modulePair() + '</Geometry>' + beam;

const dimmer = `<DMXChannel Geometry="Lamp"><LogicalChannel Attribute="Dimmer" Master="Grand">
  <ChannelFunction Attribute="Dimmer">
    <ChannelSet DMXFrom="0/1" PhysicalTo="0"/>
    <ChannelSet DMXFrom="1/1"/>
    <ChannelSet DMXFrom="255/1" PhysicalFrom="1"/>
  </ChannelFunction></LogicalChannel></DMXChannel>`;
const links = '<Relations>' + ['R', 'G', 'B'].map((component) => {
  const a = 'ColorAdd_' + component;
  return `<Relation Master="Lamp_Dimmer" Follower="Lamp_${a}.${a}.${a} 1" Type="Multiply"/>`;
}).join('') + '</Relations>';
const split = ref('A', 'Lamp', link('4', 2)) + ref('B', 'Lamp', link('1', 1)) + ref('C', 'Lamp', link('1', 2));

describe('GDTF geometry instance addressing', () => {
  it('resolves default function names and an annotated virtual dimmer per physical cell across breaks', () => {
    const data = archive(split, dimmer + rgb(), beam, links);
    const profiles = importGdtf(data);
    expect(profiles.map((p) => p.cells)).toEqual([1, 2]);
    expect(profiles.map((p) => p.channels.length)).toEqual([3, 6]);
    for (const p of profiles) {
      const masters = p.fidelity!.channels.filter((c) => c.attribute === 'Dimmer');
      expect(masters).toHaveLength(1);
      expect(masters[0]).toMatchObject({ offsets: [], master: 'Grand' });
    }
    expect(readEquipment(data, 'Tile').beams.map((b) => [b.dmxBreak, b.cell])).toEqual([
      [2, 2], [1, 1], [2, 1],
    ]);
    const fixtures = profiles.map((p, i) => applyPersonality(
      fixture('spot', 'truss', .5, .5, .5, { id: 'strip' + i, dmxUniverse: i + 1, dmxChannel: 1 }), p, true,
    ));
    const patch = buildPatch(fixtures);
    const frame = encodeDmx(patch, new Map([
      [fixtures[0].id, Uint8Array.of(41, 17, 100)],
      [fixtures[1].id, Uint8Array.of(255, 10, 3, 97, 66, 21)],
    ]));
    expect(patch.rows.map((r) => [...frame.slice(r.spans[0].offset, r.spans[0].offset + r.channels)])).toEqual([
      [41, 17, 100], [255, 10, 3, 97, 66, 21],
    ]);
  });
  it('validates independent direct groups and does not expose a partially linked break', () => {
    const both = dimmer + rgb('Lamp', '1');
    const direct = both + (dimmer + rgb('Lamp', '2')).replaceAll('Lamp', 'Fill');
    const dual = links.replace('</Relations>', '') + links.replace('<Relations>', '').replaceAll('Lamp', 'Fill');
    const read = (body: string, relations: string) =>
      importGdtf(archive('<Beam Name="Lamp"/><Beam Name="Fill"/>', body, '', relations));
    expect(read(direct, dual).map((p) => p.fidelity!.channels.filter((c) => !c.offsets.length).map((c) => c.geometry)))
      .toEqual([['Lamp'], ['Fill']]);
    for (const invalid of [
      dual.replace('Multiply', 'Override'),
      dual.replace('Lamp_ColorAdd_R.', 'Fill_ColorAdd_R.'),
      dual.replace('ColorAdd_R 1', 'ColorAdd_R 2'),
      dual.replace(/<Relation .*?\/>/, ''),
    ]) expect(() => read(direct, invalid)).toThrow(/linked/);
    for (const invalid of [
      direct.replace('DMXBreak="2"', 'DMXBreak="1"'),
      direct.replace('Master="Grand"', 'Master="Group"'),
      direct.replace('PhysicalTo="0"', 'PhysicalTo="1"'),
      direct.replace('DMXFrom="1/1"', 'DMXFrom="25/1"'),
    ]) expect(() => read(invalid, dual)).toThrow();
  });
  it('uses Table 49 defaults for both the beam and the RGB patch', () => {
    const implicit = archive(modulePair());
    const explicit = archive(modulePair(link('1')));
    expect(importGdtf(implicit)).toEqual(importGdtf(explicit));
    const body = readEquipment(implicit, 'Tile');
    expect(body).toEqual(readEquipment(explicit, 'Tile'));
    expect(body.beams.map((b) => b.cell)).toEqual([2, 1]);
    expect(body.warnings).toEqual([]);
    const [p] = importGdtf(implicit);
    expect(readyBody(applyPersonality(fixture('spot', 'truss'), p), body)).toBe(true);
  });
  it('composes nested reference offsets and binds by instance, not tree order', () => {
    const parts = ref('Right', 'Pair', link('8'), 1) + ref('Left', 'Pair', link('2'), -1);
    const data = archive(parts, rgb(), pair);
    const body = readEquipment(data, 'Tile');
    expect(body.beams.map((b) => [b.origin[0], b.cell])).toEqual([
      [1.2, 4],
      [0.8, 3],
      [-0.8, 2],
      [-1.2, 1],
    ]);
    expect(body.warnings).toEqual([]);
    const [p] = importGdtf(data);
    expect(
      p.fidelity!.channels.filter((c) => c.attribute === 'ColorAdd_R').map((c) => [c.instance, c.offsets]),
    ).toEqual([
      ['Right / East', [11]],
      ['Right / West', [8]],
      ['Left / East', [5]],
      ['Left / West', [2]],
    ]);
    const f = applyPersonality(fixture('spot', 'truss'), p, true);
    const colors = Uint8Array.of(16, 32, 48, 10, 20, 30, 160, 170, 180, 90, 80, 70);
    const patch = buildPatch([f]);
    const start = patch.rows[0].spans[0].offset;
    const packet = encodeDmx(patch, new Map([[f.id, colors]]));
    expect([...packet.slice(start, start + 13)]).toEqual([0, ...colors]);
  });
  it('binds direct and parent-controlled cells to the corresponding lens', () => {
    const direct = archive(
      '<Beam Name="R" BeamType="Glow"/><Beam Name="L" BeamType="Glow"/>',
      rgb('R', '1').replace(/Offset="(\d)"/g, (_, n) => 'Offset="' + (+n + 3) + '"') + rgb('L', '1'),
      '',
    );
    const parent = archive(
      modulePair().replaceAll('Geometry="Lamp"', 'Geometry="Pod"'),
      rgb('Pod'),
      '<Geometry Name="Pod">' + beam + '</Geometry>',
    );
    for (const data of [direct, parent])
      expect(readEquipment(data, 'Tile').beams.map((b) => b.cell)).toEqual([2, 1]);
  });
  it('routes Overwrite to independent MVR addresses and guards shared body ownership', () => {
    const data = archive(ref('East', 'Lamp', link('1', 2)) + ref('West', 'Lamp', '<Break/>'));
    const body = readEquipment(data, 'Tile');
    expect(body.breakCount).toBe(2);
    expect(body.beams.map((b) => [b.dmxBreak, b.cell])).toEqual([
      [2, 1],
      [1, 1],
    ]);
    expect(body.warnings.join(' ')).toMatch(/local to each DMX break/);
    const mvr = zipSync({
      'Array.gdtf': data,
      'GeneralSceneDescription.xml': strToU8(`<GeneralSceneDescription verMajor="1" verMinor="6">
        <Scene><Layers><Layer><ChildList><Fixture uuid="9bdda126-3c20-4925-8207-4b4a38488374" name="Array">
        <GDTFSpec>Array</GDTFSpec><GDTFMode>Tile</GDTFMode><Addresses>
        <Address break="1">5.100</Address><Address break="0">2.510</Address></Addresses>
        </Fixture></ChildList></Layer></Layers></Scene></GeneralSceneDescription>`),
    });
    const { fixtures } = readMvrDocument(mvr, { width: 20, depth: 18, height: 8 });
    expect(fixtures.map((f) => [f.enabled, f.dmxUniverse, f.dmxChannel])).toEqual([
      [false, 2, 510],
      [false, 5, 100],
    ]);
    expect(fixtures.map((f) => f.personality!.fidelity!.channels[0].instance)).toEqual(['West', 'East']);
    expect(fixtures.every((f) => !readyBody(f, body))).toBe(true);
    const colors = new Map([
      [fixtures[0].id, Uint8Array.of(101, 22, 32)],
      [fixtures[1].id, Uint8Array.of(12, 20, 54)],
    ]);
    for (const enabled of [false, true]) {
      const patch = buildPatch(fixtures.map((f) => ({ ...f, enabled })));
      const frame = encodeDmx(patch, colors);
      expect(patch.rows.map((r) => [...frame.slice(r.spans[0].offset, r.spans[0].offset + 3)])).toEqual(
        enabled
          ? [
              [101, 22, 32],
              [12, 20, 54],
            ]
          : [
              [0, 0, 0],
              [0, 0, 0],
            ],
      );
    }
  });
  it('retains explicitly numbered breaks on one reference with distinct offsets', () => {
    const data = archive(
      ref('Both', 'Lamp', link('2', 1) + link('4', 2)),
      rgb('Lamp', '1') + rgb('Lamp', '2'),
    );
    const assembly = readEquipment(data, 'Tile');
    expect(assembly.breakCount).toBe(2);
    expect(assembly.beams[0].cell).toBeUndefined();
    expect(assembly.warnings.join(' ')).toMatch(/verified patch/);
    expect(importGdtf(data).map((p) => p.channels.map((c) => c.role))).toEqual([
      ['off', 'red', 'green', 'blue'],
      ['off', 'off', 'off', 'red', 'green', 'blue'],
    ]);
  });
  it.each([
    ['ambiguous overwrite', ref('West', 'Lamp', link('1') + link('1', 2))],
    ['empty offset', ref('West', 'Lamp', link(''))],
    ['duplicate break', ref('West', 'Lamp', link('1') + link('4'))],
    ['unknown break', ref('West', 'Lamp', link('1', 3))],
    ['missing break', ref('West', 'Lamp', '')],
    ['colliding slots', modulePair(link('2'))],
    ['duplicate references', ref('A', 'Lamp', link('1')) + ref('A', 'Lamp', link('4'))],
    ['out of range', ref('West', 'Lamp', link('511'))],
    ['cycle', ref('Bad', 'Main', '<Break/>')],
  ])('rejects %s without admitting a partial patch', (_, parts) => {
    const [mode] = readGdtfModes(archive(parts));
    expect(mode.error).toBeTruthy();
    expect(mode.profile).toBeUndefined();
    expect(mode.breaks).toBeUndefined();
  });
  it('warns when the geometry survives but the enclosing reference has no matching break', () => {
    const data = archive(ref('Outer', 'Pair', link('1', 2)), rgb(), pair);
    expect(() => importGdtf(data)).toThrow(/Missing DMX break 1/);
    const body = readEquipment(data, 'Tile');
    expect(body.warnings.join(' ')).toMatch(/verified patch/);
    expect(body.beams.every((b) => !b.cell)).toBe(true);
  });
});
