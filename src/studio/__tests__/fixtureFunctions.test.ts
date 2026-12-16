import { it, describe, expect, vi } from 'vitest';
import { dmxValue, functionReview, showInterval } from '../fixtureFunctions';
import { importGdtf } from '../fixtureImport';
import { strToU8, zipSync } from 'fflate';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

const bytes = zipSync({
  'description.xml': strToU8(`<GDTF><FixtureType Name="Wash">
  <Wheels><Wheel Name="Flow"><Slot Name="Open"/><Slot Name="Petals &amp; rain"/></Wheel></Wheels>
  <DMXModes><DMXMode Name="Tour"><DMXChannels>
  <DMXChannel Offset="1"><LogicalChannel Attribute="Dimmer"/></DMXChannel>
  <DMXChannel Offset="5,2"><LogicalChannel Attribute="Gobo1">
    <ChannelFunction Name="Patterns" Attribute="Gobo1" RealFade="2.5" DMXFrom="0/2" Wheel="Flow">
      <ChannelSet Name="Clear" DMXFrom="0/2" WheelSlotIndex="1"/>
      <ChannelSet Name="Spin" DMXFrom="64/1" WheelSlotIndex="2"/>
      <SubChannelSet Name="Speed" SubPhysicalUnit="AngularSpeed"/>
    </ChannelFunction>
    <ChannelFunction Name="&lt;Effect&gt;" Attribute="Gobo1Shake" DMXFrom="128/1s"/>
  </LogicalChannel></DMXChannel></DMXChannels></DMXMode></DMXModes>
</FixtureType></GDTF>`),
});
describe('Manufacturer channel inspection', () => {
  it('resolves mirrored, shifted and unsigned DMX values without a signed bit shift', () => {
    expect(dmxValue('255/1', 2)).toBe(65535);
    expect(dmxValue('255/1s', 2)).toBe(65280);
    expect(dmxValue('4294967295/4', 4)).toBe(4294967295);
    expect(dmxValue('65535/2', 1)).toBe(255);
    expect(dmxValue('256/1', 1)).toBeUndefined();
    expect(dmxValue('1/2s', 0)).toBeUndefined();
  });
  it('derives inclusive function and set ranges in significance order, leaving preview-only switches unmapped', () => {
    const [p] = importGdtf(bytes);
    const data = p.fidelity!;
    const ch = data.channels[1];
    const [a, b] = ch.functions;
    expect(ch.offsets).toEqual([5, 2]);
    const view = functionReview(data);
    expect(view.functions.get(a)).toEqual({ from: 0, to: 32767 });
    expect(view.functions.get(b)).toEqual({ from: 32768, to: 65535 });
    expect(view.sets.get(a.sets[0])).toEqual({ from: 0, to: 16447 });
    expect(view.sets.get(a.sets[1])).toEqual({ from: 16448, to: 32767 });
    expect(view.sets.has(a.sets[2])).toBe(false);
    expect(view.detent(a, a.sets[1])).toContain('Petals & rain');
    expect(view.detent(a, { ...a.sets[1], wheelSlotIndex: '5' })).toContain('Unresolved');
    expect(p.channels[4].role).toBe('off');
    b.modeMaster = 'Head_Control';
    expect(functionReview(data).functions.size).toBe(0);
    delete b.modeMaster;
    b.dmxFrom = '0/2';
    expect(functionReview(data).functions.size).toBe(0);
    expect(showInterval(b, undefined, 2)).toContain('review range');
    expect(showInterval(b, undefined, 0)).toContain('Virtual');
  });
  it('resolves selectors in the master width, including qualified references and nested gates', () => {
    const data = importGdtf(bytes)[0].fidelity!;
    const master = data.channels[1];
    master.geometry = 'Head';
    const select = (modeMaster: string, modeFrom: string, modeTo: string) => ({
      name: 'Index', attribute: 'Index', dmxFrom: '0/1', modeMaster, modeFrom, modeTo, sets: [],
    });
    const index = select('Head_Gobo1.Gobo1.Patterns', '0/1', '127/1');
    const spin = { ...select('Head_Gobo1', '128/1s', '255/1'), name: 'Rotate' };
    const follower = { ...master, attribute: 'Position', offsets: [3], functions: [index, spin] };
    const dependent = select('Head_Position.Position.Rotate', '64/1', '191/1');
    data.channels.unshift({ ...follower, attribute: 'Fine', offsets: [4], functions: [dependent] }, follower);
    const review = functionReview(data);
    expect(review.functions.get(spin)).toEqual({ from: 0, to: 255 });
    expect(review.conditions.get(index)).toContain('5,2 · DMX 0–32639 · 16-bit');
    expect(review.conditions.get(dependent)).toContain('3 · DMX 64–191 · 8-bit');
    expect(review.active(dependent, [0, 0, 64, 0, 128])).toBe(true);
    expect(review.active(dependent, [0, 0, 64, 0, 127])).toBe(false);
    expect(review.active(dependent, [0, 0, 64, 0])).toBeUndefined();
    // Overlapping gates, a reference outside its named function or a cycle must not resolve.
    index.modeTo = '128/1s';
    expect(functionReview(data).functions.has(dependent)).toBe(false);
    index.modeTo = '127/1';
    spin.modeFrom = '126/1';
    expect(functionReview(data).functions.has(index)).toBe(false);
    spin.modeFrom = '128/1s';
    index.modeMaster = spin.modeMaster = 'Head_Fine';
    expect(functionReview(data).functions.has(spin)).toBe(false);
  });
  it('supports searching wheel detents and renders escaped function labels in Equipment', async () => {
    vi.stubGlobal('document', { getElementById: () => null });
    try {
      const { instructions } = await import('../equipmentView');
      const s = createShow('blank');
      s.fixtures = [applyPersonality(fixture('spot', 'truss'), importGdtf(bytes)[0])];
      const html = instructions(s, 0, 'petals');
      expect(html).toContain('Slot 2 · Petals &amp; rain');
      expect(html).toContain('DMX 16448–32767 · 16-bit');
      expect(html).toContain('Full travel 2.5 s');
      expect(html).toContain('Subchannel · Speed · AngularSpeed');
      expect(html).toContain('&lt;Effect&gt;');
      expect(html).not.toContain('<Effect>');
      expect(instructions(s, 0, 'no match')).toContain('No matching');
      expect(instructions(s, 0, '', '5=64, 2=64')).toContain('Spin');
      expect(instructions(s, 0, '', '5=64, 2=63')).not.toContain('Spin');
      const mode = touringModes().find((p) => p.catalog === 'vl3600-54')!;
      s.fixtures = [applyPersonality(fixture('spot', 'truss'), mode)];
      const initial = JSON.stringify(s);
      const read = (slots: string) => instructions(s, 0, 'Gobo2Pos', slots);
      expect(read('')).toContain('Master 20 · DMX 41–120');
      expect(read('20=40 21=128 22=0')).toContain('<strong>Index</strong>');
      expect(read('20=41 21=128 22=0')).toContain('<strong>Stop</strong>');
      expect(read('20=41 21=128 22=0')).not.toContain('<strong>Index</strong>');
      expect(read('20=41 21=128 22=13')).toContain('<strong>Forward</strong>');
      expect(read('20=41 21=128')).toContain('Missing');
      expect(read('20=121 21=128 22=13')).toContain('No active');
      for (const invalid of ['1=256', '0=1', '55=3', '1=0 1=0', '20=3junk', '10=1.5', '1=-1']) {
        expect(read(invalid)).toContain('Use each slot once');
      }
      expect(JSON.stringify(s)).toBe(initial);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
