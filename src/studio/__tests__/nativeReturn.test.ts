import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { checkReturn, previewFields, returnTypes, type ReturnTypeKey } from '../nativeReturn';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot } from '../portablePlot';
import { saveMaObjects } from '../maObjects';
import { exportReaper } from '../reaperExchange';
import { exportTable } from '../touchTable';
import { readAugment, saveAugment } from '../augmentExchange';

const show = productionNightfall(false, 'redrocks');
const b = (text: string) => strToU8(text);
const compare = (type: ReturnTypeKey, sent: Uint8Array, received: Uint8Array) =>
  checkReturn(show, type, sent, received);
const clean = (count: number) => ({ expected: count, returned: count, issues: [], notes: [] });

function sequence(names: string[]) {
  return b('<GMA3 DataVersion="2.5.1.1"><Sequence Guid="100">' +
    names.map((name, i) => `<Cue No="${i+1}" Guid="a${i}" Name="${name}"><Part Name="Front"/><Part Name="Back"/></Cue>`).join('') +
    '</Sequence></GMA3>');
}

const timecode = `<GMA3 DataVersion="2.5.1.1"><Timecode Duration="25.000"><TrackGroup>
<Track Name="Deck" Target="ShowData.DataPools.Default.Sequences.Rocks">
<TimeRange Duration="To End"><CmdSubTrack>
<CmdEvent Name="Goto" Time="2.125" CueDestination="First light"><RealtimeCmd Type="Key" Status="On" ExecToken="Goto"/></CmdEvent>
</CmdSubTrack></TimeRange></Track></TrackGroup></Timecode></GMA3>`;

