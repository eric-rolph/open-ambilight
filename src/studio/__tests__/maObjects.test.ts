import { it, expect } from 'vitest';
import { scanMaObjects as scan, reviewMaObjects as review, saveMaObjects as save } from '../maObjects';
import { productionNightfall } from '../nightfallRig';
import { validateShow } from '../model';

const show = productionNightfall(false, 'redrocks');
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const xml = (body: string) =>
  '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<GMA3 DataVersion="2.5.1.1">\r\n' +
  body +
  '\r\n</GMA3>\r\n';
const sequence = (body: string) =>
  enc(xml('<Sequence Name="Nightfall" Guid="20 30">' + body + '</Sequence>'));
it('fills empty onPC templates without importing blanks over Studio or naming independent parts', () => {
  const source = sequence(
    '<!-- <Cue No="1"/> --><Cue No="  1" AllowDuplicates=""><Part Guid="AB"/></Cue>\r\n' +
    '<Cue No="2" Name=""><Part Name="Independent"/></Cue><Cue No="3"><Part/><Part Name="Rear"/></Cue>' +
    '<Cue No="4.5"/><Cue No="100"/>',
  );
  expect(scan(source)?.count).toBe(4);
  expect(review(show,source)).toMatchObject({changed:0, rows:3});
  const result=save(show,source);
  expect(dec(result)).toBe(dec(source)
    .replace('<Cue No="  1"', '<Cue Name="First light" No="  1"')
    .replace('<Part Guid=', '<Part Name="First light" Guid=')
    .replace('Name=""','Name="Glass strings"')
    .replace('<Cue No="3"', '<Cue Name="The pulse" No="3"'));
  expect(save(show,result)).toEqual(result);
});
it('opens 32 blank Nightfall slots and verifies a complete named copy', () => {
  const source=sequence(show.cues.map((_,i)=>'<Cue No="'+(i+1)+'"><Part/></Cue>').join(''));
  const result=save(show,source);
  expect(review(show,result)).toMatchObject({changed:0, rows:32});
  expect((dec(result).match(/<Part Name=/g)??[])).toHaveLength(32);
});
const event = (name: string, at: string, cmd = 'Goto', status = 'On') =>
  '<CmdEvent Name="' +
  cmd +
  '" Time="' +
  at +
  '" CueDestination="' +
  name +
  '"><RealtimeCmd Type="Key" Status="' +
  status +
  '" ExecToken="' +
  cmd +
  '" ValCueDestination="1234"/></CmdEvent>';
const track = (body: string, range = 'Duration="To End"') =>
  '<Track Name="Nightfall" Target="ShowData.DataPools.Default.Sequences.Rocks"><TimeRange ' +
  range +
  '><CmdSubTrack>' +
  body +
  '</CmdSubTrack></TimeRange></Track>';
const tc = (tracks: string, fields = '') =>
  enc(
    xml(
      '<Timecode Duration="104d04h26m13.26" ' +
        fields +
        '><TrackGroup>' +
        tracks +
        '</TrackGroup></Timecode>',
    ),
  );
const goto = event('Glass strings', '9.013');

it('reads and writes labels and millisecond Goto edits against the original full touring rig', () => {
  expect(show.fixtures).toHaveLength(400);
  expect(show.cues).toHaveLength(32);
  const labels = sequence(
    show.cues.map((_, i) => '<Cue No="  ' + (i + 1) + '" Name="Part ' + i + '"/>').join('\r\n'),
  );
  const times = tc(
    track(show.cues.map((c, i) => event(c.name, (c.time + (i ? 0.06 : 0)).toFixed(3))).join('\r\n')),
  );
  for (const [bytes, n] of [
    [labels, 32],
    [times, 31],
  ] as const) {
    const reviewed = review(show, bytes);
    expect(reviewed.rows).toBe(32);
    expect(reviewed.changed).toBe(n);
    expect(reviewed.show.fixtures).toBe(show.fixtures);
    expect(reviewed.show.effects).toBe(show.effects);
    expect(reviewed.show.cues[0].layers).toBe(show.cues[0].layers);
    validateShow(structuredClone(reviewed.show));
    expect(save(reviewed.show, bytes)).toEqual(bytes);
    const copy = save(show, bytes);
    expect(review(show, copy)).toMatchObject({ changed: 0, rows: 32 });
    expect(save(show, copy)).toEqual(copy);
    expect(save(reviewed.show, copy)).toEqual(bytes);
  }
});

