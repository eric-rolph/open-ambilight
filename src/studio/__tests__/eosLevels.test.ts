import { expect, it } from 'vitest';
import { scanEosLevels, saveEosLevels } from '../eosLevels';
import { scanDesk, reviewDesk } from '../deskExchange';
import { buildPatch } from '../patch';
import { productionNightfall } from '../nightfallRig';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
const fields =
  'TARGET_TYPE,TARGET_TYPE_AS_TEXT,TARGET_LIST_NUMBER,TARGET_ID,TARGET_PART_NUMBER,CHANNEL,PARAMETER_TYPE,PARAMETER_TYPE_AS_TEXT,LEVEL,LEVEL_REFERENCE_TYPE,LEVEL_REFERENCE_TYPE_AS_TEXT,LEVEL_REFERENCE_LIST_NUMBER,LEVEL_REFERENCE_ID,FADE_TIME,DELAY_TIME,MARK_CUE,TRACK_TYPE,EFFECT';
const targetFields =
  'TARGET_TYPE,TARGET_TYPE_AS_TEXT,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,EFFECTS,CUE_NOTES';
const parent = '2,Sub,,1,,Key,,';
const literal = '2,Sub,,1,,2,1,Intens,47.1234,,,,,0,0,,,';
const levels = (body: string, h = fields) => 'START_LEVELS\r\n' + h + '\r\n' + body + '\r\r\nEND_LEVELS\n';
const targets = (body: string, h = targetFields) => 'START_TARGETS\n' + h + '\n' + body + '\nEND_TARGETS\n';
const csv = (rows: string, parents = parent) => bytes(levels(rows) + targets(parents));
const patch = 'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n1,Dimmer,1\n2,Dimmer,2\nEND_CHANNELS\n';

it('edits all 400 literal intensities independently while preserving the complete Nightfall patch', () => {
  const show = productionNightfall(false, 'redrocks'),
    before = buildPatch(show.fixtures);
  const channels = before.rows.map(({ fixture: f, channels }, i) => {
    const start = (f.dmxUniverse - 1) * 512 + f.dmxChannel;
    return [i + 1, f.profile, start + '<' + (start + channels - 1)].join(',');
  });
  const body = (invert: boolean) =>
    channels
      .map((_, i) =>
        [
          '4',
          'Preset',
          '',
          '1',
          '',
          i + 1,
          '1',
          'Intens',
          (((invert ? 399 - i : i) / 399) * 100).toFixed(4),
          '',
          '',
          '',
          '',
          '0',
          '0',
          '',
          '',
          '',
        ].join(','),
      )
      .join('\r\n');
  const file = (invert: boolean) =>
    bytes(
      targets('4,Preset,,1,,House,,') +
        levels(body(invert)) +
        'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n' +
        channels.join('\n') +
        '\nEND_CHANNELS\n',
    );
  const original = file(false),
    scan = scanEosLevels(original)!;
  expect(scan.hasPatch).toBe(true);
  const [look] = scan.looks;
  expect(look).toMatchObject({ id: 'Preset 1', kind: 'Preset', number: '1', name: 'House' });
  expect(look.levels).toHaveLength(400);
  expect(look.levels[0]).toEqual({ channel: 1, value: 0 });
  expect(look.levels.at(-1)).toEqual({ channel: 400, value: 1 });
  expect(saveEosLevels(original, look.id, look.levels)).toEqual(original);
  const revised = saveEosLevels(
    original,
    look.id,
    look.levels.map((l) => ({ ...l, value: 1 - l.value })).reverse(),
  );
  expect(revised).toEqual(file(true));
  expect(scanDesk(revised).rows).toBe(400);
  expect(reviewDesk(show, revised).changed).toBe(0);
  expect(before.universes.length).toBe(101);
  expect(before.pixels).toBe(9600);
});

