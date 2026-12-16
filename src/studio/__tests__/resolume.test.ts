import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { videoCallsCsv } from '../exchange';
import { validateVideoCall } from '../model';
import { productionNightfall } from '../nightfallRig';
import { callFor, deckContext, readChoices, readResolume, videoKey, withCalls } from '../resolume';

const bytes = (s: string) => new TextEncoder().encode(s);
const read = (s: string) => readResolume(bytes(s));
const param = (s: string) => `<Params><Param name="Name" value='${s}'/></Params>`;
const title = 'Café &amp; 青';
const col = (i: number, name: string) =>
  `<Column uniqueId="${600 + i}" columnIndex="${i}">${param(name)}</Column>`;
const clip = `<Clip layerIndex="1" columnIndex="0">${param('D:\\Private\\Nova Starfield red.mov')}</Clip>`;

// Hand-authored schema fragments. Include names in unrelated fields to catch global replacements.
function composition(legacy = false) {
  return [
    '\ufeff<?xml version="1.0" encoding="UTF-8"?>',
    '<Composition uniqueId="9876543210123456789" numDecks="1" currentDeckIndex="0">',
    `<versionInfo name="Resolume ${legacy ? 'Arena' : 'Avenue'}" majorVersion="${legacy ? 6 : 7}"/>`,
    `<CompositionInfo name="${title}"/>`,
    legacy ? col(0, title) + col(1, 'Fire') : '<!-- Leave this line alone -->',
    '<Deck uniqueId="501" deckIndex="0" numColumns="2" numLayers="2">',
    param('Private Deck'),
    legacy
      ? `<ColumnAttributes index="0" name="${title}"/><ColumnAttributes index="1" name="Fire"/>`
      : col(1, 'Fire') + col(0, title),
    clip,
    `<Opaque name="${title}"><![CDATA[<param/>]]></Opaque>`,
    '</Deck></Composition>',
  ].join('\r\n');
}
const input = composition();

describe('Resolume deck editing', () => {
  it('keeps CRLF, BOM, unknown elements, precise IDs and untouched bytes in Avenue 7', () => {
    const file = read(input);
    const d = file.decks[0];
    const [a, b] = d.columns;
    expect(file.id).toBe('9876543210123456789');
    expect(d.columns.map((c) => c.number)).toEqual([1, 2]);
    expect(a.name).toBe('Café & 青');
    expect(a.clips).toEqual([{ layer: 2, name: 'Nova Starfield red.mov' }]);
    expect(file.save(new Map())).toEqual(bytes(input));
    const rename = `🔥 "Drop" <A> & 'B'`;
    const out = file.save(
      new Map([
        [videoKey(d, a), rename],
        [videoKey(d, b), 'Gold'],
      ]),
    );
    const expected = input
      .replace(col(0, title), col(0, '🔥 &quot;Drop&quot; &lt;A&gt; &amp; &apos;B&apos;'))
      .replace(col(1, 'Fire'), col(1, 'Gold'));
    expect(out).toEqual(bytes(expected));
    expect(readResolume(out).decks[0].columns[0].name).toBe(rename);
    expect(file.save(new Map())).toEqual(bytes(input));
  });

  it('edits only the matching clip name and unambiguous static generator values in the original bytes', () => {
    const source = input.replace(
      clip,
      '<Clip uniqueId="91" layerIndex="1" columnIndex="0"><Params><Param name="Name" T="STRING" default="old" value="Aurora"/></Params>' +
        '<VideoTrack><PrimarySource><VideoSource><RenderPass baseType="Generator" type="Metaballs"><Params>' +
        '<ParamRange name="Radius" T="DOUBLE" value="0.125"><PhaseSourceStatic/></ParamRange>' +
        '<ParamRange name="Speed" T="DOUBLE" value="0.125"><PhaseSourceEnvelope/></ParamRange>' +
        '<ParamRange name="Fuzzyness" T="DOUBLE" value="0.125"><PhaseSourceStatic/><ValueRange/></ParamRange>' +
        '<ParamRange name="Distance" T="DOUBLE" value="0.125"><PhaseSourceStatic/></ParamRange>'.repeat(2) +
        '</Params></RenderPass></VideoSource></PrimarySource></VideoTrack></Clip>',
    );
    const file = read(source);
    const controls = file.decks[0].columns[0].clips[0].controls!;
    expect(controls.map((x) => x.name)).toEqual(['Clip name', 'Metaballs · Radius']);
    const [name, radius] = controls;
    const edits = new Map([
      [name.key, 'Cold & blue'],
      [radius.key, '0.625'],
    ]);
    expect(file.save(edits)).toEqual(
      bytes(
        source.replace('value="Aurora"', 'value="Cold &amp; blue"').replace('value="0.125"', 'value="0.625"'),
      ),
    );
    for (const bad of ['2', 'NaN', 'Infinity', '0.5"', ''])
      expect(() => file.save(new Map([[radius.key, bad]]))).toThrow();
    expect(() => file.save(new Map([[name.key, 'D:/media']]))).toThrow();
    expect(() => file.save(new Map([[radius.key.replace('Radius', 'Speed'), '1']]))).toThrow();
    expect(() => read(source.replace('uniqueId="91"', 'uniqueId="92"')).save(edits)).toThrow();
    expect(file.save(new Map())).toEqual(bytes(source));
  });

  it('updates a legacy Arena 6 label and its active mirror together', () => {
    const xml = composition(true);
    const file = read(xml);
    const d = file.decks[0];
    const copy = file.save(new Map([[videoKey(d, d.columns[0]), 'A & B']]));
    expect(copy).toEqual(
      bytes(
        xml
          .replace(col(0, title), col(0, 'A &amp; B'))
          .replace(`index="0" name="${title}"`, 'index="0" name="A &amp; B"'),
      ),
    );
    expect(readResolume(copy).decks[0].columns[0].fields).toHaveLength(2);
  });

  it('leaves conflicting active aliases read-only and rejects invalid or orphan edits', () => {
    const file = read(composition(true).replace(col(0, title), col(0, 'Diverged')));
    const d = file.decks[0];
    expect(d.columns[0].fields).toEqual([]);
    expect(() => file.save(new Map([[videoKey(d, d.columns[0]), 'Update']]))).toThrow();
    expect(() => file.save(new Map([['99/123', 'Lost']]))).toThrow();
    for (const label of ['', ' ', '\n', 'a'.repeat(257), '\ud800'])
      expect(() => file.save(new Map([[videoKey(d, d.columns[1]), label]]))).toThrow();
  });

  it.each([
    ['DTD', '<Composition ', '<!DOCTYPE Composition><Composition '],
    ['encoding', 'UTF-8', 'ISO-8859-1'],
    ['wrong version', 'majorVersion="7"', 'majorVersion="9"'],
    ['wrong application', 'Resolume Avenue', 'Other'],
    ['active deck', 'currentDeckIndex="0"', 'currentDeckIndex="1"'],
    ['deck count', 'numDecks="1"', 'numDecks="2"'],
    ['deck order', 'deckIndex="0"', 'deckIndex="1"'],
    ['duplicate column ID', 'uniqueId="600"', 'uniqueId="601"'],
    ['duplicate index', 'columnIndex="1"', 'columnIndex="0"'],
    ['duplicate name', param(title), param(title) + param('Other')],
    ['layer range', 'layerIndex="1"', 'layerIndex="2"'],
    ['unnamed clip column', col(0, title), ''],
    ['overlapping clips', clip, clip + clip],
    ['ambiguous columns', clip, '<ColumnAttributes index="0" name="Other"/>'],
  ])('rejects %s', (_reason, before, after) => {
    expect(() => read(input.replace(before, after))).toThrow();
  });
});

