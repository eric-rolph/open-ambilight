import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { exportCsv, importCsv } from '../exchange';
import { declarationBudget } from '../fixtureFidelity';
import { History } from '../history';
import { serializeTourShow } from '../tourShow';
import { makeFx } from '../fx';
import { validateShow } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality, importGdtf, validatePersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { proposeProjection } from '../projection';

const description = `<GDTF DataVersion="1.2">
<FixtureType Manufacturer="North" Name="Double">
 <AttributeDefinitions><Attributes>
  <Attribute Name="North_Halo" Pretty="Halo spread" PhysicalUnit="Angle" Feature="Beam.Control"/>
  <Attribute Name="Unused"/>
 </Attributes></AttributeDefinitions>
 <Wheels>
  <Wheel Name="Patterns"><Slot Name="Clear"/><Slot Name="Petals" MediaFileName="flowers"/></Wheel>
  <Wheel Name="Other"><Slot Name="Missing"/></Wheel>
 </Wheels>
 <Geometries>
  <Geometry Name="Body">
   <GeometryReference Geometry="Cell" Name="Right"><Break DMXOffset="5" /></GeometryReference>
   <GeometryReference Geometry="Cell" Name="Left"><Break DMXOffset="2" /></GeometryReference>
  </Geometry>
  <Geometry Name="Cell"><Beam Name="Eye" BeamType="Wash" BeamAngle="18.5" FieldAngle="33"
    ColorTemperature="5600" BeamRadius="0.06" LuminousFlux="3400" PowerConsumption="48" Model="Lens"/></Geometry>
  <Geometry Name="Extra"><Beam Name="Ghost"/></Geometry>
 </Geometries>
 <DMXModes><DMXMode Name="Tour" Geometry="Body"><DMXChannels>
   <DMXChannel Geometry="Body" Offset="1"><LogicalChannel Attribute="Dimmer"/></DMXChannel>
   <DMXChannel Geometry="Eye" Offset="2,1" DMXBreak="Overwrite">
    <LogicalChannel Attribute="ColorAdd_R"><ChannelFunction Name="Red" Attribute="ColorAdd_R" Emitter="R" DMXFrom="0/2"/></LogicalChannel>
   </DMXChannel>
   <DMXChannel Geometry="Eye" Offset="3" DMXBreak="Overwrite" InitialFunction="Eye_North_Halo.North_Halo.Open">
    <LogicalChannel Attribute="North_Halo" Snap="No">
     <ChannelFunction Name="Open" Attribute="North_Halo" DMXFrom="0/1" PhysicalFrom="10" PhysicalTo="90" RealFade="1.3"/>
     <ChannelFunction Name="Index" Attribute="Pattern" DMXFrom="96/1" Default="100/1" Wheel="Patterns"
       ModeMaster="Body_Dimmer" ModeFrom="120/1" ModeTo="200/1">
       <ChannelSet Name="Open" DMXFrom="96/1" WheelSlotIndex="1"/>
       <ChannelSet Name="Petals" DMXFrom="120/1" WheelSlotIndex="2"/>
       <SubChannelSet Name="Speed" SubPhysicalUnit="AngularSpeed" PhysicalFrom="-3" PhysicalTo="3"/>
     </ChannelFunction>
    </LogicalChannel>
    <LogicalChannel Attribute="Maintenance"><ChannelFunction Name="Service" Attribute="UserFunction" DMXFrom="255/1"/></LogicalChannel>
   </DMXChannel>
   <DMXChannel Geometry="Body" Offset="None"><LogicalChannel Attribute="Virtual"/></DMXChannel>
 </DMXChannels></DMXMode></DMXModes>
</FixtureType></GDTF>`;
const profile = () => importGdtf(zipSync({ 'description.xml': strToU8(description) }))[0];
const head = () => fixture('moving_head', 'truss', 0.4, 0.2, 0.6, { name: 'Front' });