it('preserves mixed endings, opaque sections, column order, quoted numeric padding and unrelated looks', () => {
  const header = fields.split(',');
  header.splice(8, 1);
  header.unshift('LEVEL');
  const file =
    '\ufeff' +
    levels(
      '" 47.1234 ",2,Sub,,1,,2,1,Intens,,,,,0,0,,,\r\n0,4,Preset,,1,,1,1,Intens,,,,,0,0,,,',
      header.join(','),
    ) +
    targets('4,Preset,,1,,Blackout,,\r\n2,Sub,,1,,"Fill ""1"", right",,"House\nhold"') +
    'START_SHOWCONTROL\r\nLABEL,TIME_ADDRESS\r\nOther,00:04:30:00\r\nEND_SHOWCONTROL';
  const source = bytes(file),
    results = scanEosLevels(source)!;
  expect(results.looks).toEqual([
    {
      id: 'Sub 1',
      name: 'Fill "1", right',
      kind: 'Sub',
      number: '1',
      notes: 'House\nhold',
      levels: [{ channel: 2, value: 0.471234 }],
    },
    { id: 'Preset 1', name: 'Blackout', kind: 'Preset', number: '1', levels: [{ channel: 1, value: 0 }] },
  ]);
  const revised = saveEosLevels(source, 'Sub 1', [{ channel: 2, value: 0.1234567 }]);
  expect(text(revised)).toBe(file.replace('47.1234', '12.3457'));
  expect(scanEosLevels(revised)!.looks[0].levels).toEqual([{ channel: 2, value: 0.123457 }]);
});

it('blocks a whole effect-driven sub even when the other intensity rows are ordinary', () => {
  const file = csv(
    literal + '\n2,Sub,,30,,2,1,Intens,80.0000,,,,,0,0,,,\n2,Sub,,30,,3,1,Intens,0.0000,,,,,0,0,,,401.00',
    parent + '\n2,Sub,,30,,Red Flash,,',
  );
  const { looks, warnings } = scanEosLevels(file)!;
  expect(looks[0].levels.length).toBe(1);
  expect(looks[1].levels).toEqual([]);
  expect(looks[1].reason).toMatch(/effects/);
  expect(warnings.join(' ')).toContain('1 of 2');
  expect(() => saveEosLevels(file, 'Sub 30', [])).toThrow(/effects/);
  expect(text(saveEosLevels(file, 'Sub 1', [{ channel: 2, value: 1 }]))).toBe(
    text(file).replace('47.1234', '100.0000'),
  );
});

it('requires explicit whole channel coverage for a cue and never fills a missing channel from another cue', () => {
  const parents = targets('1,Cue,2,0.8,,Top,,\n1,Cue,1,0.8,,Doors,,');
  const two = '1,Cue,2,0.8,,2,1,Intens,60,,,,,0,0,,,';
  const one = two.replace(',,2,1', ',,1,1').replace('60', '0');
  const all = levels(two + '\n' + one + '\n' + two.replace('Cue,2', 'Cue,1'));
  const source = bytes(all + patch + parents);
  const { looks, warnings } = scanEosLevels(source)!;
  expect(looks[0]).toMatchObject({
    id: 'Cue 2/0.8',
    kind: 'Cue',
    number: '2/0.8',
    name: 'Top',
    levels: [
      { channel: 2, value: 0.6 },
      { channel: 1, value: 0 },
    ],
  });
  expect(looks[1]).toMatchObject({ id: 'Cue 1/0.8', levels: [] });
  expect(looks[1].reason).toMatch(/Tracking/);
  expect(warnings.join(' ')).toMatch(/track forward/);
  expect(scanEosLevels(bytes(all + parents))!.looks.every((l) => l.reason)).toBe(true);
  expect(
    text(
      saveEosLevels(source, 'Cue 2/0.8', [
        { channel: 1, value: 0 },
        { channel: 2, value: 0.5 },
      ]),
    ),
  ).toBe(text(source).replace('60', '50.0000'));
});

it.each([
  ['TARGET_PART_NUMBER', '1'],
  ['CHANNEL', '2.1'],
  ['CHANNEL', '0'],
  ['PARAMETER_TYPE', '2'],
  ['PARAMETER_TYPE_AS_TEXT', 'Red'],
  ['LEVEL', ''],
  ['LEVEL', '-1'],
  ['LEVEL', '100.0001'],
  ['LEVEL', '12.12345'],
  ['LEVEL', 'FL'],
  ['LEVEL', '1e1'],
  ['LEVEL', '=3'],
  ['LEVEL_REFERENCE_TYPE', '4'],
  ['LEVEL_REFERENCE_TYPE_AS_TEXT', 'Intensity_Palette'],
  ['LEVEL_REFERENCE_LIST_NUMBER', '1'],
  ['LEVEL_REFERENCE_ID', '15'],
  ['FADE_TIME', '1.5'],
  ['DELAY_TIME', '0.2'],
  ['MARK_CUE', '1'],
  ['TRACK_TYPE', 'T'],
  ['EFFECT', '401.00'],
  ['TARGET_TYPE_AS_TEXT', 'Preset'],
])('refuses unsupported %s %s without exposing a partial look', (field, value) => {
  const row = literal.split(',');
  row[fields.split(',').indexOf(field)] = value;
  const source = csv(literal.replace(',,2,1', ',,1,1') + '\r\n' + row.join(','));
  const [look] = scanEosLevels(source)!.looks;
  expect(look.reason).toBeTruthy();
  expect(look.levels).toEqual([]);
  expect(() => saveEosLevels(source, look.id, [])).toThrow();
});

