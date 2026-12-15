import { expect, it } from 'vitest';
import { scanEosTargets, reviewEosTargets, saveEosTargets } from '../eosTargets';
import { scanDesk, reviewDesk, saveDesk } from '../deskExchange';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import { buildPatch } from '../patch';
import { validateCueStack } from '../model';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const header =
  'TARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,CUE_NOTES,TIME_DATA,DURATION,FOLLOW';
const csv = (body: string, fields = header) =>
  'START_TARGETS\r\n' + fields + '\r\n' + body + '\r\r\nEND_TARGETS\r\n';
function stack(n: number) {
  const s = createShow('blank');
  s.cues = s.cues
    .slice(0, n)
    .map((c, i) => ({ ...c, fade: i + 1, notes: '', transition: undefined, trigger: undefined }));
  return s;
}

it('keeps Nightfall lighting and cue identities while both cue and patch edits survive either copy order', () => {
  const s = productionNightfall(false, 'redrocks');
  const patch = buildPatch(s.fixtures);
  expect(s.fixtures).toHaveLength(400);
  expect(s.cues).toHaveLength(32);
  const labelsOnly = s.cues
    .map((c, i) => '1,1,' + (i + 1) + ',,Call ' + (i + 1) + ',Rehearsal,1,1,')
    .reverse()
    .join('\r\n');
  const channels = patch.rows.map(({ fixture: f, channels }, i) => {
    const start = f.dmxUniverse * 512 + f.dmxChannel;
    return [i + 1, f.profile, start + '<' + (start + channels - 1)].join(',');
  });
  const file = bytes(
    '\ufeff' +
      csv(labelsOnly) +
      'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n' +
      channels.join('\n') +
      '\nEND_CHANNELS\n',
  );
  expect(scanEosTargets(file)).toMatchObject({ hasPatch: true, count: 32 });
  expect(scanDesk(file).rows).toBe(400);
  const result = reviewEosTargets(s, file);
  expect(result.changed).toBe(32);
  expect(result.show.cues).toEqual(
    s.cues.map((c, i) => ({ ...c, name: 'Call ' + (i + 1), notes: 'Rehearsal' })),
  );
  expect(result.show.fixtures).toBe(s.fixtures);
  expect(result.show.effects).toBe(s.effects);
  expect(result.show.set).toBe(s.set);
  validateCueStack(result.show);
  expect(saveEosTargets(result.show, file)).toEqual(file);
  const copy = saveEosTargets(s, file);
  expect(reviewEosTargets(result.show, copy).show).toEqual(s);
  expect(reviewDesk(s, copy).changed).toBe(400);
  const both = saveDesk(s, copy);
  expect(saveEosTargets(s, saveDesk(s, file))).toEqual(both);
  expect(reviewDesk(s, both).changed).toBe(0);
  expect(reviewEosTargets(s, both).changed).toBe(0);
});

it('pairs fractional Eos IDs only with an explicit, equal-length file order selection', () => {
  const s = stack(3);
  const rows = '15,,1,,Music,,,,\n1,1,0.10,,Front,Check,1.25,1.25,\n1,1,0.8,,Doors,,2,2,\n1,1,1,,Top,,4,4,';
  const file = bytes(csv(rows));
  const scan = scanEosTargets(file)!;
  expect(scan.count).toBe(3);
  for (const f of [reviewEosTargets, saveEosTargets]) {
    expect(() => f(s, file)).toThrow(/By row order/);
    expect(() => f(stack(4), file, scan.tracks[2].name)).toThrow(/one Eos parent/);
    expect(() => f(s, file, 'unknown')).toThrow(/Choose/);
  }
  const names = reviewEosTargets(s, file, scan.tracks[2].name);
  expect(names.show.cues.map((c) => [c.name, c.fade])).toEqual([
    ['Front', 1],
    ['Doors', 2],
    ['Top', 3],
  ]);
  const all = reviewEosTargets(s, file, scan.tracks[3].name);
  expect(all.show.cues.map((c) => [c.name, c.fade])).toEqual([
    ['Front', 1.25],
    ['Doors', 2],
    ['Top', 4],
  ]);
  expect(all.preview.map((c) => c.name)).toEqual(['Eos 1/0.10', 'Eos 1/0.8', 'Eos 1/1']);
  expect(saveEosTargets(all.show, file, scan.tracks[3].name)).toEqual(file);
});

