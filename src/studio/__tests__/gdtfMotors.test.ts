import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { paintConsole } from '../consoleInput';
import { importGdtf } from '../fixtureImport';
import { importMvrForStudio } from '../exchange';
import { buildPatch, encodeDmx } from '../patch';
import { createShow } from '../presets';
import { validatePersonality } from '../personalities';
import { touringModes } from '../touring';

const motors = (['Pan', 'Tilt', 'Zoom'] as const).map((name, i) => {
  const pair = [[270, -270], [134, -134], [50.2, 6.6]][i];
  return `<DMXChannel Offset="${['1,2', '3,4', '5'][i]}" Geometry="Head" InitialFunction="Head_${name}.${name}.${name}">
    <LogicalChannel Attribute="${name}" Snap="No" Master="None">
      <ChannelFunction Name="${name}" Attribute="${name}" DMXFrom="0/${i === 2 ? 1 : 2}"
        PhysicalFrom="${pair[0]}" PhysicalTo="${pair[1]}"/>
    </LogicalChannel>
  </DMXChannel>`;
}).join('');
const intensity = `<DMXChannel Offset="6,7" Geometry="Head">
  <LogicalChannel Attribute="Dimmer" Master="Grand" Snap="No">
    <ChannelFunction Attribute="Dimmer" DMXFrom="0/2" PhysicalFrom="0" PhysicalTo="1"/>
  </LogicalChannel></DMXChannel>`;
const colors = `<DMXChannel Geometry="Head" Offset="8" InitialFunction="Head_Color1.Color1.Virtual">
  <LogicalChannel Attribute="Color1" Master="None" Snap="No">
    <ChannelFunction Attribute="Color1" Name="Virtual" Default="0/1" DMXFrom="0/1" Wheel="Palette">
      <ChannelSet Name="No function" DMXFrom="0/1" WheelSlotIndex="1"/>
      <ChannelSet Name="Amber" DMXFrom="1/1" WheelSlotIndex="2"/>
    </ChannelFunction>
  </LogicalChannel></DMXChannel>` +
  ['Red', 'Green', 'Blue', 'White'].map((color, i) =>
  `<DMXChannel Geometry="Head" Offset="${9+2*i},${10+2*i}">
    <LogicalChannel Attribute="ColorAdd_${color[0]}" Snap="No" Master="None">
      <ChannelFunction Attribute="ColorAdd_${color[0]}" DMXFrom="0/2" PhysicalFrom="0" PhysicalTo="1"
        ModeMaster="Head_Color1" ModeFrom="0/1" ModeTo="0/1" Emitter="${color}"/>
      <ChannelFunction Attribute="NoFeature" DMXFrom="0/2" PhysicalFrom="0" PhysicalTo="1"
        ModeMaster="Head_Color1" ModeFrom="1/1" ModeTo="255/1"/>
    </LogicalChannel></DMXChannel>`).join('');
const data = `<GDTF DataVersion="1.2"><FixtureType Name="Moving wash" Manufacturer="Test">
  <AttributeDefinitions><Attributes>
    <Attribute Name="Pan" PhysicalUnit="Angle"/><Attribute Name="Tilt" PhysicalUnit="None"/>
    <Attribute Name="Zoom" PhysicalUnit="None"/>
  </Attributes></AttributeDefinitions>
  <Wheels><Wheel Name="Palette"><Slot Name="Open"/><Slot Name="Amber"/></Wheel></Wheels>
  <Geometries><Geometry Name="Head"/></Geometries>
  <DMXModes><DMXMode Name="Full" Geometry="Head">
    <DMXChannels>${motors}${intensity}${colors}</DMXChannels>
  </DMXMode></DMXModes></FixtureType></GDTF>`;
const archive = (xml: string) => zipSync({ 'description.xml': strToU8(xml) });
const rig = () => importMvrForStudio(zipSync({
  'GeneralSceneDescription.xml': strToU8(`<GeneralSceneDescription verMajor="1" verMinor="6">
    <Scene><Layers><Layer name="Truss"><ChildList>
    <Fixture name="Test" uuid="9bdda126-3c20-4925-8207-4b4a38488374">
      <Matrix>{1,0,0}{0,1,0}{0,0,1}{3000,1000,2000}</Matrix>
      <GDTFSpec>Test.gdtf</GDTFSpec><GDTFMode>Full</GDTFMode>
      <Addresses><Address break="0">1</Address></Addresses>
    </Fixture></ChildList></Layer></Layers></Scene></GeneralSceneDescription>`),
  'Test.gdtf': archive(data),
}), { width: 18, height: 8, depth: 9 });