describe('Manufacturer declarations', () => {
  it('stores a virtual definition once for a large referenced wall while preserving physical cell addresses', () => {
    const references = Array.from(
      { length: 100 },
      (_, i) =>
        '<GeometryReference Geometry="Cell" Name="P' +
        i +
        '"><Break DMXOffset="' +
        (i + 1) +
        '"/></GeometryReference>',
    ).join('');
    const sets = Array.from(
      { length: 200 },
      (_, i) => '<ChannelSet Name="S' + i + '" DMXFrom="' + i + '/1"/>',
    ).join('');
    const xml =
      '<GDTF><FixtureType><Geometries><Geometry Name="Body">' +
      references +
      '</Geometry><Geometry Name="Cell"><Beam Name="Eye"/></Geometry></Geometries>' +
      '<DMXModes><DMXMode Name="Wall" Geometry="Body"><DMXChannels>' +
      '<DMXChannel Geometry="Eye" Offset="1" DMXBreak="Overwrite"><LogicalChannel Attribute="ColorAdd_R"/></DMXChannel>' +
      '<DMXChannel Geometry="Eye"><LogicalChannel Attribute="Virtual"><ChannelFunction Name="Bank">' +
      sets +
      '</ChannelFunction></LogicalChannel></DMXChannel>' +
      '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>';
    const [p] = importGdtf(zipSync({ 'description.xml': strToU8(xml) }));
    expect(p.cells).toBe(100);
    expect(p.fidelity!.channels).toHaveLength(101);
    expect(p.fidelity!.channels.at(-1)!.functions[0].sets).toHaveLength(200);
  });
  it('expands only the selected geometry and associates repeated cells in DMX significance order', () => {
    const p = profile();
    const d = p.fidelity!;
    expect(d.root).toBe('Body');
    expect(d.beams.map((b) => [b.name, b.instance])).toEqual([
      ['Eye', 'Right'],
      ['Eye', 'Left'],
    ]);
    expect(d.beams[0]).toMatchObject({
      beamType: 'Wash',
      beamAngle: 18.5,
      fieldAngle: 33,
      colorTemperature: 5600,
      luminousFlux: 3400,
      beamRadius: 0.06,
      powerConsumption: 48,
      model: 'Lens',
    });
    const rows = d.channels.filter((c) => c.attribute === 'ColorAdd_R');
    expect(rows.map((c) => [c.instance, c.offsets])).toEqual([
      ['Right', [6, 5]],
      ['Left', [3, 2]],
    ]);
    expect(rows.map((c) => c.offsets.map((i) => p.channels[i - 1].cell))).toEqual([
      [2, 2],
      [1, 1],
    ]);
    expect(d.channels.at(-1)).toMatchObject({ attribute: 'Virtual', offsets: [] });
    expect(p.channels).toHaveLength(7);
  });

  it('retains dependencies, sets, physical units and referenced wheel slots without enabling unsupported output', () => {
    const p = profile();
    const d = p.fidelity!;
    expect(d.attributes).toEqual([
      { name: 'North_Halo', pretty: 'Halo spread', physicalUnit: 'Angle', feature: 'Beam.Control' },
    ]);
    const [main, other] = d.channels.filter((c) => c.offsets[0] === 4);
    expect(main).toMatchObject({
      attribute: 'North_Halo',
      physicalUnit: 'Angle',
      snap: 'No',
      instance: 'Left',
    });
    expect(other.attribute).toBe('Maintenance');
    expect(main.functions[0]).toMatchObject({
      physicalFrom: 10,
      physicalTo: 90,
      physicalUnit: 'Angle',
      realFade: 1.3,
    });
    expect(main.functions[1]).toMatchObject({
      attribute: 'Pattern',
      dmxFrom: '96/1',
      defaultValue: '100/1',
      wheel: 'Patterns',
      modeMaster: 'Body_Dimmer',
      modeFrom: '120/1',
      modeTo: '200/1',
      sets: [
        { name: 'Open', dmxFrom: '96/1', wheelSlotIndex: '1' },
        { name: 'Petals', dmxFrom: '120/1', wheelSlotIndex: '2' },
        { name: 'Speed', sub: true, subPhysicalUnit: 'AngularSpeed', physicalFrom: -3, physicalTo: 3 },
      ],
    });
    expect(d.wheels).toEqual([
      { name: 'Patterns', slots: [{ name: 'Clear' }, { name: 'Petals', mediaFileName: 'flowers' }] },
    ]);
    expect([p.channels[3].role, p.channels[6].role]).toEqual(['off', 'off']);
    const placed = applyPersonality(head(), p);
    expect(placed.enabled).toBe(false);
    const colors = new Map([[placed.id, Uint8Array.of(128, 0, 0, 200, 0, 0)]]);
    const bytes = () => encodeDmx(buildPatch([{ ...placed, enabled: true }]), colors);
    const before = bytes();
    expect(before[13]).toBe(0);
    expect(before[16]).toBe(0);
    delete placed.personality!.fidelity;
    expect(bytes()).toEqual(before);
    expect(p.fidelity).toBeDefined();
  });

  it('round trips a production package with GDTF details, a fitted accessory and projection design', async () => {
    const s = createShow('blank');
    const f = applyPersonality(head(), profile());
    expect(importCsv(exportCsv([f]))[0]).toEqual(f);
    f.accessory = { name: 'Diffuser', transmission: 0.81, angle: 35 };
    s.fixtures = [f];
    s.equipmentPreview = false;
    s.effects = [makeFx('laser', 0, s.duration, s.bpm)];
    s.projection = proposeProjection(s, 'arc', 'wave');
    s.projection.clipIds = [s.effects[0].id];
    expect(validateShow(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(importBundle(createShow('blank'), await readBundle(new Blob([productionZip(s)])))).toEqual(s);
    const data = JSON.parse(exportBundle(s, 'show'));
    data.projection.projectors[0].unknown = 'unexpected';
    expect(() => parseBundle(JSON.stringify(data))).toThrow(/unexpected field|virtual projector/i);
    delete data.projection.projectors[0].unknown;
    data.profiles[0].fidelity.channels[0].offsets = [999];
    expect(() => parseBundle(JSON.stringify(data))).toThrow(/GDTF/);
  });

  it('checks lengths, finite values, footprint bounds, and expanded data before cloning', () => {
    const p = profile();
    const d = p.fidelity!;
    d.beams[0].beamRadius = -1;
    expect(() => validatePersonality(p)).toThrow(/GDTF/);
    d.beams[0].beamRadius = 0.1;
    d.channels[0].offsets = [1, 1];
    expect(() => validatePersonality(p)).toThrow(/GDTF/);
    d.channels[0].offsets = [1];
    expect(() => declarationBudget()(d, 8192)).toThrow(/16 MiB/);
    d.channels[0].attribute = 'X'.repeat(513);
    expect(() => validatePersonality(p)).toThrow(/GDTF/);
    d.channels[0].attribute = 'Dimmer';
    d.channels[1].functions[0].physicalFrom = Infinity;
    expect(() => validatePersonality(p)).toThrow(/GDTF/);
  });
});

function pair() {
  const s = createShow('blank');
  const p = profile();
  s.fixtures = [applyPersonality(head(), p), applyPersonality(head(), p)];
  s.fixtures[1].dmxChannel = 30;
  // Preserve an operator's local review even when the source data is shared.
  s.fixtures[1].personality!.channels[3].name = 'Reserved';
  return s;
}

describe('Shared GDTF details in native shows', () => {
  it('shares identical declarations only and keeps every slot inline for independent playback', () => {
    const generic = createShow('strip120');
    expect(serializeTourShow(generic)).toBe(JSON.stringify(generic));
    const s = pair();
    const packed = JSON.parse(serializeTourShow(s));
    expect(packed.fixtureDeclarations).toHaveLength(1);
    for (const [i, f] of packed.fixtures.entries()) {
      expect(f.personality.fidelityRef).toBe(0);
      expect(f.personality.fidelity).toBeUndefined();
      expect(f.personality.channels).toEqual(s.fixtures[i].personality!.channels);
    }
    expect(validateShow(packed)).toEqual(s);
    packed.fixtures[0].personality.fidelity.beams[0].beamAngle = 40;
    expect(packed.fixtures[1].personality.fidelity.beams[0].beamAngle).toBe(18.5);
    expect(JSON.parse(serializeTourShow(packed)).fixtureDeclarations).toBeUndefined();
  });
  it('checks all links before expanding any declaration', () => {
    const sample = serializeTourShow(pair());
    const missing = JSON.parse(sample);
    delete missing.fixtureDeclarations;
    expect(() => validateShow(missing)).toThrow(/Missing shared GDTF/);
    const wrong = JSON.parse(sample);
    wrong.fixtures[1].personality.mode = 'Another';
    expect(() => validateShow(wrong)).toThrow(/shared GDTF/);
    expect(wrong.fixtures[0].personality.fidelityRef).toBe(0);
    const bad = JSON.parse(sample);
    bad.fixtureDeclarations[0].fidelity = { fidelityRef: 0 };
    expect(() => validateShow(bad)).toThrow(/GDTF/);
    const outOfBounds = JSON.parse(sample);
    outOfBounds.fixtures[1].personality.fidelityRef = 91;
    expect(() => validateShow(outOfBounds)).toThrow(/shared GDTF/);
    const unused = JSON.parse(sample);
    unused.fixtureDeclarations.push(unused.fixtureDeclarations[0]);
    expect(() => validateShow(unused)).toThrow(/shared GDTF/);
  });
  it('preserves profile metadata through autosave, undo, redo and cancellation', () => {
    const bin = new Map();
    vi.stubGlobal('localStorage', { getItem: bin.get.bind(bin), setItem: bin.set.bind(bin) });
    try {
      const s = pair();
      const history = new History(s, 'compact');
      const original = history.show.name;
      history.show.name = 'Red Rocks';
      history.commit();
      expect(JSON.parse(bin.get('compact')).fixtureDeclarations).toHaveLength(1);
      expect(validateShow(JSON.parse(bin.get('compact')))).toEqual(s);
      history.move(false);
      expect(history.show.name).toBe(original);
      expect(history.show.fixtures[1].personality!.fidelity).toBeDefined();
      history.move(true);
      history.show.fixtures[1].personality!.fidelity!.beams.length = 0;
      history.cancel();
      expect(history.show).toEqual(s);
      expect(history.changedElsewhere).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
