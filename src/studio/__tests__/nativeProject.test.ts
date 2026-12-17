import { expect, it } from 'vitest';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import {
  compareFiles,
  reviewReturn,
  handoff,
  fresh,
  inspectProject,
  packageProject,
  unpackProject,
  projectFiles,
  revised,
  objectFile,
} from '../nativeProject';
import { createShow, fixture } from '../presets';
import { exportReaper } from '../reaperExchange';
import { encodeTouchDat, decodeTouchDat } from '../touchDat';
import { inspectExchange } from '../fileExchange';
import { productionNightfall } from '../nightfallRig';

const rig = productionNightfall(false, 'redrocks');
const file = (name: string, bytes: string | Uint8Array) =>
  new File([typeof bytes === 'string' ? bytes : bytes.slice()], name);
const ma = file('Blank.SHOW', 'GMA3\0offline template');

it('compares native DAT and TSV cells, retaining the binary revision and its source fingerprints', async () => {
  const p = await inspectProject(file('Network.toe', 'Opaque original'));
  const tsv = fresh(rig, p);
  const altered = (await tsv.text()).replace('First light', 'Altered light');
  const dat = file('oa_cues.table', encodeTouchDat(strToU8(altered)));
  const input = await handoff(rig, p, dat);
  const copy = revised(input.original, input.actions[0].prepare().data);
  const { sent } = await unpackProject(await packageProject(p, copy));
  expect(sent.name).toMatch(/\.table$/);
  expect(strFromU8(decodeTouchDat(new Uint8Array(await sent.arrayBuffer())))).toBe(await tsv.text());
  const report = await compareFiles(rig, tsv, sent, p);
  expect(report).toMatchObject({ differences: 0, expected: 33, identical: false });
  expect(report.returnedFile.sha256).not.toBe(report.expectedFile.sha256);
  expect((await compareFiles(rig, dat, tsv, p)).differences).toBe(1);
  const review = await inspectExchange(rig, dat);
  if (typeof review === 'string') throw Error('Expected cue review');
  const draft = review.compare!();
  expect(draft.changed).toBe(1);
  expect(draft.show.cues[0].name).toBe('Altered light');
  expect(strFromU8(decodeTouchDat(review.copy!(undefined, draft.show)))).toBe(altered);
  await expect(compareFiles(rig, tsv, file('corrupt.table', 'oops'), p)).rejects.toThrow();
  await expect(compareFiles(rig, tsv, file('different.xml', '<root/>'), p)).rejects.toThrow();
});
it('preserves the real TouchDesigner original and return across TSV and binary DAT representations', async () => {
  const p = await inspectProject(file('Stage.toe', 'Opaque original'));
  const original = fresh(rig, p);
  const cells = await original.text();
  const edited = cells.replace('First light', 'Other light');
  const originalDat = file('Original.table', encodeTouchDat(strToU8(cells)));
  const sentDat = file('Sent.table', encodeTouchDat(strToU8(edited)));
  const sentText = file('Sent.tsv', edited);
  for (const [base, sent, returned] of [
    [original, sentText, originalDat],
    [originalDat, sentDat, original],
    [originalDat, sentText, original],
    [original, sentDat, originalDat],
  ]) {
    const proof = await reviewReturn(rig, sent, [returned], p, base);
    expect(proof.report.lineage!.counts.reverted).toBe(1);
    const saved = await unpackProject(await packageProject(p, sent, proof));
    expect(saved.baseline!.name).toBe(base.name);
    expect(await saved.baseline!.arrayBuffer()).toEqual(await base.arrayBuffer());
    expect(await saved.returned!.arrayBuffer()).toEqual(await returned.arrayBuffer());
    const again = await reviewReturn(rig, saved.sent, [saved.returned!], saved.project, saved.baseline);
    expect(again.report).toEqual(proof.report);
  }
});