describe('video decisions and production exchange', () => {
  const show = productionNightfall(false, 'redrocks');
  const file = read(input);
  const deck = file.decks[0];
  const col = deck.columns[0];
  const edits = new Map([[videoKey(deck, col), '=SUM(1,2) "Blue"']]);
  const take = callFor(file, deck, col, edits);
  const calls = show.cues.map((_cue, i) => (i % 2 ? undefined : take));

  it('provides bounded numeric cue context with only approved tags from the source', () => {
    const ctx = deckContext(show, file, deck, deck.columns, edits, calls, [0, 2]);
    const [prefix, raw] = ctx.split('\n');
    expect(prefix).toBe('Video deck v1');
    expect(ctx).not.toMatch(/Private|Nova|mov|Café|SUM|Red Rocks|Nightfall|9876543210/i);
    const data = JSON.parse(raw);
    expect(data.columns).toEqual([
      [1, 1, ['blue', 'space', 'red']],
      [2, 0, ['fire']],
    ]);
    expect(data.cues.map((row: number[]) => [row[0], row[5]])).toEqual([
      [1, 1],
      [3, 1],
    ]);
    expect(() => deckContext(show, file, deck, [], edits, calls, [0])).toThrow();
    expect(() => deckContext(show, file, deck, [col], edits, calls, Array(33).fill(0))).toThrow();
  });

  it('accepts only available columns and holds, in the exact count requested', () => {
    const check = (value: unknown) => readChoices(value, 2, [col]);
    expect(check({ columns: [1, 0] })).toEqual([1, 0]);
    for (const value of [
      null,
      {},
      { columns: [1, 0], action: 'play' },
      { columns: [1] },
      { columns: [1, '0'] },
      { columns: [0, 2] },
      { columns: [1.2, 0] },
    ])
      expect(() => check(value)).toThrow();
  });

  it('rejects foreign fields, missing IDs, invalid labels and stale cue counts', () => {
    for (const bad of [
      { column: 0 },
      { column: 4097 },
      { columnId: '' },
      { deckId: '-1' },
      { label: 'line\nbreak' },
      { deck: '' },
      { command: 'play' },
    ])
      expect(() => validateVideoCall({ ...take, ...bad })).toThrow();
    expect(() => withCalls(show, calls.slice(1))).toThrow();
  });

  it('round-trips the entire touring show, reusable cue module and guarded VJ call sheet', async () => {
    const edited = withCalls(show, calls);
    expect(edited.fixtures).toHaveLength(400);
    expect(show.cues[0].videoCall).toBeUndefined();
    const csv = videoCallsCsv(edited);
    expect(csv.split('\r\n')[1]).toContain(`"Take","Private Deck",1,"'=SUM(1,2) ""Blue"""`);
    expect(csv.split('\r\n')[2]).toContain('"Hold"');
    const archive = productionZip(edited);
    const files = unzipSync(archive);
    expect(strFromU8(files['video/calls.csv'])).toBe(csv);
    expect(strFromU8(files['production.json'])).not.toContain('Nova Starfield');
    expect(importBundle(show, await readBundle(new Blob([archive])))).toEqual(edited);
    const cues = parseBundle(exportBundle(edited, 'cues'));
    expect(importBundle(show, cues).cues.map((c) => c.videoCall)).toEqual(calls);
    expect(
      withCalls(
        edited,
        calls.map(() => undefined),
      ),
    ).toEqual(show);
  }, 20000);
});
