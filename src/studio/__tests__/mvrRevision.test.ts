import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, importMvrForStudio } from '../mvr';
import { reviseMvr } from '../mvrRevision';
import { moveHung } from '../hanging';
import { createPiece } from '../scenic';
import { createShow } from '../presets';

const scene = 'GeneralSceneDescription.xml';
const venue = { width: 20, depth: 10, height: 8 };
const channels = ['ColorAdd_R', 'ColorAdd_G', 'ColorAdd_B'].map(
  (role, i) =>
    `<DMXChannel Offset="${i + 1}" Geometry="Body"><LogicalChannel Attribute="${role}">
    <ChannelFunction Attribute="${role}"/></LogicalChannel></DMXChannel>`,
);
const resources = {
  'Lamp.gdtf': zipSync({
    'description.xml': strToU8(`<GDTF DataVersion="1.2"><FixtureType Manufacturer="Studio" Name="Lamp">
      <Geometries><Geometry Name="Body"/></Geometries>
      <DMXModes><DMXMode Name="RGB" Geometry="Body"><DMXChannels>${channels.join('')}</DMXChannels>
      </DMXMode></DMXModes></FixtureType></GDTF>`),
  }),
  'Deck.glb': new Uint8Array([0, 255, 12, 101, 128]),
  'Notes.txt': strToU8('Lighting plot · revision 1'),
};

function lamp(id: number, address: string, extra = '') {
  return `<Fixture name="Lamp ${id}" uuid="383aeb6f-7655-4f36-b118-eaeab79cd5d${id}">
    ${extra}<GDTFSpec>Lamp.gdtf</GDTFSpec><GDTFMode>RGB</GDTFMode>
    <FixtureID>L${id}</FixtureID><UnitNumber>${id}</UnitNumber>
    <Addresses><Address break="0">${address}</Address></Addresses></Fixture>`;
}

const layer = '{0,1,0}{-1,0,0}{0,0,1}{1000,-2000,500}';
const group = '{0.6,-0.8,0}{-0.8,-0.6,0}{0,0,-1}{40,50,3000}';
const lower = '{1,0,0}{0,1,0}{0,0,1}{200,100,3600}';
function plot(extra = '') {
  const bytes = zipSync({
    [scene]: strToU8(`<GeneralSceneDescription verMajor="1" verMinor="6">
      <UserData><Data provider="Drafting"><Note>Keep this</Note></Data></UserData>
      <Scene><Layers><Layer name="Rig"><Matrix>${layer}</Matrix><ChildList>
        <SceneObject name="Deck"><Geometries><Geometry3D fileName="Deck.glb"/></Geometries></SceneObject>
        <GroupObject name="Bridge"><Matrix>${group}</Matrix><ChildList>
          ${lamp(1, '1.1', extra)}${lamp(2, '10', '<Matrix>' + lower + '</Matrix>')}
        </ChildList></GroupObject>
      </ChildList></Layer></Layers></Scene></GeneralSceneDescription>`),
    ...resources,
  });
  return { bytes, fixtures: importMvrForStudio(bytes, venue).fixtures };
}

