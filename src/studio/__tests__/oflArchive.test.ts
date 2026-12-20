import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readOflArchive, searchOfl } from '../oflArchive';
import { validatePersonality } from '../personalities';

const registry = { $schema: 'ignored', acme: { name: 'Acme' }, sample: { name: 'Étoile' } };
const dimmer = {
  name: 'Wash 12',
  availableChannels: { Dimmer: { capability: { type: 'Intensity' } } },
  modes: [{ name: 'Basic', channels: ['Dimmer'] }],
};
const bar = {
  name: 'Pixel line',
  manufacturerKey: 'sample',
  fixtureKey: 'LED',
  categories: ['Strip'],
  matrix: { pixelCount: [3, 1, 1] },
  templateChannels: Object.fromEntries(
    ['Red', 'Green', 'Blue'].map((color) => [
      color + ' $pixelKey',
      { capability: { type: 'ColorIntensity', color } },
    ]),
  ),
  modes: [
    {
      name: 'Expanded',
      channels: [
        {
          insert: 'matrixChannels',
          repeatFor: 'eachPixelXYZ',
          channelOrder: 'perPixel',
          templateChannels: ['Red $pixelKey', 'Green $pixelKey', 'Blue $pixelKey'],
        },
      ],
    },
  ],
};
const zip = (items: Record<string, unknown>) =>
  zipSync(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, strToU8(JSON.stringify(v))])));

describe('Open Fixture Library ZIP', () => {
  it('joins registry names across brands, resolves searchable uppercase models and expands matrix modes', () => {
    const archive = readOflArchive(
      zip({
        'manufacturers.json': registry,
        'acme/basic.json': dimmer,
        'sample/LED.json': bar,
      }),
    );
    expect(archive.manufacturers.size).toBe(2);
    expect(searchOfl(archive, 'etoile EXPANDED strip')).toHaveLength(1);
    expect(searchOfl(archive, 'pixel', 'acme')).toHaveLength(0);
    const entry = searchOfl(archive, '', 'sample')[0];
    const mode = entry.read()[0];
    expect(mode).toMatchObject({ name: 'Pixel line', manufacturer: 'Étoile', mode: 'Expanded', cells: 3 });
    expect(mode.channels).toHaveLength(9);
    expect(mode.channels[8]).toMatchObject({ role: 'blue', cell: 3 });
    validatePersonality(mode);
    mode.channels[8].role = 'off';
    expect(entry.read()[0].channels[8].role).toBe('blue');
  });

  it('handles a repository tree, duplicate-looking aliases, and mode counts above 128', () => {
    const archive = readOflArchive(
      zip({
        'ofl/schemas/manufacturers.json': { type: 'object' },
        'ofl/fixtures/manufacturers.json': registry,
        'ofl/fixtures/acme/fixture.json': { ...dimmer, modes: Array(181).fill(dimmer.modes[0]) },
        'ofl/fixtures/acme/redirect.json': { name: 'Old', redirectTo: 'acme/fixture' },
        'ofl/fixtures/acme/wrong.json': { ...dimmer, manufacturerKey: 'sample' },
        'ofl/fixtures/unknown/fixture.json': dimmer,
      }),
    );
    expect(archive.entries).toHaveLength(1);
    expect(archive.entries[0].read()).toHaveLength(181);
    expect(archive.skipped).toHaveLength(3);
  });

  it('does not guess physical order from repeated pixel keys, while named groups stay usable', () => {
    const insert = bar.modes[0].channels[0];
    const grouped = {
      ...bar,
      matrix: { pixelKeys: [[['1', '1']]], pixelGroups: { Inner: ['1'], Outer: ['1'] } },
      modes: [...bar.modes, { name: 'Rings', channels: [{ ...insert, repeatFor: ['Inner', 'Outer'] }] }],
    };
    const archive = readOflArchive(zip({ 'manufacturers.json': registry, 'sample/LED.json': grouped }));
    expect(archive.entries[0].read()).toMatchObject([{ mode: 'Rings', cells: 2 }]);
  });

  it('rejects detached registries, traversal and oversized individual files', () => {
    expect(() => readOflArchive(zip({ 'acme/basic.json': dimmer }))).toThrow(/manufacturers/);
    expect(() => readOflArchive(zip({ '../acme/basic.json': dimmer }))).toThrow(/path/);
    expect(() =>
      readOflArchive(zipSync({ 'acme/basic.json': new Uint8Array(8 * 1024 * 1024 + 1) }, { level: 0 })),
    ).toThrow(/8 MiB/);
  });
  it.each([0.5, 0.6, 1.8, 3.6])('keeps a %s° lens at each resolution and explains exclusions', (narrow) => {
    const lamp = {
      ...dimmer,
      availableChannels: {
        ...dimmer.availableChannels,
        Lens: {
          capability: { type: 'Zoom', angleStart: narrow + 'deg', angleEnd: '53deg' },
          fineChannelAliases: ['Lens fine'],
        },
        Hue: { capability: { type: 'Intensity' } },
        Saturation: { capability: { type: 'Intensity' } },
      },
      modes: [
        { name: 'Basic', channels: ['Dimmer', 'Lens'] },
        { name: 'Smooth', channels: ['Lens fine', 'Dimmer', 'Lens'] },
        { name: 'Bad pair', channels: ['Dimmer', 'Lens fine'] },
        { name: 'HSI', channels: ['Hue', 'Saturation', 'Dimmer'] },
      ],
    };
    const entry = readOflArchive(zip({ 'manufacturers.json': registry, 'acme/lamp.json': lamp })).entries[0];
    const skipped: string[] = [];
    const modes = entry.read(skipped);
    expect(modes).toHaveLength(2);
    for (const mode of modes) validatePersonality(mode);
    expect(modes[0].channels[1].range).toEqual([0, 255, narrow, 53]);
    expect(modes[1].channels[2].range).toEqual([0, 65535, narrow, 53]);
    expect(skipped).toEqual([
      expect.stringContaining('Bad pair · Zoom'),
      expect.stringContaining('HSI · Hue'),
    ]);
  });
});