it('edits only integer-matched labels and mirrored part names, preserving commands, entities, cue zero, decimals, BOM and unrelated objects', () => {
  const src = sequence(
    '<Cue Name="OffCue"/><Cue Name="Zero" No=" 0"/><Cue Name="Pre" No="0.1"/>' +
      '<!-- <Cue Name="False" No="1"/> -->\r\n' +
      '<Cue Name="Snow" No="  2.000"><Part Name="独自"/></Cue>' +
      '<Cue No="  1" Guid="AA" \r\n Name = \'Rock &amp; roll\'><Part Name="Rock &#38; roll" Command="Opaque &quot;value&quot;"/><Part Name="Intro"/></Cue>' +
      '<Cue Name="Later" No="96"/><Other><Cue No="2" Name="Indirect"/></Other>',
  );
  expect(scan(src)).toMatchObject({ kind: 'sequence', count: 3, tracks: [{ name: 'Nightfall', count: 3 }] });
  const result = review(show, src, 'Nightfall');
  expect(result.show.cues.map((c) => c.name).slice(0, 2)).toEqual(['Rock & roll', 'Snow']);
  expect(result.rows).toBe(2);
  expect(result.warnings.join(' ')).toMatch(/Unmatched/);
  const renamed = {
    ...show,
    cues: show.cues.map((c, i) => (i ? c : { ...c, name: '🌅 <Day & "Night"> \'' })),
  };
  const escaped = '🌅 &lt;Day &amp; &quot;Night&quot;&gt; &apos;';
  const out = save(renamed, src);
  expect(dec(out)).toBe(
    dec(src)
      .replace('Snow', 'Glass strings')
      .replace('Rock &amp; roll', escaped)
      .replace('Rock &#38; roll', escaped),
  );
  expect(review(renamed, out).changed).toBe(0);
  expect(save(result.show, src)).toEqual(src);
  expect(() => save(show, src, 'another sequence')).toThrow(/track/);
});

it('requires an explicit choice for a one-hour origin and counts each event once', () => {
  const src = tc(
    track(event('First light', '1h00m00.000') + event('Glass strings', '1h00m08.250')) +
      track(event('Glass strings', '8.000')),
  );
  const { tracks, count } = scan(src)!;
  expect(count).toBe(3);
  expect(tracks).toHaveLength(4);
  expect(tracks[1].name).toContain('3600 s');
  expect(() => review(show, src)).toThrow(/zero/);
  expect(() => save(show, src)).toThrow(/clock/);
  expect(review(show, src, tracks[1].name).show.cues[1].time).toBe(8.25);
  const saved = save(show, src, tracks[1].name);
  expect(dec(saved)).toBe(dec(src).replace('1h00m08.250', '1h00m07.708'));
  expect(review(show, src, tracks[2].name).show.cues[1].time).toBe(8);
  expect(dec(save(show, src, tracks[2].name))).toBe(dec(src).replace('Time="8.000"', 'Time="7.708"'));
});

it('uses only explicit Goto key presses and leaves the entire Go+ stream and unrecognized commands alone', () => {
  const src = tc(
    track(
      goto +
        event('Glass strings', '10.0', 'Go+') +
        event('The pulse', '15.0', 'Goto', 'Off') +
        event('Climbing notes', '19.0').replace('ExecToken="Goto"', 'ExecToken="Flash"') +
        event('Other', '25.0') +
        '<CmdEvent Name="Goto" Time="27.0" CueDestination="Last turn"/>',
    ),
  );
  expect(scan(src)?.count).toBe(2);
  const r = review(show, src);
  expect(r.rows).toBe(1);
  expect(r.warnings.join(' ')).toMatch(/Go\+.*4.*Unmatched/);
  expect(dec(save(show, src))).toBe(dec(src).replace('9.013', '7.708'));
  expect(() => scan(tc(track(event('First light', '0', 'Go+'))))).toThrow(/Go\+/);
  expect(() => review(show, tc(track(event('glass strings', '1'))))).toThrow(/exact/);
});

it('rejects ambiguous IDs, overlapping or nonzero ranges, unsupported clocks and malformed sources', () => {
  expect(scan(enc('<MA major_vers="3"/>'))).toBeUndefined();
  expect(() => scan(sequence('<Cue No="1" Name="A"/><Cue No="1.0" Name="B"/>'))).toThrow(/Duplicate/);
  expect(() => scan(enc(xml('<Sequence/><Timecode/>')))).toThrow(/one Sequence/);
  expect(() => scan(enc('<!DOCTYPE x><GMA3 DataVersion="2.5.1.1"/>'))).toThrow(/DTD/);
  expect(() => scan(tc(track(goto), 'TCOffset="1h00m00.000"'))).toThrow(/offset/);
  for (const fields of ['Time="3.000"', 'Start="1"', 'UnknownShift="1"', 'Duration="3.000"'])
    expect(() => scan(tc(track(goto, fields)))).toThrow(/time range/);
  expect(() => scan(tc(track(goto).replace('</Track>', '<TimeRange/></Track>')))).toThrow(/time range/);
  for (const time of ['-1', '1h91m00.1', '4:30', '2.2003', '4.00s', '1e+1'])
    expect(() => scan(tc(track(event('First light', time))))).toThrow(/time range/);
  const both = tc(track(goto + goto));
  expect(() => save(show, both)).toThrow(/repeated/);
  const duplicate = { ...show, cues: show.cues.map((c, i) => (i ? c : { ...c, name: 'Glass strings' })) };
  expect(() => review(duplicate, tc(track(goto)))).toThrow(/repeated/);
});

it('blocks edits that collide with or pass opaque commands, split ties or overrun a range', () => {
  for (const time of ['7.708', '8.000', '9.013'])
    expect(() => save(show, tc(track(goto + event('Other', time, 'Go+'))))).toThrow(/collide/);
  expect(() => save(show, tc(track(event('Glass strings', '4.0'), 'Duration="5.00"')))).toThrow(/range/);
  expect(() => review(show, tc(track(event('Glass strings', '1h00m00.000'))))).toThrow(/duration/);
});
