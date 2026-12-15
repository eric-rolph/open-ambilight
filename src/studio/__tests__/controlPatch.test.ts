import { describe, expect, it } from 'vitest';
import { channelReport, controlPatch } from '../controlPatch';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { pixelDecoder } from '../pixelDecoder';
import { applyPersonality, type Personality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

const spot = () => fixture('spot', 'truss');

describe('Channel audit export', () => {
  it('reports paired extended iris slots as mapped and held on loss', () => {
    const show = createShow('blank');
    show.fixtures = [applyPersonality(spot(), touringModes().find(p => p.catalog === 'rivale-65')!)];
    const slots = JSON.parse(channelReport(show)).fixtures[0].channels;
    expect(slots[36]).toMatchObject({ state: 'mapped', control: 'iris', bits: 16, fineSlot: 38, holdOnLoss: true });
    expect(slots[37]).toMatchObject({ state: 'mapped', control: 'iris', bits: 16, coarseSlot: 37, holdOnLoss: true });
  });
  it('follows indivisible RGB pixels across universes and distinguishes generic head, RGBW and dimmer roles', () => {
    const show = createShow('blank');
    show.fixtures = autoPatch([
      { ...spot(), ledCount: 3, name: 'Escaped "fixture"', enabled: false },
      fixture('moving_head', 'truss'),
      { ...spot(), profile: 'rgbw' },
      { ...spot(), profile: 'dimmer' },
    ], 4, 509);
    const original = structuredClone(show);
    const audit = JSON.parse(channelReport(show));
    expect(audit).toMatchObject({
      valid: true, universes: [4, 5], totals: { fixtures: 4, mapped: 22, slots: 22, fixed: 0, held: 0, off: 0, muted: 1 },
    });
    const [strip, head, white, dimmer] = audit.fixtures;
    expect(strip).toMatchObject({ number: 1, name: 'Escaped "fixture"', enabled: false, address: '4.509', endAddress: '5.6' });
    expect(strip.channels[2]).toMatchObject({ slot: 3, universe: 4, channel: 511, role: 'blue', cell: 1 });
    expect(strip.channels[3]).toMatchObject({ slot: 4, universe: 5, channel: 1, role: 'red', cell: 2 });
    expect(strip.channels[8]).toMatchObject({ slot: 9, universe: 5, channel: 6, role: 'blue', cell: 3 });
    expect(head.channels[0]).toMatchObject({ universe: 5, channel: 7, role: 'pan', fineSlot: 2, holdOnLoss: true });
    expect(head.channels[1]).toMatchObject({ role: 'panFine', coarseSlot: 1, holdOnLoss: true });
    expect(head.channels[4]).toMatchObject({ role: 'dimmer', cell: null, holdOnLoss: false });
    expect(white.channels[3]).toMatchObject({ role: 'white', cell: 1, state: 'mapped' });
    expect(dimmer.channels[0]).toMatchObject({ role: 'dimmer', cell: null, state: 'mapped' });
    expect(show).toEqual(original);
  });

  it('matches compiled OAD2 masks and actual channel bytes across every catalog mode', () => {
    const s = createShow('blank');
    s.fixtures = autoPatch(touringModes().map((p) => applyPersonality(spot(), p, true)));
    const patch = buildPatch(s.fixtures);
    const colors = new Map(s.fixtures.map((f) => [f.id, new Uint8Array(f.ledCount * 3).fill(210)]));
    const frame = encodeDmx(patch, colors);
    const audit = JSON.parse(channelReport(s));
    const totals: Record<string, number> = { mapped: 0, held: 0, fixed: 0, off: 0 };
    for (const [i, row] of patch.rows.entries()) {
      const unit = audit.fixtures[i];
      expect(unit).toMatchObject({
        id: row.id, catalog: row.custom!.mode.catalog, basis: 'Catalog',
        manual: expect.stringMatching(/^https:/), chart: expect.stringMatching(/^https:/),
      });
      expect(unit.channels).toHaveLength(row.channels);
      for (const c of unit.channels) {
        const record = patch.universes.indexOf(c.universe);
        const bit = record * 512 + c.channel - 1;
        const byte = frame[10 + record * 514 + c.channel - 1];
        expect(c.holdOnLoss).toBe(!!(patch.holdMask![bit >> 3] & (1 << (bit & 7))));
        if (c.state !== 'mapped') expect(c.byte).toBe(byte);
        if (c.positions || c.stops) expect(c.defaultByte).toBe(byte);
        totals[c.state]++;
      }
    }
    expect(audit.totals).toMatchObject(totals);
    const index = s.fixtures.findIndex(f => f.personality?.catalog === 'vl3600-54');
    const slots = audit.fixtures[index].channels;
    expect(slots[17]).toMatchObject({ state: 'mapped', name: 'Fixed gobo', control: 'fixedGobo' });
    expect(slots[19]).toMatchObject({ state: 'mapped', name: 'Indexed gobo', control: 'indexedGobo' });
    expect(slots[19].positions[7]).toMatchObject({ token: 'vl3600-54:7', byte: 38, label: '7 · On the rocks' });
    expect(slots[23]).toMatchObject({ state: 'mapped', name: 'Indexed VLFX', control: 'secondGobo', defaultByte: 0 });
    expect(slots[23].positions[3]).toMatchObject({ byte: 68, spinByte: 148, stepByte: 228 });
    expect(slots[24]).toMatchObject({ state: 'mapped', defaultByte: 127, bits: 16, holdOnLoss: false });
    expect(slots[25]).toMatchObject({ state: 'mapped', defaultByte: 255, bits: 16, holdOnLoss: false });
    expect(slots[37]).toMatchObject({ state: 'mapped', role: 'optic', control: 'prism1', holdOnLoss: false });
    expect(slots[27]).toMatchObject({ state: 'mapped', control: 'iris', stops: [200, 150, 100, 50, 0] });
    expect(slots[28]).toMatchObject({ role: 'nativeMotor', state: 'mapped', control: 'blade1a' });
    const bar = audit.fixtures[s.fixtures.findIndex(f => f.personality?.catalog === 'x4-bar-20-89')];
    expect(bar.zoomRange).toEqual([50, 7]);
    expect(bar.panRange).toBeUndefined();
    expect(bar.channels.at(-1)).toMatchObject({ cell: 20, role: 'white', state: 'mapped' });
  });

  it('pairs nonadjacent bytes and distinguishes held, gated, variable and disabled channels', () => {
    const p: Personality = {
      manufacturer: 'Studio', name: 'Custom', mode: 'Test', cells: 1, panRange: 360, tiltRange: 180,
      channels: [
        { role: 'dimmerFine', name: 'Fine' }, { role: 'wheel', name: 'Static', value: 14 },
        { role: 'dimmer', name: 'Coarse' }, { role: 'shutterOpen', name: 'Shutter', value: 19 },
        { role: 'iris', name: 'Iris', range: [10, 170, 1, 0] }, { role: 'fixed', name: 'Literal', value: 52 },
        { role: 'gobo', name: 'Fixed gobo', value: 25 }, { role: 'off', name: 'Parked' },
      ],
    };
    const s = createShow('blank');
    s.fixtures = autoPatch([applyPersonality(spot(), p), applyPersonality(spot(), pixelDecoder(8))]);
    const audit = JSON.parse(channelReport(s));
    const c = audit.fixtures[0].channels;
    expect(audit.totals).toMatchObject({ mapped: 27, fixed: 2, held: 2, off: 1, muted: 2 });
    expect(c[0].coarseSlot).toBe(3);
    expect(c[2].fineSlot).toBe(1);
    expect(c[3]).toMatchObject({ state: 'fixed', gate: 'emitting', byte: 19, holdOnLoss: false });
    expect(c[4]).toMatchObject({ state: 'mapped', range: [10, 170, 1, 0], holdOnLoss: true });
    expect(c[5]).toMatchObject({ state: 'fixed', gate: 'live', byte: 52 });
    expect(c[6]).toMatchObject({ state: 'held', byte: 25, holdOnLoss: true });
    expect(c[6].positions).toBeUndefined();
    expect(audit.fixtures[1].manual).toContain('enttec.com');
    s.fixtures[1].personality!.channels[0].name = 'Changed';
    expect(JSON.parse(channelReport(s)).fixtures[1].manual).toBeUndefined();
  });

  it('keeps overlap evidence while refusing to invent addresses for an invalid mode', () => {
    const s = createShow('blank');
    const bad = applyPersonality(spot(), touringModes()[0]);
    bad.personality!.channels[0].role = 'off';
    s.fixtures = [spot(), spot(), bad];
    const audit = JSON.parse(channelReport(s));
    expect(audit.valid).toBe(false);
    expect(audit.errors.join(' ')).toContain('Overlap');
    expect(audit.fixtures[0].channels).toHaveLength(3);
    expect(audit.fixtures[2]).toMatchObject({ basis: 'Invalid', channels: [], endAddress: null });
    expect(audit.totals.unassigned).toBe(bad.personality!.channels.length);
  });
});

describe('DMX control coverage', () => {
  it('reports the actual generic head and RGB mappings of the Red Rocks plot', () => {
    const show = createShow('redrocks');
    const before = structuredClone(show);
    const report = controlPatch(show);
    expect(report).toMatchObject({
      valid: true, errors: [], universes: 58, slots: 29184, muted: 0, generic: 400, fixed: 0, off: 0,
      groups: [
        { basis: 'Generic', count: 192, first: 1, slots: 1536, controls: ['Pan 16-bit', 'Tilt 16-bit', 'Dimmer', 'RGB'] },
        { basis: 'Generic', count: 208, first: 193, slots: 27648, controls: ['RGB'] },
      ],
    });
    expect(show).toEqual(before);
  });

  it('uses the generic profile instead of the fixture shape and counts the full pixel allocation', () => {
    const s = createShow('strip120');
    s.fixtures = autoPatch([
      { ...s.fixtures[0], profile: 'rgbw', ledCount: 140 },
      { ...spot(), profile: 'dimmer', enabled: false },
      { ...spot(), profile: 'rgbw' },
    ]);
    expect(controlPatch(s)).toMatchObject({
      valid: true, universes: 2, slots: 565, generic: 3, muted: 1,
      groups: [
        { name: 'RGBW', count: 2, slots: 564, controls: ['RGBW'] },
        { name: 'Dimmer', count: 1, slots: 1, controls: ['Dimmer'], muted: 1 },
      ],
    });
  });

  it('matches channel maps independently of key order and splits different literals sharing a name', () => {
    const mode: Personality = {
      name: 'Studio', manufacturer: 'Example', mode: 'Test', cells: 1, panRange: 360, tiltRange: 180,
      channels: [
        { name: 'Intensity', role: 'dimmer' }, { name: 'Red', role: 'red' },
        { name: 'Open', role: 'shutterOpen', value: 8 }, { name: 'Hold', role: 'fixed', value: 0 },
        { name: 'Gobo', role: 'gobo' }, { name: 'Wheel', role: 'wheel', value: 24 },
        { name: 'Reserved', role: 'off' }, { name: 'Iris', role: 'iris', range: [0, 255, 1, 0] },
      ],
    };
    const second = structuredClone(mode);
    second.channels[3] = { role: 'fixed', value: 0, name: 'Hold' };
    const third = structuredClone(mode);
    third.channels[3].value = 3;
    const s = createShow('strip120');
    s.fixtures = autoPatch([
      applyPersonality(spot(), mode, true), applyPersonality(spot(), second), applyPersonality(spot(), third),
    ]);
    expect(controlPatch(s)).toMatchObject({
      valid: true, slots: 24, generic: 0, muted: 2, fixed: 12, off: 3,
      groups: [
        { basis: 'Custom', count: 2, first: 1, fixed: 8, off: 2, slots: 16, muted: 1,
          controls: ['Dimmer', 'Red', 'Shutter gate', 'Iris'] },
        { basis: 'Custom', count: 1, first: 3, fixed: 4, off: 1, slots: 8, muted: 1 },
      ],
    });
  });

  it('distinguishes selectable catalog iris/frost stops from held optics and zero slots', () => {
    const mode = touringModes().find(p => p.catalog === 'rivale-42')!;
    const s = createShow('strip120');
    s.fixtures = autoPatch([applyPersonality(spot(), mode), applyPersonality(spot(), mode)]);
    expect(controlPatch(s)).toMatchObject({
      valid: true, generic: 0, muted: 2, fixed: 8, held: 6, off: 12, slots: 84,
      groups: [{
        basis: 'Catalog', count: 2, fixed: 8, held: 6, off: 12,
        controls: ['Dimmer', 'CMY', 'Pan 16-bit', 'Tilt 16-bit', 'Zoom 16-bit', 'Focus 16-bit', 'Indexed gobo slots', 'Gobo index / spin', 'Fixed gobo slots', 'Iris stops', 'Circular prism slots', 'Circular prism index / spin', 'Linear prism slots', 'Linear prism index / spin', 'Frost stops', 'Native A/B blades + module'],
      }],
    });
  });

  it('reports patch conflicts and invalid profiles without claiming controls from an invalid mode', () => {
    const s = createShow('strip120');
    const invalid = applyPersonality(spot(), touringModes()[0]);
    invalid.personality!.cells = 0;
    s.fixtures = [spot(), spot(), invalid];
    const report = controlPatch(s);
    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(buildPatch(s.fixtures).errors);
    expect(report.errors.join(' ')).toMatch(/Overlap/);
    expect(report.groups[1].controls).toEqual(['Check profile']);
  });
});
