import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, importMvrForStudio, MvrImportError } from '../exchange';
import { importGdtf, readGdtfModes } from '../fixtureImport';
import { buildPatch } from '../patch';
import { fixture as unit } from '../presets';

const venue = { width: 20, depth: 10, height: 8 };
const matrix = '<Matrix>{1,0,0}{0,1,0}{0,0,1}{3000,1000,2000}</Matrix>';
const channel = (slot: number, role: string, geometry = 'Root') =>
  '<DMXChannel Offset="' +
  slot +
  '" Geometry="' +
  geometry +
  '"><LogicalChannel Attribute="' +
  role +
  '"><ChannelFunction Attribute="' +
  role +
  '"/></LogicalChannel></DMXChannel>';
const mode = (name: string, channels: string) =>
  '<DMXMode Name="' + name + '" Geometry="Root"><DMXChannels>' + channels + '</DMXChannels></DMXMode>';
const rgb = mode('RGB', channel(1, 'ColorAdd_R') + channel(2, 'ColorAdd_G') + channel(3, 'ColorAdd_B'));
const fixtureFile = (modes: string, geometry = '<Geometry Name="Root"/>') =>
  zipSync({
    'description.xml': strToU8(
      '<GDTF DataVersion="1.2"><FixtureType Manufacturer="Arc" Name="Beam"><Geometries>' +
        geometry +
        '</Geometries><DMXModes>' +
        modes +
        '</DMXModes></FixtureType></GDTF>',
    ),
  });
const custom = mode(
  'Beam 5',
  channel(5, 'Dimmer') + channel(2, 'Pan') + channel(3, 'Tilt') + channel(1, 'Reset'),
);
const broken = mode('Bad', channel(1, 'Dimmer') + channel(1, 'Pan'));
const files = { 'Test.gdtf': fixtureFile(rgb + custom + broken), 'Unused.gdtf': strToU8('unused') };
const item = (name: string, address: string, dmxMode = 'Beam 5', spec = 'Test', extra = '') =>
  '<Fixture name="' +
  name +
  '" uuid="c4aa0fe1-6066-434a-bff6-d83d527bc9e' +
  name +
  '">' +
  matrix +
  (spec ? '<GDTFSpec>' + spec + '</GDTFSpec>' : '') +
  (dmxMode ? '<GDTFMode>' + dmxMode + '</GDTFMode>' : '') +
  extra +
  '<Addresses><Address break="0">' +
  address +
  '</Address></Addresses></Fixture>';
const archive = (fixtures: string, overhead = '') =>
  zipSync({
    'GeneralSceneDescription.xml': strToU8(
      '<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer name="Rig">' +
        overhead +
        '<ChildList>' +
        fixtures +
        '</ChildList></Layer></Layers></Scene></GeneralSceneDescription>',
    ),
    ...files,
  });
