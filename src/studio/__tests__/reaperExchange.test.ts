import { expect, it } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { exportReaper, relinkReaper, reviewReaper, saveReaper, scanReaper } from '../reaperExchange';

const bytes = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const template = (body: string) => bytes('\ufeff<REAPER_PROJECT 0.1 "7.x" 123\r\n' + body + '\r\n>\r\n');
const show = productionNightfall(false, 'redrocks');
const shifted = { ...show, cues: show.cues.map((c) => ({ ...c, time: c.time * 0.99 })) };

it('authors an independently editable Nightfall project and recovers the entire 400-fixture show', () => {
  expect(show.fixtures).toHaveLength(400);
  const raw = exportReaper(show);
  expect(scanReaper(raw)).toMatchObject({ count: 32, regions: 0 });
  expect(decode(raw)).toContain('  MARKER 1 0 "[OA 1] First light" 0 0 1 R\r\n');
  expect(decode(raw)).not.toMatch(/SOURCE|<TRACK|FXCHAIN|ROUTING/);
  expect(saveReaper(show, raw)).toEqual(raw);
  const result = reviewReaper(shifted, raw);
  expect(result.rows).toBe(32);
  expect(result.changed).toBe(31);
  expect(result.show).toEqual(show);
  expect(result.show.effects).toBe(show.effects);
  expect(result.show.fixtures).toBe(show.fixtures);
  const revised = saveReaper(shifted, raw);
  expect(reviewReaper(show, revised).show).toEqual(shifted);
  expect(saveReaper(show, revised)).toEqual(raw);
});

it('changes only one time field, preserving UTF-8 BOM, CRLF, GUIDs, ambiguous regions, plug-in state and opaque data', () => {
  const one = { ...show, cues: show.cues.slice(0, 2) };
  const project = template(
    [
      '  <NOTES 0 2',
      '    | > MARKER 9 5 "First light" 0',
      '  >',
      '  LOCK 8',
      '  PROJOFFS 3600 0 0',
      '  TEMPO 95 4 4',
      '  MARKER 9 0 "First light" 0 0 1 R',
      '  MARKER 9 0 "First light" 1 3 1 B {GUID}',
      "  MARKER 24\t8.000 'Glass strings' 0 16711680 1 B {A-GUID} 0",
      '  MARKER 9 11 "" 1 3 1 B',
      '  MARKER 34 34 !40757 0 0 1 R',
      '  <TRACK {B}',
      '    NAME "雪景 — été"',
      '    <ITEM',
      '      PLAYRATE 1.2 0',
      '      MARKER 24 8 "Glass strings" 0',
      '    >',
      '    <FXCHAIN',
      '      <VST "Test"',
      '        AQIDBAXY',
      '      >',
      '    >',
      '  >',
    ].join('\r\n'),
  );
  const preview = reviewReaper(one, project);
  expect(preview.rows).toBe(2);
  expect(preview.changed).toBe(1);
  expect(preview.warnings.join(' ')).toMatch(/ruler offset/);
  expect(preview.show.cues[1].time).toBe(8);
  expect(scanReaper(project)).toMatchObject({ count: 3, regions: 1 });
  const saved = saveReaper(one, project);
  expect(decode(saved)).toEqual(decode(project).replace('\t8.000 ', '\t' + one.cues[1].time + ' '));
  expect(decode(saveReaper(preview.show, saved))).toEqual(decode(project).replace('\t8.000 ', '\t8 '));
});

