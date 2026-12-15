import { expect, it } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { reviewMaPair as review, saveMaPair as save, scanMaPair as scan } from '../maPair';
import { reviewMaObjects } from '../maObjects';

const encode = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const xml = (body: string) =>
  encode(
    '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<GMA3 DataVersion="2.5.1.0">\r\n' +
      body +
      '\r\n</GMA3>\r\n',
  );
const cue = (n: number, name: string) =>
  '<Cue Name="' +
  name +
  '" No="  ' +
  n +
  '" Guid="AA"><Part Name="' +
  name +
  '" Command="Opaque &quot;data&quot;"/><Part Name="Solo"/></Cue>';
const sequence = (body: string) =>
  xml('<Sequence Name="Stage"><Cue Name="OffCue"/><Cue Name="Zero" No="0"/>' + body + '</Sequence>');
const event = (id: number, name: string, time: string) =>
  '<CmdEvent Name="Goto" Time="' +
  time +
  '" CueDestination="' +
  name +
  '"><RealtimeCmd Type="Key" Status="On" ExecToken="Goto" ValCueDestination="0.1.44.' +
  id * 1000 +
  '"/></CmdEvent>';
const lane = (body: string, name = 'Stage') =>
  '<Track Name="Band" Target="ShowData.DataPools.Default.Sequences.' +
  name +
  '"><TimeRange Duration="To End"><CmdSubTrack>' +
  body +
  '</CmdSubTrack></TimeRange></Track>';
const timecode = (tracks: string) =>
  xml('<Timecode Duration="104d04h26m13.26"><TrackGroup>' + tracks + '</TrackGroup></Timecode>');
const rig = productionNightfall(false, 'redrocks');
const show = { ...rig, duration: 300, cues: rig.cues.slice(0, 2) };
const first = event(1, 'Intro', '1h00m00.000'),
  second = event(2, 'Rise', '1h04m00.033');
const a = sequence(cue(1, 'Intro') + cue(2, 'Rise'));
const b = timecode(lane(first + second));
const clock = scan(a, b).tracks[1].name;

it('round trips 400 fixtures and 32 cue bindings together without relying on incoming Studio names', () => {
  expect(rig.fixtures).toHaveLength(400);
  const labels = sequence(rig.cues.map((_, i) => cue(i + 1, 'Song ' + i)).join('\r\n'));
  const times = timecode(
    lane(
      rig.cues.map((c, i) => event(i + 1, 'Song ' + i, (c.time + (i ? 0.09 : 0)).toFixed(3))).join('\r\n'),
    ),
  );
  expect(scan(labels, times).count).toBe(32);
  const incoming = review(rig, labels, times);
  expect(incoming.rows).toBe(32);
  expect(incoming.changed).toBe(32);
  expect(incoming.show.fixtures).toBe(rig.fixtures);
  expect(incoming.show.effects).toBe(rig.effects);
  expect(incoming.show.cues[1].layers).toBe(rig.cues[1].layers);
  expect(incoming.preview[1]).toMatchObject({ number: 2, fileName: 'Song 1', fileTime: 7.798 });
  expect(save(incoming.show, labels, times)).toEqual({ sequence: labels, timecode: times });
  const copy = save(rig, labels, times);
  expect(review(rig, copy.sequence, copy.timecode).changed).toBe(0);
  expect(reviewMaObjects(rig, copy.sequence).changed).toBe(0);
  expect(reviewMaObjects(rig, copy.timecode).changed).toBe(0);
  expect(save(incoming.show, copy.sequence, copy.timecode)).toEqual({ sequence: labels, timecode: times });
});

