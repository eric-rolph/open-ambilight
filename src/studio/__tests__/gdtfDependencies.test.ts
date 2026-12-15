import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importGdtf, readGdtfModes } from '../fixtureImport';
import { applyPersonality } from '../personalities';
import { fixture } from '../presets';
import { buildPatch, encodeDmx } from '../patch';
const attrs = ['Dimmer', 'ColorAdd_R', 'ColorAdd_G', 'ColorAdd_B'];
const channels = attrs
  .map(
    (a, i) =>
      `<DMXChannel Geometry="Pixel" Offset="${i || 'None'}"><LogicalChannel Attribute="${a}"><ChannelFunction Name="${a} 1" Attribute="${a}" DMXFrom="0/1"/></LogicalChannel></DMXChannel>`,
  )
  .join('');
const relations = attrs
  .slice(1)
  .map(
    (a) =>
      `<Relation Name="VirtualDimmer" Master="Pixel_Dimmer" Type="Multiply" Follower="Pixel_${a}.${a}.${a} 1"/>`,
  );
const file = (rows = relations.join(''), body = channels) =>
  zipSync({
    'description.xml': strToU8(
      `<GDTF DataVersion="1.2"><FixtureType Manufacturer="Acme" Name="RGB"><DMXModes><DMXMode Name="RGB" Geometry="Pixel"><DMXChannels>${body}</DMXChannels><Relations>${rows}</Relations></DMXMode></DMXModes></FixtureType></GDTF>`,
    ),
  });
describe('GDTF dependency checks', () => {
  it('verifies the virtual dimmer group and applies intensity once, with no dimmer slot', () => {
    const [p] = importGdtf(file());
    expect(p.channels.map((c) => c.role)).toEqual(['red', 'green', 'blue']);
    const f = applyPersonality(fixture('spot', 'truss'), p, true);
    const rgb = new Map([[f.id, Uint8Array.of(82, 35, 7)]]);
    expect([...encodeDmx(buildPatch([f]), rgb).slice(10, 13)]).toEqual([82, 35, 7]);
    expect([...encodeDmx(buildPatch([f]), rgb, true).slice(10, 13)]).toEqual([0, 0, 0]);
  });
  it('supports independent RGBW virtual dimmers with unrelated positioning and fine bytes', () => {
    const white = '<DMXChannel Geometry="Pixel" Offset="5,4"><LogicalChannel Attribute="ColorAdd_W">' +
      '<ChannelFunction Name="W" Attribute="ColorAdd_W" DMXFrom="0/2"/></LogicalChannel></DMXChannel>';
    const pan = '<DMXChannel Geometry="Head" Offset="6"><LogicalChannel Attribute="Pan"/></DMXChannel>';
    const link = '<Relation Master="Pixel_Dimmer" Type="Multiply" Follower="Pixel_ColorAdd_W.ColorAdd_W.W"/>';
    const group = channels + white;
    const mappings = relations.join('') + link;
    const two = group + group.replaceAll('Pixel','Other').replace(/Offset="(\d)"/g, (_,n) => 'Offset="' + (+n + 6) + '"').replace('5,4','11,10');
    const linked = mappings + mappings.replaceAll('Pixel','Other');
    const [p] = importGdtf(file(linked, two + pan));
    expect(p.cells).toBe(2);
    const f = applyPersonality(fixture('spot', 'truss'), p, true);
    const patch = buildPatch([f]);
    const rgb = new Map([[f.id, Uint8Array.of(72, 35, 7, 55, 120, 130)]]);
    const frame = encodeDmx(patch, rgb);
    const offset = patch.rows[0].spans[0].offset;
    expect([...frame.slice(offset,offset+5)]).toEqual([65,28,0,7,7]);
    expect([...frame.slice(offset+6,offset+11)]).toEqual([0,65,75,55,55]);
    for (const bad of [
      linked.replace('Other_Dimmer','Pixel_Dimmer'),
      linked.replace('Other_ColorAdd_W','Pixel_ColorAdd_W'),
      linked.replace('Multiply','Override'),
      linked.replace(link,''),
    ]) expect(()=>importGdtf(file(bad,two + pan))).toThrow(/Relation/);
  });
  it('cannot substitute white for a missing RGB component', () => {
    expect(()=>importGdtf(file(relations.join('').replaceAll('ColorAdd_B','ColorAdd_W'),
      channels.replaceAll('ColorAdd_B','ColorAdd_W')))).toThrow(/Relation/);
  });
  it.each([
    relations.slice(1).join(''),
    relations.join('').replace('Multiply', 'Override'),
    relations.join('').replace('Pixel_Dimmer', 'Pixel_Missing'),
    relations.join('').replace('ColorAdd_R 1', 'Wrong function'),
    [relations[0], relations[1], relations[0]].join(''),
    '<Relation Master="Pixel_Dimmer" Type="Multiply"/>',
  ])('blocks unverified dependencies %s', (rows) => {
    const [mode] = readGdtfModes(file(rows));
    expect(mode.profile).toBeUndefined();
    expect(mode.error).toContain('Relation');
  });
  it('reports the referenced master for unverified intensity switching', () => {
    expect(() =>
      importGdtf(file('', channels.replace('Name="ColorAdd_R 1"', 'Name="ColorAdd_R 1" ModeMaster="Pixel_Control"'))),
    ).toThrow(/ModeMaster.*Pixel_Control/);
  });
  it('rejects orphaned mode ranges on mapped slots', () => {
    expect(() =>
      importGdtf(file('', channels.replace('Name="ColorAdd_G 1"', 'Name="ColorAdd_G 1" ModeTo="8/1"'))),
    ).toThrow(/ModeMaster/);
  });
});