it('edits just the selected list, preserving cue parts, levels, opaque fields, quoted text and mixed line endings', () => {
  const s = stack(1);
  s.cues[0].name = 'Stage "right", hold';
  s.cues[0].notes = 'Before\r\nAct 2';
  const labels =
    'LABEL,TARGET_ID,CUE_NOTES,TARGET_LIST_NUMBER,TARGET_TYPE,PART_NUMBER,TARGET_DCID,SCENE_TEXT,EXTERNAL_LINKS';
  const file =
    '\ufeffSTART_LEVELS\nCHANNEL\n3\nEND_LEVELS\n' +
    csv(
      'Other,1,,3,1,,X,Intro,\r\n"House"  ,1,   ,2,1,,Y,"First, second",A\nPart,1,See also,2,1,1,Y,,',
      labels,
    );
  const [first, second] = scanEosTargets(bytes(file))!.tracks;
  expect(reviewEosTargets(s, bytes(file), first.name).show.cues[0].name).toBe('Other');
  const edited = saveEosTargets(s, bytes(file), second.name);
  expect(text(edited)).toBe(
    file.replace('"House"  ,1,   ,', '"Stage ""right"", hold"  ,1,"Before\r\nAct 2",'),
  );
  expect(reviewEosTargets(s, edited, second.name).changed).toBe(0);
});

it('preserves destination text for empty incoming values in either direction', () => {
  const s = stack(1);
  s.cues[0].notes = 'House';
  const blank = bytes(csv('1,1,1,,,,1,1,'));
  expect(reviewEosTargets(s, blank).changed).toBe(0);
  expect(text(saveEosTargets(s, blank))).toBe(csv('1,1,1,,Intro,House,1,1,'));
  const noNotes = stack(1),
    file = bytes(csv('1,1,1,,Intro,Test,1,1,'));
  expect(saveEosTargets(noNotes, file)).toEqual(file);
  expect(reviewEosTargets(noNotes, file).show.cues[0].notes).toBe('Test');
});

it('requires explicit opt-in to simple fades, updating both matching cells without retiming cues', () => {
  const s = stack(3);
  s.cues[0].fade = 1.25;
  s.cues[1].fade = 0.065;
  s.cues[2].transition = { parts: [] };
  const file = bytes(csv('1,1,1,,Intro,,"2.5",2.50,\n1,1,2,,Verse,,2,2,\n1,1,3,,Build,,2,2,'));
  expect(saveEosTargets(s, file)).toEqual(file);
  const opt = scanEosTargets(file)!.tracks[1].name;
  expect(text(saveEosTargets(s, file, opt))).toBe(text(file).replace('"2.5",2.50', '"1.25",1.25'));
  const review = reviewEosTargets(s, file, opt);
  expect(review.warnings.join(' ')).toMatch(/2 Studio fades/);
  expect(review.show.cues).toEqual([{ ...s.cues[0], fade: 2.5 }, s.cues[1], s.cues[2]]);
});
it.each([
  csv('1,1,1,,Intro,,1,1,F3'),
  csv('1,1,1,,Intro,,1,1,\n1,1,1,1,Extra,,1,1,'),
  csv('1,1,1,,Intro,,1,1,,2', header + ',BEAM_TIME'),
  csv('1,1,1,,Intro,,1,1.5,'),
  csv('1,1,1,,Intro,,M,M,'),
  csv('1,1,1,,Intro,,1,1,') + 'START_LEVELS\nCHANNEL\n1\nEND_LEVELS',
])('keeps complex fade data opaque %#', (file) => {
  expect(scanEosTargets(bytes(file))!.tracks).toHaveLength(1);
  expect(saveEosTargets(stack(1), bytes(file))).toEqual(bytes(file));
});