it('replaces a missing cue and retains REAPER 7.86 ruler lanes, GUIDs and a region sharing point ID 1', () => {
  const three = { ...show, cues: show.cues.slice(0, 3) };
  const project = template(
    [
      '  RULERLANE 1 4 "" 0 -1 0',
      '  RULERLANE 2 8 "" 0 -1 0',
      '  MARKER 1 0 "[OA 1] First light" 0 0 1 R {9C4F05B6-1BCD-4D61-9215-8D4227E315D9} 0 2',
      '  MARKER 1 6 Reference 1 29500250 1 R {9C953EC0-0B57-4947-9006-11BB2CFF5702} 0 1',
      '  MARKER 1 10 "" 1',
      '  MARKER 2 8 "[OA 2] Glass strings" 0 0 1 R {2C514228-421E-4F5F-9337-0439BD9B3A82} 0 2',
      '  MARKER 71 12.5 "Spot check" 0 29500250 1 R {A8786E06-D9E2-4076-8843-DB45FFCE32AE} 0 2',
      '  <TRACK',
      '    NAME "Clock check"',
      '    <ITEM',
      '      <SOURCE WAVE',
      '        FILE "silence.wav"',
      '      >',
      '    >',
      '  >',
    ].join('\r\n'),
  );
  expect(reviewReaper(three, project)).toMatchObject({ rows: 2, changed: 1 });
  const saved = saveReaper(three, project);
  expect(decode(saved)).toEqual(
    decode(project)
      .replace('MARKER 2 8 ', 'MARKER 2 ' + three.cues[1].time + ' ')
      .replace('  <TRACK', '  MARKER 72 ' + three.cues[2].time + ' "[OA 3] The pulse" 0 0 1 R\r\n  <TRACK'),
  );
  expect(scanReaper(saved)).toMatchObject({ count: 4, regions: 1 });
  expect(reviewReaper(three, saved)).toMatchObject({ rows: 3, changed: 0 });
  expect(saveReaper(three, saved)).toEqual(saved);
});

