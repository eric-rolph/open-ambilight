import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  applyPersonality,
  validatePersonality,
  importGdtf,
  importOfl,
  type ChannelRole,
  type Personality,
} from '../personalities';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { type Fixture, validateRig } from '../model';
import { exportCsv, importCsv, exportMvr, importMvr } from '../exchange';

const fixture: Fixture = {
  id: 'mover',
  name: 'Upstage',
  profile: 'head',
  kind: 'moving_head',
  ledCount: 1,
  group: 'truss',
  outputTarget: 'primary',
  x: 0.4,
  y: 0.5,
  depth: 0.8,
  width: 0.04,
  height: 0.1,
  pan: 0,
  tilt: 0,
  rotation: 0,
  watts: 122,
  circuit: 'Blue',
  focus: 'Vocal',
  cable: 32,
  enabled: true,
  dmxUniverse: 1,
  dmxChannel: 1,
  zoom: 31,
  focusDistance: 0.75,
  gobo: 'prism',
};
const custom = (...roles: ChannelRole[]): Personality => ({
  manufacturer: 'Acme',
  name: 'Stage',
  mode: 'Advanced',
  cells: 1,
  panRange: 540,
  tiltRange: 270,
  channels: roles.map((role) => ({ name: role, role })),
});
const gdtf = (modes: string, geometry = '') =>
  zipSync({
    'description.xml': strToU8(
      `<GDTF DataVersion="1.2"><FixtureType Manufacturer="Acme" Name="Star">${geometry}<DMXModes>${modes}</DMXModes></FixtureType></GDTF>`,
    ),
  });
const mode = (channels: string) =>
  `<DMXMode Name="Pro" Geometry="Root"><DMXChannels>${channels}</DMXChannels></DMXMode>`;
const channel = (attribute: string, offset: string, extra = '', props = 'Geometry="Root"') =>
  `<DMXChannel Offset="${offset}" ${props}><LogicalChannel Attribute="${attribute}"><ChannelFunction Attribute="${attribute}" ${extra}/></LogicalChannel></DMXChannel>`;

function oflBar(cells = 2) {
  const keys = ['Red', 'Green', 'Blue'].map((k) => k + ' $pixelKey');
  return {
    name: 'Twin',
    manufacturer: { name: 'Acme' },
    availableChannels: {
      Dim: { capability: { type: 'Intensity' } },
      Effects: { capabilities: [{ type: 'NoFunction' }, { type: 'ShutterStrobe' }], defaultValue: 120 },
      Pan: {
        fineChannelAliases: ['Pan fine'],
        capability: { type: 'Pan', angleStart: '-180deg', angleEnd: '180deg' },
      },
    },
    matrix: { pixelCount: [cells, 1, 1] },
    templateChannels: Object.fromEntries(
      keys.map((key) => [key, { capability: { type: 'ColorIntensity', color: key.split(' ')[0] } }]),
    ),
    modes: [
      {
        name: 'Basic',
        channels: [
          'Dim',
          {
            insert: 'matrixChannels',
            repeatFor: 'eachPixelXYZ',
            channelOrder: 'perPixel',
            templateChannels: keys,
          },
        ],
      },
      {
        name: 'Split',
        channels: [
          'Pan',
          'Effects',
          'Pan fine',
          null,
          {
            insert: 'matrixChannels',
            repeatFor: 'eachPixelXYZ',
            channelOrder: 'perChannel',
            templateChannels: keys,
          },
        ],
      },
      { name: 'Resolved', channels: ['Red 1', 'Green 1', 'Blue 1', 'Red 2', 'Green 2', 'Blue 2'] },
    ],
  };
}