const xml = (name: string, body: string) => file(name, '<GMA3 DataVersion="2.5.1.1">' + body + '</GMA3>');
const sequence = xml(
  'Sequence.xml',
  '<Sequence Name="Nightfall"><Cue No="1" Name="Intro"/><Cue No="2" Name="Blue"/></Sequence>',
);
const event = (name: string, id: number, time: string) =>
  '<CmdEvent Name="Goto" CueDestination="' +
  name +
  '" Time="' +
  time +
  '"><RealtimeCmd Type="Key" Status="On" ExecToken="Goto" ValCueDestination="0.1.27.' +
  id +
  '000"/></CmdEvent>';
const clock = xml(
  'Clock.xml',
  '<Timecode Duration="300"><TrackGroup><Track Target="ShowData.DataPools.Default.Sequences.Nightfall"><TimeRange><CmdSubTrack>' +
    event('Intro', 1, '0.000') +
    event('Blue', 2, '10.000') +
    '</CmdSubTrack></TimeRange></Track></TrackGroup></Timecode>',
);

it('binds an original show to a linked sequence and timecode, updates both, reopens, compares and detects a reverted pair', async () => {
  const { project, companion } = await projectFiles([clock, ma, sequence]);
  expect(project).toBe(ma);
  const p = await inspectProject(project);
  const input = await handoff(rig, p, companion);
  const sent = revised(input.original, input.actions[0].prepare().data);
  const inner = unzipSync(new Uint8Array(await sent.arrayBuffer()));
  expect(strFromU8(inner['paired-timecode.xml'])).toContain('CueDestination="First light"');
  expect(strFromU8(inner['paired-sequence.xml'])).toContain('Name="First light"');
  const bundle = await packageProject(p, sent);
  const restored = await unpackProject(bundle);
  expect(restored.project.source).toEqual(p.source);
  expect(await restored.project.file.text()).toBe(await ma.text());
  expect(await compareFiles(rig, sent, restored.sent, p)).toMatchObject({
    identical: true,
    differences: 0,
    expected: 4,
  });
  expect((await compareFiles(rig, sent, await objectFile([sequence, clock]), p)).differences).toBe(4);
  await expect(objectFile([sequence, sequence])).rejects.toThrow();
});

it('rejects disguised or incompatible input and warns about fields outside the supported scope', async () => {
  await expect(inspectProject(file('fake.show', 'not a show'))).rejects.toThrow(/header/);
  await expect(inspectProject(file('bad.rpp', 'bad'))).rejects.toThrow(/REAPER/);
  await expect(projectFiles([ma, file('house.csv', 'sample')])).rejects.toThrow(/accepts/);
  await expect(projectFiles([ma, ma])).rejects.toThrow();
  const partial = xml('partial.xml', '<Sequence><Cue No="1"/><Cue No="1.5" Name="Interlude"/></Sequence>');
  const result = await compareFiles(rig, partial, partial);
  expect(result.notes.join(' ')).toMatch(/fractional/);
  expect(result.scopeLimit).toContain('independent evidence');
  await expect(compareFiles(rig, partial, clock)).rejects.toThrow();
});

it('replays a returned XML comparison and checks both native SHOW backups', async () => {
  const p = await inspectProject(ma);
  const backup = file('After.show', 'GMA3\0saved offline project');
  const changed = file('Export.xml', (await sequence.text()).replace('Intro', 'NEW'));
  const proof = await reviewReturn(rig, sequence, [changed, backup], p);
  expect(proof.report).toMatchObject({ differences: 1, sameProjectBytes: false });
  const data = await packageProject(p, sequence, proof);
  const restored = await unpackProject(data);
  const copy = await reviewReturn(
    rig,
    restored.sent,
    [restored.backup!, restored.returned!],
    restored.project,
  );
  expect(copy.report).toEqual(proof.report);
  for (const field of ['backup.show', 'returned.xml']) {
    const files = unzipSync(data);
    files[field][0] ^= 1;
    await expect(unpackProject(zipSync(files, { level: 0 }))).rejects.toThrow(/SHA-256/);
  }
  await expect(packageProject(p, changed, proof)).rejects.toThrow(/changed/);
  await expect(reviewReturn(rig, sequence, [file('Bad.show', 'not a show'), changed], p)).rejects.toThrow(
    /header/,
  );
  await expect(reviewReturn(rig, sequence, [ma, backup, changed], p)).rejects.toThrow();
  expect((await reviewReturn(rig, sequence, [ma, sequence], p)).report.sameProjectBytes).toBe(true);
});

