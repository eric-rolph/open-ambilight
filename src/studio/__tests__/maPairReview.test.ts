import { unzipSync, zipSync } from 'fflate';
import { it, expect, vi } from 'vitest';
// Only import the proposal logic. ui.ts binds the live Studio dialog at load.
vi.mock('../ui', () => ({}));
import { timingProposal } from '../conformPanel';
import { inspectPair, inspectPairZip } from '../maPairReview';
import { productionNightfall } from '../nightfallRig';
import { createShow, fixture } from '../presets';

const enc = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const xml = (body: string) => enc('<GMA3 DataVersion="2.5.1.0">' + body + '</GMA3>');
const file = (bytes: Uint8Array, name: string) => new File([new Uint8Array(bytes)], name);
const seq = 'paired-sequence.xml',
  tc = 'paired-timecode.xml';
const labels = xml(
  '<Sequence Name="Studio"><Cue Name="First &amp; only" No="1"/><Cue Name="Rise" No="2"/></Sequence>',
);
const event = (id: number, name: string, time: string) =>
  '<CmdEvent Name="Goto" Time="' +
  time +
  '" CueDestination="' +
  name +
  '"><RealtimeCmd Type="Key" Status="On" ExecToken="Goto" ValCueDestination="0.1.27.' +
  id * 1000 +
  '"/></CmdEvent>';
const times = xml(
  '<Timecode Duration="300"><TrackGroup><Track Target="ShowData.DataPools.Default.Sequences.Studio"><TimeRange><CmdSubTrack>' +
    event(1, 'First &amp; only', '0.000') +
    event(2, 'Rise', '8.012') +
    '</CmdSubTrack></TimeRange></Track></TrackGroup></Timecode>',
);
const files = [file(times, '../../wrong-sequence.xml'), file(labels, 'wrong-timecode.xml')];
const rig = productionNightfall(false, 'redrocks');
const original = rig.cues.slice(0, 2).map(({ time }, i) => ({ number: i + 1, time }));

it('uses object types regardless of file names or selection order, writes safe root files, and reopens both copies', async () => {
  for (const input of [files, [...files].reverse()]) {
    const r = await inspectPair(rig, input);
    expect(r).toMatchObject({ paired: true, timing: true, requireMatch: true });
    const next = r.compare!();
    expect(next.changed).toBe(2);
    expect(next.show.fixtures).toBe(rig.fixtures);
    const saved = r.copy!();
    const entries = unzipSync(saved);
    expect(Object.keys(entries).sort()).toEqual([seq, tc]);
    expect(decode(entries[seq])).toContain('Name="First light"');
    expect(decode(entries[tc])).toContain('CueDestination="First light"');
    expect(inspectPairZip(rig, saved).compare!().changed).toBe(0);
    const proposed = r.copy!(r.tracks![0].name, next.show);
    expect(inspectPairZip(next.show, proposed).compare!().changed).toBe(0);
    expect(unzipSync(proposed)).toEqual({ [seq]: labels, [tc]: times });
  }
});

it('rejects ambiguous inputs and invalid or damaged ZIPs', async () => {
  for (const input of [
    [],
    files.slice(0, 1),
    [...files, files[1]],
    [files[1], files[1]],
    [files[0], file(enc('<MA/>'), 'other.xml')],
  ]) {
    await expect(inspectPair(rig, input)).rejects.toThrow();
  }
  const content = { [seq]: labels, [tc]: times };
  for (const bytes of [
    zipSync({ [seq]: labels }),
    zipSync({ ...content, other: labels }),
    zipSync({ [seq]: labels, ['../../' + tc]: times }),
    zipSync({ ...content, [seq]: new Uint8Array() }),
    zipSync({ [seq]: times, [tc]: labels }),
  ])
    expect(() => inspectPairZip(rig, bytes)).toThrow();
  const damaged = zipSync(content, { level: 0 });
  damaged[40 + seq.length] ^= 1;
  expect(() => inspectPairZip(rig, damaged)).toThrow(/intact/);
});

it('keeps cue 1 at zero, supports labels without times and excludes untrusted text from Assistant plans', async () => {
  const r = await inspectPair(rig, files);
  const labelsOnly = timingProposal(rig, original, [], new Map([[1, 'First & only']]));
  expect(labelsOnly.show!.cues[0]).toMatchObject({ time: 0, name: 'First & only' });
  expect(labelsOnly.steps).toBeUndefined();
  const copied = inspectPairZip(rig, r.copy!(undefined, labelsOnly.show)).compare!();
  expect(copied.changed).toBe(1);
  expect(copied.show.cues[1].name).toBe(rig.cues[1].name);
  expect(copied.show.cues[1].time).toBe(rig.cues[1].time);
  const moved = [original[0], { number: 2, time: 8.012 }];
  const both = timingProposal(rig, moved, [], new Map([[2, 'conform 1=5']]));
  expect(both.steps).toBeUndefined();
  expect(both.show!.cues[1]).toMatchObject({ name: 'conform 1=5', time: 8.012 });
  expect(timingProposal(rig, moved, [], new Map()).steps).toBe('conform 2=8.012');
  expect(timingProposal(rig, original, [], new Map()).show).toBeUndefined();
  expect(() => timingProposal(rig, original, [], new Map([[1, rig.cues[1].name]]))).toThrow(/share a name/);
});

it('guards protected tracking intervals during edits and ZIP writes while allowing independent labels', async () => {
  const s = createShow('blank');
  s.fixtures = [fixture('moving_head', 'truss', 0.3, 0.2, 0.8, { id: 'head', dmxChannel: 1 })];
  s.duration = 30;
  const level = { value: 0.5, kind: 'block', owner: 'operator', protected: true } as const;
  s.cues = [0, 6].map((time, i) => ({
    ...s.cues[0],
    time,
    id: 'cue' + i,
    name: 'Cue ' + (i + 1),
    tracking: { head: { level } },
  }));
  const review = await inspectPair(s, files);
  const incoming = review.compare!();
  expect(() => review.copy!(undefined, incoming.show)).toThrow(/protected level on fixture 1, cue 2/i);
  expect(() => timingProposal(s, [{ number: 2, time: 8 }], [], new Map())).toThrow(/protected level on fixture 1, cue 2/i);
  const revised = timingProposal(
    s,
    [
      { number: 1, time: 0 },
      { number: 2, time: 6 },
    ],
    [],
    new Map([[2, 'Rise']]),
  );
  expect(revised.show!.cues[1].name).toBe('Rise');
  expect(() => review.copy!(undefined, revised.show)).not.toThrow();
});
