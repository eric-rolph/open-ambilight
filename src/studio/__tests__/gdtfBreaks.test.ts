import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importGdtf, readGdtfModes } from '../fixtureImport';
import { mvrProfiles } from '../mvrProfiles';
import { applyPersonality, validatePersonality } from '../personalities';
import { fixture } from '../presets';
import { buildPatch } from '../patch';

const file = (modes: string, geometry = '<Geometry Name="Base"/>') =>
  zipSync({
    'description.xml': strToU8(
      '<GDTF DataVersion="1.2"><FixtureType Manufacturer="Test" Name="Array"><Geometries>' +
        geometry +
        '</Geometries><DMXModes>' +
        modes +
        '</DMXModes></FixtureType></GDTF>',
    ),
  });
const mode = (name: string, channels: string, extra = '') =>
  '<DMXMode Geometry="Base" Name="' +
  name +
  '"><DMXChannels>' +
  channels +
  '</DMXChannels>' +
  extra +
  '</DMXMode>';
function channel(n: string, role: string, slot = '1', fn = '', geom = 'Base') {
  const part = n ? 'DMXBreak="' + n + '"' : '';
  return (
    '<DMXChannel ' +
    part +
    ' Offset="' +
    slot +
    '" Geometry="' +
    geom +
    '"><LogicalChannel Attribute="' +
    role +
    '"><ChannelFunction Attribute="' +
    role +
    '" ' +
    fn +
    '/></LogicalChannel></DMXChannel>'
  );
}
const first = channel('1', 'Dimmer'),
  second = channel('2', 'ColorAdd_B');
const plain = mode('Simple', channel('', 'ColorAdd_W'));

describe('Independent physical GDTF breaks', () => {
  it('partitions offsets before resolving fine channels and drafts in mode and break order', () => {
    const data = file(
      mode('Panel', second + channel('', 'Dimmer', '2,1') + channel('2', 'ColorAdd_R', '3')) + plain,
    );
    const skipped: string[] = [];
    const profiles = importGdtf(data, skipped);
    expect(skipped).toEqual([]);
    expect(profiles.map((p) => p.mode)).toEqual(['Panel · Break 1 of 2', 'Panel · Break 2 of 2', 'Simple']);
    expect(profiles.map((p) => p.channels.map((c) => c.role))).toEqual([
      ['dimmerFine', 'dimmer'],
      ['blue', 'off', 'red'],
      ['white'],
    ]);
    expect(profiles[0].fidelity?.channels.map((c) => c.offsets)).toEqual([[2, 1]]);
    expect(profiles[1].fidelity?.channels.map((c) => c.offsets)).toEqual([[1], [3]]);
    profiles.forEach(validatePersonality);
  });
  it('keeps a full 1024-slot pair on separate patch addresses and starts muted', () => {
    const data = file(mode('X'.repeat(128), channel('1', 'Dimmer', '512') + channel('2', 'Dimmer', '512')));
    const profiles = importGdtf(data);
    const fixtures = profiles.map((p, i) =>
      applyPersonality(
        fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: 'port-' + i, dmxUniverse: i + 1, dmxChannel: 1 }),
        p,
      ),
    );
    expect(profiles.map((p) => p.mode.length)).toEqual([128, 128]);
    expect(fixtures.every((f) => !f.enabled)).toBe(true);
    expect(buildPatch(fixtures)).toMatchObject({ valid: true, universes: [1, 2], channels: 1024 });
    fixtures[1].dmxUniverse = 1;
    expect(buildPatch(fixtures).valid).toBe(false);
  });
  it('does not silently choose any break for an embedded MVR profile', () => {
    const data = file(mode('Array', first + second) + plain);
    const read = mvrProfiles(zipSync({ 'Array.gdtf': data }), new Set(['Array']));
    expect(readGdtfModes(data)[0].profile).toBeUndefined();
    expect(() => read('Array', 'Array')).toThrow(/break/i);
    expect(() => read('Array', 'Array · Break 1 of 2')).toThrow(/unknown/i);
    expect(read('Array', 'Simple').mode).toBe('Simple');
  });
  it.each([
    ['missing initial', second],
    ['gap', first + channel('3', 'Dimmer')],
    ['collision', first + second + channel('2', 'Dimmer')],
    ['out of bounds', first + channel('2', 'Dimmer', '513')],
    ['unresolved', first + channel('2', 'Dimmer', '1', '', 'Gone')],
    ['non-integral', first + channel('2.0', 'Dimmer')],
    ['invalid slot', first + channel('2', 'Dimmer', '1e0')],
    ['too many', first + channel('33', 'Dimmer')],
    ['master', first + second + channel('2', 'Pan', '2', 'ModeMaster="Base_Dimmer"')],
    ['reference', first + second + channel('Overwrite', 'Dimmer', '2')],
    ['reversed', first + channel('2', 'Dimmer', '1', 'PhysicalFrom="1" PhysicalTo="0"')],
    ['virtual only', first + channel('2', 'Dimmer', 'None')],
    ['unusable', first + channel('2', 'Pan')],
    ['master link', first + second.replace('<LogicalChannel ', '<LogicalChannel Master="Grand" ')],
    ['reversed virtual', first + second + channel('2', 'Dimmer', 'None', 'PhysicalFrom="1" PhysicalTo="0"')],
  ])('skips the entire %s mode and reports it once', (_, channels) => {
    const skipped: string[] = [];
    const p = importGdtf(file(mode('Pair', channels) + plain), skipped);
    expect(p.map((m) => m.mode)).toEqual(['Simple']);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toContain('Pair');
    expect(() => importGdtf(file(mode('Pair', channels)))).toThrow();
  });
  it('rejects ambiguous relations, geometry instances and synthesized mode name collisions', () => {
    const pair = mode('Pair', first + second);
    expect(() => importGdtf(file(mode('Pair', first + second + channel('1', 'LaserEnable', '2')) + plain)))
      .toThrow(/specialist/i);
    expect(() => importGdtf(file(pair + mode('Pair', first)))).toThrow(/duplicate/i);
    expect(() => importGdtf(file(mode('Fogger', first + second)))).toThrow(/specialist/i);
    expect(() => importGdtf(file(pair, '<Geometry Name="Base"><Laser Name="Special"/></Geometry>'))).toThrow(
      /specialist/i,
    );
    expect(() =>
      importGdtf(file(mode('Pair', first + second, '<Relations><Relation Master="Dimmer"/></Relations>'))),
    ).toThrow(/linked/);
    expect(() =>
      importGdtf(
        file(
          pair,
          '<Geometry Name="Base"><GeometryReference Geometry="Cell"/></Geometry><Geometry Name="Cell"/>',
        ),
      ),
    ).toThrow(/references/);
    expect(() => importGdtf(file(pair + mode('Pair · Break 2 of 2', first)))).toThrow(/duplicate/i);
  });
});
