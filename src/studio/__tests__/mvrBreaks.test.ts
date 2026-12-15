import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, importMvrForStudio, readMvrDocument } from '../mvr';
import { inspectMvr } from '../mvrScene';
import { mvrDraft } from '../mvrDraft';
import { reviseMvr } from '../mvrRevision';
import { buildPatch, encodeDmx } from '../patch';
import { createShow } from '../presets';

// Author an independent scene and profile, including out-of-order address tags
// and sparse physical slots. No Studio private metadata or vendor assets.
const scene = 'GeneralSceneDescription.xml';
const id = 'f76969df-1b3e-4db4-ba8e-a72cedac6620';
const venue = { width: 20, height: 8, depth: 12 };
const network = '<Network hostname="deck"/>';
const primary = '<Address>2.510</Address>';
const secondary = '<Address break="1">1025</Address>';
const addresses = secondary + network + primary;
const channels = (
  [
    [' DMXBreak="2"', '3', 'ColorAdd_B'],
    ['', '2,1', 'Dimmer'],
    [' DMXBreak="2"', '1', 'ColorAdd_R'],
  ] as const
)
  .map(
    ([part, slot, attribute]) =>
      `<DMXChannel${part} Offset="${slot}" Geometry="Body"><LogicalChannel Attribute="${attribute}">
  <ChannelFunction Attribute="${attribute}"/></LogicalChannel></DMXChannel>`,
  )
  .join('');

function plot(entries = addresses, mode = channels, uuid = id, sibling = '') {
  const gdtf = zipSync({
    'description.xml': strToU8(`<GDTF DataVersion="1.2"><FixtureType Manufacturer="Test" Name="Split">
      <Geometries><Geometry Name="Body"/></Geometries><DMXModes>
      <DMXMode Name="Dual" Geometry="Body"><DMXChannels>${mode}</DMXChannels></DMXMode>
      </DMXModes></FixtureType></GDTF>`),
  });
  return zipSync({
    [scene]: strToU8(`<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers>
      <Layer name="Rig"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{0,0,4000}</Matrix><ChildList>
      <Fixture uuid="${uuid}" name="Wall">
        <GDTFSpec>Test</GDTFSpec><GDTFMode>Dual</GDTFMode><FixtureID>A2</FixtureID>
        <UnitNumber>33</UnitNumber><Addresses>${entries}</Addresses>
      </Fixture>${sibling}</ChildList></Layer></Layers></Scene></GeneralSceneDescription>`),
    'Test.gdtf': gdtf,
    'Design.txt': strToU8('Private notes'),
  });
}