describe('manufacturer mode drafts', () => {
  it('maps additive 16-bit profiles, virtual dimmers and RGB glow aliases', () => {
    const rgb =
      channel('Dimmer', 'None') +
      channel('ColorAdd_R', '1,2') +
      channel('ColorAdd_G', '3,4') +
      channel('ColorAdd_B', '5,6');
    const glow = ['Red', 'Green', 'Blue'].map((c, i) => channel('ColorRGB_' + c, String(i + 1))).join('');
    const [a] = importGdtf(gdtf(mode(rgb)));
    const [b] = importGdtf(gdtf(mode(glow)));
    expect(a.channels.map((c) => c.role)).toEqual([
      'red',
      'redFine',
      'green',
      'greenFine',
      'blue',
      'blueFine',
    ]);
    expect(b.channels.map((c) => c.role)).toEqual(['red', 'green', 'blue']);
    validatePersonality(a);
    validatePersonality(b);
  });
  it('attaches fine bytes to the right cell even before their GDTF parent', () => {
    const [p] = importGdtf(
      gdtf(mode(channel('ColorAdd_R', '2') + channel('ColorAdd_R', '4,1') + channel('Dimmer', '3,5'))),
    );
    expect(p.channels.map((c) => [c.role, c.cell])).toEqual([
      ['redFine', 2],
      ['red', 1],
      ['dimmer', undefined],
      ['red', 2],
      ['dimmerFine', undefined],
    ]);
    validatePersonality(p);
  });
  it('pairs shuffled OFL aliases and leaves missing or ambiguous owners off', () => {
    const red = { capability: { type: 'ColorIntensity', color: 'Red' } };
    const profiles = importOfl(
      JSON.stringify({
        name: 'Pixel',
        availableChannels: { R: { ...red, fineChannelAliases: ['R fine'] }, other: red },
        modes: [
          { name: 'Reordered', channels: ['R fine', 'other', 'R'] },
          { name: 'No owner', channels: ['R fine', 'other'] },
          { name: 'Unclear owner', channels: ['R', 'R fine', 'R'] },
        ],
      }),
    );
    expect(profiles[0].channels[0]).toMatchObject({ role: 'redFine', cell: 2 });
    expect(profiles[1].channels[0].role).toBe('off');
    expect(profiles[2].channels[1].role).toBe('off');
    profiles.forEach((p) => validatePersonality(p));
  });
  it('resolves fine aliases in both explicit and expanded OFL matrices', () => {
    const bar = oflBar();
    Object.assign(bar.templateChannels['Red $pixelKey'], { fineChannelAliases: ['Red fine $pixelKey'] });
    const unpacked = { name: 'Loose', channels: ['Red 1', 'Red 2', 'Red fine 2', 'Red fine 1'] };
    const perPixel = {
      name: 'Insert',
      channels: [
        {
          insert: 'matrixChannels',
          repeatFor: 'eachPixelXYZ',
          channelOrder: 'perPixel',
          templateChannels: ['Red $pixelKey', 'Red fine $pixelKey'],
        },
      ],
    };
    const [a, b] = importOfl(JSON.stringify({ ...bar, modes: [unpacked, perPixel] }));
    expect(a.channels.map((c) => [c.role, c.cell])).toEqual([
      ['red', 1],
      ['red', 2],
      ['redFine', 2],
      ['redFine', 1],
    ]);
    expect(b.channels.map((c) => [c.role, c.cell])).toEqual([
      ['red', 1],
      ['redFine', 1],
      ['red', 2],
      ['redFine', 2],
    ]);
    validatePersonality(a);
    validatePersonality(b);
  });
  it('reads GDTF logical channels, sparse offsets, fine aliases and full travel without enabling control channels', () => {
    const modes =
      mode(
        channel('Pan', '4,1', 'PhysicalFrom="-270" PhysicalTo="270"') +
          channel('Tilt', '2,5', 'PhysicalFrom="-120" PhysicalTo="120"') +
          channel('Dimmer', '3') +
          channel('Dimmer', 'None') +
          channel('Shutter1', '7', 'Default="255/1"') +
          channel('Gobo1', '8') +
          channel('Color1', '9') +
          channel('Focus1', '10') +
          channel('Zoom', '11') +
          channel('Reset', '12', 'Default="240/1"') +
          channel('ColorSub_C', '13') +
          channel('ColorSub_M', '14') +
          channel('ColorSub_Y', '15'),
      ) + mode(channel('Pan', '1', '', 'DMXBreak="2"'));
    const drafts = importGdtf(gdtf(modes));
    expect(drafts).toHaveLength(1);
    const p = drafts[0];
    expect(p).toMatchObject({
      manufacturer: 'Acme',
      name: 'Star',
      mode: 'Pro',
      cells: 1,
      panRange: 540,
      tiltRange: 240,
    });
    expect(p.channels.map((c) => c.role)).toEqual([
      'panFine',
      'tilt',
      'dimmer',
      'pan',
      'tiltFine',
      'off',
      'off',
      'gobo',
      'wheel',
      'focus',
      'zoom',
      'off',
      'cyan',
      'magenta',
      'yellow',
    ]);
    expect(p.channels.every((c) => c.value === undefined)).toBe(true);
    expect(() => validatePersonality(p)).not.toThrow();
  });
  it('expands repeated GDTF beam references and accounts for single-break gaps', () => {
    const geometries =
      '<Geometries><Geometry Name="Root">' +
      '<GeometryReference Name="Right" Geometry="Cell"><Break DMXOffset="1.006" DMXBreak="1"/></GeometryReference>' +
      '<GeometryReference Name="Left" Geometry="Cell"><Break DMXOffset="2" DMXBreak="1"/></GeometryReference>' +
      '</Geometry><Geometry Name="Cell"><Beam Name="Pixel"/></Geometry></Geometries>';
    const rgb = ['R', 'G', 'B', 'W']
      .map((color, i) =>
        channel('ColorAdd_' + color, '' + (i + 1), '', 'Geometry="Pixel" DMXBreak="Overwrite"'),
      )
      .join('');
    const [p] = importGdtf(gdtf(mode(channel('Dimmer', '1') + rgb), geometries));
    expect(p.cells).toBe(2);
    expect(p.channels.map((c) => c.cell)).toEqual([undefined, 1, 1, 1, 1, 2, 2, 2, 2]);
    const f = applyPersonality(fixture, p);
    expect(f).toMatchObject({
      id: fixture.id,
      group: fixture.group,
      enabled: false,
      ledCount: 2,
      profile: 'rgbw',
      kind: 'strip',
    });
    const patch = buildPatch([f]);
    expect(patch.channels).toBe(9);
    expect(patch.requiresReview).toBe(true);
    expect(patch.rows[0].endChannel).toBe(9);
  });
  it('rejects unsafe descriptions, bad offsets and unresolved references', () => {
    for (const data of [
      zipSync({ 'notes.xml': strToU8('x') }),
      zipSync({ 'description.xml': strToU8('<!DOCTYPE xml><GDTF/>') }),
      gdtf(mode(channel('Dimmer', '513'))),
      gdtf(mode(channel('Pan', '1') + channel('Tilt', '1'))),
      gdtf(mode(channel('Pan', '1', '', 'DMXBreak="Overwrite" Geometry="P"'))),
    ])
      expect(() => importGdtf(data)).toThrow();
  });
  it('reads OFL insert orders, alias resolution, inactive switching channels and explicitly resolved names', () => {
    const [basic, split, resolved] = importOfl(JSON.stringify(oflBar()));
    expect(basic.channels.map((c) => c.role)).toEqual([
      'dimmer',
      'red',
      'green',
      'blue',
      'red',
      'green',
      'blue',
    ]);
    expect(split.panRange).toBe(360);
    expect(split.channels.map((c) => c.role)).toEqual([
      'pan',
      'off',
      'panFine',
      'off',
      'red',
      'red',
      'green',
      'green',
      'blue',
      'blue',
    ]);
    expect(split.channels.slice(4).map((c) => c.cell)).toEqual([1, 2, 1, 2, 1, 2]);
    expect(resolved.channels).toEqual(basic.channels.slice(1));
    for (const p of [basic, split, resolved]) validatePersonality(p);
    expect(() => importOfl('{}')).toThrow();
    expect(() => importOfl(JSON.stringify({ ...oflBar(171), modes: oflBar().modes.slice(0, 1) }))).toThrow(
      /512/,
    );
  });
});

