import { describe, expect, it } from 'vitest';
import { controlPatch } from '../controlPatch';
import { autoPatch, buildPatch } from '../patch';
import { applyPersonality, type Personality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

const spot = () => fixture('spot', 'truss');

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
      valid: true, generic: 0, muted: 2, fixed: 12, off: 42, slots: 84,
      groups: [{
        basis: 'Catalog', count: 2, fixed: 12, off: 42,
        controls: ['Dimmer', 'CMY', 'Pan 16-bit', 'Tilt 16-bit', 'Zoom 16-bit', 'Focus 16-bit', 'Iris stops', 'Frost stops'],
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