describe('GDTF motor travel and zero-selected additive mixing', () => {
  it('recognizes an unlinked 16-bit angular midpoint with an unset slot and keeps ambiguous links blocked', () => {
    const center = data.replace('PhysicalTo="-270"/>', `PhysicalTo="-270">
      <ChannelSet DMXFrom="0/2"/><ChannelSet DMXFrom="32768/2" WheelSlotIndex="-2147483648"/>
      <ChannelSet DMXFrom="32769/2"/></ChannelFunction>`);
    const [p] = importGdtf(archive(center));
    expect(p.channels[0].range).toEqual([0,65535,270,-270]);
    for (const invalid of [
      center.replace('-2147483648', '1'),
      center.replace('32768/2', '16384/2'),
      center.replace('32769/2', '32770/2'),
      center.replace('Name="Pan" Attribute="Pan"', 'Name="Pan" Attribute="Pan" Wheel="Palette"'),
      center.replace('WheelSlotIndex="-2147483648"', 'WheelSlotIndex="-2147483648" PhysicalTo="120"'),
    ]) expect(() => importGdtf(archive(invalid))).toThrow(/travel/);
  });
  it('keeps the imported fixture muted and round-trips reversed angles through DMX when reviewed', () => {
    const { fixtures: [f], warnings } = rig();
    expect(f.enabled).toBe(false);
    expect(warnings.join(' ')).toMatch(/virtual color wheel/);
    expect(f.personality?.channels[0].range).toEqual([0, 65535, 270, -270]);
    const rgb = new Map([[f.id, Uint8Array.of(255, 30, 10)]]);
    expect(encodeDmx(buildPatch([f]), rgb).slice(10, 26).every((v) => v === 0)).toBe(true);
    const patch = buildPatch([{ ...f, enabled: true }]);
    const show = createShow('blank');
    show.master = show.levels[f.group] = 1;
    const read = (slots: Uint8Array) => paintConsole({ rgb: new Map(), aim: new Map() }, {
      protocol: 'sACN', start: 1, records: new Map([[1, { slots, expires: 100 }]]),
    }, 0, patch, show);
    for (const [pan, tilt, zoom, expected] of [
      [270, -134, 50.2, [0, 0, 255, 255, 0]],
      [-270, 134, 6.6, [255, 255, 0, 0, 255]],
    ] as const) {
      const aim = new Map([[f.id, { pan, tilt, zoom }]]);
      const slots = encodeDmx(patch, rgb, false, aim).slice(10, 26);
      expect([...slots.slice(0, 8)]).toEqual([...expected, 255, 255, 0]);
      expect([...slots.slice(8)]).toEqual([245, 245, 20, 20, 0, 0, 10, 10]);
      const received = read(slots);
      expect(received.rgb.get(f.id)).toEqual(rgb.get(f.id));
      expect(received.aim.get(f.id)).toMatchObject({ pan, tilt });
      expect(received.aim.get(f.id)?.zoom).toBeCloseTo(zoom);
      slots[7] = 1;
      expect([...read(slots).rgb.get(f.id)!]).toEqual([0, 0, 0]);
      expect(encodeDmx(patch, rgb, true, aim).slice(15, 26).every((v) => v === 0)).toBe(true);
    }
  });
  it('resolves a wheel on the head with four linked emitters on its child beam', () => {
    const child = data.replace('<Geometry Name="Head"/>','<Geometry Name="Head"><Beam Name="Lens"/></Geometry>')
      .replaceAll(/Geometry="Head" Offset="(9,10|11,12|13,14|15,16)"/g,'Geometry="Lens" Offset="$1"');
    const [p] = importGdtf(archive(child));
    expect(p.channels[8].role).toBe('red');
    expect(() => importGdtf(archive(child.replace('Geometry="Lens"', 'Geometry="Head"')))).toThrow();
  });
  it('retains a parked virtual wheel for RGB with fully qualified mode masters', () => {
    const rgb = data.replace(/<DMXChannel Geometry="Head" Offset="15,16">[\s\S]*?<\/DMXChannel>/, '')
      .replaceAll('ModeMaster="Head_Color1"', 'ModeMaster="Head_Color1.Color1.Virtual"');
    const [p] = importGdtf(archive(rgb));
    validatePersonality(p);
    expect(p.channels.slice(7).map(c => c.role)).toEqual([
      'off', 'red', 'redFine', 'green', 'greenFine', 'blue', 'blueFine',
    ]);
    expect(() => importGdtf(archive(rgb.replace('ModeMaster="Head_Color1.Color1.Virtual"',
      'ModeMaster="Head_Color1.Color1.Wrong"')))).toThrow();
    p.channels[7].role = 'wheel';
    expect(() => validatePersonality(p)).toThrow(/wheel/);
  });
  it('validates 8-bit and mixed-resolution color-wheel functions before exposing RGBW', () => {
    const coarse = data.replace('6,7','6').replace('Dimmer" DMXFrom="0/2"', 'Dimmer" DMXFrom="0/1"')
      .replace('9,10','9').replace('13,14','13')
      .replaceAll(/<DMXChannel Geometry="Head" Offset="(9|13)">[\s\S]*?<\/DMXChannel>/g,
        ch => ch.replaceAll('0/2','0/1'));
    const [p] = importGdtf(archive(coarse));
    validatePersonality(p);
    expect(p.channels.slice(5).map(c => c.role)).toEqual([
      'dimmer','off','off','red','off','green','greenFine','blue','off','white','whiteFine',
    ]);
    for (const invalid of [
      coarse.replace('Offset="9"', 'Offset="9,10"'),
      coarse.replace('Offset="8"', 'Offset="8" Default="43/1"'),
      coarse.replace('Name="Amber" DMXFrom="1/1"', 'Name="Amber" DMXFrom="256/1"'),
      coarse.replace('NoFeature','Shutter1'),
      coarse.replace('ModeFrom="1/1"', 'ModeFrom="0/1"'),
    ]) expect(()=>importGdtf(archive(invalid))).toThrow();
  });
  it.each([0.5, 0.6, 1.8, 1.9])('keeps a %s° narrow end on a descending lens through JSON and DMX', (angle) => {
    const [p] = importGdtf(archive(data.replace('PhysicalTo="6.6"', 'PhysicalTo="' + angle + '"')));
    const mode = JSON.parse(JSON.stringify(p));
    validatePersonality(mode);
    expect(mode.channels[4].range).toEqual([0, 255, 50.2, angle]);
    const [f] = rig().fixtures;
    const patch = buildPatch([{...f, personality:mode, enabled:true}]);
    const rgb = new Map([[f.id, Uint8Array.of(255,255,255)]]);
    for (const [zoom, byte] of [[angle, 255], [50.2, 0]]) {
      const frame = encodeDmx(patch, rgb, false, new Map([[f.id, { pan:0, tilt:0, zoom }]]));
      expect(frame[14]).toBe(byte);
    }
  });
  it.each([
    ['PhysicalFrom="270"', 'PhysicalFrom="269"'],
    ['PhysicalFrom="270" PhysicalTo="-270"', 'PhysicalFrom="1081" PhysicalTo="-1081"'],
    ['PhysicalFrom="50.2"', 'PhysicalFrom="60.1"'],
    ['PhysicalFrom="50.2" PhysicalTo="6.6"', 'PhysicalFrom="2" PhysicalTo="160"'],
    ['PhysicalFrom="134" PhysicalTo="-134"', 'PhysicalFrom="20000" PhysicalTo="20001"'],
    ['PhysicalTo="6.6"', 'PhysicalTo="0.49"'],
    ['PhysicalTo="6.6"', 'PhysicalTo="50.2"'],
    ['PhysicalUnit="Angle"', 'PhysicalUnit="Time"'],
    ['Name="Tilt" Attribute="Tilt"', 'Name="Tilt" Attribute="Tilt" ModeMaster="Head_Color1"'],
    ['No function', 'Macro'],
    ['Slot Name="Open"', 'Slot Name="Blue"'],
    ['ModeTo="0/1"', 'ModeTo="1/1"'],
    ['ModeFrom="1/1"', 'ModeFrom="2/1"'],
    ['Attribute="NoFeature"', 'Attribute="Shutter1"'],
    ['PhysicalFrom="0" PhysicalTo="1"', 'PhysicalFrom="1" PhysicalTo="0"'],
    ['Attribute="ColorAdd_R" DMXFrom="0/2"', 'Attribute="ColorAdd_R" DMXFrom="10/2"'],
  ])('blocks ambiguous functions and invalid travel when replacing %s', (before, after) => {
    expect(data).toContain(before);
    expect(() => importGdtf(archive(data.replace(before, after)))).toThrow();
  });
  it('rejects changed resolution, physical bounds, wheel overrides and factory travel injection', () => {
    const [p] = importGdtf(archive(data));
    validatePersonality(p);
    for (const [index, range] of [[0, [0, 255, 270, -270]], [2, [0, 65535, 135, -135]],
      [4, [0, 255, 80, 20]]] as const) {
      const m = structuredClone(p);
      m.channels[index].range = [...range];
      expect(() => validatePersonality(m)).toThrow(/travel/);
    }
    p.channels[7].role = 'wheel';
    expect(() => validatePersonality(p)).toThrow(/wheel/);
    const factory = touringModes().find((m) => m.channels.some((c) => c.role === 'pan'))!;
    factory.channels.find((c) => c.role === 'pan')!.range = [0, 65535, 270, -270];
    expect(() => validatePersonality(factory)).toThrow(/travel/);
  });
});