it('supports direct Max graph edits and a self-contained review with no separate project', async () => {
  const patch = file(
    'Nested.maxpat',
    JSON.stringify({
      patcher: {
        fileversion: 1,
        boxes: [
          {
            box: {
              id: 'obj-1',
              maxclass: 'message',
              text: '27',
              numinlets: 2,
              numoutlets: 1,
              patching_rect: [20, 40, 52, 22],
            },
          },
        ],
        lines: [],
      },
    }),
  );
  const p = await inspectProject(patch);
  const h = await handoff(rig, p);
  const sent = revised(patch, h.actions[2].prepare(0, 41).data);
  const proof = await reviewReturn(rig, sent, [patch], p);
  expect(proof.report.differences).toBe(2);
  const restored = await unpackProject(await packageProject(p, sent, proof));
  expect(restored.backup).toBeUndefined();
  expect(await restored.returned!.text()).toEqual(await patch.text());
  expect(JSON.parse(await restored.sent.text()).patcher.boxes[0].box).toMatchObject({
    text: '41',
    patching_rect: [64, 64, 52, 22],
  });
});

it('protects the original, the revision and generated Text DAT on reopen', async () => {
  const p = await inspectProject(file('Wall.toe', 'opaque binary'));
  const sent = fresh(rig, p);
  const pkg = await packageProject(p, sent);
  const recovered = await unpackProject(pkg);
  expect(await recovered.sent.text()).toBe(await sent.text());
  expect(await compareFiles(createShow('blank'), sent, recovered.sent)).toMatchObject({
    expected: 33,
    differences: 0,
  });
  for (const field of ['studio.tsv', 'original.toe', 'oa_bridge.py', 'Read me.txt']) {
    const files = unzipSync(pkg);
    files[field][0] ^= 1;
    await expect(unpackProject(zipSync(files, { level: 0 }))).rejects.toThrow();
  }
  expect(() =>
    unpackProject(zipSync({ ...unzipSync(pkg), '../bad': strToU8('data') }, { level: 0 })),
  ).toThrow();
  await expect(packageProject(p, sequence)).rejects.toThrow();
});

it('packages the original REAPER project and a separate marker revision and compares region-aware records', async () => {
  const original = file('Song.rpp', exportReaper(rig)),
    p = await inspectProject(original);
  const next = structuredClone(rig);
  next.cues[1].time += 0.25;
  const input = await handoff(next, p);
  const copy = revised(input.original, input.actions[0].prepare().data);
  const result = await compareFiles(next, copy, original, p);
  expect(result.differences).toBe(1);
  expect(result.issues[0]).toContain('Marker 2');
  expect((await unpackProject(await packageProject(p, copy))).sent.name).toBe('Song - Studio.rpp');
});

it('offers a combined cue and patch revision for an Eos project while retaining the opaque source', async () => {
  const p = await inspectProject(file('Theatre.esf', 'unread legacy project'));
  const csv = file(
    'Console.csv',
    'START_TARGETS\nTARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL\n1,1,1,,Old\nEND_TARGETS\nSTART_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n1,Dimmer,1/7\nEND_CHANNELS\n',
  );
  const show = createShow('blank');
  show.fixtures = [
    fixture('spot', 'truss', 0.4, 0.5, 0.2, { profile: 'dimmer', dmxUniverse: 3, dmxChannel: 7 }),
  ];
  const data = await handoff(show, p, csv);
  expect(data.actions.length).toBeGreaterThanOrEqual(3);
  const revision = data.actions.at(-1)!.prepare();
  expect(strFromU8(revision.data)).toContain('3/7');
  expect(strFromU8(revision.data)).toContain(show.cues[0].name);
  expect((await compareFiles(show, csv, revised(csv, revision.data), p)).differences).toBe(2);
});