describe('Comparison of exports after a native save and reload', () => {
  it('names only the changed label and parts without adding fields to the exported JSON', () => {
    const raw = sequence(['Look → left']);
    const edited = b(strFromU8(raw).replace('Look → left', 'Right').replace('Back', ''));
    const report = compare('xml', raw, edited);
    expect(report[previewFields]?.get(0)).toEqual([
      { label: 'Cue 1 · Name', before: 'Look → left', after: 'Right' },
      { label: 'Cue 1 · Part #2', before: 'Back', after: '' },
    ]);
    expect(report.issues).toEqual(['Cue 1 · ["Look → left",[[null,"Front"],[null,"Back"]]] → ["Right",[[null,"Front"],[null,""]]]']);
    expect(JSON.parse(JSON.stringify(report))).toEqual({
      scope: report.scope, expected: 1, returned: 1, notes: [], issues: report.issues,
    });
    const structural = compare('xml', raw, b(strFromU8(raw).replace('<Part Name="Back"/>', '')));
    expect(structural[previewFields]).toBeUndefined();
    expect(structural.issues[0]).toContain('Back');
  });
  it('retains marker precision plus independent name, time and flag comparisons', () => {
    const original = b('<REAPER_PROJECT 0.1 "7" 0\n  MARKER 3 1.25 "First" 0\n>\n');
    const changed = b('<REAPER_PROJECT 0.1 "7" 0\n  MARKER 3 1.250000001 "Next" 2\n>\n');
    const report = compare('rpp', original, changed);
    expect(report[previewFields]?.get(0)).toEqual([
      { label: 'Marker 3 · Name', before: 'First', after: 'Next' },
      { label: 'Marker 3 · Time', before: '1.25 s', after: '1.250000001 s' },
      { label: 'Marker 3 · Flags', before: '0', after: '2' },
    ]);
    expect(report.issues).toEqual(['Marker 3 · ["First",1.25,0] → ["Next",1.250000001,2]']);
  });
  it('accepts regenerated sequence GUIDs while detecting changed parts, removed and unexpected cues', () => {
    const sent = saveMaObjects(show, sequence(show.cues.map((_, i) => 'Placeholder ' + i)));
    const text = strFromU8(sent);
    expect(text).toContain('First light');
    const reloaded = text.replace(/Guid="([^"]+)"/g, 'Guid="new-$1"');
    expect(compare('xml', sent, b(reloaded))).toMatchObject(clean(32));
    const changed = reloaded.replace('Name="Back"', 'Name="Side"').replace('No="2"', 'No="200"');
    const result = compare('xml', sent, b(changed));
    expect(result.issues).toHaveLength(3);
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.stringMatching(/Cue 1 .*Back.*Side/), 'Cue 2 · missing', 'Cue 200 · added',
    ]));
    expect(() => compare('xml', sent, b(timecode))).toThrow(/matching/i);
    expect(() => compare('xml', sent, b(text.replace('No="2"', 'No="1"')))).toThrow(/duplicate/i);
  });

  it('compares actual timecode events once, including the first nonzero event and track end', () => {
    const sent = b(timecode);
    expect(compare('xml', sent, b(timecode.replace('2.125', '0m02.125')))).toMatchObject(clean(1));
    for (const [before, after] of [
      ['25.000', '24.000'], ['2.125', '2.126'], ['First light', 'Glass strings'], ['Deck', 'Return'],
      ['Sequences.Rocks', 'Sequences.Encore'],
    ]) expect(compare('xml', sent, b(timecode.replace(before, after))).issues.length).toBeGreaterThan(0);
  });

  it('includes Eos records outside the selected domain and respects quoted values and significant spaces', () => {
    const csv = [
      'START_TARGETS', 'TARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,CUE_NOTES',
      '1,1,1,,First light,"Snow, ""ice"""', 'END_TARGETS',
      'START_EXTRA', 'CUSTOM,TEXT', '7,Remember', 'END_EXTRA',
    ].join('\n') + '\n';
    const sent = b(csv);
    const copy = '\uFEFF' + csv.replaceAll('\n', '\r\n').replace('First light', '"First light"');
    expect(compare('csv', sent, b(copy))).toMatchObject(clean(8));
    expect(compare('csv', sent, b(csv + 'Notes,Extra\n')).issues).toEqual(['Record 9 · added']);
    for (const key of ['Remember', 'ice']) {
      expect(compare('csv', sent, b(copy.replace(key, key + ' '))).issues).toHaveLength(1);
    }
    expect(() => compare('csv', sent, b('name,count\nfoo,3\n'))).toThrow();
  });

  it('detects required Table DAT rows and custom fields even when cue labels are unchanged', () => {
    const [columns, ...rows] = strFromU8(exportTable(show)).replace(/\n$/, '').split('\n');
    const withNotes = rows.map((row, i) => row + '\tNote ' + i);
    const header = columns + '\tcomments';
    const sent = b([header, ...withNotes].join('\n'));
    const copy = [header, ...withNotes.reverse()].join('\r\n') + '\r\n';
    expect(compare('tsv', sent, b(copy))).toMatchObject(clean(33));
    expect(compare('tsv', sent, b(copy.replace('Note 31', 'Edited'))).issues)
      .toEqual([expect.stringMatching(/Cue 32 .*Note 31.*Edited/)]);
    expect(compare('tsv', sent, b(copy.replace('comments', 'notes'))).issues)
      .toEqual([expect.stringMatching(/^Columns/)]);
    expect(() => compare('tsv', sent, b(copy.split('\r\n').slice(0, -2).join('\n')))).toThrow(/row/i);
  });

  it('compares REAPER markers separately from both region edges with the same ID', () => {
    const exported = exportReaper(show);
    const base = strFromU8(exported);
    const sent = b(base.replace('  MARKER 1 ', '  MARKER 1 0 "Intro" 1 0 1 R\n  MARKER 1 ')
      .replace('  MARKER 2 ', '  MARKER 1 1.25 "" 1 0 1 R\n  MARKER 2 '));
    const text = strFromU8(sent);
    expect(compare('rpp', sent, b(text.replace('1.25 "', '1.2500000001 "')))).toMatchObject(clean(34));
    const issues = compare('rpp', sent, b(text.replace('1.25 "', '1.250000001 "')
      .replace('"Intro" 1', '"Intro" 3').replace('First light', 'Late'))).issues;
    expect(issues).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Region end 1/), expect.stringMatching(/^Region start 1/), expect.stringMatching(/^Marker 1/),
    ]));
    expect(() => compare('rpp', sent, b(text.replace('MARKER 2 ', 'MARKER 1 ')))).toThrow(/repeated point marker/i);
  });

  it('flags a root move and opaque programming byte changes independently on an Eos show', () => {
    const json = (value: object) => b(JSON.stringify(value));
    const uid = '{ba97e560-7746-4871-a41b-000000000123}';
    const world = { pos: { x: 1, y: 0, z: 3 } };
    const scene = zipSync({
      'version.json': json({ version: '1.0.1.9' }),
      'Scene/Scene.json': json({ items: [{ obj: { tree: { children: [{ uid, type: 5 }] } } }] }),
      'Scene/Patch.json': json({ items: [{ obj: { uid, name: 'House', console_data: '7', world, local: world } }] }),
    });
    const sent = zipSync({ 'version.json': json({ Version: '3.0.0.305' }), 'working.a3d': scene,
      'showdat.dat': Uint8Array.of(0, 255, 3, 51) });
    const rig = { ...show, ...readAugment(sent) };
    expect(compare('esf3d', sent, saveAugment(rig, sent))).toMatchObject(clean(1));
    rig.fixtures[0].x += 0.01;
    const revised = saveAugment(rig, sent);
    const outer = unzipSync(revised);
    outer['showdat.dat'][2] ^= 1;
    const result = compare('esf3d', sent, zipSync(outer));
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0]).toContain(uid.slice(1, -1));
    expect(result.issues[1]).toContain('showdat.dat');
    expect(() => compare('esf3d', sent, scene)).toThrow();
  });

  it('checks 400 MVR mounts despite renamed links and redundant numeric ID loss, then catches altered bytes', () => {
    const sent = exportPortablePlot(show.fixtures, show.venue, show.set);
    const files = unzipSync(sent);
    const scene = 'GeneralSceneDescription.xml';
    const original = strFromU8(files[scene]);
    const profile = original.match(/<GDTFSpec>([^<]+)<\/GDTFSpec>/)![1];
    const renamed = 'Returned.gdtf';
    files[renamed] = files[profile];
    delete files[profile];
    const xml = original.replaceAll(profile, renamed).replace(/<FixtureIDNumeric>\d+<\/FixtureIDNumeric>/g, '');
    files[scene] = b(xml);
    const reviewed = compare('mvr', sent, zipSync(files));
    expect(reviewed).toMatchObject({ expected: 400, returned: 400, issues: [] });
    expect(reviewed.notes).toEqual([expect.stringContaining('renamed'), expect.stringContaining('400 redundant')]);
    files[scene] = b(xml.replace('<Address break="0">1</Address>', '<Address break="0">2</Address>')
      .replace(/(<Fixture [^>]*><Matrix>[^<]+,)([-.\d]+)\}/, (_, prefix, z) => prefix + (Number(z) + 25) + '}'));
    const changed = compare('mvr', sent, zipSync(files));
    expect(changed.issues).toHaveLength(1);
    expect(changed.issues[0]).toContain('DMX');
    expect(changed.issues[0]).toContain('Position');
    files[scene] = b(xml.replace(/<Fixture uuid="[^"]+"/, '<Fixture uuid="cdbc8a02-c8ed-4940-a7ea-bb076f02dcc9"'));
    expect(compare('mvr', sent, zipSync(files)).issues).toEqual([expect.stringContaining('UUID changed')]);
    files[scene] = b(xml.replace('</Addresses>', '<Address break="1">513</Address></Addresses>'));
    const breaks = compare('mvr', sent, zipSync(files));
    expect(breaks.returned).toBe(401);
    expect(breaks.issues).toContainEqual(expect.stringContaining('DMX breaks'));
    files[scene] = b(xml);
    const profileFiles = unzipSync(files[renamed]);
    const description = strFromU8(profileFiles['description.xml']);
    expect(description).toContain('Offset="1,2"');
    profileFiles['description.xml'] = b(description.replace('Offset="1,2"', 'Offset="2,1"'));
    files[renamed] = zipSync(profileFiles);
    const issues = compare('mvr', sent, zipSync(files)).issues;
    expect(issues.length).toBe(xml.split('<GDTFSpec>' + renamed).length - 1);
    expect(issues.every(issue => issue.includes('GDTF'))).toBe(true);
    delete files[renamed];
    expect(compare('mvr', sent, zipSync(files)).issues).toHaveLength(issues.length);
  });

  it.each(Object.keys(returnTypes) as ReturnTypeKey[])('rejects identical invalid %s inputs', (kind) => {
    expect(() => compare(kind, b('broken'), b('broken'))).toThrow();
  });
});