it.each([
  csv(literal + '\n' + literal),
  csv(literal, parent + '\n' + parent),
  csv(literal, parent + '\n2,Sub,,1,2,Part,,'),
  csv(literal, '2,Sub,,1,,Key,401,'),
  csv(literal.slice(0, -1)),
  csv(literal + ',unknown'),
  bytes(levels(literal)),
  bytes(levels(literal) + targets(parent) + patch.replace('2,Dimmer', '1,Dimmer')),
  bytes(levels(literal) + targets(parent) + patch.replace('2,Dimmer', '3,Dimmer')),
  bytes(levels(literal + ',Macro', fields + ',OTHER') + targets(parent)),
])('holds incomplete, unrecognized, duplicate or ambiguous look %#', (source) => {
  const [look] = scanEosLevels(source)!.looks;
  expect(look.reason).toBeTruthy();
  expect(look.levels).toEqual([]);
  expect(() => saveEosLevels(source, look.id, [])).toThrow();
});

it.each([
  levels(literal).replace('END_LEVELS', ''),
  levels(literal) + levels(literal),
  levels(literal, fields.replace('TRACK_TYPE', 'UNKNOWN')),
  levels(literal, fields + ',CHANNEL'),
  levels(literal) + targets(parent) + '1,Cue,1,1,,Demo,,',
  levels(literal.replace('2,Sub', '4,Sub').replace(',,1,,', ',,-1,,')),
  levels(literal.replace('2,Sub', '5,Sub')),
  levels(literal.replace('2,Sub,,1', '2,Sub,1,1')),
  levels(literal.replace('2,Sub', '02,Sub')),
])('rejects ambiguous section, identity or missing safety data %#', (content) => {
  expect(() => scanEosLevels(bytes(content))).toThrow();
});

it('leaves cue metadata, patch and other target categories on their own paths', () => {
  expect(scanEosLevels(bytes(patch + targets(parent)))).toBeUndefined();
  expect(scanEosLevels(bytes(levels(literal.replace('2,Sub', '5,Group'))))).toBeUndefined();
});

it.each(['latin', 'utf-16le', 'utf-16be'])(
  'edits literal intensities without changing %s encoding',
  (format) => {
    const convert = (s: string) => {
      if (format === 'latin') return Uint8Array.from(s, (c) => c.charCodeAt(0));
      const out = new Uint8Array((s.length + 1) * 2),
        view = new DataView(out.buffer);
      const str = '\ufeff' + s;
      for (let i = 0; i < str.length; i++) view.setUint16(i * 2, str.charCodeAt(i), format === 'utf-16le');
      return out;
    };
    const file = levels(literal) + targets(parent.replace('Key', 'Café'));
    const save = saveEosLevels(convert(file), 'Sub 1', [{ channel: 2, value: 1 }]);
    expect(save).toEqual(convert(file.replace('47.1234', '100.0000')));
  },
);

it('requires the same complete channel set with no duplicate edits and finite normalized values', () => {
  const source = csv(literal + '\n' + literal.replace(',,2,1', ',,3,1'));
  const [a, b] = scanEosLevels(source)!.looks[0].levels;
  for (const edits of [
    [a],
    [a, a],
    [a, { ...b, channel: 4 }],
    ...[NaN, -0.01, 1.001, Infinity].map((value) => [a, { ...b, value }]),
  ])
    expect(() => saveEosLevels(source, 'Sub 1', edits)).toThrow();
  expect(() => saveEosLevels(source, 'Preset 1', [a, b])).toThrow();
});
