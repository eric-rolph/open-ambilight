import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, importMvrForStudio } from '../mvr';
import { importCsv } from '../exchange';
import { mergeRig, validateShow, type Fixture } from '../model';
import { createShow } from '../presets';
import { importBundle, productionZip, readBundle } from '../bundle';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';

const venue = { width: 20, depth: 10, height: 8 };
const file = 'GeneralSceneDescription.xml';
const uuid = 'c4aa0fe1-6066-434a-bff6-d83d527bc9e8';
const labels = '<FixtureID>112</FixtureID><UnitNumber>0</UnitNumber>';
const mount = '{0.8,0.6,0}{0.6,-0.8,0}{0,0,-1}';
const fixtureFile = zipSync({
  'description.xml': strToU8(
    '<GDTF DataVersion="1.2"><FixtureType Manufacturer="Studio" Name="Test">' +
      '<Geometries><Geometry Name="Body"/></Geometries><DMXModes><DMXMode Name="Basic" Geometry="Body">' +
      '<DMXChannels><DMXChannel Offset="1" Geometry="Body"><LogicalChannel Attribute="Dimmer">' +
      '<ChannelFunction Attribute="Dimmer"/></LogicalChannel></DMXChannel></DMXChannels>' +
      '</DMXMode></DMXModes></FixtureType></GDTF>',
  ),
});
function rig(fields = labels, basis = mount) {
  const xml =
    '<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer><ChildList>' +
    '<GroupObject><Matrix>' +
    basis +
    '{0,0,1000}</Matrix><ChildList>' +
    '<Fixture name="Lamp" uuid="' +
    uuid +
    '"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix>' +
    '<GDTFSpec>Basic.gdtf</GDTFSpec><GDTFMode>Basic</GDTFMode>' +
    fields +
    '<Addresses><Address break="0">513</Address></Addresses></Fixture>' +
    '</ChildList></GroupObject></ChildList></Layer></Layers></Scene></GeneralSceneDescription>';
  return importMvrForStudio(zipSync({ [file]: strToU8(xml), 'Basic.gdtf': fixtureFile }), venue).fixtures;
}
const scene = (fixtures: Fixture[]) => strFromU8(unzipSync(exportMvr(fixtures, venue))[file]);

describe('MVR plot identity and world orientation', () => {
  it('retains the plot ID, zero unit and parent basis through native, set list and production saves', async () => {
    const show = mergeRig(createShow('blank'), rig(), venue);
    const saved = validateShow(JSON.parse(JSON.stringify(show)));
    const list = parseSet(serializeSet({ ...emptySet(), items: [createSetItem(saved)] }));
    const bytes = productionZip(list.items[0].show);
    const reopened = importBundle(createShow('blank'), await readBundle(new Blob([bytes])));
    expect(reopened.fixtures).toEqual(show.fixtures);
    expect(reopened.fixtures[0]).toMatchObject({ id: uuid, enabled: false, dmxUniverse: 2, dmxChannel: 1 });
    const xml = scene(reopened.fixtures);
    expect(xml).toContain(labels);
    expect(xml).not.toMatch(/FixtureIDNumeric|GDTFSpec|GroupObject/);
    expect(xml).toContain(mount + '{0,0,1000}');
    const files = unzipSync(bytes);
    expect(importMvrForStudio(files['lighting/rig.mvr'], venue).fixtures).toEqual(show.fixtures);
    expect(importCsv(strFromU8(files['lighting/patch.csv']))).toEqual(show.fixtures);
  });

  it('reserves imported numbers even when copied or reordered, with XML escaping and no ID substitution', () => {
    const fields = '<FixtureID>A&amp;&lt;1&gt;</FixtureID><FixtureIDNumeric>1</FixtureIDNumeric>';
    const [original] = rig(fields);
    const copy = { ...original, id: 'copy', dmxChannel: 2 };
    const xml = scene([copy, original]);
    expect(xml).toContain(
      '<FixtureID>2</FixtureID><FixtureIDNumeric>2</FixtureIDNumeric><UnitNumber>2</UnitNumber>',
    );
    expect(xml).toContain(fields + '<Addresses>');
    const restored = importMvrForStudio(exportMvr([copy, original], venue), venue);
    expect(restored.fixtures.map((f) => f.id)).toEqual(['copy', uuid]);
    expect(scene(restored.fixtures.reverse())).toContain(fields);
    const edited = xml.replace(fields, labels);
    const changed = importMvrForStudio(zipSync({ [file]: strToU8(edited) }), venue);
    expect(changed.fixtures[1].mvr).toMatchObject({ fixtureId: '112', unitNumber: 0 });
  });

  it('moves the mount, applies edited roll as a world delta, and preserves the other axes', () => {
    const [f] = rig();
    f.x = 0.75;
    expect(scene([f])).toContain(mount + '{5000,0,1000}');
    f.rotation = 90;
    const [edited] = importMvrForStudio(exportMvr([f], venue), venue).fixtures;
    expect(edited.rotation).toBe(90);
    const expected = [0, 0.6, -0.8, 0, -0.8, -0.6, -1, 0, 0];
    expected.forEach((v, i) => expect(edited.mvr!.basis![i]).toBeCloseTo(v, 12));
    expect(scene([edited])).toBe(scene([f]));
    f.rotation = 0;
    expect(scene([f])).toContain(mount);
  });

  it('uses the projected third axis when the first axis points directly upstage', () => {
    const [f] = rig(labels, '{0,1,0}{-1,0,0}{0,0,1}');
    f.rotation = -45;
    expect(importMvrForStudio(exportMvr([f], venue), venue).fixtures[0].rotation).toBe(-45);
  });

  it.each([
    '<FixtureID>1</FixtureID><FixtureID>2</FixtureID>',
    '<FixtureID><Other/></FixtureID>',
    '<FixtureID>' + 'x'.repeat(257) + '</FixtureID>',
    '<FixtureIDNumeric>2.5</FixtureIDNumeric>',
    '<UnitNumber>1e2</UnitNumber>',
    '<UnitNumber>9007199254740993</UnitNumber>',
  ])('blocks invalid or ambiguous labels %s', (bad) => {
    expect(() => rig(bad)).toThrow(/MVR/);
  });

  it('blocks corrupt or unsupported fields in persisted projects and exports', () => {
    const show = mergeRig(createShow('blank'), rig(), venue);
    for (const fields of [
      { fixtureId: '\u0001' },
      { fixtureIdNumeric: '3' },
      { unitNumber: NaN },
      { basis: [1, 2] },
      { basis: [1, 0, 0, 0, 1, 0, 0, 1, 0] },
      { basis: [1, 0, 0, 0, 1, 0, 0, 0, Infinity] },
      { mesh: 'foreign' },
    ]) {
      const invalid = structuredClone(show);
      Object.assign(invalid.fixtures[0].mvr!, fields);
      expect(() => validateShow(invalid)).toThrow(/MVR/);
      expect(() => scene(invalid.fixtures)).toThrow(/MVR/);
    }
  });
});
