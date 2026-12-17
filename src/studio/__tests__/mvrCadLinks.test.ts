import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { cadAlternatives, cadReplacements } from '../cadReplacements';
import { exportMvr, stableUuid } from '../mvr';
import { inspectMvr } from '../mvrScene';
import { factory } from '../patchCommands';
import { patchProfile } from '../patchProfile';
import { applyPersonality } from '../personalities';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';

const xml = 'GeneralSceneDescription.xml';
const mode = (key: string) => factory.find((p) => p.catalog === key)!;
function rig(...keys: string[]) {
  const venue = createShow('blank').venue;
  const fixtures = keys.map((key, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.25 + i * 0.15, 0.2, 0.3, {
        id: 'mount-' + i,
        name: 'Light ' + i,
        dmxChannel: 1 + 80 * i,
      }),
      mode(key),
      true,
    ),
  );
  return { fixtures, venue };
}
const plot = (show: ReturnType<typeof rig>) => exportPortablePlot(show.fixtures, show.venue);
function edit(bytes: Uint8Array, transform: (s: string) => string) {
  const files = unzipSync(bytes);
  files[xml] = strToU8(transform(strFromU8(files[xml])));
  return zipSync(files);
}
const external = (s: string) => s.replace(/<UserData>.*?<\/UserData>/s, '');
const changeId = (s: string) => s.replace(stableUuid('mount-0'), stableUuid('guest').toUpperCase());
const wrap = (s: string) =>
  s.replace(
    /<Fixture uuid=.*?<\/Fixture>/s,
    '<GroupObject name="Touring pod"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{100,0,0}</Matrix><ChildList>' +
      '<Truss name="Cross truss"><Matrix>{0,-1,0}{1,0,0}{0,0,1}{0,-150,0}</Matrix><ChildList>' +
      '$&</ChildList></Truss></ChildList></GroupObject>',
  );

