import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { importGdtf, importOfl, readGdtfModes } from '../fixtureImport';
import { readOflArchive } from '../oflArchive';

const source = {
  name: 'Wash',
  categories: ['Color Changer'],
  availableChannels: { Master: { capability: { type: 'Intensity' } } },
  modes: [{ name: 'Normal', channels: ['Master'] }],
};
const readers = (data: unknown) => {
  const json = JSON.stringify(data);
  const archive = readOflArchive(
    zipSync({
      'manufacturers.json': strToU8(JSON.stringify({ example: { name: 'Example' } })),
      'example/test.json': strToU8(json),
    }),
  );
  return [() => importOfl(json), archive.entries[0].read];
};
const file = (modes: string) =>
  zipSync({
    'description.xml': strToU8(
      `<GDTF DataVersion="1.2"><FixtureType Name="Wash" Manufacturer="Example"><DMXModes>${modes}</DMXModes></FixtureType></GDTF>`,
    ),
  });
const optical = (id: string, role: string, properties: string, more = '') =>
  `<DMXMode Name="${id}"><DMXChannels><DMXChannel Offset="1"><LogicalChannel Attribute="${role}">
   <ChannelFunction Attribute="${role}" ${properties}/>${more}
   </LogicalChannel></DMXChannel></DMXChannels></DMXMode>`;

describe('OFL channel and fixture exclusions apply to ZIP and JSON alike', () => {
  it.each(['Laser', 'Pyro', 'Smoke', 'Hazer', 'Fan', 'Flame', 'Fog', 'Special Effects'])(
    'excludes %s even on a fixture with color emitters',
    (category) => {
      for (const read of readers({ ...source, categories: ['Color Changer', category] }))
        expect(read).toThrow(/specialist/i);
    },
  );
  it('rejects effect-only entries, switched channels, mixed intensity, virtual and reversed ranges', () => {
    for (const read of readers({ ...source, categories: ['Effect'] })) expect(read).toThrow(/specialist/i);
    for (const ch of [
      { capability: { type: 'Intensity', brightnessStart: 'bright', brightnessEnd: 'off' } },
      { capability: { type: 'ColorIntensity', color: 'Red', brightnessStart: '100%', brightnessEnd: '0%' } },
      { capability: { type: 'Intensity', brightness: 'bright' } },
      { capability: { type: 'Intensity', brightnessStart: 'dark', brightnessEnd: 'bright' } },
      { capability: { type: 'Intensity', dmxRange: [64, 255] } },
      { capabilities: [{ type: 'Intensity' }, { type: 'ShutterStrobe' }] },
      { capability: { type: 'Intensity', switchChannels: { Red: 'Strobe' } } },
      { name: 'Virtual dimmer', capability: { type: 'Intensity' } },
      { capability: { type: 'Pan', angleStart: '430deg', angleEnd: '0deg' } },
      { capability: { type: 'Tilt', angleStart: '100%', angleEnd: '0%' } },
      { capability: { type: 'Zoom', angleStart: 'wide', angleEnd: 'narrow' } },
      { capability: { type: 'Zoom', angleStart: '48deg', angleEnd: '8deg' } },
    ]) {
      const data = {
        ...source,
        availableChannels: { ...source.availableChannels, Extra: ch },
        modes: [{ name: 'Rejected', channels: ['Master', 'Extra'] }],
      };
      for (const read of readers(data)) expect(read).toThrow(/no supported/i);
    }
  });
  it('guards resolved template cells and fine aliases but preserves independent ordinary modes', () => {
    const mode = {
      ...source,
      matrix: { pixelCount: [2, 1, 1] },
      templateChannels: {
        'Dim $pixelKey': {
          fineChannelAliases: ['Dim $pixelKey fine'],
          capability: { type: 'Intensity', brightnessStart: 'bright', brightnessEnd: 'off' },
        },
      },
      modes: [
        ...source.modes,
        { name: 'Explicit', channels: ['Master', 'Dim 1'] },
        { name: 'Alias', channels: ['Master', 'Dim 1 fine'] },
        {
          name: 'Template',
          channels: [
            'Master',
            {
              insert: 'matrixChannels',
              repeatFor: 'eachPixelXYZ',
              channelOrder: 'perPixel',
              templateChannels: ['Dim $pixelKey'],
            },
          ],
        },
      ],
    };
    for (const read of readers(mode)) expect(read().map((p) => p.mode)).toEqual(['Normal']);
  });
});

describe('GDTF physical output boundaries', () => {
  it.each(['Dimmer', 'ColorRGB_Red', 'ColorAdd_G', 'ColorAdd_W', 'ColorAdd_A'])(
    'rejects inverted, nonzero minimum, non-finite and partial ranges for %s',
    (role) => {
      for (const pair of [
        'PhysicalFrom="1" PhysicalTo="0"',
        'PhysicalFrom="0.1" PhysicalTo="1"',
        'PhysicalFrom="0" PhysicalTo="-1"',
        'PhysicalFrom="NaN"',
        'DMXFrom="1/1"',
      ])
        expect(() => importGdtf(file(optical('Bad', role, pair)))).toThrow(/start dark/i);
    },
  );
  it('reports the incompatible mode and retains an independent full range mode', () => {
    const bytes = file(
      optical('Ambiguous', 'Dimmer', '', '<ChannelFunction Attribute="Dimmer" DMXFrom="10/1"/>') +
        optical('Reversed', 'Tilt', 'PhysicalFrom="90" PhysicalTo="-90"') +
        optical('Usable', 'Dimmer', 'PhysicalFrom="0" PhysicalTo="100" DMXFrom="0/1"'),
    );
    const modes = readGdtfModes(bytes);
    expect(modes[0].error).toMatch(/start dark/i);
    expect(modes[1].error).toMatch(/reversed/i);
    expect(modes[2].profile?.channels[0].role).toBe('dimmer');
    expect(importGdtf(bytes).map((m) => m.mode)).toEqual(['Usable']);
  });
});
