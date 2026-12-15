import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { fixture } from '../presets';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot } from '../portablePlot';
import { readMvrDocument, stableUuid, rollBasis } from '../mvr';
import { matchesCadRig } from '../mvrCad';
import { reviseMvr } from '../mvrRevision';

const scene = 'GeneralSceneDescription.xml';
const venue = { width: 20, depth: 10, height: 8, mvrFloorMm: -250 };
const fixtures = [
  fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: 'local key', name: 'Key' }),
  fixture('spot', 'truss', 0.6, 0.5, 0.5, { id: 'local fill', name: 'Fill', dmxChannel: 4 }),
];

// Simulate the changes a CAD package made to a successfully reopened portable
// plot. Keep the GDTF bytes. Remove Studio metadata, rename files and change labels.
function returned(data: Uint8Array, adjust: (xml: string) => string = (s) => s) {
  const files = unzipSync(data);
  let xml = strFromU8(files[scene])
    .replace(
      /<UserData>[\s\S]*?<\/UserData>/,
      '<UserData><Data provider="CAD" ver="4">Retain</Data></UserData>',
    )
    .replace(/<FixtureIDNumeric>\d+<\/FixtureIDNumeric>/g, '')
    .replace('<FixtureID>1</FixtureID>', '<FixtureID>FOH-01</FixtureID>')
    .replace('<UnitNumber>1</UnitNumber>', '<UnitNumber>91</UnitNumber>')
    .replaceAll(/uuid="[0-9a-f-]+"/g, (s) => 'uuid="' + s.slice(6).toUpperCase());
  for (const [i, name] of Object.keys(files)
    .filter((n) => n.endsWith('.gdtf'))
    .entries()) {
    const alias = 'Library@Type ' + i + '.gdtf';
    files[alias] = files[name];
    delete files[name];
    xml = xml.replaceAll(name, alias);
  }
  files['CAD Notes.txt'] = strToU8('Retain this file');
  files[scene] = strToU8(adjust(xml));
  return zipSync(files);
}
const original = exportPortablePlot(fixtures, venue);
const plot = returned(original);
describe('Studio revisions to returned portable CAD plots', () => {
  it('retains CAD identities, labels and resources when editing one local fixture in the 400-fixture show', () => {
    const show = productionNightfall(false, 'redrocks');
    const bytes = returned(exportPortablePlot(show.fixtures, show.venue, show.set));
    const source = readMvrDocument(bytes, show.venue);
    expect(matchesCadRig(bytes, source, show)).toBe(true);
    const f = show.fixtures[0];
    const basis = [1, 0, 0, 0, 0, 1, 0, -1, 0];
    const before = source.objects[0].world;
    const updated = {
      ...f,
      name: 'Front LX & Focus',
      dmxUniverse: 145,
      dmxChannel: 41,
      rotation: 21.25,
      x: f.x + 0.5 / show.venue.width,
      depth: f.depth - 1.5 / show.venue.depth,
      y: f.y + 0.5 / show.venue.height,
      mvr: { sourceId: f.id, basis, fixtureId: 'Local label', fixtureIdNumeric: 23, unitNumber: 20 },
    };
    const desired = [updated, ...show.fixtures.slice(1)].toReversed();
    const result = reviseMvr(bytes, desired, show.venue);
    expect(result.changes).toEqual([
      {
        number: 'FOH-01',
        name: f.name,
        rename: updated.name,
        position: expect.stringContaining('3D mount orientation'),
        patch: '1.1 → 145.41',
      },
    ]);
    const goal = [...rollBasis(21.25, basis), before[9] + 500, before[10] - 1500, before[11] - 500];
    const uuid = stableUuid(f.id).toUpperCase();
    expect(result.report.edits).toEqual([
      {
        uuid,
        name: updated.name,
        address: { universe: 145, channel: 41 },
        worldBasis: goal.slice(0, 9),
        worldPositionMm: expect.any(Array),
      },
    ]);
    const check = readMvrDocument(result.bytes!, show.venue);
    expect(check.fixtures).toHaveLength(400);
    expect(check.fixtures[0]).toMatchObject({
      id: uuid,
      name: updated.name,
      dmxUniverse: 145,
      dmxChannel: 41,
      mvr: { fixtureId: 'FOH-01', unitNumber: 91 },
    });
    expect(check.fixtures[0].mvr?.fixtureIdNumeric).toBeUndefined();
    check.objects[0].world.forEach((v, i) => expect(v).toBeCloseTo(goal[i], 8));
    expect(matchesCadRig(result.bytes!, check, { fixtures: desired, venue: show.venue })).toBe(true);
    const { [scene]: xml, ...resources } = unzipSync(result.bytes!);
    const { [scene]: old, ...originalResources } = unzipSync(bytes);
    expect(strFromU8(old)).not.toContain(updated.name);
    expect(strFromU8(xml)).toContain('provider="CAD" ver="4">Retain</Data>');
    expect(Object.keys(resources)).toEqual(Object.keys(originalResources));
    for (const [name, file] of Object.entries(resources))
      expect(
        file.every((v, i) => v === originalResources[name][i]) &&
          file.length === originalResources[name].length,
      ).toBe(true);
    expect(reviseMvr(result.bytes!, desired, show.venue).changes).toEqual([]);
  }, 20000);
  it('uses the original Studio deck height even when the CAD file loses its datum and the lowest fixture is above the deck', () => {
    expect(readMvrDocument(plot, venue).floor).toBe(0);
    expect(reviseMvr(plot, fixtures.toReversed(), venue).bytes).toBeUndefined();
    const desired = [{ ...fixtures[0], y: 0.75 }, fixtures[1]];
    const result = reviseMvr(plot, desired, venue);
    expect(result.report.edits).toEqual([
      { uuid: stableUuid(fixtures[0].id).toUpperCase(), worldPositionMm: [0, 0, 1750] },
    ]);
    expect(readMvrDocument(result.bytes!, venue).objects[1].world[11]).toBe(3750);
  });
  it('restores Studio axes under a rotated CAD parent even when planar roll is unchanged', () => {
    const group = '<GroupObject name="CAD"><Matrix>{1,0,0}{0,0,1}{0,-1,0}{0,3750,3750}</Matrix><ChildList>';
    const rotated = returned(original, (xml) =>
      xml
        .replace('<ChildList>', '<ChildList>' + group)
        .replace('</ChildList></Layer>', '</ChildList></GroupObject></ChildList></Layer>'),
    );
    const source = readMvrDocument(rotated, venue);
    expect(source.fixtures[0].rotation).toBe(0);
    const result = reviseMvr(rotated, fixtures, venue);
    expect(result.changes.map((c) => c.position)).toEqual(['3D mount orientation', '3D mount orientation']);
    expect(result.report.edits.every((e) => e.worldBasis && !e.worldPositionMm)).toBe(true);
    const out = readMvrDocument(result.bytes!, venue);
    expect(out.objects[0].parent).toEqual(source.objects[0].parent);
    expect(out.objects[0].world).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 3750]);
    expect(reviseMvr(result.bytes!, fixtures, venue).changes).toHaveLength(0);
  });
  it('does not relax matching for native exports, changed identities or a replacement profile with the right mode and width', () => {
    expect(() => reviseMvr(original, fixtures, venue)).toThrow(/Studio fixture export/);
    const wrong = [{ ...fixtures[0], id: 'New identity' }, fixtures[1]];
    expect(() => reviseMvr(plot, wrong, venue)).toThrow(/UUID/);
    const files = unzipSync(plot),
      name = 'Library@Type 0.gdtf';
    const gdtf = unzipSync(files[name]);
    gdtf['description.xml'] = strToU8(
      strFromU8(gdtf['description.xml']).replace('Open Ambilight planning profile', 'Other profile'),
    );
    files[name] = zipSync(gdtf);
    const other = zipSync(files);
    const read = readMvrDocument(other, venue);
    expect(read.fixtures[0].personality!.channels).toHaveLength(3);
    expect(matchesCadRig(other, read, { fixtures, venue })).toBe(false);
    expect(() => reviseMvr(other, fixtures, venue)).toThrow(
      /could not verify all original planning profiles/,
    );
    const foreign = read.fixtures;
    foreign[0].mvr!.unitNumber = 300;
    expect(() => reviseMvr(other, foreign, venue)).toThrow(/plot numbers/i);
  });
});