it.each(['latin', 'utf-16le', 'utf-16be'])(
  'keeps %s source encoding and rejects unrepresentable edits',
  (format) => {
    const convert = (str: string) => {
      if (format === 'latin') return Uint8Array.from(str, (c) => c.charCodeAt(0));
      const data = new Uint8Array((str.length + 1) * 2),
        view = new DataView(data.buffer);
      str = '\ufeff' + str;
      for (let i = 0; i < str.length; i++) view.setUint16(i * 2, str.charCodeAt(i), format === 'utf-16le');
      return data;
    };
    const s = stack(1);
    const file = csv('1,1,1,,Café,,1,1,');
    s.cues[0].name = 'Süd';
    expect(reviewEosTargets(s, convert(file)).show.cues[0].name).toBe('Café');
    expect(saveEosTargets(s, convert(file))).toEqual(convert(file.replace('Café', 'Süd')));
    s.cues[0].name = '開場';
    if (format === 'latin') expect(() => saveEosTargets(s, convert(file))).toThrow(/Latin-1/);
    else expect(saveEosTargets(s, convert(file))).toEqual(convert(file.replace('Café', '開場')));
  },
);

it('rejects a Latin-1 edit that would silently reopen as UTF-8', () => {
  const s = stack(1);
  const file = csv('1,1,1,,Café,,1,1,');
  const latin = Uint8Array.from(file, (c) => c.charCodeAt(0));
  s.cues[0].name = '\u00c3\u00a9';
  expect(() => saveEosTargets(s, latin)).toThrow(/encoding/i);
  const utf8 = saveEosTargets(s, bytes(file));
  expect(reviewEosTargets(s, utf8).changed).toBe(0);
});

it('leaves patch and non-cue exports for the patch adapter', () => {
  expect(
    scanEosTargets(bytes(csv('2,,2,,Sub,,,,') + 'START_CHANNELS\nCHANNEL\n1\nEND_CHANNELS')),
  ).toBeUndefined();
  expect(scanEosTargets(bytes('OTHER,SECTION'))).toBeUndefined();
});

it.each([
  csv('1,1,1,,Call,,,,\n1,1,1.00,,Second,,,,'),
  csv('1,1,1,,Call,,,,') + csv('1,1,2,,Call,,,,'),
  csv('1,1,1,,Call,,,,').replace('END_TARGETS', ''),
  csv('1,1,1,,Call,,,,', header + ',LABEL'),
  csv('1,1,1,,Call,,,,', header.replace('PART_NUMBER', 'OTHER')),
  csv('1,1,1,,Call,,,,,Sub', header + ',TARGET_TYPE_AS_TEXT'),
  csv('2,1,1,,Call,,,,,Cue', header + ',TARGET_TYPE_AS_TEXT'),
  csv('1,1,1,,Call,,,,\nSTART_LEVELS\nEND_LEVELS'),
  csv('1,1,1,,Call'),
  csv('1,1,1e0,,Call,,,,'),
  csv('1,1,1,,"Call,,,,'),
  csv('1,1,1,,' + 'A'.repeat(257) + ',,,,'),
  csv('1,1,1,,Name,' + 'B'.repeat(4001) + ',,,'),
])('fails closed on ambiguous, malformed or oversized metadata %#', (file) => {
  for (const f of [reviewEosTargets, saveEosTargets]) expect(() => f(stack(1), bytes(file))).toThrow();
});

it('does not introduce spreadsheet formulas in a saved copy', () => {
  const s = stack(1);
  for (const name of ['=A1', ' @test', '+a', '－3']) {
    s.cues[0].name = name;
    expect(() => saveEosTargets(s, bytes(csv('1,1,1,,House,,,,')))).toThrow(/spreadsheet/);
  }
});
