import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportCsv, exportMvr, importCsv, importMvr } from '../exchange';
import { type Fixture } from '../model';

const venue = { width: 20, depth: 10, height: 8 };
const fixture: Fixture = {
  id: 'par-1',
  name: 'Downstage',
  profile: 'rgbw',
  kind: 'strip',
  group: 'wings',
  ledCount: 600,
  width: 0.25,
  height: 0.02,
  x: 0.25,
  y: 0.5,
  depth: 0.75,
  rotation: -90,
  pan: 0,
  tilt: 0,
  enabled: true,
  outputTarget: 'primary',
  dmxUniverse: 2,
  dmxChannel: 19,
  watts: 125,
  cable: 7.5,
  circuit: 'D4',
  focus: 'Apron',
};
const tricky: Fixture = {
  ...fixture,
  id: 'd950b95f-4a02-45b5-bca0-afe0fdf02365',
  kind: 'moving_head',
  profile: 'head',
  name: '  =X(1,"L") & <歌> 🎸',
  ledCount: 1,
  dmxUniverse: 9,
  dmxChannel: 1,
  circuit: '@Rack A',
  focus: "'=Note, café",
  enabled: false,
  pan: -123.4,
  tilt: 45,
  rotation: 0,
};

describe('CSV paperwork', () => {
  it('round-trips quotes, comma, Unicode and literal formula-like values without escaping numbers', () => {
    const text = exportCsv([fixture, tricky]);
    expect(text).toContain('"\u0027  =X(1,""L"") & <歌> 🎸"');
    expect(text).toContain('"\u0027@Rack A"');
    expect(text).toContain(',-123.4,45,false,');
    expect(importCsv(text)).toEqual([fixture, tricky]);
  });
  it('accepts rearranged columns, spreadsheet booleans and semicolon-delimited edits', () => {
    const text = exportCsv([fixture])
      .slice(1)
      .trim()
      .split('\r\n')
      .map((row) => row.split(',').reverse().join(';'))
      .join('\n');
    const updated = text.replace(';true;', ';FALSE;').replace(';125;', ';180;').replace('Apron', 'Singer');
    expect(importCsv(updated)).toEqual([{ ...fixture, enabled: false, watts: 180, focus: 'Singer' }]);
  });
  it('rejects malformed sheets, invalid profiles, duplicate fixture IDs and out-of-range addresses', () => {
    const text = exportCsv([fixture]);
    const body = text.split('\r\n')[1];
    for (const invalid of [
      text.replace('Universe', 'Missing'),
      text.replace('Watts', 'Cable (m)'),
      text.replace('rgbw', '9ch'),
      text.replace('125,', 'NaN,'),
      text.replace('125,', ','),
      text.replace('19,', '513,'),
      text.replace('true', 'sometimes'),
      text.replace('600', '250001'),
      text.replace('"Downstage"', '"Downstage'),
      text + body,
      text + 'one,two,three',
      text.replace('"D4"', '"D4"x'),
    ])
      expect(() => importCsv(invalid)).toThrow();
  });
});

const file = 'GeneralSceneDescription.xml';
const pack = (xml: string) => zipSync({ [file]: strToU8(xml), 'other.gdtf': strToU8('ignored') });
const unpack = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)[file]);
const scene = (body: string, layerMatrix = '') =>
  '<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer>' +
  layerMatrix +
  '<ChildList>' +
  body +
  '</ChildList></Layer></Layers></Scene></GeneralSceneDescription>';

