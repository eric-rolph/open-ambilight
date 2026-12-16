import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { checkReturn } from '../nativeReturn';
import { scanMaPair } from '../maPair';
import { createShow } from '../presets';

const show = createShow();
const xml = (body: string) => '<GMA3 DataVersion="2.5.1.1">' + body + '</GMA3>';
const sequence = xml(
  '<Sequence Name="Main" Guid="A"><Cue No="1" Guid="B" Name="Look"><Part Guid="C"/></Cue></Sequence>' +
    '<DependencyExport><Dependency TargetGuid="C" SourceGuid="A"/></DependencyExport>',
);
const track =
  '<Track Name="Concert" Guid="T" Target="ShowData.DataPools.Default.Sequences.Main">' +
  '<TimeRange Guid="R" Duration="To End"><CmdSubTrack>' +
  '<CmdEvent Name="Goto" Time="2.500" CueDestination="Look">' +
  '<RealtimeCmd Type="Key" Status="On" ExecToken="Goto" IgnoreFollow="0" ' +
  'Object="0.1.23" ValCueDestination="0.1.23.1000"/></CmdEvent>' +
  '</CmdSubTrack></TimeRange></Track>';
const timeline = xml(
  '<Timecode Name="Score" Duration="1m00" Guid="S" TCSlot="2" AutoStart="Yes">' +
    '<TrackGroup Play="Yes"><MarkerTrack Guid="M"><Marker Time="18">Call</Marker></MarkerTrack>' +
    track +
    '</TrackGroup></Timecode>' +
    '<DependencyExport><Dependency Address="original" TargetGuid="T" RefGuid="external"/></DependencyExport>',
);
const compare = (a: string, b: string) => checkReturn(show, 'xml', strToU8(a), strToU8(b));
const pack = (s: string) =>
  zipSync({
    'paired-sequence.xml': strToU8(sequence),
    'paired-timecode.xml': strToU8(s),
  });

it.each([
  ['TCSlot="2"', 'TCSlot="3"'],
  ['AutoStart="Yes"', 'AutoStart="No"'],
  ['Play="Yes"', 'Play="No"'],
  ['IgnoreFollow="0"', 'IgnoreFollow="1"'],
  ['Object="0.1.23"', 'Object="0.1.24"'],
  ['ValCueDestination="0.1.23.1000"', 'ValCueDestination="0.1.23.2000"'],
  ['Address="original"', 'Address="other"'],
  ['TargetGuid="T"', 'TargetGuid="M"'],
  ['RefGuid="external"', 'RefGuid="other"'],
  ['Call', 'Cut'],
  ['<Marker ', '<Marker Extra="x" '],
  ['</CmdEvent>', '<v:extra xmlns:v="urn:custom" attr="opaque"/></CmdEvent>'],
])('detects timecode drift in %s with no change to event clocks or label text', (a, b) => {
  const result = compare(timeline, timeline.replace(a, b));
  expect(result.expected).toBe(1);
  expect(result.returned).toBe(1);
  expect(result.issues).toHaveLength(1);
  expect(result.issues[0]).toMatch(/^Timecode/);
});

it('identifies version migrations in otherwise identical sequences, timelines and linked pairs', () => {
  const migrated = (s: string) => s.replace('2.5.1.1', '2.5.2.0');
  for (const xml of [timeline, sequence]) {
    expect(compare(xml, migrated(xml)).issues).toEqual([expect.stringMatching(/export version.*2\.5\.1\.1.*2\.5\.2\.0/)]);
    expect(() => compare(xml, xml.replace('2.5.1.1', '3.0.0.0'))).toThrow(/1.x or 2.x/);
  }
  const newer = zipSync({
    'paired-sequence.xml': strToU8(migrated(sequence)),
    'paired-timecode.xml': strToU8(migrated(timeline)),
  });
  expect(checkReturn(show, 'zip', pack(timeline), newer).issues).toHaveLength(2);
});