describe('custom fixture patch', () => {
  it('validates channel semantics, coarse/fine pairing, cell bounds and verified values', () => {
    const p = custom('dimmer', 'pan', 'panFine', 'wheel');
    for (const bad of [
      { ...p, panRange: 0 },
      { ...p, cells: 2 },
      { ...p, mode: '' },
      custom('panFine', 'red'),
      custom('cyan', 'blue'),
      custom('off', 'wheel'),
      custom('dimmer', 'dimmer'),
      custom('dimmer', 'fixed'),
      { ...p, channels: [...p.channels, { name: 'manual', role: 'fixed', value: 256 }] },
      { ...p, channels: [...p.channels, { name: 'hidden', role: 'off', value: 23 }] },
      { ...p, channels: [...p.channels, { name: 'pixel', role: 'white', cell: 2 }] },
      { ...p, channels: Array(513).fill({ name: 'D', role: 'dimmer' }) },
    ])
      expect(() => validatePersonality(bad as Personality)).toThrow();
    const f = applyPersonality(fixture, p);
    expect(() => validateRig([{ ...f, profile: 'rgb' }])).toThrow();
    expect(buildPatch([{ ...f, ledCount: 2 }]).valid).toBe(false);
  });
  it('fits 410 sixteen-cell battens without splitting their 49-byte modes or multiplying by pixel count', () => {
    const [p] = importOfl(JSON.stringify(oflBar(16)));
    const fixtures = Array.from({ length: 410 }, (_, i) =>
      applyPersonality({ ...fixture, id: '' + i }, p, true),
    );
    const patch = buildPatch(autoPatch(fixtures));
    expect(patch.valid).toBe(true);
    expect(patch.channels).toBe(410 * 49);
    expect(patch.pixels).toBe(410 * 16);
    expect(patch.rows[9].endChannel).toBe(490);
    expect(patch.rows[10].fixture).toMatchObject({ dmxUniverse: 2, dmxChannel: 1 });
    expect(patch.rows[409]).toMatchObject({ endUniverse: 41, endChannel: 490 });
    expect(buildPatch([{ ...fixtures[0], dmxChannel: 465 }]).valid).toBe(false);
    expect(buildPatch([fixtures[0], { ...fixtures[1], dmxChannel: 49 }]).valid).toBe(false);
  });
  it('maps cell color order and dimmer compensation exactly once with master and local dimmers', () => {
    const [p] = importOfl(JSON.stringify(oflBar()));
    p.channels.push({ name: 'A', role: 'dimmer', cell: 1 }, { name: 'B', role: 'dimmer', cell: 2 });
    const f = applyPersonality(fixture, p, true);
    const patch = buildPatch([f]);
    const colors = new Map([[f.id, Uint8Array.of(100, 200, 0, 30, 0, 100)]]);
    expect([...encodeDmx(patch, colors).slice(10, 19)]).toEqual([200, 128, 255, 0, 77, 0, 255, 255, 128]);
    expect([...encodeDmx(patch, colors, true).slice(10, 19)]).toEqual(Array(9).fill(0));
  });
  it('holds arbitrary mechanical offsets and old 8-slot heads in mixed OAD2 frames', () => {
    const p = custom(
      'dimmer',
      'tiltFine',
      'red',
      'pan',
      'tilt',
      'green',
      'panFine',
      'blue',
      'zoom',
      'focus',
      'wheel',
      'gobo',
      'fixed',
      'off',
    );
    p.channels[10].value = 44;
    p.channels[11].value = 27;
    p.channels[12].value = 21;
    const f = applyPersonality({ ...fixture, dmxChannel: 499, dmxUniverse: 9 }, p, true);
    const patch = buildPatch([f, { ...fixture, id: 'old' }]);
    const colors = new Map([[f.id, Uint8Array.of(100, 200, 0)]]);
    const aims = new Map([[f.id, { pan: 0, tilt: 135, zoom: 31, focusDistance: 0.75 }]]);
    const frame = encodeDmx(patch, colors, false, aims);
    expect([...frame.slice(0, 8)]).toEqual([79, 65, 68, 50, 0, 2, 0, 0]);
    expect([...frame.slice(1022, 1036)]).toEqual([
      200, 255, 128, 128, 255, 255, 0, 0, 128, 191, 44, 27, 21, 0,
    ]);
    expect(frame[1036]).toBe(15);
    const held = Array.from({ length: 512 }, (_, n) => n).filter(
      (n) => frame[1100 + (n >> 3)] & (1 << (n & 7)),
    );
    expect(held).toEqual([499, 501, 502, 504, 506, 507, 508, 509]);
    const dark = encodeDmx(patch, colors, true, aims);
    expect([...dark.slice(1022, 1036)]).toEqual([0, 255, 0, 128, 255, 0, 0, 0, 128, 191, 44, 27, 0, 0]);
    f.personality!.channels[10].value = 11;
    expect(encodeDmx(patch, colors, false, aims)[1032]).toBe(44);
    expect(buildPatch([f]).layoutKey).not.toEqual(patch.layoutKey);
  });
  it('converts normalized RGB to CMY with independent intensity and preserves custom paperwork round trips', () => {
    const p = custom('dimmer', 'cyan', 'magenta', 'yellow');
    p.name = '=Untrusted, "Wash"';
    const f = applyPersonality(fixture, p, true);
    const colors = new Map([[f.id, Uint8Array.of(128, 32, 0)]]);
    expect([...encodeDmx(buildPatch([f]), colors).slice(10, 14)]).toEqual([128, 0, 191, 255]);
    const sheet = exportCsv([f]);
    expect(importCsv(sheet)).toEqual([f]);
    expect(() => importCsv(sheet.replace('Channel map (JSON)', 'Missing'))).toThrow();
    const venue = { width: 20, height: 10, depth: 5, backdrop: 'rock' as const };
    expect(importMvr(exportMvr([f], venue), venue)).toMatchObject({ fixtures: [f], venue });
  });
  it('reads legacy CSV sheets without optics or profile columns', () => {
    const sheet = exportCsv([{ ...fixture, zoom: undefined, gobo: undefined, focusDistance: undefined }]);
    const old = sheet
      .split('\r\n')
      .map((row) => row.split(',').slice(0, -4).join(','))
      .join('\r\n');
    expect(importCsv(old)[0]).toMatchObject({ id: fixture.id, profile: 'head' });
  });
});