describe('MVR 1.6 fixture exchange', () => {
  it('exports positions in mm, absolute addresses and stable UUIDs in industry-standard XML fields', () => {
    const xml = unpack(exportMvr([fixture, tricky], venue));
    expect(xml).toContain('{-5000,2500,4000}</Matrix>');
    expect(xml).toContain('<Address break="0">531</Address>');
    expect(xml).toContain('<Address break="0">4097</Address>');
    expect(xml).toContain('<Fixture uuid="' + tricky.id + '"');
    expect(xml).toContain('&amp; &lt;歌&gt; 🎸');
    const uuid = /<Fixture uuid="([^"]+)"/.exec(xml)![1];
    expect(unpack(exportMvr([tricky, fixture], venue))).toContain('<Fixture uuid="' + uuid + '" name="Downstage"');
  });
  it('round-trips Studio settings even with fractional venue edges', () => {
    const fixtures = [fixture, tricky, { ...fixture, x: 1, y: 0, depth: 0, id: 'edge', rotation: 180 }];
    const room = { width: 21.5, height: 9.1, depth: 12.4 };
    const bytes = exportMvr(fixtures, room);
    expect(importMvr(bytes, venue)).toEqual({ fixtures, venue: room, warnings: [] });
  });
  it('honors external edits to standard XML over Studio data', () => {
    const xml = unpack(exportMvr([fixture], venue))
      .replace('>531<', '>7.127<')
      .replace('name="Downstage"', 'name="Rehang"')
      .replace('{-5000,2500,4000}', '{0,0,6000}');
    expect(importMvr(pack(xml), venue).fixtures).toEqual([
      {
        ...fixture,
        name: 'Rehang',
        dmxUniverse: 7,
        dmxChannel: 127,
        x: 0.5,
        y: 0.25,
        depth: 0.5,
      },
    ]);
  });
  it('never assumes Studio channel order after another editor assigns a GDTF profile', () => {
    const xml = unpack(exportMvr([fixture], venue)).replace(
      '<Function>',
      '<GDTFSpec>Other.gdtf</GDTFSpec><Function>',
    );
    const result = importMvr(pack(xml), venue);
    expect(result.fixtures[0].enabled).toBe(false);
    expect(result.warnings.join(' ')).toContain('profiles');
  });
  it('composes parent rotations, layer lifts and fixture translations, resolving focus and DMX break 0', () => {
    const xml = scene(
      '<GroupObject><Matrix>{0,1,0}{-1,0,0}{0,0,1}{1000,0,2000}</Matrix><ChildList>' +
        '<Fixture name="Side"><Matrix>{1,0,0}{0,1,0}{0,0,1}{2500,1000,0}</Matrix>' +
        '<GDTFSpec>Demo@Moving Head.gdtf</GDTFSpec><Focus>f1</Focus>' +
        '<Addresses><Address break="1">2.2</Address><Address break="0">3.12</Address></Addresses></Fixture>' +
        '</ChildList></GroupObject><FocusPoint uuid="f1" name="Podium"/>',
      '<Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,1000}</Matrix>',
    );
    const { fixtures, warnings } = importMvr(pack(xml), venue);
    expect(fixtures[0]).toMatchObject({
      profile: 'head',
      enabled: false,
      focus: 'Podium',
      x: 0.5,
      depth: 0.75,
      y: 0.625,
      dmxUniverse: 3,
      dmxChannel: 12,
    });
    expect(warnings.join(' ')).toContain('multiple breaks');
    expect(warnings.join(' ')).toContain('disabled');
  });
  it('fits a foreign rig without collapsing coordinates or silently using unassigned DMX addresses', () => {
    const xml = scene(
      '<Fixture><Matrix>{1,0,0}{0,1,0}{0,0,1}{20000,-10000,-500}</Matrix></Fixture>' +
        '<Fixture><Matrix>{1,0,0}{0,1,0}{0,0,1}{10000,0,9500}</Matrix><Addresses><Address>512</Address></Addresses></Fixture>',
    );
    const result = importMvr(pack(xml), venue);
    expect(result.venue).toEqual({ width: 40, depth: 20, height: 10 });
    expect(result.fixtures[0]).toMatchObject({ x: 1, y: 1, depth: 0, enabled: false });
    expect(result.fixtures[1]).toMatchObject({ x: 0.75, y: 0, depth: 0.5, dmxUniverse: 1, dmxChannel: 512 });
    expect(result.warnings.join(' ')).toContain('Unaddressed');
  });
  it('rejects invalid addresses, invalid transforms, duplicate UUIDs, DTDs, malformed XML and a missing scene', () => {
    const invalid = [
      pack(scene('<Fixture><Addresses><Address>1.513</Address></Addresses></Fixture>')),
      pack(scene('<Fixture><Matrix>{1,0,0}{0,1,0}{0,0,1}{NaN,0,0}</Matrix></Fixture>')),
      pack(scene('<Fixture uuid="abc"/><Fixture uuid="ABC"/>')),
      pack('<!DOCTYPE GeneralSceneDescription>' + scene('<Fixture/>')),
      pack(scene('<Fixture>')),
      pack(scene('<Truss/>')),
      zipSync({ 'readme.txt': new Uint8Array() }),
    ];
    for (const bytes of invalid) expect(() => importMvr(bytes, venue)).toThrow();
  });
});