it('verifies an explicit hour origin, edits both names in lockstep and preserves command text, independent parts, BOM and CRLF', () => {
  const check = review(show, a, b, clock);
  expect(check.show.cues.map((x) => [x.name, x.time])).toEqual([
    ['Intro', 0],
    ['Rise', 240.033],
  ]);
  expect(check.changed).toBe(2);
  const swapped = {
    ...show,
    cues: [
      { ...show.cues[0], name: 'Rise' },
      { ...show.cues[1], name: 'A & "B" 🎶' },
    ],
  };
  const copies = save(swapped, a, b, clock);
  const escaped = 'A &amp; &quot;B&quot; 🎶';
  expect(decode(copies.sequence)).toBe(decode(a).replaceAll('Rise', escaped).replaceAll('Intro', 'Rise'));
  expect(decode(copies.timecode)).toBe(
    decode(b).replace('Rise', escaped).replace('Intro', 'Rise').replace('1h04m00.033', '1h00m07.708'),
  );
  expect(review(swapped, copies.sequence, copies.timecode, clock).changed).toBe(0);
  expect(() => save(show, a, b)).toThrow(/zero/);
  expect(() => review(show, a, b, 'unknown')).toThrow(/clock/);
  expect(() => review({ ...show, duration: 100 }, a, b, clock)).toThrow(/duration/);
});

it('supports sparse cue numbers against a larger stack while leaving unrelated tracks and cues intact', () => {
  const labels = sequence(cue(2, 'Blue') + cue(4, 'Red'));
  const other = lane(event(1, 'Red', '4.0').replace('0.1.44.', '0.1.55.'), 'Unrelated');
  const times = timecode(other + lane(event(2, 'Blue', '9.0') + event(4, 'Red', '22.0')));
  const r = review(rig, labels, times);
  expect(r.rows).toBe(2);
  expect(r.show.cues[2]).toBe(rig.cues[2]);
  expect(r.show.cues[3].name).toBe('Red');
  expect(r.warnings).toHaveLength(1);
  expect(decode(save(rig, labels, times).timecode)).toContain(other);
  expect(() => review(show, labels, times)).toThrow(/missing/);
  const collision = { ...rig, cues: rig.cues.map((c, i) => (i === 2 ? { ...c, name: 'Blue' } : c)) };
  expect(() => review(collision, labels, times)).toThrow(/unpaired/);
  const outputCollision = {
    ...rig,
    cues: rig.cues.map((c, i) => (i === 2 ? { ...c, name: rig.cues[1].name } : c)),
  };
  expect(() => save(outputCollision, labels, times)).toThrow(/unpaired/);
  expect(() => review(rig, labels, times, scan(labels, times).tracks[1].name)).toThrow(/zero/);
});

it('rejects unsafe Go+, unmatched or duplicate destinations, conflicting reference paths, versions, targets, ranges and clocks', () => {
  for (const changed of [
    second.replaceAll('Goto', 'Go+'),
    second.replace('On', 'Off'),
    second.replace('Rise', 'Intro'),
    second.replace('2000', '2001'),
    second.replace('0.1.44', '0.1.45'),
    second.replace('ValCueDestination', 'Other'),
    second.replace('ValCueDestination=', 'Object="0.1.45" ValCueDestination='),
    second.replace('1h04m00.033', '1h00m00.000'),
    '',
  ])
    expect(() => scan(a, timecode(lane(first + changed)))).toThrow();
  for (const other of [lane(first + second), lane(first, 'Another'), lane(first, '44')])
    expect(() => scan(a, timecode(lane(first + second) + other))).toThrow();
  expect(() => scan(a, timecode(lane(first + second, 'Wrong')))).toThrow(/target/);
  expect(() => scan(a, encode(decode(b).replace('2.5.1.0', '2.5.1.1')))).toThrow(/version/);
  expect(() => scan(a, encode(decode(b).replace('<TimeRange', '<TimeRange Start="3"')))).toThrow(/range/);
  expect(() => scan(b, a)).toThrow(/Sequence/);
  expect(() => scan(sequence(cue(1, 'Intro') + cue(2, 'intro')), b)).toThrow(/unique/);
  expect(() => scan(sequence(cue(1, 'Intro') + cue(1.5, 'Break') + cue(2, 'Rise')), b)).toThrow(
    /whole-number/,
  );
  const duplicate = { ...show, cues: show.cues.map((c) => ({ ...c, name: 'Title' })) };
  expect(() => save(duplicate, a, b, clock)).toThrow(/repeated/);
});