describe('fixture-level proof on a mismatched CAD return', () => {
  it('keeps strict matches separate and follows the actual nested transform hierarchy', async () => {
    const show = rig('rivale-65', 'rivale-65', 'lucius-43');
    const source = plot(show);
    const master = await inspectMvr(source, show.venue, show);
    expect(master.rig?.cadBase).toBe(true);
    expect(master.rig?.cadLinks).toBeUndefined();
    const returned = edit(source, (s) => wrap(external(s)));
    const intact = await inspectMvr(returned, show.venue, show);
    expect(intact.rig?.cadMatch).toBe(true);
    expect(intact.rig?.cadLinks).toBeUndefined();
    expect(intact.rig?.cadPaths).toEqual([
      ['Lighting', 'Touring pod', 'Cross truss'],
      ['Lighting'],
      ['Lighting'],
    ]);
    const changed = edit(returned, changeId);
    const result = await inspectMvr(changed, show.venue, show);
    expect(result.fixtureErrors).toEqual([]);
    expect(result.rig?.cadMatch).toBeFalsy();
    expect(result.rig?.cadBase).toBeFalsy();
    const links = result.rig!.cadLinks!;
    expect(links[0]).toMatchObject({
      uuid: stableUuid('guest'),
      mode: 'Extended 65 ch V117',
      compatible: [0, 1],
      alternatives: [],
      path: ['Lighting', 'Touring pod', 'Cross truss'],
    });
    expect(links[0].reason).toBeUndefined();
    expect(links[1].compatible).toBe(links[0].compatible);
    expect(links[2].compatible).toEqual([2]);
    expect((result.rig!.fixtures[0].x - show.fixtures[0].x) * show.venue.width).toBeCloseTo(0.25, 7);
    expect((await inspectMvr(changed, show.venue)).rig?.cadLinks).toBeUndefined();
  });

  it('returns only factory mode substitutions with an exact planning profile, even with mixed private IDs', async () => {
    const show = rig('rivale-65', 'rivale-42', 'lucius-43');
    const returned = rig('rivale-42', 'rivale-42', 'lucius-43');
    const bytes = edit(plot(returned), (s) =>
      s.replace(
        '<Fixture uuid="' + stableUuid('mount-0') + '"',
        '<Fixture uuid="' + stableUuid('guest') + '"',
      ),
    );
    const study = await inspectMvr(bytes, show.venue, show);
    expect(study.rig!.fixtures.map((f) => f.id)).toEqual([stableUuid('guest'), 'mount-1', 'mount-2']);
    const [first, second] = study.rig!.cadLinks!;
    expect(first).toMatchObject({
      uuid: stableUuid('guest'),
      compatible: [1],
      alternatives: [{ row: 0, key: 'rivale-42' }],
    });
    expect(second).toMatchObject({ uuid: stableUuid('mount-1'), compatible: [1] });
    expect(study.rig!.cadBase).toBeFalsy();
  });

  it('proves a growing mode at its returned address but rejects it at the occupied universe edge', async () => {
    const show = { ...createShow('blank'), ...rig('rivale-42') };
    const f = show.fixtures[0];
    f.dmxChannel = 449;
    const revised = rig('rivale-65');
    revised.fixtures[0].dmxChannel = 120;
    const study = await inspectMvr(plot(revised), show.venue, show);
    expect(study.fixtureErrors).toEqual([]);
    expect(study.rig!.cadLinks![0].alternatives).toEqual([{ row: 0, key: 'rivale-65' }]);
    expect(cadAlternatives(f).some((a) => a.key === 'rivale-65')).toBe(false);
    const choices = new Map([[f.id, 'rivale-65']]);
    expect(() => cadReplacements(show, choices)).toThrow(/fit in one universe/);
    const moved = { ...show, fixtures: [{ ...f, dmxChannel: study.rig!.fixtures[0].dmxChannel }] };
    const result = cadReplacements(moved, choices);
    expect(result.fixtures[0]).toMatchObject({
      dmxUniverse: 1,
      dmxChannel: 120,
      enabled: false,
      personality: { catalog: 'rivale-65' },
    });
    expect(f).toMatchObject({
      dmxUniverse: 1,
      dmxChannel: 449,
      enabled: true,
      personality: { catalog: 'rivale-42' },
    });
  });

  it('excludes units with conflicting edited settings or optical measurements, independently of their neighbors', async () => {
    const show = rig('rogue-r2x-wash-23', 'rogue-r2x-wash-23', 'rogue-r2x-wash-23');
    const [a, b] = show.fixtures;
    a.personality!.channels.find((c) => c.name === 'CTC')!.value = 131;
    b.photometry = {
      mode: 'rogue-r2x-wash-23',
      distance: 5,
      source: 'Lab',
      samples: [{ zoom: 10, field: 14, lux: 3400 }],
    };
    const before = structuredClone(show);
    const result = await inspectMvr(plot(rig('rogue-r2x-wash-15')), show.venue, show);
    expect(result.rig!.cadLinks![0].alternatives).toEqual([{ row: 2, key: 'rogue-r2x-wash-15' }]);
    expect(show).toEqual(before);
  });

  it('offers read-only inspection for an incompatible stock product absent from Studio', async () => {
    const show = rig('rivale-65', 'lucius-43');
    const returnRig = rig('rogue-r2x-wash-15', 'lucius-43');
    const incoming = plot(returnRig);
    const link = (await inspectMvr(incoming, show.venue, show)).rig!.cadLinks![0];
    expect(link.stock).toBe('rogue-r2x-wash-15');
    expect(link.compatible).toEqual([]);
    expect(link.alternatives).toEqual([]);
    expect(link.reason).toMatch(/verified/);
    const files = unzipSync(incoming);
    const spec = Object.keys(files).find(key => key.endsWith('.gdtf') && /Rogue/i.test(key))!;
    const doc = unzipSync(files[spec]);
    doc['description.xml'] = strToU8(strFromU8(doc['description.xml']).replace('Patch reference', 'Modified reference'));
    files[spec] = zipSync(doc);
    const changed = await inspectMvr(zipSync(files), show.venue, show);
    expect(changed.rig!.cadLinks![0].stock).toBeUndefined();
    expect(changed.rig!.cadLinks![0].compatible).toEqual([]);
  });

  it('accepts a renamed, repacked historic archive but rejects changed profile contents on the same UUID', async () => {
    const show = rig('rivale-65', 'lucius-43');
    const profiles = show.fixtures.map((f) => patchProfile(f, 'v3'));
    const files = unzipSync(exportMvr(show.fixtures, show.venue, profiles));
    const [a, b] = profiles;
    const nested = unzipSync(a.bytes);
    files['Renamed.gdtf'] = zipSync(nested, { level: 0 });
    files[b.file] = b.bytes;
    files[xml] = strToU8(changeId(external(strFromU8(files[xml]))).replace(a.file, 'Renamed.gdtf'));
    const ok = await inspectMvr(zipSync(files), show.venue, show);
    expect(ok.rig!.cadLinks![0].compatible).toEqual([0]);
    nested['description.xml'] = strToU8(
      strFromU8(nested['description.xml']).replace('Patch reference', 'Modified reference'),
    );
    files['Renamed.gdtf'] = zipSync(nested);
    const changed = await inspectMvr(zipSync(files), show.venue, show);
    expect(changed.fixtureErrors).toEqual([]);
    expect(changed.rig!.cadLinks![0]).toMatchObject({
      compatible: [],
      alternatives: [],
      reason: expect.stringMatching(/verified/),
    });
    expect(changed.rig!.cadLinks![1].compatible).toEqual([1]);
  });

  it('refuses ambiguous local and returned UUIDs without disrupting ordinary fixture inspection', async () => {
    const show = rig('rivale-65', 'lucius-43');
    const source = edit(plot(show), (s) =>
      external(s)
        .replace(/<Layer uuid="[^"]+"/, '<Layer uuid="' + stableUuid('mount-0') + '"')
        .replace(stableUuid('mount-1'), stableUuid('guest')),
    );
    const duplicate = await inspectMvr(source, show.venue, show);
    expect(duplicate.rig!.cadLinks![0]).toMatchObject({
      compatible: [],
      alternatives: [],
      reason: expect.stringMatching(/ambiguous/),
    });
    expect(duplicate.rig!.cadLinks![1].compatible).toEqual([1]);
    show.fixtures[1].id = stableUuid('mount-0');
    const local = await inspectMvr(source, show.venue, show);
    expect(local.rig!.cadLinks).toBeUndefined();
    expect(local.rig!.warnings.join(' ')).toMatch(/Duplicate public fixture UUID/);
    expect(local.fixtureErrors).toEqual([]);
  });

  it('checks every archived resource even if the GDTF description is unchanged', async () => {
    const show = rig('rivale-65', 'lucius-43');
    const files = unzipSync(plot(show));
    const profile = patchProfile(show.fixtures[0]);
    const contents = unzipSync(files[profile.file]);
    const model = Object.keys(contents).find((k) => k.endsWith('.glb'))!;
    expect(model).toBeTruthy();
    contents[model][contents[model].length - 1] ^= 1;
    files[profile.file] = zipSync(contents);
    const result = await inspectMvr(zipSync(files), show.venue, show);
    expect(result.fixtureErrors).toEqual([]);
    expect(result.rig?.cadBase).toBeFalsy();
    expect(result.rig!.cadLinks![0]).toMatchObject({
      compatible: [],
      alternatives: [],
      reason: expect.any(String),
    });
    expect(result.rig!.cadLinks![1].compatible).toEqual([1]);
  });

  it('never offers an independent pairing for one break of a split assignment', async () => {
    const show = rig('rivale-65');
    const split =
      '<Fixture uuid="' +
      stableUuid('split') +
      '" name="Split">' +
      '<GDTFSpec>Two.gdtf</GDTFSpec><GDTFMode>Dual</GDTFMode><Addresses>' +
      '<Address break="0">2.1</Address><Address break="1">3.1</Address></Addresses></Fixture>';
    const files = unzipSync(
      edit(plot(show), (s) => external(s).replace('<ChildList>', '<ChildList>' + split)),
    );
    const dimmers = [1, 2]
      .map(
        (n) =>
          '<DMXChannel Offset="1" DMXBreak="' +
          n +
          '" Geometry="Body">' +
          '<LogicalChannel Attribute="Dimmer"><ChannelFunction Attribute="Dimmer"/></LogicalChannel></DMXChannel>',
      )
      .join('');
    files['Two.gdtf'] = zipSync({
      'description.xml': strToU8(
        '<GDTF DataVersion="1.2"><FixtureType Manufacturer="Test" Name="Split"><Geometries><Geometry Name="Body"/></Geometries>' +
          '<DMXModes><DMXMode Name="Dual" Geometry="Body"><DMXChannels>' +
          dimmers +
          '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>',
      ),
    });
    const result = await inspectMvr(zipSync(files), show.venue, show);
    expect(result.fixtureErrors).toEqual([]);
    const links = result.rig!.cadLinks!;
    expect(links).toHaveLength(3);
    for (const row of links.slice(0, 2))
      expect(row).toMatchObject({
        uuid: stableUuid('split'),
        compatible: [],
        alternatives: [],
        reason: expect.stringMatching(/breaks/),
      });
    expect(links[2].compatible).toEqual([0]);
  });

  it('keeps strict parse failures out of pairing', async () => {
    const show = rig('rivale-65');
    const source = edit(plot(show), (s) => external(s).replace('<GDTFMode>', '<GDTFMode>Missing '));
    const study = await inspectMvr(source, show.venue, show);
    expect(study.rig).toBeUndefined();
    expect(study.fixtureErrors.join(' ')).toMatch(/unknown GDTF mode/i);
  });
});