describe('MVR source revisions', () => {
  it('matches fixtures by UUID and creates no download when reordered without plot edits', () => {
    const { bytes, fixtures } = plot();
    const result = reviseMvr(bytes, fixtures.toReversed(), venue);
    expect(result).toMatchObject({
      count: 2,
      layers: 1,
      scenery: 1,
      modes: 1,
      profiles: 1,
      universes: 1,
      changes: [],
    });
    expect(result.bytes).toBeUndefined();
    expect(result.report.edits).toEqual([]);
  });

  it('shares only edited values and UUIDs while keeping source class and mapping links in the full archive', () => {
    const classId = '10000000-0000-0000-0000-000000000001';
    const mappingId = '10000000-0000-0000-0000-000000000002';
    const links = `<Classing>${classId}</Classing><Mappings><Mapping linkeddef="${mappingId}"/></Mappings>`;
    const { bytes, fixtures } = plot(links);
    fixtures[1].name = 'Custom fill';
    fixtures[0].dmxChannel = 200;
    const revised = reviseMvr(bytes, fixtures.toReversed(), venue);
    expect(revised.report.edits).toEqual([
      { uuid: fixtures[0].id, address: { universe: 1, channel: 200 } },
      { uuid: fixtures[1].id, name: 'Custom fill' },
    ]);
    const text = JSON.stringify(revised.report);
    for (const value of [classId, mappingId, 'Lamp', 'Keep this', 'Deck.glb', 'Notes.txt', 'L1', 'GDTF'])
      expect(text).not.toContain(value);
    const xml = strFromU8(unzipSync(revised.bytes!)[scene]);
    expect(xml).toContain(links);
  });

  it('accepts re-ordered profile keys while preserving channel order', () => {
    const { bytes, fixtures } = plot();
    const f = fixtures[0];
    f.personality = JSON.parse(
      JSON.stringify(f.personality, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v,
      ),
    );
    expect(reviseMvr(bytes, fixtures, venue).changes).toHaveLength(0);
    f.personality!.channels.reverse();
    expect(() => reviseMvr(bytes, fixtures, venue)).toThrow(/channel map/);
  });

  it('escapes renamed fixtures and preserves the original archive, resources and foreign XML', () => {
    const { bytes, fixtures } = plot();
    const original = bytes.slice();
    const name = 'Key "A" & <B>';
    fixtures[1].name = name;
    const result = reviseMvr(bytes, fixtures.toReversed(), venue);
    expect(result.changes).toEqual([{ number: 'L2', name: 'Lamp 2', rename: name }]);
    expect(bytes).toEqual(original);
    const { [scene]: xml, ...rest } = unzipSync(result.bytes!);
    expect(rest).toEqual(resources);
    expect(strFromU8(xml)).toContain('<Data provider="Drafting"><Note>Keep this</Note></Data>');
    expect(strFromU8(xml)).toContain('<Geometry3D fileName="Deck.glb"');
    expect(importMvrForStudio(result.bytes!, venue).fixtures).toEqual(fixtures);
  });

  it('preserves dotted and absolute address conventions when changing universes', () => {
    const { bytes, fixtures } = plot();
    Object.assign(fixtures[0], { dmxUniverse: 2, dmxChannel: 42 });
    Object.assign(fixtures[1], { dmxUniverse: 3, dmxChannel: 6 });
    const result = reviseMvr(bytes, fixtures, venue);
    expect(result.universes).toBe(2);
    expect(result.changes.map((c) => c.patch)).toEqual(['1.1 → 2.42', '1.10 → 3.6']);
    const xml = strFromU8(unzipSync(result.bytes!)[scene]);
    expect(xml).toContain('<Address break="0">2.42</Address>');
    expect(xml).toContain('<Address break="0">1030</Address>');
    expect(importMvrForStudio(result.bytes!, venue).fixtures).toEqual(fixtures);
  });

  it('adds a local matrix under rotated parents and preserves the mount and negative floor', () => {
    const { bytes, fixtures } = plot();
    Object.assign(fixtures[0], { x: 0.6, depth: 0.75, y: 0.25, rotation: 90 });
    const result = reviseMvr(bytes, fixtures, venue);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].position).toContain('2000, 2500, 5900 mm');
    expect(result.changes[0].position).toContain('90°');
    expect(result.report.edits[0].worldPositionMm?.map(Math.round)).toEqual([2000,2500,5900]);
    expect(result.report.edits[0].worldBasis).toHaveLength(9);
    const xml = strFromU8(unzipSync(result.bytes!)[scene]);
    for (const unchanged of [layer, group, lower]) expect(xml).toContain(unchanged);
    const local = xml.match(/<Fixture [^>]*>\s*<Matrix>([^<]+)<\/Matrix>/)![1];
    const values = local
      .split(/[{},]+/)
      .filter(Boolean)
      .map(Number);
    const expectedLocal = [0.36, -0.48, 0.8, -0.48, 0.64, 0.6, -0.8, -0.6, 0, 3516, -2938, -2400];
    expectedLocal.forEach((n, j) => expect(values[j]).toBeCloseTo(n, 9));
    const [edited, other] = importMvrForStudio(result.bytes!, venue).fixtures;
    expect(other).toEqual(fixtures[1]);
    expect(edited).toMatchObject({ x: 0.6, depth: 0.75, y: 0.25, rotation: 90 });
    const expected = [0, 0.6, -0.8, 0, -0.8, -0.6, -1, 0, 0];
    expected.forEach((n, j) => expect(edited.mvr!.basis![j]).toBeCloseTo(n, 11));
  });

  it('writes a position rotation inside the vendor hierarchy even when projected roll is unchanged', () => {
    const { bytes, fixtures } = plot();
    const f = fixtures[0];
    const bar = {
      ...createPiece('truss', venue),
      x: f.x * venue.width,
      y: (1 - f.y) * venue.height,
      z: f.depth * venue.depth,
      hung: [f.id],
    };
    const show = { ...createShow(), venue, fixtures, set: [bar] };
    const turn = moveHung(show, [{ ...bar, yaw: 20 }]);
    expect(turn.fixtures[0].rotation).toBe(f.rotation);
    const result = reviseMvr(bytes, turn.fixtures, venue);
    expect(result.changes).toEqual([{ number: 'L1', name: 'Lamp 1', position: '3D mount orientation' }]);
    const [edited, other] = importMvrForStudio(result.bytes!, venue).fixtures;
    expect(other).toEqual(fixtures[1]);
    turn.fixtures[0].mvr!.basis!.forEach((v, i) => expect(edited.mvr!.basis![i]).toBeCloseTo(v, 10));
    expect(reviseMvr(result.bytes!, turn.fixtures, venue).changes).toEqual([]);
  });

  it('preserves roll through vendor rounding with a fixture turned directly upstage', () => {
    const xml = strFromU8(unzipSync(plot().bytes)[scene]).replace(
      group,
      '{0.5,-0.8660254037844386,0}{-0.8660254037844386,-0.5,0}{0,0,-1}{40,50,3000}',
    );
    const bytes = zipSync({ [scene]: strToU8(xml), ...resources });
    const fixtures = importMvrForStudio(bytes, venue).fixtures;
    const f = fixtures[0];
    const bar = {
      ...createPiece('truss', venue),
      x: f.x * venue.width,
      y: (1 - f.y) * venue.height,
      z: f.depth * venue.depth,
      hung: [f.id],
    };
    const show = { ...createShow(), venue, fixtures, set: [bar] };
    const turn = moveHung(show, [{ ...bar, yaw: -60 }]);
    const result = reviseMvr(bytes, turn.fixtures, venue);
    const [edited] = importMvrForStudio(result.bytes!, venue).fixtures;
    expect(Math.abs(turn.fixtures[0].rotation)).toBeCloseTo(180);
    expect(Math.abs(edited.rotation)).toBeCloseTo(180);
  });

  it('updates an existing fixture matrix, name and patch once, leaving its sibling untouched', () => {
    const { bytes, fixtures } = plot();
    Object.assign(fixtures[1], { name: 'Deck wash', x: 0.4, dmxChannel: 75 });
    const result = reviseMvr(bytes, fixtures, venue);
    expect(result.changes).toEqual([
      {
        number: 'L2',
        name: 'Lamp 2',
        rename: 'Deck wash',
        patch: '1.10 → 1.75',
        position: expect.stringContaining('-2000, -1920, -100 mm'),
      },
    ]);
    expect(importMvrForStudio(result.bytes!, venue).fixtures).toEqual(fixtures);
    expect(reviseMvr(result.bytes!, fixtures, venue).changes).toEqual([]);
  });

  it('rejects the wrong fixture count, UUID or plot number and fresh Studio exports', () => {
    const { bytes, fixtures } = plot();
    const [a, b] = fixtures;
    expect(() => reviseMvr(bytes, [a], venue)).toThrow(/count/i);
    expect(() => reviseMvr(bytes, [{ ...a, id: 'other' }, b], venue)).toThrow(/UUID/i);
    expect(() => reviseMvr(exportMvr(fixtures, venue), fixtures, venue)).toThrow(/Studio/);
    a.mvr!.fixtureId = 'Different';
    expect(() => reviseMvr(bytes, fixtures, venue)).toThrow(/plot numbers/i);
  });

  it('rejects a different mode or channel order even with an unchanged footprint', () => {
    const { bytes, fixtures } = plot();
    const profile = fixtures[0].personality!;
    profile.mode = 'Other';
    expect(() => reviseMvr(bytes, fixtures, venue)).toThrow(/mode/i);
    profile.mode = 'RGB';
    profile.channels.reverse();
    expect(() => reviseMvr(bytes, fixtures, venue)).toThrow(/channel map/i);
  });

  it('rejects overlapping footprints even with disabled fixtures', () => {
    const { bytes, fixtures } = plot();
    fixtures[1].dmxChannel = 3;
    expect(() => reviseMvr(bytes, fixtures, venue)).toThrow(/overlap|patch/i);
  });

  it('blocks moves that would drag attached objects along with the fixture', () => {
    const { bytes, fixtures } = plot('<ChildList><SceneObject name="Accessory"/></ChildList>');
    fixtures[0].x = 0.2;
    expect(() => reviseMvr(bytes, fixtures, venue)).toThrow(/attached/i);
  });
});