function issues(data: Uint8Array) {
  try {
    importMvrForStudio(data, venue);
  } catch (error) {
    expect(error).toBeInstanceOf(MvrImportError);
    return (error as MvrImportError).issues.join('\n');
  }
  throw Error('Invalid rig was accepted.');
}
describe('MVR import before replacement', () => {
  it('accepts a single terminal NUL on a complete GDTF document without weakening strict parsing', () => {
    const text = new TextDecoder().decode(unzipSync(fixtureFile(rgb))['description.xml']);
    const gdtf = (xml: string) => zipSync({ 'description.xml': strToU8(xml) });
    const terminated = gdtf(text + '\n\0');
    expect(importGdtf(terminated)).toEqual(importGdtf(fixtureFile(rgb)));
    const rig = unzipSync(archive(item('a', '101.1', 'RGB')));
    const { fixtures } = importMvrForStudio(zipSync({ ...rig, 'Test.gdtf': terminated }), venue);
    expect(fixtures[0]).toMatchObject({ enabled: false, dmxUniverse: 101, personality: { mode: 'RGB' } });
    for (const bad of [
      text + '\0\0',
      text + '\0more',
      text + '<Other/>\0',
      text.replace('Arc', 'A\0rc'),
      text.slice(0, -7) + '\0',
    ]) {
      expect(() => importGdtf(gdtf(bad))).toThrow();
    }
    const budget = { remaining: strToU8(text + '\n').length };
    expect(() => readGdtfModes(terminated, budget)).toThrow(/32 MiB/);
  });

  it('resolves exact embedded modes by stem and filename, keeps the physical patch and leaves external modes disabled', () => {
    const data = importMvrForStudio(
      archive(
        item('a', '2.1') + item('b', '518', 'RGB', 'Test.gdtf'),
        '<Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,500}</Matrix>',
      ),
      venue,
    );
    expect(data.fixtures[0]).toMatchObject({
      enabled: false,
      dmxUniverse: 2,
      dmxChannel: 1,
      profile: 'head',
      x: 0.65,
      y: 0.6875,
      depth: 0.6,
      personality: { manufacturer: 'Arc', mode: 'Beam 5' },
    });
    expect(data.fixtures[1]).toMatchObject({
      enabled: false,
      dmxUniverse: 2,
      dmxChannel: 6,
      profile: 'rgb',
      personality: { mode: 'RGB' },
    });
    expect(data.fixtures[0].personality!.channels.map((c) => c.role)).toEqual([
      'off',
      'pan',
      'tilt',
      'off',
      'dimmer',
    ]);
    expect(data.warnings.join(' ')).toMatch(/off slots/);
    expect(buildPatch(data.fixtures)).toMatchObject({ valid: true, channels: 8 });
    const saved = exportMvr(data.fixtures, data.venue);
    expect(importMvrForStudio(saved, venue).fixtures).toEqual(data.fixtures);
  });
  it('collects missing, unsupported and misnamed fixture modes without choosing a default', () => {
    const report = issues(
      archive(
        item('a', '1', '') +
          item('b', '9', 'Extended') +
          item('c', '17', 'RGB', 'Other.gdtf') +
          item('d', '25', 'Bad') +
          item('e', '33', '', ''),
      ),
    );
    expect(report).toMatch(/Fixture a .*Missing GDTFMode/);
    expect(report).toMatch(/Fixture b .*Extended.*RGB/);
    expect(report).toMatch(/Fixture c .*Missing embedded.*Other.gdtf/);
    expect(report).toMatch(/Fixture d .*Bad.*Conflicting offsets/);
    expect(report).toMatch(/Fixture e .*No fixture profile/);
  });
  it('blocks overlapping footprints, including disabled, sparse and Studio-native modes', () => {
    const report = issues(archive(item('a', '1.4') + item('b', '8', 'RGB')));
    expect(report).toContain('Overlap at 1.8');
    expect(report).toMatch(/a · 1.4/);
    expect(report).toMatch(/b · 1.8/);
    expect(issues(archive(item('a', '510')))).toContain('must fit in one universe');
    const a = unit('spot', 'floor', 0.25);
    const b = { ...a, id: 'other', enabled: false };
    expect(issues(exportMvr([a, b], venue))).toContain('Duplicate DMX address');
  });
  it('rejects invalid, duplicated and ambiguous DMX addresses despite supported mode names', () => {
    expect(issues(archive(item('a', '2.1') + item('b', '513')))).toMatch(/Duplicate DMX address 2.1/);
    for (const address of ['', '0', '01.0', '0.1', '32769.1', '1.513', '5.1.2'])
      expect(issues(archive(item('a', address)))).toMatch(/address/i);
    expect(issues(archive(item('a', '12').replace('break="0"', 'break="1"')))).toMatch(/break 0/);
    expect(
      issues(archive(item('a', '12').replace('</Addresses>', '<Address>16</Address></Addresses>'))),
    ).toMatch(/Multiple DMX/);
  });
  it.each([
    '<Matrix/>',
    matrix + matrix,
    matrix.replace('{1,0,0}', '{0,0,0}'),
    matrix.replace('{1,0,0}', '{0,1,0}'),
    matrix.replace('3000', '0x45'),
    matrix.replace('1000', '1e999'),
  ])('blocks broken parent transforms before mapping children %s', (bad) => {
    const message = issues(
      archive(
        '<GroupObject name="Truss B">' + bad + '<ChildList>' + item('a', '1') + '</ChildList></GroupObject>',
      ),
    );
    expect(message).toContain('Truss B');
    expect(message).toMatch(/transform|matrix/i);
  });
  it('blocks unresolved attachment, hierarchy and ambiguous mode references', () => {
    expect(issues(archive(item('a', '1', 'RGB', 'Test', '<ChildPosition>Yoke</ChildPosition>')))).toContain(
      'ChildPosition',
    );
    expect(issues(archive('<GroupObject>' + item('a', '1') + '</GroupObject>' + item('b', '9')))).toMatch(
      /ChildList/,
    );
    expect(issues(archive(item('a', '1', 'RGB', 'Test', '<GDTFMode>Other</GDTFMode>')))).toMatch(
      /Multiple GDTF/,
    );
    expect(issues(archive(item('a', '1', 'RGB', 'Test', '<Focus>missing</Focus>')))).toMatch(/Focus/);
  });
});

describe('GDTF mode diagnostics', () => {
  it('reports omitted modes while keeping the supported drafts available for explicit review', () => {
    const skipped: string[] = [];
    expect(importGdtf(files['Test.gdtf'], skipped).map((m) => m.mode)).toEqual(['RGB', 'Beam 5']);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatch(/Bad.*Conflicting offsets/);
    expect(readGdtfModes(files['Test.gdtf']).map((m) => m.name)).toEqual(['RGB', 'Beam 5', 'Bad']);
  });
  it('detects ambiguous names, unresolved geometry, invalid decimal offsets and nested file limits', () => {
    expect(() => importGdtf(fixtureFile(rgb + rgb))).toThrow(/Duplicate DMX mode/);
    expect(() =>
      importGdtf(
        fixtureFile(
          custom,
          '<Geometry Name="Root"><GeometryReference Name="Cell 1" Geometry="Lost"/></Geometry>',
        ),
      ),
    ).toThrow(/Lost/);
    expect(() => importGdtf(fixtureFile(mode('Unknown', channel(1, 'Dimmer', 'Gone'))))).toThrow(/Gone/);
    expect(() => importGdtf(fixtureFile(rgb.replace('Offset="1"', 'Offset="1e0"')))).toThrow(/offset/);
    expect(() => readGdtfModes(files['Test.gdtf'], { remaining: 1 })).toThrow(/exceed/);
  });
});