it('detects an internally consistent numeric repointing in a paired return', () => {
  const source = pack(timeline);
  const changed = pack(timeline.replaceAll('0.1.23', '0.1.42'));
  expect(checkReturn(show, 'zip', source, source)).toMatchObject({ expected: 2, issues: [] });
  const result = checkReturn(show, 'zip', source, changed);
  expect(result.issues).toHaveLength(1);
  expect(result.issues[0]).toContain('CmdEvent 1');
});

it('rejects another command addressed to the paired sequence even via an alternate path spelling', () => {
  const another = (ref: string) =>
    timeline.replace(
      '</TrackGroup>',
      '<Track Target="ShowData.DataPools.Default.Sequences.Other"><TimeRange><CmdSubTrack>' +
        '<CmdEvent Name="Go+"><RealtimeCmd ' +
        ref +
        '/></CmdEvent>' +
        '</CmdSubTrack></TimeRange></Track></TrackGroup>',
    );
  for (const ref of [
    'Object="0.1.23.1000"',
    'Object=" 00.01.023 "',
    'ValCueDestination="00.01.023.1000"',
    'Object="ShowData.DataPools.DEFAULT.Sequences.main"',
  ])
    expect(() => scanMaPair(strToU8(sequence), strToU8(another(ref)))).toThrow(/Another command/);
  expect(scanMaPair(strToU8(sequence), strToU8(another('Object="0.1.230"'))).count).toBe(1);
});

it('counts a Goto timing and label edit once, while keeping its command associated with its clock', () => {
  const one = 'Time="2.500" CueDestination="Look"';
  const two = 'Time="3.500" CueDestination="Second"';
  expect(compare(timeline, timeline.replace(one, two)).issues).toHaveLength(1);
  const additional =
    '<CmdEvent Name="Goto" ' +
    two +
    '>' +
    '<RealtimeCmd Type="Key" Status="On" ExecToken="Goto" IgnoreFollow="1"/></CmdEvent>';
  const pair = timeline.replace('</CmdSubTrack>', additional + '</CmdSubTrack>');
  const swapped = pair.replace(one, 'HOLD').replace(two, one).replace('HOLD', two);
  expect(compare(pair, swapped).issues).toHaveLength(2);
});

it('checks skipped tracks, nested commands and opaque content without inflating the event count', () => {
  const extra =
    '<Track Target="other"><TimeRange><CmdSubTrack><CmdEvent Name="Go+">' +
    '<RealtimeCmd Status="Off" ExecToken="Go+"/></CmdEvent></CmdSubTrack></TimeRange></Track>';
  const file = timeline.replace('</TrackGroup>', extra + '</TrackGroup>');
  const result = compare(file, file.replace('Status="Off"', 'Status="On"'));
  expect(result.expected).toBe(1);
  expect(result.issues).toHaveLength(1);
  expect(result.issues[0]).toContain('Track 2');
});

it('accepts changed local identity only with equivalent dependency edges and compares clocks exactly', () => {
  for (const [file, guid] of [
    [sequence, 'C'],
    [timeline, 'T'],
  ]) {
    const stale = file.replace(' Guid="' + guid + '"', ' Guid="fresh"');
    const fixed = stale.replace('TargetGuid="' + guid + '"', 'TargetGuid="fresh"');
    expect(compare(file, stale).issues).toHaveLength(1);
    expect(compare(file, fixed).issues).toEqual([]);
  }
  const formatted = timeline
    .replace('2.500', '0m02.5')
    .replace('1m00', '60.000')
    .replace('TCSlot="2" AutoStart="Yes"', 'AutoStart="Yes" TCSlot="2"');
  expect(compare(timeline, formatted).issues).toEqual([]);
  expect(() => compare(timeline, timeline.replace('Guid="M"', 'Guid="T"'))).toThrow(/ambiguous/i);
});