describe('MVR independent GDTF breaks', () => {
  it('links every break by its number, keeps muted rows and writes only the intended slots offline', () => {
    const rig = readMvrDocument(plot(), venue);
    const [first, second] = rig.fixtures;
    expect(rig.fixtureCount).toBe(1);
    expect(rig.fixtures).toHaveLength(2);
    expect(rig.warnings.join(' ')).toMatch(/MVR break 0 maps to GDTF break 1/);
    expect(first).toMatchObject({
      id,
      dmxUniverse: 2,
      dmxChannel: 510,
      enabled: false,
      personality: { mode: 'Dual · Break 1 of 2' },
      mvr: { sourceId: id, fixtureId: 'A2' },
    });
    expect(second).toMatchObject({
      dmxUniverse: 3,
      dmxChannel: 1,
      enabled: false,
      personality: { mode: 'Dual · Break 2 of 2' },
      mvr: { sourceId: second.id, fixtureId: 'A2', unitNumber: 33 },
    });
    expect(second.id).not.toBe(first.id);
    expect(first.personality!.channels.map((c) => c.role)).toEqual(['dimmerFine', 'dimmer']);
    expect(second.personality!.channels.map((c) => c.role)).toEqual(['red', 'off', 'blue']);
    const colors = new Map([
      [first.id, Uint8Array.of(188, 188, 188)],
      [second.id, Uint8Array.of(55, 90, 241)],
    ]);
    const slots = (enabled: boolean) => {
      const patch = buildPatch(rig.fixtures.map((f) => ({ ...f, enabled })));
      expect(patch).toMatchObject({ valid: true, universes: [2, 3], channels: 5 });
      const frame = encodeDmx(patch, colors);
      return patch.rows.map((row) => [
        ...frame.subarray(row.spans[0].offset, row.spans[0].offset + row.channels),
      ]);
    };
    expect(slots(false)).toEqual([
      [0, 0],
      [0, 0, 0],
    ]);
    expect(slots(true)).toEqual([
      [188, 188],
      [55, 0, 241],
    ]);
    const fresh = exportMvr(rig.fixtures, venue);
    expect(importMvrForStudio(fresh, venue).fixtures).toEqual(rig.fixtures);
  });

  it('keeps both identities through spelling, patch, XML order, Studio row order and XYZ-only updates', async () => {
    const source = await inspectMvr(plot(), venue);
    expect(source.rig?.fixtureCount).toBe(1);
    const initial = mvrDraft(createShow('blank'), source, 'rig', new Set()).next;
    const other = plot(primary + secondary.replace('1025', '4097'), channels, id.toUpperCase());
    const { fixtures } = importMvrForStudio(other, venue);
    expect(fixtures[1].id).toBe(initial.fixtures[1].id);
    for (const f of fixtures) f.x = 0.625;
    const updated = reviseMvr(other, fixtures.toReversed(), venue);
    const next = mvrDraft(initial, await inspectMvr(updated.bytes!, venue), 'xyz', new Set());
    expect(next.update).toMatchObject({ matched: 2, changed: 2, ignored: 0, unmatched: 0 });
    expect(next.next.fixtures).toEqual(initial.fixtures.map((f) => ({ ...f, x: 0.625 })));
  });

  it('revises the single vendor node, verifies both patches and preserves opaque resources and network fields', () => {
    const bytes = plot();
    const { fixtures } = importMvrForStudio(bytes, venue);
    expect(reviseMvr(bytes, fixtures, venue).bytes).toBeUndefined();
    fixtures.forEach((f, i) =>
      Object.assign(f, { name: 'Main & fill', dmxUniverse: 8 + i, dmxChannel: 11 + i, x: 0.6, rotation: 15 }),
    );
    const revised = reviseMvr(bytes, fixtures.toReversed(), venue);
    expect(revised).toMatchObject({ count: 1, patchRows: 2, profiles: 1, modes: 1, universes: 2 });
    expect(revised.changes).toHaveLength(1);
    expect(revised.report.format).toBe('open-ambilight/plot-changes/2');
    expect(revised.report.edits).toMatchObject([
      {
        uuid: id,
        name: 'Main & fill',
        addresses: [
          { break: 0, universe: 8, channel: 11 },
          { break: 1, universe: 9, channel: 12 },
        ],
      },
    ]);
    expect(JSON.stringify(revised.report)).not.toMatch(/Private|Test|Wall|deck|Dual/);
    const files = unzipSync(revised.bytes!);
    const xml = strFromU8(files[scene]);
    expect(xml.match(/<Fixture /g)).toHaveLength(1);
    expect(xml).toContain('<Address break="1">4108</Address>' + network + '<Address>8.11</Address>');
    expect(xml).toContain('<GDTFMode>Dual</GDTFMode>');
    expect(files['Test.gdtf']).toEqual(unzipSync(bytes)['Test.gdtf']);
    expect(files['Design.txt']).toEqual(unzipSync(bytes)['Design.txt']);
    expect(reviseMvr(revised.bytes!, fixtures, venue).changes).toEqual([]);
  });

  it('revises only a selected secondary break and refuses conflicting shared fields', () => {
    const bytes = plot();
    const { fixtures } = importMvrForStudio(bytes, venue);
    fixtures[1].dmxChannel = 51;
    const revised = reviseMvr(bytes, fixtures, venue);
    expect(revised.report.edits).toEqual([{ uuid: id, addresses: [{ break: 1, universe: 3, channel: 51 }] }]);
    expect(importMvrForStudio(revised.bytes!, venue).fixtures).toEqual(fixtures);
    for (const change of [{ name: 'Other' }, { x: 0.1 }, { rotation: 1 }])
      expect(() => reviseMvr(bytes, [fixtures[0], { ...fixtures[1], ...change }], venue)).toThrow(
        /share one source/,
      );
  });

  it.each([
    ['missing secondary', primary, /break count/],
    ['missing primary', secondary, /break 0/],
    ['extra', addresses + '<Address break="2">4.1</Address>', /break count/],
    ['gap', primary + '<Address break="2">4.1</Address>', /consecutive/],
    ['duplicate', primary + '<Address break="00">4.1</Address>', /Multiple DMX/],
    ['malformed', primary + '<Address break="1e0">4.1</Address>', /0–31/],
    ['nested', primary + '<Address break="1"><Slot>1</Slot></Address>', /simple DMX/],
    ['secondary crosses universe', primary + '<Address break="1">8.511</Address>', /one universe/],
    ['colliding ranges', primary + '<Address break="1">2.508</Address>', /Overlap/],
    ['out of bounds', primary + '<Address break="1">32769.1</Address>', /patch range/],
  ])('blocks the entire patch for %s', (_, entries, message) => {
    expect(() => importMvrForStudio(plot(entries), venue)).toThrow(message);
  });

  it('refuses linked, specialist and incomplete modes, and collisions with a derived identity', () => {
    for (const mode of [
      channels.replace('ColorAdd_R', 'LaserEnable'),
      channels.replace('ColorAdd_B', 'Smoke'),
      channels.replace(' DMXBreak="2"', ' DMXBreak="Overwrite"'),
      channels.replace('ChannelFunction ', 'ChannelFunction ModeMaster="Body_Dimmer" '),
      channels.replace('Offset="3"', 'Offset="1"'),
    ])
      expect(() => importMvrForStudio(plot(addresses, mode), venue)).toThrow();
    const duplicate = importMvrForStudio(plot(), venue).fixtures[1].id.toUpperCase();
    const sibling = `<Fixture uuid="${duplicate}"><GDTFSpec>Test</GDTFSpec><GDTFMode>Dual</GDTFMode>
      <Addresses><Address>5.1</Address><Address break="1">6.1</Address></Addresses></Fixture>`;
    expect(() => importMvrForStudio(plot(addresses, channels, id, sibling), venue)).toThrow(/UUID/);
  });
});