it('safely quotes Unicode cue names, rejects unrepresentable values and keeps a leading action marker neutral', () => {
  const given = (name: string) => ({ ...show, cues: [{ ...show.cues[0], name }] });
  for (const name of [
    '!40757',
    'A "glint" — ☀',
    "It's `cool`",
    'An "early" artist’s cue',
    'It’s a \'live\' "take"',
  ]) {
    const s = given(name);
    const out = exportReaper(s);
    expect(decode(out)).toContain('[OA 1] ' + name);
    expect(reviewReaper(s, out).changed).toBe(0);
  }
  for (const name of ['Break\n>', 'Angle\tshift', '"\'`', '\ud800', '\u2028', 'Stage\u0000'])
    expect(() => exportReaper(given(name))).toThrow();
});
it('inserts before tracks, ignores item markers and chooses unused IDs across markers and regions', () => {
  const input = template(
    '  MARKER 73 0 "Region" 1\n  MARKER 73 4 "" 1\n  <TRACK\n    MARKER 1 10 "[OA 1]" 0\n  >',
  );
  expect(() => reviewReaper(show, input)).toThrow(/No matching/);
  const text = decode(saveReaper(show, input));
  expect(text).toContain('MARKER 74 0 "[OA 1] First light"');
  expect(text.indexOf('[OA 32]')).toBeLessThan(text.indexOf('<TRACK'));
  expect(text.replace(/^  MARKER \d+ [^ ]+ "\[OA .*?\r\n/gm, '')).toEqual(decode(input));
});

it.each([
  'MARKER 1 2 unclosed "name"',
  'MARKER 1 0 "bad 0',
  'MARKER 1 NaN "First light" 0',
  'MARKER 1 Infinity "First light" 0',
  'MARKER 1 1e999 "First light" 0',
  'MARKER 1 4 "Bad" 1',
  'MARKER 1 1 "" 0\nMARKER 1 2 "" 0',
  'PLAYRATE 0.95 0 0.25 4',
  '<MASTERPLAYSPEEDENV\n PT 0 1\n>',
  'LOCK 8\nLOCK 9',
  '<TRACK\n',
  '>\n<REAPER_PROJECT 0.1',
  '<TRACK\n'.repeat(130) + '>\n'.repeat(130),
])('rejects ambiguous project records and unsafe time mappings %#', (body) => {
  expect(() => scanReaper(template(body))).toThrow();
});
it('bounds file and marker counts and rejects foreign and malformed content', () => {
  for (const invalid of [
    new Uint8Array(16 * 1024 * 1024 + 1),
    new Uint8Array([0xff]),
    bytes('<TRACK\n>\n'),
    template('x\0y'),
    template(Array.from({ length: 8193 }, (_, i) => 'MARKER ' + i + ' 0 "" 0').join('\n')),
  ])
    expect(() => scanReaper(invalid)).toThrow();
});
it.each(['[OA 0]', '[OA 40]', '[OA -9]', '[OA 04]'])('stops stale or malformed numbering %s', (name) => {
  expect(() => saveReaper(show, template('MARKER 1 1 "' + name + '" 0'))).toThrow();
});
it('rejects duplicate cue matches, invalid ordering, staleness and unauthorized moves', () => {
  const repeated = { ...show, cues: show.cues.map((c) => ({ ...c, name: 'Same' })) };
  expect(() => reviewReaper(repeated, template('MARKER 0 0 Same 0'))).toThrow(/ambiguous/);
  expect(() => reviewReaper(show, template('MARKER 1 0 "First light" 0\nMARKER 2 0 "[OA 1]" 0'))).toThrow(
    /duplicate/,
  );
  expect(() => reviewReaper(show, template('MARKER 1 21 "[OA 2]" 0'))).toThrow();
  expect(() => reviewReaper(show, template('MARKER 1 1 "[OA 1]" 0'))).toThrow();
  expect(() => reviewReaper(show, template('MARKER 1 240 "[OA 32]" 0'))).toThrow();
  expect(() => saveReaper(show, template('MARKER 3 0 !123 0'))).toThrow(/unrelated/);
  expect(() => saveReaper(show, template('MARKER 1 7 "[OA 2]" 2'))).toThrow(/special/);
  expect(() => saveReaper(show, template('MARKER 2147483647 7 "" 0'))).toThrow(/No free/);
  const locked = template('LOCK 16392\nMARKER 7 7 "[OA 2] Old name" 0');
  expect(reviewReaper(show, locked).warnings.join(' ')).toMatch(/label differs/);
  expect(() => saveReaper(show, locked)).toThrow(/Unlock/);
});

const arrangement = template(
  [
    '  <TEMPOENVEX',
    '    PT 0 120 1 262148',
    '    PT 4 120 1 262147',
    '  >',
    '  <TRACK',
    '    AUXRECV 1 0 0.5 0.5',
    '    <ITEM',
    '      <SOURCE WAVE',
    '        FILE "Bass.wav" 0',
    '      >',
    '      <SOURCE WAVE',
    "        FILE 'Bass.wav'",
    '      >',
    '      <SOURCE WAVE',
    '        FILE Pad.WAV',
    '      >',
    '      <SOURCE MIDI',
    '        FILE "Bass.wav"',
    '      >',
    '    >',
    '    <FXCHAIN',
    '      FILE "Bass.wav"',
    '    >',
    '  >',
  ].join('\r\n'),
);

it('edits only direct WAVE references and preserves routing, timing, opaque files and the original', () => {
  const original = decode(arrangement);
  const scan = scanReaper(arrangement);
  expect(scan).toMatchObject({
    tracks: 1,
    receives: 1,
    waves: [
      { path: 'Bass.wav', uses: 2 },
      { path: 'Pad.WAV', uses: 1 },
    ],
  });
  expect(scan.warnings.join()).toContain('2 tempo or meter points');
  const next = relinkReaper(
    arrangement,
    new Map([
      ['Bass.wav', 'Pad.WAV'],
      ['Pad.WAV', 'Takes/弦 01.wav'],
    ]),
  );
  expect(decode(next)).toBe(
    original
      .replace('FILE Pad.WAV', 'FILE "Takes/弦 01.wav"')
      .replace('FILE "Bass.wav" 0', 'FILE "Pad.WAV" 0')
      .replace("FILE 'Bass.wav'", 'FILE "Pad.WAV"'),
  );
  expect(decode(arrangement)).toBe(original);
  expect(relinkReaper(arrangement, new Map([['Bass.wav', 'Bass.wav']]))).toEqual(arrangement);
  expect(() => relinkReaper(arrangement, new Map([['unknown.wav', 'x.wav']]))).toThrow(/no longer/);
  expect(() => scanReaper(bytes('<REAPER_PROJECT 9.9\n>'))).toThrow(/header/);
});

it.each([
  '',
  '/song.wav',
  'C:/song.wav',
  '\\\\server\\share.wav',
  '../a.wav',
  'sub\\..\\x.wav',
  'https://site/test.wav',
  'subfolder//x.wav',
  'file.wav:other.wav',
  'CON.wav',
  'sub/NUL./take.wav',
  'file.wav\n>.wav',
  'file.wav" other.wav',
  'song.mid',
  '.. /song.wav',
  'sub/\u202efile.wav',
])('refuses an unsafe or incompatible WAV destination %#', (target) => {
  expect(() => relinkReaper(arrangement, new Map([['Bass.wav', target]]))).toThrow(/relative/);
});
